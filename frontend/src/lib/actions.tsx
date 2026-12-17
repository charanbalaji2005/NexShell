import { KeyRound, Play, Plug, RotateCw, Square, SquareTerminal, Trash2 } from "lucide-react";
import { confirm, type Action } from "../components/ui";
import { api, currentRate, qc, refresh, type Instance, type Me } from "./api";
import { inr } from "./format";
import { fail, notify } from "./notify";
import { passwords } from "./secrets";
import { createStore } from "./store";
import { openTerminal } from "./terminals";

export const busy = createStore<ReadonlySet<number>>(new Set());
/** Which instance the connection dialog shows. `fresh` marks a password that was just issued. */
export const connectTo = createStore<{ id: number; fresh?: "created" | "reset" } | null>(null);

const free = () => !!qc.getQueryData<Me | null>(["me"])?.unlimited;
export const rateText = (mp: number) => (free() ? "No charge" : `${inr(mp)}/hr`);
export const liveRate = (i: Instance) => rateText(currentRate(i));

async function act(i: Instance, work: () => Promise<unknown>, done?: string) {
  busy.set((s) => new Set(s).add(i.id));
  try { await work(); if (done) notify(done, "ok"); return true; }
  catch (e) { fail(e); return false; }
  finally {
    await refresh("instances", "me", "catalog", "ledger");
    busy.set((s) => { const n = new Set(s); n.delete(i.id); return n; });
  }
}
export async function startInstance(i: Instance, ask = false) {
  if (ask && !(await confirm({ title: `Start ${i.name}?`, body: free() ? "Your account is not charged for usage." : `Billing resumes at ${inr(i.run_mp_hour)} per hour while it runs.`, action: "Start instance" }))) return;
  await act(i, () => api(`/instances/${i.id}/start`, "POST"), `${i.name} started`);
}
export async function stopInstance(i: Instance) {
  if (await confirm({ title: `Stop ${i.name}?`, body: `Running processes and open terminals will end. Files in /root are kept${free() ? "." : `, and the disk continues to cost ${inr(i.stop_mp_hour)} per hour.`}`, action: "Stop instance" }))
    await act(i, () => api(`/instances/${i.id}/stop`, "POST"), `${i.name} stopped`);
}
export async function restartInstance(i: Instance) {
  if (await confirm({ title: `Restart ${i.name}?`, body: "Running processes and open terminals will end. Files are kept.", action: "Restart instance" }))
    await act(i, () => api(`/instances/${i.id}/restart`, "POST"), `${i.name} restarted`);
}
export async function resetPassword(i: Instance) {
  if (!(await confirm({ title: `Reset the SSH password for ${i.name}?`, body: "The current password stops working for new connections. SSH keys are not affected.", action: "Reset password" }))) return;
  await act(i, async () => {
    const r = await api<{ password: string }>(`/instances/${i.id}/reset-password`, "POST");
    passwords.set(i.id, r.password);
    connectTo.set({ id: i.id, fresh: "reset" });
  });
}
export async function deleteInstance(i: Instance) {
  if (await confirm({ title: `Delete ${i.name}?`, body: `The instance and its ${i.disk_gb} GB disk are destroyed. This cannot be undone, so copy anything you need first.`, action: "Delete permanently", danger: true, typed: i.name }))
    if (await act(i, () => api(`/instances/${i.id}`, "DELETE"), `${i.name} deleted`)) passwords.delete(i.id);
}

export function instanceActions(i: Instance): Action[] {
  const run = i.status === "running", settled = i.status !== "provisioning", ok = settled && i.status !== "error";
  return [
    { label: "Open terminal", icon: <SquareTerminal size={15} />, run: () => openTerminal(i), disabled: !run },
    { label: "Connection details", icon: <Plug size={15} />, run: () => connectTo.set({ id: i.id }), disabled: !ok },
    "-",
    run ? { label: "Stop", icon: <Square size={15} />, run: () => stopInstance(i) } : { label: "Start", icon: <Play size={15} />, run: () => startInstance(i), disabled: i.status !== "stopped" },
    { label: "Restart", icon: <RotateCw size={15} />, run: () => restartInstance(i), disabled: !run },
    { label: "Reset SSH password", icon: <KeyRound size={15} />, run: () => resetPassword(i), disabled: !ok },
    "-",
    { label: "Delete", icon: <Trash2 size={15} />, run: () => deleteInstance(i), danger: true, disabled: !settled },
  ];
}
