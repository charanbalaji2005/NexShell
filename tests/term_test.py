import json, urllib.request, http.cookiejar, subprocess
B="http://localhost:8080/api"; cj=http.cookiejar.CookieJar(); op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
def call(p,m="GET",b=None):
    r=urllib.request.Request(B+p,method=m,headers={"Content-Type":"application/json","X-NexShell":"1"},data=json.dumps(b).encode() if b is not None else None)
    try:
        with op.open(r) as x: return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())
call("/auth/login","POST",{"email":"admin@example.com","password":"supersecret123"})
print("delete #3 ->", call("/instances/3","DELETE"))
print("docker after:", subprocess.run(["docker","ps","-a","--format","{{.Names}}"],capture_output=True,text=True).stdout.split(), subprocess.run(["docker","volume","ls","-q"],capture_output=True,text=True).stdout.split())
print("admission ->", call("/instances","POST",{"name":"big","image":"ubuntu-24.04","cpu_milli":250,"mem_mb":512,"disk_gb":2}))
