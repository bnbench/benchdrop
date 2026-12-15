// The whole pickup against a LOCAL copy of BNB Smart Chain mainnet. Nothing here reaches the real network.
import { spawn, type ChildProcess } from "node:child_process";
import { createPublicClient, createTestClient, createWalletClient, http, parseEther, type Address } from "viem";
import { bsc } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BNBENCH, bridgeAbi, erc20Abi } from "../src/bnbench";
import { courierOf, createDrop } from "../src/link";
import { checkDeployment, estimatePickup, pickupAsRune, type Step } from "../src/pickup";
import { taprootProgram } from "../src/taproot";

const BNBENCH_COIN: Address = "0x1168c69d4c7e961Af6d22c63205088C02323c0bE";
const ADDRESS = "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr";
const PORT = 8561;
const transport = http(`http://127.0.0.1:${PORT}`, { timeout: 60_000 });
const client = createPublicClient({ chain: bsc, transport, pollingInterval: 100 });
const node = createTestClient({ chain: bsc, mode: "anvil", transport });
let anvil: ChildProcess;

async function fundedDrop(bnb: string) {
  const drop = createDrop(BNBENCH_COIN);
  const account = courierOf(drop);
  await node.setBalance({ address: account.address, value: parseEther(bnb) });
  return createWalletClient({ account, chain: bsc, transport, pollingInterval: 100 });
}
const coins = (who: Address) =>
  client.readContract({ address: BNBENCH_COIN, abi: erc20Abi, functionName: "balanceOf", args: [who] });

beforeAll(async () => {
  anvil = spawn("anvil", ["--fork-url", process.env.BSC_FORK_URL || "https://bsc-dataseed.bnbchain.org", "--port", String(PORT), "--silent"]);
  for (let i = 0; ; i++) {
    try {
      await client.getBlockNumber();
      break;
    } catch (e) {
      if (i > 60) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}, 120_000);
afterAll(() => void anvil?.kill());

describe("pickup on a mainnet fork", { timeout: 120_000 }, () => {
  it("finds the contracts it trusts", () => checkDeployment(client));

  it("turns BNB into a Rune withdrawal for the right Bitcoin address", async () => {
    const wallet = await fundedDrop("0.1");
    const steps: Step[] = [];
    const r = await pickupAsRune({ client, wallet, token: BNBENCH_COIN, bitcoinAddress: ADDRESS, onStep: (s) => steps.push(s) });
    expect(steps).toEqual(["buying", "approving", "bridging"]);
    const w = await client.readContract({ address: BNBENCH.bridge, abi: bridgeAbi, functionName: "withdrawals", args: [BNBENCH_COIN, r.seq] });
    expect(w).toMatchObject({ user: wallet.account.address, amount: r.amount, taprootProgram: taprootProgram(ADDRESS), status: 1 });
    expect(r.runeUnits).toBeGreaterThan(0n);
    expect(await coins(wallet.account.address)).toBeLessThan(10n ** 12n); // under one Rune unit left
    const left = await client.getBalance({ address: wallet.account.address });
    console.log(`0.1 BNB became ${Number(r.runeUnits) / 1e6} Runes; ${Number(left) / 1e18} BNB left over`);
  });

  it("carries on after a crash between buying and bridging, without buying twice", async () => {
    const wallet = await fundedDrop("0.1");
    const run = (onStep: (s: Step) => void) => pickupAsRune({ client, wallet, token: BNBENCH_COIN, bitcoinAddress: ADDRESS, onStep });
    await expect(run((s) => { if (s === "approving") throw new Error("crash"); })).rejects.toThrow("crash");
    const bought = await coins(wallet.account.address);
    expect(bought).toBeGreaterThan(0n);
    const steps: Step[] = [];
    const r = await run((s) => steps.push(s));
    expect(steps).toEqual(["approving", "bridging"]);
    expect(r.amount).toBe(bought - (bought % 10n ** 12n));
  });

  it("estimates a pickup before any BNB has arrived, to within 1%", async () => {
    const empty = courierOf(createDrop(BNBENCH_COIN)).address;
    const guess = await estimatePickup(client, BNBENCH_COIN, parseEther("0.1"), empty);
    const wallet = await fundedDrop("0.1");
    const { amount } = await pickupAsRune({ client, wallet, token: BNBENCH_COIN, bitcoinAddress: ADDRESS });
    expect(Math.abs(Number(guess - amount)) / Number(amount)).toBeLessThan(0.01);
  });

  it("asks for the bridge fee when coins came back but the fee did not", async () => {
    const wallet = await fundedDrop("0.1");
    await expect(pickupAsRune({ client, wallet, token: BNBENCH_COIN, bitcoinAddress: ADDRESS, onStep: (s) => { if (s === "approving") throw new Error("stop"); } })).rejects.toThrow("stop");
    await node.setBalance({ address: wallet.account.address, value: parseEther("0.001") });
    await expect(pickupAsRune({ client, wallet, token: BNBENCH_COIN, bitcoinAddress: ADDRESS })).rejects.toThrow("NEEDS_FEE");
  });

  it("spends nothing when the drop is empty, too small for the fee, or aimed at BNBench itself", async () => {
    for (const [bnb, address, error] of [
      ["0", ADDRESS, "NOT_FUNDED"],
      ["0.002", ADDRESS, "NOT_FUNDED"],
      ["0.1", "bc1p7tl5r789wjlzn8r4h0vzxvavnksxld5heldah8wtu2m874qtz7gqp8h9gs", "BNBENCH_ADDRESS"],
    ] as const) {
      const wallet = await fundedDrop(bnb);
      await expect(pickupAsRune({ client, wallet, token: BNBENCH_COIN, bitcoinAddress: address })).rejects.toThrow(error);
      expect(await client.getTransactionCount({ address: wallet.account.address })).toBe(0);
    }
  });

  it("buys nothing for a token whose Rune is not ready", async () => {
    const wallet = await fundedDrop("0.1");
    await expect(pickupAsRune({ client, wallet, token: BNBENCH.btcb, bitcoinAddress: ADDRESS })).rejects.toThrow("RUNE_NOT_READY");
    expect(await client.getTransactionCount({ address: wallet.account.address })).toBe(0);
  });
});
