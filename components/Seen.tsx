/** What a drop hides, and what it does not. Kept plain: people decide how careful to be from this. */
export function Seen() {
  return (
    <section className="seen" aria-labelledby="seen">
      <h2 id="seen">Who can see what</h2>
      <dl className="facts">
        <div>
          <dt>Nobody in public</dt>
          <dd>Which payment paid for which pickup.</dd>
        </div>
        <div>
          <dt>Anyone looking</dt>
          <dd>The payment in, and the payout: the coin and the wallet it goes to. Odd amounts, quick pickups and the same coin in and out are easier to match, so use a round amount, change the coin and wait a while. Benchdrop is new: while few people use it, there are few other drops to blend in with.</dd>
        </div>
        <div>
          <dt>NEAR Intents and this site&apos;s server</dt>
          <dd>Both sides. NEAR Intents runs the private balance, and this server passes requests to it. It does not save them, and it never receives the secret part of the link.</dd>
        </div>
        <div>
          <dt>This site&apos;s server, for sealed drops</dt>
          <dd>It keeps each Benchdrop address&apos;s public lock and the sealed drops waiting for it, and can count them. It cannot open them, and it writes no sender and no IP address with them. Because it sits between both sides, it could tell which payment was sealed for which address. The seal is ML-KEM-768 with X25519: it protects who can open a drop. The payout itself still moves on ordinary chain signatures.</dd>
        </div>
        <div>
          <dt>Whoever has the link</dt>
          <dd>Everything in the drop, and they can take it. That includes the sender, until it is picked up. A sealed drop has no link to pass on: only its address&apos;s owner and the sender can open it.</dd>
        </div>
      </dl>
    </section>
  );
}
