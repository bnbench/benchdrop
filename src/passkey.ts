/**
 * A passkey as the one secret behind a Benchdrop address. The device keeps it behind Face ID, a fingerprint or
 * the screen lock, and syncs it to the owner's other devices the way it syncs any passkey. Asked with a fixed
 * salt, it gives the same 32 bytes every time (WebAuthn's "prf" extension), and the address's keys are made from
 * those in the Rust core. Nothing is sent to a server: the passkey is not a sign-in here.
 */
const copy = (b: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> =>
  new Uint8Array(b instanceof ArrayBuffer ? b.slice(0) : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const salt = async () => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("benchdrop/v1/address")));

export const hasPasskeys = (): boolean =>
  typeof PublicKeyCredential !== "undefined" && typeof navigator.credentials?.create === "function";

/** Runs one passkey prompt, turning the browser's refusals into codes `explain` knows. */
async function ask<T>(run: () => Promise<T | null>): Promise<T> {
  if (!hasPasskeys()) throw new Error("NO_PASSKEYS");
  try {
    const got = await run();
    if (!got) throw new Error("PASSKEY_FAILED");
    return got;
  } catch (e) {
    if (e instanceof Error && /^[A-Z_]+$/.test(e.message)) throw e;
    const name = e instanceof DOMException ? e.name : "";
    throw new Error(name === "NotAllowedError" || name === "AbortError" ? "PASSKEY_STOPPED" : "PASSKEY_FAILED");
  }
}

/**
 * The 32 bytes of a Benchdrop passkey on this device or synced to it. With `only`, that passkey and no other;
 * without, the device lets the person pick among the ones it has for this site.
 */
export async function usePasskey(only?: ArrayBuffer): Promise<Uint8Array> {
  const first = await salt();
  const got = await ask(() => navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: location.hostname,
      userVerification: "required",
      ...(only ? { allowCredentials: [{ type: "public-key" as const, id: only }] } : {}),
      extensions: { prf: { eval: { first } } },
    },
  }) as Promise<PublicKeyCredential | null>);
  // The device says, in the answer itself, whether it checked who is there (PIN, fingerprint or face). The request
  // already demands it; an answer without that mark is refused here too, so an address never opens on presence alone.
  const told = new Uint8Array((got.response as AuthenticatorAssertionResponse).authenticatorData);
  if (!((told[32] ?? 0) & 0x04)) throw new Error("NO_CHECK");
  const out = got.getClientExtensionResults().prf?.results?.first;
  if (!out) throw new Error("NO_PRF");
  const bytes = copy(out);
  if (bytes.length !== 32) throw new Error("NO_PRF");
  return bytes;
}

/**
 * Makes a new passkey for this site and returns its 32 bytes. They are always read back with a second prompt:
 * every later visit reads them that way, so the address is made from exactly what later visits will get.
 */
export async function makePasskey(): Promise<Uint8Array> {
  const first = await salt();
  const day = new Date().toISOString().slice(0, 10);
  const made = await ask(() => navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: "Benchdrop", id: location.hostname },
      user: { id: random(16), name: `Benchdrop address (${day})`, displayName: "Benchdrop address" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      extensions: { prf: { eval: { first } } },
    },
  }) as Promise<PublicKeyCredential | null>);
  if (made.getClientExtensionResults().prf?.enabled === false) throw new Error("NO_PRF");
  return usePasskey(made.rawId);
}
