import { addressOk, isReal, type Asset } from "./core";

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
  BTC: { chain: "Bitcoin", hint: "Your Bitcoin address", starts: "bc1…", wallet: "a Bitcoin wallet of any kind", wait: "about 10 minutes", ok: (s) => addressOk("BTC", s) },
  // Transparent addresses only: t1 and t3. The checks themselves are in the Rust core, checksums included.
  ZEC: { chain: "Zcash", hint: "Your Zcash address, starting with t", starts: "t1…", wallet: "a Zcash wallet with an address starting with t, like Trust Wallet or Exodus", wait: "a few minutes", ok: (s) => addressOk("ZEC", s) },
  BNB: { chain: "BNB Chain", hint: "Your BNB Chain address", starts: "0x…", wallet: "a BNB Chain wallet, like MetaMask or Trust Wallet", wait: "about a minute", ok: (s) => addressOk("BNB", s) },
  // No prefix and no checksum on Solana: the core checks it is a 32-byte key in Base58.
  SOL: { chain: "Solana", hint: "Your Solana address", starts: "Your Solana address", wallet: "a Solana wallet, like Phantom or Solflare", wait: "about a minute", ok: (s) => addressOk("SOL", s) },
};

const RUNE_WALLET = "a Bitcoin wallet that supports Runes, like Xverse or UniSat";
/** The wallet somebody needs to pick up from this bench. Takes "$OPCAT", a token address, or "BTC". */
export const walletFor = (bench: string) => (isReal(bench) ? ADDRESS[bench].wallet : RUNE_WALLET);
