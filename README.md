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

## Sealed drops and Benchdrop addresses (optional)

An ordinary drop is a link, and whoever holds the link can take the money. A sealed drop has no link to pass on: it
is encrypted for one receiver's Benchdrop address.

1. The receiver makes an address once at `/receive`, with a passkey (Face ID, a fingerprint or the screen lock). The
   passkey gives the page the same 32 bytes every time (WebAuthn's `prf` extension), on every device it is synced to,
   and all of the address's keys are made from those bytes inside the Rust core. No server takes part: the passkey is
   not a sign-in.
2. The public half is the address's **lock**: an ML-KEM-768 key (FIPS 203, post-quantum) followed by an X25519 key.
   The address is 24 bytes of a hash of the lock, in Base58: `/to#<address>`. It is not secret and can be posted
   anywhere.
3. A sender opens that page. Their browser fetches the lock, checks that it hashes to the address (so the server
   cannot hand out a lock of its own), makes an ordinary drop, and seals its link under both keys at once
   (ML-KEM-768 and X25519 shared secrets through HKDF-SHA256, then ChaCha20-Poly1305). The sealed drop is left in
   the address's inbox on the server before anything is paid.
4. The receiver opens `/receive` on any of their devices, and the page opens whatever in the inbox was sealed for
   them. From there it is the ordinary pickup. Anything that does not open is junk and is cleared.

What this does and does not give:

- A leaked message, chat or screenshot opens nothing, because nothing secret was sent. Only the receiver's passkey and
  the sender (who made the drop, and keeps its link to take it back) can open a sealed drop.
- The seal stays shut unless ML-KEM-768 and X25519 are both broken. It protects who can open a drop. The payout
  still moves on BNB Chain, NEAR and Bitcoin signatures, which are not post-quantum.
- The server keeps each address's lock and the sealed drops waiting for it (`DATA_DIR`, plain files), and can count
  them. It cannot open them, and writes no sender and no IP address. It sits between both sides, so a server that
  chose to watch could tell which payment was sealed for which address.
- A lost passkey cannot be replaced: the sender's own link is then the only way to get that drop back.
- An inbox holds 200 sealed drops and refuses more, so junk cannot push a real one out.
- The ML-KEM library (RustCrypto `ml-kem`) has not had an outside audit. `crates/core/tests/sealed.rs` checks the
  whole scheme byte for byte against a second implementation (`sealed-vectors.mjs`, the noble libraries).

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
- `components/Leave.tsx`, `components/Pickup.tsx` the two flows. `components/Receive.tsx` a Benchdrop address.
- `crates/core/src/sealed.rs` addresses and sealing. `src/passkey.ts` the passkey. `crates/server/src/store.rs` what
  the server keeps for them.

Settings, in `.env`: `NEAR_PARTNER_KEY`, and optionally `HOST`, `PORT`, `SITE_DIR` (default `out`), `BNBENCH_API`,
`DATA_DIR` (default `data`: address locks and sealed drops; keep it across deploys and back it up).
Behind nginx, set `X-Real-IP` (the rate limit uses it) and turn the access log off for this host.
