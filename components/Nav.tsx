"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Leave a drop" },
  { href: "/#how", label: "How it works" },
  { href: "/#seen", label: "Who sees what" },
];

/** The sections, after a hairline, as in BNBench's own bar; the open page in gold. */
export function Nav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className="nav__link" aria-current={l.href === "/" && (path === "/" || path === "/to") ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
      <a className="nav__link" href="https://bnbench.fun/coins">BNBench<span className="nav__out" aria-hidden="true">↗</span></a>
    </nav>
  );
}
