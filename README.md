# Benchdrop

Leave BTC, ZEC or BNB under a coin's bench on BNBench. Whoever has the link picks up that coin's Rune on Bitcoin.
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

## Status (2026-12-15)

- Leave and Pick up pages work in a browser. Leaving gets real deposit addresses from NEAR Intents.
- A drop can be picked up as a BNBench coin (its Rune, over the bridge) or as real BTC, ZEC or BNB, paid by NEAR Intents
  straight to the receiver. Both are tested in a browser with NEAR's payout imitated.
- Picking up a Rune is tested from the private balance's signature to the Rune withdrawal request, on a local fork of BNB Chain
  mainnet with the NEAR payout imitated.
- **Not yet tried with real money**: a paid deposit, a submitted private transfer, and a Rune arriving on Bitcoin.

## Commands

    npm install
    npm run dev           # http://localhost:3070, needs NEAR_PARTNER_KEY in .env
    npm run build && npm start
    npm test              # unit tests
    npm run test:fork     # pickup on a local fork of BNB Chain mainnet (needs Foundry's anvil)
    npm run check:near    # dry-run prices from NEAR Intents; moves no money

## Where things are

- `src/link.ts` the link and its two keys. `src/near.ts` NEAR Intents, and the check on what the drop's key will sign.
- `src/pickup.ts` buy and bridge. `src/server.ts` the only code that holds the partner key.
- `components/Leave.tsx`, `components/Pickup.tsx` the two flows.

Behind nginx, set `X-Real-IP` (the rate limit uses it) and turn the access log off for this host.
