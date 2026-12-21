import type { Metadata } from "next";
import { How, HowMore } from "@/components/How";
import { Leave } from "@/components/Leave";
import { Seen } from "@/components/Seen";

export const metadata: Metadata = { title: "Leave a sealed drop", robots: { index: false } };

/** The page behind a Benchdrop address: the address is after the #, and the drop left here is sealed for it. */
export default function Page() {
  return (
    <>
      <div className="duo">
        <Leave sealed />
        <aside className="duo__side">
          <How sealed />
        </aside>
      </div>
      <HowMore sealed />
      <Seen />
    </>
  );
}
