import "@xterm/xterm/css/xterm.css";
import { ChevronDown, ChevronUp, ClipboardPaste, Columns2, Copy, ExternalLink, Maximize2, Minimize2, PanelLeft, Plus, RotateCw, Rows2, Search, Settings2, SquareTerminal, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useFree } from "../components/shell";
import { cx, Empty, familyOf, GlassButton, GlassCard, GlassDropdown, GlassTooltip, LinkButton, OsIcon, StatusDot } from "../components/ui";
import { startInstance } from "../lib/actions";
import { useInstances, type Instance } from "../lib/api";
import { cpu, duration, inr, mem } from "../lib/format";
import { usePrefs } from "../lib/prefs";
import { useRoute } from "../lib/route";
import { useStore } from "../lib/store";
import { pending } from "../lib/terminals";
import { AppearanceControls, stageStyle } from "./appearance";
import { activate, closePane, closeTab, leaves, mods, newTab, sessions, setRatio, split, world, type Session, type Split, type State, type Tab, type Tree } from "./session";

const stateText: Record<State, string> = { open: "Connected", connecting: "Connecting", closed: "Disconnected" };
const tone = { open: "ok", connecting: "warn", closed: "bad" } as const;

function Pane({ s, tab, only }: { s: Session; tab: Tab; only: boolean }) {
  const host = useRef<HTMLDivElement>(null), active = tab.active === s.id;
  useLayoutEffect(() => {
    const el = host.current!;
    s.attach(el);
    let f = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(f); f = requestAnimationFrame(() => s.fit()); });
    ro.observe(el);
    return () => { ro.disconnect(); cancelAnimationFrame(f); };
  }, [s]);
  useEffect(() => { if (active) s.term.focus(); }, [active, s]);
  return (
    <div className="term-pane" data-active={active && !only} onPointerDownCapture={() => activate(tab.id, s.id)} onFocusCapture={() => activate(tab.id, s.id)}>
      {!only && <div className="flex h-7 flex-none items-center gap-2 pr-1 pl-3 text-[0.82rem]" style={{ color: s.term.options.theme?.foreground }}><StatusDot tone={tone[s.state]} /><span className="flex-1 truncate">{s.inst.name}</span>
        <button type="button" aria-label="Close pane" className="rounded p-1 opacity-70 hover:opacity-100" onClick={() => closePane(tab, s.id)}><X size={13} /></button></div>}
      <div ref={host} className="term-host" role="group" aria-label={`Terminal on ${s.inst.name}`} />
    </div>
  );
}
function Layout({ tree, tab, only }: { tree: Tree; tab: Tab; only: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  if (typeof tree === "number") { const s = sessions.get(tree); return s ? <Pane key={s.id} s={s} tab={tab} only={only} /> : null; }
  const row = tree.dir === "row", set = (r: number, n: Split = tree) => setRatio(tab.id, n, Math.min(0.85, Math.max(0.15, r)));
  return (
    <div ref={box} className={cx("flex h-full min-h-0 min-w-0", row ? "flex-row" : "flex-col")}>
      <div className="min-h-0 min-w-0" style={{ flex: `${tree.ratio} 1 0` }}><Layout tree={tree.a} tab={tab} only={false} /></div>
      <div role="separator" tabIndex={0} aria-label="Resize panes" aria-orientation={row ? "vertical" : "horizontal"} aria-valuemin={15} aria-valuemax={85} aria-valuenow={Math.round(tree.ratio * 100)}
        className={cx("flex-none touch-none rounded-full transition-colors hover:bg-white/25 active:bg-white/40", row ? "mx-px w-1.5 cursor-col-resize" : "my-px h-1.5 cursor-row-resize")}
        onKeyDown={(e) => { const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (d) { e.preventDefault(); set(tree.ratio + d * 0.03); } }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const r = box.current!.getBoundingClientRect();
          set(row ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height);
        }} />
      <div className="min-h-0 min-w-0" style={{ flex: `${1 - tree.ratio} 1 0` }}><Layout tree={tree.b} tab={tab} only={false} /></div>
    </div>
  );
}

/** Round trip of a tiny static request. The shell protocol has no echo, so this is the closest honest figure. */
function useLatency(on: boolean) {
  const [ms, set] = useState<number | null>(null);
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const probe = async () => {
      if (document.hidden) return;
      const t = performance.now();
      try { await fetch("/static/theme-init.js", { method: "HEAD", cache: "no-store" }); if (!stop) set(Math.round(performance.now() - t)); } catch { if (!stop) set(null); }
    };
    probe();
    const h = setInterval(probe, 15_000);
    return () => { stop = true; clearInterval(h); };
  }, [on]);
  return ms;
}
function StatusBar({ s }: { s: Session }) {
  const [, tick] = useState(0), ms = useLatency(true), free = useFree(), i = s.inst;
  useEffect(() => { const h = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(h); }, []);
  return (
    <div className="num flex h-8 flex-none items-center gap-x-5 overflow-x-auto px-3.5 text-[0.82rem] whitespace-nowrap text-muted" role="status" aria-live="off">
      <span className="flex items-center gap-2 text-fg"><StatusDot tone={tone[s.state]} />{stateText[s.state]}</span>
      <span>root@{i.name}</span><span>{i.image_label}</span>
      {s.state === "open" && <span>Session {duration((Date.now() - s.since) / 1000)}</span>}
      {ms !== null && <span title="Round trip of a small request to the server">Server {ms} ms</span>}
      <span>{cpu(i.cpu_milli)}, {mem(i.mem_mb)}, {i.disk_gb} GB</span><span>{free ? "No charge" : `${inr(i.run_mp_hour)}/hr`}</span><span className="ml-auto">{s.term.cols}×{s.term.rows}</span>
    </div>
  );
}
function Find({ s, close }: { s: Session; close: () => void }) {
  const [q, setQ] = useState("");
  const light = s.term.options.theme?.foreground === "#1b1d24";
  const opt = { decorations: { matchOverviewRuler: "#facc15", activeMatchColorOverviewRuler: light ? "#1b1d24" : "#ffffff", matchBackground: light ? "#fbe9a3" : "#5c4d10", activeMatchBackground: light ? "#ffd23f" : "#8a7210" } };
  const done = () => { s.search.clearDecorations(); close(); s.term.focus(); };
  // The addon highlights on a short delay, so clear again after a fast close.
  useEffect(() => () => { setTimeout(() => sessions.has(s.id) && s.search.clearDecorations(), 300); }, [s]);
  return (
    <div className="glass-float anim-pop !absolute top-3 right-4 z-10 flex items-center gap-1 p-1.5" role="search">
      <input autoFocus aria-label="Find in terminal" placeholder="Find" className="input !h-8 !w-44" value={q} onChange={(e) => { setQ(e.target.value); s.search.findNext(e.target.value, { ...opt, incremental: true }); }}
        onKeyDown={(e) => { if (e.key === "Enter") { if (e.shiftKey) s.search.findPrevious(q, opt); else s.search.findNext(q, opt); } if (e.key === "Escape") done(); }} />
      <GlassButton variant="ghost" size="sm" icon aria-label="Previous match" onClick={() => s.search.findPrevious(q, opt)}><ChevronUp size={15} /></GlassButton>
      <GlassButton variant="ghost" size="sm" icon aria-label="Next match" onClick={() => s.search.findNext(q, opt)}><ChevronDown size={15} /></GlassButton>
      <GlassButton variant="ghost" size="sm" icon aria-label="Close search" onClick={done}><X size={15} /></GlassButton>
    </div>
  );
}
function KeyBar({ s }: { s: Session }) {
  const m = useStore(mods);
  // Application cursor mode (vim, less) expects SS3 sequences.
  const arrow = (c: string) => () => s.input((s.term.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[") + c);
  const keys: [string, string, () => void, boolean?][] = [
    ["Esc", "Escape", () => s.input("\x1b")], ["Tab", "Tab", () => s.input("\t")],
    ["Ctrl", "Control", () => { mods.set({ ...m, ctrl: !m.ctrl }); s.term.focus(); }, m.ctrl], ["Alt", "Alt", () => { mods.set({ ...m, alt: !m.alt }); s.term.focus(); }, m.alt],
    ["←", "Left", arrow("D")], ["↑", "Up", arrow("A")], ["↓", "Down", arrow("B")], ["→", "Right", arrow("C")],
  ];
  return (
    <div className="flex flex-none gap-1.5 overflow-x-auto p-1.5 pointer-fine:hidden" role="toolbar" aria-label="Terminal keys">
      {keys.map(([l, name, run, on]) => <button key={l} type="button" aria-label={name} aria-pressed={on} onPointerDown={(e) => e.preventDefault()} onClick={run} className={cx("btn !h-10 min-w-11 flex-1 !px-2", on && "btn-primary")}>{l}</button>)}
    </div>
  );
}
function InstanceList({ list, open }: { list: Instance[]; open: (i: Instance) => void }) {
  return (
    <GlassCard className="glass-blur hidden w-56 flex-none flex-col overflow-hidden md:flex" role="region" aria-label="Instances">
      <h2 className="px-3.5 pt-3 pb-2 text-[0.93rem]">Instances</h2>
      <div className="flex-1 overflow-y-auto px-1.5 pb-2">{list.map((i) => {
        const run = i.status === "running";
        return <button key={i.id} type="button" onClick={() => (run ? open(i) : startInstance(i, true))} disabled={!run && i.status !== "stopped"} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-fill disabled:opacity-50">
          <OsIcon family={familyOf(i.image_key)} size={18} /><span className="min-w-0 flex-1"><span className="block truncate">{i.name}</span><span className="flex items-center gap-1.5 text-[0.82rem] text-dim"><StatusDot tone={run ? "ok" : i.status === "error" ? "bad" : "muted"} />{run ? "Open new terminal" : i.status === "stopped" ? "Stopped, click to start" : i.status}</span></span></button>;
      })}{!list.length && <p className="px-2 py-3 text-muted">No instances yet.</p>}</div>
    </GlassCard>
  );
}

export default function Workspace() {
  const w = useStore(world), p = usePrefs().term, queue = useStore(pending), { data = [] } = useInstances(), { params } = useRoute();
  const [side, setSide] = useState(true), [focus, setFocus] = useState(false), [find, setFind] = useState(false);
  const tab = w.tabs.find((t) => t.id === w.current), s = tab && sessions.get(tab.active), running = data.filter((i) => i.status === "running");
  const wanted = params.get("open"), asked = useRef(false);

  useEffect(() => { const q = pending.get(); if (q.length) { pending.set([]); q.forEach(newTab); } }, [queue]);
  useEffect(() => {
    const i = data.find((x) => String(x.id) === wanted && x.status === "running");
    if (i && !asked.current) { asked.current = true; history.replaceState(null, "", "#terminals"); newTab(i); }
  }, [wanted, data]);
  useEffect(() => { const f = () => setFind(true); addEventListener("nx-find", f); return () => removeEventListener("nx-find", f); }, []);
  // Full screen uses the page itself so menus and dialogs, which render at the document root, still appear.
  useEffect(() => { const f = () => { if (!document.fullscreenElement) setFocus(false); }; document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  useEffect(() => { document.documentElement.toggleAttribute("data-focus", focus); return () => document.documentElement.removeAttribute("data-focus"); }, [focus]);
  const toggleFocus = () => {
    if (!focus) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen();
    setFocus(!focus);
  };
  const Tool = ({ text, run, children, disabled = !s }: { text: string; run: () => void; children: React.ReactNode; disabled?: boolean }) =>
    <GlassTooltip side="bottom" text={text}><GlassButton variant="ghost" size="sm" icon aria-label={text} disabled={disabled} onClick={run}>{children}</GlassButton></GlassTooltip>;

  return (
    <div className={cx("flex h-full gap-2.5", focus && "fixed inset-0 z-40 bg-bg")}>
      {side && !focus && <InstanceList list={data} open={newTab} />}
      <section className={cx("glass glass-blur flex min-w-0 flex-1 flex-col overflow-hidden", focus && "!rounded-none !border-0")} aria-label="Terminal workspace">
        <div className="flex h-11 flex-none items-center gap-1 border-b border-line px-1.5" data-term-tools>
          {!focus && <span className="hidden md:inline"><Tool text={side ? "Hide instances" : "Show instances"} disabled={false} run={() => setSide(!side)}><PanelLeft size={15} /></Tool></span>}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="group" aria-label="Open terminals">
            {w.tabs.map((t) => {
              const a = sessions.get(t.active), n = leaves(t.tree).length;
              return a && <div key={t.id} className={cx("flex h-8 flex-none items-center rounded-lg pr-1 transition-colors", t.id === w.current ? "bg-fill text-fg" : "text-muted hover:text-fg")}>
                <button type="button" aria-pressed={t.id === w.current} className="flex h-full items-center gap-2 pr-1 pl-2.5" onClick={() => { activate(t.id); a.term.focus(); }}><StatusDot tone={tone[a.state]} /><span className="max-w-36 truncate">{a.inst.name}</span>{n > 1 && <span className="num text-dim">{n}</span>}<span className="sr-only">{stateText[a.state]}</span></button>
                <button type="button" aria-label={`Close ${a.inst.name} terminal`} className="rounded p-1 hover:bg-fill" onClick={() => closeTab(t)}><X size={13} /></button></div>;
            })}
            <GlassDropdown trigger={<GlassButton variant="ghost" size="sm" icon aria-label="New terminal"><Plus size={15} /></GlassButton>}
              actions={running.length ? running.map((i) => ({ label: i.name, icon: <OsIcon family={familyOf(i.image_key)} size={15} />, run: () => newTab(i) })) : [{ label: "No running instances", icon: null, run: () => {}, disabled: true }]} />
          </div>
          <div className="hidden items-center md:flex">
            <Tool text="Split right" run={() => split(tab!, "row")}><Columns2 size={15} /></Tool><Tool text="Split down" run={() => split(tab!, "column")}><Rows2 size={15} /></Tool>
            <Tool text="Find (Ctrl+Shift+F)" run={() => setFind(true)}><Search size={15} /></Tool><Tool text="Open in new window" run={() => window.open(`/app#terminals?open=${s!.inst.id}`, "_blank", "popup,width=1000,height=680")}><ExternalLink size={15} /></Tool>
          </div>
          <Tool text="Copy selection (Ctrl+Shift+C)" run={() => s!.copy()}><Copy size={15} /></Tool><Tool text="Paste (Ctrl+Shift+V)" run={() => s!.paste()}><ClipboardPaste size={15} /></Tool>
          <Tool text="Reconnect" run={() => { s!.connect(); s!.term.focus(); }}><RotateCw size={15} /></Tool>
          <Popover.Root><Popover.Trigger asChild><GlassButton variant="ghost" size="sm" icon aria-label="Terminal appearance"><Settings2 size={15} /></GlassButton></Popover.Trigger>
            <Popover.Portal><Popover.Content align="end" sideOffset={8} className="glass-float anim-pop z-[55] max-h-[76dvh] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto p-4"><h2 className="mb-3">Terminal appearance</h2><AppearanceControls /><p className="mt-3 text-[0.86rem] text-dim">Press Ctrl+Shift+E to move keyboard focus from the terminal to the toolbar.</p></Popover.Content></Popover.Portal></Popover.Root>
          <Tool text={focus ? "Exit full screen" : "Full screen"} disabled={false} run={toggleFocus}>{focus ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</Tool>
        </div>
        {tab && s ? <>
          <div className="term-stage min-h-0 flex-1 p-2" data-wall={p.wallpaper} style={stageStyle(p) as CSSProperties}><Layout key={tab.id} tree={tab.tree} tab={tab} only={typeof tab.tree === "number"} />{find && <Find key={s.id} s={s} close={() => setFind(false)} />}</div>
          <KeyBar s={s} /><StatusBar key={s.id} s={s} />
        </> : (
          <div className="flex flex-1 items-center justify-center"><Empty icon={<SquareTerminal size={30} strokeWidth={1.4} />} title="No open terminals" action={running.length ? <div className="flex flex-wrap justify-center gap-2">{running.map((i) => <GlassButton key={i.id} onClick={() => newTab(i)}><OsIcon family={familyOf(i.image_key)} size={15} />{i.name}</GlassButton>)}</div> : <LinkButton href={data.length ? "#instances" : "#new"}>{data.length ? "View instances" : "Deploy instance"}</LinkButton>}>
            {running.length ? "Open a root shell on a running instance." : data.length ? "Start an instance to open a terminal." : "Deploy an instance to open a terminal."}</Empty></div>
        )}
      </section>
    </div>
  );
}
