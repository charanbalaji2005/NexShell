import { useQueryClient } from "@tanstack/react-query";
import { Rocket } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useFree } from "../components/shell";
import { btn, cx, Field, familyOf, GlassCard, GlassInput, GlassSelect, KV, LoadError, Loading, Notice, Options, OsIcon, PageHead } from "../components/ui";
import { connectTo } from "../lib/actions";
import { api, price, refresh, useCatalog, useKeys, useMe, type Catalog, type Instance } from "../lib/api";
import { cpu, inr, mem, plural } from "../lib/format";
import { fail } from "../lib/notify";
import { go, useRoute } from "../lib/route";
import { passwords } from "../lib/secrets";

export function Deploy() {
  const q = useCatalog(), { params } = useRoute();
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  return <Form key={params.toString()} c={q.data} params={params} />;
}
const Section = ({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) => (
  <GlassCard className="p-4"><h2>{title}</h2>{hint && <p className="text-muted">{hint}</p>}<div className="mt-3">{children}</div></GlassCard>
);
const pick = (list: number[], want: number, ok: (n: number) => boolean) => (list.includes(want) && ok(want) ? want : list.find((n) => n >= want && ok(n)) ?? list.findLast(ok) ?? want);

function Form({ c, params }: { c: Catalog; params: URLSearchParams }) {
  const me = useMe().data!, free = useFree(), keys = useKeys().data, client = useQueryClient();
  const [s, setS] = useState({
    image: c.images.some((i) => i.key === params.get("image")) ? params.get("image")! : c.images[0].key,
    cpu: +(params.get("cpu") || c.cpu[0]), mem: +(params.get("mem") || c.mem[1] || c.mem[0]), disk: +(params.get("disk") || c.disk[0]), name: "",
  });
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof s>) => setS({ ...s, ...p });
  const img = c.images.find((i) => i.key === s.image)!, cap = c.capacity;
  const memOk = (m: number) => m >= img.min_mem_mb && m <= cap.free_mem_mb, cpuOk = (x: number) => x <= cap.free_cpu_milli;
  // Sizes adjust to what the host can admit right now.
  const vc = pick(c.cpu, s.cpu, cpuOk), m = pick(c.mem, s.mem, memOk), disk = c.disk.includes(s.disk) ? s.disk : c.disk[0];
  const fits = memOk(m) && cpuOk(vc), p = price(c, vc, m, disk), short = !free && me.balance_mp < p.run;
  const families = [...new Map(c.images.map((i) => [i.family, c.images.filter((x) => x.family === i.family)]))];
  const versions = c.images.filter((i) => i.family === img.family), fallback = familyOf(img.key) + "-lab";
  const money = (mp: number) => (free ? "No charge" : inr(mp));

  const deploy = async () => {
    setBusy(true);
    try {
      const r = await api<Instance & { initial_password: string }>("/instances", "POST", { name: s.name.trim() || fallback, image: img.key, cpu_milli: vc, mem_mb: m, disk_gb: disk });
      const { initial_password, ...inst } = r;
      passwords.set(r.id, initial_password);
      client.setQueryData<Instance[]>(["instances"], (l) => [inst, ...(l ?? [])]);
      go("instances");
      connectTo.set({ id: r.id, fresh: "created" });
      refresh("instances", "me", "catalog");
    } catch (e) { fail(e); refresh("catalog", "me"); setBusy(false); }
  };
  const button = <button type="submit" disabled={busy || !fits || short} className={cx(btn({ variant: "primary" }), "!h-11 w-full")}><Rocket size={15} />{busy ? "Deploying…" : "Deploy instance"}</button>;

  return (
    <form onSubmit={(e) => { e.preventDefault(); deploy(); }}>
      <PageHead title="Deploy an instance" />
      {!fits && <Notice tone="warn" className="mb-4">This host has {mem(cap.free_mem_mb)} of memory and {cpu(cap.free_cpu_milli)} free, which is not enough for {img.label}. Stop another instance or try again later.</Notice>}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 gap-4">
          <Section title="Operating system">
            <Options label="Operating system" className="grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4" value={img.family} onChange={(f) => set({ image: families.find(([k]) => k === f)![1][0].key })}
              options={families.map(([f, l]) => ({ value: f, title: <span className="flex items-center gap-2.5"><OsIcon family={f} size={22} /><span className="truncate">{l.length > 1 ? l[0].label.replace(/ [\d.]+.*/, "") : l[0].label}</span></span>, sub: `${c.arch}, ${mem(l[0].min_mem_mb)} RAM minimum` }))} />
            {versions.length > 1 && <div className="mt-3 max-w-64"><span className="label">Version</span><GlassSelect label="Version" value={img.key} onChange={(image) => set({ image })} options={versions.map((v) => ({ value: v.key, label: v.label }))} /></div>}
          </Section>
          <Section title="Compute" hint="CPU is a quota on shared cores. Memory is reserved for you.">
            <div className="label">CPU</div>
            <Options label="CPU" className="grid-cols-2 sm:grid-cols-4" value={vc} onChange={(v) => set({ cpu: v })} options={c.cpu.map((x) => ({ value: x, title: cpu(x), sub: cpuOk(x) ? "Available" : "No capacity", disabled: !cpuOk(x) }))} />
            <div className="label mt-4">Memory</div>
            <Options label="Memory" className="grid-cols-2 sm:grid-cols-3 lg:grid-cols-6" value={m} onChange={(v) => set({ mem: v })} options={c.mem.map((x) => ({ value: x, title: mem(x), sub: x < img.min_mem_mb ? "Below minimum" : x > cap.free_mem_mb ? "No capacity" : "Available", disabled: !memOk(x) }))} />
          </Section>
          <Section title="Persistent storage" hint={<>Mounted at <code>/root</code>. Files there survive stops and restarts, and are destroyed when you delete the instance.</>}>
            <Options label="Disk" className="grid-cols-2 sm:grid-cols-4" value={disk} onChange={(v) => set({ disk: v })} options={c.disk.map((x) => ({ value: x, title: `${x} GB`, sub: free ? undefined : `${inr(x * c.prices_paise_hour.gb_disk * 1000)}/hr` }))} />
          </Section>
          <Section title="Name and access">
            <div className="max-w-md"><Field label="Instance name" hint="Letters, digits and hyphens. Other characters become hyphens."><GlassInput value={s.name} onChange={(e) => set({ name: e.target.value })} placeholder={fallback} maxLength={40} autoComplete="off" spellCheck={false} /></Field></div>
            <p className="mt-4 text-muted">A username and one-time password are generated when you deploy. {keys?.length ? <>Your {plural(keys.length, "SSH key")} will also work.</> : <><a className="text-fg underline" href="#keys">Add an SSH key</a> to connect without a password.</>}</p>
          </Section>
          <Section title="Not available on this server">
            <dl className="grid gap-x-8 sm:grid-cols-2">
              <KV k="GPU">{c.gpu.available ? "Detected, cannot be attached" : "No NVIDIA GPU"}</KV><KV k="Public ports">Not published</KV>
              <KV k="Environment variables">Set them in your shell</KV><KV k="Startup commands">Run them after deploy</KV>
            </dl>
          </Section>
        </div>
        <GlassCard className="p-4 xl:sticky xl:top-0" aria-label="Summary" role="region">
          <div className="flex items-center gap-3"><OsIcon family={img.family} size={26} /><div><h2>{img.label}</h2><p className="text-muted">{c.arch}</p></div></div>
          <dl className="mt-3 border-y border-line py-2"><KV k="CPU">{cpu(vc)}</KV><KV k="Memory">{mem(m)}</KV><KV k="Storage">{disk} GB</KV><KV k="GPU">None</KV></dl>
          <dl className="py-2"><KV k="Compute">{free ? "No charge" : `${inr(p.compute)}/hr`}</KV><KV k="Storage">{free ? "No charge" : `${inr(p.stopped)}/hr`}</KV></dl>
          <div className="flex items-baseline justify-between border-t border-line pt-3"><span>While running</span><span className="num text-[1.36rem] font-semibold">{free ? "No charge" : <>{inr(p.run)}<span className="text-[0.93rem] font-normal text-muted">/hr</span></>}</span></div>
          <dl className="pb-3"><KV k="24 hours">{money(p.run * 24)}</KV><KV k="30 days">{money(p.run * 720)}</KV><KV k="Wallet balance">{me.unlimited ? "Unlimited" : inr(me.balance_mp)}</KV></dl>
          {short && <Notice tone="warn" className="mb-3">Your wallet must cover one hour ({inr(p.run)}). <a className="underline" href="#billing">Add funds</a></Notice>}
          <div className="max-xl:fixed max-xl:inset-x-2.5 max-xl:bottom-2.5 max-xl:z-30 max-xl:shadow-2xl">{button}</div>
          {!free && <p className="mt-3 text-[0.86rem] text-dim">Billed per second. When stopped, you pay for storage only. At zero balance, instances stop and disks are kept.</p>}
        </GlassCard>
      </div>
    </form>
  );
}
