"use client";
import { useEffect, useState, type ReactNode } from "react";

const FUTHARK: Record<string, string> = {
  A: "ᚨ", B: "ᛒ", C: "ᚲ", D: "ᛞ", E: "ᛖ", F: "ᚠ", G: "ᚷ", H: "ᚺ", I: "ᛁ", J: "ᛃ", K: "ᚲ", L: "ᛚ", M: "ᛗ", N: "ᚾ", O: "ᛟ", P: "ᛈ",
  Q: "ᚲ", R: "ᚱ", S: "ᛊ", T: "ᛏ", U: "ᚢ", V: "ᚹ", W: "ᚹ", X: "ᛉ", Y: "ᛃ", Z: "ᛉ",
  "0": "ᛜ", "1": "ᛁ", "2": "ᛇ", "3": "ᚦ", "4": "ᚴ", "5": "ᚣ", "6": "ᛢ", "7": "ᛚ", "8": "ᛝ", "9": "ᛩ",
};

export const toRunes = (text: string) => [...text].map((c) => FUTHARK[c.toUpperCase()] ?? c).join("");

/** Text that is carved in runes while `sealed`, and turns into letters when it is not. */
export function Runes({ text, sealed = false }: { text: string; sealed?: boolean }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (sealed) return setShown(0);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setShown(text.length);
    let n = 0;
    const id = setInterval(() => {
      setShown(++n);
      if (n >= text.length) clearInterval(id);
    }, 70);
    return () => clearInterval(id);
  }, [text, sealed]);
  return (
    <span className="runes">
      <span className="sr-only">{sealed ? "Hidden" : text}</span>
      <span aria-hidden="true">
        {[...text].map((c, i) => {
          const rune = FUTHARK[c.toUpperCase()];
          return i < shown || !rune ? <span key={i}>{c}</span> : <span key={i} className="runes__rune">{rune}</span>;
        })}
      </span>
    </span>
  );
}

export function Copy({ text, label, done = "Copied", className = "btn", onCopied }: {
  text: string; label: string; done?: string; className?: string; onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <button type="button" className={className} onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        onCopied?.();
      } catch {
        // The text beside the button can still be selected by hand.
      }
    }}>
      <span aria-live="polite">{copied ? done : label}</span>
    </button>
  );
}

export type StepState = "todo" | "now" | "done";
export function Steps({ items }: { items: { label: string; state: StepState; detail?: ReactNode }[] }) {
  return (
    <ol className="steps">
      {items.map((s) => (
        <li key={s.label} className={`steps__item steps__item--${s.state}`} aria-current={s.state === "now" ? "step" : undefined}>
          <span>{s.label}</span>
          {s.detail && <small>{s.detail}</small>}
        </li>
      ))}
    </ol>
  );
}
