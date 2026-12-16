//! The Rust core must give exactly the answers the TypeScript version gave (commit 3ee9746): the same keys from
//! the same link, the same signatures, the same verdict on every address. `vectors.json` holds those answers.

use benchdrop_core::address::{address_ok, taproot_program, to_checksum};
use benchdrop_core::alloy_primitives::{U256, hex};
use benchdrop_core::link::{Bench, Drop};
use benchdrop_core::near::{Asset, Balance, Held, check_transfer, held_coins, sign_payload, versioned_nonce};
use benchdrop_core::time::iso;
use serde_json::Value;
use std::sync::LazyLock;

static V: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("vectors.json")).expect("vectors"));

fn s(v: &Value) -> &str {
    v.as_str().expect("text")
}
fn bytes<const N: usize>(v: &Value) -> [u8; N] {
    hex::decode(s(v)).expect("hex").try_into().expect("length")
}
fn drop(bench: &str, secret: &Value) -> Drop {
    Drop::from_secret(Bench::parse(bench).expect("bench"), bytes(secret))
}

#[test]
fn same_link_and_keys_from_the_same_secret() {
    let origin = s(&V["origin"]);
    for k in V["keys"].as_array().unwrap() {
        let d = drop(s(&k["bench"]), &k["secret"]);
        assert_eq!(d.link(origin), s(&k["link"]));
        assert_eq!(to_checksum(&d.vault().unwrap().address()), s(&k["vault"]));
        assert_eq!(to_checksum(&d.courier().unwrap().address()), s(&k["courier"]));
    }
}

#[test]
fn same_verdict_on_every_pasted_link() {
    let origin = s(&V["origin"]);
    let cases = V["links"].as_array().unwrap();
    for c in cases {
        let link = s(&c["link"]);
        match Drop::open(link) {
            Ok(d) => {
                assert!(c.get("err").is_none(), "TypeScript refused {link:?}, Rust took it");
                assert_eq!(d.bench.to_string(), s(&c["bench"]), "{link}");
                assert_eq!(d.link(origin), s(&c["again"]), "{link}");
                assert_eq!(to_checksum(&d.vault().unwrap().address()), s(&c["vault"]), "{link}");
            }
            Err(e) => assert_eq!(Some(e.to_string().as_str()), c["err"].as_str(), "{link:?}"),
        }
    }
    assert!(cases.len() > 1000);
}

#[test]
fn same_signatures() {
    for c in V["signatures"].as_array().unwrap() {
        let vault = drop("BTC", &c["secret"]).vault().unwrap();
        assert_eq!(sign_payload(&vault, s(&c["payload"])).unwrap(), s(&c["signature"]), "{:?}", c["payload"]);
    }
}

#[test]
fn same_nonce_and_time_text() {
    for c in V["nonces"].as_array().unwrap() {
        let (now, deadline) = (c["now"].as_u64().unwrap(), c["deadline"].as_u64().unwrap());
        assert_eq!(versioned_nonce(bytes(&c["salt"]), now, deadline, bytes(&c["random"])), s(&c["nonce"]));
        assert_eq!(iso(deadline), s(&c["iso"]));
    }
    for c in V["times"].as_array().unwrap() {
        assert_eq!(iso(c["ms"].as_u64().unwrap()), s(&c["iso"]));
    }
}

#[test]
fn same_verdict_on_every_address() {
    let cases = V["addresses"].as_array().unwrap();
    for c in cases {
        let a = s(&c["s"]);
        // the vectors come from the old TypeScript core, which had no SOL: see sol_addresses
        for asset in Asset::ALL.into_iter().filter(|a| c.get(a.name()).is_some()) {
            assert_eq!(address_ok(asset, a), c[asset.name()].as_bool().unwrap(), "{} {a:?}", asset.name());
        }
        match taproot_program(a) {
            Ok(p) => assert_eq!(format!("0x{}", hex::encode(p)), s(&c["taproot"]["ok"]), "{a:?}"),
            Err(e) => assert_eq!(e.to_string(), s(&c["taproot"]["err"]), "{a:?}"),
        }
    }
    assert!(cases.len() > 5000);
}

#[test]
fn same_verdict_on_what_the_key_may_sign() {
    for c in V["transfers"].as_array().unwrap() {
        let want = Held { asset: Asset::parse(s(&c["asset"])).unwrap(), amount: s(&c["amount"]).parse().unwrap() };
        let ok =
            check_transfer(s(&c["standard"]), s(&c["payload"]), &want, s(&c["vault"]), s(&c["depositAddress"])).is_ok();
        assert_eq!(ok, c["ok"].as_bool().unwrap(), "{}", s(&c["payload"]));
    }
}

#[test]
fn same_reading_of_a_private_balance() {
    for c in V["held"].as_array().unwrap() {
        let balances: Vec<Balance> = serde_json::from_value(c["balances"].clone()).unwrap();
        let got: Vec<(&str, String)> =
            held_coins(&balances).unwrap().iter().map(|h| (h.asset.name(), h.amount.to_string())).collect();
        let want: Vec<(&str, String)> =
            c["held"].as_array().unwrap().iter().map(|h| (s(&h["asset"]), s(&h["amount"]).to_owned())).collect();
        assert_eq!(got, want);
    }
    let _ = U256::ZERO;
}

#[test]
fn sol_addresses() {
    for ok in ["9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", "11111111111111111111111111111111"] {
        assert!(address_ok(Asset::Sol, ok), "{ok}");
    }
    for bad in [
        "",
        "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYd",
        "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM1",
        "0WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
        "0x1168c69d4c7e961Af6d22c63205088C02323c0bE",
        "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
    ] {
        assert!(!address_ok(Asset::Sol, bad), "{bad}");
    }
    assert_eq!(Asset::parse("SOL"), Some(Asset::Sol));
    assert_eq!(Asset::Sol.decimals(), 9);
}
