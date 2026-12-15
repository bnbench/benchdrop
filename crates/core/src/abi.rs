//! The few contract calls Benchdrop makes. Every argument and answer is a fixed 32-byte word, so this needs no
//! general ABI coder.

use crate::{Error, Result};
use alloy_primitives::{Address, B256, U256, keccak256};

pub type Word = [u8; 32];

pub fn selector(signature: &str) -> [u8; 4] {
    keccak256(signature.as_bytes())[..4].try_into().expect("4 bytes")
}

pub fn topic(signature: &str) -> B256 {
    keccak256(signature.as_bytes())
}

pub fn call(signature: &str, args: &[Word]) -> Vec<u8> {
    let mut out = selector(signature).to_vec();
    for a in args {
        out.extend_from_slice(a);
    }
    out
}

pub fn address(a: Address) -> Word {
    a.into_word().0
}

pub fn uint(u: U256) -> Word {
    u.to_be_bytes()
}

/// The `i`th word of an answer.
pub fn word(data: &[u8], i: usize) -> Result<Word> {
    data.get(i * 32..(i + 1) * 32)
        .and_then(|w| w.try_into().ok())
        .ok_or_else(|| Error::Rpc("short answer from the contract".into()))
}

pub fn as_uint(data: &[u8], i: usize) -> Result<U256> {
    Ok(U256::from_be_bytes(word(data, i)?))
}

pub fn as_bool(data: &[u8], i: usize) -> Result<bool> {
    let n = as_uint(data, i)?;
    if n > U256::from(1) {
        return Err(Error::Rpc("not a bool".into()));
    }
    Ok(n == U256::from(1))
}

pub fn as_address(data: &[u8], i: usize) -> Result<Address> {
    let w = word(data, i)?;
    if w[..12].iter().any(|b| *b != 0) {
        return Err(Error::Rpc("not an address".into()));
    }
    Ok(Address::from_slice(&w[12..]))
}
