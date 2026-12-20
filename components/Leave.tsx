"use client";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import { ADDRESS, walletFor } from "@/src/address";
import { api, benches, compact, explain, fromUnits, tag, toUnits, usd, type Coin, type Coins } from "@/src/client";
import { addressId, estimatePickup, isReal, newDrop, sealDrop, type Asset, type Lock, type Quote, type SwapStatus } from "@/src/core";
import { useCore } from "@/src/use-core";
import { forgetLeft, leftDrops, saveLeft, type Left } from "@/src/store";
import { Mirror } from "./Mirror";
import { Copy, Steps, type StepState } from "./bits";
import { CoinPicker } from "./CoinPicker";

const PRESETS: Record<Asset, string[]> = {
  BNB: ["0.06", "0.1", "0.25", "0.5"],
  BTC: ["0.0006", "0.001", "0.002", "0.005"],
  ZEC: ["0.05", "0.1", "0.25", "0.5"],
  SOL: ["0.5", "0.75", "1.5", "3"],
};
/** Below these, the fees eat too much: the bridge fee for a Rune, the payout fee for a real coin. */
const MIN_USD = { rune: 25, real: 10 };
const SAMPLE: Record<Asset, string> = { BTC: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", ZEC: "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs", BNB: "0x1168c69d4c7e961Af6d22c63205088C02323c0bE", SOL: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" };
/** What the receiver has to have, said to the sender while it can still change the choice. */
const needs = (bench: string) => `They will need ${walletFor(bench)}.`;
const DONE: SwapStatus[] = ["SUCCESS", "REFUNDED", "FAILED"];

const SIDES: [string, string] = ["You leave", "They pick up about"];
const WORDS = {
  title: "Leave it under the bench",
  text: "Pay with BNB, BTC, ZEC or SOL and send someone the link. They pick it up as a BNBench coin, BNB, BTC, ZEC or SOL, and no public record ties the two together.",
};
const SEALED = {
  title: "Leave it sealed for them",
  text: "Pay with BNB, BTC, ZEC or SOL. Only the owner of this Benchdrop address can open it, so there is no link to send and nothing to leak.",
};
const SEALED_HOME = {
  title: "Leave it sealed for them",
  text: "Pay with BNB, BTC, ZEC or SOL. Only the owner of the Benchdrop address you paste can open it, so there is no link to send and nothing to leak.",
};
/** The address in what somebody pasted: the whole link, or only its end. */
const addressIn = (text: string) => {
  const id = text.trim().slice(text.trim().lastIndexOf("#") + 1);
  return /^[1-9A-HJ-NP-Za-km-z]{28,34}$/.test(id) ? id : undefined;
};
const short = (id: string) => `${id.slice(0, 6)}…${id.slice(-4)}`;

/** `sealed`: the page was opened from a Benchdrop address (after the #), and the drop is sealed for it. */
export function Leave({ sealed = false }: { sealed?: boolean }) {
  /** The address's lock, once this browser has checked it is that address's own. */
  const [to, setTo] = useState<Lock>();
  const [noAddress, setNoAddress] = useState("");
  /** On the front page the sender chooses. Sealed comes first: it is the one that cannot leak. */
  const [mode, setMode] = useState<"sealed" | "link">("sealed");
  const sealing = sealed || mode === "sealed";
  const [toText, setToText] = useState("");
  const [toError, setToError] = useState("");
  const toInput = useRef<HTMLInputElement>(null);
  /** They pressed the button without an address. */
  const [askedTo, setAskedTo] = useState(false);
  const [origin, setOrigin] = useState("");
  const [coins, setCoins] = useState<Coin[]>();
  const [offline, setOffline] = useState(false);
  const [coin, setCoin] = useState<Coin>();
  const [asset, setAsset] = useState<Asset>("BNB");
  const [amount, setAmount] = useState("0.1");
  const [refundTo, setRefundTo] = useState("");
  const refundInput = useRef<HTMLInputElement>(null);
  /** They pressed the button without a refund address: say what is missing instead of a button that stays grey. */
  const [asked, setAsked] = useState(false);
  const [price, setPrice] = useState<Quote>();
  /** What would reach the receiver, after every fee. */
  const [gets, setGets] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drop, setDrop] = useState<Left>();
  const [saved, setSaved] = useState(false);
  const [left, setLeft] = useState<Left[]>([]);

  useEffect(() => {
    setLeft(leftDrops());
    const open = (list: Coin[]) => {
      setCoins(list);
      const all = benches(list, "BNB");
      const wanted = new URLSearchParams(location.search).get("coin")?.toLowerCase();
      setCoin(all.find((c) => c.token.toLowerCase() === wanted) ?? all[0]);
    };
    api.coins().then((d: Coins) => open(d.coins), () => { setOffline(true); open([]); }); // picking up a real coin does not need BNBench
  }, []);

  useEffect(() => {
    if (!sealed) return;
    const id = location.hash.slice(1);
    (async () => {
      const found = await api.address(id);
      if ((await addressId(found.lock, found.read)) !== id) throw new Error("BAD_ADDRESS");
      setTo({ id, ...found });
    })().catch((e) => setNoAddress(explain(id ? e : new Error("BAD_ID"))));
  }, [sealed]);

  // The front page: an address pasted by the sender, looked up once they stop typing.
  useEffect(() => {
    setOrigin(location.origin);
    if (sealed) return;
    setTo(undefined);
    setToError("");
    if (!toText.trim()) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const id = addressIn(toText);
        if (!id) throw new Error("BAD_ID");
        const found = await api.address(id);
        if ((await addressId(found.lock, found.read)) !== id) throw new Error("BAD_ADDRESS");
        if (!stale) setTo({ id, ...found });
      } catch (e) {
        if (!stale) setToError(explain(e));
      }
    }, 400);
    return () => { stale = true; clearTimeout(timer); };
  }, [toText, sealed]);

  const units = toUnits(asset, amount);
  useCore(); // redraws once the address checks can run
  const refundOk = ADDRESS[asset].ok(refundTo.trim());

  // A price for the amount, from a throwaway drop: nothing about the real one leaves the page before it is made.
  useEffect(() => {
    setPrice(undefined);
    setGets(undefined);
    setError("");
    if (!units || !coin) return;
    let stale = false;
    const id = setTimeout(async () => {
      const { vault, courier } = await newDrop(location.origin, coin.token);
      if (stale) return;
      api.leave({ asset, amount: units.toString(), vault, refundTo: SAMPLE[asset], dry: true })
        .then((p) => !stale && setPrice(p), (e) => !stale && setError(explain(e)));
      const bench = coin.token;
      const out = isReal(bench)
        ? api.pickup({ asset, to: bench, amount: units.toString(), vault, recipient: SAMPLE[bench], dry: true })
          .then((q) => `${Number(q.amountOutFormatted).toFixed(6)} ${bench}`)
        : api.pickup({ asset, to: "BNB", amount: units.toString(), vault, recipient: courier, dry: true })
          .then((q) => estimatePickup(bench, q.amountOut, courier))
          .then((n) => Number(n / 10n ** 12n) / 1e6)
          .then((n) => (n ? `${compact(n)} ${coin.symbol}` : undefined));
      out.then((g) => !stale && setGets(g))
        .catch(() => {}); // the page works without the estimate
    }, 500);
    return () => { stale = true; clearTimeout(id); };
  }, [asset, units?.toString(), coin?.token]);

  const real = !!coin && isReal(coin.token);
  const min = real ? MIN_USD.real : MIN_USD.rune;
  const small = price && Number(price.amountInUsd) < min * 0.97;

  async function make() {
    if (!units || !coin) return;
    if (sealing && !to) {
      setAskedTo(true);
      return toInput.current?.focus();
    }
    // An address pasted earlier is not used once the sender has switched to a link.
    const sealFor = sealing ? to : undefined;
    if (!refundOk) {
      setAsked(true);
      return refundInput.current?.focus();
    }
    setBusy(true);
    setError("");
    try {
      const fresh = await newDrop(location.origin, coin.token);
      const quote = await api.leave({ asset, amount: units.toString(), vault: fresh.vault, refundTo: refundTo.trim(), dry: false });
      if (!quote.depositAddress) throw new Error("NO_DEPOSIT_ADDRESS");
      // Sealed and handed over before anything is paid: if this fails, no money has moved.
      if (sealFor) await api.sealedLeave({ id: sealFor.id, sealed: await sealDrop(sealFor, fresh.link) });
      const made: Left = {
        link: fresh.link, under: tag(coin), ...(gets ? { gets } : {}), asset, amount: fromUnits(asset, units),
        depositAddress: quote.depositAddress, ...(quote.depositMemo ? { depositMemo: quote.depositMemo } : {}),
        status: "PENDING_DEPOSIT", at: Date.now(), ...(sealFor ? { to: sealFor.id } : {}),
      };
      saveLeft(made);
      setLeft(leftDrops());
      setSaved(false);
      setDrop(made);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  const onStatus = useCallback((status: SwapStatus) => setDrop((d) => {
    if (!d || d.status === status) return d;
    const next = { ...d, status };
    saveLeft(next);
    setLeft(leftDrops());
    return next;
  }), []);

  if (drop) return <Made drop={drop} saved={saved} onSaved={() => setSaved(true)} onStatus={onStatus} onNew={() => setDrop(undefined)} />;
  if (sealed && noAddress) return (
    <Mirror small title="We can't find this address" sides={["", "Sealed for them"]} under="nobody">
      <p className="note">{noAddress}</p>
    </Mirror>
  );

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); void make(); }}>
        <Mirror
          {...(sealed ? SEALED : sealing ? SEALED_HOME : WORDS)}
          lead={!sealed && (
            <div className="mode" role="radiogroup" aria-label="Who can open it">
              <label>
                <input type="radio" name="mode" checked={mode === "sealed"} onChange={() => setMode("sealed")} />
                <span><b>Sealed</b><small>Only the person you choose can open it</small><i>Safer</i></span>
              </label>
              <label>
                <input type="radio" name="mode" checked={mode === "link"} onChange={() => { setMode("link"); setAskedTo(false); }} />
                <span><b>Link</b><small>Anyone who gets the link can open it</small></span>
              </label>
            </div>
          )}
          sides={SIDES}
          topLength={amount.length + asset.length + 1}
          top={(
            <label className="amount">
              <span className="amount__grow" data-value={amount || "0"}>
                <input aria-label={`Amount in ${asset}`} inputMode="decimal" autoComplete="off" size={1} maxLength={12} placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", ".").trim())} />
              </span>
              <span>{asset}</span>
            </label>
          )}
          gets={gets ?? coin?.symbol}
          under={gets ?? coin?.symbol ?? "bench"}
          caption={small
            ? <span className="bad">Leave at least {usd(min)}. Below that, fees eat too much of it.</span>
            : price && coin
              ? <>You pay {usd(price.amountInUsd)}. They get {real ? `real ${coin.symbol}` : "a Rune on Bitcoin"}, after all fees.</>
              : units && !error ? "Pricing…" : "Type an amount"}
        >
          <div className="chips" role="group" aria-label="Common amounts">
            {PRESETS[asset].map((p) => <button type="button" key={p} aria-pressed={p === amount} onClick={() => setAmount(p)}>{p}</button>)}
          </div>
          <div className="bar">
            {sealing && !sealed && (
              <div className="bar__cell bar__cell--wide">
                <label className="bar__label" htmlFor="to">Their Benchdrop address</label>
                <input id="to" ref={toInput} value={toText} onChange={(e) => { setToText(e.target.value); setAskedTo(false); }} placeholder="Paste their address, or the link they sent you" autoComplete="off" spellCheck={false} aria-invalid={!!toError || (askedTo && !to)} />
                <p className="bar__ask">
                  {to ? <span className="good">Found address {short(to.id)}. Only its owner can open this drop.</span>
                    : toError ? <span className="bad">{toError}</span>
                    : <>They do not have one yet? It takes ten seconds, with Face ID or a fingerprint. <Copy text={`${origin}/receive`} label="Copy the link to send them" className="btn btn--sm" /></>}
                </p>
              </div>
            )}
            <fieldset className="bar__cell">
              <legend>Pay with</legend>
              <div className="seg">
                {(Object.keys(PRESETS) as Asset[]).map((a) => (
                  <label key={a}><input type="radio" name="asset" checked={a === asset} onChange={() => { setAsset(a); setAmount(PRESETS[a][1]!); setRefundTo(""); setAsked(false); }} /><span>{a}</span></label>
                ))}
              </div>
            </fieldset>
            <div className="bar__cell">
              <span className="bar__label">Under this coin</span>
              {coins && coin ? <CoinPicker coins={benches(coins, asset)} value={coin} onPick={setCoin} /> : <span className="hint">Loading coins…</span>}
            </div>
            <label className="bar__cell">
              <span className="bar__label">If it fails, send it back to</span>
              <input ref={refundInput} value={refundTo} onChange={(e) => setRefundTo(e.target.value)} placeholder={ADDRESS[asset].hint} autoComplete="off" spellCheck={false} aria-invalid={(asked || !!refundTo) && !refundOk} />
            </label>
            <button className="btn btn--gold" disabled={busy || !price || !!small || (sealed && !to)}>{sealing ? (busy ? "Sealing it…" : "Seal the drop") : busy ? "Making the link…" : "Make the link"}</button>
          </div>
          <p className="bar__note" role={error || (askedTo && !to) || ((asked || refundTo) && !refundOk) ? "alert" : undefined}>
            {error ? <span className="bad">{error}</span>
              : askedTo && sealing && !to ? <span className="bad">Paste their Benchdrop address or its link first. If they have none, send them the link above, or choose Link.</span>
              : refundTo && !refundOk ? <span className="bad">This is not a {ADDRESS[asset].chain} address we can use.</span>
              : asked && !refundOk ? <span className="bad">Add {ADDRESS[asset].hint.replace("Your", "your")} first. If something fails, the money goes back there.</span>
              : offline ? "BNBench is not answering, so only BNB, BTC, ZEC and SOL can be picked right now."
              : coin?.token === asset ? `${needs(asset)} Same coin in and out is easier to match, so another coin hides more.`
              : `${sealed ? `Sealed for address ${to ? short(to.id) : "…"}. ` : sealing && to ? `Sealed for address ${short(to.id)}. ` : ""}${needs(coin?.token ?? "")}`}
          </p>
        </Mirror>
      </form>
      {left.length > 0 && (
        <section className="left" aria-labelledby="left">
          <h2 id="left">Your drops</h2>
          <p className="hint">Kept only in this browser. Anyone using it can open them.</p>
          <ul>
            {left.map((d) => (
              <li key={d.link}>
                <span><b>{d.amount} {d.asset}</b> under {d.under}{d.to && `, sealed for ${short(d.to)}`}<small>{new Date(d.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</small></span>
                <span className="left__do">
                  {!d.to && <Copy text={d.link} label="Copy link" className="btn btn--sm" />}
                  <button type="button" className="btn btn--sm" onClick={() => { setDrop(d); setSaved(true); scrollTo({ top: 0 }); }}>Open</button>
                  <button type="button" className="btn btn--sm" onClick={() => {
                    if (confirm(d.to ? "Forget this link? It is your only way to take the drop back if they never open it." : "Forget this link? If nobody else has it, whatever is in the drop is lost.")) { forgetLeft(d.link); setLeft(leftDrops()); }
                  }}>Forget</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** A drop whose link exists: save it, pay for it, then it sinks under the bench. */
function Made({ drop, saved, onSaved, onStatus, onNew }: {
  drop: Left; saved: boolean; onSaved: () => void; onStatus: (s: SwapStatus) => void; onNew: () => void;
}) {
  const [qr, setQr] = useState("");
  const { status } = drop;
  useEffect(() => {
    QRCode.toString(drop.depositAddress, { type: "svg", margin: 1, color: { dark: "#131516", light: "#f1f3f5" } }).then(setQr, () => {});
  }, [drop.depositAddress]);
  useEffect(() => {
    if (!saved || DONE.includes(status)) return;
    const look = () => {
      if (document.visibilityState === "visible")
        api.status({ depositAddress: drop.depositAddress, ...(drop.depositMemo ? { depositMemo: drop.depositMemo } : {}) }).then(onStatus, () => {});
    };
    look();
    const id = setInterval(look, 8_000);
    return () => clearInterval(id);
  }, [drop.depositAddress, drop.depositMemo, saved, status, onStatus]);

  const sum = `${drop.amount} ${drop.asset}`;
  const gets = drop.gets ?? drop.under.replace("$", "");
  const above = { small: true, sides: SIDES, top: sum, topLength: sum.length, gets, under: gets };

  if (!saved && drop.to) return (
    <Mirror {...above} title="Keep this link for yourself" text="The drop is sealed for their address, so you send them nothing. This link is your own way to take it back if they never open it.">
      <div className="card">
        <code className="secret">{drop.link}</code>
        <Copy text={drop.link} label="Copy my take-back link" className="btn btn--gold btn--wide" />
        <button type="button" className="btn btn--wide" onClick={onSaved}>I kept it, show where to pay</button>
        <p className="hint">Do not send it to anyone: whoever has it can take the drop. A copy also stays in this browser, under Your drops.</p>
      </div>
    </Mirror>
  );
  if (!saved) return (
    <Mirror {...above} title="Save the link first" text="It is the only key to the drop. If you lose it after paying, nobody can open it, including us.">
      <div className="card">
        <code className="secret">{drop.link}</code>
        <Copy text={drop.link} label="Copy the link" className="btn btn--gold btn--wide" />
        <button type="button" className="btn btn--wide" onClick={onSaved}>I saved it, show where to pay</button>
        <p className="hint">A copy also stays in this browser, under Your drops.</p>
      </div>
    </Mirror>
  );
  if (status === "SUCCESS" && drop.to) return (
    <Mirror title="It's under the bench, sealed" sides={["", "Sealed for them"]} under={sum} caption={<>{sum} is waiting under <b>{drop.under}</b></>}>
      <div className="card">
        <p>Only address <b>{short(drop.to)}</b> can open it. There is nothing to send: tell them it is there, and they will find it at their Benchdrop address. {needs(drop.under)}</p>
        <button type="button" className="btn btn--gold btn--wide" onClick={onNew}>Leave another</button>
        <p className="hint">Changed your mind? Your take-back link is under Your drops: open it yourself before they do.</p>
      </div>
    </Mirror>
  );
  if (status === "SUCCESS") return (
    <Mirror title="It's under the bench" sides={["", "Under the bench"]} under={sum} caption={<>{sum} is waiting under <b>{drop.under}</b></>}>
      <div className="card">
        <p>Send the link to the person it is for, and to nobody else. {needs(drop.under)}</p>
        <code className="secret">{drop.link}</code>
        <Copy text={drop.link} label="Copy the link" className="btn btn--gold btn--wide" />
        <button type="button" className="btn btn--wide" onClick={onNew}>Leave another</button>
        <p className="hint">Changed your mind? Open the link yourself before they do. Next time, ask for their Benchdrop address and seal it: then there is no link that can leak.</p>
      </div>
    </Mirror>
  );
  if (status === "REFUNDED" || status === "FAILED") return (
    <Mirror {...above} title={status === "REFUNDED" ? "It was sent back" : "The payment did not go through"}>
      <div className="card">
        <p>{status === "REFUNDED" ? "NEAR Intents could not accept the payment and returned it to your refund address. This link is empty." : "NEAR Intents reported a failure. Keep the link and the address below in case support asks for them."}</p>
        {status === "FAILED" && <code className="secret">{drop.depositAddress}</code>}
        <button type="button" className="btn btn--wide" onClick={onNew}>Leave another</button>
      </div>
    </Mirror>
  );
  const seen: StepState = status === "PENDING_DEPOSIT" || status === "INCOMPLETE_DEPOSIT" ? "now" : "done";
  return (
    <Mirror {...above} title="Send exactly this" text={`${sum} in one payment, on ${ADDRESS[drop.asset].chain}, from any wallet or exchange.`}>
      <div className="card">
        <div className="pay">
          <div className="pay__qr" dangerouslySetInnerHTML={{ __html: qr }} />
          <div>
            <code className="secret">{drop.depositAddress}</code>
            <Copy text={drop.depositAddress} label="Copy address" className="btn btn--sm" />
            {drop.depositMemo && <p>Memo, required: <code>{drop.depositMemo}</code></p>}
          </div>
        </div>
        {status === "INCOMPLETE_DEPOSIT" && <p className="error" role="alert">Less than {sum} arrived. Send the rest to the same address.</p>}
        <Steps items={[
          { label: "Payment seen", state: seen, detail: seen === "now" ? `Waiting for ${ADDRESS[drop.asset].chain}. You can close this page: the drop stays in Your drops.` : undefined },
          { label: "Moved into the private balance", state: seen === "done" ? "now" : "todo" },
          { label: "Ready to pick up", state: "todo" },
        ]} />
      </div>
    </Mirror>
  );
}
