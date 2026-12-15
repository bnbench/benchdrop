import { base64 } from "@scure/base";
import { describe, expect, it } from "vitest";
import { ADDRESS, walletFor } from "../src/address";
import { BNBENCH_COIN, benches, REAL, tag, type Coin } from "../src/client";
import { courierOf, createDrop, fromLink, toLink, vaultOf } from "../src/link";
import { checkTransfer, heldCoins, versionedNonce } from "../src/near";
import { taprootProgram } from "../src/taproot";

const TOKEN = "0x1168c69d4c7e961Af6d22c63205088C02323c0bE";

describe("link", () => {
  it("round-trips and opens the same two keys", () => {
    const drop = createDrop(TOKEN);
    const back = fromLink(toLink("https://drop.example", drop));
    expect(back.token).toBe(drop.token);
    expect(vaultOf(back).address).toBe(vaultOf(drop).address);
    expect(courierOf(back).address).toBe(courierOf(drop).address);
    expect(vaultOf(drop).address).not.toBe(courierOf(drop).address);
  });
  it("keeps the secret out of everything a server sees", () => {
    const url = new URL(toLink("https://drop.example", createDrop(TOKEN)));
    expect(url.pathname + url.search).toBe("/pickup");
  });
  it("derives fixed keys, so old links keep working", () => {
    const drop = { token: TOKEN, secret: new Uint8Array(32).fill(7) } as const;
    expect([vaultOf(drop).address, courierOf(drop).address]).toMatchInlineSnapshot(`
      [
        "0x3Bf64B54726D1A0E326f26346C0210261F49DB74",
        "0xf16Ac8BAf00a998Bc974E2CED2A778724E8C0c95",
      ]
    `);
  });
  it.each(["", "https://x/pickup", `https://x/pickup#2.${TOKEN}.AAAA`, `https://x/pickup#1.${TOKEN}.AAAA`, "https://x/pickup#1.0x12.AAAA"])(
    "refuses %s", (l) => expect(() => fromLink(l)).toThrow("BAD_LINK"));
});

describe("taproot", () => {
  it("decodes the BIP-86 test vector", () => {
    expect(taprootProgram("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr"))
      .toBe("0xa60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c");
  });
  it.each([
    ["SegWit v0", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"],
    ["legacy", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"],
    ["testnet", "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c"],
    ["a typo", "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcq"],
  ])("refuses %s", (_, a) => expect(() => taprootProgram(a)).toThrow("NOT_TAPROOT"));
});

it("builds NEAR's nonce layout", () => {
  const n = base64.decode(versionedNonce(new Uint8Array([1, 2, 3, 4]), new Date(1), new Date(2), new Uint8Array(7).fill(9)));
  expect([...n.slice(0, 9)]).toEqual([0x56, 0x28, 0xf6, 0xc6, 0, 1, 2, 3, 4]);
  const view = new DataView(n.buffer, n.byteOffset);
  expect([view.getBigUint64(9, true), view.getBigUint64(17, true)]).toEqual([2_000_000n, 1_000_000n]);
  expect([...n.slice(25)]).toEqual(Array(7).fill(9));
});

describe("what the drop's key agrees to sign", () => {
  const vault = "0x8462E0a163c3863aa8169e778289a171134fb385";
  const depositAddress = "88b06891cc9d07d6639ca2a502c9f803a72533f2e4d18512fd3086d212dcb661";
  const token = "imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe:nep141:nbtc.bridge.near";
  const move = { intent: "transfer", receiver_id: depositAddress, tokens: { [token]: "60000" } };
  const good = { verifying_contract: "intents.far", signer_id: vault.toLowerCase(), deadline: "2026-12-19T17:06:46.298Z", nonce: "x", intents: [move] };
  const run = (p: object, standard = "erc191") =>
    checkTransfer({ standard, payload: JSON.stringify(p) }, { vault, depositAddress, asset: "BTC", amount: 60_000n });

  it("accepts the transfer NEAR really sends", () => expect(() => run(good)).not.toThrow());
  it.each([
    ["another receiver", { ...good, intents: [{ ...move, receiver_id: "thief.near" }] }],
    ["more than the quote", { ...good, intents: [{ ...move, tokens: { [token]: "60001" } }] }],
    ["another coin", { ...good, intents: [{ ...move, tokens: { "nep141:zec.omft.near": "1" } }] }],
    ["a second coin", { ...good, intents: [{ ...move, tokens: { [token]: "1", "nep141:zec.omft.near": "1" } }] }],
    ["a second intent", { ...good, intents: [move, move] }],
    ["another kind of intent", { ...good, intents: [{ ...move, intent: "add_public_key" }] }],
    ["an extra field", { ...good, intents: [{ ...move, notification: "x" }] }],
    ["another signer", { ...good, signer_id: "0x00" }],
    ["another contract", { ...good, verifying_contract: "evil.near" }],
    ["nothing at all", {}],
  ])("refuses %s", (_, p) => expect(() => run(p)).toThrow("UNEXPECTED_INTENT"));
});

it("reads a private balance in either form NEAR names a coin", () => {
  expect(heldCoins([
    { tokenId: "imt:abc:nep141:nbtc.bridge.near", available: "60000" },
    { tokenId: "nep141:bnb.omdep.near", available: "5" },
    { tokenId: "nep141:something.else", available: "9" },
  ])).toEqual([{ asset: "BTC", amount: 60_000n }, { asset: "BNB", amount: 5n }]);
});

describe("real coins, and addresses", () => {
  it.each(["BTC", "ZEC", "BNB"] as const)("round-trips a link that pays out %s", (a) =>
    expect(fromLink(toLink("https://drop.example", createDrop(a))).token).toBe(a));
  it.each(["btc", "DOGE", "toString", "__proto__"])("refuses a link under %s", (t) =>
    expect(() => fromLink(toLink("https://x", createDrop("BTC")).replace("BTC", t))).toThrow("BAD_LINK"));
  it("puts $BNBENCH first, then the coin being paid with, and never mistakes a coin called BTC for it", () => {
    const coin = (token: `0x${string}`, symbol: string): Coin => ({ ...REAL.BTC, token, symbol });
    const list = benches([coin("0x2d25909006621C326AA81A979415471f738647D7", "BTC"), coin(BNBENCH_COIN, "BNBENCH")], "ZEC");
    expect(list.map(tag)).toEqual(["$BNBENCH", "ZEC", "BTC", "BNB", "$BTC"]);
  });
  it("names a Runes wallet for a BNBench coin, even one called BTC", () => {
    expect(walletFor("$BTC")).toContain("Runes");
    expect(walletFor("BTC")).toBe("a Bitcoin wallet of any kind");
  });
  it.each([
    ["BTC", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"], ["BTC", "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr"],
    ["BTC", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"], ["BTC", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"],
    ["ZEC", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs"], ["BNB", BNBENCH_COIN],
  ] as const)("takes a %s address: %s", (a, s) => expect(ADDRESS[a].ok(s)).toBe(true));
  it.each([
    ["BTC", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdp"], ["BTC", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb"],
    ["BTC", "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"], ["BTC", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs"], ["BTC", ""],
    ["ZEC", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbt"], ["ZEC", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"],
    ["BNB", "0x1168c69d4c7e961Af6d22c63205088C02323c0bF"], ["BNB", "0x0000000000000000000000000000000000000000"],
  ] as const)("refuses as a %s address: %s", (a, s) => expect(ADDRESS[a].ok(s)).toBe(false));
});
