//! NEAR Intents: the private balance a drop is kept in, and the 1Click API that moves coins in and out of it.

use crate::http;
use crate::link::Key;
use crate::time::{iso, now_ms};
use crate::{Error, Result, error::code};
use alloy_primitives::U256;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;
use serde_json::{Value, json};

pub const ONE_CLICK: &str = "https://1click.chaindefuser.com/v0";
const NEAR_RPCS: [&str; 2] = ["https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org"];
const NANOS: u64 = 1_000_000;

/// The coins a drop can hold. The private balance stays in the coin that was left.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Asset {
    Btc,
    Zec,
    Bnb,
    Sol,
}

impl Asset {
    pub const ALL: [Asset; 4] = [Asset::Btc, Asset::Zec, Asset::Bnb, Asset::Sol];

    /// Exactly `BTC`, `ZEC`, `BNB` or `SOL`.
    pub fn parse(s: &str) -> Option<Asset> {
        Asset::ALL.into_iter().find(|a| a.name() == s)
    }

    pub fn name(self) -> &'static str {
        match self {
            Asset::Btc => "BTC",
            Asset::Zec => "ZEC",
            Asset::Bnb => "BNB",
            Asset::Sol => "SOL",
        }
    }

    /// NEAR lists native BTC twice. This is its "BTC(OMNI)" entry: the other one, `nep141:btc.omft.near`, had no
    /// route into a private balance (tried 2026-12-15, 0.0002 to 0.05 BTC).
    pub fn id(self) -> &'static str {
        match self {
            Asset::Btc => "1cs_v1:btc:native:coin",
            Asset::Zec => "nep141:zec.omft.near",
            Asset::Bnb => "nep141:bnb.omdep.near",
            Asset::Sol => "nep141:sol.omft.near",
        }
    }

    pub fn decimals(self) -> u8 {
        match self {
            Asset::Btc | Asset::Zec => 8,
            Asset::Bnb => 18,
            Asset::Sol => 9,
        }
    }

    /// How the coin is named inside a private balance (read from real pickup intents, 2026-12-15).
    fn held_as(self) -> &'static str {
        match self {
            Asset::Btc => "nep141:nbtc.bridge.near",
            Asset::Zec => "nep141:zec.omft.near",
            Asset::Bnb => "nep141:bnb.omdep.near",
            Asset::Sol => "nep141:sol.omft.near",
        }
    }

    fn holds(self, token_id: &str) -> bool {
        let name = self.held_as();
        token_id == name || token_id.strip_suffix(name).is_some_and(|rest| rest.ends_with(':'))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Held {
    pub asset: Asset,
    pub amount: U256,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Balance {
    pub token_id: String,
    pub available: String,
}

/// The coins of a private balance this app knows, in the order of [`Asset::ALL`].
pub fn held_coins(balances: &[Balance]) -> Result<Vec<Held>> {
    let mut out = vec![];
    for asset in Asset::ALL {
        let mut amount = U256::ZERO;
        for b in balances.iter().filter(|b| asset.holds(&b.token_id)) {
            let n: U256 = b.available.parse().map_err(|_| Error::Network("unreadable balance".into()))?;
            amount = amount.checked_add(n).ok_or_else(|| Error::Network("unreadable balance".into()))?;
        }
        if amount > U256::ZERO {
            out.push(Held { asset, amount });
        }
    }
    Ok(out)
}

/// Refuses to sign anything but one transfer, of the expected coin and at most the expected amount, from this drop
/// to this quote. The text comes from a server, so the key holder must not trust it.
pub fn check_transfer(standard: &str, payload: &str, want: &Held, vault: &str, deposit_address: &str) -> Result<()> {
    let refuse = || Err(code("UNEXPECTED_INTENT"));
    if standard != "erc191" {
        return refuse();
    }
    let Ok(p) = serde_json::from_str::<Value>(payload) else { return refuse() };
    if p.get("verifying_contract").and_then(Value::as_str) != Some("intents.far")
        || p.get("signer_id").and_then(Value::as_str) != Some(vault.to_lowercase().as_str())
    {
        return refuse();
    }
    let Some([one]) = p.get("intents").and_then(Value::as_array).map(Vec::as_slice) else { return refuse() };
    let Some(one) = one.as_object() else { return refuse() };
    if one.get("intent").and_then(Value::as_str) != Some("transfer")
        || one.get("receiver_id").and_then(Value::as_str) != Some(deposit_address)
        || one.keys().any(|k| !matches!(k.as_str(), "intent" | "receiver_id" | "tokens"))
    {
        return refuse();
    }
    let tokens = match one.get("tokens") {
        None | Some(Value::Null) => return refuse(),
        Some(Value::Object(t)) => t,
        Some(_) => return refuse(),
    };
    let mut tokens = tokens.iter();
    let (Some((token_id, amount)), None) = (tokens.next(), tokens.next()) else { return refuse() };
    let Some(amount) = amount.as_str() else { return refuse() };
    if !want.asset.holds(token_id) || amount.is_empty() || !amount.bytes().all(|b| b.is_ascii_digit()) {
        return refuse();
    }
    match amount.parse::<U256>() {
        Ok(n) if n > U256::ZERO && n <= want.amount => Ok(()),
        _ => refuse(),
    }
}

/// An ERC-191 signature in the form NEAR takes: recovery byte 0 or 1, in base58.
pub fn sign_payload(key: &Key, payload: &str) -> Result<String> {
    Ok(format!("secp256k1:{}", bs58::encode(key.sign_message(payload.as_bytes())?).into_string()))
}

/// 32 bytes: magic, version 0, salt, deadline and start time (u64 little-endian nanoseconds), 7 random bytes.
pub fn versioned_nonce(salt: [u8; 4], now_ms: u64, deadline_ms: u64, random: [u8; 7]) -> String {
    let mut out = [0u8; 32];
    out[..5].copy_from_slice(&[0x56, 0x28, 0xf6, 0xc6, 0]);
    out[5..9].copy_from_slice(&salt);
    out[9..17].copy_from_slice(&(deadline_ms * NANOS).to_le_bytes());
    out[17..25].copy_from_slice(&(now_ms * NANOS).to_le_bytes());
    out[25..].copy_from_slice(&random);
    STANDARD.encode(out)
}

/// The empty intent that proves control of a private balance at sign-in. It moves nothing. Field order matters:
/// the signature covers this exact text.
pub fn sign_in_payload(signer: &str, now_ms: u64, salt: [u8; 4], random: [u8; 7]) -> String {
    let deadline = now_ms + 5 * 60_000;
    json!({
        "signer_id": signer.to_lowercase(),
        "verifying_contract": "intents.near",
        "deadline": iso(deadline),
        "nonce": versioned_nonce(salt, now_ms, deadline, random),
        "intents": [],
    })
    .to_string()
}

/// The salt intents.near accepts right now, read from the contract. The fixed value in NEAR's docs is refused at
/// sign-in (tried 2026-12-15).
pub async fn current_salt(client: &reqwest::Client) -> Result<[u8; 4]> {
    let body = json!({
        "jsonrpc": "2.0", "id": 1, "method": "query",
        "params": { "request_type": "call_function", "finality": "final", "account_id": "intents.near", "method_name": "current_salt", "args_base64": "e30=" },
    });
    for url in NEAR_RPCS {
        let Ok((_, answer)) = http::json(client, url, Some(&body), &[], 10_000).await else { continue };
        let bytes: Vec<u8> = answer["result"]["result"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|b| b.as_u64().map(|b| b as u8))
            .collect();
        let salt: Option<String> = serde_json::from_slice(&bytes).ok();
        if let Some(salt) = salt.filter(|s| s.len() == 8 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))) {
            let mut out = [0; 4];
            alloy_primitives::hex::decode_to_slice(&salt, &mut out).map_err(|_| code("BAD_SALT"))?;
            return Ok(out);
        }
    }
    Err(Error::Near { status: 503, message: "could not read the current salt from NEAR".into() })
}

/// The 1Click API. With a partner key it belongs on a server; a browser signs in to read its own balance only.
pub struct NearIntents {
    base: String,
    partner_key: Option<String>,
    http: reqwest::Client,
}

impl NearIntents {
    pub fn new(partner_key: Option<String>) -> NearIntents {
        NearIntents { base: ONE_CLICK.into(), partner_key, http: http::client() }
    }

    pub fn with_base(mut self, base: impl Into<String>) -> NearIntents {
        self.base = base.into();
        self
    }

    async fn call(&self, path: &str, body: Option<Value>, session: Option<&str>) -> Result<Value> {
        let auth;
        let mut headers = vec![];
        if let Some(s) = session {
            auth = format!("Bearer {s}");
            headers.push(("authorization", auth.as_str()));
        } else if let Some(k) = &self.partner_key {
            headers.push(("x-api-key", k.as_str()));
        }
        let (status, answer) =
            http::json(&self.http, &format!("{}{path}", self.base), body.as_ref(), &headers, 40_000).await?;
        if !(200..300).contains(&status) {
            let message = answer["message"].as_str().map_or_else(|| format!("HTTP {status}"), str::to_owned);
            return Err(Error::Near { status, message });
        }
        Ok(answer)
    }

    /// Proves control of the drop's private balance by signing an empty intent. Moves nothing.
    pub async fn sign_in(&self, vault: &Key) -> Result<String> {
        let salt = current_salt(&self.http).await?;
        let mut random = [0; 7];
        getrandom::getrandom(&mut random).map_err(|_| code("NO_RANDOM"))?;
        let payload = sign_in_payload(&vault.address().to_string(), now_ms(), salt, random);
        let signature = sign_payload(vault, &payload)?;
        let body = json!({ "signedData": { "standard": "erc191", "payload": payload, "signature": signature } });
        let answer = self.call("/auth/authenticate", Some(body), None).await?;
        answer["accessToken"].as_str().map(str::to_owned).ok_or_else(|| Error::Network("no access token".into()))
    }

    pub async fn balances(&self, session: &str) -> Result<Vec<Balance>> {
        let answer = self.call("/account/balances", None, Some(session)).await?;
        serde_json::from_value(answer["balances"].clone()).map_err(|_| Error::Network("unreadable balances".into()))
    }

    /// Public coins in, the drop's private balance out. `dry` asks for a price only. A refund goes to `refund_to`
    /// on the coin's own chain, or with `None` into the private balance itself, so no address of the payer is asked.
    pub async fn quote_leave(
        &self,
        asset: Asset,
        amount: u128,
        vault: &str,
        refund_to: Option<&str>,
        dry: bool,
    ) -> Result<Value> {
        let vault = vault.to_lowercase();
        let (refund_type, refund_to) = match refund_to {
            Some(to) => ("ORIGIN_CHAIN", to.to_owned()),
            None => ("CONFIDENTIAL_INTENTS", vault.clone()),
        };
        self.quote(json!({
            "originAsset": asset.id(), "destinationAsset": asset.id(), "amount": amount.to_string(), "dry": dry,
            "depositType": "ORIGIN_CHAIN", "refundType": refund_type, "refundTo": refund_to,
            "recipientType": "CONFIDENTIAL_INTENTS", "recipient": vault,
        }))
        .await
    }

    /// Private balance in, `to` at a public address out: BNB at the one-time wallet, or a real coin at the
    /// receiver's own. Refunds go back to the private balance.
    pub async fn quote_pickup(
        &self,
        asset: Asset,
        to: Asset,
        amount: u128,
        vault: &str,
        recipient: &str,
        dry: bool,
    ) -> Result<Value> {
        self.quote(Self::pickup_body(asset, to, amount, vault, recipient, dry)).await
    }

    /// Like [`Self::quote_pickup`], but `amount` is what `recipient` gets, in `to`'s units. The quote's `amountIn`
    /// says what leaves the private balance; whatever is not needed stays there.
    pub async fn quote_pickup_exact_out(
        &self,
        asset: Asset,
        to: Asset,
        amount: u128,
        vault: &str,
        recipient: &str,
        dry: bool,
    ) -> Result<Value> {
        let mut body = Self::pickup_body(asset, to, amount, vault, recipient, dry);
        body["swapType"] = "EXACT_OUTPUT".into();
        self.quote(body).await
    }

    fn pickup_body(asset: Asset, to: Asset, amount: u128, vault: &str, recipient: &str, dry: bool) -> Value {
        json!({
            "originAsset": asset.id(), "destinationAsset": to.id(), "amount": amount.to_string(), "dry": dry,
            "depositType": "CONFIDENTIAL_INTENTS", "refundType": "CONFIDENTIAL_INTENTS", "refundTo": vault.to_lowercase(),
            "recipientType": "DESTINATION_CHAIN", "recipient": recipient,
        })
    }

    async fn quote(&self, mut body: Value) -> Result<Value> {
        if body.get("swapType").is_none() {
            body["swapType"] = "EXACT_INPUT".into();
        }
        body["slippageTolerance"] = 100.into();
        body["deadline"] = iso(now_ms() + 24 * 3_600_000).into();
        Ok(self.call("/quote", Some(body), None).await?["quote"].take())
    }

    /// The unsigned transfer that pays a pickup quote. Check it with [`check_transfer`] before signing.
    pub async fn generate_intent(&self, vault: &str, deposit_address: &str) -> Result<Value> {
        let body = json!({ "type": "swap_transfer", "standard": "erc191", "signerId": vault.to_lowercase(), "depositAddress": deposit_address });
        Ok(self.call("/generate-intent", Some(body), None).await?["intent"].take())
    }

    pub async fn submit_intent(&self, payload: &str, signature: &str) -> Result<Value> {
        let body = json!({ "type": "swap_transfer", "signedData": { "standard": "erc191", "payload": payload, "signature": signature } });
        Ok(self.call("/submit-intent", Some(body), None).await?["intentHash"].take())
    }

    /// Only the partner that asked for a private quote can read its status.
    pub async fn status(&self, deposit_address: &str, deposit_memo: Option<&str>) -> Result<Value> {
        let mut query = format!("depositAddress={}", encode_query(deposit_address));
        if let Some(m) = deposit_memo {
            query.push_str(&format!("&depositMemo={}", encode_query(m)));
        }
        Ok(self.call(&format!("/status?{query}"), None, None).await?["status"].take())
    }
}

/// Percent-encodes a query value. The server lets through only letters, digits and `_.:-`, so this is short.
fn encode_query(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-' | b'*') {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}
