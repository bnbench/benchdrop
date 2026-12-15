import { base58, base64 } from "@scure/base";
import { hexToBytes } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";

const ONE_CLICK = "https://1click.chaindefuser.com/v0";
const NEAR_RPCS = ["https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org"];
const NANOS = 1_000_000n;

/**
 * Coins a drop can hold; the private balance stays in the coin that was left.
 * NEAR lists native BTC twice. This is its "BTC(OMNI)" entry: the other one, `nep141:btc.omft.near`,
 * had no route into a private balance (tried 2026-12-15, 0.0002 to 0.05 BTC).
 */
export const ASSETS = {
  BTC: "1cs_v1:btc:native:coin",
  ZEC: "nep141:zec.omft.near",
  BNB: "nep141:bnb.omdep.near",
} as const;
export type Asset = keyof typeof ASSETS;
export const DECIMALS: Record<Asset, number> = { BTC: 8, ZEC: 8, BNB: 18 };

/** How each coin is named inside the private balance (read from real pickup intents, 2026-12-15). */
const HELD_AS: Record<Asset, string> = {
  BTC: "nep141:nbtc.bridge.near",
  ZEC: "nep141:zec.omft.near",
  BNB: "nep141:bnb.omdep.near",
};
const isHeld = (tokenId: string, asset: Asset) => tokenId === HELD_AS[asset] || tokenId.endsWith(`:${HELD_AS[asset]}`);

export interface Held {
  asset: Asset;
  amount: bigint;
}

/** The coins of a private balance this app knows, biggest unit count first per asset. */
export function heldCoins(balances: { tokenId: string; available: string }[]): Held[] {
  return (Object.keys(ASSETS) as Asset[]).flatMap((asset) => {
    const amount = balances.filter((b) => isHeld(b.tokenId, asset)).reduce((sum, b) => sum + BigInt(b.available), 0n);
    return amount > 0n ? [{ asset, amount }] : [];
  });
}

export interface Intent {
  standard: string;
  payload: string;
}

/**
 * Refuses to sign anything but one transfer, of the expected coin and at most the expected amount, from this
 * drop to this quote. The text comes from a server, so the key holder must not trust it.
 */
export function checkTransfer(intent: Intent, want: Held & { vault: string; depositAddress: string }): void {
  const refuse = (): never => {
    throw new Error("UNEXPECTED_INTENT");
  };
  if (intent.standard !== "erc191") refuse();
  let p: {
    verifying_contract?: unknown; signer_id?: unknown; deadline?: unknown;
    intents?: { intent?: unknown; receiver_id?: unknown; tokens?: Record<string, unknown> }[];
  } = {};
  try {
    p = JSON.parse(intent.payload);
  } catch {
    refuse();
  }
  if (p?.verifying_contract !== "intents.far" || p.signer_id !== want.vault.toLowerCase()) refuse();
  if (!Array.isArray(p.intents) || p.intents.length !== 1) refuse();
  const move = p.intents![0]!;
  const known = new Set(["intent", "receiver_id", "tokens"]);
  if (move.intent !== "transfer" || move.receiver_id !== want.depositAddress || Object.keys(move).some((k) => !known.has(k))) refuse();
  const tokens = Object.entries(move.tokens ?? {});
  if (tokens.length !== 1) refuse();
  const [tokenId, amount] = tokens[0]!;
  if (!isHeld(tokenId, want.asset) || typeof amount !== "string" || !/^\d+$/.test(amount)) refuse();
  if (BigInt(amount as string) > want.amount || BigInt(amount as string) === 0n) refuse();
}

/** An ERC-191 signature in the form NEAR takes: recovery byte 0 or 1, base58. */
export async function signPayload(vault: PrivateKeyAccount, payload: string): Promise<string> {
  const sig = hexToBytes(await vault.signMessage({ message: payload }));
  if (sig[64]! >= 27) sig[64]! -= 27;
  return `secp256k1:${base58.encode(sig)}`;
}

export type SwapStatus =
  | "PENDING_DEPOSIT" | "KNOWN_DEPOSIT_TX" | "PROCESSING" | "SUCCESS" | "INCOMPLETE_DEPOSIT" | "REFUNDED" | "FAILED";

/**
 * The salt intents.near accepts right now, read from the contract. The fixed value in NEAR's docs is refused
 * at sign-in (tried 2026-12-15).
 */
export async function currentSalt(rpcs = NEAR_RPCS): Promise<Uint8Array> {
  for (const url of rpcs) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "query",
          params: { request_type: "call_function", finality: "final", account_id: "intents.near", method_name: "current_salt", args_base64: "e30=" },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const { result } = (await res.json()) as { result?: { result?: number[] } };
      const salt: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(result?.result ?? [])));
      if (typeof salt === "string" && /^[0-9a-f]{8}$/.test(salt)) return hexToBytes(`0x${salt}`);
    } catch {
      // next node
    }
  }
  throw new NearError(503, "could not read the current salt from NEAR");
}

/** 32 bytes: magic, version 0, salt, deadline (u64 LE ns), start time (u64 LE ns), 7 random bytes. */
export function versionedNonce(salt: Uint8Array, now: Date, deadline: Date, random = crypto.getRandomValues(new Uint8Array(7))): string {
  if (salt.length !== 4) throw new Error("BAD_SALT");
  const out = new Uint8Array(32);
  const view = new DataView(out.buffer);
  out.set([0x56, 0x28, 0xf6, 0xc6, 0, ...salt]);
  view.setBigUint64(9, BigInt(deadline.getTime()) * NANOS, true);
  view.setBigUint64(17, BigInt(now.getTime()) * NANOS, true);
  out.set(random, 25);
  return base64.encode(out);
}

export class NearError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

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

/** `partnerKey` belongs on a server. A browser must reach 1Click through our own proxy (`baseUrl`). */
export class NearIntents {
  constructor(private readonly opts: { baseUrl?: string; partnerKey?: string } = {}) {}

  private async call<T>(path: string, init: { body?: unknown; session?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (init.session) headers.authorization = `Bearer ${init.session}`;
    else if (this.opts.partnerKey) headers["x-api-key"] = this.opts.partnerKey;
    const res = await fetch((this.opts.baseUrl ?? ONE_CLICK) + path, {
      method: init.body ? "POST" : "GET",
      headers,
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(40_000),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) throw new NearError(res.status, json.message ?? `HTTP ${res.status}`);
    return json as T;
  }

  /** Proves control of the drop's private balance by signing an empty intent. Moves nothing. */
  async signIn(vault: PrivateKeyAccount): Promise<string> {
    const salt = await currentSalt();
    const now = new Date();
    const deadline = new Date(now.getTime() + 5 * 60_000);
    const payload = JSON.stringify({
      signer_id: vault.address.toLowerCase(),
      verifying_contract: "intents.near",
      deadline: deadline.toISOString(),
      nonce: versionedNonce(salt, now, deadline),
      intents: [],
    });
    const { accessToken } = await this.call<{ accessToken: string }>("/auth/authenticate", {
      body: { signedData: { standard: "erc191", payload, signature: await signPayload(vault, payload) } },
    });
    return accessToken;
  }

  async balances(session: string): Promise<{ tokenId: string; available: string }[]> {
    return (await this.call<{ balances: { tokenId: string; available: string }[] }>("/account/balances", { session })).balances;
  }

  /** Public coins in, private balance of the drop out. `dry` asks for a price only. */
  async quoteLeave(q: { asset: Asset; amount: bigint; vault: string; refundTo: string; dry: boolean }): Promise<Quote> {
    return this.quote({
      originAsset: ASSETS[q.asset], destinationAsset: ASSETS[q.asset], amount: q.amount, dry: q.dry,
      depositType: "ORIGIN_CHAIN", refundType: "ORIGIN_CHAIN", refundTo: q.refundTo,
      recipientType: "CONFIDENTIAL_INTENTS", recipient: q.vault.toLowerCase(),
    });
  }

  /** Private balance in, `to` at a public address out: BNB at the one-time wallet, or a real coin at the receiver's own. Refunds go back to the private balance. */
  async quotePickup(q: { asset: Asset; to: Asset; amount: bigint; vault: string; recipient: string; dry: boolean }): Promise<Quote> {
    return this.quote({
      originAsset: ASSETS[q.asset], destinationAsset: ASSETS[q.to], amount: q.amount, dry: q.dry,
      depositType: "CONFIDENTIAL_INTENTS", refundType: "CONFIDENTIAL_INTENTS", refundTo: q.vault.toLowerCase(),
      recipientType: "DESTINATION_CHAIN", recipient: q.recipient,
    });
  }

  /** The unsigned transfer that pays a pickup quote. Check it with `checkTransfer` before signing. */
  async generateIntent(q: { vault: string; depositAddress: string }): Promise<Intent> {
    const body = { type: "swap_transfer", standard: "erc191", signerId: q.vault.toLowerCase(), depositAddress: q.depositAddress };
    return (await this.call<{ intent: Intent }>("/generate-intent", { body })).intent;
  }

  async submitIntent(q: { payload: string; signature: string }): Promise<string> {
    const body = { type: "swap_transfer", signedData: { standard: "erc191", ...q } };
    return (await this.call<{ intentHash: string }>("/submit-intent", { body })).intentHash;
  }

  /** Only the partner that asked for a private quote can read its status. */
  async status(q: { depositAddress: string; depositMemo?: string }): Promise<SwapStatus> {
    const query = new URLSearchParams({ depositAddress: q.depositAddress, ...(q.depositMemo ? { depositMemo: q.depositMemo } : {}) });
    return (await this.call<{ status: SwapStatus }>(`/status?${query}`)).status;
  }

  private async quote(q: { amount: bigint; dry: boolean } & Record<string, unknown>): Promise<Quote> {
    const body = {
      ...q, amount: q.amount.toString(), swapType: "EXACT_INPUT", slippageTolerance: 100,
      deadline: new Date(Date.now() + 24 * 3_600_000).toISOString(),
    };
    return (await this.call<{ quote: Quote }>("/quote", { body })).quote;
  }
}
