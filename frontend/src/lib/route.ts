import { useSyncExternalStore } from "react";

const sub = (f: () => void) => { addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); };
export function useRoute() {
  const h = useSyncExternalStore(sub, () => location.hash);
  const [name, query = ""] = h.replace(/^#/, "").split("?");
  return { name: name || "overview", params: new URLSearchParams(query) };
}
export const go = (r: string) => { location.hash = r; };
