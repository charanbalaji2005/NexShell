import React, { useState as use, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import * as D from "@radix-ui/react-dialog";
import {
  LayoutDashboard,
  Plus,
  Server,
  Terminal,
  Cpu,
  Gpu,
  Layers,
  Network,
  HardDrive,
  KeyRound,
  ChartColumn,
  Wallet,
  Settings,
  Shield,
  Search,
  Bell,
  PanelLeft,
  Sun,
  X,
  Copy,
  ArrowUpRight,
  Folder,
  Receipt,
  Box,
  ChevronDown,
} from "lucide-react";
import { Brand } from "./main";
import {
  S,
  T,
  api,
  inr,
  priceMp,
  memLabel,
  cpuLabel,
  toast,
  newView,
  keysView,
  billingView,
  accountView,
  adminView,
  instanceAction,
  openTerminal,
  layoutPanes,
} from "./workflows";
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const sections: Record<string, [string, string, typeof Cpu][]> = {
  Workspace: [
    ["overview", "Overview", LayoutDashboard],
    ["new", "Deploy instance", Plus],
    ["instances", "My instances", Server],
    ["terminals", "Terminals", Terminal],
  ],
  Compute: [
    ["cpu", "CPU cloud", Cpu],
    ["gpu", "GPU cloud", Gpu],
    ["cuda", "CUDA environments", Box],
    ["templates", "Templates", Layers],
  ],
  Infrastructure: [
    ["volumes", "Network volumes", HardDrive],
    ["network", "Networking", Network],
    ["keys", "SSH keys", KeyRound],
    ["files", "File manager", Folder],
  ],
  Account: [
    ["usage", "Usage", ChartColumn],
    ["wallet", "Wallet", Wallet],
    ["billing", "Billing", Receipt],
    ["account", "Settings", Settings],
    ["admin", "Administration", Shield],
  ],
};
const flows: Record<string, () => Promise<void>> = {
  new: newView,
  keys: keysView,
  billing: billingView,
  wallet: billingView,
  account: async () => accountView(),
  admin: adminView,
};
const hash = () => location.hash.slice(1).split("?")[0] || "overview";
function Dialog({ title, close, children }: any) {
  return (
    <D.Root open onOpenChange={close}>
      <D.Portal>
        <D.Overlay className="shade" />
        <D.Content className="popup" aria-describedby={undefined}>
          <D.Title>{title}</D.Title>
          <D.Close aria-label="Close" className="close">
            <X size={16} />
          </D.Close>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
function Legacy({ route }: { route: string }) {
  useEffect(() => {
    flows[route]().catch((e) => toast(e.message, "bad"));
  }, [route]);
  return <div id="legacy" />;
}
function Catalog({ c, free, route }: any) {
  const [q, set] = use(""),
    [cpu, C] = use(250),
    [mem, M] = use(256),
    [disk, B] = use(2),
    [sort, sortBy] = use("Name"),
    [ready, R] = use(false);
  const rows = c.images
    .filter((i: any) => i.label.toLowerCase().includes(q.toLowerCase()))
    .map((i: any) => {
      const ram = Math.max(i.min_mem_mb, mem),
        price = free ? 0 : priceMp(c, cpu, ram, disk);
      return {
        ...i,
        ram,
        price,
        ok: c.capacity.free_mem_mb >= ram && c.capacity.free_cpu_milli >= cpu,
      };
    })
    .filter((i: any) => !ready || i.ok)
    .sort((a: any, b: any) =>
      sort === "Price"
        ? a.price - b.price
        : sort === "Memory"
          ? b.ram - a.ram
          : sort === "Availability"
            ? Number(b.ok) - Number(a.ok)
            : a.label.localeCompare(b.label),
    );
  return (
    <>
      <div className="row">
        {["cpu", "gpu", "templates"].map((k, i) => (
          <a
            key={k}
            className={"btn " + (route === k ? "primary" : "")}
            href={"#" + k}
          >
            {["CPU cloud", "GPU cloud", "Templates"][i]}
          </a>
        ))}
      </div>
      {["gpu", "cuda"].includes(route) ? (
        <article className="card">
          <Gpu />
          <h3>GPU allocation unavailable</h3>CUDA and GPU deployments are
          unavailable on this host.
        </article>
      ) : (
        <>
          <div className="filters">
            <input
              placeholder="Search Linux images"
              value={q}
              onChange={(e) => set(e.target.value)}
            />
            {[
              [c.cpu, cpu, C, cpuLabel],
              [c.mem, mem, M, memLabel],
              [c.disk, disk, B, (n: number) => n + " GB disk"],
            ].map(([opts, v, setter, label]: any, i) => (
              <select
                key={i}
                aria-label={["CPU", "RAM", "Disk"][i]}
                value={v}
                onChange={(e) => setter(+e.target.value)}
              >
                {opts.map((n: number) => (
                  <option key={n} value={n}>
                    {label(n)}
                  </option>
                ))}
              </select>
            ))}
            <select aria-label="Sort" onChange={(e) => sortBy(e.target.value)}>
              {["Name", "Price", "Memory", "Availability"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button onClick={() => R(!ready)}>
              {ready ? "Available only" : "All images"}
            </button>
          </div>
          <div className="tiles">
            {rows.map((i: any) => (
              <article className="card" key={i.key}>
                <div className="row">
                  <Layers />
                  <b>{i.label}</b>
                </div>
                <p>{c.arch} · SSH + Web terminal</p>
                <p>
                  {cpuLabel(cpu)} · {memLabel(i.ram)} RAM · {disk} GB
                </p>
                <div className="between">
                  <strong>{inr(i.price)}/hr</strong>
                  <button
                    disabled={!i.ok}
                    onClick={() => {
                      (S as any).pick = {
                        image: i.key,
                        cpu,
                        mem: i.ram,
                        disk,
                        name: "",
                      };
                      location.hash = "new";
                    }}
                  >
                    {i.ok ? "Configure →" : "Unavailable"}
                  </button>
                </div>
              </article>
            ))}
          </div>
          {!rows.length && <p>No matching images</p>}
        </>
      )}
    </>
  );
}
function Console() {
  const [route, setRoute] = use(hash),
    [drawer, toggle] = use(false),
    [query, setQuery] = use(""),
    [popup, show] = use<any>(null),
    [list, setList] = use(false),
    [notes, note] = use<string[]>([]);
  const [period, setPeriod] = use(30);
  const [theme, setTheme] = use(localStorage.theme || "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.theme = theme;
  }, [theme]);
  useEffect(() => {
    const nav = () => {
      if (hash() === "login" && !S.me) client.setQueryData(["me"], null);
      setRoute(hash());
      toggle(false);
      setQuery("");
      show(null);
      client.invalidateQueries();
    };
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show("Find");
      }
    };
    const notice = (e: any) => note((n) => [e.detail, ...n].slice(0, 20));
    window.addEventListener("hashchange", nav);
    window.addEventListener("nx-refresh", nav);
    window.addEventListener("keydown", key);
    window.addEventListener("nx-notice", notice);
  }, []);
  const me = useQuery({ queryKey: ["me"], queryFn: () => api("/me") });
  const user = me.data;
  const instances = useQuery({
    queryKey: ["instances"],
    enabled: !!user,
    queryFn: () => api("/instances"),
    refetchInterval: (q) =>
      q.state.data?.some((i: any) => i.status === "provisioning")
        ? 3500
        : false,
  });
  const cat = useQuery({
    queryKey: ["catalog"],
    enabled: !!user,
    queryFn: () => api("/catalog"),
  });
  const ledger = useQuery({
    queryKey: ["ledger"],
    enabled: !!user && ["overview", "usage"].includes(route),
    queryFn: () => api("/ledger"),
  });
  if (me.isPending) return <div className="loading">Loading workspace…</div>;
  if (!user)
    return (
      <div className="signin">
        <div className="card">
          <Brand />
          <h1>Cloud console</h1>
          <p>
            {location.search.includes("error")
              ? "Sign-in was cancelled or failed. Please try again."
              : "Sign in to deploy and manage your Linux workspaces."}
          </p>
          <a href="/api/auth/google" className="blue">
            Continue with Google <ArrowUpRight size={18} />
          </a>
          <a href="/">← Back to NexShell</a>
        </div>
      </div>
    );
  const all: any[] = instances.data || [],
    c = cat.data,
    free = user.unlimited,
    bal = free ? "Unlimited" : inr(user.balance_mp);
  Object.assign(S, { me: user, instances: all, route });
  const nav = Object.values(sections)
    .flat()
    .filter(([k]) => k !== "admin" || user.is_admin);
  const title = nav.find(([k]) => route === k)?.[1] || "Overview";
  const running = all.filter((i) => i.status === "running");
  const rate = (i: any) =>
    free
      ? 0
      : i.status === "running"
        ? i.run_mp_hour
        : i.status === "stopped"
          ? i.stop_mp_hour
          : 0;
  const hourly = all.reduce((a, i) => a + rate(i), 0);
  const matches = all.filter((i) =>
    i.name.toLowerCase().includes(query.toLowerCase()),
  );
  const close = () => {
    show(null);
    setQuery("");
  };
  const copy = (value: string) => (
    <button
      onClick={() =>
        navigator.clipboard.writeText(value).then(() => toast("Copied", "ok"))
      }
    >
      <Copy size={15} />
      Copy
    </button>
  );
  const actions = (i: any) => (
    <div className="row">
      {i.status === "running" && (
        <button className="primary" onClick={() => show(i)}>
          Connect
        </button>
      )}
      {(i.status === "running"
        ? ["stop", "restart"]
        : i.status === "stopped"
          ? ["start"]
          : []
      )
        .concat(i.status === "provisioning" ? [] : ["terminate"])
        .map((k) => (
          <button
            key={k}
            onClick={async (e) => {
              const btn = e.currentTarget;
              try {
                await instanceAction(k, i.id, btn);
              } finally {
                btn.disabled = false;
              }
            }}
          >
            {k === "terminate" ? "Delete" : k}
          </button>
        ))}
    </div>
  );
  const cards = (arr: any[]) =>
    arr.length ? (
      <div className={list ? "list" : "tiles"}>
        {arr.map((i) => (
          <article key={i.id} className="card">
            <div>
              <div className="between">
                <b>
                  {i.name} · #{i.id}
                </b>
                <span className={"pill " + i.status}>{i.status}</span>
              </div>
              <p>
                {i.image_label} · {inr(rate(i))}/hr
              </p>
              <p>
                {cpuLabel(i.cpu_milli)} · {memLabel(i.mem_mb)} · {i.disk_gb} GB
              </p>
              {i.status_note && <p>{i.status_note}</p>}
              {i.status === "stopped" && (
                <p>Storage charges continue while stopped.</p>
              )}
              <details>
                <summary>Details</summary>
                <p>
                  Created {new Date(i.created_at * 1000).toLocaleString()} ·
                  Spent {inr(i.total_mp)}
                </p>
                <code>{i.ssh_command}</code>
              </details>
            </div>
            {actions(i)}
          </article>
        ))}
      </div>
    ) : (
      <div className="card empty">
        <Server />
        <h3>{query ? "No matches" : "No instances here yet"}</h3>
        <a href="#cpu">Browse Linux images →</a>
      </div>
    );
  const recent = (ledger.data || []).filter(
    (l: any) => l.created_at >= Date.now() / 1000 - period * 86400,
  );
  const spent = recent
    .filter((l: any) => l.kind === "usage")
    .reduce((a: number, l: any) => a - l.amount_mp, 0);
  const storage = free
    ? 0
    : all
        .filter((i) => ["running", "stopped"].includes(i.status))
        .reduce((a, i) => a + i.stop_mp_hour, 0);
  const usage = (
    <>
      <div className="stats">
        {[
          ["Wallet", bal],
          ["Hourly cost", inr(hourly)],
          ["Running", running.length],
          ["Stopped", all.filter((i) => i.status === "stopped").length],
        ].map(([k, v]) => (
          <div className="card" key={k}>
            <span>{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <div className="tiles">
        {[
          ["CPU", "cpu_milli", cpuLabel, c?.capacity.free_cpu_milli],
          ["Memory", "mem_mb", memLabel, c?.capacity.free_mem_mb],
        ].map(([label, key, fmt, left]: any) => {
          const n = running.reduce((a, i) => a + i[key], 0);
          return (
            <div key={key} className="card">
              <b>{label} allocated</b>
              <p>
                {fmt(n)} assigned ·{" "}
                {left != null
                  ? fmt(left) + " free on host"
                  : "Capacity unavailable"}
              </p>
              <progress max={n + left || 1} value={n} />
            </div>
          );
        })}
      </div>
      <div className="between">
        <h3>Recent activity</h3>
        <select
          style={{ width: "auto" }}
          value={period}
          onChange={(e) => setPeriod(+e.target.value)}
        >
          {[1, 7, 30].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? "Last 24 hours" : n + " days"}
            </option>
          ))}
        </select>
      </div>
      <p>
        Compute {inr(hourly - storage)}/hr · Storage {inr(storage)}/hr · Usage
        in returned transactions {inr(spent)}
      </p>
      {ledger.error ? (
        "Usage unavailable"
      ) : recent.length ? (
        recent.slice(0, route === "usage" ? 60 : 4).map((l: any, j: number) => (
          <div key={j} className="between entry">
            {new Date(l.created_at * 1000).toLocaleString()} · {l.kind}
            <b>{inr(l.amount_mp)}</b>
          </div>
        ))
      ) : (
        <p>No transactions yet.</p>
      )}
    </>
  );
  function page() {
    if (flows[route] && (route !== "admin" || user.is_admin))
      return <Legacy key={route} route={route} />;
    if (instances.error || cat.error)
      return (
        <button onClick={() => client.invalidateQueries()}>
          Unable to load resources · Retry
        </button>
      );
    if (!c || instances.isPending)
      return <div className="loading">Loading infrastructure…</div>;
    switch (route) {
      case "cpu":
      case "templates":
      case "gpu":
      case "cuda":
        return <Catalog c={c} free={free} route={route} />;
      case "instances":
        return (
          <>
            <div className="filters">
              <input
                placeholder="Search instances"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button onClick={() => setList(!list)}>
                {list ? "Card view" : "List view"}
              </button>
            </div>
            {cards(matches)}
          </>
        );
      case "terminals":
        return (
          <>
            {T.tabs.length > 0 && (
              <button
                onClick={() => {
                  document.getElementById("termdock")!.style.display = "flex";
                  layoutPanes();
                }}
              >
                Resume {T.tabs.length} open tabs
              </button>
            )}
            <h3>Running instances</h3>
            {cards(running)}
          </>
        );
      case "volumes":
      case "network":
        return (
          <>
            <p>
              {route === "network"
                ? "Application port mapping is unavailable. Use the SSH gateway below."
                : "Persistent /root volumes stay attached while stopped. Independent resizing and attachment are unavailable."}
            </p>
            {all.map((i) => (
              <div key={i.id} className="card">
                <b>{i.name}</b>
                <p>
                  {route === "network"
                    ? i.ssh_command
                    : i.disk_gb +
                      " GB · " +
                      i.status +
                      " · " +
                      inr(free ? 0 : i.stop_mp_hour * 720) +
                      " / 30 days storage"}
                </p>
              </div>
            ))}
            {!all.length && "No attached instances"}
          </>
        );
      case "files":
        return (
          <div className="card">
            File management is available inside your Linux shell. A graphical
            file manager is unavailable.{" "}
            <a href="#terminals">Open terminals →</a>
          </div>
        );
      case "usage":
        return usage;
      default:
        return (
          <>
            {usage}
            <div className="between">
              <h3>Recent instances</h3>
              <a href="#instances">View all →</a>
            </div>
            {cards(all.slice(0, 3))}
            <h3>Quick deploy</h3>
            <div className="row">
              {c.images.slice(0, 4).map((i: any) => (
                <button
                  key={i.key}
                  onClick={() => {
                    (S as any).pick = {
                      image: i.key,
                      cpu: 250,
                      mem: 256,
                      disk: 2,
                      name: "",
                    };
                    location.hash = "new";
                  }}
                >
                  {i.label} ↗
                </button>
              ))}
            </div>
          </>
        );
    }
  }
  return (
    <div className={"workspace " + (drawer ? "toggle" : "")}>
      <aside>
        <Brand />
        <a href="#account" className="profile">
          {user.email}
        </a>
        {Object.entries(sections).map(([group, items]) => (
          <div key={group}>
            <small>{group}</small>
            {items
              .filter((x) => nav.includes(x))
              .map(([k, label, I]) => (
                <a
                  key={k}
                  className={route === k ? "chosen" : ""}
                  href={"#" + k}
                  onClick={() => {
                    if (matchMedia("(max-width:900px)").matches) toggle(false);
                  }}
                >
                  <I size={16} />
                  {label}
                </a>
              ))}
          </div>
        ))}
        <a href="#billing" className="profile">
          <Wallet size={16} />
          {bal}
        </a>
      </aside>
      <div className="desk">
        <header>
          <button aria-label="Toggle sidebar" onClick={() => toggle(!drawer)}>
            <PanelLeft size={17} />
          </button>
          <span>{title}</span>
          <button onClick={() => show("Find")}>
            <Search size={16} /> Ctrl K
          </button>
          <button
            aria-label="Theme"
            onClick={() =>
              setTheme(
                theme === "dark"
                  ? "light"
                  : theme === "light"
                    ? "contrast"
                    : "dark",
              )
            }
          >
            <Sun size={17} />
          </button>
          <button
            aria-label="Notifications"
            onClick={() => show("Notifications")}
          >
            <Bell size={17} />
          </button>
        </header>
        <main>
          {!flows[route] && (
            <div className="head">
              <h2>{title}</h2>
              <a className="btn primary" href="#new">
                + Deploy
              </a>
            </div>
          )}
          {page()}
        </main>
      </div>
      {popup && (
        <Dialog
          title={typeof popup === "string" ? popup : "Connect to " + popup.name}
          close={close}
        >
          {popup === "Find" ? (
            <>
              <input
                autoFocus
                placeholder="Find pages or instances"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {nav
                .filter((x) => x[1].toLowerCase().includes(query.toLowerCase()))
                .map(([k, v]) => (
                  <a key={k} href={"#" + k} onClick={close}>
                    {v}
                  </a>
                ))}
              {matches.map((i) => (
                <a key={i.id} href="#instances" onClick={close}>
                  {i.name}
                </a>
              ))}
            </>
          ) : popup === "Notifications" ? (
            notes.length ? (
              notes.map((n, i) => <p key={i}>{n}</p>)
            ) : (
              "No new notifications"
            )
          ) : (
            <>
              <button
                className="primary"
                onClick={() => {
                  openTerminal(popup);
                  close();
                }}
              >
                Open web terminal
              </button>
              <h3>SSH over TCP</h3>
              <code>{popup.ssh_command}</code>
              {copy(popup.ssh_command)}
              <p>
                {popup.ssh_user} · {popup.ssh_host} · Port {popup.ssh_port}
              </p>
              <p>
                Use this command with VS Code Remote SSH on a compatible image.
                The initial password is shown only during deployment.
              </p>
              <button
                onClick={(e) => {
                  if (confirm("Replace the current SSH password?")) {
                    instanceAction("reset-password", popup.id, e.currentTarget);
                    close();
                  }
                }}
              >
                Reset SSH password
              </button>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
export function start() {
  createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={client}>
      <Console />
    </QueryClientProvider>,
  );
}
