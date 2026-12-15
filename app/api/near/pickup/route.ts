import { handler, partner, read } from "@/src/server";

export const POST = handler(20, (b) => {
  const to = read.asset(b, "to");
  return partner().quotePickup({ asset: read.asset(b), to, amount: read.amount(b), vault: read.evm(b, "vault"), recipient: read.payee(b, to), dry: read.dry(b) });
});
