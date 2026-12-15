import type { Metadata } from "next";
import { Pickup } from "@/components/Pickup";
import { Seen } from "@/components/Seen";

export const metadata: Metadata = { title: "Pick up a drop", robots: { index: false } };

export default function Page() {
  return (
    <>
      <Pickup />
      <Seen />
    </>
  );
}
