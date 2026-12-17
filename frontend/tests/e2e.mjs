// End-to-end check against a real NexShell server with Docker. It deploys, uses and deletes a container.
//   NX_URL=http://localhost:8080 NX_SESSION=<nx_session cookie> [NX_ADMIN_SESSION=…] [NX_SHOTS=dir] npm run e2e
import { AxeBuilder } from "@axe-core/playwright";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = process.env.NX_URL ?? "http://localhost:8080", shots = process.env.NX_SHOTS;
assert(process.env.NX_SESSION, "set NX_SESSION to a signed-in test user's nx_session cookie");
const browser = await chromium.launch(process.env.NX_CHANNEL ? { channel: process.env.NX_CHANNEL } : {});
const problems = [];
async function session(token, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", ...opts });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
  if (token) await ctx.addCookies([{ name: "nx_session", value: token, url }]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && !/401/.test(m.text()) && problems.push("console: " + m.text()));
  return page;
}
const go = async (p, hash) => { await p.goto(`${url}/app#${hash}`); await p.locator("main h1, [data-term-tools]").first().waitFor(); await p.waitForTimeout(350); };
const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
async function check(p, name) {
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 1) problems.push(`${name}: page scrolls sideways by ${over}px`);
  const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  for (const v of r.violations) problems.push(`${name}: ${v.id} (${v.nodes.length}) ${v.nodes[0].target} ${v.nodes[0].any[0]?.message ?? ""}`);
}
const text = (p) => p.evaluate(() => [...document.querySelectorAll(".xterm-rows")].map((r) => r.textContent).join("\n"));
const until = async (f, what, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return; await new Promise((r) => setTimeout(r, 150)); } throw new Error("timed out: " + what); };
const step = (s) => console.log("ok  " + s);

try {
  const anon = await session();
  await anon.goto(url + "/"); assert.match(await anon.locator("header .glass-blur").evaluate((e) => getComputedStyle(e).backdropFilter), /blur/, "backdrop blur is active"); await check(anon, "landing"); await shot(anon, "landing");
  await anon.goto(url + "/app"); await anon.getByText("Continue with Google").waitFor(); await check(anon, "sign-in"); await shot(anon, "signin");
  step("landing and sign-in");

  const p = await session(process.env.NX_SESSION), name = "e2e-" + Date.now().toString(36);
  // The DOM renderer keeps terminal text readable for assertions.
  await p.addInitScript(() => { if (!localStorage.getItem("nx.prefs")) localStorage.setItem("nx.prefs", JSON.stringify({ term: { webgl: false } })); });
  await go(p, "new?image=alpine-3.20&cpu=250&mem=128");
  await p.getByLabel("Instance name").fill(name);
  await check(p, "deploy"); await shot(p, "deploy");
  await p.getByRole("button", { name: "Deploy instance" }).click();
  const dlg = p.getByRole("dialog");
  await dlg.getByText("Save this password now").waitFor();
  assert(await dlg.getByText("••••••••••••••••").isVisible(), "password is masked");
  await check(p, "credentials"); await shot(p, "credentials");
  await dlg.getByRole("button", { name: "Show password" }).click();
  const password = await dlg.locator("code").last().innerText();
  assert.match(password, /^[A-Za-z0-9]{16}$/);
  const command = await dlg.locator("code").first().innerText();
  await dlg.getByRole("button", { name: "Copy ssh command" }).click();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), command);
  const stored = await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  assert(!stored.includes(password), "password never reaches browser storage");
  step("deploy, masked one-time password, nothing stored");
  console.log("SSH", JSON.stringify({ command, password }));

  await until(() => dlg.getByRole("button", { name: "Open web terminal" }).isEnabled(), "instance running", 90000);
  await dlg.getByRole("button", { name: "Open web terminal" }).click();
  await p.getByText("Connected", { exact: true }).last().waitFor();
  await p.waitForTimeout(600);
  await p.keyboard.type("echo $((6000+789)); cat /etc/alpine-release\n");
  await until(async () => (await text(p)).includes("6789"), "shell output");
  step("web terminal runs commands");

  await p.keyboard.type("stty size\n");
  const cols = await p.locator("[role=status]").last().innerText().then((t) => t.match(/(\d+)×(\d+)/));
  await until(async () => (await text(p)).includes(`${cols[2]} ${cols[1]}`), "PTY size matches the pane");
  await p.getByRole("button", { name: "Split right" }).click();
  await until(async () => (await p.locator(".xterm").count()) === 2, "two panes");
  await p.waitForTimeout(900);
  await p.keyboard.type("echo second-$((1+1))\n");
  await until(async () => (await text(p)).includes("second-2"), "second pane is independent");
  const narrow = await p.locator("[role=status]").last().innerText().then((t) => +t.match(/(\d+)×/)[1]);
  assert(narrow < cols[1] * 0.6, "split pane resized its PTY");
  step("split panes and resize");
  await p.keyboard.type("ls --color /; printf '\\033[31mred \\033[32mgreen \\033[34mblue\\033[0m\\n'\n"); await p.waitForTimeout(400);
  await check(p, "terminal"); await shot(p, "terminal");

  await p.keyboard.press("Control+Shift+F"); await p.getByLabel("Find in terminal").fill("second"); await p.waitForTimeout(200); await p.keyboard.press("Escape");
  await go(p, "instances"); await shot(p, "instances");
  await p.getByRole("button", { name: `Details for ${name}` }).click(); await p.waitForTimeout(300); await check(p, "instances"); await shot(p, "instances-open");
  await go(p, "terminals");
  assert((await text(p)).includes("second-2"), "sessions survive navigation");
  step("sessions survive navigation");
  await p.getByRole("button", { name: "Terminal appearance" }).click(); await p.getByLabel("Terminal theme").click(); await p.getByRole("option", { name: "Frosted White" }).click(); await p.waitForTimeout(300);
  await check(p, "terminal appearance"); await shot(p, "terminal-light"); await p.keyboard.press("Escape");

  for (const r of ["overview", "cpu", "gpu", "templates", "volumes", "network", "keys", "files", "usage", "billing", "account"]) { await go(p, r); await p.waitForTimeout(250); await check(p, r); await shot(p, r); }
  step("all pages render");
  await p.keyboard.press("Control+k"); await p.getByPlaceholder("Search instances").fill("wallet"); await p.waitForTimeout(250); await shot(p, "palette"); await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: "Wallet and billing" }).waitFor();
  step("command palette");

  await go(p, "keys"); await p.getByRole("button", { name: "Add key" }).first().click(); await p.getByRole("textbox", { name: "Public key" }).fill("ssh-rsa nonsense"); await p.getByRole("dialog").getByRole("button", { name: "Add key" }).click();
  await p.getByText("not a valid OpenSSH public key").first().waitFor(); problems.splice(0, problems.length, ...problems.filter((x) => !/status of 400/.test(x))); await p.keyboard.press("Escape");
  step("server validation errors are shown");

  // Payment providers are stubbed; everything else on the page is the real server.
  const pay = await session(process.env.NX_SESSION), sent = [];
  await pay.route("**/api/me", async (r) => { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, payments: { razorpay: true, stripe: true } } }); });
  await pay.route("**/api/pay/**", (r) => { sent.push([new URL(r.request().url()).pathname, r.request().postDataJSON()]); return r.fulfill({ json: r.request().url().endsWith("order") ? { order_id: "order_T", amount: 50000, currency: "INR", key_id: "rzp_test" } : r.request().url().includes("stripe") ? { url: url + "/app#billing?paid=1" } : { ok: true, credited: true } }); });
  await pay.route("https://checkout.razorpay.com/**", (r) => r.fulfill({ contentType: "text/javascript", body: 'window.Razorpay=class{constructor(o){this.o=o}open(){this.o.handler({razorpay_order_id:this.o.order_id,razorpay_payment_id:"pay_T",razorpay_signature:"sig"})}}' }));
  await go(pay, "billing"); await pay.getByRole("button", { name: "Add funds" }).click(); await pay.getByLabel("Amount in rupees").fill("5");
  assert(await pay.getByRole("button", { name: /Razorpay/ }).isDisabled(), "amount below the minimum is blocked");
  await pay.getByRole("button", { name: "₹500", exact: true }).click(); await check(pay, "add funds"); await shot(pay, "add-funds"); await pay.getByRole("button", { name: /Razorpay/ }).click(); await pay.getByText("Payment received and credit added").first().waitFor();
  await pay.getByRole("button", { name: "Add funds" }).click(); await pay.getByRole("button", { name: /Stripe/ }).click(); await pay.getByText("Payment submitted").waitFor();
  assert.deepEqual(sent, [["/api/pay/razorpay/order", { amount_inr: 500 }], ["/api/pay/razorpay/verify", { razorpay_order_id: "order_T", razorpay_payment_id: "pay_T", razorpay_signature: "sig" }], ["/api/pay/stripe/checkout", { amount_inr: 200 }]]);
  await pay.route("**/api/catalog", async (r) => { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, gpu: { available: true, gpus: [{ name: "TEST GPU", uuid: "x", mem_total_mb: "8192", mem_used_mb: "2048", util_pct: "37", temp_c: "51", driver: "0.0" }] } } }); });
  await go(pay, "gpu"); await pay.reload(); await pay.getByText("TEST GPU").waitFor(); await check(pay, "gpu present"); await shot(pay, "gpu-present"); await pay.context().close();
  step("payment requests and GPU-present state (stubbed)");

  const gl = await session(process.env.NX_SESSION); await go(gl, "terminals"); await gl.getByRole("button", { name, exact: true }).click(); await gl.getByText("Connected", { exact: true }).last().waitFor();
  await until(() => gl.locator(".xterm canvas").count(), "WebGL canvas"); await gl.keyboard.type("ls --color /\n"); await gl.waitForTimeout(900); await shot(gl, "terminal-webgl"); await gl.context().close();
  step("WebGL renderer");

  for (const theme of ["light", "contrast"]) {
    await p.evaluate((t) => { const v = JSON.parse(localStorage.getItem("nx.prefs")); localStorage.setItem("nx.prefs", JSON.stringify({ ...v, theme: t })); }, theme);
    await p.reload();
    for (const r of ["overview", "new", "instances"]) { await go(p, r); await check(p, `${theme} ${r}`); await shot(p, `${theme}-${r}`); }
  }
  step("light and high-contrast themes");

  const phone = await session(process.env.NX_SESSION, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await phone.addInitScript(() => localStorage.setItem("nx.prefs", JSON.stringify({ term: { webgl: false } })));
  for (const r of ["overview", "new", "instances", "cpu", "network", "billing"]) { await go(phone, r); await check(phone, "phone " + r); await shot(phone, "phone-" + r); }
  await phone.getByRole("button", { name: "Open navigation" }).click(); await phone.waitForTimeout(300); await shot(phone, "phone-nav"); await phone.keyboard.press("Escape");
  await go(phone, "terminals"); await phone.getByRole("button", { name, exact: true }).click(); await phone.getByText("Connected", { exact: true }).last().waitFor(); await phone.waitForTimeout(600);
  await phone.keyboard.type("sleep 60\n"); await phone.waitForTimeout(300); await phone.getByRole("button", { name: "Control" }).click(); await phone.keyboard.type("c"); await phone.keyboard.type("echo back-$((2+2))\n");
  await until(async () => (await text(phone)).includes("back-4"), "on-screen Ctrl sends Ctrl+C"); await shot(phone, "phone-terminal");
  step("phone layout and on-screen keys");
  await phone.context().close();

  if (process.env.NX_ADMIN_SESSION) {
    const a = await session(process.env.NX_ADMIN_SESSION); await go(a, "admin");
    for (const t of ["Images", "Users", "Instances", "Audit log", "Host"]) { await a.getByRole("tab", { name: t }).click(); await a.waitForTimeout(500); await check(a, "admin " + t); await shot(a, "admin-" + t.split(" ")[0].toLowerCase()); }
    step("administration");
  }

  await go(p, "instances");
  const act = async (item) => { await p.getByRole("button", { name: `More actions for ${name}` }).click(); await p.getByRole("menuitem", { name: item }).click(); };
  await act("Reset SSH password"); await p.getByRole("button", { name: "Reset password" }).last().click(); await p.getByText("New SSH password").waitFor(); await p.getByRole("button", { name: "I have saved it" }).click();
  await act("Restart"); await p.getByRole("dialog").getByRole("button", { name: "Restart instance" }).click(); await p.getByText(`${name} restarted`).first().waitFor({ timeout: 30000 });
  await act("Stop"); await p.getByRole("dialog").getByRole("button", { name: "Stop instance" }).click(); await p.getByText(`${name} stopped`).first().waitFor({ timeout: 30000 });
  await p.getByRole("button", { name: "Start", exact: true }).first().click(); await p.getByText(`${name} started`).first().waitFor({ timeout: 30000 });
  step("reset password, restart, stop, start");
  await act("Delete");
  const del = p.getByRole("button", { name: "Delete permanently" });
  assert(await del.isDisabled(), "delete needs the typed name");
  await shot(p, "delete");
  await p.getByLabel(`Type ${name} to confirm`).fill(name); await del.click(); await p.getByText(`${name} deleted`).first().waitFor({ timeout: 30000 });
  step("typed confirmation and delete");
} catch (e) { problems.push(e.stack); } finally { await browser.close(); }
for (const x of new Set(problems)) console.log("FAIL " + x);
process.exit(problems.length ? 1 : 0);
