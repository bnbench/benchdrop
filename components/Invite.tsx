"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ADDRESS_MADE, myAddress } from "@/src/store";

function useMine(): boolean {
  const [mine, setMine] = useState(false);
  useEffect(() => {
    const look = () => setMine(!!myAddress());
    look();
    addEventListener(ADDRESS_MADE, look);
    return () => removeEventListener(ADDRESS_MADE, look);
  }, []);
  return mine;
}

/** The way to a Benchdrop address, in the header: a button, because it is the safer way to be paid. */
export function AddressLink() {
  return <Link href="/receive" className="btn btn--gold btn--sm">{useMine() ? "Your address" : "Get your address"}</Link>;
}

/** The same invitation, with its reason, for the body of a page. */
export function Invite() {
  const mine = useMine();
  return (
    <section className="invite" aria-labelledby="invite">
      <div>
        <h2 id="invite">{mine ? "Your Benchdrop address" : "Getting paid? Get a Benchdrop address"}</h2>
        <p>{mine
          ? "Open it to see the sealed drops waiting for you, or to copy your address and share it."
          : "Make it once with Face ID or a fingerprint and share it anywhere. Drops left for it are sealed: only you can open them, and there is no link that can leak."}</p>
      </div>
      <Link href="/receive" className="btn btn--gold btn--wide">{mine ? "Open my address" : "Get my address"}</Link>
    </section>
  );
}
