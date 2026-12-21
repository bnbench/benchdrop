import { How, HowMore } from "@/components/How";
import { Invite } from "@/components/Invite";
import { Leave } from "@/components/Leave";
import { Seen } from "@/components/Seen";

export default function Page() {
  return (
    <>
      <div className="duo">
        <Leave />
        <aside className="duo__side">
          <How />
          <Invite />
        </aside>
      </div>
      <HowMore />
      <Seen />
    </>
  );
}
