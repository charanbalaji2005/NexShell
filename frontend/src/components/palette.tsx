import { Command } from "cmdk";
import { Contrast, LogOut, Moon, Play, Plug, RotateCw, Search, Square, SquareTerminal, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { useInstances, type Me } from "../lib/api";
import { connectTo, restartInstance, startInstance, stopInstance } from "../lib/actions";
import { setPrefs } from "../lib/prefs";
import { go } from "../lib/route";
import { openTerminal } from "../lib/terminals";
import { ADMIN, NAV } from "./nav";
import { signOut } from "./shell";
import { familyOf, OsIcon } from "./ui";

export default function Palette({ me, close }: { me: Me; close: () => void }) {
  const { data = [] } = useInstances();
  const Item = ({ id, icon, children, run }: { id: string; icon: ReactNode; children: ReactNode; run: () => void }) =>
    <Command.Item value={id} className="menu-item" onSelect={() => { close(); run(); }}>{icon}<span className="truncate">{children}</span></Command.Item>;
  const group = "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[0.82rem] [&_[cmdk-group-heading]]:text-dim";
  return (
    <Command.Dialog open onOpenChange={(o) => !o && close()} label="Command palette" overlayClassName="anim-fade fixed inset-0 z-[60] bg-black/50"
      contentClassName="glass-float anim-pop !fixed inset-x-3 top-[12dvh] z-[61] mx-auto max-w-[580px] overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-4"><Search size={16} className="text-dim" /><Command.Input autoFocus placeholder="Search instances, pages and actions" className="h-12 flex-1 bg-transparent outline-none placeholder:text-dim" /></div>
      <Command.List className="max-h-[56dvh] overflow-y-auto p-1.5">
        <Command.Empty className="py-8 text-center text-muted">No matches.</Command.Empty>
        {data.length > 0 && <Command.Group heading="Instances" className={group}>
          {data.flatMap((i) => {
            const os = <OsIcon family={familyOf(i.image_key)} size={15} />, k = `${i.name} ${i.id}`;
            return [
              i.status === "running" && <Item key={k + "t"} id={`${k} open terminal`} icon={<SquareTerminal size={15} />} run={() => openTerminal(i)}>Open terminal on {i.name}</Item>,
              i.status !== "provisioning" && i.status !== "error" && <Item key={k + "c"} id={`${k} connect ssh`} icon={<Plug size={15} />} run={() => connectTo.set({ id: i.id })}>Connect to {i.name}</Item>,
              i.status === "running" && <Item key={k + "s"} id={`${k} stop`} icon={<Square size={15} />} run={() => stopInstance(i)}>Stop {i.name}</Item>,
              i.status === "running" && <Item key={k + "r"} id={`${k} restart`} icon={<RotateCw size={15} />} run={() => restartInstance(i)}>Restart {i.name}</Item>,
              i.status === "stopped" && <Item key={k + "b"} id={`${k} start`} icon={<Play size={15} />} run={() => startInstance(i, true)}>Start {i.name}</Item>,
              <Item key={k + "v"} id={`${k} view details`} icon={os} run={() => go(`instances?id=${i.id}`)}>View {i.name}</Item>,
            ];
          })}
        </Command.Group>}
        <Command.Group heading="Go to" className={group}>
          {[...NAV.flatMap((g) => g[1]), ...(me.is_admin ? [ADMIN] : [])].map(([r, l, Icon]) => <Item key={r} id={`go ${l}`} icon={<Icon size={15} />} run={() => go(r)}>{l}</Item>)}
        </Command.Group>
        <Command.Group heading="Preferences" className={group}>
          <Item id="theme dark" icon={<Moon size={15} />} run={() => setPrefs({ theme: "dark" })}>Dark theme</Item>
          <Item id="theme light" icon={<Sun size={15} />} run={() => setPrefs({ theme: "light" })}>Light theme</Item>
          <Item id="theme high contrast" icon={<Contrast size={15} />} run={() => setPrefs({ theme: "contrast" })}>High contrast theme</Item>
          <Item id="sign out" icon={<LogOut size={15} />} run={signOut}>Sign out</Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}
