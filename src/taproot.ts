import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToNumberBE } from "@noble/curves/utils.js";
import { bech32m } from "@scure/base";
import { toHex, type Hex } from "viem";

/**
 * The 32-byte output key of a Bitcoin mainnet Taproot address, the form RuneBridge takes.
 * Refuses a key that is not on the curve: Runes sent there could never be spent.
 */
export function taprootProgram(address: string): Hex {
  let decoded;
  try {
    decoded = bech32m.decode(address.trim() as `${string}1${string}`);
  } catch {
    throw new Error("NOT_TAPROOT");
  }
  const [version, ...words] = decoded.words;
  if (decoded.prefix !== "bc" || version !== 1) throw new Error("NOT_TAPROOT");
  let program: Uint8Array;
  try {
    program = bech32m.fromWords(words);
  } catch {
    throw new Error("NOT_TAPROOT");
  }
  if (program.length !== 32) throw new Error("NOT_TAPROOT");
  try {
    schnorr.utils.lift_x(bytesToNumberBE(program));
  } catch {
    throw new Error("UNSPENDABLE_ADDRESS");
  }
  return toHex(program);
}
