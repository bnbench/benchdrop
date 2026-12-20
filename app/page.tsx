import { How } from "@/components/How";
import { Invite } from "@/components/Invite";
import { Leave } from "@/components/Leave";
import { Seen } from "@/components/Seen";

export default function Page() {
  return (
    <>
      <Leave />
      <Invite />
      <How />
      <Seen />
    </>
  );
}
