import { describe, expect, it } from "vitest";
import { classifyChannel } from "@/lib/analytics/classify";
import { deviceFromWidth } from "@/lib/analytics/constants";
import { isValidPath } from "@/lib/analytics/publicPages";
import { bucketKeys, localDayKey, resolveRange, startOfDay } from "@/lib/analytics/ranges";
import { cleanLabel, hasPaidClickId, isExcludedPath, sanitizePath, sanitizeUrl } from "@/lib/analytics/sanitize";
import { toCsv } from "@/lib/analytics/aggregate/csv";
import { billingPeriod, usageStatus } from "@/lib/analytics/aggregate/usage";
import { hashPassword, safeEqual, verifyPassword } from "@/lib/auth/password";
import { signSession, verifySession } from "@/lib/auth/session";
import { rateLimit, resetRateLimits } from "@/lib/analytics/server/rateLimit";

describe("URL sanitising", () => {
  it("keeps only UTM parameters and drops fragments, credentials and tokens", () => {
    const out = sanitizeUrl("https://user:pw@sportify.academy/report?token=abc&email=a%40b.com&utm_source=ig&utm_medium=social&gclid=XYZ#section");
    expect(out).toBe("https://sportify.academy/report?utm_source=ig&utm_medium=social");
  });
  it("redacts path segments that look like emails, numbers or tokens", () => {
    expect(sanitizePath("/reset/john@example.com")).toBe("/reset/:redacted");
    expect(sanitizePath("/order/12345678")).toBe("/order/:redacted");
    expect(sanitizePath("/t/abcdefghijklmnopqrstuvwxyz0123456789ABCD")).toBe("/t/:redacted");
    expect(sanitizePath("/test-my-child/")).toBe("/test-my-child");
    expect(sanitizePath("/")).toBe("/");
  });
  it("detects paid click ids", () => {
    expect(hasPaidClickId("?gclid=1")).toBe(true);
    expect(hasPaidClickId("?FBCLID=1")).toBe(true);
    expect(hasPaidClickId("?utm_source=x")).toBe(false);
  });
  it("excludes admin and API paths", () => {
    expect(isExcludedPath("/admin")).toBe(true);
    expect(isExcludedPath("/admin/analytics")).toBe(true);
    expect(isExcludedPath("/api/x")).toBe(true);
    expect(isExcludedPath("/administrator-guide")).toBe(false);
    expect(isExcludedPath("/about")).toBe(false);
  });
  it("scrubs emails and phone numbers from labels", () => {
    expect(cleanLabel("Call +971 54 201 0201 now")).toBe("Call [number] now");
    expect(cleanLabel("Mail info@x.com")).toBe("Mail [email]");
    expect(cleanLabel("  Book   your\n test ")).toBe("Book your test");
  });
  it("validates dashboard paths", () => {
    expect(isValidPath("/test-my-child")).toBe(true);
    expect(isValidPath("/")).toBe(true);
    expect(isValidPath("about")).toBe(false);
    expect(isValidPath("/../etc")).toBe(false);
    expect(isValidPath("/a'b")).toBe(false);
  });
});

describe("traffic channels", () => {
  const host = "sportify.academy";
  it.each([
    [{}, "Direct"],
    [{ referringDomain: "$direct" }, "Direct"],
    [{ referringDomain: "www.google.com" }, "Organic search"],
    [{ referringDomain: "l.instagram.com" }, "Social media"],
    [{ referringDomain: "partner.example" }, "Referral"],
    [{ referringDomain: "sportify.academy" }, "Internal"],
    [{ utmMedium: "cpc", utmSource: "google" }, "Paid advertising"],
    [{ paidClickId: true, referringDomain: "www.google.com" }, "Paid advertising"],
    [{ utmMedium: "email" }, "Email"],
    [{ utmSource: "newsletter" }, "Email"],
    [{ utmMedium: "social", utmSource: "fb" }, "Social media"],
    [{ utmSource: "instagram" }, "Social media"],
  ] as const)("%o → %s", (input, expected) => {
    expect(classifyChannel({ ...input, siteHost: host })).toBe(expected);
  });
});

describe("devices", () => {
  it("uses the site's breakpoints", () => {
    expect(deviceFromWidth(390)).toBe("mobile");
    expect(deviceFromWidth(820)).toBe("tablet");
    expect(deviceFromWidth(1024)).toBe("desktop");
  });
});

describe("date ranges (Asia/Dubai)", () => {
  const tz = "Asia/Dubai";
  const now = new Date("2026-11-28T10:17:00Z"); // 14:17 in Dubai
  it("starts today at local midnight", () => {
    const r = resolveRange({ preset: "today" }, tz, 365, now);
    expect(r.from.toISOString()).toBe("2026-11-27T20:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-11-28T10:17:00.000Z");
    // The cache key is shared within 5 minutes.
    expect(resolveRange({ preset: "today" }, tz, 365, new Date("2026-11-28T10:19:59Z")).key).toBe(r.key);
    expect(r.bucket).toBe("hour");
    expect(r.previous?.to.toISOString()).toBe(r.from.toISOString());
  });
  it("yesterday is a full local day", () => {
    const r = resolveRange({ preset: "yesterday" }, tz, 365, now);
    expect(r.from.toISOString()).toBe("2026-11-26T20:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-11-27T20:00:00.000Z");
  });
  it("last 7 days includes today", () => {
    const r = resolveRange({ preset: "7d" }, tz, 365, now);
    expect(localDayKey(r.from, tz)).toBe("2026-11-22");
    expect(bucketKeys(r)).toHaveLength(7);
    expect(r.bucket).toBe("day");
  });
  it("custom ranges include the end date and reject bad input", () => {
    const r = resolveRange({ preset: "custom", from: "2026-11-01", to: "2026-11-10" }, tz, 365, now);
    expect(r.from.toISOString()).toBe("2026-10-31T20:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-11-10T20:00:00.000Z");
    expect(bucketKeys(r)).toHaveLength(10);
    expect(() => resolveRange({ preset: "custom", from: "2026-11-10", to: "2026-11-01" }, tz, 365, now)).toThrow();
    expect(() => resolveRange({ preset: "custom", from: "x" }, tz, 365, now)).toThrow();
  });
  it("all time is capped by retention and has no comparison", () => {
    const r = resolveRange({ preset: "all" }, tz, 30, now);
    expect(r.previous).toBeNull();
    expect(Math.round((now.getTime() - r.from.getTime()) / 86_400_000)).toBe(31);
  });
  it("unknown presets fall back to 30 days", () => {
    expect(resolveRange({ preset: "nonsense" }, tz, 365, now).preset).toBe("30d");
  });
  it("handles DST zones", () => {
    const d = startOfDay(new Date("2026-03-29T12:00:00Z"), "Europe/Berlin");
    expect(d.toISOString()).toBe("2026-03-28T23:00:00.000Z");
  });
});

describe("admin auth", () => {
  it("hashes and verifies passwords with scrypt", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("scrypt:16384:8:1:")).toBe(true);
    expect(hash).not.toContain("$");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(await verifyPassword("x", "scrypt:1:1:1:a:b")).toBe(false);
  });
  it("compares usernames safely", () => {
    expect(safeEqual("admin", "admin")).toBe(true);
    expect(safeEqual("admin", "admim")).toBe(false);
    expect(safeEqual("admin", "administrator")).toBe(false);
  });
  it("signs sessions and rejects tampering, wrong secrets and expiry", async () => {
    const secret = "s".repeat(40);
    const now = 1_800_000_000;
    const token = await signSession({ u: "admin", iat: now, exp: now + 60 }, secret);
    expect(await verifySession(token, secret, now)).toMatchObject({ u: "admin" });
    expect(await verifySession(token, "t".repeat(40), now)).toBeNull();
    expect(await verifySession(token, secret, now + 61)).toBeNull();
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ u: "root", iat: now, exp: now + 9999 })).toString("base64url");
    expect(await verifySession(`${forged}.${sig}`, secret, now)).toBeNull();
    expect(await verifySession(`${body}.`, secret, now)).toBeNull();
    expect(await verifySession(undefined, secret, now)).toBeNull();
    expect(await verifySession(token, null, now)).toBeNull();
  });
});

describe("rate limiting", () => {
  it("allows up to the limit in the window", () => {
    resetRateLimits();
    const t = 1_000_000;
    for (let i = 0; i < 5; i += 1) expect(rateLimit("k", 5, 60_000, t + i).ok).toBe(true);
    const blocked = rateLimit("k", 5, 60_000, t + 10);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(rateLimit("k", 5, 60_000, t + 60_001).ok).toBe(true);
    expect(rateLimit("other", 5, 60_000, t).ok).toBe(true);
  });
});

describe("CSV", () => {
  it("quotes, escapes and neutralises formulas", () => {
    const csv = toCsv([{ a: 'x,"y"', b: "=HYPERLINK()", c: 1.5, d: null }]);
    expect(csv).toBe('a,b,c,d\r\n"x,""y""",\'=HYPERLINK(),1.5000,\r\n');
  });
});

describe("free-tier protection", () => {
  const base = {
    recordings: 100,
    eventLimit: 1_000_000,
    recordingLimit: 5000,
    periodStart: new Date("2026-11-01T00:00:00Z"),
    periodEnd: new Date("2026-12-01T00:00:00Z"),
    reduceAt: 0.8,
    pauseAt: 0.95,
    override: "auto",
  };
  it("is full within limits", () => {
    const s = usageStatus({ ...base, events: 100_000, now: new Date("2026-11-15T00:00:00Z") });
    expect(s.level).toBe("full");
    expect(s.replayAllowed).toBe(true);
    expect(s.warnings).toHaveLength(0);
  });
  it("reduces when the pace would exceed the limit", () => {
    const s = usageStatus({ ...base, events: 600_000, now: new Date("2026-11-10T00:00:00Z") });
    expect(s.level).toBe("reduced");
    expect(s.replayAllowed).toBe(false);
    expect(s.warnings.length).toBeGreaterThan(0);
  });
  it("reduces at 80% and pauses at 95%", () => {
    expect(usageStatus({ ...base, events: 820_000, now: new Date("2026-11-29T00:00:00Z") }).level).toBe("reduced");
    expect(usageStatus({ ...base, events: 960_000, now: new Date("2026-11-29T00:00:00Z") }).level).toBe("paused");
  });
  it("stops recordings separately when their limit is near", () => {
    const s = usageStatus({ ...base, events: 10_000, recordings: 4200, now: new Date("2026-11-29T00:00:00Z") });
    expect(s.level).toBe("full");
    expect(s.replayAllowed).toBe(false);
  });
  it("respects a manual override", () => {
    expect(usageStatus({ ...base, events: 0, override: "paused", now: new Date("2026-11-02T00:00:00Z") }).level).toBe("paused");
  });
  it("computes the billing period from the billing day", () => {
    const p = billingPeriod(new Date("2026-11-03T00:00:00Z"), 15);
    expect(p.start.toISOString()).toBe("2026-10-15T00:00:00.000Z");
    expect(p.end.toISOString()).toBe("2026-11-15T00:00:00.000Z");
  });
});
