import { handler, partner, read } from "@/src/server";

export const POST = handler(60, async (b) => ({ status: await partner().status({ depositAddress: read.depositAddress(b), ...read.memo(b) }) }));
