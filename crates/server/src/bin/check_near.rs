//! Asks NEAR Intents for prices with a throwaway drop. Every quote is a dry run: no deposit address, no money.
//! Run it with `cargo run -p benchdrop-server --bin check-near`.

use benchdrop_core::address::to_checksum;
use benchdrop_core::link::{Bench, Drop};
use benchdrop_core::near::{Asset, NearIntents};
use benchdrop_core::{Error, Result};
use serde_json::Value;

fn price(q: Value) -> Result<String> {
    let n = |k: &str| q[k].as_str().and_then(|s| s.parse::<f64>().ok()).unwrap_or(f64::NAN);
    Ok(format!(
        "${:.2} in, ${:.2} out, about {} min",
        n("amountInUsd"),
        n("amountOutUsd"),
        (q["timeEstimate"].as_f64().unwrap_or(0.0) / 60.0).round()
    ))
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    let key = std::env::var("NEAR_PARTNER_KEY").ok().filter(|k| !k.is_empty());
    println!("partner key: {}", if key.is_some() { "set" } else { "missing (NEAR_PARTNER_KEY in .env)" });
    let near = NearIntents::new(key);
    let drop =
        Drop::create(Bench::parse("0x1168c69d4c7e961Af6d22c63205088C02323c0bE").expect("bench")).expect("random");
    let vault = drop.vault().expect("key");
    let v = to_checksum(&vault.address());
    let courier = to_checksum(&drop.courier().expect("key").address());
    let mut failed = false;
    let mut check = |name: &str, r: Result<String>| match r {
        Ok(s) => println!("ok    {name}: {s}"),
        Err(e) => {
            failed = true;
            match e {
                Error::Near { status, message } => println!("FAIL  {name}: {status} {message}"),
                e => println!("FAIL  {name}: {e}"),
            }
        }
    };
    let signed_in = async { Ok(format!("{} balances", near.balances(&near.sign_in(&vault).await?).await?.len())) };
    check("sign in with a one-time key", signed_in.await);
    use Asset::*;
    for (asset, amount, refund) in [
        (Btc, 200_000, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"),
        (Zec, 50_000_000, "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs"),
        (Bnb, 10u128.pow(17), courier.as_str()),
        (Sol, 100_000_000, "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
    ] {
        check(
            &format!("leave {}", asset.name()),
            async { price(near.quote_leave(asset, amount, &v, Some(refund), true).await?) }.await,
        );
    }
    for (asset, amount) in [(Btc, 200_000), (Bnb, 10u128.pow(17)), (Zec, 50_000_000)] {
        check(
            &format!("pick up a {} drop", asset.name()),
            async { price(near.quote_pickup(asset, Bnb, amount, &v, &courier, true).await?) }.await,
        );
    }
    // Satoshi Launch: SOL in with refunds into the private balance, then exactly 0.006 BNB at the one-time wallet
    check(
        "leave SOL, refunds to the private balance",
        async { price(near.quote_leave(Sol, 30_000_000, &v, None, true).await?) }.await,
    );
    for asset in [Sol, Zec, Bnb] {
        check(
            &format!("exactly 0.006 BNB from a {} balance", asset.name()),
            async { price(near.quote_pickup_exact_out(asset, Bnb, 6 * 10u128.pow(15), &v, &courier, true).await?) }
                .await,
        );
    }
    for (to, recipient) in
        [(Btc, "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"), (Zec, "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs")]
    {
        check(
            &format!("pick up a BTC drop as real {}", to.name()),
            async { price(near.quote_pickup(Btc, to, 100_000, &v, recipient, true).await?) }.await,
        );
    }
    std::process::exit(i32::from(failed));
}
