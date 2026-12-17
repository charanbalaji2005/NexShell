import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { copy } from "../components/ui";
import type { Instance } from "../lib/api";
import { notify } from "../lib/notify";
import { prefs } from "../lib/prefs";
import { createStore } from "../lib/store";
import { openCount } from "../lib/terminals";
import { fontStack, themeOf } from "./themes";

export type State = "connecting" | "open" | "closed";
export type Split = { dir: "row" | "column"; ratio: number; a: Tree; b: Tree };
export type Tree = number | Split;
export type Tab = { id: number; tree: Tree; active: number };
type World = { tabs: Tab[]; current: number | null; rev: number };

/** Sessions live outside React, so moving between pages or splitting panes never drops a shell. */
export const world = createStore<World>({ tabs: [], current: null, rev: 0 });
export const sessions = new Map<number, Session>();
export const mods = createStore({ ctrl: false, alt: false });
const bump = () => world.set((w) => ({ ...w, rev: w.rev + 1 }));
let seq = 0;

function options() {
  const t = prefs.get().term;
  return { fontSize: t.fontSize, fontFamily: fontStack(t.fontFamily), lineHeight: t.lineHeight, cursorStyle: t.cursorStyle, cursorBlink: t.cursorBlink, scrollback: t.scrollback, theme: themeOf(t.theme).theme };
}
/** Applies the on-screen Ctrl/Alt keys to the next key press. */
function modify(d: string) {
  const m = mods.get();
  if (!m.ctrl && !m.alt) return d;
  if (m.ctrl && d.length === 1) { const c = d.toUpperCase().charCodeAt(0); if (c >= 63 && c <= 95) d = String.fromCharCode(c === 63 ? 127 : c & 31); else if (d === " ") d = "\0"; }
  if (m.alt) d = "\x1b" + d;
  mods.set({ ctrl: false, alt: false });
  return d;
}

export class Session {
  id = ++seq;
  el = document.createElement("div");
  term = new Terminal({ ...options(), allowTransparency: true, allowProposedApi: true, macOptionIsMeta: true, rightClickSelectsWord: false });
  fitter = new FitAddon();
  search = new SearchAddon();
  state: State = "connecting";
  since = 0;
  private ws?: WebSocket;
  private retry?: ReturnType<typeof setTimeout>;
  private opened = false;
  private dead = false;

  constructor(public inst: Instance) {
    this.term.loadAddon(this.fitter);
    this.term.loadAddon(this.search);
    this.term.loadAddon(new WebLinksAddon((_, uri) => window.open(uri, "_blank", "noopener,noreferrer")));
    this.term.onData((d) => {
      if (this.state === "closed") { if (d === "\r") this.connect(); return; }
      this.send({ t: "i", d: modify(d) });
    });
    this.term.onResize(({ cols, rows }) => this.send({ t: "r", c: cols, r: rows }));
    this.term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || !e.ctrlKey || !e.shiftKey) return true;
      const f = { KeyC: () => this.copy(), KeyV: () => this.paste(), KeyF: () => dispatchEvent(new Event("nx-find")), KeyE: () => document.querySelector<HTMLElement>("[data-term-tools] button")?.focus() }[e.code];
      if (!f) return true;
      e.preventDefault();
      f();
      return false;
    });
    sessions.set(this.id, this);
  }
  /** Called each time a pane shows this session. */
  attach(host: HTMLElement) {
    host.append(this.el);
    if (!this.opened) {
      this.opened = true;
      this.term.open(this.el);
      if (prefs.get().term.webgl) this.webgl();
      this.fit();
      this.connect();
    }
  }
  private async webgl() {
    try {
      const { WebglAddon } = await import("@xterm/addon-webgl");
      if (this.dead) return;
      const gl = new WebglAddon();
      gl.onContextLoss(() => gl.dispose()); // xterm falls back to its DOM renderer
      this.term.loadAddon(gl);
    } catch { /* DOM renderer stays active */ }
  }
  fit() { if (this.el.offsetWidth > 40 && this.el.offsetHeight > 40) try { this.fitter.fit(); } catch { /* not measurable yet */ } }
  private send(m: object) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  input(d: string) { this.send({ t: "i", d: modify(d) }); this.term.focus(); }
  private set(s: State) {
    this.state = s;
    openCount.set([...sessions.values()].filter((x) => x.state === "open").length);
    bump();
  }
  connect(attempt = 0) {
    clearTimeout(this.retry);
    this.ws?.close();
    this.set("connecting");
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/instances/${this.inst.id}/terminal?cols=${this.term.cols}&rows=${this.term.rows}`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    let ok = false;
    ws.onopen = () => {
      ok = true;
      this.since = Date.now();
      this.set("open");
      this.send({ t: "r", c: this.term.cols, r: this.term.rows });
    };
    ws.onmessage = (e) => this.term.write(typeof e.data === "string" ? e.data : new Uint8Array(e.data));
    ws.onclose = () => {
      if (this.dead || this.ws !== ws) return;
      if (!ok && attempt < 1) { this.retry = setTimeout(() => this.connect(attempt + 1), 1500); return; }
      this.term.write(ok ? "\r\n\x1b[90m[disconnected, press Enter to reconnect]\x1b[0m\r\n"
        : "\r\n\x1b[90m[could not connect. The instance may be stopped, or you may have reached the open terminal limit. Press Enter to retry]\x1b[0m\r\n");
      this.set("closed");
    };
  }
  async copy() {
    const s = this.term.getSelection();
    if (!s) return notify("Select text in the terminal first");
    if (await copy(s)) notify("Copied", "ok");
    this.term.focus();
  }
  async paste() {
    try { this.term.paste(await navigator.clipboard.readText()); this.term.focus(); }
    catch { notify("The browser blocked clipboard access. Use your keyboard or the browser's paste menu.", "bad"); }
  }
  dispose() {
    this.dead = true;
    clearTimeout(this.retry);
    this.ws?.close();
    this.term.dispose();
    this.el.remove();
    sessions.delete(this.id);
    openCount.set([...sessions.values()].filter((x) => x.state === "open").length);
  }
}
let last = prefs.get().term;
prefs.subscribe(() => {
  const t = prefs.get().term;
  if (t === last) return;
  last = t;
  for (const s of sessions.values()) { Object.assign(s.term.options, options()); s.fit(); }
});

// ---- layout
export const leaves = (t: Tree): number[] => (typeof t === "number" ? [t] : [...leaves(t.a), ...leaves(t.b)]);
const replace = (t: Tree, id: number, f: () => Tree): Tree => (typeof t === "number" ? (t === id ? f() : t) : { ...t, a: replace(t.a, id, f), b: replace(t.b, id, f) });
const without = (t: Tree, id: number): Tree | null => {
  if (typeof t === "number") return t === id ? null : t;
  const a = without(t.a, id), b = without(t.b, id);
  return a === null ? b : b === null ? a : { ...t, a, b };
};
const editTab = (id: number, f: (t: Tab) => Tab) => world.set((w) => ({ ...w, tabs: w.tabs.map((t) => (t.id === id ? f(t) : t)) }));

export function newTab(i: Instance) {
  const s = new Session(i);
  world.set((w) => ({ ...w, tabs: [...w.tabs, { id: s.id, tree: s.id, active: s.id }], current: s.id }));
}
export function split(tab: Tab, dir: Split["dir"]) {
  const from = sessions.get(tab.active);
  if (!from) return;
  const s = new Session(from.inst);
  editTab(tab.id, (t) => ({ ...t, active: s.id, tree: replace(t.tree, t.active, () => ({ dir, ratio: 0.5, a: t.active, b: s.id })) }));
}
export const setRatio = (tab: number, node: Split, ratio: number) => {
  const go = (t: Tree): Tree => (typeof t === "number" ? t : t === node ? { ...t, ratio } : { ...t, a: go(t.a), b: go(t.b) });
  editTab(tab, (t) => ({ ...t, tree: go(t.tree) }));
};
export const activate = (tab: number, pane?: number) => {
  world.set((w) => ({ ...w, current: tab, tabs: pane ? w.tabs.map((t) => (t.id === tab && t.active !== pane ? { ...t, active: pane } : t)) : w.tabs }));
};
export function closePane(tab: Tab, id: number) {
  sessions.get(id)?.dispose();
  const tree = without(tab.tree, id);
  world.set((w) => {
    if (tree !== null) return { ...w, tabs: w.tabs.map((t) => (t.id === tab.id ? { ...t, tree, active: t.active === id ? leaves(tree)[0] : t.active } : t)) };
    const tabs = w.tabs.filter((t) => t.id !== tab.id), at = w.tabs.findIndex((t) => t.id === tab.id);
    return { ...w, tabs, current: w.current === tab.id ? (tabs[Math.min(at, tabs.length - 1)]?.id ?? null) : w.current };
  });
}
export const closeTab = (tab: Tab) => leaves(tab.tree).forEach((id) => closePane(world.get().tabs.find((t) => t.id === tab.id)!, id));
