import type { Metadata } from "next";
import { Invite } from "@/components/Invite";
import { Pickup } from "@/components/Pickup";
import { Seen } from "@/components/Seen";

export const metadata: Metadata = { title: "Pick up a drop", robots: { index: false } };

export default function Page() {
  return (
    <>
      <Pickup />
      <Invite />
      <Seen />
    </>
  );
}
