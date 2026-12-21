import type { CSSProperties, ReactNode } from "react";
import { toRunes } from "./bits";
import { Lines } from "./Lines";

/** "678,978 BNBENCH": the figure in the plain face, because the display face draws an 8 like an hourglass. */
function Figure({ text }: { text: string }) {
  const at = text.lastIndexOf(" ");
  return at < 0 ? text : <><span className="mirror__figure">{text.slice(0, at)}</span> {text.slice(at + 1)}</>;
}

/**
 * Every screen of Benchdrop: what is above the line in letters, what is under the bench in runes, upside down.
 * A sealed drop is only under the line. `children` is the thing to do next.
 * All of it sits in one card, so it stands apart from the explanations further down the page. The line between
 * the two halves is BNBench's crossing: gold into the bench, blue out of it.
 */
export function Mirror({ title, text, lead, top, topLength, gets, under, sides, caption, small = false, children }: {
  title: string;
  text?: string | undefined;
  /** A choice that changes the whole card, shown between the words and the card. */
  lead?: ReactNode;
  /** Nothing here means the drop is still under the bench. */
  top?: ReactNode;
  topLength?: number;
  /** What the other side receives, in letters anyone can read. The runes are then only its echo. */
  gets?: string | undefined;
  under: string;
  sides: [above: string, under: string];
  caption?: ReactNode;
  small?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`mirror${small ? " mirror--small" : ""}${top ? "" : " mirror--sealed"}${gets ? " mirror--told" : ""}`}>
      <header className="phead">
        <h1>{title}</h1>
        {text && <p className="mirror__text">{text}</p>}
      </header>
      {lead}
      <div className="mirror__card">
        {top && <div className="mirror__top" style={{ "--len": Math.max(topLength ?? 8, 6) } as CSSProperties}>{top}</div>}
        <div className="mirror__line" aria-hidden="true">
          <div className="mirror__art">
            <Lines moving />
            <span className="mirror__knot"><img src="/mark.svg" width={26} height={26} alt="" /></span>
          </div>
          <div className="mirror__sides">{top ? <span>{sides[0]}</span> : <span />}<span>{sides[1]}</span></div>
        </div>
        {gets && <p className="mirror__gets" style={{ "--len": Math.max(gets.length, 6) } as CSSProperties}><Figure text={gets} /></p>}
        <div className="mirror__under" style={{ "--len": Math.max(under.length, 6) } as CSSProperties} aria-hidden="true">{toRunes(under)}</div>
        {caption && <div className="mirror__caption">{caption}</div>}
        {children}
      </div>
    </div>
  );
}
