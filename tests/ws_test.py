import asyncio, json, websockets, http.cookiejar
jar = http.cookiejar.MozillaCookieJar()
tok = [l.split("\t")[-1].strip() for l in open("/tmp/cj") if "nx_session" in l][0]
async def main():
    # bad origin must be refused
    try:
        async with websockets.connect("ws://127.0.0.1:8080/api/instances/1/terminal", additional_headers={"Cookie": "nx_session="+tok, "Origin":"https://evil.example"}) as w:
            print("BAD: evil origin accepted")
    except Exception as e: print("evil origin refused:", str(e)[:40])
    async with websockets.connect("ws://localhost:8080/api/instances/1/terminal?cols=90&rows=20",
            additional_headers={"Cookie": "nx_session="+tok, "Origin":"http://localhost:8080"}) as w:
        await w.send(json.dumps({"t":"i","d":"stty size; echo WS-$((6*7))\r"}))
        buf=""
        for _ in range(20):
            try: m = await asyncio.wait_for(w.recv(), 2)
            except asyncio.TimeoutError: break
            buf += m.decode() if isinstance(m,bytes) else m
            if "WS-42" in buf.split("echo")[-1]: break
        print("ws terminal:", "20 90" in buf, "WS-42" in buf)
        await w.send(json.dumps({"t":"r","c":120,"r":40}))
        await w.send(json.dumps({"t":"i","d":"stty size\r"}))
        buf=""
        for _ in range(10):
            try: m = await asyncio.wait_for(w.recv(), 2)
            except asyncio.TimeoutError: break
            buf += m.decode() if isinstance(m,bytes) else m
            if "40 120" in buf: break
        print("resize:", "40 120" in buf)
asyncio.run(main())
