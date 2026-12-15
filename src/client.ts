import { createPublicClient, createWalletClient, fallback, formatUnits, http, parseUnits, type PrivateKeyAccount } from "viem";
import { bsc } from "viem/chains";
import { isReal, type Bench } from "./link";
import { DECIMALS, type Asset, type Intent, type Quote, type SwapStatus } from "./near";

const transport = fallback([http("https://bsc-dataseed.bnbchain.org"), http("https://bsc-rpc.publicnode.com")]);
export const chain = createPublicClient({ chain: bsc, transport, pollingInterval: 2_000 });
export const courierWallet = (account: PrivateKeyAccount) => createWalletClient({ account, chain: bsc, transport, pollingInterval: 2_000 });

export interface Coin { token: Bench; name: string; symbol: string; imageUri: string | null; runeName: string | null; priceBtcb: string }

const real = (token: Asset, name: string): Coin => ({ token, name, symbol: token, imageUri: `/${token.toLowerCase()}.svg`, runeName: null, priceBtcb: "0" });
/** Picked up as the coin itself, straight to the receiver's wallet: no BNBench coin, no bridge. */
export const REAL: Record<Asset, Coin> = { BTC: real("BTC", "Real Bitcoin"), ZEC: real("ZEC", "Real Zcash"), BNB: real("BNB", "Real BNB") };
/** A BNBench coin may call itself BTC, so only BNBench coins get the dollar sign. */
export const tag = (c: Coin) => (isReal(c.token) ? c.symbol : `$${c.symbol}`);

export const BNBENCH_COIN = "0x1168c69d4c7e961Af6d22c63205088C02323c0bE";
/** $BNBENCH first, then the real coins starting with the one being paid with, then the rest of BNBench. */
export function benches(coins: Coin[], asset: Asset): Coin[] {
  const own = (c: Coin) => c.token.toLowerCase() === BNBENCH_COIN.toLowerCase();
  const reals = [REAL[asset], ...Object.values(REAL).filter((c) => c.token !== asset)];
  return [...coins.filter(own), ...reals, ...coins.filter((c) => !own(c))];
}

export interface Coins { coins: Coin[]; btcUsd: number | null }
export interface Crossing { token: string; amount: string; state: string; bscTx: string | null; btcTx: string | null }

async function read<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new Error(body.message ?? body.error ?? "UNAVAILABLE");
  return body as T;
}
const post = async <T>(path: string, body: object): Promise<T> =>
  read<T>(await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

export const api = {
  coins: async () => read<Coins>(await fetch("/api/coins")),
  leave: (b: { asset: Asset; amount: string; vault: string; refundTo: string; dry: boolean }) => post<Quote>("/api/near/leave", b),
  pickup: (b: { asset: Asset; to: Asset; amount: string; vault: string; recipient: string; dry: boolean }) => post<Quote>("/api/near/pickup", b),
  intent: (b: { vault: string; depositAddress: string }) => post<Intent>("/api/near/intent", b),
  submit: (b: { payload: string; signature: string }) => post<{ intentHash: string }>("/api/near/submit", b),
  status: async (b: { depositAddress: string; depositMemo?: string }) => (await post<{ status: SwapStatus }>("/api/near/status", b)).status,
  crossings: (courier: string) => post<Crossing[]>("/api/crossings", { courier }),
};

export const toUnits = (asset: Asset, text: string): bigint | null => {
  if (!/^\d*\.?\d*$/.test(text) || !/\d/.test(text) || (text.split(".")[1]?.length ?? 0) > DECIMALS[asset]) return null;
  const units = parseUnits(text as `${number}`, DECIMALS[asset]);
  return units > 0n ? units : null;
};
export const fromUnits = (asset: Asset, units: bigint): string => {
  const [whole, part = ""] = formatUnits(units, DECIMALS[asset]).split(".");
  const short = part.slice(0, 8).replace(/0+$/, "");
  return short ? `${whole}.${short}` : whole!;
};
export const usd = (n: number | string) => `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const compact = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n < 1_000 ? 2 : 0 });
/** 8.2M: for the big type, where the exact figure does not fit. */
export const short = (n: number) => n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
/** Three figures of an amount, for the big type: 0.000962. */
export const three = (n: number | string) => Number(n).toLocaleString("en-US", { maximumSignificantDigits: 3 });

/** What a failure means for the person, and what they can do about it. */
export function explain(e: unknown): string {
  const code = e instanceof Error ? e.message.split("\n")[0]! : "";
  const known: Record<string, string> = {
    NOT_TAPROOT: "That is not a Bitcoin Taproot address. It should start with bc1p.",
    UNSPENDABLE_ADDRESS: "That address has a typo: nothing sent there could be spent. Copy it from your wallet again.",
    BNBENCH_ADDRESS: "That address belongs to BNBench. Use one from your own wallet.",
    BRIDGE_PAUSED: "The BNBench bridge is paused right now. Nothing was spent; open the link again later.",
    RUNE_NOT_READY: "This coin's Rune is not ready on Bitcoin yet. Nothing was spent; open the link again later.",
    NOT_FUNDED: "There is not enough left in this drop to cover the bridge fee.",
    NEEDS_FEE: "The coins are safe, but the bridge fee has to be paid again. Send 0.003 BNB to the one-time wallet below, then try again.",
    TOO_SMALL: "This drop is too small to cross to Bitcoin.",
    BAD_RECIPIENT: "That address does not look right. Copy it from your wallet again.",
    UNEXPECTED_INTENT: "The transfer we were asked to sign did not match this drop, so nothing was signed. Try again.",
    SLOW_DOWN: "Too many tries in a minute. Wait a moment, then try again.",
    NOT_CONFIGURED: "Benchdrop is not connected to NEAR Intents on this server.",
  };
  if (known[code]) return known[code];
  if (/liquidity/i.test(code)) return "NEAR Intents has no price for this amount right now. Try another amount or coin.";
  if (/refundTo|recipient/i.test(code)) return "NEAR Intents does not accept that refund address. Check it for typos.";
  return "That step did not go through. Nothing is lost: the link still opens this drop. Try again.";
}
