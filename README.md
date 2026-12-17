# Benchdrop

Leave BNB, BTC, ZEC or SOL under a coin's bench on BNBench. Whoever has the link picks up that coin's Rune on Bitcoin.
Entry for the BNB Privacy Hackathon (NEAR Intents, Confidential Intents track).

## How a drop moves

1. The link holds one random secret, after the `#`, so browsers never send it to a server. Two unrelated keys come from it:
   the **vault** (owns the private NEAR Intents balance) and the **courier** (a one-time BNB Chain wallet).
2. Leaving a drop sends coins into the vault's private balance.
3. Picking up turns that balance into BNB at the courier, which buys the coin on BNBench and calls
   `RuneBridge.bridgeToRune`. BNBench then sends the Rune to the Taproot address the receiver typed.

## What it hides, and what it does not

- Hidden from the public: which deposit paid for which pickup.
- Public: the deposit, the BNB payout, the courier's purchase, and the Bitcoin address it bridges to.
  Equal amounts or close timing can still link two sides.
- NEAR Intents' operators can see private balances. Anyone with the link, the sender included, can take the drop.
- If BNBench refunds a crossing, the coins return to the courier, so the link must be kept until the Rune arrives.

## Getting back to BNB

The Rune is not stuck on Bitcoin. The receiver can bridge it back on BNBench (Bridge page, "To BNB Chain"): BNBench
builds a Bitcoin transaction that sends the Rune to its custody address with a note naming their BNB Chain address,
and after six confirmations the bridge releases the same number of tokens there. No BNBench fee, only the Bitcoin
network fee. They then sell the tokens for BNB on the coin's page. Steps: https://bnbench.fun/docs/guides/bridge

## Status (2026-12-15)

- The core and the server are Rust. The page is React (Next.js, exported as static files) and runs the Rust core as
  WebAssembly: the drop's keys are made, used and kept only inside it.
- Leave and Pick up pages work in a browser. Leaving gets real deposit addresses from NEAR Intents.
- A drop can be picked up as a BNBench coin (its Rune, over the bridge) or as real BNB, BTC, ZEC or SOL, paid by NEAR Intents
  straight to the receiver. Both are tested in a browser with NEAR's payout imitated.
- Picking up a Rune is tested from the private balance's signature to the Rune withdrawal request, on a local fork of BNB Chain
  mainnet with the NEAR payout imitated.
- The Rust core gives exactly the TypeScript version's answers (commit 3ee9746) on 300 keys, 1,326 links, 120 signatures,
  5,048 addresses and 33 transfers: `crates/core/tests/vectors.json`.
- **Not yet tried with real money**: a paid deposit, a submitted private transfer, and a Rune arriving on Bitcoin.

No new contracts: Benchdrop uses BNBench's live mainnet launchpads and Rune bridge, and checks their addresses on chain
before each pickup.

## Commands

Needs Rust (with the `wasm32-unknown-unknown` target), `wasm-bindgen-cli` 0.2.130, and Node.

    npm install
    npm run build && npm start   # http://127.0.0.1:3070, needs NEAR_PARTNER_KEY in .env
    npm run dev:server           # in one terminal: the API on 3071
    npm run dev                  # in another: the page on 3070, with /api passed to 3071
    npm test                     # Rust tests, then the page's
    npm run test:fork            # pickup on a local fork of BNB Chain mainnet (needs Foundry's anvil)
    npm run check:near           # dry-run prices from NEAR Intents; moves no money

## Where things are

- `crates/core` the link and its two keys (`link.rs`), address checks (`address.rs`), NEAR Intents and the check on what
  the drop's key will sign (`near.rs`), buy and bridge (`pickup.rs`, `chain.rs`).
- `crates/wasm` what the page may ask of the core. `src/core.ts` loads it.
- `crates/server` the page's files and the API: the only code that holds the partner key, and it logs no requests.
- `components/Leave.tsx`, `components/Pickup.tsx` the two flows.

Settings, in `.env`: `NEAR_PARTNER_KEY`, and optionally `HOST`, `PORT`, `SITE_DIR` (default `out`), `BNBENCH_API`.
Behind nginx, set `X-Real-IP` (the rate limit uses it) and turn the access log off for this host.
