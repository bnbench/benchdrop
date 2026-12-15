use benchdrop_core::abi::{selector, topic};
use benchdrop_core::address::{taproot_program, to_checksum};
use benchdrop_core::alloy_primitives::hex;
use benchdrop_core::link::{Bench, Drop};
use benchdrop_core::near::{Asset, Held, check_transfer, sign_in_payload};

const TOKEN: &str = "0x1168c69d4c7e961Af6d22c63205088C02323c0bE";

#[test]
fn a_new_link_opens_the_same_two_different_keys() {
    let d = Drop::create(Bench::parse(TOKEN).unwrap()).unwrap();
    let back = Drop::open(&d.link("https://drop.example")).unwrap();
    assert_eq!(back, d);
    let (vault, courier) = (d.vault().unwrap().address(), d.courier().unwrap().address());
    assert_eq!(back.vault().unwrap().address(), vault);
    assert_ne!(vault, courier);
}

#[test]
fn keeps_the_secret_out_of_everything_a_server_sees() {
    let d = Drop::create(Bench::Real(Asset::Btc)).unwrap();
    let link = d.link("https://drop.example/some/page?x=1");
    assert!(link.starts_with("https://drop.example/pickup#1.BTC."), "{link}");
    assert!(!format!("{d:?}").contains(link.rsplit('.').next().unwrap()), "Debug must not print the secret");
}

#[test]
fn derives_fixed_keys_so_old_links_keep_working() {
    let d = Drop::from_secret(Bench::parse(TOKEN).unwrap(), [7; 32]);
    assert_eq!(to_checksum(&d.vault().unwrap().address()), "0x3Bf64B54726D1A0E326f26346C0210261F49DB74");
    assert_eq!(to_checksum(&d.courier().unwrap().address()), "0xf16Ac8BAf00a998Bc974E2CED2A778724E8C0c95");
}

#[test]
fn decodes_the_bip86_test_vector() {
    let p = taproot_program("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr").unwrap();
    assert_eq!(hex::encode(p), "a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c");
}

#[test]
fn signs_in_with_the_payload_near_expects() {
    let p = sign_in_payload("0xAbC0000000000000000000000000000000000001", 1_000, [1, 2, 3, 4], [9; 7]);
    assert!(p.starts_with(r#"{"signer_id":"0xabc0000000000000000000000000000000000001","verifying_contract":"intents.near","deadline":"1970-01-01T00:05:01.000Z","nonce":""#), "{p}");
    assert!(p.ends_with(r#"","intents":[]}"#), "{p}");
}

#[test]
fn refuses_to_sign_a_transfer_to_anyone_else() {
    let vault = "0x8462E0a163c3863aa8169e778289a171134fb385";
    let want = Held { asset: Asset::Btc, amount: "60000".parse().unwrap() };
    let payload = |to: &str| {
        format!(
            r#"{{"verifying_contract":"intents.far","signer_id":"{}","intents":[{{"intent":"transfer","receiver_id":"{to}","tokens":{{"nep141:nbtc.bridge.near":"60000"}}}}]}}"#,
            vault.to_lowercase()
        )
    };
    assert!(check_transfer("erc191", &payload("quote"), &want, vault, "quote").is_ok());
    assert_eq!(
        check_transfer("erc191", &payload("thief.near"), &want, vault, "quote").unwrap_err().to_string(),
        "UNEXPECTED_INTENT"
    );
}

#[test]
fn calls_the_contracts_by_their_real_selectors() {
    assert_eq!(hex::encode(selector("balanceOf(address)")), "70a08231");
    assert_eq!(hex::encode(selector("approve(address,uint256)")), "095ea7b3");
    assert_eq!(
        hex::encode(topic("Transfer(address,address,uint256)")),
        "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
    );
}
