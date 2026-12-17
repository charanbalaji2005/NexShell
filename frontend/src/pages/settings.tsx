import { LogOut } from "lucide-react";
import { signOut } from "../components/shell";
import { GlassButton, KV, Options, PageHead, Panel, Toggle } from "../components/ui";
import { useMe } from "../lib/api";
import { setPrefs, usePrefs } from "../lib/prefs";
import { AppearanceControls } from "../terminal/appearance";

export function Settings() {
  const me = useMe().data!, p = usePrefs();
  return (
    <>
      <PageHead title="Settings" sub="Appearance preferences are saved in this browser." />
      <div className="grid max-w-5xl items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <Panel title="Account" action={<GlassButton size="sm" onClick={signOut}><LogOut size={14} />Sign out</GlassButton>}>
            <dl><KV k="Email"><span className="break-all">{me.email}</span></KV><KV k="Role">{me.is_admin ? "Administrator" : "Customer"}</KV><KV k="Sign-in">Managed by Google</KV><KV k="SSH gateway"><code>{me.ssh.host}:{me.ssh.port}</code></KV></dl>
          </Panel>
          <Panel title="Interface">
            <Options label="Theme" className="mb-3 grid-cols-2" value={p.theme} onChange={(theme) => setPrefs({ theme })} options={[{ value: "system", title: "System" }, { value: "dark", title: "Dark" }, { value: "light", title: "Light" }, { value: "contrast", title: "High contrast" }]} />
            <Toggle label="Reduce transparency" hint="Solid surfaces, easier on older GPUs" checked={p.reduceTransparency} onChange={(reduceTransparency) => setPrefs({ reduceTransparency })} />
            <Toggle label="Reduce motion" checked={p.reduceMotion} onChange={(reduceMotion) => setPrefs({ reduceMotion })} />
          </Panel>
        </div>
        <Panel title="Terminal"><AppearanceControls preview /></Panel>
      </div>
    </>
  );
}
