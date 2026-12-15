//! The whole pickup against a LOCAL copy of BNB Smart Chain mainnet, made by Foundry's anvil. Nothing here reaches
//! the real network except anvil reading the chain's state. Run with:
//! `cargo test -p benchdrop-core --test fork -- --ignored --nocapture`

use benchdrop_core::abi::{self, address, uint};
use benchdrop_core::address::taproot_program;
use benchdrop_core::alloy_primitives::{Address, U256, address as addr};
use benchdrop_core::chain::Chain;
use benchdrop_core::link::{Bench, Drop, Key};
use benchdrop_core::pickup::{
    BRIDGE, BTCB, SLIPPAGE_BPS, Step, check_deployment, estimate_pickup, pickup_as_rune, token_balance,
};
use benchdrop_core::{Error, Result};
use serde_json::json;
use std::process::{Child, Command, Stdio};

const BNBENCH_COIN: Address = addr!("1168c69d4c7e961Af6d22c63205088C02323c0bE");
const ADDRESS: &str = "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr";
const PORT: u16 = 8563;

struct Anvil(Child);
impl std::ops::Drop for Anvil {
    fn drop(&mut self) {
        let _ = self.0.kill();
    }
}

fn bnb(text: &str) -> U256 {
    let (whole, part) = text.split_once('.').unwrap_or((text, ""));
    U256::from_str_radix(&format!("{whole}{part:0<18}"), 10).unwrap()
}

async fn funded(chain: &Chain, amount: &str) -> Key {
    let key = Drop::create(Bench::Coin(BNBENCH_COIN)).unwrap().courier().unwrap();
    chain.request("anvil_setBalance", json!([key.address(), format!("{:#x}", bnb(amount))])).await.unwrap();
    key
}

async fn sent(chain: &Chain, who: Address) -> u64 {
    chain
        .request("eth_getTransactionCount", json!([who, "latest"]))
        .await
        .unwrap()
        .as_str()
        .map(|h| u64::from_str_radix(&h[2..], 16).unwrap())
        .unwrap()
}

async fn run(
    chain: &Chain,
    key: &Key,
    token: Address,
    to: &str,
    stop_at: Option<Step>,
    steps: &mut Vec<Step>,
) -> Result<benchdrop_core::pickup::PickupResult> {
    let mut on_step = |s: Step| {
        if Some(s) == stop_at {
            return Err(Error::Code("CRASH"));
        }
        steps.push(s);
        Ok(())
    };
    pickup_as_rune(chain, key, token, to, SLIPPAGE_BPS, &mut on_step).await
}

#[tokio::test]
#[ignore = "needs Foundry's anvil and a BNB Chain node to copy from"]
async fn pickup_on_a_mainnet_fork() {
    let from = std::env::var("BSC_FORK_URL")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "https://bsc-dataseed.bnbchain.org".into());
    let _anvil = Anvil(
        Command::new("anvil")
            .args(["--fork-url", &from, "--port", &PORT.to_string(), "--silent"])
            .stdout(Stdio::null())
            .spawn()
            .expect("anvil"),
    );
    let chain = Chain::new(vec![format!("http://127.0.0.1:{PORT}")], 100);
    for i in 0.. {
        if chain.chain_id().await.is_ok() {
            break;
        }
        assert!(i < 120, "anvil did not start");
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    let unit = U256::from(10).pow(U256::from(12));

    // finds the contracts it trusts
    check_deployment(&chain).await.unwrap();

    // turns BNB into a Rune withdrawal for the right Bitcoin address
    let key = funded(&chain, "0.1").await;
    let mut steps = vec![];
    let r = run(&chain, &key, BNBENCH_COIN, ADDRESS, None, &mut steps).await.unwrap();
    assert_eq!(steps, [Step::Buying, Step::Approving, Step::Bridging]);
    let w = chain
        .read(BRIDGE, abi::call("withdrawals(address,uint64)", &[address(BNBENCH_COIN), uint(U256::from(r.seq))]))
        .await
        .unwrap();
    assert_eq!(abi::as_address(&w, 0).unwrap(), key.address());
    assert_eq!(abi::as_uint(&w, 1).unwrap(), r.amount);
    assert_eq!(abi::word(&w, 2).unwrap(), taproot_program(ADDRESS).unwrap());
    assert_eq!(abi::as_uint(&w, 3).unwrap(), U256::from(1));
    assert!(r.rune_units > U256::ZERO);
    assert!(token_balance(&chain, BNBENCH_COIN, key.address()).await.unwrap() < unit, "under one Rune unit left");
    let left = chain.balance(key.address()).await.unwrap();
    println!("0.1 BNB became {} Rune units; {left} wei BNB left over", r.rune_units);

    // carries on after a crash between buying and bridging, without buying twice
    let key = funded(&chain, "0.1").await;
    let crashed = run(&chain, &key, BNBENCH_COIN, ADDRESS, Some(Step::Approving), &mut vec![]).await;
    assert_eq!(crashed.unwrap_err(), Error::Code("CRASH"));
    let bought = token_balance(&chain, BNBENCH_COIN, key.address()).await.unwrap();
    assert!(bought > U256::ZERO);
    let mut steps = vec![];
    let r = run(&chain, &key, BNBENCH_COIN, ADDRESS, None, &mut steps).await.unwrap();
    assert_eq!(steps, [Step::Approving, Step::Bridging]);
    assert_eq!(r.amount, bought - bought % unit);

    // estimates a pickup before any BNB has arrived, to within 1%
    let empty = Drop::create(Bench::Coin(BNBENCH_COIN)).unwrap().courier().unwrap().address();
    let guess = estimate_pickup(&chain, BNBENCH_COIN, bnb("0.1"), empty).await.unwrap();
    let key = funded(&chain, "0.1").await;
    let amount = run(&chain, &key, BNBENCH_COIN, ADDRESS, None, &mut vec![]).await.unwrap().amount;
    let off = guess.abs_diff(amount) * U256::from(10_000) / amount;
    assert!(off < U256::from(100), "estimate {guess} against {amount}");

    // asks for the bridge fee when coins came back but the fee did not
    let key = funded(&chain, "0.1").await;
    assert!(run(&chain, &key, BNBENCH_COIN, ADDRESS, Some(Step::Approving), &mut vec![]).await.is_err());
    chain.request("anvil_setBalance", json!([key.address(), format!("{:#x}", bnb("0.001"))])).await.unwrap();
    assert_eq!(
        run(&chain, &key, BNBENCH_COIN, ADDRESS, None, &mut vec![]).await.unwrap_err(),
        Error::Code("NEEDS_FEE")
    );

    // spends nothing when the drop is empty, too small for the fee, or aimed at BNBench itself
    for (amount, to, error) in [
        ("0", ADDRESS, "NOT_FUNDED"),
        ("0.002", ADDRESS, "NOT_FUNDED"),
        ("0.1", "bc1p7tl5r789wjlzn8r4h0vzxvavnksxld5heldah8wtu2m874qtz7gqp8h9gs", "BNBENCH_ADDRESS"),
    ] {
        let key = funded(&chain, amount).await;
        assert_eq!(run(&chain, &key, BNBENCH_COIN, to, None, &mut vec![]).await.unwrap_err(), Error::Code(error));
        assert_eq!(sent(&chain, key.address()).await, 0);
    }

    // buys nothing for a token whose Rune is not ready
    let key = funded(&chain, "0.1").await;
    assert_eq!(run(&chain, &key, BTCB, ADDRESS, None, &mut vec![]).await.unwrap_err(), Error::Code("RUNE_NOT_READY"));
    assert_eq!(sent(&chain, key.address()).await, 0);
}
