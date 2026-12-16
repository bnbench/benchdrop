//! Where money may be sent, refunds and pickups alike. Checksums included: a payment to a typo cannot be undone.

use crate::near::Asset;
use crate::{Result, error::code};
use alloy_primitives::Address;
use bech32::Fe32;

/// Whether `s` is an address `asset` can be paid to.
pub fn address_ok(asset: Asset, s: &str) -> bool {
    match asset {
        Asset::Btc => bitcoin(s),
        // Transparent addresses only: t1 and t3.
        Asset::Zec => base58(s, 22, &[&[0x1c, 0xb8], &[0x1c, 0xbd]]),
        Asset::Bnb => is_evm_address(s, true) && !s[2..].bytes().all(|b| b == b'0'),
        // A Solana address is a 32-byte key in plain Base58, with no checksum.
        Asset::Sol => (32..=44).contains(&s.len()) && bs58::decode(s).into_vec().is_ok_and(|b| b.len() == 32),
    }
}

fn bitcoin(s: &str) -> bool {
    base58(s, 21, &[&[0x00], &[0x05]])
        || matches!(bech32::segwit::decode(s), Ok((hrp, v, p)) if hrp.as_str().eq_ignore_ascii_case("bc") && v == Fe32::Q && (p.len() == 20 || p.len() == 32))
        || taproot_program(s).is_ok()
}

/// Checksummed Base58 of `length` bytes that starts with one of `versions`.
fn base58(s: &str, length: usize, versions: &[&[u8]]) -> bool {
    bs58::decode(s)
        .with_check(None)
        .into_vec()
        .is_ok_and(|b| b.len() == length && versions.iter().any(|v| b.starts_with(v)))
}

/// `0x` and 40 hex digits. `strict` also wants all lower case, or upper and lower case that match the checksum.
pub fn is_evm_address(s: &str, strict: bool) -> bool {
    let shaped = s.len() == 42 && s.starts_with("0x") && s[2..].bytes().all(|b| b.is_ascii_hexdigit());
    shaped
        && (!strict
            || s.bytes().all(|b| !b.is_ascii_uppercase())
            || s.parse::<Address>().is_ok_and(|a| to_checksum(&a) == s))
}

pub fn to_checksum(a: &Address) -> String {
    a.to_checksum(None)
}

/// The 32-byte output key of a Bitcoin mainnet Taproot address, the form the BNBench bridge takes. Refuses a key
/// that is not on the curve: Runes sent there could never be spent.
pub fn taproot_program(address: &str) -> Result<[u8; 32]> {
    // As JavaScript's trim, which also takes off a byte order mark.
    let s = address.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (hrp, version, program) = bech32::segwit::decode(s).map_err(|_| code("NOT_TAPROOT"))?;
    if !hrp.as_str().eq_ignore_ascii_case("bc") || version != Fe32::P {
        return Err(code("NOT_TAPROOT"));
    }
    let program: [u8; 32] = program.try_into().map_err(|_| code("NOT_TAPROOT"))?;
    k256::schnorr::VerifyingKey::from_bytes(&program).map_err(|_| code("UNSPENDABLE_ADDRESS"))?;
    Ok(program)
}
