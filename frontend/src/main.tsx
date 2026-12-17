import { QueryClientProvider } from "@tanstack/react-query";
import { Tooltip } from "radix-ui";
import { Component, lazy, StrictMode, Suspense, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./lib/prefs";
import "./styles.css";
import { ConnectHost } from "./components/connect";
import { Brand, Shell } from "./components/shell";
import { ConfirmHost, GlassCard, LoadError, Loading, Notice, Toasts } from "./components/ui";
import { qc, useMe } from "./lib/api";
import { go, useRoute } from "./lib/route";
import { Billing, Usage } from "./pages/billing";
import { Deploy } from "./pages/deploy";
import { Files, GpuCloud, Keys, Volumes } from "./pages/infra";
import { Instances } from "./pages/instances";
import { CpuCloud, Templates } from "./pages/market";
import { Overview } from "./pages/overview";
import { Settings } from "./pages/settings";

const Terminals = lazy(() => import("./terminal/workspace"));
const Networking = lazy(() => import("./pages/network"));
const Admin = lazy(() => import("./pages/admin"));

const PAGES: Record<string, () => ReactNode> = {
  overview: Overview, new: Deploy, instances: Instances, cpu: CpuCloud, gpu: GpuCloud, templates: Templates, volumes: Volumes,
  network: () => <Networking />, keys: Keys, files: Files, usage: Usage, billing: Billing, account: Settings, terminals: () => <Terminals />, admin: () => <Admin />,
};

function SignIn() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-5">
      <div className="w-full max-w-[380px]">
        <div className="mb-6 flex justify-center"><Brand /></div>
        <GlassCard className="p-6 text-center">
          <h1>Sign in to NexShell</h1><p className="mt-1 text-muted">Use your Google account to manage your Linux instances.</p>
          {new URLSearchParams(location.search).has("error") && <Notice tone="bad" className="mt-4 text-left">Google sign-in failed or was cancelled. Please try again.</Notice>}
          <a href="/api/auth/google" className="btn btn-primary mt-5 !h-11 w-full">Continue with Google</a>
        </GlassCard>
      </div>
    </div>
  );
}
class Boundary extends Component<{ children: ReactNode }, { e: unknown }> {
  state = { e: null };
  static getDerivedStateFromError(e: unknown) { return { e }; }
  render() { return this.state.e ? <LoadError error={this.state.e} retry={() => location.reload()} /> : this.props.children; }
}
function App() {
  const me = useMe(), { name } = useRoute();
  const auth = name === "login" || name === "register";
  useEffect(() => { if (me.data && auth) go("overview"); }, [me.data, auth]);
  if (me.isPending) return null;
  if (me.isError) return <div className="mx-auto max-w-lg p-6"><LoadError error={me.error} retry={() => me.refetch()} /></div>;
  if (!me.data) return <SignIn />;
  const Page = (Object.hasOwn(PAGES, name) && (name !== "admin" || me.data.is_admin) ? PAGES[name] : Overview) as () => ReactNode;
  return <><Shell me={me.data}><Boundary key={name}><Suspense fallback={<Loading />}><Page /></Suspense></Boundary></Shell><ConnectHost /></>;
}

// Pointer lighting writes CSS variables at most once per frame; CSS does the rest.
if (matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) {
  let frame = 0;
  addEventListener("pointermove", (e) => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (document.documentElement.hasAttribute("data-still")) return;
      const bg = document.getElementById("backdrop");
      bg?.style.setProperty("--px", e.clientX + "px");
      bg?.style.setProperty("--py", e.clientY + "px");
      const card = (e.target as Element).closest?.<HTMLElement>(".glint");
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", e.clientX - r.left + "px");
        card.style.setProperty("--my", e.clientY - r.top + "px");
      }
    });
  }, { passive: true });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><QueryClientProvider client={qc}><Tooltip.Provider delayDuration={250}>
    <div id="backdrop" className="backdrop" /><App /><ConfirmHost /><Toasts />
  </Tooltip.Provider></QueryClientProvider></StrictMode>,
);
