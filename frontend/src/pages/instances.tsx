import { Boxes, ChevronRight, LayoutGrid, MoreHorizontal, Play, Plug, Plus, Rows3, SquareTerminal } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { Fragment, useEffect, useState } from "react";
import { sftpCommand } from "../components/connect";
import { useFree } from "../components/shell";
import { CopyRow, cx, Empty, familyOf, GlassButton, GlassCard, GlassContextMenu, GlassDropdown, GlassSelect, KV, LinkButton, LoadError, Loading, Notice, OsIcon, PageHead, SearchBox, Stat, StatStrip, Status } from "../components/ui";
import { busy, connectTo, instanceActions, liveRate, startInstance } from "../lib/actions";
import { currentRate, LEDGER_LIMIT, useInstances, useLedger, type Instance } from "../lib/api";
import { ago, cpu, inr, mem, plural, when } from "../lib/format";
import { setPrefs, usePrefs } from "../lib/prefs";
import { useRoute } from "../lib/route";
import { useStore } from "../lib/store";
import { openTerminal } from "../lib/terminals";

function Actions({ i }: { i: Instance }) {
  const working = useStore(busy).has(i.id);
  return (
    <div className="flex items-center justify-end gap-1.5">
      {i.status === "stopped" ? <GlassButton size="sm" disabled={working} onClick={() => startInstance(i)}><Play size={14} />Start</GlassButton>
        : i.status === "running" && <><GlassButton size="sm" variant="ghost" icon aria-label={`Open terminal on ${i.name}`} title="Open terminal" onClick={() => openTerminal(i)}><SquareTerminal size={15} /></GlassButton>
          <GlassButton size="sm" onClick={() => connectTo.set({ id: i.id })}><Plug size={14} />Connect</GlassButton></>}
      <GlassDropdown actions={instanceActions(i)} trigger={<GlassButton size="sm" variant="ghost" icon disabled={working} aria-label={`More actions for ${i.name}`}><MoreHorizontal size={16} /></GlassButton>} />
    </div>
  );
}
function Details({ i }: { i: Instance }) {
  const led = useLedger().data, free = useFree();
  const rows = led?.filter((l) => l.instance_id === i.id).slice(0, 5) ?? [];
  return (
    <div className="grid gap-x-8 gap-y-5 p-4 lg:grid-cols-3">
      <dl><KV k="Instance ID">{i.id}</KV><KV k="Image">{i.image_key}</KV><KV k="Created">{when(i.created_at)}</KV><KV k="Running rate">{free ? "No charge" : `${inr(i.run_mp_hour)}/hr`}</KV><KV k="Stopped rate (disk)">{free ? "No charge" : `${inr(i.stop_mp_hour)}/hr`}</KV><KV k="Billed in total">{inr(i.total_mp)}</KV></dl>
      <div className="grid content-start gap-3">{i.ssh_command && <CopyRow label="SSH command" value={i.ssh_command} />}{i.ssh_user && <CopyRow label="SFTP command" value={sftpCommand(i)} />}</div>
      <div><div className="label">Latest charges</div>
        {rows.length ? rows.map((l) => <div key={l.id} className="flex justify-between py-1"><span className="text-muted">{ago(l.created_at)}, {l.note}</span><span className="num">{inr(-l.amount_mp)}</span></div>)
          : <p className="text-muted">{led && led.length >= LEDGER_LIMIT ? "None in the latest ledger entries." : "No charges yet."}</p>}
        <p className="mt-3 text-[0.86rem] text-dim">Live CPU and memory usage is not reported by this server. Run <code>top</code> in the terminal to see it.</p></div>
    </div>
  );
}
const note = (i: Instance) => i.status_note && <div className={cx("mt-0.5 max-w-[60ch] text-[0.86rem] whitespace-normal", i.status === "error" ? "text-bad" : "text-warn")}>{i.status_note}</div>;

export function InstanceRows({ list, expandable, openId }: { list: Instance[]; expandable?: boolean; openId?: number }) {
  const [open, setOpen] = useState<number | null>(openId ?? null);
  useEffect(() => { if (openId) setOpen(openId); }, [openId]);
  return (
    <table className="table min-w-[760px]">
      <thead><tr>{expandable && <th className="w-8 !pr-0"><span className="sr-only">Details</span></th>}<th>Instance</th><th>Status</th><th>CPU</th><th>RAM</th><th>Disk</th><th>Cost</th><th><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{list.map((i) => (
        <Fragment key={i.id}>
          <GlassContextMenu actions={instanceActions(i)}>
            <tr className="hov">
              {expandable && <td className="!pr-0"><GlassButton variant="ghost" size="sm" icon aria-expanded={open === i.id} aria-label={`Details for ${i.name}`} onClick={() => setOpen(open === i.id ? null : i.id)}><ChevronRight size={15} className={cx("transition-transform", open === i.id && "rotate-90")} /></GlassButton></td>}
              <td><div className="flex items-center gap-3"><OsIcon family={familyOf(i.image_key)} size={22} /><div className="min-w-0"><div className="font-medium">{i.name}</div><div className="text-[0.86rem] text-dim">{i.image_label}</div>{note(i)}</div></div></td>
              <td><Status s={i.status} /></td><td className="num whitespace-nowrap">{cpu(i.cpu_milli)}</td><td className="num whitespace-nowrap">{mem(i.mem_mb)}</td><td className="num whitespace-nowrap">{i.disk_gb} GB</td>
              <td className="num whitespace-nowrap">{liveRate(i)}</td><td><Actions i={i} /></td>
            </tr>
          </GlassContextMenu>
          {open === i.id && <tr><td colSpan={8} className="!p-0"><div className="anim-fade bg-fill"><Details i={i} /></div></td></tr>}
        </Fragment>
      ))}</tbody>
    </table>
  );
}
export function InstanceCard({ i }: { i: Instance }) {
  const [open, set] = useState(false);
  return (
    <GlassContextMenu actions={instanceActions(i)}>
      <GlassCard glint className={cx("flex flex-col", open && "md:col-span-full")}>
        <div className="flex items-start gap-3 p-4 pb-3"><OsIcon family={familyOf(i.image_key)} size={26} /><div className="min-w-0 flex-1"><h3 className="truncate">{i.name}</h3><div className="text-muted">{i.image_label}</div>{note(i)}</div><Status s={i.status} /></div>
        <dl className="grid grid-cols-4 gap-2 px-4 pb-3">{[["CPU", cpu(i.cpu_milli)], ["RAM", mem(i.mem_mb)], ["Disk", `${i.disk_gb} GB`], ["Cost", liveRate(i)]].map(([k, v]) => <div key={k}><dt className="text-[0.86rem] text-dim">{k}</dt><dd className="num">{v}</dd></div>)}</dl>
        {open && <div className="border-t border-line bg-fill"><Details i={i} /></div>}
        <div className="mt-auto flex items-center justify-between border-t border-line p-2.5"><GlassButton variant="ghost" size="sm" aria-expanded={open} onClick={() => set(!open)}>{open ? "Hide details" : "Details"}</GlassButton><Actions i={i} /></div>
      </GlassCard>
    </GlassContextMenu>
  );
}

export function Instances() {
  const q = useInstances(), free = useFree(), view = usePrefs().instanceView, { params } = useRoute();
  const [text, setText] = useState(""), [status, setStatus] = useState("all");
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const all = q.data, on = all.filter((i) => i.status === "running"), off = all.filter((i) => i.status === "stopped");
  const list = all.filter((i) => (status === "all" || i.status === status) && `${i.name} ${i.image_label} ${i.id} ${i.ssh_user}`.toLowerCase().includes(text.toLowerCase()));
  const offCost = off.reduce((a, i) => a + i.stop_mp_hour, 0);
  return (
    <>
      <PageHead title="My instances"><LinkButton variant="primary" href="#new"><Plus size={15} />Deploy</LinkButton></PageHead>
      {!all.length ? <GlassCard><Empty icon={<Boxes size={28} strokeWidth={1.5} />} title="No instances yet" action={<LinkButton variant="primary" href="#new">Deploy instance</LinkButton>}>Each instance is an isolated Linux environment with its own disk, web terminal and SSH login.</Empty></GlassCard> : (
        <div className="grid gap-4">
          <StatStrip><Stat label="Running" value={on.length} /><Stat label="Stopped" value={off.length} /><Stat label="Hourly spending" value={free ? "No charge" : inr(all.reduce((a, i) => a + currentRate(i), 0))} /><Stat label="Billed so far" value={inr(all.reduce((a, i) => a + i.total_mp, 0))} sub="Current instances" /></StatStrip>
          {!free && offCost > 0 && <Notice>{plural(off.length, "stopped instance")} still {off.length === 1 ? "costs" : "cost"} {inr(offCost)} per hour for disk. Delete what you no longer need.</Notice>}
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox className="w-full sm:w-72" placeholder="Search by name, image or ID" aria-label="Search instances" value={text} onChange={(e) => setText(e.target.value)} />
            <GlassSelect className="!w-40" label="Status" value={status} onChange={setStatus} options={[{ value: "all", label: "All statuses" }, { value: "running", label: "Running" }, { value: "stopped", label: "Stopped" }, { value: "provisioning", label: "Provisioning" }, { value: "error", label: "Error" }]} />
            <div className="flex-1" />
            <ToggleGroup.Root type="single" value={view} onValueChange={(v) => v && setPrefs({ instanceView: v as "table" | "cards" })} className="seg hidden md:inline-flex" aria-label="View">
              <ToggleGroup.Item value="table"><Rows3 size={14} />Table</ToggleGroup.Item><ToggleGroup.Item value="cards"><LayoutGrid size={14} />Cards</ToggleGroup.Item>
            </ToggleGroup.Root>
          </div>
          {!list.length ? <GlassCard><Empty icon={null} title="No instances match" action={<GlassButton onClick={() => { setText(""); setStatus("all"); }}>Clear filters</GlassButton>} /></GlassCard> : <>
            {view === "table" && <GlassCard className="hidden overflow-x-auto md:block"><InstanceRows list={list} expandable openId={+(params.get("id") || 0)} /></GlassCard>}
            <div className={cx("grid gap-4 md:grid-cols-2 2xl:grid-cols-3", view === "table" && "md:hidden")}>{list.map((i) => <InstanceCard key={i.id} i={i} />)}</div>
          </>}
        </div>
      )}
    </>
  );
}
