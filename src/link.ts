import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { getAddress, isAddress, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { ASSETS, type Asset } from "./near";

/** What a drop is picked up as: a BNBench coin by its address, or BTC, ZEC or BNB itself. */
export type Bench = Address | Asset;
export const isReal = (bench: string): bench is Asset => Object.hasOwn(ASSETS, bench);
const toBench = (s: string): Bench => (isReal(s) ? s : getAddress(s));

/** A drop: the bench it was left under, and the secret that opens it. */
export interface Drop {
  token: Bench;
  secret: Uint8Array;
}

const SECRET_BYTES = 32;
const VERSION = "1";

export function createDrop(token: Bench): Drop {
  return { token: toBench(token), secret: crypto.getRandomValues(new Uint8Array(SECRET_BYTES)) };
}

/**
 * The link. Everything sits after the `#`, which browsers never send to a server.
 * Whoever holds it can take the drop, so it must never be logged or put in a query string.
 */
export function toLink(origin: string, drop: Drop): string {
  return `${new URL("/pickup", origin)}#${VERSION}.${drop.token}.${base64urlnopad.encode(drop.secret)}`;
}

export function fromLink(link: string): Drop {
  const [version, token, secret, ...rest] = link.slice(link.indexOf("#") + 1).split(".");
  if (!link.includes("#") || version !== VERSION || !token || !secret || rest.length) throw new Error("BAD_LINK");
  if (!isReal(token) && !isAddress(token)) throw new Error("BAD_LINK");
  let bytes: Uint8Array;
  try {
    bytes = base64urlnopad.decode(secret);
  } catch {
    throw new Error("BAD_LINK");
  }
  if (bytes.length !== SECRET_BYTES) throw new Error("BAD_LINK");
  return { token: toBench(token), secret: bytes };
}

const derive = (drop: Drop, role: string): Hex =>
  toHex(hkdf(sha256, drop.secret, undefined, utf8ToBytes(`benchdrop/v1/${role}`), 32));

/**
 * Two unrelated keys from one secret. `vault` owns the confidential NEAR Intents balance and never
 * appears on a public chain; `courier` is the one-time BNB Chain wallet that buys and bridges.
 */
export const vaultOf = (drop: Drop): PrivateKeyAccount => privateKeyToAccount(derive(drop, "vault"));
export const courierOf = (drop: Drop): PrivateKeyAccount => privateKeyToAccount(derive(drop, "courier"));
