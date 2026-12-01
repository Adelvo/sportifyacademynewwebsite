import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MemoryStore, setSharedStoreForTests, sharedStoreConfig, UpstashStore, type SharedStore } from "@/lib/server/sharedStore";
import { consumeLoginAttempt, ipKey, LOGIN_LIMITS, loginBuckets, resetLoginFallback } from "@/lib/auth/loginLimiter";
import { passwordVersion, randomId, signDevice, signSession, verifyDevice, verifySession } from "@/lib/auth/session";
import { registerSession, revokeSession, sessionActive, SessionStoreUnavailable } from "@/lib/auth/sessions";
import { adminApiCsp, adminPageCsp, createNonce } from "@/lib/auth/csp";
import { hashPassword } from "@/lib/auth/password";
import { resetRateLimits } from "@/lib/analytics/server/rateLimit";

// Regression tests for the security findings of the final pre-handover test (November 2026).

let cookieJar: Record<string, string> = {};
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (cookieJar[name] ? { value: cookieJar[name] } : undefined) }) }));

const SECRET = "s".repeat(40);
const now = () => Math.floor(Date.now() / 1000);

class FailingStore implements SharedStore {
  readonly kind = "upstash" as const;
  consume(): never {
    throw new Error("down");
  }
  set(): never {
    throw new Error("down");
  }
  get(): never {
    throw new Error("down");
  }
  del(): never {
    throw new Error("down");
  }
}

beforeEach(() => {
  resetRateLimits();
  resetLoginFallback();
  cookieJar = {};
});
afterEach(() => {
  setSharedStoreForTests(undefined);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("shared store", () => {
  it("checks every bucket before incrementing any, so a rejected request uses up nothing", async () => {
    const store = new MemoryStore();
    const a = { key: "a", limit: 1, windowMs: 60_000 };
    const b = { key: "b", limit: 5, windowMs: 60_000 };
    expect((await store.consume([a, b])).ok).toBe(true);
    for (let i = 0; i < 10; i += 1) expect((await store.consume([a, b])).ok).toBe(false);
    // b was incremented once, not 11 times.
    for (let i = 0; i < 4; i += 1) expect((await store.consume([b])).ok).toBe(true);
    const blocked = await store.consume([b]);
    expect(blocked).toMatchObject({ ok: false, blockedKey: "b" });
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it("expires windows and values", async () => {
    let t = 1_000_000;
    const store = new MemoryStore(() => t);
    await store.consume([{ key: "k", limit: 1, windowMs: 1000 }]);
    expect((await store.consume([{ key: "k", limit: 1, windowMs: 1000 }])).ok).toBe(false);
    await store.set("v", "x", 500);
    t += 1001;
    expect((await store.consume([{ key: "k", limit: 1, windowMs: 1000 }])).ok).toBe(true);
    expect(await store.get("v")).toBeNull();
  });

  it("talks to Upstash's REST API in one atomic command per login attempt and never leaks the token", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const args = JSON.parse(String(init.body));
      if (args[0] === "EVAL") return new Response(JSON.stringify({ result: [0, 2, 61_500] }));
      if (args[0] === "GET") return new Response(JSON.stringify({ result: "admin" }));
      return new Response(JSON.stringify({ error: "ERR secret-internal-detail" }), { status: 400 });
    });
    const store = new UpstashStore("https://eu1-x.upstash.io", "tok_SECRET", fetchMock as unknown as typeof fetch);
    const result = await store.consume([
      { key: "login:ip:1.2.3.4", limit: 5, windowMs: 900_000 },
      { key: "login:unknown-devices", limit: 30, windowMs: 900_000 },
    ]);
    expect(result).toEqual({ ok: false, blockedKey: "login:unknown-devices", retryAfterSec: 62 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://eu1-x.upstash.io");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok_SECRET");
    const args = JSON.parse(String(init.body));
    expect(args.slice(0, 1)).toEqual(["EVAL"]);
    expect(args.slice(2)).toEqual(["2", "sa:login:ip:1.2.3.4", "sa:login:unknown-devices", "5", "900000", "30", "900000"]);
    expect(await store.get("session:x")).toBe("admin");
    const err = await store.set("x", "y", 1000).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).not.toMatch(/tok_SECRET|secret-internal/);
  });

  it("is configured from the Vercel Marketplace or Upstash variable names, HTTPS only", () => {
    expect(sharedStoreConfig()).toBeNull();
    vi.stubEnv("KV_REST_API_URL", "https://a.upstash.io/");
    vi.stubEnv("KV_REST_API_TOKEN", "t");
    expect(sharedStoreConfig()).toEqual({ url: "https://a.upstash.io", token: "t" });
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "http://evil.example");
    expect(sharedStoreConfig()).toBeNull();
  });
});

describe("login rate limiting", () => {
  it("normalises IPv6 addresses to their /64 so one connection cannot rotate addresses", () => {
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(ipKey("203.0.113.9")).toBe("203.0.113.9");
  });

  it("gives a known device only its own bucket, and unknown devices an IP and an account-wide bucket", () => {
    expect(loginBuckets("1.2.3.4", "dev123").map((b) => b.key)).toEqual(["login:device:dev123"]);
    expect(loginBuckets("1.2.3.4", null).map((b) => b.key)).toEqual(["login:ip:1.2.3.4", "login:unknown-devices"]);
  });

  it("holds across server instances (one shared store, two instances' worth of requests)", async () => {
    const shared = new MemoryStore();
    setSharedStoreForTests(shared);
    for (let i = 0; i < LOGIN_LIMITS.perIp; i += 1) expect((await consumeLoginAttempt("203.0.113.1", null)).ok).toBe(true);
    // A second instance has no local memory of these attempts; the shared store still blocks it.
    resetRateLimits();
    resetLoginFallback();
    const next = await consumeLoginAttempt("203.0.113.1", null);
    expect(next).toMatchObject({ ok: false, shared: true });
  });

  it("does not let attackers lock out the administrator's known browser", async () => {
    setSharedStoreForTests(new MemoryStore());
    // Botnet: a new IP per attempt fills the account-wide bucket for unknown browsers.
    let blocked = false;
    for (let i = 0; i < 100 && !blocked; i += 1) blocked = !(await consumeLoginAttempt(`198.51.100.${i}`, null)).ok;
    expect(blocked).toBe(true);
    expect((await consumeLoginAttempt("192.0.2.1", null)).ok).toBe(false);
    // The admin's device still gets in, even from an address the attacker has exhausted.
    expect((await consumeLoginAttempt("198.51.100.1", "admin-device-id-0001")).ok).toBe(true);
  });

  it("does not let one address drain the account-wide bucket", async () => {
    const shared = new MemoryStore();
    setSharedStoreForTests(shared);
    for (let i = 0; i < 200; i += 1) await consumeLoginAttempt("203.0.113.50", null);
    // Only the first 5 attempts counted towards the account-wide bucket.
    let allowed = 0;
    for (let i = 0; i < 100; i += 1) if ((await consumeLoginAttempt(`10.0.${i}.1`, null)).ok) allowed += 1;
    expect(allowed).toBe(LOGIN_LIMITS.unknownDevices - LOGIN_LIMITS.perIp);
  });

  it("falls back to per-instance limits (not to no limits) when the shared store is down", async () => {
    setSharedStoreForTests(new FailingStore());
    for (let i = 0; i < LOGIN_LIMITS.perIp; i += 1) expect((await consumeLoginAttempt("203.0.113.7", null)).ok).toBe(true);
    expect(await consumeLoginAttempt("203.0.113.7", null)).toMatchObject({ ok: false });
  });
});

describe("session tokens", () => {
  it("rejects sessions from before a password change, and device tokens used as sessions (and vice versa)", async () => {
    const pwv = await passwordVersion("scrypt:old");
    const session = await signSession({ u: "admin", iat: now(), exp: now() + 60, sid: randomId(), pwv }, SECRET);
    expect(await verifySession(session, SECRET, undefined, pwv)).toMatchObject({ u: "admin" });
    expect(await verifySession(session, SECRET, undefined, await passwordVersion("scrypt:new"))).toBeNull();
    const device = await signDevice({ u: "admin", d: randomId(), iat: now(), exp: now() + 60, pwv }, SECRET);
    expect(await verifySession(device, SECRET, undefined, pwv)).toBeNull();
    expect(await verifyDevice(device, SECRET, pwv)).toMatchObject({ typ: "device" });
    expect(await verifyDevice(session, SECRET, pwv)).toBeNull();
    expect(await verifyDevice(device, "x".repeat(40), pwv)).toBeNull();
    expect(await verifyDevice(device, SECRET, await passwordVersion("scrypt:new"))).toBeNull();
    // The password version is a fingerprint, not the hash.
    expect(pwv).not.toContain("scrypt");
    expect(pwv).toHaveLength(16);
  });
});

describe("server-side session revocation", () => {
  const payload = () => ({ u: "admin", iat: now(), exp: now() + 3600, sid: randomId() });

  it("invalidates a copied cookie everywhere once the session is signed out", async () => {
    const shared = new MemoryStore();
    setSharedStoreForTests(shared);
    const p = payload();
    await registerSession(p);
    expect(await sessionActive(p)).toBe(true);
    await revokeSession(p);
    expect(await sessionActive(p)).toBe(false);
    // Sessions without an id (issued before this change) are not accepted.
    expect(await sessionActive({ u: "admin", iat: now(), exp: now() + 60 })).toBe(false);
  });

  it("fails closed when the shared store cannot be reached", async () => {
    const p = payload();
    setSharedStoreForTests(new MemoryStore());
    await registerSession(p);
    setSharedStoreForTests(new FailingStore());
    expect(await sessionActive(p)).toBe(false);
    await expect(registerSession(payload())).rejects.toBeInstanceOf(SessionStoreUnavailable);
  });

  it("without a shared store, still rejects a signed-out session on the same instance", async () => {
    setSharedStoreForTests(null);
    const p = payload();
    expect(await sessionActive(p)).toBe(true);
    await revokeSession(p);
    expect(await sessionActive(p)).toBe(false);
  });

  it("login → copy cookie → logout: the copy is rejected by every admin route check", async () => {
    setSharedStoreForTests(new MemoryStore());
    const hash = await hashPassword("correct horse battery staple");
    vi.stubEnv("ADMIN_PASSWORD_HASH", hash);
    vi.stubEnv("ADMIN_SESSION_SECRET", SECRET);
    vi.stubEnv("ADMIN_USERNAME", "admin");
    const { POST: login } = await import("@/app/api/admin/auth/login/route");
    const { POST: logout } = await import("@/app/api/admin/auth/logout/route");
    const { currentAdmin } = await import("@/lib/auth/admin");
    const res = await login(
      new Request("https://sportify.academy/api/admin/auth/login", {
        method: "POST",
        headers: { origin: "https://sportify.academy", "content-type": "application/json", "x-real-ip": "203.0.113.20" },
        body: JSON.stringify({ username: "admin", password: "correct horse battery staple" }),
      }),
    );
    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie();
    const token = setCookies.find((c) => c.startsWith("sa_admin_session="))!.split(";")[0].split("=").slice(1).join("=");
    expect(setCookies.find((c) => c.startsWith("sa_admin_device="))).toMatch(/Path=\/api\/admin\/auth; HttpOnly; SameSite=Strict/);
    cookieJar = { sa_admin_session: token };
    expect(await currentAdmin()).toMatchObject({ u: "admin" });
    await logout(new Request("https://sportify.academy/api/admin/auth/logout", { method: "POST", headers: { origin: "https://sportify.academy", cookie: `sa_admin_session=${token}` } }));
    expect(await currentAdmin()).toBeNull();
  });
});

describe("admin Content Security Policy", () => {
  it("allows only nonce-carrying scripts and same-origin connections and frames", () => {
    const nonce = createNonce();
    expect(nonce).not.toBe(createNonce());
    const csp = adminPageCsp(nonce);
    expect(csp).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    for (const d of ["default-src 'self'", "connect-src 'self'", "frame-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) expect(csp).toContain(d);
    expect(adminPageCsp(nonce, true)).toContain("'unsafe-eval'");
    expect(adminApiCsp()).toMatch(/^default-src 'none'/);
  });

  it("is set by the proxy on admin pages (with the nonce passed to rendering) and on admin APIs", async () => {
    vi.stubEnv("ADMIN_SESSION_SECRET", SECRET);
    const { proxy } = await import("@/proxy");
    const page = await proxy(new NextRequest("https://sportify.academy/admin/login"));
    const csp = page.headers.get("content-security-policy")!;
    const nonce = /'nonce-([^']+)'/.exec(csp)![1];
    expect(page.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    expect(page.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    const api = await proxy(new NextRequest("https://sportify.academy/api/admin/analytics/overview"));
    expect(api.status).toBe(401);
    expect(api.headers.get("content-security-policy")).toBe(adminApiCsp());
    const redirect = await proxy(new NextRequest("https://sportify.academy/admin/analytics"));
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});
