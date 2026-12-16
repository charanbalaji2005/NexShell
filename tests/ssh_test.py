import json, sys, time, paramiko
pw = json.load(open("/tmp/inst.json"))["initial_password"]
c = paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
# wrong password first
try:
    c.connect("127.0.0.1", 2222, "user1001", "wrongpassword", allow_agent=False, look_for_keys=False); print("BAD: wrong pw accepted")
except paramiko.AuthenticationException: print("wrong password rejected: OK")
c = paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("127.0.0.1", 2222, "user1001", pw, allow_agent=False, look_for_keys=False)
print("host key:", c.get_transport().get_remote_server_key().get_name())
i,o,e = c.exec_command("echo hello-from-$(hostname); id -u; cat /etc/os-release | head -1; echo err >&2; exit 7")
print("exec stdout:", o.read().decode().strip().replace("\n"," | ")); print("exec stderr:", e.read().decode().strip(), "exit:", o.channel.recv_exit_status())
i,o,e = c.exec_command("cat > /root/up.txt && wc -c < /root/up.txt 2>/dev/null || cat /root/up.txt")
i.write("data-through-stdin\n"); i.channel.shutdown_write(); print("stdin pipe:", o.read().decode().strip(), "exit", o.channel.recv_exit_status())
ch = c.invoke_shell(term="xterm", width=100, height=30)
time.sleep(1); ch.send("stty size; echo PTY-OK; exit\n"); time.sleep(1.5)
out = b""
while ch.recv_ready(): out += ch.recv(65536)
print("shell:", [l for l in out.decode(errors="replace").splitlines() if "PTY-OK" in l or "30 100" in l][:3])
# port forwarding must be refused
try:
    c.get_transport().open_channel("direct-tcpip", ("169.254.169.254", 80), ("127.0.0.1", 0)); print("BAD: forwarding allowed")
except Exception as ex: print("direct-tcpip refused: OK")
c.close()
