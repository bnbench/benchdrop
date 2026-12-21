import Link from "next/link";
import { ADDRESS, walletFor } from "@/src/address";

const capital = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}.`;

/** The whole idea for someone who has never used it, in three steps: the side column of a page. */
export function How({ sealed = false }: { sealed?: boolean }) {
  return (
    <section className="how" aria-labelledby="how">
      <h2 id="how">How it works</h2>
      {sealed ? (
        <ol>
          <li><b>Put money in</b><p>Pick an amount and pay from any wallet or exchange.</p></li>
          <li><b>It is sealed for them</b><p>Only their passkey opens it. You get a link too, but it is yours alone: it takes the drop back.</p></li>
          <li><b>They collect it</b><p>They open their Benchdrop address, pick the drop and paste their wallet address. Nothing to pay.</p></li>
        </ol>
      ) : (
        <ol>
          <li><b>Put money in</b><p>Pick an amount and pay from any wallet or exchange.</p></li>
          <li><b>Seal it, or send a link</b><p>Sealed goes to their Benchdrop address, and only they can open it. A link works like cash: whoever opens it first can take the money.</p></li>
          <li><b>They collect it</b><p>They open their address, or the link, and paste their wallet address. No sign-up, and nothing to pay.</p></li>
        </ol>
      )}
    </section>
  );
}

/** The questions after the three steps: the seal, and the wallet the other person needs. */
export function HowMore({ sealed = false }: { sealed?: boolean }) {
  return (
    <section className="more" aria-labelledby="seal">
      <div>
      <h2 id="seal">{sealed ? "What is a sealed drop?" : "How does sealing work?"}</h2>
      {sealed
        ? <p>A drop that one <Link href="/receive">Benchdrop address</Link> can open and nobody else. The page you are on belongs to such an address. The lock is post-quantum encryption: ML-KEM-768, used together with X25519.</p>
        : <p>They make a <Link href="/receive">Benchdrop address</Link> once, with Face ID, a fingerprint or their screen lock, and share it anywhere. You paste it above, or open it, and leave the drop there. Nobody else can open it and there is no link to send. The lock is post-quantum encryption: ML-KEM-768, used together with X25519.</p>}
      </div>
      <div>
      <h2 id="wallet">Does the other person need a wallet?</h2>
      <p>Yes, their own one, to receive the money. They only paste its address. Which wallet depends on the coin you choose:</p>
      <dl className="facts">
        <div><dt>$BNBENCH or another BNBench coin</dt><dd>{capital(walletFor(""))} The coin arrives on Bitcoin, where it is called a Rune.</dd></div>
        {(["BNB", "BTC", "ZEC", "SOL"] as const).map((a) => <div key={a}><dt>{a}</dt><dd>{capital(ADDRESS[a].wallet)}</dd></div>)}
      </dl>
      </div>
    </section>
  );
}
