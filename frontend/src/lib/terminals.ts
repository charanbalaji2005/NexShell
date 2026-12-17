import type { Instance } from "./api";
import { go } from "./route";
import { createStore } from "./store";

/** Kept free of xterm imports so the rest of the console stays small. */
export const openCount = createStore(0);
export const pending = createStore<Instance[]>([]);
export function openTerminal(i: Instance) {
  pending.set((p) => [...p, i]);
  go("terminals");
}
