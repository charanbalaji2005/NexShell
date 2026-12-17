import { Download, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { UsageChart } from "../components/charts";
import { useFree } from "../components/shell";
import { btn, cx, Empty, familyOf, Field, GlassButton, GlassInput, GlassModal, GlassSelect, LinkButton, LoadError, Loading, Notice, OsIcon, PageHead, Panel, Skeleton, Stat, StatStrip, Status } from "../components/ui";
import { liveRate } from "../lib/actions";
import { api, currentRate, LEDGER_LIMIT, refresh, useInstances, useLedger, useMe, type Ledger, type Me } from "../lib/api";
import { inr, runway, when } from "../lib/format";
import { fail, notify } from "../lib/notify";
import { useRoute } from "../lib/route";

export function Usage() {
  const ins = useInstances(), led = useLedger(), me = useMe().data!, free = useFree();
  if (ins.isPending) return <Loading />;
  if (ins.isError) return <LoadError error={ins.error} retry={ins.refetch} />;
  const l = ins.data, rate = free ? 0 : l.reduce((a, i) => a + currentRate(i), 0), disk = free ? 0 : l.filter((i) => currentRate(i)).reduce((a, i) => a + i.stop_mp_hour, 0);
  return (
    <>
      <PageHead title="Usage" sub="Running instances are metered every minute and billed per second."><LinkButton href="#billing">Wallet and billing</LinkButton></PageHead>
      <div className="grid gap-4">
        <StatStrip>
          <Stat label="Current rate" value={free ? "No charge" : `${inr(rate)}/hr`} />
          <Stat label="Compute" value={free ? "No charge" : `${inr(rate - disk)}/hr`} sub="CPU, memory, platform" />
          <Stat label="Storage" value={free ? "No charge" : `${inr(disk)}/hr`} />
          <Stat label="Projected, 24 hours" value={free ? "No charge" : inr(rate * 24)} sub="At the current rate" />
          <Stat label="Balance lasts" value={me.unlimited ? "Unlimited" : rate && me.balance_mp > 0 ? runway((me.balance_mp / rate) * 3600) : rate ? "Empty" : "No spending"} />
        </StatStrip>
        <Panel title="Charges over time">{led.isError ? <LoadError error={led.error} retry={led.refetch} /> : led.data ? <UsageChart ledger={led.data} /> : <Skeleton className="h-40" />}</Panel>
        <Panel title="Cost by instance" flush>
          {l.length ? <table className="table min-w-[560px]"><thead><tr><th>Instance</th><th>Status</th><th>Current rate</th><th className="!text-right">Billed in total</th></tr></thead>
            <tbody>{[...l].sort((a, b) => b.total_mp - a.total_mp).map((i) => <tr key={i.id} className="hov"><td><span className="flex items-center gap-2.5"><OsIcon family={familyOf(i.image_key)} size={17} />{i.name}</span></td><td><Status s={i.status} /></td><td className="num">{liveRate(i)}</td><td className="num text-right">{inr(i.total_mp)}</td></tr>)}</tbody></table>
            : <Empty icon={null} title="No instances">Costs appear here once you deploy. Charges from deleted instances stay in your transaction history.</Empty>}
        </Panel>
        <p className="text-dim">GPU usage is not listed because GPUs cannot be attached to instances on this server.</p>
      </div>
    </>
  );
}

const loadScript = (src: string) => new Promise<void>((ok, no) => {
  if (document.querySelector(`script[src="${src}"]`)) return ok();
  const s = Object.assign(document.createElement("script"), { src, onload: () => ok(), onerror: () => { s.remove(); no(new Error("The payment window could not be loaded. Check your connection or content blocker.")); } });
  document.head.append(s);
});
type Order = { order_id: string; amount: number; key_id: string };
declare global { interface Window { Razorpay?: new (o: object) => { open: () => void } } }

function AddFunds({ me, close }: { me: Me; close: () => void }) {
  const [amount, setAmount] = useState("200"), [busy, setBusy] = useState(false);
  const n = Number(amount), ok = Number.isInteger(n) && n >= 10 && n <= 50_000;
  const run = (f: () => Promise<void>) => async () => { setBusy(true); try { await f(); } catch (e) { fail(e); } finally { setBusy(false); } };
  const razorpay = run(async () => {
    const o = await api<Order>("/pay/razorpay/order", "POST", { amount_inr: n });
    await loadScript("https://checkout.razorpay.com/v1/checkout.js");
    close(); // the modal's focus trap would block Razorpay's own window
    new window.Razorpay!({
      key: o.key_id, order_id: o.order_id, amount: o.amount, currency: "INR", name: "NexShell", description: "Compute credits", prefill: { email: me.email }, theme: { color: "#15161a" },
      handler: async (resp: object) => {
        try { await api("/pay/razorpay/verify", "POST", resp); notify("Payment received and credit added", "ok"); } catch (e) { fail(e); }
        refresh("me", "ledger");
      },
    }).open();
  });
  const stripe = run(async () => { location.href = (await api<{ url: string }>("/pay/stripe/checkout", "POST", { amount_inr: n })).url; });
  const any = me.payments.razorpay || me.payments.stripe;
  return (
    <GlassModal open onClose={close} title="Add funds" description={any ? "Credit is added after the payment is verified." : undefined}>
      {!any ? <Notice>Online payments are not configured on this server. Ask the administrator to add credit to your account.</Notice> : (
        <div className="grid gap-4">
          <div className="flex gap-2">{[100, 200, 500, 1000].map((v) => <GlassButton key={v} aria-pressed={n === v} className={cx("flex-1", n === v && "!border-fg")} onClick={() => setAmount(String(v))}>₹{v}</GlassButton>)}</div>
          <Field label="Amount in rupees" hint={ok ? undefined : <span className="text-bad">Enter a whole amount from ₹10 to ₹50,000.</span>}><GlassInput inputMode="numeric" value={amount} aria-invalid={!ok} onChange={(e) => setAmount(e.target.value)} /></Field>
          {me.payments.razorpay && <GlassButton variant="primary" disabled={!ok || busy} onClick={razorpay}>Pay with UPI or card (Razorpay)</GlassButton>}
          {me.payments.stripe && <GlassButton variant={me.payments.razorpay ? undefined : "primary"} disabled={!ok || busy} onClick={stripe}>Pay with card (Stripe)</GlassButton>}
        </div>
      )}
    </GlassModal>
  );
}

const KIND: Record<string, string> = { usage: "Usage", recharge: "Payment", credit: "Credit", adjust: "Adjustment", promo: "Promotion" };
function exportCsv(rows: Ledger[]) {
  // A leading apostrophe stops spreadsheets from running note text as a formula.
  const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) && typeof v === "string" ? "'" + s : s).replace(/"/g, '""')}"`; };
  const csv = [["id", "date", "type", "instance_id", "details", "amount_inr"], ...rows.map((l) => [l.id, new Date(l.created_at * 1000).toISOString(), l.kind, l.instance_id, l.note, l.amount_mp / 100_000])].map((r) => r.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: `nexshell-transactions-${new Date().toISOString().slice(0, 10)}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Billing() {
  const me = useMe().data!, led = useLedger(), ins = useInstances().data ?? [], free = useFree(), { params } = useRoute();
  const [adding, setAdding] = useState(false), [kind, setKind] = useState("all"), [limit, setLimit] = useState(25);
  useEffect(() => { refresh("me", "ledger"); }, []);
  const rate = free ? 0 : ins.reduce((a, i) => a + currentRate(i), 0);
  const rows = (led.data ?? []).filter((l) => kind === "all" || (kind === "usage") === (l.kind === "usage"));
  return (
    <>
      <PageHead title="Wallet and billing"><GlassButton variant="primary" onClick={() => setAdding(true)}><Plus size={15} />Add funds</GlassButton></PageHead>
      <div className="grid gap-4">
        {params.get("paid") === "1" && <Notice tone="ok">Payment submitted. Credit appears once the payment provider confirms it, usually within a few seconds. <button type="button" className="underline" onClick={() => refresh("me", "ledger")}>Refresh</button></Notice>}
        {!me.unlimited && me.balance_mp <= 0 && <Notice tone="warn">Your wallet is empty. Running instances are stopped automatically and their disks are kept.</Notice>}
        <StatStrip>
          <Stat label="Available balance" value={me.unlimited ? "Unlimited" : inr(me.balance_mp)} />
          <Stat label="Hourly spending" value={free ? "No charge" : inr(rate)} />
          <Stat label="Balance lasts" value={me.unlimited ? "Unlimited" : rate && me.balance_mp > 0 ? runway((me.balance_mp / rate) * 3600) : rate ? "Empty" : "No spending"} />
        </StatStrip>
        <p className="text-muted">{me.unlimited ? "Usage on the owner account is not charged. Host capacity limits still apply." : "Your balance is your spending limit: at zero, instances stop automatically and their files are kept. Invoices are not issued by this server, but you can export your transactions."}</p>
        <Panel flush title="Transactions" action={<div className="flex gap-2">
          <GlassSelect className="!h-[1.95rem] !w-40" label="Transaction type" value={kind} onChange={(v) => { setKind(v); setLimit(25); }} options={[{ value: "all", label: "All types" }, { value: "credits", label: "Payments and credits" }, { value: "usage", label: "Usage" }]} />
          <GlassButton size="sm" disabled={!rows.length} onClick={() => exportCsv(rows)}><Download size={14} />CSV</GlassButton></div>}>
          {led.isError ? <LoadError error={led.error} retry={led.refetch} /> : !led.data ? <Skeleton className="m-4 h-40" /> : !rows.length ? <Empty icon={null} title="No transactions">Payments, credits and usage charges appear here.</Empty> : <>
            <table className="table min-w-[560px]"><thead><tr><th>Date</th><th>Type</th><th>Details</th><th className="!text-right">Amount</th></tr></thead>
              <tbody>{rows.slice(0, limit).map((l) => <tr key={l.id}><td className="whitespace-nowrap">{when(l.created_at)}</td><td>{KIND[l.kind] ?? l.kind}</td><td className="text-muted">{l.instance_id ? `${ins.find((i) => i.id === l.instance_id)?.name ?? `Instance ${l.instance_id}`}, ` : ""}{l.note}</td><td className={cx("num text-right whitespace-nowrap", l.amount_mp > 0 && "text-ok")}>{l.amount_mp > 0 && "+"}{inr(l.amount_mp)}</td></tr>)}</tbody></table>
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-dim"><span>{led.data.length >= LEDGER_LIMIT ? `Showing only the latest ${LEDGER_LIMIT} entries the server returns.` : `${rows.length} in total`}</span>{rows.length > limit && <button type="button" className={btn({ size: "sm" })} onClick={() => setLimit(limit + 50)}>Show more</button>}</div>
          </>}
        </Panel>
      </div>
      {adding && <AddFunds me={me} close={() => setAdding(false)} />}
    </>
  );
}
