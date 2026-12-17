import type { ITheme } from "@xterm/xterm";

type T = { name: string; bg: string; accent: string; theme: ITheme };
const ansi = (c: string[]): ITheme => Object.fromEntries(["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"].map((k, i) => [k, c[i]]));
const base = ["#3a3d46", "#ff7a7c", "#86efac", "#facc15", "#93c5fd", "#d8b4fe", "#8be4ee", "#dcdde2", "#8a8d98", "#ff9b9c", "#b1f7c8", "#fde26b", "#bddcff", "#e8d2ff", "#b5f0f6", "#ffffff"];
const dark = (name: string, bg: string, accent: string, fg = "#f5f5f5", cursor = "#ffffff", colors = base): T =>
  ({ name, bg, accent, theme: { background: "#00000000", foreground: fg, cursor, cursorAccent: "#111111", selectionBackground: "#4a4d5a", ...ansi(colors) } });
const tint = (over: Record<number, string>) => base.map((c, i) => over[i] ?? c);

/** Selection colors are opaque: xterm blends translucent ones against its transparent background, which turns them black.
    bg and accent are "r, g, b" for the glass panel and the light behind it. */
export const THEMES: Record<string, T> = {
  midnight: dark("Liquid Midnight", "12, 14, 22", "128, 146, 190"),
  frosted: { name: "Frosted White", bg: "240, 242, 246", accent: "168, 178, 198", theme: { background: "#00000000", foreground: "#1b1d24", cursor: "#1b1d24", cursorAccent: "#ffffff", selectionBackground: "#c3cad9",
    ...ansi(["#1b1d24", "#a8201a", "#17632f", "#735000", "#1c4fa3", "#7a2f96", "#0d5f6b", "#4b4e59", "#5a5d69", "#b3261e", "#1a6b34", "#7a5600", "#2358b3", "#8436a1", "#0f6673", "#30323b"]) } },
  obsidian: dark("Obsidian Glass", "5, 5, 6", "92, 96, 106"),
  mono: dark("Monochrome", "14, 14, 15", "150, 150, 154", "#ececee", "#ffffff", ["#3c3c40", "#c9c9cd", "#e2e2e5", "#d6d6da", "#bcbcc1", "#cfcfd3", "#dadadd", "#ececee", "#8e8e94", "#d8d8dc", "#f0f0f2", "#e4e4e7", "#cacace", "#dddde0", "#e8e8ea", "#ffffff"]),
  ubuntu: dark("Ubuntu Glass", "44, 10, 33", "190, 84, 60", "#ffffff", "#ffffff", tint({ 2: "#9be05a", 4: "#8fb8ef", 10: "#b6f07e" })),
  fedora: dark("Fedora Glass", "11, 24, 42", "81, 162, 218", "#eef5fb", "#8cc8f0", tint({ 4: "#82c0f2" })),
  arch: dark("Arch Glass", "10, 20, 26", "23, 147, 209", "#e6f1f6", "#4fc0f0", tint({ 4: "#63c1ee", 6: "#7fdfe8" })),
  nvidia: dark("NVIDIA CUDA Glass", "8, 11, 6", "104, 158, 12", "#eef2ea", "#8fd118", tint({ 2: "#9be022", 10: "#c0f26a" })),
  green: dark("Classic Terminal Green", "3, 12, 6", "32, 120, 62", "#57f287", "#57f287", tint({ 2: "#57f287", 7: "#a5f7bf", 10: "#9dffbf" })),
};
export const WALLPAPERS: Record<string, string> = { light: "Soft light", horizon: "Horizon", contour: "Contour", none: "None" };
export const FONTS: Record<string, string> = { "JetBrains Mono Variable": "JetBrains Mono", "Fira Code": "Fira Code", "Cascadia Code": "Cascadia Code", Menlo: "Menlo", Consolas: "Consolas", monospace: "System monospace" };
export const fontStack = (f: string) => (f === "monospace" ? "ui-monospace, monospace" : `"${f}", "JetBrains Mono Variable", ui-monospace, monospace`);
export const themeOf = (k: string) => THEMES[k] ?? THEMES.midnight;
