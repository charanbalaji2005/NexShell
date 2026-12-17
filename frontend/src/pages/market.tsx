import { useState } from "react";
import { useFree } from "../components/shell";
import { cx, Empty, familyOf, GlassCard, GlassSelect, LinkButton, LoadError, Loading, OsIcon, PageHead, SearchBox, StatusDot, Toggle } from "../components/ui";
import { price, useCatalog } from "../lib/api";
import { cpu, inr, mem } from "../lib/format";

export function CpuCloud() {
  const q = useCatalog(), free = useFree();
  const [f, setF] = useState({ image: "", cpu: "any", mem: "any", disk: "", sort: "price", ready: false });
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const c = q.data, cap = c.capacity, img = c.images.find((i) => i.key === f.image) ?? c.images[0], disk = +(f.disk || c.disk[0]);
  const all = c.cpu.flatMap((vc) => c.mem.map((m) => {
    const why = m < img.min_mem_mb ? `Needs ${mem(img.min_mem_mb)}` : m > cap.free_mem_mb || vc > cap.free_cpu_milli ? "No capacity" : "";
    return { vc, m, why, run: price(c, vc, m, disk).run };
  })).filter((x) => (f.cpu === "any" || x.vc === +f.cpu) && (f.mem === "any" || x.m === +f.mem) && (!f.ready || !x.why));
  const sorts: Record<string, (a: (typeof all)[number], b: (typeof all)[number]) => number> = {
    price: (a, b) => a.run - b.run, cpu: (a, b) => b.vc - a.vc || b.m - a.m, mem: (a, b) => b.m - a.m || b.vc - a.vc, ready: (a, b) => +!!a.why - +!!b.why || a.run - b.run,
  };
  all.sort(sorts[f.sort]);
  return (
    <>
      <PageHead title="CPU cloud" sub={`${mem(cap.free_mem_mb)} of memory and ${cpu(cap.free_cpu_milli)} free on this host right now. Memory is dedicated and never oversold.`} />
      <GlassCard className="mb-4 grid grid-cols-2 items-end gap-3 p-3.5 md:grid-cols-3 xl:grid-cols-[1.4fr_1fr_1fr_1fr_1.2fr_auto]">
        <div><span className="label">Distribution</span><GlassSelect label="Distribution" value={img.key} onChange={(image) => set({ image })} options={c.images.map((i) => ({ value: i.key, label: i.label }))} /></div>
        <div><span className="label">vCPU</span><GlassSelect label="vCPU" value={f.cpu} onChange={(v) => set({ cpu: v })} options={[{ value: "any", label: "Any" }, ...c.cpu.map((x) => ({ value: String(x), label: cpu(x) }))]} /></div>
        <div><span className="label">Memory</span><GlassSelect label="Memory" value={f.mem} onChange={(v) => set({ mem: v })} options={[{ value: "any", label: "Any" }, ...c.mem.map((x) => ({ value: String(x), label: mem(x) }))]} /></div>
        <div><span className="label">Disk</span><GlassSelect label="Disk" value={String(disk)} onChange={(v) => set({ disk: v })} options={c.disk.map((x) => ({ value: String(x), label: `${x} GB` }))} /></div>
        <div><span className="label">Sort by</span><GlassSelect label="Sort by" value={f.sort} onChange={(sort) => set({ sort })} options={[{ value: "price", label: "Lowest price" }, { value: "cpu", label: "Most CPU" }, { value: "mem", label: "Most memory" }, { value: "ready", label: "Available first" }]} /></div>
        <Toggle label="Available only" checked={f.ready} onChange={(ready) => set({ ready })} />
      </GlassCard>
      {all.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {all.map((x) => (
          <GlassCard glint key={`${x.vc}-${x.m}`} className={cx("flex flex-col p-4", x.why && "text-muted")}>
            <div className="flex items-center justify-between gap-2"><span className="flex min-w-0 items-center gap-2"><OsIcon family={familyOf(img.key)} size={16} /><span className="truncate text-[0.89rem] text-muted">{img.label}</span></span>
              <span className="flex items-center gap-1.5 text-[0.86rem] whitespace-nowrap"><StatusDot tone={x.why ? "muted" : "ok"} />{x.why || "Available"}</span></div>
            <div className="num mt-3 text-[1.15rem] font-semibold">{cpu(x.vc)}, {mem(x.m)} RAM</div>
            <div className="text-[0.89rem] text-muted">{disk} GB disk, {c.arch}, SSH and web terminal</div>
            <div className="mt-4 flex items-center justify-between"><span className="num font-semibold">{free ? "No charge" : <>{inr(x.run)}<span className="font-normal text-muted">/hr</span></>}</span>
              {x.why ? <button type="button" className="btn btn-sm" disabled>Unavailable</button> : <LinkButton size="sm" aria-label={`Deploy ${cpu(x.vc)} with ${mem(x.m)}`} href={`#new?image=${img.key}&cpu=${x.vc}&mem=${x.m}&disk=${disk}`}>Deploy</LinkButton>}</div>
          </GlassCard>
        ))}
      </div> : <GlassCard><Empty icon={null} title="No sizes match these filters">{f.ready ? "Turn off “Available only” to see sizes that are currently full." : "Change the filters to see more sizes."}</Empty></GlassCard>}
    </>
  );
}

export function Templates() {
  const q = useCatalog(), free = useFree(), [text, setText] = useState("");
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const c = q.data, list = c.images.filter((i) => `${i.label} ${i.family}`.toLowerCase().includes(text.toLowerCase()));
  return (
    <>
      <PageHead title="Templates" sub="Official base images in this server's catalog. Add languages, databases and DevOps tools with the distribution's package manager.">
        <SearchBox className="w-64" placeholder="Search templates" aria-label="Search templates" value={text} onChange={(e) => setText(e.target.value)} />
      </PageHead>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {list.map((i) => {
          const m = c.mem.find((x) => x >= i.min_mem_mb)!, ok = m <= c.capacity.free_mem_mb && c.cpu[0] <= c.capacity.free_cpu_milli;
          return (
            <GlassCard glint key={i.key} className="flex flex-col p-4">
              <div className="flex items-center gap-3"><OsIcon family={i.family} size={30} /><div className="min-w-0"><h3 className="truncate">{i.label}</h3><div className="text-[0.89rem] text-muted">{c.arch}, at least {mem(i.min_mem_mb)} RAM</div></div></div>
              <div className="mt-4 flex items-center justify-between"><span className="num text-muted">{free ? "No charge" : `From ${inr(price(c, c.cpu[0], m, c.disk[0]).run)}/hr`}</span>
                {ok ? <LinkButton size="sm" aria-label={`Deploy ${i.label}`} href={`#new?image=${i.key}`}>Deploy</LinkButton> : <button type="button" className="btn btn-sm" disabled>No capacity</button>}</div>
            </GlassCard>
          );
        })}
      </div>
      {!list.length && <GlassCard><Empty icon={null} title="No templates match">Only images in this server's catalog are listed.</Empty></GlassCard>}
    </>
  );
}
