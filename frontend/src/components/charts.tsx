import { useState } from "react";
import { LEDGER_LIMIT, type Ledger } from "../lib/api";
import { inr, when } from "../lib/format";

const STEPS = [300, 900, 3600, 6 * 3600, 86400, 7 * 86400];

/** Buckets real ledger charges. The server only returns recent rows, so the covered window is always stated. */
export function bucketUsage(ledger: Ledger[]) {
  const rows = ledger.filter((l) => l.kind === "usage");
  if (!rows.length) return null;
  const truncated = ledger.length >= LEDGER_LIMIT;
  const from = Math.min(...rows.map((r) => r.created_at)), to = Math.max(...rows.map((r) => r.created_at));
  const step = STEPS.find((s) => (to - from) / s <= 30) ?? STEPS[STEPS.length - 1];
  const tz = new Date().getTimezoneOffset() * 60;
  const start = Math.floor((from - tz) / step) * step + tz;
  const buckets = Array.from({ length: Math.floor((to - start) / step) + 1 }, (_, i) => ({ t: start + i * step, mp: 0 }));
  for (const r of rows) buckets[Math.floor((r.created_at - start) / step)].mp -= r.amount_mp;
  return { buckets, step, truncated, from, total: rows.reduce((a, r) => a - r.amount_mp, 0) };
}
const stepName = (s: number) => (s < 3600 ? `${s / 60} minutes` : s === 3600 ? "hour" : s < 86400 ? `${s / 3600} hours` : s === 86400 ? "day" : "week");

export function UsageChart({ ledger }: { ledger: Ledger[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const d = bucketUsage(ledger);
  if (!d) return <p className="py-8 text-center text-muted">No usage has been billed yet.</p>;
  const max = Math.max(...d.buckets.map((b) => b.mp), 1);
  const label = (t: number) => (d.step >= 86400 ? new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : new Date(t * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }));
  const h = hover === null ? null : d.buckets[hover];
  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="num"><span className="text-[1.15rem] font-semibold">{inr(h ? h.mp : d.total)}</span> <span className="text-muted">{h ? when(h.t) : `since ${when(d.from)}`}</span></span>
        <span className="text-[0.86rem] text-dim">Charges per {stepName(d.step)}{d.truncated && `, latest ${LEDGER_LIMIT} ledger entries only`}</span>
      </figcaption>
      <div className="relative h-36 border-b border-line" onMouseLeave={() => setHover(null)}>
        <span className="num absolute -top-2 right-0 text-[0.79rem] text-dim">{inr(max)}</span>
        <div className="flex h-full items-end gap-[2px]">
          {d.buckets.map((b, i) => (
            <div key={b.t} onMouseEnter={() => setHover(i)} className="flex h-full min-w-0 flex-1 items-end justify-center">
              <div className="w-full max-w-6 rounded-t-[4px]" style={{ height: b.mp ? `max(2px, ${(b.mp / max) * 88}%)` : 0, background: "var(--mark)", opacity: hover === null || hover === i ? 1 : 0.45 }} />
            </div>
          ))}
        </div>
      </div>
      <div className="num mt-1.5 flex justify-between text-[0.79rem] text-dim"><span>{label(d.buckets[0].t)}</span>{d.buckets.length > 1 && <span>{label(d.buckets[d.buckets.length - 1].t)}</span>}</div>
      <details className="mt-2"><summary className="text-[0.86rem] text-muted">View as table</summary>
        <div className="mt-2 max-h-52 overflow-y-auto"><table className="table"><thead><tr><th>Starting</th><th className="!text-right">Charged</th></tr></thead>
          <tbody>{d.buckets.filter((b) => b.mp).map((b) => <tr key={b.t}><td>{when(b.t)}</td><td className="num text-right">{inr(b.mp)}</td></tr>)}</tbody></table></div></details>
    </figure>
  );
}
