import { bnbench, handler, read } from "@/src/server";

interface Crossing { dir: string; token: string; amount: string; state: string; bscTx: string | null; btcTx: string | null }

/** The one-time wallet's crossings to Bitcoin, newest first. */
export const POST = handler(60, async (b) =>
  (await bnbench<Crossing[]>(`/v1/bridge/crossings?limit=5&user=${read.evm(b, "courier")}`))
    .filter((c) => c.dir === "toBitcoin")
    .map(({ token, amount, state, bscTx, btcTx }) => ({ token, amount, state, bscTx, btcTx })));
