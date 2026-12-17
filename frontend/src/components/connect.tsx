import { SquareTerminal } from "lucide-react";
import { Tabs } from "radix-ui";
import { useInstances, type Instance } from "../lib/api";
import { connectTo, resetPassword } from "../lib/actions";
import { passwords } from "../lib/secrets";
import { useStore } from "../lib/store";
import { openTerminal } from "../lib/terminals";
import { CopyRow, familyOf, GlassButton, GlassModal, Notice, OsIcon, Status } from "./ui";

const sftpPkg: Record<string, string> = {
  ubuntu: "apt update && apt install -y openssh-sftp-server", debian: "apt update && apt install -y openssh-sftp-server",
  alpine: "apk add openssh-sftp-server", arch: "pacman -Sy --noconfirm openssh", opensuse: "zypper install -y openssh-server",
  fedora: "dnf install -y openssh-server", centos: "dnf install -y openssh-server", rocky: "dnf install -y openssh-server", alma: "dnf install -y openssh-server", oracle: "dnf install -y openssh-server",
};
export const sftpCommand = (i: Instance) => `sftp -P ${i.ssh_port} ${i.ssh_user}@${i.ssh_host}`;
export const sftpInstall = (i: Instance) => sftpPkg[familyOf(i.image_key)];
const sshConfig = (i: Instance) => `Host ${i.name}\n  HostName ${i.ssh_host}\n  Port ${i.ssh_port}\n  User ${i.ssh_user}`;

export function ConnectHost() {
  const target = useStore(connectTo);
  const { data } = useInstances();
  const i = data?.find((x) => x.id === target?.id);
  return target && i ? <ConnectDialog key={`${i.id}${target.fresh}`} i={i} fresh={target.fresh} /> : null;
}
function ConnectDialog({ i, fresh }: { i: Instance; fresh?: "created" | "reset" }) {
  const close = () => connectTo.set(null);
  const pw = passwords.get(i.id), running = i.status === "running";
  return (
    <GlassModal wide open onClose={close}
      title={<span className="flex flex-wrap items-center gap-2.5"><OsIcon family={familyOf(i.image_key)} />{fresh === "created" ? `${i.name} is deploying` : fresh === "reset" ? "New SSH password" : `Connect to ${i.name}`}<Status s={i.status} /></span>}>
      <div className="grid gap-4">
        {i.status === "provisioning" && <Notice tone="warn">Creating the container. The first deployment of a distribution also downloads its image, which can take a few minutes. This updates by itself.</Notice>}
        {i.status === "error" && <Notice tone="bad">Deployment failed. {i.status_note}</Notice>}
        {i.status === "stopped" && <Notice>This instance is stopped. Start it to connect.</Notice>}
        {fresh && pw && <Notice tone="warn">Save this password now. The server keeps only a hash, and it disappears from this page when you reload.</Notice>}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line p-3.5">
          <div><h3>Web terminal</h3><p className="text-muted">A root shell in your browser.</p></div>
          <GlassButton variant="primary" disabled={!running} onClick={() => { close(); openTerminal(i); }}><SquareTerminal size={15} />Open web terminal</GlassButton>
        </div>
        <Tabs.Root defaultValue="ssh">
          <Tabs.List className="seg mb-4 max-w-full overflow-x-auto" aria-label="Connection method">
            {[["ssh", "SSH"], ["sftp", "SFTP"], ["vscode", "VS Code"], ["http", "HTTP"]].map(([v, l]) => <Tabs.Trigger key={v} value={v}>{l}</Tabs.Trigger>)}
          </Tabs.List>
          <Tabs.Content value="ssh" className="grid gap-3.5">
            <CopyRow label="SSH command" value={i.ssh_command ?? ""} />
            <div className="grid gap-3.5 sm:grid-cols-3"><CopyRow label="Hostname" value={i.ssh_host} /><CopyRow label="Port" value={String(i.ssh_port)} /><CopyRow label="Username" value={i.ssh_user ?? ""} /></div>
            {pw ? <CopyRow label="Password" value={pw} secret />
              : <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-muted">Passwords are shown once, when they are issued.</p><GlassButton size="sm" onClick={() => resetPassword(i)}>Reset password</GlassButton></div>}
            <details><summary className="text-muted">How to connect from Windows, macOS or Linux</summary>
              <ul className="mt-2 grid list-disc gap-1.5 pl-5 text-muted">
                <li>Windows 10 and later: open PowerShell or Windows Terminal and paste the command.</li>
                <li>macOS and Linux: open Terminal and paste the command.</li>
                <li>PuTTY: enter the hostname and port above and choose SSH.</li>
                <li>To skip the password, add your public key under <a className="underline" href="#keys" onClick={close}>SSH keys</a>.</li>
                <li>The host key fingerprint is not published by this server. Ask your operator for it if you need to verify the first connection.</li>
              </ul></details>
          </Tabs.Content>
          <Tabs.Content value="sftp" className="grid gap-3.5">
            <CopyRow label="SFTP command" value={sftpCommand(i)} />
            {sftpInstall(i) ? <CopyRow label="Run once inside the instance" value={sftpInstall(i)} /> : <Notice>NixOS images do not include an SFTP server at a path the gateway recognises.</Notice>}
            <p className="text-muted">SFTP uses the same username, password and keys as SSH. FileZilla, WinSCP and Cyberduck work with the same hostname and port.</p>
          </Tabs.Content>
          <Tabs.Content value="vscode" className="grid gap-3.5">
            <Notice tone="warn">VS Code Remote SSH needs TCP forwarding, which this gateway refuses for security. Use the web terminal, or edit files over SFTP.</Notice>
            <CopyRow label="SSH config entry for terminal clients" value={sshConfig(i)} multiline />
          </Tabs.Content>
          <Tabs.Content value="http"><Notice>Public HTTP URLs are not available on this server. Instances have outbound internet access, but no inbound ports are published.</Notice></Tabs.Content>
        </Tabs.Root>
        {fresh && <div className="flex justify-end"><GlassButton onClick={close}>I have saved it</GlassButton></div>}
      </div>
    </GlassModal>
  );
}
