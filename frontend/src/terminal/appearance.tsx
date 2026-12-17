import type { CSSProperties } from "react";
import { GlassButton, GlassSelect, Slider, Toggle } from "../components/ui";
import { setTerm, termDefaults, usePrefs, type TermPrefs } from "../lib/prefs";
import { FONTS, fontStack, themeOf, THEMES, WALLPAPERS } from "./themes";

export function stageStyle(t: TermPrefs) {
  const th = themeOf(t.theme);
  return { "--tbg": th.bg, "--accent": th.accent, "--topacity": t.opacity / 100, "--tblur": t.blur + "px", "--tradius": t.radius + "px" } as CSSProperties;
}
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

export function AppearanceControls({ preview }: { preview?: boolean }) {
  const t = usePrefs().term, th = themeOf(t.theme).theme;
  return (
    <div>
      {preview && <div className="term-stage mb-4 rounded-[12px] p-3" data-wall={t.wallpaper} style={stageStyle(t)} aria-hidden>
        <div className="term-pane !h-auto p-3.5" style={{ fontFamily: fontStack(t.fontFamily), fontSize: t.fontSize, lineHeight: t.lineHeight, color: th.foreground }}>
          <div className="flex flex-wrap gap-x-3">{(["red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const).map((c) => <span key={c} style={{ color: th[c] }}>{c}</span>)}</div><div>Sample text 0123456789</div></div></div>}
      <div className="grid grid-cols-2 gap-3 pb-2">
        <div><span className="label">Theme</span><GlassSelect label="Terminal theme" value={t.theme} onChange={(theme) => setTerm({ theme })} options={Object.entries(THEMES).map(([value, x]) => ({ value, label: x.name }))} /></div>
        <div><span className="label">Wallpaper</span><GlassSelect label="Wallpaper" value={t.wallpaper} onChange={(wallpaper) => setTerm({ wallpaper })} options={opts(WALLPAPERS)} /></div>
        <div><span className="label">Font</span><GlassSelect label="Font" value={t.fontFamily} onChange={(fontFamily) => setTerm({ fontFamily })} options={opts(FONTS)} /></div>
        <div><span className="label">Cursor</span><GlassSelect label="Cursor" value={t.cursorStyle} onChange={(v) => setTerm({ cursorStyle: v as TermPrefs["cursorStyle"] })} options={opts({ block: "Block", bar: "Bar", underline: "Underline" })} /></div>
      </div>
      <Slider label="Panel opacity" unit="%" min={15} max={100} step={5} value={t.opacity} onChange={(opacity) => setTerm({ opacity })} />
      <Slider label="Background blur" unit=" px" min={0} max={48} step={2} value={t.blur} onChange={(blur) => setTerm({ blur })} />
      <Slider label="Corner radius" unit=" px" min={0} max={20} value={t.radius} onChange={(radius) => setTerm({ radius })} />
      <Slider label="Font size" unit=" px" min={10} max={24} value={t.fontSize} onChange={(fontSize) => setTerm({ fontSize })} />
      <Slider label="Line spacing" min={1} max={1.8} step={0.05} value={t.lineHeight} onChange={(lineHeight) => setTerm({ lineHeight })} />
      <Slider label="Scrollback" unit=" lines" min={500} max={10000} step={500} value={t.scrollback} onChange={(scrollback) => setTerm({ scrollback })} />
      <Toggle label="Blinking cursor" checked={t.cursorBlink} onChange={(cursorBlink) => setTerm({ cursorBlink })} />
      <Toggle label="GPU rendering" hint="WebGL in new terminals. Falls back by itself if unsupported." checked={t.webgl} onChange={(webgl) => setTerm({ webgl })} />
      <GlassButton size="sm" className="mt-2" onClick={() => setTerm(termDefaults)}>Reset to defaults</GlassButton>
    </div>
  );
}
