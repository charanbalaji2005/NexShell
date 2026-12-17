import { createStore, useStore } from "./store";

export type TermPrefs = {
  theme: string; wallpaper: string; opacity: number; blur: number; radius: number;
  fontSize: number; fontFamily: string; lineHeight: number; cursorStyle: "block" | "underline" | "bar"; cursorBlink: boolean;
  scrollback: number; webgl: boolean;
};
export type Prefs = {
  theme: "system" | "dark" | "light" | "contrast"; reduceTransparency: boolean; reduceMotion: boolean;
  sidebarCollapsed: boolean; instanceView: "table" | "cards"; term: TermPrefs;
};
export const termDefaults: TermPrefs = {
  theme: "midnight", wallpaper: "light", opacity: 55, blur: 24, radius: 12, fontSize: 14, fontFamily: "JetBrains Mono Variable",
  lineHeight: 1.25, cursorStyle: "block", cursorBlink: true, scrollback: 3000, webgl: true,
};
const defaults: Prefs = { theme: "system", reduceTransparency: false, reduceMotion: false, sidebarCollapsed: false, instanceView: "table", term: termDefaults };

function load(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem("nx.prefs") || "{}");
    return { ...defaults, ...p, term: { ...termDefaults, ...p.term } };
  } catch { return defaults; }
}
export const prefs = createStore<Prefs>(load());
export const usePrefs = () => useStore(prefs);
export const setPrefs = (p: Partial<Prefs>) => prefs.set((v) => ({ ...v, ...p }));
export const setTerm = (p: Partial<TermPrefs>) => prefs.set((v) => ({ ...v, term: { ...v.term, ...p } }));

const light = matchMedia("(prefers-color-scheme: light)");
function apply() {
  const p = prefs.get(), d = document.documentElement;
  d.dataset.theme = p.theme === "system" ? (light.matches ? "light" : "dark") : p.theme;
  d.toggleAttribute("data-solid", p.reduceTransparency);
  d.toggleAttribute("data-still", p.reduceMotion);
}
prefs.subscribe(() => {
  apply();
  try { localStorage.setItem("nx.prefs", JSON.stringify(prefs.get())); } catch { /* storage may be blocked */ }
});
light.addEventListener("change", apply);
apply();
