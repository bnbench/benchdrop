import { handler, partner, read } from "@/src/server";

export const POST = handler(40, (b) =>
  partner().quoteLeave({ asset: read.asset(b), amount: read.amount(b), vault: read.evm(b, "vault"), refundTo: read.text(b, "refundTo"), dry: read.dry(b) }));
