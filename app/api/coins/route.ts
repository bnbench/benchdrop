import { bnbench } from "@/src/server";

interface ApiCoin { token: string; name: string; symbol: string; imageUri: string | null; runeName: string | null; bridgeEnabled: boolean; priceBtcb: string }

let cached: { at: number; body: unknown } | undefined;

/** Coins whose Rune can already be sent to Bitcoin, biggest first. Kept for 30 seconds for everybody. */
export async function GET() {
  if (!cached || Date.now() - cached.at > 30_000) {
    try {
      const [coins, site] = await Promise.all([
        bnbench<ApiCoin[]>("/v1/coins?sort=top"),
        bnbench<{ etch?: { btcUsd?: number } }>("/v1/site"),
      ]);
      cached = {
        at: Date.now(),
        body: {
          btcUsd: site.etch?.btcUsd ?? null,
          coins: coins.filter((c) => c.bridgeEnabled).map(({ token, name, symbol, imageUri, runeName, priceBtcb }) =>
            ({ token, name, symbol, imageUri, runeName, priceBtcb })),
        },
      };
    } catch {
      if (!cached) return Response.json({ error: "UNAVAILABLE" }, { status: 502 });
    }
  }
  return Response.json(cached!.body);
}
export const dynamic = "force-dynamic";
