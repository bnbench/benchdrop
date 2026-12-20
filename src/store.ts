import type { Asset, SwapStatus } from "./core";

/** Drops left from this browser, so a closed tab never loses a link. They stay on this device. */
export interface Left {
  link: string;
  /** The bench as shown: $OPCAT, or BTC for the real coin. */
  under: string;
  /** About what the receiver gets, as priced when the link was made. */
  gets?: string;
  asset: Asset;
  amount: string;
  depositAddress: string;
  depositMemo?: string;
  status: SwapStatus;
  at: number;
  /** The Benchdrop address it is sealed for. The link is then only the sender's way to take it back. */
  to?: string;
}
const KEY = "benchdrop:left";

export function leftDrops(): Left[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Left[];
  } catch {
    return [];
  }
}
export function saveLeft(drop: Left): void {
  localStorage.setItem(KEY, JSON.stringify([drop, ...leftDrops().filter((d) => d.link !== drop.link)].slice(0, 50)));
}
export function forgetLeft(link: string): void {
  localStorage.setItem(KEY, JSON.stringify(leftDrops().filter((d) => d.link !== link)));
}

/** A pickup of a real coin on its way to a wallet, so a reload can still follow it. Stays on this device too. */
export interface Taken {
  depositAddress: string;
  /** What arrives, such as "0.103850 BNB". */
  out: string;
  recipient: string;
}
const taken = (vault: string) => `benchdrop:taken:${vault.toLowerCase()}`;
export function saveTaken(vault: string, t: Taken): void {
  localStorage.setItem(taken(vault), JSON.stringify(t));
}
export function findTaken(vault: string): Taken | undefined {
  try {
    return (JSON.parse(localStorage.getItem(taken(vault)) ?? "null") as Taken | null) ?? undefined;
  } catch {
    return undefined;
  }
}

/** The Benchdrop address last opened here. It is public: the passkey, not this, is what opens its drops. */
const MINE = "benchdrop:address";
export const ADDRESS_MADE = "benchdrop:address";
export function myAddress(): string | undefined {
  try {
    return localStorage.getItem(MINE) ?? undefined;
  } catch {
    return undefined;
  }
}
export function saveMyAddress(id: string): void {
  try {
    localStorage.setItem(MINE, id);
    // The header and the invitations change their words the moment there is an address.
    dispatchEvent(new Event(ADDRESS_MADE));
  } catch {
    // Private windows may refuse: the address still works, it is just not remembered.
  }
}
