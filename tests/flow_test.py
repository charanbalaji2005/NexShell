import json, time, paramiko, urllib.request, http.cookiejar, io
B="http://localhost:8080/api"
cj = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
def call(path, method="GET", body=None, csrf=True):
    h={"Content-Type":"application/json"}
    if csrf: h["X-NexShell"]="1"
    r = urllib.request.Request(B+path, method=method, headers=h, data=json.dumps(body).encode() if body is not None else None)
    try:
        with op.open(r) as resp: return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as e: b=e.read(); return e.code, (json.loads(b) if b[:1] in (b"{",b"[") else {"error": b.decode()})
print("login ->", call("/auth/login","POST",{"email":"admin@example.com","password":"supersecret123"}))
print("csrf missing ->", call("/instances/1/stop","POST",csrf=False)[0])
k = paramiko.RSAKey.generate(2048)
print("add key ->", call("/keys","POST",{"name":"test","public_key":f"ssh-rsa {k.get_base64()} t@x"}))
print("bad key ->", call("/keys","POST",{"name":"x","public_key":"ssh-rsa garbage"})[0])
c=paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("127.0.0.1",2222,"user1001",pkey=k,allow_agent=False,look_for_keys=False)
i,o,e=c.exec_command("echo persisted-data > /root/persist.txt; echo key-auth-ok"); print(o.read().decode().strip()); c.close()
# a different user's key must not open this instance
k2=paramiko.RSAKey.generate(2048); c=paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
try: c.connect("127.0.0.1",2222,"user1001",pkey=k2,allow_agent=False,look_for_keys=False); print("BAD unknown key accepted")
except paramiko.AuthenticationException: print("unknown key rejected: OK")
print("stop ->", call("/instances/1/stop","POST")[1]["status"])
c=paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("127.0.0.1",2222,"user1001",pkey=k,allow_agent=False,look_for_keys=False)
i,o,e=c.exec_command("true"); print("ssh while stopped:", e.read().decode().strip()[:60], o.channel.recv_exit_status()); c.close()
print("start ->", call("/instances/1/start","POST")[1]["status"])
time.sleep(1)
c=paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("127.0.0.1",2222,"user1001",pkey=k,allow_agent=False,look_for_keys=False)
i,o,e=c.exec_command("cat /root/persist.txt"); print("after restart:", o.read().decode().strip()); c.close()
s,r = call("/auth/password-x","POST"); print("unknown route", s)
st,led = call("/ledger"); print("ledger rows:", [(l["kind"], l["amount_mp"], l["note"]) for l in led][:5])
st,me = call("/me"); print("balance mp:", me["balance_mp"])
# create 2 more, then the 4th must be refused (limit 3)
for n in range(3):
    s,r = call("/instances","POST",{"name":f"x{n}","image":"ubuntu-24.04","cpu_milli":250,"mem_mb":128,"disk_gb":2}); print("create", n, s, r.get("error", r.get("status")))
s,r = call("/instances","POST",{"name":"big","image":"fedora-41","cpu_milli":250,"mem_mb":128,"disk_gb":2}); print("fedora 128MB ->", s, r.get("error"))
st,stats = call("/admin/stats"); print("admin stats:", stats["capacity"]["committed_mem_mb"], stats["control_plane"])
