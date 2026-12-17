import { ArrowRight, Boxes, Plus } from "lucide-react";
import { UsageChart } from "../components/charts";
import { InstanceCard, InstanceRows } from "./instances";
import { useFree } from "../components/shell";
import { Empty, familyOf, GlassResourceMeter, LinkButton, LoadError, Loading, OsIcon, PageHead, Panel, Skeleton, Stat, StatStrip } from "../components/ui";
import { currentRate, useAdmin, useCatalog, useInstances, useLedger, useMe, type AdminStats } from "../lib/api";
import { cpu, duration, inr, mem, plural, runway, when } from "../lib/format";
import { useStore } from "../lib/store";
import { openCount } from "../lib/terminals";

export function Overview() {
  const me = useMe().data!, ins = useInstances(), cat = useCatalog(), led = useLedger(), free = useFree(), open = useStore(openCount);
  const stats = useAdmin<AdminStats>("stats", me.is_admin).data;
  if (ins.isPending) return <Loading />;
  if (ins.isError) return <LoadError error={ins.error} retry={ins.refetch} />;
  const list = ins.data, on = list.filter((i) => i.status === "running"), off = list.filter((i) => i.status === "stopped");
  const rate = free ? 0 : list.reduce((a, i) => a + currentRate(i), 0);
  const sum = (f: (i: (typeof list)[number]) => number, l = on) => l.reduce((a, i) => a + f(i), 0);
  const c = cat.data, cap = c?.capacity;
  const credits = (led.data ?? []).filter((l) => l.kind !== "usage").slice(0, 5);
  return (
    <>
      <PageHead title={`Welcome back, ${me.email.split("@")[0]}`} sub={list.length ? `${plural(on.length, "instance")} running, ${off.length} stopped.` : "Deploy a Linux instance to get started."}>
        <LinkButton variant="primary" href="#new"><Plus size={15} />Deploy instance</LinkButton>
      </PageHead>
      <div className="grid gap-4">
        <StatStrip>
          <Stat label="Wallet balance" value={me.unlimited ? "Unlimited" : inr(me.balance_mp)} sub={!free && rate > 0 && me.balance_mp > 0 ? `About ${runway((me.balance_mp / rate) * 3600)} at this rate` : undefined} />
          <Stat label="Hourly spending" value={free ? "No charge" : inr(rate)} sub={off.length && !free ? "Includes stopped disks" : undefined} />
          <Stat label="Running instances" value={on.length} sub={`${off.length} stopped`} />
          <Stat label="Allocated CPU" value={cpu(sum((i) => i.cpu_milli))} sub="Running instances" />
          <Stat label="Allocated RAM" value={mem(sum((i) => i.mem_mb))} sub={`${sum((i) => i.disk_gb, list)} GB disk`} />
          {stats ? <Stat label="Open sessions" value={stats.control_plane.active_terminals} sub="Web and SSH, all users" /> : <Stat label="Open terminals" value={open} sub="In this browser tab" />}
        </StatStrip>
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="grid min-w-0 gap-4">
            <Panel flush title="Recent instances" action={list.length > 0 && <LinkButton variant="ghost" size="sm" href="#instances">View all<ArrowRight size={14} /></LinkButton>}>
              {list.length ? <><div className="hidden md:block"><InstanceRows list={list.slice(0, 5)} /></div><div className="grid gap-3 p-3 md:hidden">{list.slice(0, 3).map((i) => <InstanceCard key={i.id} i={i} />)}</div></> : <Empty icon={<Boxes size={26} strokeWidth={1.5} />} title="No instances yet" action={<LinkButton href="#new">Deploy instance</LinkButton>}>Pick a distribution and size. Most deployments take a few seconds.</Empty>}
            </Panel>
            <Panel title="Recent spending" action={<LinkButton variant="ghost" size="sm" href="#usage">Usage<ArrowRight size={14} /></LinkButton>}>
              {led.data ? <UsageChart ledger={led.data} /> : <Skeleton className="h-40" />}
            </Panel>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
            <Panel title="Host availability">
              {c && cap ? <div className="grid gap-4">
                <GlassResourceMeter label="Memory" used={cap.committed_mem_mb + cap.reserve_mb} total={cap.host_mem_mb} text={`${mem(cap.free_mem_mb)} free`} />
                <GlassResourceMeter label="CPU" used={cap.committed_cpu_milli} total={cap.host_cpu_milli} text={`${cpu(cap.free_cpu_milli)} free`} />
                {stats && <GlassResourceMeter label="Disk" used={stats.host.disk_total_mb - stats.host.disk_avail_mb} total={stats.host.disk_total_mb} text={`${mem(stats.host.disk_avail_mb)} free`} />}
                <dl className="border-t border-line pt-2">
                  <div className="flex justify-between py-1"><dt className="text-muted">GPU</dt><dd>{c.gpu.available ? c.gpu.gpus[0]?.name : "None on this host"}</dd></div>
                  <div className="flex justify-between py-1"><dt className="text-muted">Architecture</dt><dd>{c.arch}</dd></div>
                  {stats && <div className="flex justify-between py-1"><dt className="text-muted">Server uptime</dt><dd className="num">{duration(stats.control_plane.uptime_s)}</dd></div>}
                </dl>
              </div> : <Skeleton className="h-32" />}
            </Panel>
            <Panel title="Quick deploy" flush>
              {c ? <div className="grid grid-cols-2 gap-1 p-2">{c.images.slice(0, 6).map((i) => <a key={i.key} href={`#new?image=${i.key}`} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-fill"><OsIcon family={familyOf(i.key)} size={18} /><span className="truncate">{i.label}</span></a>)}</div> : <Skeleton className="m-4 h-24" />}
            </Panel>
            {credits.length > 0 && <Panel title="Recent credits" flush>{credits.map((l) => <div key={l.id} className="flex justify-between gap-3 border-b border-line px-4 py-2.5 last:border-0"><div className="min-w-0"><div className="truncate">{l.note || l.kind}</div><div className="text-[0.86rem] text-dim">{when(l.created_at)}</div></div><span className="num">{inr(l.amount_mp)}</span></div>)}</Panel>}
          </div>
        </div>
      </div>
    </>
  );
}
