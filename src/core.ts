/**
 * Benchdrop's core, in Rust (crates/), compiled to WebAssembly. The drop's keys live only inside it: the page holds
 * the link, which is the secret, and gets back addresses and results. Failures throw an Error whose message is a
 * code, such as BAD_LINK, that `explain` turns into words.
 */
import load, * as wasm from "./wasm/core.js";

export const ASSETS = ["BNB", "BTC", "ZEC", "SOL"] as const;
export type Asset = (typeof ASSETS)[number];
export const DECIMALS: Record<Asset, number> = { BTC: 8, ZEC: 8, BNB: 18, SOL: 9 };
/** A coin's address on BNB Chain, or one of the real coins. */
export type Bench = `0x${string}` | Asset;
export const isReal = (bench: string): bench is Asset => (ASSETS as readonly string[]).includes(bench);

/** A drop as a link opens it. */
export interface Drop {
  link: string;
  bench: Bench;
  /** Owns the private balance on NEAR Intents. */
  vault: `0x${string}`;
  /** The one-time BNB Chain wallet that buys and bridges a coin. */
  courier: `0x${string}`;
}
export interface Held { asset: Asset; amount: bigint }
export interface Quote {
  depositAddress?: string;
  depositMemo?: string;
  /** Smallest units of the coin paid out. */
  amountOut: string;
  amountInUsd: string;
  amountOutUsd: string;
  amountOutFormatted: string;
  timeEstimate: number;
}
export type SwapStatus =
  | "PENDING_DEPOSIT" | "KNOWN_DEPOSIT_TX" | "PROCESSING" | "SUCCESS" | "INCOMPLETE_DEPOSIT" | "REFUNDED" | "FAILED";
export type Step = "buying" | "approving" | "bridging";
export interface Picked { seq: string; amount: string; runeUnits: string; buy?: string; approve?: string; bridge: `0x${string}` }

let loaded = false;
let loading: Promise<void> | undefined;
/** Fetches and starts the core once (the bundler gives the file a hashed name). Tests pass its bytes instead. */
export function ready(bytes?: BufferSource): Promise<void> {
  loading ??= load(bytes && { module_or_path: bytes }).then(() => {
    loaded = true;
  });
  return loading;
}
/** True once the core has started. */
export const isReady = () => loaded;

const later = <A extends unknown[], R>(run: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
  await ready();
  return run(...a);
};

export const newDrop = later(async (origin: string, bench: Bench): Promise<Drop> => wasm.newDrop(origin, bench));
export const openDrop = later(async (link: string): Promise<Drop> => wasm.openDrop(link));
/** The coin in the drop's private balance, if any. */
export const held = later(async (link: string): Promise<Held | undefined> => {
  const h = (await wasm.held(link)) as { asset: Asset; amount: string } | undefined;
  return h && { asset: h.asset, amount: BigInt(h.amount) };
});
/** Takes everything out of the private balance, as `to`, to `recipient`. Returns the quote's deposit address. */
export const takeOut = later(
  (link: string, h: Held, to: Asset, recipient: string, beforeSubmit?: (q: { depositAddress: string; amountOutFormatted: string; recipient: string }) => void) =>
    wasm.takeOut(location.origin, link, h.asset, h.amount.toString(), to, recipient, beforeSubmit),
);
export const pickupAsRune = later(
  (link: string, bitcoinAddress: string, onStep: (s: Step) => void): Promise<Picked> => wasm.pickupAsRune(link, bitcoinAddress, onStep),
);
export const checkDeployment = later(() => wasm.checkDeployment());
/** Coins, in the token's smallest unit, a pickup of `bnb` wei would send to Bitcoin now. */
export const estimatePickup = later(async (token: string, bnb: bigint | string, courier: string) => BigInt(await wasm.estimatePickup(token, bnb.toString(), courier)));
export const bnbBalance = later(async (who: string) => BigInt(await wasm.bnbBalance(who)));
export const coinBalance = later(async (token: string, who: string) => BigInt(await wasm.coinBalance(token, who)));

/** A Benchdrop address as its owner's browser holds it. `token` reads its sealed drops from the server. */
export interface Address { id: string; lock: string; read: string; token: string }
/** What anyone may know of an address: enough to seal a drop for it. */
export type Lock = Pick<Address, "id" | "lock" | "read">;
/** A sealed drop, opened: its link on this site, and when the sender says it was left. */
export interface Unsealed { link: string; bench: Bench; at: number }

/** The address a passkey's 32 bytes open. */
export const addressFromSeed = later(async (seed: Uint8Array): Promise<Address> => wasm.addressFromSeed(seed));
/** The address a lock belongs to, worked out here, so a server cannot hand out a lock of its own. */
export const addressId = later(async (lock: string, read: string): Promise<string> => wasm.addressId(lock, read));
/** Seals a drop's link so that only the owner of `to` can open it. */
export const sealDrop = later(async (to: Lock, link: string): Promise<string> => wasm.sealDrop(to.id, to.lock, to.read, link, Date.now()));
/** A sealed drop's link, or nothing when it is not a drop sealed for this address. */
export const openSealed = later(async (seed: Uint8Array, sealed: string): Promise<Unsealed | undefined> => {
  try {
    return wasm.openSealed(seed, location.origin, sealed) as Unsealed;
  } catch {
    return undefined;
  }
});

/** Before the core has started every address is refused; `useCore` redraws once it has. */
export const addressOk = (asset: Asset, s: string): boolean => loaded && wasm.addressOk(asset, s);
/** Throws NOT_TAPROOT or UNSPENDABLE_ADDRESS. */
export function taprootProgram(address: string): `0x${string}` {
  if (!loaded) throw new Error("LOADING");
  return wasm.taprootProgram(address) as `0x${string}`;
}
