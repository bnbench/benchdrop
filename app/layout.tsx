import type { Metadata, Viewport } from "next";
import { Caesar_Dressing, JetBrains_Mono, Noto_Sans_Runic, Space_Grotesk } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";
import { AddressLink } from "@/components/Invite";
import { Nav } from "@/components/Nav";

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
        <header className="top">
          <div className="top__inner">
            <Link href="/" className="brand" aria-label="Benchdrop home">
              <img src="/mark.svg" width={28} height={28} alt="" />
              <span className="brand__word">Benchdrop</span>
              <span className="brand__beta">Beta</span>
            </Link>
            <Nav />
            <div className="top__end">
              <AddressLink />
            </div>
          </div>
        </header>
        <main>{children}</main>
        <footer className="foot">
          <div className="foot__inner">
            <Link href="/" className="brand" aria-label="Benchdrop home">
              <img src="/mark.svg" width={24} height={24} alt="" />
              <span className="brand__word">Benchdrop</span>
            </Link>
            <div className="foot__text">
              <p>Benchdrop is new and still being tested: start with small amounts.</p>
              <p>Made by BNBench. Private balances are held on NEAR Intents.</p>
            </div>
            <nav className="foot__links" aria-label="More">
              <a href="https://bnbench.fun">BNBench</a>
              <a href="https://bnbench.fun/coins">Coins</a>
              <a href="https://bnbench.fun/bridge">Bridge</a>
              <a href="https://github.com/bnbench/benchdrop">Source code</a>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
