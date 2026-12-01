// End-to-end tests in a real Chrome against a production build (`next build` + `next start`) and a local
// PostHog stand-in. Usage: npm run test:e2e [-- --skip-build] [-- --screens <dir>]
// Requires Google Chrome (or set CHROME_PATH). The build uses test-only environment values.
import { spawn, execSync } from "node:child_process";
import { randomBytes, scrypt } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startMockPosthog } from "./mock-posthog.mjs";
import { startMockRedis } from "./mock-redis.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const APP_PORT = 3107;
const MOCK_PORT = 4017;
const REDIS_PORT = 4018;
const REDIS_TOKEN = randomBytes(16).toString("hex");
const BASE = `http://localhost:${APP_PORT}`;
const PASSWORD = "e2e-test-password-123";
const args = process.argv.slice(2);
const screensDir = args.includes("--screens") ? path.resolve(args[args.indexOf("--screens") + 1]) : null;
const CHROME =
  process.env.CHROME_PATH ||
  ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => existsSync(p));

const hash = await new Promise((resolve, reject) => {
  const salt = randomBytes(16);
  scrypt(PASSWORD, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(["scrypt", 16384, 8, 1, salt.toString("base64"), key.toString("base64")].join(":"))));
});

const env = {
  ...process.env,
  NEXT_PUBLIC_POSTHOG_KEY: "phc_e2e_test",
  NEXT_PUBLIC_POSTHOG_API_HOST: `http://localhost:${MOCK_PORT}`,
  NEXT_PUBLIC_ANALYTICS_HOSTS: "localhost",
  POSTHOG_API_HOST: `http://localhost:${MOCK_PORT}`,
  POSTHOG_PROJECT_ID: "1",
  POSTHOG_PERSONAL_API_KEY: "phx_test_key",
  ADMIN_USERNAME: "admin",
  ADMIN_PASSWORD_HASH: hash,
  ADMIN_SESSION_SECRET: randomBytes(32).toString("base64url"),
  ANALYTICS_REPLAY_SAMPLE_RATE: "0",
  // Shared store for login limits and session revocation (a local Upstash REST stand-in).
  KV_REST_API_URL: `http://localhost:${REDIS_PORT}`,
  KV_REST_API_TOKEN: REDIS_TOKEN,
  NEXT_TELEMETRY_DISABLED: "1",
};

const results = [];
async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.log(`  ✗ ${name}\n    ${String(err?.stack ?? err).split("\n").slice(0, 4).join("\n    ")}`);
  }
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, message, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(150);
  }
  throw new Error(`Timed out: ${message}`);
}

if (!CHROME) {
  console.error("Google Chrome not found. Set CHROME_PATH.");
  process.exit(1);
}
if (!args.includes("--skip-build")) {
  console.log("Building with test configuration…");
  execSync("npx next build", { cwd: ROOT, env, stdio: "inherit" });
}

const mock = await startMockPosthog(MOCK_PORT);
const redis = await startMockRedis(REDIS_PORT, REDIS_TOKEN);
const server = spawn("npx", ["next", "start", "-p", String(APP_PORT)], { cwd: ROOT, env: { ...env, NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
await waitFor(async () => {
  try {
    return (await fetch(`${BASE}/`)).ok;
  } catch {
    return false;
  }
}, "server start", 60_000);

// PostHog's bot filter drops events from "HeadlessChrome" user agents, so tests present a normal one. It is set
// at launch, because per-context overrides are dropped while a page unloads (losing exit-time events).
const probe = await chromium.launch({ executablePath: CHROME, headless: true });
const version = probe.version();
await probe.close();
// Automation flags would make navigator.webdriver true, which the tracker treats as a bot.
const realBrowser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--disable-blink-features=AutomationControlled", `--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`],
});
const UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
const MOBILE_UA = `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`;
const major = version.split(".")[0];
const browser = {
  async newContext(opts = {}) {
    const ctx = await realBrowser.newContext({ userAgent: opts.isMobile ? MOBILE_UA : UA, ...opts });
    // Headless Chrome also reveals itself through client hints ("HeadlessChrome" brand), which PostHog's bot filter reads.
    await ctx.addInitScript(
      ({ major, mobile }) => {
        const data = { brands: [{ brand: "Google Chrome", version: major }, { brand: "Chromium", version: major }], mobile, platform: mobile ? "Android" : "macOS", getHighEntropyValues: async () => ({}), toJSON() { return this; } };
        Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => data, configurable: true });
      },
      { major, mobile: !!opts.isMobile },
    );
    return ctx;
  },
  close: () => realBrowser.close(),
};
const ingestion = () => mock.requests.filter((r) => !r.path.startsWith("/api/"));
const shot = async (page, name) => {
  if (!screensDir) return;
  mkdirSync(screensDir, { recursive: true });
  await page.screenshot({ path: path.join(screensDir, `${name}.png`), fullPage: false });
};

try {
  console.log("\nExisting site");
  await test("every public page renders with header and footer", async () => {
    for (const p of ["/", "/test-my-child", "/train-with-us", "/adult", "/for-organisations", "/early-years-pe-conference", "/about", "/report", "/privacy", "/terms", "/cookies"]) {
      const res = await fetch(`${BASE}${p}`);
      assert(res.status === 200, `${p} returned ${res.status}`);
      const html = await res.text();
      assert(html.includes("<header") && html.includes("<footer"), `${p} lost its header or footer`);
    }
    const missing = await fetch(`${BASE}/does-not-exist`);
    assert(missing.status === 404, "404 status");
    assert((await missing.text()).includes("<footer"), "404 page keeps site chrome");
  });
  await test("every WhatsApp and booking button opens a valid WhatsApp chat; no page has a form", async () => {
    for (const p of ["/", "/test-my-child", "/train-with-us", "/adult", "/for-organisations", "/early-years-pe-conference", "/about", "/report", "/privacy", "/terms", "/cookies"]) {
      const html = await (await fetch(`${BASE}${p}`)).text();
      assert(!/<form[\s>]/.test(html), `${p} contains a form`);
      const links = [...html.matchAll(/href="(https:\/\/wa\.me\/[^"]*)"/g)].map((m) => new URL(m[1].replaceAll("&amp;", "&")));
      assert(links.length > 0, `${p} has no WhatsApp link`);
      for (const url of links) {
        assert(url.pathname === "/971542010201", `${p}: wrong WhatsApp number in ${url}`);
        assert((url.searchParams.get("text") ?? "").trim().length > 10, `${p}: WhatsApp link without a message: ${url}`);
      }
    }
  });
  await test("the homepage has exactly one H1, visually hidden, and the hero looks unchanged", async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)];
    assert(h1s.length === 1, `H1 count ${h1s.length}`);
    assert(/class="sr-only"/.test(h1s[0][0]) && /Sportify Academy/.test(h1s[0][1]), h1s[0][0]);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`);
    const box = await page.locator("h1").boundingBox();
    assert(!box || (box.width <= 1 && box.height <= 1), `H1 is visible: ${JSON.stringify(box)}`);
    await ctx.close();
  });
  await test("robots.txt disallows admin and API", async () => {
    const txt = await (await fetch(`${BASE}/robots.txt`)).text();
    assert(txt.includes("Disallow: /admin") && txt.includes("Disallow: /api/"), txt);
  });

  console.log("\nConsent");
  await test("nothing is loaded or sent before consent; banner is shown", async () => {
    mock.reset();
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const posthogScripts = [];
    page.on("request", (r) => r.url().includes(`:${MOCK_PORT}`) && posthogScripts.push(r.url()));
    await page.goto(`${BASE}/`);
    await page.getByRole("region", { name: "Cookie and analytics choices" }).waitFor();
    await shot(page, "01-consent-banner");
    await page.mouse.wheel(0, 2000);
    await sleep(1500);
    assert(posthogScripts.length === 0 && ingestion().length === 0, `requests before consent: ${posthogScripts.join(", ")}`);
    await ctx.close();
  });
  await test("rejecting keeps tracking off across pages and reloads", async () => {
    mock.reset();
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`);
    await page.getByRole("button", { name: "Reject" }).click();
    assert(!(await page.getByRole("region", { name: "Cookie and analytics choices" }).isVisible()), "banner closes");
    await page.goto(`${BASE}/about`);
    await page.reload();
    await sleep(1500);
    assert(ingestion().length === 0, "no events after rejecting");
    assert(!(await page.getByRole("region", { name: "Cookie and analytics choices" }).isVisible()), "banner stays closed");
    await ctx.close();
  });

  console.log("\nTracking (after consent)");
  await test("accepting starts tracking: page views, engagement, sections, clicks", async () => {
    mock.reset();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/?utm_source=e2e&utm_medium=email&email=leak%40example.com&token=abc123`);
    await page.getByRole("button", { name: "Accept analytics" }).click();
    await waitFor(() => mock.events.some((e) => e.event === "$pageview"), "first pageview");
    const pv = mock.events.find((e) => e.event === "$pageview");
    assert(!JSON.stringify(pv).includes("leak") && !JSON.stringify(pv).includes("abc123"), "URL query is sanitised");
    assert(pv.properties.$current_url.includes("utm_source=e2e"), "UTM kept");
    for (let i = 0; i < 6; i += 1) {
      await page.mouse.move(300 + i * 40, 300);
      await page.mouse.wheel(0, 500);
      await sleep(400);
    }
    await page.mouse.click(720, 450);
    await sleep(1200);
    // SPA navigation ends the page view and sends its engagement summary.
    await page.evaluate(() => {
      const a = [...document.querySelectorAll("a[href='/about']")].find((x) => x.offsetParent);
      a?.click();
    });
    await waitFor(() => mock.events.some((e) => e.event === "page_engagement" && e.properties.path === "/"), "engagement for /");
    const eng = mock.events.find((e) => e.event === "page_engagement" && e.properties.path === "/");
    const p = eng.properties;
    assert(p.active_ms >= 2000, `active time ${p.active_ms}`);
    assert(p.max_scroll_pct > 20, `scroll ${p.max_scroll_pct}`);
    assert(p.device_type === "desktop" && p.viewport_w === 1440, "device");
    assert(Array.isArray(p.sections) && p.sections.some((s) => s.id === "hero" && s.r === 1 && s.ms > 0), `sections ${JSON.stringify(p.sections?.slice(0, 3))}`);
    assert(p.click_count >= 1 && p.clicks.length >= 1, "clicks recorded");
    assert(p.mouse.length > 0, "movement sampled");
    await waitFor(() => mock.events.some((e) => e.event === "$pageview" && e.properties.$pathname === "/about"), "SPA pageview");
    await ctx.close();
  });
  await test("checkpoints keep engagement when the whole browser closes without an exit event", async () => {
    mock.reset();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => localStorage.setItem("sa_analytics_consent", JSON.stringify({ analytics: true, replay: false, v: 1, at: new Date().toISOString() })));
    const page = await ctx.newPage();
    await page.goto(`${BASE}/about`);
    // Stay active (input at least every 30 s) for just over 10 s of active time.
    for (let i = 0; i < 24; i += 1) {
      await page.mouse.move(200 + (i % 10) * 30, 300);
      await sleep(500);
    }
    await waitFor(() => mock.events.some((e) => e.event === "page_engagement" && e.properties.trigger === "checkpoint"), "checkpoint while the page is open", 10_000);
    const before = mock.events.filter((e) => e.event === "page_engagement").length;
    const checkpoint = mock.events.find((e) => e.event === "page_engagement" && e.properties.trigger === "checkpoint").properties;
    assert(checkpoint.path === "/about" && checkpoint.active_ms >= 10_000 && checkpoint.seq === 1, JSON.stringify({ a: checkpoint.active_ms, s: checkpoint.seq }));
    // Kill the page without pagehide (like a browser that is quit or crashes): no exit snapshot can be sent.
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Page.crash").catch(() => {});
    await ctx.close();
    await sleep(500);
    const snaps = mock.events.filter((e) => e.event === "page_engagement" && e.properties.pv_id === checkpoint.pv_id);
    assert(snaps.length >= 1 && before >= 1, "checkpoint survived");
    // Only one checkpoint for ~12 s of activity: short views cost nothing extra, long ones a few events at most.
    assert(snaps.filter((e) => e.properties.trigger === "checkpoint").length === 1, `checkpoints: ${snaps.length}`);
  });
  await test("/report: the WhatsApp request button opens a pre-filled chat and counts as a goal", async () => {
    const ctx = await browser.newContext();
    await ctx.addInitScript(() => localStorage.setItem("sa_analytics_consent", JSON.stringify({ analytics: true, replay: false, v: 1, at: new Date().toISOString() })));
    const page = await ctx.newPage();
    await page.goto(`${BASE}/report`);
    const button = page.getByRole("link", { name: "Request the report on WhatsApp" });
    await button.waitFor();
    const href = new URL(await button.getAttribute("href"));
    assert(href.hostname === "wa.me" && href.pathname === "/971542010201", `WhatsApp link: ${href}`);
    assert(/send me the report/.test(href.searchParams.get("text") ?? ""), "pre-filled report message");
    assert((await button.getAttribute("target")) === "_blank", "opens in a new tab");
    assert((await page.locator("form").count()) === 0, "no form on /report");
    await sleep(1500);
    await page.evaluate(() => document.querySelectorAll("a[href*='wa.me']").forEach((a) => a.addEventListener("click", (e) => e.preventDefault(), { once: true })));
    await button.click();
    await waitFor(() => mock.events.some((e) => e.event === "conversion" && e.properties.conversion_type === "whatsapp_click" && e.properties.path === "/report"), "report WhatsApp conversion");
    await ctx.close();
  });
  await test("mobile visitors are classified as mobile; WhatsApp clicks are goals", async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await ctx.addInitScript(() => localStorage.setItem("sa_analytics_consent", JSON.stringify({ analytics: true, replay: false, v: 1, at: new Date().toISOString() })));
    const page = await ctx.newPage();
    await page.goto(`${BASE}/test-my-child`);
    await sleep(1500);
    await page.evaluate(() => document.querySelector("a[href*='wa.me']")?.addEventListener("click", (e) => e.preventDefault(), { once: true }));
    await page.locator("a[href*='wa.me']").first().click();
    await waitFor(() => mock.events.some((e) => e.event === "conversion" && e.properties.conversion_type === "whatsapp_click"), "whatsapp conversion");
    await page.goto(`${BASE}/about`);
    await waitFor(() => mock.events.some((e) => e.event === "page_engagement" && e.properties.path === "/test-my-child" && e.properties.device_type === "mobile"), "mobile engagement");
    await ctx.close();
  });
  await test("withdrawing consent on the Cookie Policy page stops tracking", async () => {
    const ctx = await browser.newContext();
    await ctx.addInitScript(() => {
      if (!localStorage.getItem("sa_analytics_consent")) localStorage.setItem("sa_analytics_consent", JSON.stringify({ analytics: true, replay: false, v: 1, at: new Date().toISOString() }));
    });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/cookies`);
    await page.locator("#analytics-preferences").waitFor();
    await shot(page, "02-cookie-preferences");
    await page.locator("#analytics-preferences input[type=checkbox]").first().uncheck();
    await page.locator("#analytics-preferences button", { hasText: "Save choices" }).click();
    await sleep(800);
    const before = mock.events.length;
    await page.goto(`${BASE}/about`);
    await page.mouse.wheel(0, 1500);
    await sleep(1500);
    await page.goto(`${BASE}/`);
    await sleep(1000);
    assert(mock.events.length === before, `events after withdrawal: ${mock.events.slice(before).map((e) => e.event).join(",")}`);
    await ctx.close();
  });
  await test("heatmap preview mode shows no banner and sends nothing", async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const before = mock.events.length;
    await page.goto(`${BASE}/?sa_preview=1`);
    await sleep(1500);
    assert(!(await page.getByRole("region", { name: "Cookie and analytics choices" }).isVisible()), "no banner in preview");
    assert(mock.events.length === before, "no events in preview");
    await ctx.close();
  });
  await test("tracking status endpoint is public, small and cacheable", async () => {
    const res = await fetch(`${BASE}/api/analytics/status`);
    const body = await res.json();
    assert(res.ok && ["full", "reduced", "paused"].includes(body.level), JSON.stringify(body));
    assert(res.headers.get("cache-control")?.includes("s-maxage"), "cache header");
    assert(!("reason" in body), "no internal details");
  });

  console.log("\nAdmin security");
  await test("admin pages redirect to login and admin APIs return 401 without a session", async () => {
    const page = await fetch(`${BASE}/admin/analytics`, { redirect: "manual" });
    assert(page.status === 307 && page.headers.get("location")?.includes("/admin/login"), `status ${page.status}`);
    for (const p of ["/api/admin/analytics/overview", "/api/admin/analytics/export?dataset=pages", "/api/admin/conversions"]) {
      const res = await fetch(`${BASE}${p}`);
      assert(res.status === 401, `${p}: ${res.status}`);
    }
    const forged = await fetch(`${BASE}/api/admin/analytics/overview`, { headers: { cookie: "sa_admin_session=eyJ1IjoiYWRtaW4iLCJleHAiOjk5OTk5OTk5OTl9.AAAA" } });
    assert(forged.status === 401, "forged cookie rejected");
    const login = await fetch(`${BASE}/admin/login`);
    assert(login.headers.get("x-frame-options") === "DENY" && login.headers.get("x-robots-tag")?.includes("noindex"), "admin headers");
    // Content Security Policy: a fresh nonce per request, applied to every script Next.js renders.
    const csp = login.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    assert(nonce && /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/.test(csp) && csp.includes("frame-ancestors 'none'") && csp.includes("object-src 'none'") && !csp.includes("unsafe-eval"), csp);
    const html = await login.text();
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    assert(scripts.length > 0 && scripts.every((t) => t.includes(`nonce="${nonce}"`)), `script without nonce: ${scripts.find((t) => !t.includes(nonce))}`);
    const second = (await fetch(`${BASE}/admin/login`)).headers.get("content-security-policy");
    assert(second !== csp, "nonce changes per request");
    const api = await fetch(`${BASE}/api/admin/analytics/overview`);
    assert(api.headers.get("content-security-policy")?.startsWith("default-src 'none'"), "API CSP");
    // Public pages are unaffected (they keep working with third-party embeds).
    assert(!(await fetch(`${BASE}/`)).headers.get("content-security-policy"), "public pages have no admin CSP");
  });
  await test("wrong passwords are rejected and cross-site logins blocked", async () => {
    const bad = await fetch(`${BASE}/api/admin/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ username: "admin", password: "nope" }) });
    assert(bad.status === 401, `wrong password: ${bad.status}`);
    const cross = await fetch(`${BASE}/api/admin/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ username: "admin", password: PASSWORD }) });
    assert(cross.status === 403, `cross-site: ${cross.status}`);
  });

  console.log("\nDashboard (data collected above)");
  const admin = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await admin.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  // Any script, style, frame or connection blocked by the admin CSP shows up as a console error.
  page.on("console", (m) => m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text()) && consoleErrors.push(`CSP: ${m.text()}`));
  await test("admin can sign in", async () => {
    await page.goto(`${BASE}/admin`);
    await page.waitForURL(/\/admin\/login/);
    await shot(page, "03-login");
    await page.getByLabel("Username").fill("admin");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/admin\/analytics$/);
    const cookies = await admin.cookies();
    const session = cookies.find((c) => c.name === "sa_admin_session");
    assert(session && session.httpOnly && session.sameSite === "Strict", "session cookie flags");
    const device = cookies.find((c) => c.name === "sa_admin_device");
    assert(device && device.httpOnly && device.path === "/api/admin/auth", "device cookie is sent only to the login API");
    assert(redis.keys().some((k) => k.startsWith("sa:session:")), "session registered in the shared store");
  });
  await test("overview shows real collected data", async () => {
    await page.getByText("Unique visitors").first().waitFor();
    await page.locator("text=Something went wrong").waitFor({ state: "detached", timeout: 1000 }).catch(() => {});
    const kpi = await page.locator("p:has(> span:text-is('Page views')) + p").first().textContent();
    assert(Number(kpi?.replace(/\D/g, "")) >= 4, `page views KPI: ${kpi}`);
    await shot(page, "04-overview");
  });
  const views = [
    ["realtime", "Active visitors"],
    ["visitors", "Countries"],
    ["pages", "Every public page"],
    ["recordings", "visits"],
    ["journeys", "Conversion funnel"],
    ["insights", "Behavior Insights"],
    ["conversions", "Forms"],
    ["sources", "Channels"],
    ["performance", "Desktop vs mobile"],
    ["settings", "Free-tier protection"],
  ];
  for (const [slug, text] of views) {
    await test(`${slug} view loads without errors`, async () => {
      await page.goto(`${BASE}/admin/analytics/${slug}?range=7d`);
      await page.getByText(text, { exact: false }).first().waitFor({ timeout: 10_000 });
      await sleep(400);
      assert(!(await page.getByText("Something went wrong").isVisible()), "error state shown");
      await shot(page, `05-${slug}`);
    });
  }
  await test("page detail lists sections and clicked elements", async () => {
    await page.goto(`${BASE}/admin/analytics/pages?range=7d&path=%2F`);
    await page.getByText("Most clicked elements").waitFor();
    await page.getByRole("cell", { name: /Hero/ }).first().waitFor();
    await shot(page, "06-page-detail");
  });
  await test("conversions show WhatsApp clicks as a goal, including from /report", async () => {
    await page.goto(`${BASE}/admin/analytics/conversions?range=7d`);
    await page.getByRole("cell", { name: /WhatsApp click/ }).first().waitFor();
    await page.getByText("/report").first().waitFor();
  });
  await test("heatmap draws over the live page preview", async () => {
    await page.goto(`${BASE}/admin/analytics/heatmaps?range=7d&path=%2F`);
    const frame = page.frameLocator("iframe[title='Preview of /']");
    await frame.locator("#sa-heatmap-root canvas").waitFor({ timeout: 15_000 });
    await sleep(800);
    await shot(page, "07-heatmap-click");
    for (const type of ["Scroll", "Attention", "Mouse movement", "Exits"]) {
      await page.getByRole("radio", { name: type, exact: true }).click();
      await sleep(700);
      assert(!(await page.getByText("could not be drawn").isVisible()), `${type} failed to draw`);
      // Regression (production end-to-end test, Nov 2026): labels and boxes of wide sections widened the previewed page.
      const widths = await page.evaluate(() => {
        const f = document.querySelector("iframe[title='Preview of /']");
        return { frame: f.clientWidth, page: f.contentDocument.documentElement.scrollWidth };
      });
      assert(widths.page <= widths.frame + 1, `${type} overlay widened the preview: ${widths.page}px in a ${widths.frame}px frame`);
      await shot(page, `07-heatmap-${type.toLowerCase().replace(/ /g, "-")}`);
    }
    const sections = await frame.locator("#sa-heatmap-root .sa-label").count();
    assert(sections > 0, "section labels drawn");
    await page.getByRole("radio", { name: "Mobile" }).click();
    await page.frameLocator("iframe[title='Preview of /']").locator("body").waitFor();
    await sleep(1500);
    await shot(page, "07-heatmap-mobile");
  });
  await test("CSV export downloads data", async () => {
    const res = await page.request.get(`${BASE}/api/admin/analytics/export?dataset=pages&range=7d`);
    assert(res.status() === 200 && res.headers()["content-type"].includes("text/csv"), `status ${res.status()}`);
    const csv = await res.text();
    assert(csv.startsWith("path,views") && csv.includes("/test-my-child"), csv.slice(0, 200));
  });
  await test("custom conversions can be added and removed", async () => {
    await page.goto(`${BASE}/admin/analytics/settings`);
    await page.getByLabel("Name").fill("Viewed about");
    await page.getByLabel("Match").fill("/about");
    await page.getByRole("button", { name: "Add" }).click();
    await page.getByText("Viewed about").first().waitFor();
    assert(mock.actions.some((a) => a.name === "[Sportify dashboard] Viewed about"), "stored as PostHog action");
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByText("No custom conversions yet.").waitFor();
  });
  await test("the admin's own browser is excluded from tracking", async () => {
    await page.evaluate(() => localStorage.setItem("sa_analytics_consent", JSON.stringify({ analytics: true, replay: false, v: 1, at: new Date().toISOString() })));
    const before = mock.events.length;
    await page.goto(`${BASE}/`);
    await sleep(1500);
    await page.goto(`${BASE}/about`);
    await sleep(1000);
    assert(mock.events.length === before, "admin visits were tracked");
  });
  await test("dashboard works on a phone", async () => {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await admin.storageState() });
    const p = await phone.newPage();
    await p.goto(`${BASE}/admin/analytics?range=7d`);
    await p.getByText("Unique visitors").first().waitFor();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 1, `horizontal overflow ${overflow}px`);
    await shot(p, "08-mobile-overview");
    await p.getByRole("button", { name: "Open navigation" }).click();
    await p.getByRole("link", { name: "Heatmaps" }).waitFor();
    await shot(p, "08-mobile-nav");
    await phone.close();
  });
  await test("sign out ends the session, and a copied session cookie stops working", async () => {
    await page.goto(`${BASE}/admin/analytics`);
    const copied = (await admin.cookies()).find((c) => c.name === "sa_admin_session").value;
    const withCopy = (p) => fetch(`${BASE}${p}`, { headers: { cookie: `sa_admin_session=${copied}` }, redirect: "manual" });
    assert((await withCopy("/api/admin/analytics/config")).status === 200, "copied cookie works before sign-out");
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(/\/admin\/login/);
    const res = await page.request.get(`${BASE}/api/admin/analytics/overview`);
    assert(res.status() === 401, "API after logout");
    assert(!redis.keys().some((k) => k.startsWith("sa:session:")), "session deleted from the shared store");
    for (const p of ["/api/admin/analytics/overview", "/api/admin/analytics/export?dataset=pages", "/api/admin/conversions"]) {
      const r = await withCopy(p);
      assert(r.status === 401, `copied cookie after sign-out: ${p} ${r.status}`);
    }
    const panel = await withCopy("/admin/analytics");
    assert([302, 303, 307].includes(panel.status) && panel.headers.get("location")?.includes("/admin/login"), `panel with copied cookie: ${panel.status}`);
  });
  await test("no uncaught errors in the dashboard", async () => {
    assert(consoleErrors.length === 0, consoleErrors.join("\n"));
  });
  await test("login is rate limited", async () => {
    let last = 0;
    for (let i = 0; i < 6; i += 1) {
      const res = await fetch(`${BASE}/api/admin/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-real-ip": "203.0.113.9" }, body: JSON.stringify({ username: "admin", password: "x" }) });
      last = res.status;
    }
    assert(last === 429, `last status ${last}`);
  });
  await test("attackers cannot lock out the administrator's known browser", async () => {
    // A distributed attack (a different IP per attempt) fills the shared bucket for unknown browsers…
    let blocked = false;
    for (let i = 0; i < 40 && !blocked; i += 1) {
      const res = await fetch(`${BASE}/api/admin/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-real-ip": `198.51.100.${i + 1}` }, body: JSON.stringify({ username: "admin", password: "guess" }) });
      blocked = res.status === 429;
    }
    assert(blocked, "unknown browsers are limited account-wide");
    const fresh = await fetch(`${BASE}/api/admin/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-real-ip": "192.0.2.77" }, body: JSON.stringify({ username: "admin", password: PASSWORD }) });
    assert(fresh.status === 429, `a never-seen browser waits: ${fresh.status}`);
    // …but the administrator's browser, which signed in before, still gets in, even from an attacker's IP.
    await admin.setExtraHTTPHeaders({ "x-real-ip": "198.51.100.1" });
    await page.goto(`${BASE}/admin/login`);
    await page.getByLabel("Username").fill("admin");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/admin\/analytics$/);
    await admin.setExtraHTTPHeaders({});
    // A forged device cookie is ignored.
    const forged = await fetch(`${BASE}/api/admin/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-real-ip": "192.0.2.78", cookie: "sa_admin_device=eyJ0eXAiOiJkZXZpY2UifQ.AAAA" }, body: JSON.stringify({ username: "admin", password: PASSWORD }) });
    assert(forged.status === 429, `forged device cookie: ${forged.status}`);
  });
  await test("admin access fails closed while the shared store is unavailable", async () => {
    assert((await page.request.get(`${BASE}/api/admin/analytics/config`)).status() === 200, "signed in");
    redis.setFailing(true);
    try {
      assert((await page.request.get(`${BASE}/api/admin/analytics/config`)).status() === 401, "store down: denied");
    } finally {
      redis.setFailing(false);
    }
    assert((await page.request.get(`${BASE}/api/admin/analytics/config`)).status() === 200, "store back: allowed again");
  });
  await admin.close();
} finally {
  await browser.close();
  server.kill();
  await mock.close();
  await redis.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  console.log("\nServer log (tail):\n" + serverLog.split("\n").slice(-30).join("\n"));
  process.exit(1);
}
