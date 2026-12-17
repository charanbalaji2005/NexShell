import { Bell, LogOut, Menu, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Sun, Contrast } from "lucide-react";
import { Dialog, Popover } from "radix-ui";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { api, currentRate, qc, useInstances, useMe, type Me } from "../lib/api";
import { ago, inr } from "../lib/format";
import { fail, history } from "../lib/notify";
import { setPrefs, usePrefs, type Prefs } from "../lib/prefs";
import { go, useRoute } from "../lib/route";
import { useStore } from "../lib/store";
import { openCount } from "../lib/terminals";
import { ADMIN, NAV, type NavItem } from "./nav";
import { btn, cx, GlassButton, GlassDropdown, GlassTooltip, LinkButton, StatusDot } from "./ui";

const Palette = lazy(() => import("./palette"));

export const Brand = ({ compact }: { compact?: boolean }) => (
  <a href="/" className="flex items-center gap-2.5 font-semibold" aria-label="NexShell home"><img src="/static/favicon.svg" width={26} height={26} alt="" />{!compact && <span className="text-[1.07rem] tracking-tight">NexShell</span>}</a>
);
export async function signOut() {
  try { await api("/auth/logout", "POST"); qc.clear(); location.href = "/"; } catch (e) { fail(e); }
}

function NavLink({ item: [route, label, Icon], compact, badge }: { item: NavItem; compact: boolean; badge?: number }) {
  const on = useRoute().name === route;
  const link = (
    <a href={"#" + route} aria-current={on ? "page" : undefined} aria-label={label}
      className={cx("relative flex h-[2.15rem] items-center gap-3 rounded-lg px-2.5 transition-colors", compact && "justify-center", on ? "bg-fill font-medium text-fg" : "text-muted hover:bg-fill hover:text-fg")}>
      <Icon size={16} strokeWidth={1.75} className="flex-none" />{!compact && <span className="flex-1 truncate">{label}</span>}
      {!!badge && <span className={cx("num rounded-full bg-fg px-1.5 text-[0.75rem] leading-[1.15rem] font-semibold text-bg", compact && "absolute -top-0.5 -right-0.5")}>{badge}</span>}
    </a>
  );
  return compact ? <GlassTooltip side="right" text={label}>{link}</GlassTooltip> : link;
}
function SideContent({ me, compact, footer }: { me: Me; compact: boolean; footer?: ReactNode }) {
  const open = useStore(openCount);
  const { data } = useInstances();
  const rate = me.unlimited ? 0 : (data ?? []).reduce((a, i) => a + currentRate(i), 0);
  const groups = me.is_admin ? [...NAV.slice(0, 3), [NAV[3][0], [...NAV[3][1], ADMIN]] as (typeof NAV)[number]] : NAV;
  return (
    <>
      <div className={cx("flex h-14 flex-none items-center", compact ? "justify-center" : "px-4")}><Brand compact={compact} /></div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-2.5 pb-3">
        {groups.map(([name, items]) => (
          <div key={name} className="mb-3">
            {compact ? <div className="mx-2 mb-2 h-px bg-line" /> : <div className="px-2.5 pb-1 text-[0.82rem] text-dim">{name}</div>}
            <div className="grid gap-px">{items.map((i) => <NavLink key={i[0]} item={i} compact={compact} badge={i[0] === "terminals" ? open : undefined} />)}</div>
          </div>
        ))}
      </nav>
      {!compact && (
        <a href="#billing" className="glint glass mx-2.5 mb-2.5 block !rounded-[10px] px-3 py-2.5">
          <div className="text-[0.86rem] text-muted">Wallet balance</div>
          <div className="num text-[1.15rem] font-semibold">{me.unlimited ? "Unlimited" : inr(me.balance_mp)}</div>
          {!me.unlimited && <div className="num text-[0.86rem] text-dim">{rate ? `Spending ${inr(rate)}/hr` : "No current spending"}</div>}
        </a>
      )}
      <div className={cx("flex items-center gap-2 border-t border-line p-2.5", compact && "flex-col")}>
        <GlassDropdown trigger={
          <button type="button" aria-label="Account menu" className={cx("flex min-w-0 items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-fill", !compact && "flex-1")}>
            <span className="flex size-7 flex-none items-center justify-center rounded-full bg-fg text-[0.86rem] font-semibold text-bg">{me.email[0]?.toUpperCase()}</span>
            {!compact && <span className="min-w-0"><span className="block truncate text-[0.89rem]">{me.email}</span><span className="block text-[0.82rem] text-dim">{me.is_admin ? "Administrator" : "Personal workspace"}</span></span>}
          </button>}
          actions={[{ label: "Settings", icon: <Settings size={15} />, run: () => go("account") }, "-", { label: "Sign out", icon: <LogOut size={15} />, run: signOut }]} />
        {footer}
      </div>
    </>
  );
}

const THEMES: [Prefs["theme"], string, ReactNode][] = [["system", "System", <Monitor size={15} />], ["dark", "Dark", <Moon size={15} />], ["light", "Light", <Sun size={15} />], ["contrast", "High contrast", <Contrast size={15} />]];

function Notifications() {
  const h = useStore(history);
  return (
    <Popover.Root onOpenChange={(o) => o && history.set((v) => ({ ...v, unread: 0 }))}>
      <Popover.Trigger className={cx(btn({ variant: "ghost", icon: true }), "relative")} aria-label={`Notifications${h.unread ? `, ${h.unread} unread` : ""}`}>
        <Bell size={16} />{h.unread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-warn" />}
      </Popover.Trigger>
      <Popover.Portal><Popover.Content align="end" sideOffset={8} className="glass-float anim-pop z-[70] w-[min(22rem,calc(100vw-1.5rem))]">
        <h2 className="border-b border-line px-4 py-3">Notifications</h2>
        <div className="max-h-96 overflow-y-auto">
          {h.items.map((n) => <div key={n.id} className="flex gap-3 border-b border-line px-4 py-2.5 last:border-0"><StatusDot tone={n.kind === "info" ? "muted" : n.kind} className="mt-[7px]" /><div className="min-w-0"><div className="break-words">{n.text}</div><div className="text-[0.82rem] text-dim">{ago(n.at)}</div></div></div>)}
          {!h.items.length && <p className="px-4 py-8 text-center text-muted">Nothing has happened since you opened this page.</p>}
        </div>
      </Popover.Content></Popover.Portal>
    </Popover.Root>
  );
}

export function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const p = usePrefs(), { name } = useRoute();
  const [drawer, setDrawer] = useState(false), [palette, setPalette] = useState(false);
  const compact = p.sidebarCollapsed, full = name === "terminals";
  useEffect(() => setDrawer(false), [name]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey)) return;
      // Ctrl+K deletes to end of line in a shell, so a focused terminal keeps it. Cmd+K and Ctrl+Shift+K still work there.
      if (!e.metaKey && !e.shiftKey && (e.target as Element).closest?.(".xterm")) return;
      e.preventDefault();
      setPalette((v) => !v);
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, []);
  const label = [...NAV.flatMap((g) => g[1]), ADMIN].find((i) => i[0] === name)?.[1] ?? "Overview";
  useEffect(() => { document.title = `${label} · NexShell`; }, [label]);
  return (
    <div className="flex h-dvh overflow-hidden" data-shell>
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[99] focus:rounded-lg focus:bg-fg focus:px-3 focus:py-2 focus:text-bg">Skip to content</a>
      <aside data-chrome className={cx("glass glass-blur my-2.5 ml-2.5 hidden flex-none flex-col overflow-hidden transition-[width] duration-200 lg:flex", compact ? "w-[62px]" : "w-[232px]")}>
        <SideContent me={me} compact={compact} footer={
          <GlassButton variant="ghost" size="sm" icon aria-label={compact ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setPrefs({ sidebarCollapsed: !compact })}>{compact ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}</GlassButton>} />
      </aside>
      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal><Dialog.Overlay className="anim-fade fixed inset-0 z-50 bg-black/55 lg:hidden" />
          <Dialog.Content aria-describedby={undefined} className="glass-float anim-drawer !fixed inset-y-2 left-2 z-50 flex w-[260px] flex-col overflow-hidden lg:hidden"><Dialog.Title className="sr-only">Navigation</Dialog.Title><SideContent me={me} compact={false} /></Dialog.Content></Dialog.Portal>
      </Dialog.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <header data-chrome className="glass glass-blur z-20 m-2.5 mb-0 flex h-12 flex-none items-center gap-1.5 pr-1.5 pl-2 lg:pl-4">
          <GlassButton variant="ghost" icon className="lg:hidden" aria-label="Open navigation" onClick={() => setDrawer(true)}><Menu size={17} /></GlassButton>
          <span className="truncate font-medium">{label}</span>
          <div className="flex-1" />
          <GlassButton variant="ghost" className="text-muted" aria-label="Search and commands" onClick={() => setPalette(true)}><Search size={15} /><span className="hidden md:inline">Search</span><kbd className="hidden rounded border border-line px-1.5 font-sans text-[0.79rem] md:inline">Ctrl K</kbd></GlassButton>
          <GlassDropdown trigger={<GlassButton variant="ghost" icon aria-label="Theme">{THEMES.find((t) => t[0] === p.theme)?.[2]}</GlassButton>} actions={THEMES.map(([theme, l, icon]) => ({ label: l, icon, run: () => setPrefs({ theme }) }))} />
          <Notifications />
          <LinkButton size="sm" href="#new" className="ml-1" aria-label="Deploy instance"><Plus size={15} /><span className="hidden sm:inline">Deploy</span></LinkButton>
        </header>
        <main id="main" tabIndex={-1} className={cx("min-h-0 flex-1 outline-none", full ? "p-2.5" : "overflow-y-auto px-4 pt-6 pb-16 lg:px-6")}>
          {full ? children : <div className="mx-auto max-w-[1500px]">{children}</div>}
        </main>
      </div>
      {palette && <Suspense><Palette me={me} close={() => setPalette(false)} /></Suspense>}
    </div>
  );
}
export const useFree = () => !!useMe().data?.unlimited;
