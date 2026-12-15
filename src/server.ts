import { isAddress } from "viem";
import { ADDRESS } from "./address";
import { ASSETS, NearError, NearIntents, type Asset } from "./near";

/** The only code that holds the partner key. Nothing here logs: a log line could tie two sides of a drop together. */
export function partner(): NearIntents {
  const partnerKey = process.env.NEAR_PARTNER_KEY;
  if (!partnerKey) throw new NearError(503, "NOT_CONFIGURED");
  return new NearIntents({ partnerKey });
}

const WINDOW_MS = 60_000;
const hits = new Map<string, { count: number; until: number }>();

function limited(req: Request, max: number): boolean {
  const now = Date.now();
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
  // nginx sets X-Real-IP; without a proxy everybody shares one bucket.
  const key = `${new URL(req.url).pathname} ${req.headers.get("x-real-ip") ?? "local"}`;
  const hit = hits.get(key);
  if (!hit || hit.until < now) {
    hits.set(key, { count: 1, until: now + WINDOW_MS });
    return false;
  }
  return ++hit.count > max;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export class BadRequest extends Error {}

type Body = Record<string, unknown>;

/** POST only, so addresses never land in an access log's URL. */
export const handler = (max: number, run: (body: Body) => Promise<unknown>) => async (req: Request): Promise<Response> => {
  if (limited(req, max)) return json({ error: "SLOW_DOWN" }, 429);
  try {
    const text = await req.text();
    if (text.length > 4_000) throw new BadRequest("TOO_LONG");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new BadRequest("BAD_JSON");
    }
    if (!body || typeof body !== "object") throw new BadRequest("BAD_JSON");
    return json(await run(body as Body));
  } catch (e) {
    if (e instanceof BadRequest) return json({ error: e.message }, 400);
    if (e instanceof NearError) return json({ error: "NEAR", message: e.message }, e.status === 400 ? 400 : 502);
    return json({ error: "UNAVAILABLE" }, 502);
  }
};

const str = (b: Body, k: string, ok: (s: string) => boolean): string => {
  const v = b[k];
  if (typeof v !== "string" || v.length > 2_000 || !ok(v)) throw new BadRequest(`BAD_${k.toUpperCase()}`);
  return v;
};
export const read = {
  asset: (b: Body, k = "asset") => str(b, k, (s) => Object.hasOwn(ASSETS, s)) as Asset,
  payee: (b: Body, asset: Asset) => str(b, "recipient", ADDRESS[asset].ok),
  amount: (b: Body) => BigInt(str(b, "amount", (s) => /^[1-9]\d{0,24}$/.test(s))),
  evm: (b: Body, k: string) => str(b, k, (s) => isAddress(s, { strict: false })),
  text: (b: Body, k: string) => str(b, k, (s) => s.length > 0),
  depositAddress: (b: Body) => str(b, "depositAddress", (s) => /^[\w.:-]{20,120}$/.test(s)),
  memo: (b: Body) => (b.depositMemo == null ? {} : { depositMemo: str(b, "depositMemo", (s) => /^[\w.:-]{1,120}$/.test(s)) }),
  dry: (b: Body) => b.dry !== false,
};

const BNBENCH_API = process.env.BNBENCH_API ?? "https://api.bnbench.fun";
export async function bnbench<T>(path: string): Promise<T> {
  const res = await fetch(BNBENCH_API + path, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
  if (!res.ok) throw new Error(`BNBench API ${res.status}`);
  return (await res.json()) as T;
}
