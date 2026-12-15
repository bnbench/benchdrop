import { handler, partner, read } from "@/src/server";

export const POST = handler(20, async (b) => ({
  intentHash: await partner().submitIntent({ payload: read.text(b, "payload"), signature: read.text(b, "signature") }),
}));
