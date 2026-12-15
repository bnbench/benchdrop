import { sha256 } from "@noble/hashes/sha2.js";
import { bech32, createBase58check } from "@scure/base";
import { getAddress, isAddress, zeroAddress } from "viem";
import type { Asset } from "./near";
import { isReal } from "./link";
import { taprootProgram } from "./taproot";

const base58check = createBase58check(sha256);
const passes = (run: () => boolean) => {
  try {
    return run();
  } catch {
    return false;
  }
};
/** Checksummed Base58 of `length` bytes starting with one of these versions. */
const base58 = (s: string, length: number, versions: number[][]) => passes(() => {
  const bytes = base58check.decode(s);
  return bytes.length === length && versions.some((v) => v.every((b, i) => bytes[i] === b));
});

const bitcoin = (s: string) =>
  base58(s, 21, [[0x00], [0x05]]) ||
  passes(() => {
    const { prefix, words: [version, ...words] } = bech32.decode(s as `${string}1${string}`);
    return prefix === "bc" && version === 0 && [20, 32].includes(bech32.fromWords(words).length);
  }) ||
  passes(() => !!taprootProgram(s));

/** Where money can be sent: refunds and pickups. Checksums included: a payment to a typo cannot be undone. */
export const ADDRESS: Record<Asset, {
  chain: string;
  hint: string;
  starts: string;
  /** The wallet somebody needs to receive it, to follow "need". */
  wallet: string;
  wait: string;
  ok: (s: string) => boolean;
}> = {
  BTC: { chain: "Bitcoin", hint: "Your Bitcoin address", starts: "bc1…", wallet: "a Bitcoin wallet of any kind", wait: "about 10 minutes", ok: bitcoin },
  // Transparent addresses only: t1 and t3.
  ZEC: { chain: "Zcash", hint: "Your Zcash address, starting with t", starts: "t1…", wallet: "a Zcash wallet with an address starting with t, like Trust Wallet or Exodus", wait: "a few minutes", ok: (s) => base58(s, 22, [[0x1c, 0xb8], [0x1c, 0xbd]]) },
  BNB: { chain: "BNB Chain", hint: "Your BNB Chain address", starts: "0x…", wallet: "a BNB Chain wallet, like MetaMask or Trust Wallet", wait: "about a minute", ok: (s) => isAddress(s) && getAddress(s) !== zeroAddress },
};

const RUNE_WALLET = "a Bitcoin wallet that supports Runes, like Xverse or UniSat";
/** The wallet somebody needs to pick up from this bench. Takes "$OPCAT", a token address, or "BTC". */
export const walletFor = (bench: string) => (isReal(bench) ? ADDRESS[bench].wallet : RUNE_WALLET);
