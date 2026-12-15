"use client";
import { useMemo, useState } from "react";
import { tag, type Coin } from "@/src/client";

export function CoinPicker({ coins, value, onPick }: { coins: Coin[]; value: Coin; onPick: (c: Coin) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\$/, "");
    return coins.filter((c) => !s || c.symbol.toLowerCase().includes(s) || c.name.toLowerCase().includes(s) || c.token.toLowerCase() === s);
  }, [coins, q]);
  return (
    <div className="picker">
      <button type="button" className="picker__now" aria-label={`Under ${tag(value)}. Change coin`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {value.imageUri && <img src={value.imageUri} alt="" width={26} height={26} />}
        <b>{tag(value)}</b>
        <span className="picker__change">{open ? "Close" : "Change"}</span>
      </button>
      {open && (
        <div className="picker__list">
          <input aria-label="Find a coin" placeholder="Find a coin" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <ul>
            {found.map((c) => (
              <li key={c.token}>
                <button type="button" aria-pressed={c.token === value.token} onClick={() => { onPick(c); setOpen(false); setQ(""); }}>
                  {c.imageUri && <img src={c.imageUri} alt="" width={28} height={28} loading="lazy" />}
                  <span><b>{tag(c)}</b><small>{c.name}</small></span>
                </button>
              </li>
            ))}
            {!found.length && <li className="picker__none">No coin matches that.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
