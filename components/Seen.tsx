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
          <dt>Whoever has the link</dt>
          <dd>Everything in the drop, and they can take it. That includes the sender, until it is picked up.</dd>
        </div>
      </dl>
    </section>
  );
}
