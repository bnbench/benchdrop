//! BNB Smart Chain over JSON-RPC: reads, gas, and sending a transaction signed by a drop's one-time wallet.

use crate::link::Key;
use crate::time::{now_ms, sleep};
use crate::{Error, Result, error::code, http};
use alloy_primitives::{Address, B256, Bytes, U256, hex, keccak256};
use alloy_rlp::{Encodable, Header};
use serde::Deserialize;
use serde_json::{Value, json};

pub const MAINNET_RPCS: [&str; 2] = ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"];
const CHAIN_ID: u64 = 56;
/// How long to wait for a transaction to be mined.
const MINED_WITHIN_MS: u64 = 180_000;

pub struct Chain {
    urls: Vec<String>,
    poll_ms: u64,
    http: reqwest::Client,
}

/// A call or a transaction, before it is signed.
#[derive(Clone, Debug)]
pub struct Tx {
    pub from: Address,
    pub to: Address,
    pub data: Vec<u8>,
    pub value: U256,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Log {
    pub address: Address,
    pub topics: Vec<B256>,
    pub data: Bytes,
}

#[derive(Debug, Deserialize)]
struct Receipt {
    status: U256,
    logs: Vec<Log>,
}

fn hex_u256(v: &Value) -> Result<U256> {
    v.as_str()
        .and_then(|s| U256::from_str_radix(s.trim_start_matches("0x"), 16).ok())
        .ok_or_else(|| Error::Rpc("unreadable number".into()))
}

impl Chain {
    /// BNB Smart Chain mainnet, through two public nodes: the second answers when the first cannot.
    pub fn mainnet() -> Chain {
        Chain::new(MAINNET_RPCS.iter().map(|s| s.to_string()).collect(), 2_000)
    }

    pub fn new(urls: Vec<String>, poll_ms: u64) -> Chain {
        Chain { urls, poll_ms, http: http::client() }
    }

    /// Tries the next node when one cannot be reached. A node that answers with an error, such as a revert, is
    /// believed: asking another would get the same answer.
    pub async fn request(&self, method: &str, params: Value) -> Result<Value> {
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        let mut last = Error::Network("no node".into());
        for url in &self.urls {
            match http::json(&self.http, url, Some(&body), &[], 30_000).await {
                Ok((200, mut answer)) if answer.get("result").is_some() => return Ok(answer["result"].take()),
                Ok((_, answer)) if answer.get("error").is_some() => {
                    let message = answer["error"]["message"].as_str().unwrap_or("the node refused the call");
                    return Err(Error::Rpc(message.to_owned()));
                }
                Ok((status, _)) => last = Error::Network(format!("node answered HTTP {status}")),
                Err(e) => last = e,
            }
        }
        Err(last)
    }

    pub async fn chain_id(&self) -> Result<u64> {
        Ok(hex_u256(&self.request("eth_chainId", json!([])).await?)?.to::<u64>())
    }

    pub async fn balance(&self, who: Address) -> Result<U256> {
        hex_u256(&self.request("eth_getBalance", json!([who, "latest"])).await?)
    }

    pub async fn gas_price(&self) -> Result<U256> {
        hex_u256(&self.request("eth_gasPrice", json!([])).await?)
    }

    pub async fn nonce(&self, who: Address) -> Result<u64> {
        Ok(hex_u256(&self.request("eth_getTransactionCount", json!([who, "pending"])).await?)?.to::<u64>())
    }

    fn tx_json(tx: &Tx) -> Value {
        json!({ "from": tx.from, "to": tx.to, "data": format!("0x{}", hex::encode(&tx.data)), "value": format!("{:#x}", tx.value) })
    }

    /// Runs `tx` without sending it. `balance` pretends `tx.from` holds that much BNB first.
    pub async fn call(&self, tx: &Tx, balance: Option<U256>) -> Result<Vec<u8>> {
        let mut params = vec![Chain::tx_json(tx), json!("latest")];
        if let Some(b) = balance {
            params.push(json!({ tx.from.to_string(): { "balance": format!("{b:#x}") } }));
        }
        let answer = self.request("eth_call", Value::Array(params)).await?;
        hex::decode(answer.as_str().unwrap_or("")).map_err(|_| Error::Rpc("unreadable answer".into()))
    }

    /// A read-only contract call.
    pub async fn read(&self, to: Address, data: Vec<u8>) -> Result<Vec<u8>> {
        self.call(&Tx { from: Address::ZERO, to, data, value: U256::ZERO }, None).await
    }

    pub async fn estimate_gas(&self, tx: &Tx) -> Result<U256> {
        hex_u256(&self.request("eth_estimateGas", json!([Chain::tx_json(tx)])).await?)
    }

    /// Signs `tx` with `key` (whose address must be `tx.from`) and sends it, with half again the gas the node
    /// estimates. The bare estimate is sometimes a little short for a buy: 4 of 60 ran out of gas on a mainnet fork
    /// (2026-12-15). Unused gas is not charged.
    pub async fn send(&self, key: &Key, tx: &Tx) -> Result<B256> {
        let estimate = self.estimate_gas(tx).await?;
        let gas = estimate * U256::from(3) / U256::from(2);
        let (nonce, gas_price) = futures::try_join!(self.nonce(tx.from), self.gas_price())?;
        let data = Bytes::from(tx.data.clone());
        // A legacy transaction with EIP-155 replay protection: what every BNB Chain node takes.
        let unsigned: [&dyn Encodable; 9] = [&nonce, &gas_price, &gas, &tx.to, &tx.value, &data, &CHAIN_ID, &0u8, &0u8];
        let signature = key.sign_hash(&keccak256(rlp_list(&unsigned)).0)?;
        let v = u64::from(signature[64]) + 35 + 2 * CHAIN_ID;
        let r = U256::from_be_slice(&signature[..32]);
        let s = U256::from_be_slice(&signature[32..64]);
        let signed: [&dyn Encodable; 9] = [&nonce, &gas_price, &gas, &tx.to, &tx.value, &data, &v, &r, &s];
        let raw = rlp_list(&signed);
        let hash = self.request("eth_sendRawTransaction", json!([format!("0x{}", hex::encode(&raw))])).await?;
        hash.as_str().and_then(|h| h.parse().ok()).ok_or_else(|| Error::Rpc("no transaction hash".into()))
    }

    /// Waits for `hash` to be mined, and refuses a transaction that reverted.
    pub async fn mined(&self, hash: B256) -> Result<Vec<Log>> {
        let until = now_ms() + MINED_WITHIN_MS;
        loop {
            let answer = self.request("eth_getTransactionReceipt", json!([hash])).await;
            if let Ok(receipt) = answer
                && !receipt.is_null()
            {
                let receipt: Receipt =
                    serde_json::from_value(receipt).map_err(|_| Error::Rpc("unreadable receipt".into()))?;
                if receipt.status != U256::from(1) {
                    return Err(code("TX_REVERTED"));
                }
                return Ok(receipt.logs);
            }
            if now_ms() > until {
                return Err(code("TX_NOT_MINED"));
            }
            sleep(self.poll_ms).await;
        }
    }
}

fn rlp_list(items: &[&dyn Encodable]) -> Vec<u8> {
    let payload_length = items.iter().map(|i| i.length()).sum();
    let mut out = Vec::with_capacity(payload_length + 9);
    Header { list: true, payload_length }.encode(&mut out);
    for item in items {
        item.encode(&mut out);
    }
    out
}
