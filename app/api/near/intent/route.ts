import { handler, partner, read } from "@/src/server";

export const POST = handler(20, (b) => partner().generateIntent({ vault: read.evm(b, "vault"), depositAddress: read.depositAddress(b) }));
