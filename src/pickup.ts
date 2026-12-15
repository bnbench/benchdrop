import {
  parseEventLogs,
  type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient,
} from "viem";
import { BNBENCH, ZERO, bridgeAbi, erc20Abi, launchpadAbi, routerAbi, routerV1Abi, routerV2Abi } from "./bnbench";
import { taprootProgram } from "./taproot";

/** BNBench's own Taproot addresses. Runes sent there would not reach the person picking up. */
const NOT_A_PICKUP_ADDRESS = new Set([
  taprootProgram("bc1p7tl5r789wjlzn8r4h0vzxvavnksxld5heldah8wtu2m874qtz7gqp8h9gs"), // custody
  taprootProgram("bc1pawgj2c7x9dyqjf7077nzshmcmxm63yfv770heak6s5jzc3aecdfszgylkz"), // bench (plaques)
]);

/** Gas kept back for the buy, the approval and the bridge call together. They use about half of it. */
const GAS_RESERVE = 1_200_000n;
const BPS = 10_000n;

export type Step = "buying" | "approving" | "bridging";
export interface PickupResult {
  seq: bigint;
  amount: bigint;
  /** Rune units, 6 decimals. */
  runeUnits: bigint;
  txs: { buy?: Hex; approve?: Hex; bridge: Hex };
}

type Set = "v1" | "v2";
type Wallet = WalletClient<Transport, Chain, Account>;

/** Re-reads the addresses this code trusts. Throws if the chain does not agree with them. */
export async function checkDeployment(client: PublicClient): Promise<void> {
  if ((await client.getChainId()) !== BNBENCH.chainId) throw new Error("WRONG_CHAIN");
  for (const set of [BNBENCH.v1, BNBENCH.v2]) {
    const [launchpad, btcb] = await Promise.all([
      client.readContract({ address: set.router, abi: routerAbi, functionName: "launchpad" }),
      client.readContract({ address: set.router, abi: routerAbi, functionName: "btcb" }),
    ]);
    if (launchpad !== set.launchpad || btcb !== BNBENCH.btcb) throw new Error("DEPLOYMENT_MISMATCH");
  }
}

async function setOf(client: PublicClient, token: Address): Promise<Set> {
  const [one, two] = await Promise.all(
    [BNBENCH.v1, BNBENCH.v2].map((s) =>
      client.readContract({ address: s.launchpad, abi: launchpadAbi, functionName: "isToken", args: [token] })),
  );
  if (one) return "v1";
  if (two) return "v2";
  throw new Error("NOT_A_BNBENCH_COIN");
}

/**
 * The node's estimate plus half. The bare estimate is sometimes a little short for a buy: 4 of 60 ran out of gas
 * on a mainnet fork (2026-12-15). Unused gas is not charged.
 */
const roomy = (estimate: bigint) => (estimate * 3n) / 2n;

async function mined(client: PublicClient, hash: Hex) {
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("TX_REVERTED");
  return receipt;
}

/** A dry run of the buy: what it gives after every fee. `pretend` runs it as if the wallet already held the BNB. */
async function dryBuy(client: PublicClient, set: Set, token: Address, value: bigint, who: Address, pretend = false): Promise<bigint> {
  const extra = pretend ? { stateOverride: [{ address: who, balance: value * 2n + 10n ** 18n }] } : {};
  const call = { functionName: "buyWithBNB", account: who, value, ...extra } as const;
  const { result } = set === "v1"
    ? await client.simulateContract({ ...call, address: BNBENCH.v1.router, abi: routerV1Abi, args: [token, 0n, who] })
    : await client.simulateContract({ ...call, address: BNBENCH.v2.router, abi: routerV2Abi, args: [token, 0n, who, ZERO] });
  return result;
}

/** Coins a pickup of `bnb` would send to Bitcoin right now, after the bridge fee, gas and trading fees. */
export async function estimatePickup(client: PublicClient, token: Address, bnb: bigint, courier: Address): Promise<bigint> {
  const [set, fee, gasPrice] = await Promise.all([
    setOf(client, token),
    client.readContract({ address: BNBENCH.bridge, abi: bridgeAbi, functionName: "withdrawalFee" }),
    client.getGasPrice(),
  ]);
  const spend = bnb - fee - GAS_RESERVE * gasPrice;
  return spend > 0n ? dryBuy(client, set, token, spend, courier, true) : 0n;
}

async function buy(client: PublicClient, wallet: Wallet, token: Address, value: bigint, slippageBps: bigint, floor: bigint) {
  const me = wallet.account.address;
  const set = await setOf(client, token);
  // The transaction refuses anything much worse than the dry run.
  const least = ((await dryBuy(client, set, token, value, me)) * (BPS - slippageBps)) / BPS;
  if (least < floor) throw new Error("TOO_SMALL");
  if (set === "v1") {
    const call = { address: BNBENCH.v1.router, abi: routerV1Abi, functionName: "buyWithBNB", args: [token, least, me], value } as const;
    return wallet.writeContract({ ...call, gas: roomy(await client.estimateContractGas({ ...call, account: me })) });
  }
  const call = { address: BNBENCH.v2.router, abi: routerV2Abi, functionName: "buyWithBNB", args: [token, least, me, ZERO], value } as const;
  return wallet.writeContract({ ...call, gas: roomy(await client.estimateContractGas({ ...call, account: me })) });
}

/**
 * Turns the BNB in the one-time wallet into the coin's Rune at `bitcoinAddress`.
 * Safe to call again after a crash: coins already bought are bridged, never bought twice.
 */
export async function pickupAsRune(opts: {
  client: PublicClient;
  wallet: Wallet;
  token: Address;
  bitcoinAddress: string;
  slippageBps?: bigint;
  onStep?: (step: Step) => void;
}): Promise<PickupResult> {
  const { client, wallet, token, slippageBps = 300n, onStep } = opts;
  const me = wallet.account.address;
  const program = taprootProgram(opts.bitcoinAddress);
  if (NOT_A_PICKUP_ADDRESS.has(program)) throw new Error("BNBENCH_ADDRESS");

  const bridge = { address: BNBENCH.bridge, abi: bridgeAbi } as const;
  const [paused, coin, fee, [minWithdrawal]] = await Promise.all([
    client.readContract({ ...bridge, functionName: "paused" }),
    client.readContract({ ...bridge, functionName: "coins", args: [token] }),
    client.readContract({ ...bridge, functionName: "withdrawalFee" }),
    client.readContract({ ...bridge, functionName: "limits", args: [token] }),
  ]);
  // Checked before spending anything: a coin that cannot cross yet must not be bought.
  if (paused) throw new Error("BRIDGE_PAUSED");
  if (!coin.enabled) throw new Error("RUNE_NOT_READY");

  const sendable = async () => {
    const balance = await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [me] });
    return balance - (balance % coin.unitScale);
  };
  const floor = minWithdrawal > coin.unitScale ? minWithdrawal : coin.unitScale;
  const txs: Partial<PickupResult["txs"]> = {};

  let amount = await sendable();
  if (amount < floor) {
    const [bnb, gasPrice] = await Promise.all([client.getBalance({ address: me }), client.getGasPrice()]);
    const spend = bnb - fee - GAS_RESERVE * gasPrice;
    if (spend <= 0n) throw new Error("NOT_FUNDED");
    onStep?.("buying");
    txs.buy = await buy(client, wallet, token, spend, slippageBps, floor);
    await mined(client, txs.buy);
    amount = await sendable();
    if (amount < floor) throw new Error("TOO_SMALL");
  }

  // A refunded crossing leaves the coins here but not the fee that was paid for it.
  if ((await client.getBalance({ address: me })) <= fee) throw new Error("NEEDS_FEE");

  const allowance = await client.readContract({
    address: token, abi: erc20Abi, functionName: "allowance", args: [me, BNBENCH.bridge],
  });
  if (allowance < amount) {
    onStep?.("approving");
    const call = { address: token, abi: erc20Abi, functionName: "approve", args: [BNBENCH.bridge, amount] } as const;
    txs.approve = await wallet.writeContract({ ...call, gas: roomy(await client.estimateContractGas({ ...call, account: me })) });
    await mined(client, txs.approve);
  }

  onStep?.("bridging");
  const call = { ...bridge, functionName: "bridgeToRune", args: [token, amount, program], value: fee } as const;
  const hash = await wallet.writeContract({ ...call, gas: roomy(await client.estimateContractGas({ ...call, account: me })) });
  const receipt = await mined(client, hash);
  const [event] = parseEventLogs({ abi: bridgeAbi, eventName: "WithdrawalRequested", logs: receipt.logs });
  if (!event) throw new Error("NO_WITHDRAWAL_EVENT");
  return { seq: event.args.seq, amount, runeUnits: amount / coin.unitScale, txs: { ...txs, bridge: hash } };
}
