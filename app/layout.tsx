import type { Metadata, Viewport } from "next";
import { Caesar_Dressing, JetBrains_Mono, Noto_Sans_Runic, Space_Grotesk } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";
import { AddressLink } from "@/components/Invite";
import { Water } from "@/components/Water";

const sans = Space_Grotesk({ subsets: ["latin"], variable: "--nf-sans", display: "swap" });
const display = Caesar_Dressing({ subsets: ["latin"], weight: "400", variable: "--nf-display", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--nf-mono", display: "swap" });
const runic = Noto_Sans_Runic({ subsets: ["runic"], weight: "400", variable: "--nf-runic", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Benchdrop by BNBench", template: "%s | Benchdrop" },
  description: "Leave BNB, BTC, ZEC or SOL under a coin's bench. Whoever has the link picks up the coin, or BNB, BTC, ZEC or SOL.",
  icons: { icon: "/mark.svg" },
  referrer: "no-referrer",
  // Kept out of search results while it is being tested with real money.
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#131516" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable} ${mono.variable} ${runic.variable}`}>
      <body>
        <Water />
        <header className="top">
          <Link href="/" className="brand" aria-label="Benchdrop home">
            <img src="/mark.svg" width={28} height={28} alt="" />
            <span className="brand__word">Benchdrop</span>
            <span className="brand__beta">Beta</span>
          </Link>
          <nav>
            <AddressLink />
            <a href="https://bnbench.fun/coins">Coins on BNBench</a>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          <p>Benchdrop is new and still being tested: start with small amounts.</p>
          <p>Made by <a href="https://bnbench.fun">BNBench</a>. Private balances are held on NEAR Intents.</p>
        </footer>
      </body>
    </html>
  );
}
