// Makes crates/core/tests/sealed-vectors.json: Benchdrop addresses and sealed drops as a second implementation
// computes them, so the Rust core is checked against code it shares nothing with.
//
// Not part of the build. To run it again, in an empty folder:
//   npm i @noble/post-quantum@0.8.0 @noble/curves@2.5.1 @noble/hashes@2.5.1 @noble/ciphers@2.5.0 @scure/base@2.5.1
//   node sealed-vectors.mjs > sealed-vectors.json
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { base58 } from "@scure/base";

const text = utf8ToBytes;
const expand = (ikm, info, length) => hkdf(sha256, ikm, undefined, info, length);

function address(seed) {
  const kem = ml_kem768.keygen(expand(seed, text("benchdrop/v1/address/ml-kem-768"), 64));
  const x = expand(seed, text("benchdrop/v1/address/x25519"), 32);
  const token = expand(seed, text("benchdrop/v1/address/inbox"), 32);
  const lock = concatBytes(kem.publicKey, x25519.getPublicKey(x));
  const read = sha256(token);
  const id = base58.encode(sha256(concatBytes(text("benchdrop/v1/address"), lock, read)).slice(0, 24));
  return { kem, x, token, lock, read, id };
}

function seal(to, message, m, ephemeral) {
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(to.kem.publicKey, m);
  const ours = x25519.getPublicKey(ephemeral);
  const shared = x25519.getSharedSecret(ephemeral, to.lock.slice(1184));
  const info = concatBytes(text("benchdrop/v1/seal"), sha256(concatBytes(to.lock, cipherText, ours)));
  const key = expand(concatBytes(sharedSecret, shared), info, 32);
  const body = chacha20poly1305(key, new Uint8Array(12), text(to.id)).encrypt(message);
  return concatBytes(Uint8Array.of(1), cipherText, ours, body);
}

const MESSAGES = [
  "1.BTC.BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc",
  '{"drop":"1.0x1168c69d4c7e961Af6d22c63205088C02323c0bE.AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8","at":1797724800000}',
  "x",
  "ᛒᛖᚾᚲᚺ".repeat(20),
];
const vectors = [];
for (let i = 0; i < 12; i++) {
  const seed = sha256(text(`benchdrop sealed vector ${i} seed`));
  const to = address(seed);
  const m = sha256(text(`benchdrop sealed vector ${i} m`));
  const ephemeral = sha256(text(`benchdrop sealed vector ${i} ephemeral`));
  const message = text(MESSAGES[i % MESSAGES.length]);
  vectors.push({
    seed: bytesToHex(seed), lock: bytesToHex(to.lock), token: bytesToHex(to.token), read: bytesToHex(to.read), id: to.id,
    m: bytesToHex(m), ephemeral: bytesToHex(ephemeral), text: bytesToHex(message), sealed: bytesToHex(seal(to, message, m, ephemeral)),
  });
}
console.log(JSON.stringify(vectors, null, 1));
