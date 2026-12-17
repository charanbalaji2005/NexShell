import { RefreshCw } from "lucide-react";
import { Tabs } from "radix-ui";
import { useState } from "react";
import { Badge, btn, confirm, Empty, familyOf, Field, GlassButton, GlassCard, GlassInput, GlassModal, GlassResourceMeter, KV, LoadError, Loading, Notice, OsIcon, PageHead, Panel, SearchBox, Stat, StatStrip, Status } from "../components/ui";
import { api, refresh, useAdmin, useMe, type AdminImage, type AdminStats, type AdminUser, type Audit, type Instance } from "../lib/api";
import { cpu, duration, inr, mem, when } from "../lib/format";
import { fail, notify } from "../lib/notify";

async function act(work: Promise<unknown>, done: string) {
  try { await work; notify(done, "ok"); } catch (e) { fail(e); }
  await refresh("admin", "instances", "me", "catalog");
}
const tabs = { host: ["Host", Host], images: ["Images", Images], users: ["Users", Users], instances: ["Instances", AllInstances], audit: ["Audit log", AuditLog] } as const;

export default function Admin() {
  const [tab, setTab] = useState("host");
  return (
    <>
      <PageHead title="Administration"><GlassButton onClick={() => refresh("admin")}><RefreshCw size={14} />Refresh</GlassButton></PageHead>
      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List className="seg mb-4 max-w-full overflow-x-auto" aria-label="Administration sections">{Object.entries(tabs).map(([k, [l]]) => <Tabs.Trigger key={k} value={k} className="whitespace-nowrap">{l}</Tabs.Trigger>)}</Tabs.List>
        {Object.entries(tabs).map(([k, [, C]]) => <Tabs.Content key={k} value={k}><C /></Tabs.Content>)}
      </Tabs.Root>
    </>
  );
}

function Host() {
  const q = useAdmin<AdminStats>("stats", true, 30_000);
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const { host: h, control_plane: cp, capacity: cap, counts: n, gpu } = q.data;
  return (
    <div className="grid gap-4">
      {!cp.docker && <Notice tone="bad">The container runtime (Docker) is not reachable. Deployments and terminals will fail.</Notice>}
      {cp.ledger_mismatches > 0 && <Notice tone="bad">{cp.ledger_mismatches} wallet balance(s) do not match the ledger.</Notice>}
      <StatStrip>
        <Stat label="Instances running" value={n.running} sub={`${n.stopped} stopped, ${n.failed} failed`} /><Stat label="Open sessions" value={cp.active_terminals} sub="Web and SSH" /><Stat label="Users" value={n.users} sub={`Wallets hold ${inr(n.balances_mp)}`} />
        <Stat label="Payments received" value={inr(n.revenue_mp)} sub={`Usage billed ${inr(n.usage_mp)}`} /><Stat label="Server uptime" value={duration(cp.uptime_s)} />
      </StatStrip>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Capacity"><div className="grid gap-4">
          <GlassResourceMeter label="Host memory in use" used={h.mem_total_mb - h.mem_available_mb} total={h.mem_total_mb} text={`${mem(h.mem_available_mb)} of ${mem(h.mem_total_mb)} free`} />
          <GlassResourceMeter label="Memory committed to instances" used={cap.committed_mem_mb} total={cap.committed_mem_mb + cap.free_mem_mb} text={`${mem(cap.committed_mem_mb)}, ${mem(cap.free_mem_mb)} admissible`} />
          <GlassResourceMeter label="CPU committed" used={cap.committed_cpu_milli} total={cap.host_cpu_milli} text={`${cpu(cap.committed_cpu_milli)} of ${cpu(cap.host_cpu_milli)}`} />
          <GlassResourceMeter label="Disk in use" used={h.disk_total_mb - h.disk_avail_mb} total={h.disk_total_mb} text={`${mem(h.disk_avail_mb)} free`} />
        </div></Panel>
        <Panel title="System"><dl><KV k="Load average">{h.load.map((x) => x.toFixed(2)).join("  ") || "Not reported"}</KV><KV k="Cores">{h.cpus}, {h.arch}</KV><KV k="Memory kept in reserve">{mem(cap.reserve_mb)}</KV><KV k="Control plane memory">{cp.rss_mb.toFixed(1)} MB</KV><KV k="Database size">{(cp.db_bytes / 1024).toFixed(0)} KB</KV>
          {gpu.available ? gpu.gpus.map((g, i) => <KV key={i} k={g.name ?? "GPU"}>{g.mem_used_mb}/{g.mem_total_mb} MB, {g.util_pct}%, driver {g.driver}</KV>) : <KV k="GPU">None detected</KV>}</dl></Panel>
      </div>
    </div>
  );
}
function Images() {
  const q = useAdmin<AdminImage[]>("images", true, 5000);
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  return (
    <GlassCard className="overflow-x-auto"><table className="table min-w-[600px]"><thead><tr><th>Image</th><th>Reference</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{q.data.map((i) => <tr key={i.key} className="hov"><td><span className="flex items-center gap-2.5 font-medium"><OsIcon family={familyOf(i.key)} size={18} />{i.label}</span></td><td className="font-mono text-[0.86rem] text-muted">{i.reference}</td><td><Badge tone={i.pulled ? "ok" : i.pulling ? "warn" : "muted"}>{i.pulled ? "Ready" : i.pulling ? "Downloading" : "Not downloaded"}</Badge></td>
        <td className="text-right">{!i.pulled && !i.pulling && <GlassButton size="sm" onClick={() => act(api(`/admin/images/${i.key}/pull`, "POST"), `Downloading ${i.label}`)}>Download</GlassButton>}</td></tr>)}</tbody></table></GlassCard>
  );
}
function Users() {
  const q = useAdmin<AdminUser[]>("users"), me = useMe().data!, [target, setTarget] = useState<AdminUser | null>(null), [text, setText] = useState("");
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const toggle = async (u: AdminUser) => {
    if (u.disabled || (await confirm({ title: `Disable ${u.email}?`, body: "They are signed out and cannot sign in again until enabled. Their instances keep running.", action: "Disable user", danger: true })))
      await act(api(`/admin/users/${u.id}/toggle`, "POST"), u.disabled ? "User enabled" : "User disabled");
  };
  const credit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await act(api(`/admin/users/${target!.id}/credit`, "POST", { amount_inr: Number(f.get("amount")), note: f.get("note") || "manual credit" }), "Ledger updated");
    setTarget(null);
  };
  return (
    <>
      <SearchBox className="mb-3 max-w-72" aria-label="Search users" placeholder="Search by email" value={text} onChange={(e) => setText(e.target.value)} />
      <GlassCard className="overflow-x-auto"><table className="table min-w-[720px]"><thead><tr><th>User</th><th>Balance</th><th>Instances</th><th>Joined</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{q.data.filter((u) => u.email.toLowerCase().includes(text.toLowerCase())).map((u) => <tr key={u.id} className="hov"><td><span className="flex items-center gap-2">{u.email}{u.is_admin && <Badge tone="ok">Admin</Badge>}{u.disabled && <Badge tone="bad">Disabled</Badge>}</span></td><td className="num">{me.unlimited && me.id === u.id ? "Unlimited" : inr(u.balance_mp)}</td><td className="num">{u.instances}</td><td>{when(u.created_at)}</td>
          <td><div className="flex justify-end gap-1.5"><GlassButton size="sm" onClick={() => setTarget(u)}>Adjust balance</GlassButton>{u.id !== me.id && <GlassButton size="sm" variant={u.disabled ? undefined : "danger"} onClick={() => toggle(u)}>{u.disabled ? "Enable" : "Disable"}</GlassButton>}</div></td></tr>)}</tbody></table></GlassCard>
      <GlassModal open={!!target} onClose={() => setTarget(null)} title="Adjust balance" description={target?.email}>
        <form onSubmit={credit} className="grid gap-4"><Field label="Amount in rupees" hint="Use a negative number to debit."><GlassInput name="amount" type="number" step="0.01" defaultValue="100" required autoFocus /></Field>
          <Field label="Note" hint="The user sees this in their transactions."><GlassInput name="note" defaultValue="manual credit" maxLength={120} /></Field>
          <div className="flex justify-end gap-2"><GlassButton onClick={() => setTarget(null)}>Cancel</GlassButton><button type="submit" className={btn({ variant: "primary" })}>Update balance</button></div></form>
      </GlassModal>
    </>
  );
}
function AllInstances() {
  const q = useAdmin<(Instance & { email: string })[]>("instances");
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  if (!q.data.length) return <GlassCard><Empty icon={null} title="No instances" /></GlassCard>;
  const run = async (i: Instance & { email: string }, action: "stop" | "terminate") => {
    const del = action === "terminate";
    if (await confirm({ title: `${del ? "Terminate" : "Stop"} instance ${i.id}?`, body: `${i.name}, owned by ${i.email}. ${del ? "Its disk is destroyed and cannot be recovered." : "Its processes end and its disk is kept."}`, action: del ? "Terminate" : "Stop instance", danger: del, typed: del ? i.name : undefined }))
      await act(api(`/admin/instances/${i.id}/${action}`, "POST"), del ? "Instance terminated" : "Instance stopped");
  };
  return (
    <GlassCard className="overflow-x-auto"><table className="table min-w-[820px]"><thead><tr><th>Instance</th><th>Owner</th><th>Size</th><th>Status</th><th>Billed</th><th><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{q.data.map((i) => <tr key={i.id} className="hov"><td><span className="flex items-center gap-2.5"><OsIcon family={familyOf(i.image_key)} size={18} /><span>{i.name}<span className="block text-[0.86rem] text-dim">ID {i.id}, {i.image_label}</span></span></span></td><td>{i.email}</td><td className="num whitespace-nowrap">{cpu(i.cpu_milli)}, {mem(i.mem_mb)}</td><td><Status s={i.status} /></td><td className="num">{inr(i.total_mp)}</td>
        <td><div className="flex justify-end gap-1.5">{i.status === "running" && <GlassButton size="sm" onClick={() => run(i, "stop")}>Stop</GlassButton>}<GlassButton size="sm" variant="danger" onClick={() => run(i, "terminate")}>Terminate</GlassButton></div></td></tr>)}</tbody></table></GlassCard>
  );
}
function AuditLog() {
  const q = useAdmin<Audit[]>("audit");
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  return (
    <GlassCard tabIndex={0} role="group" aria-label="Audit log" className="overflow-x-auto"><table className="table min-w-[720px]"><thead><tr><th>Time</th><th>Action</th><th>User</th><th>Detail</th><th>IP address</th></tr></thead>
      <tbody>{q.data.map((a) => <tr key={a.id}><td className="whitespace-nowrap">{when(a.created_at)}</td><td className="font-mono text-[0.86rem]">{a.action}</td><td>{a.email}</td><td className="text-muted">{a.detail}</td><td className="font-mono text-[0.86rem]">{a.ip}</td></tr>)}</tbody></table></GlassCard>
  );
}
