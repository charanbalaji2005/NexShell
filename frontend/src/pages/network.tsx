import { Background, BackgroundVariant, Controls, Handle, MiniMap, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Globe, KeyRound, Monitor, Network as Net, SquareTerminal } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { CopyButton, cx, familyOf, GlassButton, GlassCard, LoadError, Loading, OsIcon, PageHead, Status } from "../components/ui";
import { useInstances, useMe, type Instance, type Me } from "../lib/api";
import { connectTo } from "../lib/actions";
import { openTerminal } from "../lib/terminals";

type Data = { title: string; sub: string; icon: ReactNode; inst?: Instance; source?: boolean; target?: boolean };
function Box({ data: d }: NodeProps<Node<Data>>) {
  return (
    <div className="glass-float w-[230px] px-3.5 py-3 text-left">
      {d.target && <Handle type="target" position={Position.Left} isConnectable={false} />}
      <div className="flex items-center gap-2.5">{d.icon}<div className="min-w-0"><div className="truncate font-medium">{d.title}</div><div className="truncate text-[0.82rem] text-muted">{d.sub}</div></div></div>
      {d.inst && <div className="mt-2.5 flex items-center justify-between"><Status s={d.inst.status} /><GlassButton size="sm" icon variant="ghost" className="nodrag" disabled={d.inst.status !== "running"} aria-label={`Open terminal on ${d.inst.name}`} onClick={() => openTerminal(d.inst!)}><SquareTerminal size={14} /></GlassButton></div>}
      {d.source && <Handle type="source" position={Position.Right} isConnectable={false} />}
    </div>
  );
}
const nodeTypes = { box: Box };

/** Draws only what the server does: access paths into each container, and the per-user bridge it sits on. */
function graph(list: Instance[], me: Me) {
  const H = 130, mid = ((list.length - 1) * H) / 2;
  const node = (id: string, x: number, y: number, data: Data): Node<Data> => ({ id, type: "box", position: { x, y }, data, initialWidth: 230, initialHeight: data.inst ? 96 : 60 });
  const nodes = [
    node("web", 0, mid - 60, { title: "Web terminal", sub: location.host, icon: <Monitor size={18} />, source: true }),
    node("ssh", 0, mid + 60, { title: "SSH gateway", sub: `${me.ssh.host}:${me.ssh.port}`, icon: <KeyRound size={18} />, source: true }),
    ...list.map((i, n) => node(`i${i.id}`, 340, n * H, { title: i.name, sub: i.image_label, icon: <OsIcon family={familyOf(i.image_key)} />, inst: i, source: true, target: true })),
    node("net", 680, mid, { title: "Private network", sub: `nxbr${me.id}, yours only`, icon: <Net size={18} />, source: true, target: true }),
    node("out", 1000, mid, { title: "Internet", sub: "Outbound only", icon: <Globe size={18} />, target: true }),
  ];
  const edge = (source: string, target: string, live: boolean): Edge => ({ id: `${source}-${target}`, source, target, animated: live, style: { opacity: live ? 1 : 0.3 } });
  const edges = [...list.flatMap((i) => { const r = i.status === "running"; return [edge("web", `i${i.id}`, r), edge("ssh", `i${i.id}`, r), edge(`i${i.id}`, "net", r)]; }), edge("net", "out", list.some((i) => i.status === "running"))];
  return { nodes, edges };
}

export default function Networking() {
  const q = useInstances(), me = useMe().data!;
  const list = useMemo(() => (q.data ?? []).filter((i) => i.status !== "error"), [q.data]);
  const g = useMemo(() => graph(list, me), [list, me.id, me.ssh.host, me.ssh.port]);
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError error={q.error} retry={q.refetch} />;
  return (
    <>
      <PageHead title="Networking" sub="How traffic reaches your instances. Inbound access is through the web terminal and the SSH gateway only." />
      <div className="grid gap-4">
        {list.length > 0 && <GlassCard className="hidden h-[min(52dvh,520px)] overflow-hidden md:block" role="region" aria-label="Network map">
          <ReactFlow key={list.map((i) => i.id).join()} nodes={g.nodes} edges={g.edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: "32px", maxZoom: 1 }} minZoom={0.3} maxZoom={1.6} nodesConnectable={false} nodesDraggable={false} edgesFocusable={false} preventScrolling={false} zoomOnScroll={false}>
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} /><Controls showInteractive={false} /><MiniMap pannable ariaLabel="Network minimap" />
          </ReactFlow></GlassCard>}
        <GlassCard className="overflow-x-auto">{list.length ? <table className="table min-w-[680px]"><thead><tr><th>Instance</th><th>Status</th><th>SSH address</th><th>Network</th><th>Public ports</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{list.map((i) => <tr key={i.id} className="hov"><td className="font-medium">{i.name}</td><td><Status s={i.status} /></td><td><span className="flex items-center gap-1"><code>{i.ssh_user}@{i.ssh_host}:{i.ssh_port}</code><CopyButton text={i.ssh_command ?? ""} label={`Copy SSH command for ${i.name}`} /></span></td><td><code>nxbr{i.user_id}</code></td><td className="text-muted">None</td><td className="text-right"><GlassButton size="sm" onClick={() => connectTo.set({ id: i.id })}>Connect</GlassButton></td></tr>)}</tbody></table>
          : <div className="px-6 py-12 text-center"><h3>No instances on your network</h3><p className="text-muted">Your private network is created with your first deployment.</p></div>}</GlassCard>
        <div className={cx("grid gap-x-8 gap-y-2 text-muted", "md:grid-cols-2")}>
          <p>Port exposure, HTTP URLs and custom firewall rules are not available on this server. SSH port forwarding is refused by the gateway.</p>
          <p>Private IP addresses are not reported here. Run <code>hostname -i</code> inside an instance to see its address.</p>
        </div>
      </div>
    </>
  );
}
