"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi } from "@/src/bnbench";
import { ADDRESS, walletFor } from "@/src/address";
import { api, chain, compact, courierWallet, explain, fromUnits, REAL, short, tag, three, usd, type Coin, type Crossing } from "@/src/client";
import { courierOf, fromLink, isReal, vaultOf, type Drop } from "@/src/link";
import { NearIntents, checkTransfer, heldCoins, signPayload, type Asset, type Held, type SwapStatus } from "@/src/near";
import { checkDeployment, estimatePickup, pickupAsRune, type Step } from "@/src/pickup";
import { findTaken, saveTaken, type Taken } from "@/src/store";
import { taprootProgram } from "@/src/taproot";
import { Mirror } from "./Mirror";
import { Copy, Runes, Steps, type StepState } from "./bits";

type Found =
  | { at: "looking" } | { at: "bad-link" } | { at: "offline" } | { at: "empty" }
  | { at: "private"; held: Held }
  /** Already out of the private balance: BNB or coins are in the one-time wallet. */
  | { at: "courier" }
  | { at: "crossing"; crossing: Crossing }
  /** A real coin, taken out of the private balance and on its way to the receiver. */
  | { at: "paid"; taken: Taken };
type Doing = "unlocking" | Step;

/** Enough BNB for the bridge fee and gas, with something left to buy. */
const WORTH_RESUMING = 4n * 10n ** 15n;
/** Stands in for the receiver's address until they type it, to ask for a price. */
const SAMPLE: Record<Asset, string> = { BTC: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", ZEC: "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs", BNB: "0x1168c69d4c7e961Af6d22c63205088C02323c0bE" };
const near = new NearIntents();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function Pickup() {
  const [drop, setDrop] = useState<Drop>();
  const [found, setFound] = useState<Found>({ at: "looking" });
  const [coin, setCoin] = useState<Coin>();
  const [worth, setWorth] = useState<number>();
  /** What arrives after every fee. */
  const [about, setAbout] = useState<string>();
  const [address, setAddress] = useState("");
  const [doing, setDoing] = useState<Doing>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const running = useRef(false);

  const look = useCallback(async (d: Drop): Promise<Found> => {
    const inside = async () => heldCoins(await near.balances(await near.signIn(vaultOf(d))))[0];
    if (isReal(d.token)) {
      const held = await inside();
      if (held) return { at: "private", held };
      const taken = findTaken(vaultOf(d).address);
      return taken ? { at: "paid", taken } : { at: "empty" };
    }
    const courier = courierOf(d).address;
    const [crossings, bnb, coins] = await Promise.all([
      api.crossings(courier),
      chain.getBalance({ address: courier }),
      chain.readContract({ address: d.token, abi: erc20Abi, functionName: "balanceOf", args: [courier] }),
    ]);
    if (coins >= 10n ** 12n) return { at: "courier" };
    if (crossings[0]) return { at: "crossing", crossing: crossings[0] };
    if (bnb > WORTH_RESUMING) return { at: "courier" };
    const held = await inside();
    return held ? { at: "private", held } : { at: "empty" };
  }, []);

  useEffect(() => {
    let d: Drop;
    try {
      d = fromLink(location.href);
    } catch {
      return setFound({ at: "bad-link" });
    }
    setDrop(d);
    look(d).then(setFound, () => setFound({ at: "offline" }));
    if (isReal(d.token)) return setCoin(REAL[d.token]);
    api.coins().then((c) => {
      setCoin(c.coins.find((x) => x.token.toLowerCase() === d.token.toLowerCase()));
    }, () => {});
  }, [look]);

  useEffect(() => {
    if (!drop || found.at !== "private") return;
    const { token } = drop;
    const ask = { asset: found.held.asset, amount: found.held.amount.toString(), vault: vaultOf(drop).address, dry: true };
    const courier = courierOf(drop).address;
    (async () => {
      const q = await api.pickup({ ...ask, ...(isReal(token) ? { to: token, recipient: SAMPLE[token] } : { to: "BNB", recipient: courier }) });
      setWorth(Number(q.amountOutUsd));
      if (isReal(token)) return setAbout(Number(q.amountOutFormatted).toFixed(6));
      const n = Number((await estimatePickup(chain, token, BigInt(q.amountOut), courier)) / 10n ** 12n) / 1e6;
      if (n) setAbout(compact(n));
    })().catch(() => {});
  }, [drop, found]);

  // A crossing moves by itself; an empty drop may still be on its way in.
  useEffect(() => {
    if (!drop || doing || !(found.at === "empty" || (found.at === "crossing" && found.crossing.state !== "arrived"))) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") look(drop).then(setFound, () => {});
    }, 20_000);
    return () => clearInterval(id);
  }, [drop, found, doing, look]);

  const token = drop?.token;
  const addressError = useMemo(() => {
    if (!address.trim() || !token) return "";
    if (isReal(token)) return ADDRESS[token].ok(address.trim()) ? "" : `This is not a ${ADDRESS[token].chain} address we can pay. Copy it from your wallet again.`;
    try {
      taprootProgram(address);
      return "";
    } catch (e) {
      return explain(e);
    }
  }, [address, token]);

  /** Takes everything out of the private balance, as `to`, to a public address. */
  async function takeOut(d: Drop, held: Held, to: Asset, recipient: string, beforeSubmit?: (t: Taken) => void): Promise<string> {
    const vault = vaultOf(d);
    const quote = await api.pickup({ asset: held.asset, to, amount: held.amount.toString(), vault: vault.address, recipient, dry: false });
    if (!quote.depositAddress) throw new Error("NO_DEPOSIT_ADDRESS");
    const intent = await api.intent({ vault: vault.address, depositAddress: quote.depositAddress });
    checkTransfer(intent, { ...held, vault: vault.address, depositAddress: quote.depositAddress });
    const signature = await signPayload(vault, intent.payload);
    beforeSubmit?.({ depositAddress: quote.depositAddress, out: `${Number(quote.amountOutFormatted).toFixed(6)} ${to}`, recipient });
    await api.submit({ payload: intent.payload, signature });
    return quote.depositAddress;
  }

  async function unlock(d: Drop, held: Held) {
    const courier = courierOf(d).address;
    const depositAddress = await takeOut(d, held, "BNB", courier);
    for (let i = 0; i < 100; i++) {
      await sleep(3_000);
      if ((await chain.getBalance({ address: courier }).catch(() => 0n)) > WORTH_RESUMING) return;
      if (i % 4 === 3) {
        const status = await api.status({ depositAddress }).catch(() => undefined);
        if (status === "REFUNDED" || status === "FAILED") throw new Error("SWAP_FAILED");
      }
    }
    throw new Error("SLOW_SWAP");
  }

  async function payOut(d: Drop, to: Asset) {
    const recipient = address.trim();
    if (!ADDRESS[to].ok(recipient)) throw new Error("BAD_RECIPIENT");
    setDoing("unlocking");
    const now = await look(d);
    if (now.at !== "private") return setFound(now);
    let taken: Taken | undefined;
    // Kept before it is sent, so a lost answer or a closed tab can still be followed.
    await takeOut(d, now.held, to, recipient, (t) => saveTaken(vaultOf(d).address, (taken = t)));
    setFound({ at: "paid", taken: taken! });
  }

  async function runeOut(d: Drop, coinAddress: `0x${string}`) {
    taprootProgram(address); // before anything moves
    setDoing("unlocking");
    await checkDeployment(chain);
    const now = await look(d);
    if (now.at === "private") await unlock(d, now.held);
    else if (now.at !== "courier") return setFound(now);
    const result = await pickupAsRune({ client: chain, wallet: courierWallet(courierOf(d)), token: coinAddress, bitcoinAddress: address.trim(), onStep: setDoing });
    setFound({ at: "crossing", crossing: { token: coinAddress, amount: result.amount.toString(), state: "requested", bscTx: result.txs.bridge, btcTx: null } });
  }

  async function pickUp() {
    if (!drop || running.current) return;
    running.current = true;
    setError("");
    try {
      await (isReal(drop.token) ? payOut(drop, drop.token) : runeOut(drop, drop.token));
    } catch (e) {
      setError(explain(e));
      look(drop).then(setFound, () => {});
    } finally {
      setDoing(undefined);
      running.current = false;
    }
  }

  const cameBack = useCallback(() => {
    setError("The payout did not go through and the money is back in the drop. Try again.");
    if (drop) look(drop).then(setFound, () => {});
  }, [drop, look]);

  const real = token && isReal(token) ? token : undefined;
  const symbol = coin ? tag(coin) : "this coin";
  const name = coin?.symbol ?? "bench";
  const plain = (title: string, note: string) => (
    <Mirror small title={title} sides={["", "Under the bench"]} under={name}><p className="note">{note}</p></Mirror>
  );

  if (found.at === "looking") return plain("Looking under the bench", "Opening the private balance with your link…");
  if (found.at === "bad-link") return plain("This link is incomplete", "Part of it is missing or changed. Ask the sender to copy the whole link again.");
  if (found.at === "offline") return plain("We can't look right now", "A service we need is not answering. The drop is not affected. Reload the page in a minute.");
  if (found.at === "empty") return plain("Nothing here yet", "The payment may still be on its way: Bitcoin takes about 15 minutes. This page keeps looking. If the sender paid long ago, someone has already picked it up.");
  if (found.at === "paid") return <Paid taken={found.taken} onBack={cameBack} />;
  if (found.at === "crossing") return <Crossed crossing={found.crossing} coin={coin} />;

  const sum = found.at === "private" ? `${fromUnits(found.held.asset, found.held.amount)} ${found.held.asset}` : "";
  if (found.at === "private" && !open) return (
    <Mirror title="Someone left you something" sides={["", "Under the bench"]} under={sum} caption={<>{real ? "You pick it up as real" : "Left under"} {coin?.imageUri && <img src={coin.imageUri} alt="" width={24} height={24} />}<b>{symbol}</b></>}>
      <button type="button" className="btn btn--gold mirror__go" onClick={() => setOpen(true)}>Open it</button>
      <p className="note">To collect it you need {walletFor(token ?? "")}. You only paste its address. Nothing to connect, and nothing to pay.</p>
    </Mirror>
  );

  const order: Doing[] = ["unlocking", "buying", "approving", "bridging"];
  const state = (d: Doing): StepState => {
    const now = doing ? order.indexOf(doing) : -1;
    const me = order.indexOf(d);
    return me < now ? "done" : me === now ? "now" : "todo";
  };
  return (
    <Mirror
      small
      title={sum ? "Someone left you something" : "Carry on where it stopped"}
      sides={["They left", "You pick up about"]}
      top={sum ? <span className="rise"><Runes text={sum} /></span> : name}
      topLength={(sum || name).length}
      gets={`${about ? `${about} ` : ""}${name}`}
      under={`${about ? `${about} ` : ""}${name}`}
      caption={sum && <>{worth ? `Worth ${usd(worth)}. ` : ""}You get {real ? `real ${real}` : "a Rune on Bitcoin"}, after all fees.</>}
    >
      <div className="card">
        {!sum && <p>This pickup was started but not finished. Nothing is lost. {doing ? "" : "Enter your Bitcoin address to carry on."}</p>}
        {!doing && (
          <>
            <label className="field">
              <span>{real ? ADDRESS[real].hint : "Your Bitcoin Taproot address"}</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={real ? ADDRESS[real].starts : "bc1p…"} autoComplete="off" spellCheck={false} aria-invalid={!!addressError} />
              {addressError ? <small className="bad">{addressError}</small> : <small>{real ? `From ${ADDRESS[real].wallet}. Check it twice: a payout cannot be called back.` : "From a wallet that supports Runes, like Xverse or UniSat. Never an exchange address: the coins would be lost."}</small>}
            </label>
            <button type="button" className="btn btn--gold btn--wide" disabled={!address.trim() || !!addressError} onClick={() => void pickUp()}>Pick it up</button>
            <p className="hint">{real ? `It goes from the private balance straight to your wallet. Allow ${ADDRESS[real].wait}.` : `It becomes ${symbol} on BNB Chain first, then crosses to Bitcoin. Allow 30 minutes or more.`}</p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {error && drop && found.at === "courier" && <code className="secret">{courierOf(drop).address}</code>}
        {doing && (
          <>
            <Steps items={[
              { label: "Taking it out of the private balance", state: state("unlocking") },
              ...(real ? [{ label: `Paying ${real} to your wallet`, state: "todo" as const }] : [
                { label: `Buying ${symbol}`, state: state("buying") },
                { label: "Letting the bridge take the coins", state: state("approving") },
                { label: "Sending them to Bitcoin", state: state("bridging") },
              ]),
            ]} />
            <p className="hint">Keep this page open until the last step. If it closes, the same link carries on from here.</p>
          </>
        )}
      </div>
    </Mirror>
  );
}

function Paid({ taken, onBack }: { taken: Taken; onBack: () => void }) {
  const [status, setStatus] = useState<SwapStatus>("PROCESSING");
  useEffect(() => {
    if (status === "SUCCESS" || status === "FAILED") return;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      api.status({ depositAddress: taken.depositAddress }).then((s) => (s === "REFUNDED" ? onBack() : setStatus(s)), () => {});
    };
    ask();
    const id = setInterval(ask, 8_000);
    return () => clearInterval(id);
  }, [taken.depositAddress, status, onBack]);
  const done = status === "SUCCESS";
  const [amount, asset] = taken.out.split(" ") as [string, Asset];
  const big = `${three(amount)} ${asset}`;
  return (
    <Mirror small title={done ? "It's yours" : status === "FAILED" ? "The payout failed" : "On its way to you"} sides={["Private balance", "Your wallet"]} top={<Runes text={big} />} topLength={big.length} under={big} caption={<>About <b>{taken.out}</b></>}>
      <div className="card">
        <Steps items={[
          { label: "Taken out of the private balance", state: done || status === "PROCESSING" ? "done" : "now" },
          { label: `Paid to your wallet on ${ADDRESS[asset].chain}`, state: done ? "done" : status === "PROCESSING" ? "now" : "todo" },
        ]} />
        <div className="field"><span>Sent to</span><code className="secret">{taken.recipient}</code></div>
        {status === "FAILED" && <><p className="error" role="alert">NEAR Intents reported a failure. Keep the link, and give its support this number:</p><code className="secret">{taken.depositAddress}</code></>}
        <p className="hint">{done ? "Your wallet may take a few minutes to show it." : "You can close this page. Keep the link until it arrives: if the payout fails, the money comes back to it."}</p>
      </div>
    </Mirror>
  );
}

function Crossed({ crossing, coin }: { crossing: Crossing; coin?: Coin | undefined }) {
  const count = Number(BigInt(crossing.amount) / 10n ** 12n) / 1e6;
  const big = `${short(count)} ${coin?.symbol ?? "coins"}`;
  const arrived = crossing.state === "arrived";
  const sent = arrived || crossing.state === "sent" || !!crossing.btcTx;
  return (
    <Mirror
      small
      title={arrived ? "It's yours" : "On its way to Bitcoin"}
      sides={["BNB Chain", "Bitcoin"]}
      top={<Runes text={big} />}
      topLength={big.length}
      under={big}
      caption={<><b>{compact(count)} {coin ? `$${coin.symbol}` : "coins"}</b>{coin?.runeName && <small className="mirror__rune">Rune {coin.runeName}</small>}</>}
    >
      <div className="card">
        <Steps items={[
          { label: "Left BNB Chain", state: "done", detail: crossing.bscTx && <a href={`https://bscscan.com/tx/${crossing.bscTx}`} target="_blank" rel="noreferrer">BNB Chain transaction</a> },
          { label: "Sent on Bitcoin", state: sent ? "done" : "now", detail: crossing.btcTx ? <a href={`https://mempool.space/tx/${crossing.btcTx}`} target="_blank" rel="noreferrer">Bitcoin transaction</a> : "BNBench waits 10 minutes before it pays out." },
          { label: "Arrived in your wallet", state: arrived ? "done" : sent ? "now" : "todo" },
        ]} />
        {!arrived && <p className="hint">You can close this page. Keep the link until the Rune arrives: if the crossing is ever sent back, the link is how you get the coins.</p>}
        {coin && <a className="btn btn--wide" href={`https://bnbench.fun/coin/${coin.token}`}>See ${coin.symbol} on BNBench</a>}
      </div>
    </Mirror>
  );
}
