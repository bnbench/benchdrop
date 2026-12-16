//! The secret link, and the two keys it opens.
//!
//! A link looks like `https://drop.bnbench.fun/pickup#1.<bench>.<secret>`. Everything after the `#` stays in the
//! browser: browsers never send it to a server. Whoever holds it can take the drop, so it must never be logged.

use crate::address::{is_evm_address, to_checksum};
use crate::near::Asset;
use crate::{Result, error::code};
use alloy_primitives::{Address, keccak256};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hkdf::Hkdf;
use k256::ecdsa::SigningKey;
use sha2::Sha256;
use std::fmt;

const VERSION: &str = "1";
const SECRET_BYTES: usize = 32;

/// What a drop is picked up as: a BNBench coin by its token address, or BTC, ZEC or BNB itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bench {
    Coin(Address),
    Real(Asset),
}

impl Bench {
    /// `BTC`, `ZEC`, `BNB`, or a token address in any case.
    pub fn parse(s: &str) -> Result<Bench> {
        if let Some(asset) = Asset::parse(s) {
            return Ok(Bench::Real(asset));
        }
        if !is_evm_address(s, false) {
            return Err(code("BAD_BENCH"));
        }
        s.parse().map(Bench::Coin).map_err(|_| code("BAD_BENCH"))
    }
}

impl fmt::Display for Bench {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Bench::Coin(a) => f.write_str(&to_checksum(a)),
            Bench::Real(a) => f.write_str(a.name()),
        }
    }
}

/// A drop: the bench it was left under, and the secret that opens it.
#[derive(Clone, PartialEq, Eq)]
pub struct Drop {
    pub bench: Bench,
    secret: [u8; SECRET_BYTES],
}

// Never print the secret, even by accident in a debug line.
impl fmt::Debug for Drop {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Drop").field("bench", &self.bench).finish_non_exhaustive()
    }
}

impl Drop {
    pub fn create(bench: Bench) -> Result<Drop> {
        let mut secret = [0; SECRET_BYTES];
        getrandom::getrandom(&mut secret).map_err(|_| code("NO_RANDOM"))?;
        Ok(Drop { bench, secret })
    }

    pub fn from_secret(bench: Bench, secret: [u8; SECRET_BYTES]) -> Drop {
        Drop { bench, secret }
    }

    /// The link, on the site at `origin` (such as `https://drop.bnbench.fun`).
    pub fn link(&self, origin: &str) -> String {
        format!("{}/pickup#{VERSION}.{}.{}", site(origin), self.bench, URL_SAFE_NO_PAD.encode(self.secret))
    }

    pub fn open(link: &str) -> Result<Drop> {
        let bad = || code("BAD_LINK");
        let (_, after) = link.split_once('#').ok_or_else(bad)?;
        let mut parts = after.split('.');
        let (Some(version), Some(token), Some(secret), None) = (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(bad());
        };
        if version != VERSION || token.is_empty() || secret.is_empty() {
            return Err(bad());
        }
        // A token address must be all lower case or carry a correct checksum: a changed letter is caught.
        if Asset::parse(token).is_none() && !is_evm_address(token, true) {
            return Err(bad());
        }
        let bytes = URL_SAFE_NO_PAD.decode(secret).map_err(|_| bad())?;
        let secret: [u8; SECRET_BYTES] = bytes.try_into().map_err(|_| bad())?;
        Ok(Drop { bench: Bench::parse(token).map_err(|_| bad())?, secret })
    }

    /// Owns the drop's private NEAR Intents balance. It never appears on a public chain.
    pub fn vault(&self) -> Result<Key> {
        self.derive("vault")
    }

    /// The one-time BNB Chain wallet that buys the coin and sends it over the bridge.
    pub fn courier(&self) -> Result<Key> {
        self.derive("courier")
    }

    fn derive(&self, role: &str) -> Result<Key> {
        Key::derive(&self.secret, &format!("benchdrop/v1/{role}"))
    }
}

/// `scheme://host[:port]` of an origin or a URL, without a path.
fn site(origin: &str) -> &str {
    let start = origin.find("://").map_or(0, |i| i + 3);
    let end = origin[start..].find(['/', '?', '#']).map_or(origin.len(), |i| start + i);
    &origin[..end]
}

/// A secp256k1 key, kept inside this crate: callers get its address and signatures, never the key itself.
pub struct Key(SigningKey);

impl Key {
    /// The key HKDF-SHA256 (no salt) makes from `secret` for `info`. Other apps on this core pick their own `info`,
    /// so their keys never match a drop's.
    pub fn derive(secret: &[u8], info: &str) -> Result<Key> {
        let mut key = [0; 32];
        Hkdf::<Sha256>::new(None, secret).expand(info.as_bytes(), &mut key).map_err(|_| code("BAD_KEY"))?;
        SigningKey::from_bytes(&key.into()).map(Key).map_err(|_| code("BAD_KEY"))
    }

    pub fn address(&self) -> Address {
        let point = self.0.verifying_key().to_encoded_point(false);
        Address::from_slice(&keccak256(&point.as_bytes()[1..])[12..])
    }

    /// r, s and the recovery byte (0 or 1) over a 32-byte hash.
    pub fn sign_hash(&self, hash: &[u8; 32]) -> Result<[u8; 65]> {
        let (sig, recovery) = self.0.sign_prehash_recoverable(hash).map_err(|_| code("CANNOT_SIGN"))?;
        let mut out = [0; 65];
        out[..64].copy_from_slice(&sig.to_bytes());
        out[64] = recovery.to_byte();
        Ok(out)
    }

    /// An ERC-191 (`personal_sign`) signature of `message`, with the recovery byte as 0 or 1.
    pub fn sign_message(&self, message: &[u8]) -> Result<[u8; 65]> {
        let mut data = format!("\x19Ethereum Signed Message:\n{}", message.len()).into_bytes();
        data.extend_from_slice(message);
        self.sign_hash(&keccak256(&data).0)
    }
}

impl fmt::Debug for Key {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Key({})", to_checksum(&self.address()))
    }
}
