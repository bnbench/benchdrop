//! Benchdrop addresses, and drops sealed for one.
//!
//! An ordinary drop is a link: whoever holds it can take the money. A sealed drop is the same link, encrypted for
//! one receiver, so the sender has nothing secret to pass on and a leaked message opens nothing.
//!
//! The receiver's keys all come from one 32-byte seed, which their passkey gives the page. The public half is the
//! address's **lock**: an ML-KEM-768 key (FIPS 203, the post-quantum part) followed by an X25519 key. A drop is
//! sealed under both at once, so it stays shut unless both are broken. The address itself is a hash of the lock,
//! which is how a sender's browser knows the server handed it the right one.
//!
//! This protects who can open a drop. The payout still runs on the chains' own signatures.

use crate::{Result, error::code};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key as AeadKey, Nonce};
use hkdf::Hkdf;
use ml_kem::kem::{Decapsulate, KeyExport};
use ml_kem::{DecapsulationKey768, EncapsulationKey768, Seed};
use sha2::{Digest, Sha256};
use std::fmt;
use x25519_dalek::{PublicKey, StaticSecret};

/// The passkey's answer, which every key of an address comes from.
pub const SEED_BYTES: usize = 32;
const KEM_PUBLIC: usize = 1184;
const KEM_CIPHERTEXT: usize = 1088;
const X_PUBLIC: usize = 32;
/// The public half of an address: the ML-KEM-768 key, then the X25519 key.
pub const LOCK_BYTES: usize = KEM_PUBLIC + X_PUBLIC;
const TAG: usize = 16;
const VERSION: u8 = 1;
/// The longest text a sealed drop may carry. A drop's link is about 100 bytes. Kept small enough that a sealed
/// drop in Base64 stays under 2,000 characters, which is the most the server reads in one field.
pub const MAX_TEXT: usize = 300;
/// The longest a sealed drop can be.
pub const MAX_SEALED: usize = 1 + KEM_CIPHERTEXT + X_PUBLIC + MAX_TEXT + TAG;
/// The shortest: one byte of text.
pub const MIN_SEALED: usize = 1 + KEM_CIPHERTEXT + X_PUBLIC + 1 + TAG;
const ID_BYTES: usize = 24;

/// A Benchdrop address as its owner holds it. Nothing here is printed or leaves this crate except through
/// [`Receiver::token`].
pub struct Receiver {
    kem: DecapsulationKey768,
    x: StaticSecret,
    token: [u8; 32],
}

fn expand<const N: usize>(ikm: &[u8], info: &[u8]) -> Result<[u8; N]> {
    let mut out = [0; N];
    Hkdf::<Sha256>::new(None, ikm).expand(info, &mut out).map_err(|_| code("BAD_KEY"))?;
    Ok(out)
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut out = [0; N];
    getrandom::getrandom(&mut out).map_err(|_| code("NO_RANDOM"))?;
    Ok(out)
}

impl Receiver {
    pub fn from_seed(seed: &[u8]) -> Result<Receiver> {
        if seed.len() != SEED_BYTES {
            return Err(code("BAD_SEED"));
        }
        let kem: [u8; 64] = expand(seed, b"benchdrop/v1/address/ml-kem-768")?;
        let x: [u8; 32] = expand(seed, b"benchdrop/v1/address/x25519")?;
        Ok(Receiver {
            kem: DecapsulationKey768::from_seed(Seed::from(kem)),
            x: StaticSecret::from(x),
            token: expand(seed, b"benchdrop/v1/address/inbox")?,
        })
    }

    /// The public half, which anyone may have.
    pub fn lock(&self) -> Vec<u8> {
        let mut lock = self.kem.encapsulation_key().to_bytes().to_vec();
        lock.extend_from_slice(PublicKey::from(&self.x).as_bytes());
        lock
    }

    /// Shown to the server to read or tidy this address's sealed drops. It opens none of them.
    pub fn token(&self) -> [u8; 32] {
        self.token
    }

    /// What the server keeps of [`Receiver::token`], and what the address commits to.
    pub fn read(&self) -> [u8; 32] {
        token_hash(&self.token)
    }

    pub fn id(&self) -> Result<String> {
        address_id(&self.lock(), &self.read())
    }

    /// The text of a drop sealed for this address. Fails with CANNOT_OPEN for anything else, junk included.
    pub fn open(&self, sealed: &[u8]) -> Result<Vec<u8>> {
        let cannot = || code("CANNOT_OPEN");
        if sealed.len() < MIN_SEALED || sealed.len() > MAX_SEALED || sealed[0] != VERSION {
            return Err(cannot());
        }
        let (ciphertext, rest) = sealed[1..].split_at(KEM_CIPHERTEXT);
        let (theirs, body) = rest.split_at(X_PUBLIC);
        let from_kem = self.kem.decapsulate_slice(ciphertext).map_err(|_| cannot())?;
        let theirs: [u8; X_PUBLIC] = theirs.try_into().map_err(|_| cannot())?;
        let from_x = self.x.diffie_hellman(&PublicKey::from(theirs));
        if !from_x.was_contributory() {
            return Err(cannot());
        }
        let lock = self.lock();
        let key = seal_key(&from_kem, from_x.as_bytes(), &lock, ciphertext, &theirs)?;
        let id = self.id()?;
        ChaCha20Poly1305::new(&key)
            .decrypt(&Nonce::default(), Payload { msg: body, aad: id.as_bytes() })
            .map_err(|_| cannot())
    }
}

// Never print a key, even by accident in a debug line.
impl fmt::Debug for Receiver {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Receiver").finish_non_exhaustive()
    }
}

/// SHA-256 of an inbox token.
pub fn token_hash(token: &[u8]) -> [u8; 32] {
    Sha256::digest(token).into()
}

fn split_lock(lock: &[u8]) -> Result<(EncapsulationKey768, PublicKey)> {
    let bad = || code("BAD_LOCK");
    if lock.len() != LOCK_BYTES {
        return Err(bad());
    }
    let (kem, x) = lock.split_at(KEM_PUBLIC);
    // Refuses a key that is not a well-formed ML-KEM-768 key (FIPS 203, section 7.2).
    let kem = EncapsulationKey768::new(kem.try_into().map_err(|_| bad())?).map_err(|_| bad())?;
    let x: [u8; X_PUBLIC] = x.try_into().map_err(|_| bad())?;
    Ok((kem, PublicKey::from(x)))
}

/// The address of a lock and its read hash: 24 bytes of a hash of both, in Base58. A sender's browser works this
/// out again from what the server hands it, so the server cannot swap in a lock of its own.
pub fn address_id(lock: &[u8], read: &[u8; 32]) -> Result<String> {
    split_lock(lock)?;
    let mut h = Sha256::new();
    h.update(b"benchdrop/v1/address");
    h.update(lock);
    h.update(read);
    Ok(bs58::encode(&h.finalize()[..ID_BYTES]).into_string())
}

/// Whether `s` has the shape of an address: safe to use as a file name, too.
pub fn is_address_id(s: &str) -> bool {
    (28..=34).contains(&s.len()) && bs58::decode(s).into_vec().is_ok_and(|b| b.len() == ID_BYTES)
}

/// The key a drop is encrypted under: both shared secrets, tied to the lock and to what was sent.
fn seal_key(from_kem: &[u8], from_x: &[u8], lock: &[u8], ciphertext: &[u8], ephemeral: &[u8]) -> Result<AeadKey> {
    let mut said = Sha256::new();
    said.update(lock);
    said.update(ciphertext);
    said.update(ephemeral);
    let mut info = b"benchdrop/v1/seal".to_vec();
    info.extend_from_slice(&said.finalize());
    let ikm = [from_kem, from_x].concat();
    Ok(expand::<32>(&ikm, &info)?.into())
}

/// Seals `text` for the address `id`, whose `lock` and `read` hash came from a server: they are checked against
/// the address first, and BAD_ADDRESS means they are not its own.
pub fn seal(id: &str, lock: &[u8], read: &[u8; 32], text: &[u8]) -> Result<Vec<u8>> {
    seal_with(id, lock, read, text, &random()?, random()?)
}

/// [`seal`] with its two random inputs given, so a test can compare with another implementation.
#[doc(hidden)]
pub fn seal_with(
    id: &str,
    lock: &[u8],
    read: &[u8; 32],
    text: &[u8],
    m: &[u8; 32],
    ephemeral: [u8; 32],
) -> Result<Vec<u8>> {
    if text.is_empty() || text.len() > MAX_TEXT {
        return Err(code("BAD_TEXT"));
    }
    if address_id(lock, read)? != id {
        return Err(code("BAD_ADDRESS"));
    }
    let (kem, theirs) = split_lock(lock)?;
    // ML-KEM.Encaps with its 32 random bytes drawn here (FIPS 203, algorithm 20).
    let (ciphertext, from_kem) = kem.encapsulate_deterministic(&(*m).into());
    let ours = StaticSecret::from(ephemeral);
    let from_x = ours.diffie_hellman(&theirs);
    if !from_x.was_contributory() {
        return Err(code("BAD_LOCK"));
    }
    let public = PublicKey::from(&ours);
    let key = seal_key(&from_kem, from_x.as_bytes(), lock, &ciphertext, public.as_bytes())?;
    let body = ChaCha20Poly1305::new(&key)
        .encrypt(&Nonce::default(), Payload { msg: text, aad: id.as_bytes() })
        .map_err(|_| code("CANNOT_SEAL"))?;
    let mut sealed = Vec::with_capacity(1 + KEM_CIPHERTEXT + X_PUBLIC + body.len());
    sealed.push(VERSION);
    sealed.extend_from_slice(&ciphertext);
    sealed.extend_from_slice(public.as_bytes());
    sealed.extend_from_slice(&body);
    Ok(sealed)
}
