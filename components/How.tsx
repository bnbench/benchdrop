import { ADDRESS, walletFor } from "@/src/address";

const capital = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}.`;

/** The whole idea for someone who has never used it. */
export function How() {
  return (
    <section className="how" aria-labelledby="how">
      <h2 id="how">How it works</h2>
      <ol>
        <li><b>Put money in</b><p>Pick an amount and pay from any wallet or exchange. You get a secret link.</p></li>
        <li><b>Send the link</b><p>Treat it like cash. Whoever opens it first can take the money.</p></li>
        <li><b>They collect it</b><p>They open the link and paste their wallet address. No sign-up, and nothing to pay.</p></li>
      </ol>
      <h2>Does the other person need a wallet?</h2>
      <p>Yes, their own one, to receive the money. They only paste its address. Which wallet depends on the coin you choose:</p>
      <dl className="facts">
        <div><dt>$BNBENCH or another BNBench coin</dt><dd>{capital(walletFor(""))} The coin arrives on Bitcoin, where it is called a Rune.</dd></div>
        {(["BNB", "BTC", "ZEC", "SOL"] as const).map((a) => <div key={a}><dt>{a}</dt><dd>{capital(ADDRESS[a].wallet)}</dd></div>)}
      </dl>
    </section>
  );
}
