import { createStore } from "./store";

export type Notice = { id: number; kind: "ok" | "bad" | "info"; text: string; at: number };
let seq = 0;
export const toasts = createStore<Notice[]>([]);
export const history = createStore<{ items: Notice[]; unread: number }>({ items: [], unread: 0 });

export function notify(text: string, kind: Notice["kind"] = "info") {
  const n = { id: ++seq, kind, text, at: Date.now() / 1000 };
  toasts.set((v) => [...v.slice(-3), n]);
  history.set((h) => ({ items: [n, ...h.items].slice(0, 50), unread: h.unread + 1 }));
  setTimeout(() => dismiss(n.id), kind === "bad" ? 9000 : 4500);
}
export const dismiss = (id: number) => toasts.set((v) => v.filter((x) => x.id !== id));
export const fail = (e: unknown) => notify(e instanceof Error ? e.message : String(e), "bad");
