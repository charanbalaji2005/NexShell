import { QueryClient, useQuery } from "@tanstack/react-query";

export type Gpu = { name?: string; uuid?: string; mem_total_mb?: string; mem_used_mb?: string; util_pct?: string; temp_c?: string; driver?: string };
export type GpuInfo = { available: boolean; gpus: Gpu[] };
export type Me = {
  id: number; email: string; is_admin: boolean; balance_mp: number; unlimited: boolean;
  payments: { razorpay: boolean; stripe: boolean }; ssh: { host: string; port: number };
};
export type Image = { key: string; label: string; family: string; min_mem_mb: number };
export type Capacity = {
  host_mem_mb: number; reserve_mb: number; committed_mem_mb: number; free_mem_mb: number;
  host_cpu_milli: number; committed_cpu_milli: number; free_cpu_milli: number; mem_available_mb: number;
};
export type Catalog = {
  images: Image[]; cpu: number[]; mem: number[]; disk: number[]; arch: string; gpu: GpuInfo; capacity: Capacity;
  prices_paise_hour: { vcpu: number; gb_ram: number; gb_disk: number; platform: number };
};
export type Instance = {
  id: number; user_id: number; name: string; image_key: string; image_label: string; ssh_user: string | null;
  cpu_milli: number; mem_mb: number; disk_gb: number; status: string; status_note: string | null;
  run_mp_hour: number; stop_mp_hour: number; total_mp: number; created_at: number;
  ssh_host: string; ssh_port: number; ssh_command?: string;
};
export type Key = { id: number; name: string; fingerprint: string; created_at: number };
export type Ledger = { id: number; amount_mp: number; kind: string; instance_id: number | null; note: string | null; created_at: number };
export type AdminStats = {
  host: { mem_total_mb: number; mem_available_mb: number; cpus: number; load: number[]; disk_total_mb: number; disk_avail_mb: number; arch: string };
  control_plane: { rss_mb: number; db_bytes: number; active_terminals: number; uptime_s: number; docker: boolean; ledger_mismatches: number };
  capacity: Capacity;
  counts: { users: number; running: number; stopped: number; failed: number; revenue_mp: number; usage_mp: number; balances_mp: number };
  gpu: GpuInfo;
};
export type AdminUser = { id: number; email: string; is_admin: boolean; disabled: boolean; balance_mp: number; created_at: number; instances: number };
export type AdminImage = { key: string; label: string; reference: string; pulled: boolean; pulling: boolean };
export type Audit = { id: number; email: string | null; action: string; detail: string | null; ip: string | null; created_at: number };

/** The server returns at most this many ledger rows, newest first. */
export const LEDGER_LIMIT = 200;

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "X-NexShell": "1" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch("/api" + path, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data: unknown = null;
  try { data = JSON.parse(text); } catch { /* some errors are plain text */ }
  if (!r.ok) {
    if (r.status === 401) qc.setQueryData(["me"], null);
    const msg = (data as { error?: string } | null)?.error || text.slice(0, 200) || r.statusText || "Request failed";
    throw new ApiError(r.status, msg);
  }
  return data as T;
}

export const qc = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: true,
      retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500),
    },
  },
});

export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try { return await api<Me>("/me"); }
      catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; }
    },
    // Metering runs once a minute on the server, so faster polling would show nothing new.
    refetchInterval: 60_000,
  });
export const useCatalog = () => useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("/catalog") });
export const useInstances = () =>
  useQuery({
    queryKey: ["instances"],
    queryFn: () => api<Instance[]>("/instances"),
    refetchInterval: (q) => (q.state.data?.some((i) => i.status === "provisioning") ? 2500 : 60_000),
  });
export const useLedger = () => useQuery({ queryKey: ["ledger"], queryFn: () => api<Ledger[]>("/ledger") });
export const useKeys = () => useQuery({ queryKey: ["keys"], queryFn: () => api<Key[]>("/keys") });
export const useAdmin = <T,>(what: string, enabled = true, refetchInterval?: number | false) =>
  useQuery({ queryKey: ["admin", what], queryFn: () => api<T>("/admin/" + what), enabled, refetchInterval });

export const refresh = (...keys: string[]) => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));

/** Same integer formula as Config::prices_mp in src/config.rs. The server recomputes it on deploy. */
export function price(c: Catalog, cpu: number, mem: number, disk: number) {
  const p = c.prices_paise_hour;
  const stopped = disk * p.gb_disk * 1000;
  const compute = cpu * p.vcpu + Math.floor((mem * p.gb_ram * 1000) / 1024) + p.platform * 1000;
  return { compute, stopped, run: compute + stopped };
}
export const currentRate = (i: Instance) => (i.status === "running" ? i.run_mp_hour : i.status === "stopped" || i.status === "suspended" ? i.stop_mp_hour : 0);
