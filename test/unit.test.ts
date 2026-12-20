// The page's own helpers, and the Rust core as the page loads it (the WebAssembly build). The core's own tests,
// including the comparison with the TypeScript it replaced, are in crates/core/tests.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { ADDRESS, walletFor } from "../src/address";
import { BNBENCH_COIN, benches, fromUnits, REAL, tag, toUnits, type Coin } from "../src/client";
import { addressFromSeed, addressId, newDrop, openDrop, openSealed, ready, sealDrop, taprootProgram } from "../src/core";

beforeAll(() => ready(readFileSync(new URL("../src/wasm/core_bg.wasm", import.meta.url))));

describe("links", () => {
  it("opens a new link to the same drop, and keeps the secret after the #", async () => {
    const d = await newDrop("https://drop.example/any/page", BNBENCH_COIN);
    expect(d.link).toMatch(/^https:\/\/drop\.example\/pickup#1\.0x1168c69d4c7e961Af6d22c63205088C02323c0bE\.[\w-]{43}$/);
    expect(await openDrop(d.link)).toEqual(d);
    expect(d.vault).not.toBe(d.courier);
  });
  it("opens old links to the same keys", async () => {
    const d = await openDrop(`https://x/pickup#1.${BNBENCH_COIN}.${Buffer.alloc(32, 7).toString("base64url")}`);
    expect([d.vault, d.courier]).toEqual(["0x3Bf64B54726D1A0E326f26346C0210261F49DB74", "0xf16Ac8BAf00a998Bc974E2CED2A778724E8C0c95"]);
  });
  it.each(["BNB", "BTC", "ZEC", "SOL"] as const)("round-trips a link that pays out %s", async (a) =>
    expect((await openDrop((await newDrop("https://drop.example", a)).link)).bench).toBe(a));
  it.each(["btc", "DOGE", "toString", "__proto__"])("refuses a link under %s", async (t) =>
    expect(openDrop((await newDrop("https://x", "BTC")).link.replace("BTC", t))).rejects.toThrow("BAD_LINK"));
});

describe("addresses", () => {
  it("reads a Taproot address, and refuses a typo", () => {
    expect(taprootProgram("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr")).toBe("0xa60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c");
    expect(() => taprootProgram("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")).toThrow("NOT_TAPROOT");
  });
  it.each([
    ["BTC", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"], ["BTC", "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr"],
    ["BTC", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"], ["BTC", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"],
    ["ZEC", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs"], ["BNB", BNBENCH_COIN], ["SOL", "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"],
  ] as const)("takes a %s address: %s", (a, s) => expect(ADDRESS[a].ok(s)).toBe(true));
  it.each([
    ["BTC", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdp"], ["BTC", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb"],
    ["BTC", "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"], ["BTC", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs"], ["BTC", ""],
    ["ZEC", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbt"], ["ZEC", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"],
    ["BNB", "0x1168c69d4c7e961Af6d22c63205088C02323c0bF"], ["BNB", "0x0000000000000000000000000000000000000000"],
    ["SOL", "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWW0"], ["SOL", BNBENCH_COIN], ["SOL", ""],
  ] as const)("refuses as a %s address: %s", (a, s) => expect(ADDRESS[a].ok(s)).toBe(false));
});

describe("the page", () => {
  it("puts $BNBENCH first, then the coin being paid with, and never mistakes a coin called BTC for it", () => {
    const coin = (token: `0x${string}`, symbol: string): Coin => ({ ...REAL.BTC, token, symbol });
    const list = benches([coin("0x2d25909006621C326AA81A979415471f738647D7", "BTC"), coin(BNBENCH_COIN, "BNBENCH")], "ZEC");
    expect(list.map(tag)).toEqual(["$BNBENCH", "ZEC", "BNB", "BTC", "SOL", "$BTC"]);
  });
  it("names a Runes wallet for a BNBench coin, even one called BTC", () => {
    expect(walletFor("$BTC")).toContain("Runes");
    expect(walletFor("BTC")).toBe("a Bitcoin wallet of any kind");
  });
  it.each([
    ["BTC", "0.001", 100_000n], ["BTC", ".5", 50_000_000n], ["BNB", "1", 10n ** 18n], ["BNB", "0.000000000000000001", 1n], ["SOL", "0.25", 250_000_000n], ["SOL", "0.0000000001", null],
    ["BTC", "0", null], ["BTC", "0.000000001", null], ["BTC", "1e3", null], ["BTC", ".", null], ["BTC", "", null], ["BTC", "-1", null],
  ] as const)("reads %s %s as %s units", (a, text, units) => expect(toUnits(a, text)).toBe(units));
  it.each([
    ["BTC", 100_000n, "0.001"], ["BNB", 10n ** 18n, "1"], ["BNB", 123_456_789_123_456_789n, "0.12345678"], ["BTC", 0n, "0"], ["ZEC", 1n, "0.00000001"], ["SOL", 1_500_000_000n, "1.5"], ["SOL", 10n, "0.00000001"],
  ] as const)("writes %s %s as %s", (a, units, text) => expect(fromUnits(a, units)).toBe(text));
});

describe("sealed drops", () => {
  const seed = (n: number) => new Uint8Array(32).fill(n);
  // location.origin is where an opened drop's link points: the page sets it, a test has to.
  beforeAll(() => { (globalThis as { location?: unknown }).location ??= { origin: "https://drop.example" }; });

  it("makes the same address from the same passkey bytes, and another from others", async () => {
    const [a, again, b] = await Promise.all([addressFromSeed(seed(1)), addressFromSeed(seed(1)), addressFromSeed(seed(2))]);
    expect(a).toEqual(again);
    expect(a.id).toMatch(/^[1-9A-HJ-NP-Za-km-z]{28,34}$/);
    expect(b.id).not.toBe(a.id);
    expect(await addressId(a.lock, a.read)).toBe(a.id);
    expect(Buffer.from(a.lock, "base64url")).toHaveLength(1216);
  });
  it("matches the address the second implementation makes (crates/core/tests/sealed-vectors.json)", async () => {
    const [v] = JSON.parse(readFileSync(new URL("../crates/core/tests/sealed-vectors.json", import.meta.url), "utf8")) as { seed: string; id: string; token: string }[];
    const a = await addressFromSeed(Buffer.from(v!.seed, "hex"));
    expect([a.id, a.token]).toEqual([v!.id, v!.token]);
  });
  it("seals a drop that only its address opens, to the same link", async () => {
    const [ana, eve] = await Promise.all([addressFromSeed(seed(3)), addressFromSeed(seed(4))]);
    const drop = await newDrop("https://drop.example", BNBENCH_COIN);
    const sealed = await sealDrop(ana, drop.link);
    expect(sealed).not.toContain(drop.link.split(".").pop());
    expect(Buffer.from(sealed, "base64url").toString("latin1")).not.toContain(drop.link.split(".").pop());
    const opened = await openSealed(seed(3), sealed);
    expect(opened).toMatchObject({ link: drop.link, bench: BNBENCH_COIN });
    expect(Math.abs(opened!.at - Date.now())).toBeLessThan(5_000);
    expect(await openSealed(seed(4), sealed)).toBeUndefined();
    expect(await openSealed(seed(3), sealed.slice(0, -2))).toBeUndefined();
    expect(await openSealed(seed(3), "not a sealed drop")).toBeUndefined();
    expect(await sealDrop(ana, drop.link)).not.toBe(sealed);
    expect(eve.id).not.toBe(ana.id);
  });
  it("refuses to seal under a lock that is not the address's own", async () => {
    const [ana, eve] = await Promise.all([addressFromSeed(seed(5)), addressFromSeed(seed(6))]);
    const { link } = await newDrop("https://drop.example", "BTC");
    await expect(sealDrop({ id: ana.id, lock: eve.lock, read: eve.read }, link)).rejects.toThrow("BAD_ADDRESS");
    await expect(sealDrop({ id: ana.id, lock: ana.lock, read: eve.read }, link)).rejects.toThrow("BAD_ADDRESS");
    await expect(sealDrop(ana, "https://drop.example/pickup#1.BTC.short")).rejects.toThrow("BAD_LINK");
  });
});
