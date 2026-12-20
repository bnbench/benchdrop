"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, explain, REAL, tag, type Coin } from "@/src/client";
import { addressFromSeed, isReal, openSealed, type Address, type Unsealed } from "@/src/core";
import { hasPasskeys, makePasskey, usePasskey } from "@/src/passkey";
import { myAddress, saveMyAddress } from "@/src/store";
import { Mirror } from "./Mirror";
import { Copy } from "./bits";

interface Waiting extends Unsealed { name: string }
const SIDES: [string, string] = ["", "Sealed for you"];
const short = (id: string) => `${id.slice(0, 6)}…${id.slice(-4)}`;

/** A Benchdrop address: made once with a passkey, shared anywhere, and the only thing that opens drops sealed for it. */
export function Receive() {
  const [me, setMe] = useState<Address>();
  /** The passkey's bytes, kept only while this page is open. */
  const seed = useRef<Uint8Array>(undefined);
  const [busy, setBusy] = useState<"making" | "opening">();
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState<Waiting[]>();
  const [looking, setLooking] = useState(false);
  const [coins, setCoins] = useState<Coin[]>([]);
  const [known, setKnown] = useState<string>();
  const [can, setCan] = useState(true);

  useEffect(() => {
    setKnown(myAddress());
    setCan(hasPasskeys());
    api.coins().then((c) => setCoins(c.coins), () => {});
  }, []);

  const look = useCallback(async (mine: Address) => {
    if (!seed.current) return;
    setLooking(true);
    try {
      const listed = await api.sealedList({ id: mine.id, token: mine.token });
      const opened = await Promise.all(listed.map(async (s) => ({ name: s.name, drop: await openSealed(seed.current!, s.sealed) })));
      // Anyone can leave anything in an inbox. What does not open is not a drop: it is cleared away.
      const junk = opened.filter((o) => !o.drop).map((o) => o.name);
      for (let i = 0; i < junk.length; i += 50) await api.sealedForget({ id: mine.id, token: mine.token, names: junk.slice(i, i + 50) }).catch(() => {});
      setWaiting(opened.flatMap((o) => (o.drop ? [{ ...o.drop, name: o.name }] : [])).reverse());
      setError("");
    } catch (e) {
      setError(explain(e));
    } finally {
      setLooking(false);
    }
  }, []);

  async function enter(how: "making" | "opening") {
    setBusy(how);
    setError("");
    try {
      const bytes = await (how === "making" ? makePasskey() : usePasskey());
      const mine = await addressFromSeed(bytes);
      // The server keeps only the public lock. Asking again is harmless, and puts it back if it was ever lost.
      if ((await api.addressNew({ lock: mine.lock, read: mine.read })) !== mine.id) throw new Error("BAD_ADDRESS");
      seed.current = bytes;
      saveMyAddress(mine.id);
      setMe(mine);
      void look(mine);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function forget(d: Waiting) {
    if (!me || !confirm("Remove this drop from your list? If it has not been picked up, only the sender can still take it back.")) return;
    await api.sealedForget({ id: me.id, token: me.token, names: [d.name] }).catch(() => {});
    void look(me);
  }

  if (!me) return (
    <Mirror
      title="A drop only you can open"
      text="Make a Benchdrop address once and share it anywhere. Drops left for it are sealed: no link to pass around, and nobody else can open them."
      sides={SIDES}
      under="only you"
    >
      <div className="card">
        {can ? (
          <>
            <button type="button" className="btn btn--gold btn--wide" disabled={!!busy} onClick={() => void enter("making")}>{busy === "making" ? "Waiting for your device…" : "Make my address"}</button>
            <button type="button" className="btn btn--wide" disabled={!!busy} onClick={() => void enter("opening")}>{busy === "opening" ? "Waiting for your device…" : known ? `Open my address ${short(known)}` : "I already have one"}</button>
            <p className="hint">It uses a passkey: Face ID, a fingerprint or your screen lock. Nothing to write down, and it works on your other devices that share your passkeys. Making one asks you twice.</p>
          </>
        ) : <p className="error" role="alert">{explain(new Error("NO_PASSKEYS"))}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </Mirror>
  );

  const link = `${location.origin}/to#${me.id}`;
  const count = waiting?.length ?? 0;
  const under = (bench: string) => {
    const coin = isReal(bench) ? REAL[bench] : coins.find((c) => c.token.toLowerCase() === bench.toLowerCase());
    return coin ? tag(coin) : short(bench);
  };
  return (
    <>
      <Mirror small title="Your Benchdrop address" sides={SIDES} under={count ? `${count} sealed` : "only you"} caption={<>Address <b>{short(me.id)}</b></>}>
        <div className="card">
          <p>Share it with anyone, anywhere, as a link or as the address alone. It is not a secret: all it can do is seal a drop for you.</p>
          <div className="field"><span>Link</span><code className="secret" data-copy="link">{link}</code></div>
          <Copy text={link} label="Copy the link" className="btn btn--gold btn--wide" />
          <div className="field"><span>Address only</span><code className="secret" data-copy="address">{me.id}</code></div>
          <Copy text={me.id} label="Copy the address only" className="btn btn--wide" />
          <p className="hint">Only your passkey opens what is left here. If you lose it, only the sender can take a drop back.</p>
        </div>
      </Mirror>
      <section className="left" aria-labelledby="sealed">
        <h2 id="sealed">Sealed drops for you</h2>
        <p className="hint">{waiting === undefined ? "Looking…" : count ? "Open one to see what is inside and pick it up. A payment can take a while to arrive." : "Nothing yet. When someone leaves you a drop, it shows up here."}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <ul>
          {waiting?.map((d) => (
            <li key={d.name}>
              <span><b>Under {under(d.bench)}</b>{d.at > 0 && <small>{new Date(d.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</small>}</span>
              <span className="left__do">
                <a className="btn btn--sm" href={d.link}>Open</a>
                <button type="button" className="btn btn--sm" onClick={() => void forget(d)}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
        <p className="left__do"><button type="button" className="btn btn--sm" disabled={looking} onClick={() => void look(me)}>{looking ? "Looking…" : "Look again"}</button></p>
      </section>
    </>
  );
}
