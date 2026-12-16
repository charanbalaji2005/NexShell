import { chromium } from "playwright";
import express from "express";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const server = express();
server.use(
  "/static",
  express.static("../web"),
  express.static("../web/vendor"),
);
server.get("/app", (_, res) => res.sendFile(resolve("../web/app.html")));
server.get("/", (_, res) => res.sendFile(resolve("../web/index.html")));
const srv = server.listen(0, "127.0.0.1");
await new Promise((r) => srv.once("listening", r));
const url = "http://127.0.0.1:" + srv.address().port;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  let login = false,
    created = false,
    connected = false;
  const instance = {
    id: 7,
    name: "test-shell",
    status: "running",
    image_label: "Alpine",
    cpu_milli: 250,
    mem_mb: 256,
    disk_gb: 2,
    ssh_host: "example.invalid",
    ssh_port: 2222,
    ssh_command: "ssh -p 2222 test@example.invalid",
    ssh_user: "test",
  };
  await page.routeWebSocket("**/api/instances/7/terminal*", (ws) => {
    connected = true;
    ws.send("integration test shell");
  });
  await page.route("**/api/**", (r) => {
    const key = r.request().url().split("/").pop();
    if (key === "instances" && r.request().method() === "POST") {
      assert.equal(r.request().postDataJSON().name, "test-shell");
      created = true;
      return r.fulfill({
        json: { ...instance, initial_password: "test-only" },
      });
    }
    const data = {
      me: { email: "layout@example.invalid", balance_mp: 1000000 },
      catalog: {
        images: [{ key: "alpine-3.20", label: "Alpine 3.20", min_mem_mb: 128 }],
        cpu: [250, 500],
        mem: [256, 512],
        disk: [2, 5],
        prices_paise_hour: { platform: 5, vcpu: 100, gb_ram: 50, gb_disk: 1 },
        capacity: { free_mem_mb: 512, free_cpu_milli: 500 },
        arch: "x86_64",
        gpu: { available: false },
      },
      instances: created ? [instance] : [],
      ledger: [],
    };
    return r.fulfill({ status: login ? 200 : 401, json: data[key] || [] });
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, selector, name] of [
      ["/", ".hero", "home"],
      ["/app#login", ".signin", "login"],
      ["/app#overview", ".stats", "overview"],
      ["/app#cpu", ".filters", "compute"],
      ["/app#new", "#deploy", "deploy"],
    ]) {
      login = !["home", "login"].includes(name);
      await page.goto(url + path);
      await page.reload();
      await page.waitForSelector(selector, { timeout: 8500 });
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      console.log(name, width, overflow);
      if (overflow > 1) errors.push(name + width);
      await page.screenshot({ path: "../target/" + name + width + ".png" });
    }
  }
  page.setDefaultTimeout(6000);
  await page.fill("#iname", "test-shell");
  await page.click("#deploy");
  await page.click("#showsecret");
  assert.equal(await page.textContent("#sshsecret"), "test-only");
  await page.click("#cdone");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("Open web terminal").click();
  await page.waitForSelector(".pane.show .xterm");
  await page.waitForTimeout(600);
  assert(connected);
  console.log(
    "Deployment form, credential reveal and WebSocket initialization passed",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  srv.close();
}
