//! Turning the BNB in a drop's one-time wallet into a BNBench coin, then into that coin's Rune on Bitcoin.

use crate::abi::{self, address, uint};
use crate::address::taproot_program;
use crate::chain::{Chain, Tx};
use crate::link::Key;
use crate::{Result, error::code};
use alloy_primitives::{Address, B256, U256, address as addr};

/// BNBench on BNB Smart Chain mainnet. [`check_deployment`] re-reads these on chain before any use.
pub const CHAIN_ID: u64 = 56;
pub const BTCB: Address = addr!("7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c");
pub const BRIDGE: Address = addr!("903cadD012Bb5E90b4eC159658588246a9cBf52c");
pub const V1: Set = Set {
    launchpad: addr!("7D1757654BeF45876aB2005Db83DBA5247a1731C"),
    router: addr!("F6e1c14Dc5D6194975D4d403A4b321E4663a198C"),
    v2: false,
};
pub const V2: Set = Set {
    launchpad: addr!("2B4Fc9163fef6213eE4d935f9a4633cf09F6A90B"),
    router: addr!("6cFd6a90135Cf7575e5C9532B0d307fd0682AFF2"),
    v2: true,
};

/// BNBench's own Taproot addresses: custody, and the bench that holds the plaques. Runes sent there would not
/// reach the person picking up.
const NOT_A_PICKUP_ADDRESS: [&str; 2] = [
    "bc1p7tl5r789wjlzn8r4h0vzxvavnksxld5heldah8wtu2m874qtz7gqp8h9gs",
    "bc1pawgj2c7x9dyqjf7077nzshmcmxm63yfv770heak6s5jzc3aecdfszgylkz",
];

/// Gas kept back for the buy, the approval and the bridge call together. They use about half of it.
const GAS_RESERVE: u64 = 1_200_000;
const BPS: u64 = 10_000;
pub const SLIPPAGE_BPS: u64 = 300;

/// One of BNBench's two contract sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Set {
    pub launchpad: Address,
    pub router: Address,
    v2: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Buying,
    Approving,
    Bridging,
}

impl Step {
    pub fn name(self) -> &'static str {
        match self {
            Step::Buying => "buying",
            Step::Approving => "approving",
            Step::Bridging => "bridging",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PickupResult {
    pub seq: u64,
    pub amount: U256,
    /// Rune units, 6 decimals.
    pub rune_units: U256,
    pub buy: Option<B256>,
    pub approve: Option<B256>,
    pub bridge: B256,
}

/// The bridge's settings for one coin.
struct Coin {
    enabled: bool,
    unit_scale: U256,
}

/// Re-reads the addresses this code trusts. Fails if the chain does not agree with them.
pub async fn check_deployment(chain: &Chain) -> Result<()> {
    if chain.chain_id().await? != CHAIN_ID {
        return Err(code("WRONG_CHAIN"));
    }
    for set in [V1, V2] {
        let (launchpad, btcb) = futures::try_join!(
            chain.read(set.router, abi::call("launchpad()", &[])),
            chain.read(set.router, abi::call("btcb()", &[])),
        )?;
        if abi::as_address(&launchpad, 0)? != set.launchpad || abi::as_address(&btcb, 0)? != BTCB {
            return Err(code("DEPLOYMENT_MISMATCH"));
        }
    }
    Ok(())
}

async fn set_of(chain: &Chain, token: Address) -> Result<Set> {
    let is_token = |set: Set| async move {
        abi::as_bool(&chain.read(set.launchpad, abi::call("isToken(address)", &[address(token)])).await?, 0)
    };
    let (one, two) = futures::try_join!(is_token(V1), is_token(V2))?;
    match (one, two) {
        (true, _) => Ok(V1),
        (_, true) => Ok(V2),
        _ => Err(code("NOT_A_BNBENCH_COIN")),
    }
}

fn buy_tx(set: Set, token: Address, value: U256, least: U256, who: Address) -> Tx {
    let data = if set.v2 {
        abi::call(
            "buyWithBNB(address,uint256,address,address)",
            &[address(token), uint(least), address(who), address(Address::ZERO)],
        )
    } else {
        abi::call("buyWithBNB(address,uint256,address)", &[address(token), uint(least), address(who)])
    };
    Tx { from: who, to: set.router, data, value }
}

/// A dry run of the buy: what it gives after every fee. `pretend` runs it as if the wallet already held the BNB.
async fn dry_buy(chain: &Chain, set: Set, token: Address, value: U256, who: Address, pretend: bool) -> Result<U256> {
    let balance = pretend.then(|| value * U256::from(2) + U256::from(10).pow(U256::from(18)));
    abi::as_uint(&chain.call(&buy_tx(set, token, value, U256::ZERO, who), balance).await?, 0)
}

/// BNB left to buy with, after the bridge fee and the gas for all three transactions. Zero when there is none.
fn spendable(bnb: U256, fee: U256, gas_price: U256) -> U256 {
    bnb.saturating_sub(fee).saturating_sub(U256::from(GAS_RESERVE) * gas_price)
}

async fn withdrawal_fee(chain: &Chain) -> Result<U256> {
    abi::as_uint(&chain.read(BRIDGE, abi::call("withdrawalFee()", &[])).await?, 0)
}

/// Coins a pickup of `bnb` would send to Bitcoin right now, after the bridge fee, gas and trading fees.
pub async fn estimate_pickup(chain: &Chain, token: Address, bnb: U256, courier: Address) -> Result<U256> {
    let (set, fee, gas_price) = futures::try_join!(set_of(chain, token), withdrawal_fee(chain), chain.gas_price())?;
    let spend = spendable(bnb, fee, gas_price);
    if spend.is_zero() {
        return Ok(U256::ZERO);
    }
    dry_buy(chain, set, token, spend, courier, true).await
}

pub async fn token_balance(chain: &Chain, token: Address, who: Address) -> Result<U256> {
    abi::as_uint(&chain.read(token, abi::call("balanceOf(address)", &[address(who)])).await?, 0)
}

/// Turns the BNB in the one-time wallet into the coin's Rune at `bitcoin_address`. Safe to call again after a
/// crash: coins already bought are bridged, never bought twice. `on_step` hears each step as it starts; an error
/// from it stops the pickup there.
pub async fn pickup_as_rune(
    chain: &Chain,
    wallet: &Key,
    token: Address,
    bitcoin_address: &str,
    slippage_bps: u64,
    on_step: &mut dyn FnMut(Step) -> Result<()>,
) -> Result<PickupResult> {
    let me = wallet.address();
    let program = taproot_program(bitcoin_address)?;
    if NOT_A_PICKUP_ADDRESS.iter().any(|a| taproot_program(a).is_ok_and(|p| p == program)) {
        return Err(code("BNBENCH_ADDRESS"));
    }

    let (paused, coin, fee, limits) = futures::try_join!(
        chain.read(BRIDGE, abi::call("paused()", &[])),
        chain.read(BRIDGE, abi::call("coins(address)", &[address(token)])),
        withdrawal_fee(chain),
        chain.read(BRIDGE, abi::call("limits(address)", &[address(token)])),
    )?;
    // Checked before spending anything: a coin that cannot cross yet must not be bought.
    if abi::as_bool(&paused, 0)? {
        return Err(code("BRIDGE_PAUSED"));
    }
    // struct Coin { bool registered; bool enabled; uint64 runeBlock; uint32 runeTx; uint256 unitScale; uint64 nextSeq; }
    let coin = Coin { enabled: abi::as_bool(&coin, 1)?, unit_scale: abi::as_uint(&coin, 4)? };
    if !coin.enabled || coin.unit_scale.is_zero() {
        return Err(code("RUNE_NOT_READY"));
    }
    let min_withdrawal = abi::as_uint(&limits, 0)?;

    let sendable = || async {
        let balance = token_balance(chain, token, me).await?;
        Ok::<_, crate::Error>(balance - balance % coin.unit_scale)
    };
    let floor = min_withdrawal.max(coin.unit_scale);
    let mut result = PickupResult {
        seq: 0,
        amount: U256::ZERO,
        rune_units: U256::ZERO,
        buy: None,
        approve: None,
        bridge: B256::ZERO,
    };

    let mut amount = sendable().await?;
    if amount < floor {
        let (bnb, gas_price) = futures::try_join!(chain.balance(me), chain.gas_price())?;
        let spend = spendable(bnb, fee, gas_price);
        if spend.is_zero() {
            return Err(code("NOT_FUNDED"));
        }
        on_step(Step::Buying)?;
        let set = set_of(chain, token).await?;
        // The transaction refuses anything much worse than the dry run.
        let least =
            dry_buy(chain, set, token, spend, me, false).await? * U256::from(BPS - slippage_bps) / U256::from(BPS);
        if least < floor {
            return Err(code("TOO_SMALL"));
        }
        let hash = chain.send(wallet, &buy_tx(set, token, spend, least, me)).await?;
        result.buy = Some(hash);
        chain.mined(hash).await?;
        amount = sendable().await?;
        if amount < floor {
            return Err(code("TOO_SMALL"));
        }
    }

    // A refunded crossing leaves the coins here but not the fee that was paid for it.
    if chain.balance(me).await? <= fee {
        return Err(code("NEEDS_FEE"));
    }

    let allowance = abi::as_uint(
        &chain.read(token, abi::call("allowance(address,address)", &[address(me), address(BRIDGE)])).await?,
        0,
    )?;
    if allowance < amount {
        on_step(Step::Approving)?;
        let data = abi::call("approve(address,uint256)", &[address(BRIDGE), uint(amount)]);
        let hash = chain.send(wallet, &Tx { from: me, to: token, data, value: U256::ZERO }).await?;
        result.approve = Some(hash);
        chain.mined(hash).await?;
    }

    on_step(Step::Bridging)?;
    let data = abi::call("bridgeToRune(address,uint256,bytes32)", &[address(token), uint(amount), program]);
    let hash = chain.send(wallet, &Tx { from: me, to: BRIDGE, data, value: fee }).await?;
    let logs = chain.mined(hash).await?;
    let requested = abi::topic("WithdrawalRequested(address,uint64,address,uint256,bytes32)");
    let event = logs
        .iter()
        .find(|l| l.address == BRIDGE && l.topics.len() == 4 && l.topics[0] == requested)
        .ok_or(code("NO_WITHDRAWAL_EVENT"))?;
    result.seq = U256::from_be_bytes(event.topics[2].0).to::<u64>();
    result.amount = amount;
    result.rune_units = amount / coin.unit_scale;
    result.bridge = hash;
    Ok(result)
}
