//! Benchdrop addresses and sealed drops: against a second implementation (sealed-vectors.json, made by
//! sealed-vectors.mjs with other people's code), and against what must never open.

use benchdrop_core::alloy_primitives::hex;
use benchdrop_core::sealed::{
    LOCK_BYTES, MAX_SEALED, MAX_TEXT, Receiver, address_id, is_address_id, seal, seal_with, token_hash,
};
use serde_json::Value;

fn vectors() -> Vec<Value> {
    serde_json::from_str(include_str!("sealed-vectors.json")).unwrap()
}

fn bytes(v: &Value, key: &str) -> Vec<u8> {
    hex::decode(v[key].as_str().unwrap()).unwrap()
}

fn fixed(v: &Value, key: &str) -> [u8; 32] {
    bytes(v, key).try_into().unwrap()
}

fn somebody(n: u8) -> Receiver {
    Receiver::from_seed(&[n; 32]).unwrap()
}

#[test]
fn makes_the_same_address_as_the_other_implementation() {
    let all = vectors();
    assert_eq!(all.len(), 12);
    for v in &all {
        let r = Receiver::from_seed(&bytes(v, "seed")).unwrap();
        assert_eq!(hex::encode(r.lock()), v["lock"].as_str().unwrap());
        assert_eq!(r.token(), fixed(v, "token"));
        assert_eq!(r.read(), fixed(v, "read"));
        assert_eq!(r.id().unwrap(), v["id"].as_str().unwrap());
        assert_eq!(address_id(&bytes(v, "lock"), &fixed(v, "read")).unwrap(), v["id"].as_str().unwrap());
    }
}

#[test]
fn opens_what_the_other_implementation_sealed() {
    for v in &vectors() {
        let r = Receiver::from_seed(&bytes(v, "seed")).unwrap();
        assert_eq!(r.open(&bytes(v, "sealed")).unwrap(), bytes(v, "text"));
    }
}

#[test]
fn seals_byte_for_byte_like_the_other_implementation() {
    for v in &vectors() {
        let sealed = seal_with(
            v["id"].as_str().unwrap(),
            &bytes(v, "lock"),
            &fixed(v, "read"),
            &bytes(v, "text"),
            &fixed(v, "m"),
            fixed(v, "ephemeral"),
        )
        .unwrap();
        assert_eq!(hex::encode(sealed), v["sealed"].as_str().unwrap());
    }
}

#[test]
fn a_sealed_drop_opens_for_its_address_and_no_other() {
    let (ana, ben) = (somebody(1), somebody(2));
    let text = b"1.BTC.secret";
    let sealed = seal(&ana.id().unwrap(), &ana.lock(), &ana.read(), text).unwrap();
    assert!(sealed.len() <= MAX_SEALED);
    assert_eq!(ana.open(&sealed).unwrap(), text);
    assert_eq!(ben.open(&sealed).unwrap_err().code(), Some("CANNOT_OPEN"));
    // Sealing the same text twice never gives the same bytes: nothing ties two drops to one sender.
    assert_ne!(sealed, seal(&ana.id().unwrap(), &ana.lock(), &ana.read(), text).unwrap());
}

#[test]
fn any_changed_byte_stops_it_opening() {
    let ana = somebody(3);
    let sealed = seal(&ana.id().unwrap(), &ana.lock(), &ana.read(), b"1.BNB.secret").unwrap();
    // Every part of it: the version, the ML-KEM ciphertext, the X25519 key, the text and its tag.
    for at in [0, 1, 500, 1088, 1089, 1100, 1120, 1121, sealed.len() - 17, sealed.len() - 1] {
        let mut changed = sealed.clone();
        changed[at] ^= 1;
        assert_eq!(ana.open(&changed).unwrap_err().code(), Some("CANNOT_OPEN"), "byte {at}");
    }
    for cut in [0, 1, 1088, 1121, sealed.len() - 1] {
        assert_eq!(ana.open(&sealed[..cut]).unwrap_err().code(), Some("CANNOT_OPEN"), "cut at {cut}");
    }
    let mut longer = sealed.clone();
    longer.push(0);
    assert!(ana.open(&longer).is_err());
    assert!(ana.open(&vec![1; MAX_SEALED + 1]).is_err());
}

#[test]
fn a_swapped_lock_is_caught_before_anything_is_sealed() {
    let (ana, eve) = (somebody(4), somebody(5));
    let id = ana.id().unwrap();
    // A server that hands out its own lock, or its own read hash, under Ana's address.
    assert_eq!(seal(&id, &eve.lock(), &eve.read(), b"x").unwrap_err().code(), Some("BAD_ADDRESS"));
    assert_eq!(seal(&id, &ana.lock(), &eve.read(), b"x").unwrap_err().code(), Some("BAD_ADDRESS"));
    assert_eq!(seal(&id, &eve.lock(), &ana.read(), b"x").unwrap_err().code(), Some("BAD_ADDRESS"));
    // Half of each: Ana's ML-KEM key with Eve's X25519 key, and the other way round.
    let mixed = [&ana.lock()[..1184], &eve.lock()[1184..]].concat();
    assert_eq!(seal(&id, &mixed, &ana.read(), b"x").unwrap_err().code(), Some("BAD_ADDRESS"));
    let mixed = [&eve.lock()[..1184], &ana.lock()[1184..]].concat();
    assert_eq!(seal(&id, &mixed, &ana.read(), b"x").unwrap_err().code(), Some("BAD_ADDRESS"));
}

#[test]
fn a_drop_sealed_for_one_address_does_not_open_under_another_name_for_the_same_keys() {
    // The address is part of what is sealed: a blob moved to a different inbox is refused.
    let ana = somebody(6);
    let other_read = token_hash(b"another token");
    let other_id = address_id(&ana.lock(), &other_read).unwrap();
    assert_ne!(other_id, ana.id().unwrap());
    let sealed = seal(&other_id, &ana.lock(), &other_read, b"x").unwrap();
    assert_eq!(ana.open(&sealed).unwrap_err().code(), Some("CANNOT_OPEN"));
}

#[test]
fn refuses_locks_seeds_and_texts_of_the_wrong_shape() {
    let ana = somebody(7);
    let (id, lock, read) = (ana.id().unwrap(), ana.lock(), ana.read());
    assert_eq!(lock.len(), LOCK_BYTES);
    assert_eq!(address_id(&lock[..LOCK_BYTES - 1], &read).unwrap_err().code(), Some("BAD_LOCK"));
    assert_eq!(address_id(&[lock.clone(), vec![0]].concat(), &read).unwrap_err().code(), Some("BAD_LOCK"));
    // Not a well-formed ML-KEM key: every coefficient above the modulus.
    let mut bad = lock.clone();
    bad[..1152].fill(0xff);
    assert_eq!(address_id(&bad, &read).unwrap_err().code(), Some("BAD_LOCK"));
    // An X25519 key that gives everybody the same shared secret.
    let mut weak = lock.clone();
    weak[1184..].fill(0);
    let weak_id = address_id(&weak, &read).unwrap();
    assert_eq!(seal(&weak_id, &weak, &read, b"x").unwrap_err().code(), Some("BAD_LOCK"));
    assert_eq!(seal(&id, &lock, &read, b"").unwrap_err().code(), Some("BAD_TEXT"));
    assert_eq!(seal(&id, &lock, &read, &[b'x'; MAX_TEXT + 1]).unwrap_err().code(), Some("BAD_TEXT"));
    assert!(seal(&id, &lock, &read, &[b'x'; MAX_TEXT]).is_ok());
    for n in [0, 31, 33, 64] {
        assert_eq!(Receiver::from_seed(&vec![9; n]).unwrap_err().code(), Some("BAD_SEED"));
    }
}

#[test]
fn an_address_has_a_fixed_shape_and_hides_its_keys() {
    let ana = somebody(8);
    let id = ana.id().unwrap();
    assert!(is_address_id(&id), "{id}");
    assert!(id.bytes().all(|c| c.is_ascii_alphanumeric()));
    for s in
        ["", "abc", "../../etc/passwd", &format!("{id}x"), &id[1..], &id.replace(|c: char| c.is_ascii_digit(), "0")]
    {
        assert!(!is_address_id(s) || s == id, "{s}");
    }
    assert!(!is_address_id("0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"));
    assert_eq!(format!("{ana:?}"), "Receiver { .. }");
    assert_ne!(somebody(9).id().unwrap(), id);
    assert_eq!(somebody(8).id().unwrap(), id);
}
