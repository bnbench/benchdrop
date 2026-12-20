//! What the page can ask of Benchdrop's core. The page holds the link, which is the secret; the keys derived from
//! it never leave this module. Failures are JavaScript `Error`s whose message is a code the page explains, such as
//! `BAD_LINK`.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use benchdrop_core::address::{address_ok, taproot_program, to_checksum};
use benchdrop_core::alloy_primitives::{Address, U256, hex};
use benchdrop_core::chain::Chain;
use benchdrop_core::http;
use benchdrop_core::link::{Bench, Drop};
use benchdrop_core::near::{Asset, Held, NearIntents, check_transfer, held_coins, sign_payload};
use benchdrop_core::pickup::{self, SLIPPAGE_BPS, Step};
use benchdrop_core::sealed::{self, Receiver};
use benchdrop_core::{Error, Result};
use serde::Serialize;
use serde_json::{Value, json};
use std::cell::RefCell;
use wasm_bindgen::prelude::*;

type Js<T> = std::result::Result<T, JsValue>;

fn fail(e: Error) -> JsValue {
    JsError::new(&e.to_string()).into()
}

fn object(v: &impl Serialize) -> Js<JsValue> {
    v.serialize(&serde_wasm_bindgen::Serializer::json_compatible()).map_err(Into::into)
}

fn asset(s: &str) -> Result<Asset> {
    Asset::parse(s).ok_or(Error::Code("BAD_ASSET"))
}

fn number(s: &str) -> Result<U256> {
    s.parse().map_err(|_| Error::Code("BAD_AMOUNT"))
}

fn evm(s: &str) -> Result<Address> {
    s.parse().map_err(|_| Error::Code("BAD_ADDRESS"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Opened {
    link: String,
    bench: String,
    vault: String,
    courier: String,
}

fn opened(drop: &Drop, link: String) -> Result<Opened> {
    Ok(Opened {
        link,
        bench: drop.bench.to_string(),
        vault: to_checksum(&drop.vault()?.address()),
        courier: to_checksum(&drop.courier()?.address()),
    })
}

/// A new drop under `bench` (BNB, BTC, ZEC or a token address), with its link on the site at `origin`.
#[wasm_bindgen(js_name = newDrop)]
pub fn new_drop(origin: &str, bench: &str) -> Js<JsValue> {
    let drop = Drop::create(Bench::parse(bench).map_err(fail)?).map_err(fail)?;
    object(&opened(&drop, drop.link(origin)).map_err(fail)?)
}

/// What a link opens: its bench, and the addresses of its two keys.
#[wasm_bindgen(js_name = openDrop)]
pub fn open_drop(link: &str) -> Js<JsValue> {
    let drop = Drop::open(link).map_err(fail)?;
    object(&opened(&drop, link.to_owned()).map_err(fail)?)
}

/// Whether `s` is an address a coin can be paid to: `BTC`, `ZEC` or `BNB`.
#[wasm_bindgen(js_name = addressOk)]
pub fn address_ok_js(coin: &str, s: &str) -> bool {
    Asset::parse(coin).is_some_and(|a| address_ok(a, s))
}

/// The Taproot output key of a Bitcoin address, as hex. Fails with NOT_TAPROOT or UNSPENDABLE_ADDRESS.
#[wasm_bindgen(js_name = taprootProgram)]
pub fn taproot_program_js(address: &str) -> Js<String> {
    Ok(format!("0x{}", hex::encode(taproot_program(address).map_err(fail)?)))
}

#[derive(Serialize)]
struct HeldJs {
    asset: &'static str,
    amount: String,
}

/// Signs in to the drop's private balance and reads it: the coin and amount in it, or `undefined`.
#[wasm_bindgen]
pub async fn held(link: String) -> Js<JsValue> {
    let drop = Drop::open(&link).map_err(fail)?;
    let vault = drop.vault().map_err(fail)?;
    let near = NearIntents::new(None);
    let session = near.sign_in(&vault).await.map_err(fail)?;
    let coins = held_coins(&near.balances(&session).await.map_err(fail)?).map_err(fail)?;
    match coins.first() {
        Some(h) => object(&HeldJs { asset: h.asset.name(), amount: h.amount.to_string() }),
        None => Ok(JsValue::UNDEFINED),
    }
}

/// POSTs to this site's own API, which holds the NEAR partner key.
async fn ours(origin: &str, path: &str, body: Value) -> Result<Value> {
    let (status, answer) = http::json(&http::client(), &format!("{origin}{path}"), Some(&body), &[], 60_000).await?;
    if !(200..300).contains(&status) {
        let why = answer["message"].as_str().or(answer["error"].as_str()).unwrap_or("UNAVAILABLE");
        return Err(Error::Network(why.to_owned()));
    }
    Ok(answer)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Quoted {
    deposit_address: String,
    amount_out_formatted: String,
    recipient: String,
}

/// Takes everything (`amount` of `coin`) out of the drop's private balance, as `to`, to `recipient`. The transfer
/// NEAR asks for is checked before the drop's key signs it. `beforeSubmit` hears where the payout went just before
/// it is sent, so a closed tab can still follow it. Returns the quote's deposit address.
#[wasm_bindgen(js_name = takeOut)]
pub async fn take_out(
    origin: String,
    link: String,
    coin: String,
    amount: String,
    to: String,
    recipient: String,
    before_submit: Option<js_sys::Function>,
) -> Js<String> {
    let drop = Drop::open(&link).map_err(fail)?;
    let vault = drop.vault().map_err(fail)?;
    let vault_address = to_checksum(&vault.address());
    let held = Held { asset: asset(&coin).map_err(fail)?, amount: number(&amount).map_err(fail)? };
    asset(&to).map_err(fail)?;
    let quote = ours(
        &origin,
        "/api/near/pickup",
        json!({
            "asset": coin, "to": to, "amount": amount, "vault": vault_address, "recipient": recipient, "dry": false,
        }),
    )
    .await
    .map_err(fail)?;
    let deposit = quote["depositAddress"].as_str().ok_or(Error::Code("NO_DEPOSIT_ADDRESS")).map_err(fail)?.to_owned();
    let intent = ours(&origin, "/api/near/intent", json!({ "vault": vault_address, "depositAddress": deposit }))
        .await
        .map_err(fail)?;
    let (standard, payload) = (intent["standard"].as_str().unwrap_or(""), intent["payload"].as_str().unwrap_or(""));
    check_transfer(standard, payload, &held, &vault_address, &deposit).map_err(fail)?;
    let signature = sign_payload(&vault, payload).map_err(fail)?;
    if let Some(f) = before_submit {
        let out = quote["amountOutFormatted"].as_str().unwrap_or("0").to_owned();
        f.call1(
            &JsValue::NULL,
            &object(&Quoted {
                deposit_address: deposit.clone(),
                amount_out_formatted: out,
                recipient: recipient.clone(),
            })?,
        )?;
    }
    ours(&origin, "/api/near/submit", json!({ "payload": payload, "signature": signature })).await.map_err(fail)?;
    Ok(deposit)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Picked {
    seq: String,
    amount: String,
    rune_units: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    buy: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    approve: Option<String>,
    bridge: String,
}

/// Turns the BNB in the drop's one-time wallet into its coin's Rune at `bitcoinAddress`. `onStep` hears
/// "buying", "approving" and "bridging" as each starts.
#[wasm_bindgen(js_name = pickupAsRune)]
pub async fn pickup_as_rune(link: String, bitcoin_address: String, on_step: Option<js_sys::Function>) -> Js<JsValue> {
    let drop = Drop::open(&link).map_err(fail)?;
    let Bench::Coin(token) = drop.bench else { return Err(fail(Error::Code("NOT_A_BNBENCH_COIN"))) };
    let courier = drop.courier().map_err(fail)?;
    // A JavaScript error from onStep stops the pickup, and is the one thrown back.
    let thrown = RefCell::new(None);
    let mut step = |s: Step| -> Result<()> {
        if let Some(f) = &on_step
            && let Err(e) = f.call1(&JsValue::NULL, &JsValue::from_str(s.name()))
        {
            *thrown.borrow_mut() = Some(e);
            return Err(Error::Code("STOPPED"));
        }
        Ok(())
    };
    let done =
        pickup::pickup_as_rune(&Chain::mainnet(), &courier, token, &bitcoin_address, SLIPPAGE_BPS, &mut step).await;
    let r = match done {
        Ok(r) => r,
        Err(e) => return Err(thrown.into_inner().unwrap_or_else(|| fail(e))),
    };
    object(&Picked {
        seq: r.seq.to_string(),
        amount: r.amount.to_string(),
        rune_units: r.rune_units.to_string(),
        buy: r.buy.map(|h| h.to_string()),
        approve: r.approve.map(|h| h.to_string()),
        bridge: r.bridge.to_string(),
    })
}

/// Re-reads BNBench's contract addresses on chain. Fails with WRONG_CHAIN or DEPLOYMENT_MISMATCH.
#[wasm_bindgen(js_name = checkDeployment)]
pub async fn check_deployment() -> Js<()> {
    pickup::check_deployment(&Chain::mainnet()).await.map_err(fail)
}

/// Coins (in the token's smallest unit) a pickup of `bnb` wei would send to Bitcoin right now, after every fee.
#[wasm_bindgen(js_name = estimatePickup)]
pub async fn estimate_pickup(token: String, bnb: String, courier: String) -> Js<String> {
    let (token, bnb, courier) = (evm(&token).map_err(fail)?, number(&bnb).map_err(fail)?, evm(&courier).map_err(fail)?);
    Ok(pickup::estimate_pickup(&Chain::mainnet(), token, bnb, courier).await.map_err(fail)?.to_string())
}

/// BNB (in wei) at an address.
#[wasm_bindgen(js_name = bnbBalance)]
pub async fn bnb_balance(who: String) -> Js<String> {
    Ok(Chain::mainnet().balance(evm(&who).map_err(fail)?).await.map_err(fail)?.to_string())
}

/// A token's balance at an address, in its smallest unit.
#[wasm_bindgen(js_name = coinBalance)]
pub async fn coin_balance(token: String, who: String) -> Js<String> {
    let (token, who) = (evm(&token).map_err(fail)?, evm(&who).map_err(fail)?);
    Ok(pickup::token_balance(&Chain::mainnet(), token, who).await.map_err(fail)?.to_string())
}

fn unbase64(s: &str, or: &'static str) -> Result<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(s).map_err(|_| Error::Code(or))
}

fn read_hash(s: &str) -> Result<[u8; 32]> {
    hex::decode(s).ok().and_then(|b| b.try_into().ok()).ok_or(Error::Code("BAD_ADDRESS"))
}

#[derive(Serialize)]
struct AddressJs {
    id: String,
    lock: String,
    read: String,
    token: String,
}

/// The Benchdrop address a passkey's 32 bytes open: its name, its public lock, and the token that reads its
/// sealed drops from the server. The keys that open them stay in here.
#[wasm_bindgen(js_name = addressFromSeed)]
pub fn address_from_seed(seed: &[u8]) -> Js<JsValue> {
    let r = Receiver::from_seed(seed).map_err(fail)?;
    object(&AddressJs {
        id: r.id().map_err(fail)?,
        lock: URL_SAFE_NO_PAD.encode(r.lock()),
        read: hex::encode(r.read()),
        token: hex::encode(r.token()),
    })
}

/// The address a lock and read hash belong to. A page compares it with the address it asked the server for.
#[wasm_bindgen(js_name = addressId)]
pub fn address_id(lock: &str, read: &str) -> Js<String> {
    let lock = unbase64(lock, "BAD_ADDRESS").map_err(fail)?;
    sealed::address_id(&lock, &read_hash(read).map_err(fail)?).map_err(|_| fail(Error::Code("BAD_ADDRESS")))
}

/// Seals a drop's link for an address, so only its owner can open it. `at` is the time, in milliseconds, the
/// receiver is shown. Fails with BAD_ADDRESS when the lock is not that address's own.
#[wasm_bindgen(js_name = sealDrop)]
pub fn seal_drop(id: &str, lock: &str, read: &str, link: &str, at: f64) -> Js<String> {
    Drop::open(link).map_err(fail)?;
    let (_, secret) = link.split_once('#').ok_or_else(|| fail(Error::Code("BAD_LINK")))?;
    let text = json!({ "drop": secret, "at": at as u64 }).to_string();
    let lock = unbase64(lock, "BAD_ADDRESS").map_err(fail)?;
    let out = sealed::seal(id, &lock, &read_hash(read).map_err(fail)?, text.as_bytes()).map_err(fail)?;
    Ok(URL_SAFE_NO_PAD.encode(out))
}

#[derive(Serialize)]
struct Unsealed {
    link: String,
    bench: String,
    at: f64,
}

/// Opens a drop sealed for the address `seed` opens: its link on the site at `origin`. Fails with CANNOT_OPEN
/// for anything that is not a drop sealed for this address.
#[wasm_bindgen(js_name = openSealed)]
pub fn open_sealed(seed: &[u8], origin: &str, blob: &str) -> Js<JsValue> {
    let cannot = || fail(Error::Code("CANNOT_OPEN"));
    let r = Receiver::from_seed(seed).map_err(fail)?;
    let text = r.open(&unbase64(blob, "CANNOT_OPEN").map_err(fail)?).map_err(fail)?;
    let said: Value = serde_json::from_slice(&text).map_err(|_| cannot())?;
    let drop = Drop::open(&format!("#{}", said["drop"].as_str().ok_or_else(cannot)?)).map_err(|_| cannot())?;
    object(&Unsealed { link: drop.link(origin), bench: drop.bench.to_string(), at: said["at"].as_f64().unwrap_or(0.0) })
}
