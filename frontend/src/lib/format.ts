/** Money arrives as milli-paise (1 INR = 100 000). Small per-minute charges keep 4 decimals. */
export const inr = (mp: number) =>
  (mp < 0 ? "−" : "") + "₹" + Math.abs(mp / 100_000).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(mp) < 100_000 ? 4 : 2 });
export const mem = (m: number) => (m >= 1024 ? `${+(m / 1024).toFixed(1)} GB` : `${m} MB`);
export const cpu = (c: number) => `${+(c / 1000).toFixed(2)} vCPU`;
export const when = (t: number) => new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export function ago(t: number) {
  const s = Math.max(0, Date.now() / 1000 - t);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export function duration(s: number) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = (n: number) => String(n).padStart(2, "0");
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}
export function runway(s: number) {
  const h = s / 3600;
  return h >= 48 ? `${Math.floor(h / 24).toLocaleString()} days` : h >= 1 ? plural(Math.floor(h), "hour") : `${Math.max(1, Math.floor(s / 60))} min`;
}
