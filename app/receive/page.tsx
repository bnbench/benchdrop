import type { Metadata } from "next";
import { How } from "@/components/How";
import { Receive } from "@/components/Receive";
import { Seen } from "@/components/Seen";

export const metadata: Metadata = { title: "Your Benchdrop address" };

export default function Page() {
  return (
    <>
      <div className="duo">
        <Receive />
        <aside className="duo__side">
          <How sealed />
        </aside>
      </div>
      <Seen />
    </>
  );
}
