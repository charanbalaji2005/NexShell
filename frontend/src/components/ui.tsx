import { Check, ChevronDown, Copy, Eye, EyeOff, Search, X } from "lucide-react";
import { Dialog, DropdownMenu, ContextMenu, Select, Switch, Tooltip } from "radix-ui";
import { useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { createStore, useStore } from "../lib/store";
import { dismiss, fail, toasts } from "../lib/notify";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---- surfaces
export const GlassCard = ({ className, glint, ...p }: ComponentProps<"div"> & { glint?: boolean }) => <div className={cx("glass", glint && "glint", className)} {...p} />;
export function Panel({ title, action, children, className, flush }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx("glass min-w-0", className)}>
      <header className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-2"><h2>{title}</h2>{action}</header>
      <div {...(flush ? { className: "overflow-x-auto", tabIndex: 0, role: "group", "aria-label": typeof title === "string" ? title : undefined } : { className: "p-4" })}>{children}</div>
    </section>
  );
}
export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0"><h1>{title}</h1>{sub && <p className="mt-0.5 max-w-[75ch] text-muted">{sub}</p>}</div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

// ---- controls
type Btn = { variant?: "primary" | "ghost" | "danger"; size?: "sm"; icon?: boolean };
export const btn = ({ variant, size, icon }: Btn = {}) => cx("btn", variant && `btn-${variant}`, size && "btn-sm", icon && "btn-icon");
export const GlassButton = ({ variant, size, icon, className, ...p }: ComponentProps<"button"> & Btn) => <button type="button" className={cx(btn({ variant, size, icon }), className)} {...p} />;
export const LinkButton = ({ variant, size, icon, className, ...p }: ComponentProps<"a"> & Btn) => <a className={cx(btn({ variant, size, icon }), className)} {...p} />;
export const GlassInput = ({ className, ...p }: ComponentProps<"input">) => <input className={cx("input", className)} {...p} />;
export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <div><label className="block"><span className="label">{label}</span>{children}</label>{hint && <p className="mt-1.5 text-[0.86rem] text-dim">{hint}</p>}</div>
);
export const SearchBox = ({ className, ...p }: ComponentProps<"input">) => (
  <div className={cx("relative", className)}><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" /><GlassInput type="search" className="pl-9" {...p} /></div>
);
export type Opt = { value: string; label: ReactNode; disabled?: boolean };
export function GlassSelect({ value, onChange, options, label, className }: { value: string; onChange: (v: string) => void; options: Opt[]; label: string; className?: string }) {
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger aria-label={label} className={cx("input flex items-center justify-between gap-2 text-left", className)}>
        <span className="truncate"><Select.Value /></span><ChevronDown size={14} className="flex-none text-dim" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" sideOffset={6} className="glass-float anim-pop z-[80] max-h-[min(22rem,var(--radix-select-content-available-height))] min-w-(--radix-select-trigger-width) overflow-hidden p-1">
          <Select.Viewport>
            {options.map((o) => (
              <Select.Item key={o.value} value={o.value} disabled={o.disabled} className="menu-item justify-between"><Select.ItemText>{o.label}</Select.ItemText><Select.ItemIndicator><Check size={14} /></Select.ItemIndicator></Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-center justify-between gap-4 py-2">
      <span><span className="block">{label}</span>{hint && <span className="block text-[0.86rem] text-dim">{hint}</span>}</span>
      <Switch.Root checked={checked} onCheckedChange={onChange} className="relative h-[22px] w-[38px] flex-none rounded-full border border-line bg-fill transition-colors data-[state=checked]:bg-(--primary)">
        <Switch.Thumb className="block size-4 translate-x-[2px] rounded-full bg-fg transition-transform data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-(--on-primary)" />
      </Switch.Root>
    </label>
  );
}
export function Slider({ label, value, unit = "", onChange, ...p }: { label: string; value: number; unit?: string; onChange: (n: number) => void; min: number; max: number; step?: number }) {
  return (
    <label className="block py-2"><span className="mb-2 flex justify-between"><span>{label}</span><span className="num text-muted">{value}{unit}</span></span>
      <input type="range" className="range" value={value} onChange={(e) => onChange(+e.target.value)} {...p} /></label>
  );
}
/** Radio group with arrow-key support, used for sizes and distributions. */
export function Options<T extends string | number>({ label, value, onChange, options, className }: {
  label: string; value: T; onChange: (v: T) => void; className?: string; options: { value: T; title: ReactNode; sub?: ReactNode; disabled?: boolean }[];
}) {
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const on = options.filter((o) => !o.disabled);
    if (!on.length) return;
    const next = on[(on.findIndex((o) => o.value === value) + d + on.length) % on.length];
    onChange(next.value);
    e.currentTarget.querySelector<HTMLElement>(`[data-v="${CSS.escape(String(next.value))}"]`)?.focus();
  };
  const hasValue = options.some((o) => o.value === value && !o.disabled);
  const first = options.find((o) => !o.disabled)?.value;
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={move} className={cx("grid gap-2", className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" data-v={o.value} aria-checked={o.value === value} disabled={o.disabled}
          tabIndex={o.value === value || (!hasValue && o.value === first) ? 0 : -1} onClick={() => onChange(o.value)} className="option">
          <span className="block font-medium">{o.title}</span>{o.sub && <span className="block text-[0.86rem] text-dim">{o.sub}</span>}
        </button>
      ))}
    </div>
  );
}

// ---- overlays
export function GlassModal({ open, onClose, title, description, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-fade fixed inset-0 z-[60] bg-black/55" />
        <Dialog.Content {...(description ? {} : { "aria-describedby": undefined })} className={cx("glass-float anim-pop !fixed inset-x-3 top-1/2 z-[61] mx-auto flex max-h-[88dvh] -translate-y-1/2 flex-col", wide ? "max-w-[660px]" : "max-w-[440px]")}>
          <header className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
            <div className="min-w-0"><Dialog.Title className="text-[1.15rem]">{title}</Dialog.Title>{description && <Dialog.Description className="mt-1 text-muted">{description}</Dialog.Description>}</div>
            <Dialog.Close className={cx(btn({ variant: "ghost", size: "sm", icon: true }), "-mr-1.5 -mt-1")} aria-label="Close"><X size={16} /></Dialog.Close>
          </header>
          <div className="min-h-0 overflow-y-auto px-5 pb-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export const GlassTooltip = ({ text, children, side }: { text: ReactNode; children: ReactNode; side?: "right" | "top" | "bottom" }) => (
  <Tooltip.Root><Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content side={side} sideOffset={8} className="glass-float anim-fade z-[90] max-w-64 px-2.5 py-1.5 text-[0.86rem]">{text}</Tooltip.Content></Tooltip.Portal></Tooltip.Root>
);
export type Action = { label: string; icon: ReactNode; run: () => void; danger?: boolean; disabled?: boolean } | "-";
const items = (M: typeof DropdownMenu | typeof ContextMenu, actions: Action[]) =>
  actions.map((a, i) => a === "-" ? <M.Separator key={i} className="my-1 h-px bg-line" />
    : <M.Item key={a.label} disabled={a.disabled} onSelect={a.run} className={cx("menu-item", a.danger && "text-bad")}>{a.icon}{a.label}</M.Item>);
const menuCls = "glass-float anim-pop z-[70] min-w-48 p-1";
export const GlassDropdown = ({ trigger, actions }: { trigger: ReactNode; actions: Action[] }) => (
  <DropdownMenu.Root><DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} className={menuCls}>{items(DropdownMenu, actions)}</DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
);
export const GlassContextMenu = ({ children, actions }: { children: ReactNode; actions: Action[] }) => (
  <ContextMenu.Root><ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Content className={menuCls}>{items(ContextMenu, actions)}</ContextMenu.Content></ContextMenu.Portal></ContextMenu.Root>
);

type Confirm = { title: string; body: ReactNode; action: string; danger?: boolean; typed?: string; resolve: (ok: boolean) => void };
const confirmStore = createStore<Confirm | null>(null);
export const confirm = (c: Omit<Confirm, "resolve">) => new Promise<boolean>((resolve) => confirmStore.set({ ...c, resolve }));
export function ConfirmHost() {
  const c = useStore(confirmStore);
  return c ? <ConfirmDialog key={c.title} c={c} /> : null;
}
function ConfirmDialog({ c }: { c: Confirm }) {
  const [typed, setTyped] = useState("");
  const done = (ok: boolean) => { c.resolve(ok); confirmStore.set(null); };
  return (
    <GlassModal open onClose={() => done(false)} title={c.title} description={c.body}>
      <form onSubmit={(e) => { e.preventDefault(); done(true); }}>
        {c.typed && <Field label={`Type ${c.typed} to confirm`}><GlassInput autoFocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>}
        <div className="mt-5 flex justify-end gap-2"><GlassButton onClick={() => done(false)}>Cancel</GlassButton>
          <button type="submit" autoFocus={!c.typed} className={btn({ variant: c.danger ? "danger" : "primary" })} disabled={!!c.typed && typed !== c.typed}>{c.action}</button></div>
      </form>
    </GlassModal>
  );
}
export function Toasts() {
  const list = useStore(toasts);
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-3 bottom-3 left-3 z-[95] flex flex-col items-end gap-2 sm:left-auto sm:w-[360px]">
      {list.map((t) => (
        <div key={t.id} role={t.kind === "bad" ? "alert" : "status"} className="glass-float anim-pop pointer-events-auto flex w-full items-start gap-3 py-3 pr-2 pl-4">
          <StatusDot tone={t.kind === "info" ? "muted" : t.kind} className="mt-[7px]" /><span className="min-w-0 flex-1 break-words">{t.text}</span>
          <GlassButton variant="ghost" size="sm" icon aria-label="Dismiss" className="-my-1" onClick={() => dismiss(t.id)}><X size={14} /></GlassButton>
        </div>
      ))}
    </div>
  );
}

// ---- data display
type Tone = "ok" | "warn" | "bad" | "muted";
const toneBg = { ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", muted: "bg-dim" };
export const StatusDot = ({ tone, className }: { tone: Tone; className?: string }) => <span aria-hidden className={cx("inline-block size-[7px] flex-none rounded-full", toneBg[tone], className)} />;
export const Badge = ({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 rounded-md bg-fill px-2 py-0.5 text-[0.86rem] font-medium whitespace-nowrap"><StatusDot tone={tone} />{children}</span>
);
const statusTone: Record<string, Tone> = { running: "ok", provisioning: "warn", error: "bad", suspended: "warn" };
export const Status = ({ s }: { s: string }) => <Badge tone={statusTone[s] ?? "muted"}>{s[0].toUpperCase() + s.slice(1)}</Badge>;
export const Notice = ({ tone = "muted", children, className }: { tone?: Tone; children: ReactNode; className?: string }) => (
  <div role={tone === "bad" ? "alert" : undefined} className={cx("flex items-start gap-2.5 rounded-[9px] border border-line bg-fill px-3.5 py-2.5", className)}><StatusDot tone={tone} className="mt-[7px]" /><div className="min-w-0">{children}</div></div>
);
export const Empty = ({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col items-center px-6 py-12 text-center"><div className="mb-3 text-dim">{icon}</div><h3>{title}</h3>{children && <div className="mt-1 max-w-[52ch] text-muted">{children}</div>}{action && <div className="mt-4">{action}</div>}</div>
);
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cx("skeleton", className)} />;
export const Loading = () => <div role="status" aria-label="Loading" className="grid gap-4"><Skeleton className="h-9 w-56" /><div className="grid gap-4 sm:grid-cols-3"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div><Skeleton className="h-64" /></div>;
export const LoadError = ({ error, retry }: { error: unknown; retry: () => void }) => (
  <GlassCard><Empty icon={null} title="This page could not be loaded" action={<GlassButton onClick={retry}>Try again</GlassButton>}>{error instanceof Error ? error.message : "Unknown error"}</Empty></GlassCard>
);
export const Stat = ({ label, value, sub, children }: { label: string; value: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <div className="min-w-0 px-4 py-3.5"><div className="text-[0.86rem] text-muted">{label}</div><div className="num mt-0.5 truncate text-[1.36rem] font-semibold">{value}</div>{sub && <div className="text-[0.86rem] text-dim">{sub}</div>}{children}</div>
);
/** Cells share one surface and are separated by hairlines. */
export const StatStrip = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx("glass overflow-hidden", className)}><div className="-mr-px -mb-px grid grid-cols-2 [&>*]:border-r [&>*]:border-b [&>*]:border-line sm:grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">{children}</div></div>
);
export function GlassResourceMeter({ label, used, total, text, tone }: { label: string; used: number; total: number; text: string; tone?: string }) {
  const pct = total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0;
  return (
    <div><div className="mb-1.5 flex justify-between gap-3"><span>{label}</span><span className="num text-muted">{text}</span></div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-valuetext={text} className="h-1.5 overflow-hidden rounded-full bg-fill">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: tone ?? (pct > 90 ? "var(--bad)" : pct > 75 ? "var(--warn)" : "var(--mark)") }} /></div></div>
  );
}
const osColor: Record<string, string> = { ubuntu: "#e95420", debian: "#e8447c", alpine: "#2f86b5", fedora: "#51a2da", centos: "#b487c9", rocky: "#10b981", alma: "#e0832f", oracle: "#d9553f", opensuse: "#73ba25", arch: "#1793d1", nixos: "#6f8fd6", nvidia: "#76b900" };
export const familyOf = (key: string) => key.split("-")[0];
export const OsIcon = ({ family, size = 20 }: { family: string; size?: number }) =>
  <span aria-hidden className="os" style={{ width: size, height: size, "--os": osColor[family] ?? "currentColor", "--os-src": `url(/static/os/${family in osColor ? family : "linux"}.svg)` } as CSSProperties} />;

export async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const t = Object.assign(document.createElement("textarea"), { value: text });
    t.style.cssText = "position:fixed;opacity:0";
    (document.querySelector('[role="dialog"]') ?? document.body).append(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    if (!ok) fail("Copy was blocked by the browser. Select the text and copy it manually.");
    return ok;
  }
}
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, set] = useState(false);
  return (
    <GlassButton variant="ghost" size="sm" icon aria-label={label} title={label} onClick={async () => { if (await copy(text)) { set(true); setTimeout(() => set(false), 1400); } }}>
      {done ? <Check size={14} className="text-ok" /> : <Copy size={14} />}</GlassButton>
  );
}
export function CopyRow({ label, value, secret, multiline }: { label: string; value: string; secret?: boolean; multiline?: boolean }) {
  const [show, set] = useState(!secret);
  return (
    <div><div className="label">{label}</div>
      <div className={cx("flex gap-1 rounded-[9px] border border-line bg-fill py-1 pr-1 pl-3", multiline ? "items-start" : "items-center")}>
        {multiline ? <pre className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-[0.89rem]">{value}</pre>
          : <code className="min-w-0 flex-1 overflow-x-auto py-1 whitespace-nowrap">{show ? value : "•".repeat(16)}</code>}
        {secret && <GlassButton variant="ghost" size="sm" icon aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => set(!show)}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</GlassButton>}
        <CopyButton text={value} label={`Copy ${label.toLowerCase()}`} />
      </div></div>
  );
}
export const KV = ({ k, children }: { k: string; children: ReactNode }) => <div className="flex items-baseline justify-between gap-4 py-1.5"><dt className="text-muted">{k}</dt><dd className="num min-w-0 text-right">{children}</dd></div>;
