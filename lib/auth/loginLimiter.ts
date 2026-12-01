import "server-only";
import { MemoryStore, sharedStore, type Bucket, type ConsumeResult } from "@/lib/server/sharedStore";
import { rateLimit } from "@/lib/analytics/server/rateLimit";

/**
 * Login rate limiting that holds across all server instances (with a shared store) and that an attacker
 * cannot use to lock the real administrator out.
 *
 * Attempts are split by whether the browser carries a valid, signed device cookie, which is issued only
 * after a successful sign-in (OWASP "device cookies"; it cannot be forged without ADMIN_SESSION_SECRET):
 *  - a known device has only its own bucket, so nothing an attacker does (even from the same IP address,
 *    e.g. a shared office connection) can fill it;
 *  - unknown devices are counted per IP address (IPv6 by /64, since one connection usually owns a whole /64)
 *    and, all together, in one account-wide bucket that caps distributed guessing (botnets).
 * An attacker can therefore at most block sign-ins from browsers that never signed in before, for one window.
 *
 * Buckets are checked and incremented atomically, and a rejected attempt increments nothing, so hitting the
 * IP limit cannot be used to drain the account-wide bucket.
 */

export const LOGIN_WINDOW_MS = 15 * 60_000;
export const LOGIN_LIMITS = {
  /** Attempts per IP address (or IPv6 /64) per window. */
  perIp: 5,
  /** Attempts per known device per window. */
  perDevice: 10,
  /** Attempts from all unknown devices together per window. */
  unknownDevices: 30,
} as const;

/** Normalises an IP for rate limiting: IPv4 as is, IPv6 reduced to its /64 prefix. */
export function ipKey(ip: string): string {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = clean.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  if (!clean.includes(":")) return clean.slice(0, 64) || "unknown";
  const [head, tail = ""] = clean.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = clean.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups
    .slice(0, 4)
    .map((g) => (g || "0").replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

export function loginBuckets(ip: string, deviceId: string | null): Bucket[] {
  if (deviceId) return [{ key: `login:device:${deviceId}`, limit: LOGIN_LIMITS.perDevice, windowMs: LOGIN_WINDOW_MS }];
  return [
    { key: `login:ip:${ipKey(ip)}`, limit: LOGIN_LIMITS.perIp, windowMs: LOGIN_WINDOW_MS },
    { key: "login:unknown-devices", limit: LOGIN_LIMITS.unknownDevices, windowMs: LOGIN_WINDOW_MS },
  ];
}

/** Per-instance fallback, used without a shared store or while it is unreachable. */
const fallback = new MemoryStore();

export async function consumeLoginAttempt(ip: string, deviceId: string | null): Promise<ConsumeResult & { shared: boolean }> {
  // Cheap per-instance shield first: a single address hammering one instance never reaches the shared store,
  // which keeps the store's free command quota out of an attacker's reach.
  const shield = deviceId
    ? rateLimit(`login-shield:device:${deviceId}`, LOGIN_LIMITS.perDevice, LOGIN_WINDOW_MS)
    : rateLimit(`login-shield:${ipKey(ip)}`, LOGIN_LIMITS.perIp, LOGIN_WINDOW_MS);
  if (!shield.ok) return { ok: false, retryAfterSec: shield.retryAfterSec, blockedKey: deviceId ? "login:device" : "login:ip", shared: false };
  const buckets = loginBuckets(ip, deviceId);
  const store = sharedStore();
  if (store) {
    try {
      return { ...(await store.consume(buckets)), shared: true };
    } catch {
      console.error("[auth] shared store unavailable; using per-instance login limits");
    }
  }
  return { ...(await fallback.consume(buckets)), shared: false };
}

/** Tests only. */
export function resetLoginFallback(): void {
  (fallback as unknown as { counters: Map<string, unknown> }).counters.clear();
}
