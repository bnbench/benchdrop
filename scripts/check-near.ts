// Asks NEAR Intents for prices with a throwaway drop. Every quote is a dry run: no deposit address, no money.
import { courierOf, createDrop, vaultOf } from "../src/link";
import { NearError, NearIntents } from "../src/near";

const partnerKey = process.env.NEAR_PARTNER_KEY;
console.log(partnerKey ? "partner key: set" : "partner key: missing (NEAR_PARTNER_KEY in .env)");
const near = new NearIntents(partnerKey ? { partnerKey } : {});
const drop = createDrop("0x1168c69d4c7e961Af6d22c63205088C02323c0bE");
const vault = vaultOf(drop);
const courier = courierOf(drop).address;

let failed = false;
async function check(name: string, run: () => Promise<string>) {
  try {
    console.log(`ok    ${name}: ${await run()}`);
  } catch (e) {
    failed = true;
    console.log(`FAIL  ${name}: ${e instanceof NearError ? `${e.status} ${e.message}` : e}`);
  }
}
const price = (q: { amountInUsd: string; amountOutUsd: string; timeEstimate: number }) =>
  `$${Number(q.amountInUsd).toFixed(2)} in, $${Number(q.amountOutUsd).toFixed(2)} out, about ${Math.round(q.timeEstimate / 60)} min`;

await check("sign in with a one-time key", async () => `${(await near.balances(await near.signIn(vault))).length} balances`);
await check("leave BTC", async () => price(await near.quoteLeave({
  asset: "BTC", amount: 200_000n, vault: vault.address, refundTo: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", dry: true })));
await check("leave ZEC", async () => price(await near.quoteLeave({
  asset: "ZEC", amount: 50_000_000n, vault: vault.address, refundTo: "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs", dry: true })));
await check("leave BNB", async () => price(await near.quoteLeave({
  asset: "BNB", amount: 10n ** 17n, vault: vault.address, refundTo: courier, dry: true })));
await check("pick up a BTC drop", async () => price(await near.quotePickup({
  asset: "BTC", amount: 200_000n, to: "BNB", vault: vault.address, recipient: courier, dry: true })));
await check("pick up a BNB drop", async () => price(await near.quotePickup({
  asset: "BNB", amount: 10n ** 17n, to: "BNB", vault: vault.address, recipient: courier, dry: true })));
await check("pick up a ZEC drop", async () => price(await near.quotePickup({
  asset: "ZEC", amount: 50_000_000n, to: "BNB", vault: vault.address, recipient: courier, dry: true })));
for (const [to, recipient] of [["BTC", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"], ["ZEC", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs"]] as const) {
  await check(`pick up a BTC drop as real ${to}`, async () => price(await near.quotePickup({
    asset: "BTC", to, amount: 100_000n, vault: vault.address, recipient, dry: true })));
}
process.exit(failed ? 1 : 0);
