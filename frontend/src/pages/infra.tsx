import { FolderTree, Gpu as GpuIcon, HardDrive, KeyRound, Plus, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { sftpCommand, sftpInstall } from "../components/connect";
import { useFree } from "../components/shell";
import { btn, confirm, CopyRow, Empty, familyOf, Field, GlassButton, GlassCard, GlassInput, GlassModal, GlassResourceMeter, GlassSelect, KV, LinkButton, LoadError, Loading, Notice, OsIcon, PageHead, Stat, StatStrip, Status } from "../components/ui";
import { deleteInstance } from "../lib/actions";
import { api, refresh, useCatalog, useInstances, useKeys, useMe, type Instance } from "../lib/api";
import { inr, when } from "../lib/format";
import { fail, notify } from "../lib/notify";
import { openTerminal } from "../lib/terminals";

export function Volumes() {
  const q = useInstances(), free = useFree();
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const l = q.data.filter((i) => i.status !== "error");
  return (
    <>
      <PageHead title="Volumes" sub="Each instance has one persistent volume mounted at /root. It is created with the instance and deleted with it." />
      {l.length ? <div className="grid gap-4">
        <StatStrip><Stat label="Volumes" value={l.length} /><Stat label="Provisioned" value={`${l.reduce((a, i) => a + i.disk_gb, 0)} GB`} /><Stat label="Storage cost" value={free ? "No charge" : `${inr(l.reduce((a, i) => a + i.stop_mp_hour, 0) * 720)}`} sub={free ? undefined : "Per 30 days"} /></StatStrip>
        <GlassCard className="overflow-x-auto"><table className="table min-w-[640px]"><thead><tr><th>Volume</th><th>Attached to</th><th>Instance status</th><th>Size</th><th>30 days</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{l.map((i) => <tr key={i.id} className="hov"><td className="font-mono text-[0.89rem]">nx-vol-{i.id}</td><td><span className="flex items-center gap-2.5"><OsIcon family={familyOf(i.image_key)} size={17} />{i.name}</span></td><td><Status s={i.status} /></td><td className="num">{i.disk_gb} GB</td><td className="num">{free ? "No charge" : inr(i.stop_mp_hour * 720)}</td>
            <td className="text-right"><GlassButton size="sm" variant="danger" disabled={i.status === "provisioning"} onClick={() => deleteInstance(i)}>Delete with instance</GlassButton></td></tr>)}</tbody></table></GlassCard>
        <p className="text-muted">Volumes cannot be created separately, resized, detached or moved, and used space is not reported. Run <code>df -h /root</code> inside the instance to check it.</p>
      </div> : <GlassCard><Empty icon={<HardDrive size={28} strokeWidth={1.5} />} title="No volumes" action={<LinkButton href="#new">Deploy instance</LinkButton>}>A volume is created when you deploy an instance.</Empty></GlassCard>}
    </>
  );
}

export function GpuCloud() {
  const q = useCatalog();
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const g = q.data.gpu;
  return (
    <>
      <PageHead title="GPU and CUDA" sub="Hardware is read live from nvidia-smi on the host.">{g.available && <GlassButton onClick={() => q.refetch()}>Refresh</GlassButton>}</PageHead>
      {!g.available ? (
        <GlassCard><Empty icon={<GpuIcon size={30} strokeWidth={1.4} />} title="No NVIDIA GPU on this host" action={<LinkButton href="#cpu">Browse CPU cloud</LinkButton>}>nvidia-smi found no GPU, so CUDA environments and GPU instances are not offered. This page shows the hardware once one is installed.</Empty></GlassCard>
      ) : (
        <div className="grid gap-4">
          <Notice tone="warn">These GPUs are visible to the host, but this version of NexShell cannot attach them to instances. New instances are CPU only.</Notice>
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{g.gpus.map((x, n) => {
            const used = +(x.mem_used_mb ?? 0), total = +(x.mem_total_mb ?? 0), util = +(x.util_pct ?? 0);
            return (
              <GlassCard glint key={x.uuid ?? n} className="p-4">
                <div className="mb-4 flex items-center gap-3"><OsIcon family="nvidia" size={28} /><h2>{x.name}</h2></div>
                <div className="grid gap-4"><GlassResourceMeter tone="var(--nvidia)" label="Utilization" used={util} total={100} text={Number.isFinite(util) ? `${util}%` : "Not reported"} />
                  <GlassResourceMeter tone="var(--nvidia)" label="VRAM" used={used} total={total} text={`${(used / 1024).toFixed(1)} of ${(total / 1024).toFixed(1)} GB`} /></div>
                <dl className="mt-3 border-t border-line pt-2"><KV k="Temperature">{x.temp_c ?? "Not reported"}{x.temp_c && " °C"}</KV><KV k="Driver">{x.driver ?? "Not reported"}</KV><KV k="CUDA version">Not reported</KV><KV k="Power draw">Not reported</KV></dl>
              </GlassCard>
            );
          })}</div>
        </div>
      )}
    </>
  );
}

export function Keys() {
  const q = useKeys(), ssh = useMe().data!.ssh, [adding, setAdding] = useState(false), [busy, setBusy] = useState(false);
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const add = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try { await api("/keys", "POST", { name: f.get("name"), public_key: f.get("pk") }); notify("SSH key added", "ok"); setAdding(false); await refresh("keys"); } catch (x) { fail(x); } finally { setBusy(false); }
  };
  const remove = async (id: number, name: string) => {
    if (!(await confirm({ title: `Remove ${name}?`, body: "This key can no longer open new SSH connections to your instances.", action: "Remove key", danger: true }))) return;
    try { await api(`/keys/${id}`, "DELETE"); notify("SSH key removed", "ok"); await refresh("keys"); } catch (x) { fail(x); }
  };
  return (
    <>
      <PageHead title="SSH keys" sub={<>Keys work for every instance you own, with <code>ssh userNNNN@{ssh.host} -p {ssh.port}</code>.</>}><GlassButton variant="primary" onClick={() => setAdding(true)}><Plus size={15} />Add key</GlassButton></PageHead>
      <GlassCard className="overflow-x-auto">{q.data.length ? <table className="table min-w-[560px]"><thead><tr><th>Name</th><th>Fingerprint</th><th>Added</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{q.data.map((k) => <tr key={k.id} className="hov"><td className="font-medium">{k.name}</td><td className="font-mono text-[0.86rem] text-muted">{k.fingerprint}</td><td className="whitespace-nowrap">{when(k.created_at)}</td><td className="text-right"><GlassButton size="sm" variant="danger" onClick={() => remove(k.id, k.name)}>Remove</GlassButton></td></tr>)}</tbody></table>
        : <Empty icon={<KeyRound size={28} strokeWidth={1.5} />} title="No SSH keys" action={<GlassButton onClick={() => setAdding(true)}>Add key</GlassButton>}>Add a public key to connect without typing a password.</Empty>}</GlassCard>
      <GlassModal open={adding} onClose={() => setAdding(false)} title="Add a public key" wide>
        <form onSubmit={add} className="grid gap-4">
          <Field label="Name"><GlassInput name="name" placeholder="laptop" maxLength={60} autoFocus /></Field>
          <Field label="Public key" hint={<>Run <code>ssh-keygen -t ed25519</code>, then paste the contents of <code>~/.ssh/id_ed25519.pub</code>. Never paste a private key.</>}><textarea name="pk" required rows={4} spellCheck={false} placeholder="ssh-ed25519 AAAA… you@laptop" className="input font-mono text-[0.89rem]" /></Field>
          <div className="flex justify-end gap-2"><GlassButton onClick={() => setAdding(false)}>Cancel</GlassButton><button type="submit" className={btn({ variant: "primary" })} disabled={busy}>Add key</button></div>
        </form>
      </GlassModal>
    </>
  );
}

export function Files() {
  const q = useInstances(), [id, setId] = useState("");
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  const l = q.data.filter((i) => i.ssh_user && i.status !== "error"), i: Instance | undefined = l.find((x) => String(x.id) === id) ?? l.find((x) => x.status === "running") ?? l[0];
  return (
    <>
      <PageHead title="File access" sub="Move files with SFTP. This server has no browser file manager." />
      {!i ? <GlassCard><Empty icon={<FolderTree size={28} strokeWidth={1.5} />} title="No instances to connect to" action={<LinkButton href="#new">Deploy instance</LinkButton>} /></GlassCard> : (
        <GlassCard className="grid max-w-3xl gap-4 p-4">
          <div className="max-w-80"><span className="label">Instance</span><GlassSelect label="Instance" value={String(i.id)} onChange={setId} options={l.map((x) => ({ value: String(x.id), label: x.name }))} /></div>
          {i.status !== "running" && <Notice>{i.name} is {i.status}. Start it before connecting.</Notice>}
          {sftpInstall(i) ? <CopyRow label="1. Install the SFTP server inside the instance (once)" value={sftpInstall(i)} /> : <Notice>NixOS images do not include an SFTP server at a path the gateway recognises.</Notice>}
          <CopyRow label="2. Connect from your computer" value={sftpCommand(i)} />
          <p className="text-muted">In FileZilla, WinSCP or Cyberduck, choose SFTP with host <code>{i.ssh_host}</code>, port <code>{i.ssh_port}</code> and user <code>{i.ssh_user}</code>. Only files in <code>/root</code> are on the persistent volume.</p>
          <div><GlassButton disabled={i.status !== "running"} onClick={() => openTerminal(i)}><SquareTerminal size={15} />Open terminal</GlassButton></div>
        </GlassCard>
      )}
    </>
  );
}
