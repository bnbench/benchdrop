import type { Metadata } from "next";
import { Receive } from "@/components/Receive";
import { Seen } from "@/components/Seen";

export const metadata: Metadata = { title: "Your Benchdrop address" };

export default function Page() {
  return (
    <>
      <Receive />
      <Seen />
    </>
  );
}
