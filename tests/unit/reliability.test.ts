// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { billingPeriod, parseBillingAnchor, usageStatus } from "@/lib/analytics/aggregate/usage";
import { dedupeEngagement, type EngagementRow } from "@/lib/analytics/aggregate/model";
import { PageEngagement } from "@/lib/analytics/client/engagement";
import { ENGAGEMENT } from "@/lib/analytics/constants";
import type { EngagementPayload } from "@/lib/analytics/types";

// Regression tests for the reliability, performance and analytics findings of the final pre-handover test
// (November 2026).

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
const posthogMock = {
  init: vi.fn(),
  capture: vi.fn(),
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
  reset: vi.fn(),
  set_config: vi.fn(),
  stopSessionRecording: vi.fn(),
  startSessionRecording: vi.fn(),
  get_distinct_id: () => "anon",
};
let posthogImported = 0;
vi.mock("posthog-js", () => {
  posthogImported += 1;
  return { default: posthogMock };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("billing period (PostHog bills from a UTC anchor time)", () => {
  // The real project's period starts on the 28th at 10:48 UTC.
  const anchor = parseBillingAnchor("2026-11-28T10:48:00Z")!;

  it("starts and ends at the exact UTC time, not at midnight or in the dashboard's time zone", () => {
    expect(anchor).toEqual({ day: 28, hour: 10, minute: 48, second: 0 });
    const p = billingPeriod(new Date("2026-11-30T09:00:00Z"), anchor);
    expect(p.start.toISOString()).toBe("2026-11-28T10:48:00.000Z");
    expect(p.end.toISOString()).toBe("2026-12-28T10:48:00.000Z");
    // Just before the anchor time on the 28th still belongs to the previous period.
    expect(billingPeriod(new Date("2026-11-28T10:47:59Z"), anchor).start.toISOString()).toBe("2026-10-28T10:48:00.000Z");
    expect(billingPeriod(new Date("2026-11-28T10:48:00Z"), anchor).start.toISOString()).toBe("2026-11-28T10:48:00.000Z");
    // 00:30 in Dubai on the 29th is still the 28th in UTC: the UTC anchor decides, not ANALYTICS_TIMEZONE.
    expect(billingPeriod(new Date("2026-11-28T20:30:00Z"), anchor).start.toISOString()).toBe("2026-11-28T10:48:00.000Z");
    // Across a year boundary.
    expect(billingPeriod(new Date("2027-01-05T00:00:00Z"), anchor).start.toISOString()).toBe("2026-12-28T10:48:00.000Z");
  });

  it("converts anchors given with an offset to UTC and rejects ones without a time zone", () => {
    expect(parseBillingAnchor("2026-11-28T14:48:00+04:00")).toEqual(anchor);
    expect(parseBillingAnchor("2026-11-28T10:48")).toBeNull();
    expect(parseBillingAnchor("28")).toBeNull();
    expect(parseBillingAnchor(undefined)).toBeNull();
  });

  it("starts on the last day of months without the anchor day", () => {
    const a31 = parseBillingAnchor("2026-01-31T08:00:00Z")!;
    const feb = billingPeriod(new Date("2026-03-10T00:00:00Z"), a31);
    expect(feb.start.toISOString()).toBe("2026-02-28T08:00:00.000Z");
    expect(feb.end.toISOString()).toBe("2026-03-31T08:00:00.000Z");
  });

  it("keeps the day-only setting (00:00 UTC) as a fallback", () => {
    const p = billingPeriod(new Date("2026-11-30T00:00:00Z"), 28);
    expect(p.start.toISOString()).toBe("2026-11-28T00:00:00.000Z");
  });

  it("is what the usage check queries from", async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
    vi.stubEnv("POSTHOG_PROJECT_ID", "1");
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_test");
    vi.stubEnv("ANALYTICS_BILLING_DAY", "1");
    vi.stubEnv("ANALYTICS_BILLING_PERIOD_START", "2026-11-28T10:48:00Z");
    const queries: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      queries.push(JSON.parse(String(init.body)).query.query);
      return new Response(JSON.stringify({ columns: ["event", "c"], results: [["$pageview", 10]] }));
    }));
    const { usage } = await import("@/lib/analytics/server/reports");
    const u = await usage();
    expect(u.period.start.toISOString()).toBe("2026-11-28T10:48:00.000Z");
    expect(queries[0]).toContain("timestamp >= toDateTime('2026-11-28T10:48:00Z')");
    // Billing counts every event, including test traffic: the usage query must not filter it out.
    expect(queries[0]).not.toContain("sa_test");
  });
});

describe("free-tier protection fails safely", () => {
  const base = { events: 1000, recordings: 10, eventLimit: 1_000_000, recordingLimit: 5000, periodStart: new Date("2026-11-28T10:48:00Z"), periodEnd: new Date("2026-12-28T10:48:00Z"), now: new Date("2026-11-30T00:00:00Z"), reduceAt: 0.8, pauseAt: 0.95, override: "auto" };

  it("pauses recordings when recording usage is unknown", () => {
    expect(usageStatus(base).replayAllowed).toBe(true);
    const unknown = usageStatus({ ...base, recordings: null });
    expect(unknown.replayAllowed).toBe(false);
    expect(unknown.warnings.join(" ")).toMatch(/could not be checked/);
  });

  async function loadStatus(env: Record<string, string>, fetchImpl: () => Promise<Response>) {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    vi.stubGlobal("fetch", vi.fn(fetchImpl));
    return import("@/lib/analytics/server/trackingStatus");
  }

  it("tracks reduced (no recordings, no mouse movement) when PostHog cannot be asked", async () => {
    const t = await loadStatus({ POSTHOG_PROJECT_ID: "", POSTHOG_PERSONAL_API_KEY: "" }, async () => new Response("{}"));
    const { status, fallback } = await t.trackingStatus();
    expect(fallback).toBe(true);
    expect(status).toMatchObject({ level: "reduced", replaySampleRate: 0, mouseTracking: false });
    const down = await loadStatus({ POSTHOG_PROJECT_ID: "1", POSTHOG_PERSONAL_API_KEY: "phx" }, async () => {
      throw new Error("network");
    });
    expect((await down.trackingStatus()).status).toMatchObject({ level: "reduced", replaySampleRate: 0, mouseTracking: false });
  });

  it("stays paused when the last successful check said paused", async () => {
    let fail = false;
    const t = await loadStatus({ POSTHOG_PROJECT_ID: "1", POSTHOG_PERSONAL_API_KEY: "phx", ANALYTICS_MONTHLY_EVENT_LIMIT: "1000" }, async () => {
      if (fail) throw new Error("down");
      return new Response(JSON.stringify({ columns: ["event", "c", "c"], results: [["$pageview", 990, 990]] }));
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
    expect((await t.trackingStatus()).status.level).toBe("paused");
    fail = true;
    // Past every cache (status 10 min, usage counts 15 min): PostHog is now unreachable.
    vi.setSystemTime(new Date("2026-11-30T12:16:00Z"));
    const later = await t.trackingStatus();
    expect(later).toMatchObject({ fallback: true, status: { level: "paused" } });
  });

  it("caches a fallback for one minute only, so tracking recovers quickly", async () => {
    let fail = true;
    const t = await loadStatus({ POSTHOG_PROJECT_ID: "1", POSTHOG_PERSONAL_API_KEY: "phx" }, async () => {
      if (fail) throw new Error("down");
      return new Response(JSON.stringify({ columns: ["event", "c"], results: [["$pageview", 5]] }));
    });
    expect((await t.trackingStatus()).fallback).toBe(true);
    fail = false;
    expect((await t.trackingStatus(Date.now() + 30_000)).fallback).toBe(true);
    const recovered = await t.trackingStatus(Date.now() + 61_000);
    expect(recovered).toMatchObject({ fallback: false, status: { level: "full", mouseTracking: true } });
  });

  it("the status route serves fallbacks with a short cache lifetime", async () => {
    vi.resetModules();
    vi.stubEnv("POSTHOG_PROJECT_ID", "");
    const { GET } = await import("@/app/api/analytics/status/route");
    const res = await GET(new Request("https://sportify.academy/api/analytics/status", { headers: { "x-real-ip": "1.1.1.1" } }));
    expect(res.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=60");
    expect(await res.json()).toMatchObject({ level: "reduced", replaySampleRate: 0 });
  });
});

describe("test traffic is excluded from every regular report", () => {
  it("adds the exclusion to every query behind every report, export, journey, recording and conversion view", async () => {
    vi.resetModules();
    vi.stubEnv("POSTHOG_PROJECT_ID", "1");
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_test");
    const queries: { name: string; query: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("/actions/")) return new Response(JSON.stringify({ results: [] }));
      const body = JSON.parse(String(init.body));
      queries.push({ name: body.name, query: body.query.query });
      return new Response(JSON.stringify({ columns: [], results: [] }));
    }));
    const reports = await import("@/lib/analytics/server/reports");
    const { parseParams } = await import("@/lib/analytics/server/request");
    const p = parseParams(new URL("https://sportify.academy/api/admin/analytics/x?range=7d"));
    const withPath = { ...p, path: "/" };
    await Promise.all([
      reports.overviewReport(p),
      reports.realtime(p.traffic),
      reports.visitorsReport(p),
      reports.pagesReport(p),
      reports.pageReport(withPath),
      reports.sectionsReport(p),
      reports.heatmapReport(withPath),
      reports.recordingsReport(p),
      reports.journeysReport(p),
      reports.conversionsReportFor(p),
      reports.sourcesReportFor(p),
      reports.performanceReportFor(p),
      reports.insightsReport(p),
      reports.pageList(p),
    ]);
    // CSV exports use the same report functions through the same request parsing.
    const exportRoute = await import("@/app/api/admin/analytics/export/route");
    expect(exportRoute.GET).toBeTypeOf("function");

    const names = new Set(queries.map((q) => q.name));
    for (const n of ["pageviews", "engagement", "page_engagement", "interactions", "totals", "returning", "realtime", "recordings"]) expect(names).toContain(`sportify_dashboard_${n}`);
    for (const q of queries) {
      if (q.name === "sportify_dashboard_recordings") continue;
      expect(q.query, q.name).toContain("isNull(properties.sa_test)");
    }
    // The returning-visitor subquery is filtered on both sides.
    const returning = queries.find((q) => q.name === "sportify_dashboard_returning")!.query;
    expect(returning.match(/isNull\(properties\.sa_test\)/g)).toHaveLength(2);
  });

  it("lists recordings only for visits built from filtered events", async () => {
    vi.resetModules();
    vi.stubEnv("POSTHOG_PROJECT_ID", "1");
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_test");
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("/actions/")) return new Response(JSON.stringify({ results: [] }));
      const body = JSON.parse(String(init.body));
      // The replay table has a recording for a test session; no visitor events exist for it (they were filtered).
      if (body.name === "sportify_dashboard_recordings") return new Response(JSON.stringify({ columns: ["session_id"], results: [["test-session"]] }));
      return new Response(JSON.stringify({ columns: [], results: [] }));
    }));
    const reports = await import("@/lib/analytics/server/reports");
    const { parseParams } = await import("@/lib/analytics/server/request");
    const r = await reports.recordingsReport(parseParams(new URL("https://sportify.academy/x?range=7d")));
    expect(r.sessions).toEqual([]);
  });
});

describe("engagement checkpoints", () => {
  beforeEach(() => {
    document.body.innerHTML = `<main><section data-analytics-section="hero"><h2>Hero</h2></section></main>`;
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  function setup() {
    let now = 0;
    const sent: EngagementPayload[] = [];
    const tracker = new PageEngagement({ path: location.pathname, level: "full", mouseTracking: false, send: (p) => sent.push(p), now: () => now });
    tracker.start();
    const run = (ms: number, input = true) => {
      for (let t = 0; t < ms; t += 1000) {
        now += 1000;
        if (input) window.dispatchEvent(new Event("keydown"));
        tracker.tick(true);
      }
    };
    return { tracker, sent, run };
  }

  it("sends nothing for a short page view until it ends", () => {
    const { tracker, sent, run } = setup();
    run(8000);
    expect(sent).toHaveLength(0);
    tracker.finish();
    expect(sent.map((p) => p.trigger)).toEqual(["final"]);
  });

  it("sends a checkpoint at 10 s, 60 s and 4 min of active time, so a lost exit event loses little", () => {
    const { tracker, sent, run } = setup();
    run(10_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ trigger: "checkpoint", final: false, seq: 1 });
    expect(sent[0].active_ms).toBeGreaterThanOrEqual(ENGAGEMENT.engagedSessionMs);
    run(60_000);
    run(200_000);
    expect(sent.filter((p) => p.trigger === "checkpoint").map((p) => Math.round(p.active_ms / 1000))).toEqual([10, 60, 240]);
    // Idle time does not trigger checkpoints (no input = no active time).
    run(600_000, false);
    expect(sent).toHaveLength(3);
    tracker.finish();
    expect(sent.map((p) => p.seq)).toEqual([1, 2, 3, 4]);
    expect(sent.length).toBeLessThanOrEqual(ENGAGEMENT.maxSnapshotsPerView);
  });

  it("does not send a checkpoint just before or after a hidden or final snapshot", () => {
    const { tracker, sent, run } = setup();
    run(9000);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sent.map((p) => p.trigger)).toEqual(["hidden"]);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    run(2000); // passes 10 s, but only 2 s after the hidden snapshot
    expect(sent).toHaveLength(1);
    run(9000);
    expect(sent.map((p) => p.trigger)).toEqual(["hidden", "checkpoint"]);
    tracker.finish();
    expect(sent.map((p) => p.trigger)).toEqual(["hidden", "checkpoint", "final"]);
  });

  it("counts each page view once: the dashboard keeps only the latest cumulative snapshot", () => {
    const { tracker, sent, run } = setup();
    run(70_000);
    tracker.finish();
    const rows: EngagementRow[] = sent.map((p, i) => ({ t: i, did: "d", sid: "s", pvId: p.pv_id, seq: p.seq, path: p.path, device: "desktop", activeMs: p.active_ms, totalMs: p.total_ms, maxScroll: 0, sections: [], lastSection: "", clicks: [], clickCount: 0, rageCount: 0, deadCount: 0, mouse: [], jsErrors: 0 }));
    // Arrival order does not matter (a beacon can overtake a batched checkpoint).
    const deduped = dedupeEngagement([...rows].reverse());
    expect(deduped).toHaveLength(1);
    expect(deduped[0].seq).toBe(sent.length);
    expect(deduped[0].activeMs).toBe(sent[sent.length - 1].active_ms);
  });
});

describe("PostHog loads when the browser is idle, without losing events", () => {
  const consent = { analytics: true, replay: true, v: 1, at: new Date().toISOString() };
  const status = { level: "full", replaySampleRate: 1, mouseTracking: true, customClickConversions: [] };

  async function load() {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_ANALYTICS_HOSTS", "localhost");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(status))));
    for (const fn of Object.values(posthogMock)) if (typeof fn === "function" && "mockClear" in fn) fn.mockClear();
    sessionStorage.clear();
    localStorage.clear();
    posthogImported = 0;
    return import("@/lib/analytics/client/tracker");
  }

  it("waits for an idle moment, then sends the buffered page view with its own time and URL", async () => {
    const idle: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => idle.push(cb));
    const t = await load();
    window.history.pushState({}, "", "/test-my-child?gclid=abc&utm_source=ig");
    const c = new t.AnalyticsController();
    c.routeChanged("/test-my-child");
    const started = c.start(consent);
    await vi.waitFor(() => expect(idle.length).toBe(1));
    expect(posthogMock.init).not.toHaveBeenCalled();
    const before = Date.now();
    // The visitor navigates before PostHog has loaded: both page views must survive, each with its own URL.
    window.history.pushState({}, "", "/about");
    c.routeChanged("/about");
    idle.shift()!();
    await vi.waitFor(() => expect(posthogMock.init).toHaveBeenCalled());
    const pageviews = posthogMock.capture.mock.calls.filter((call) => call[0] === "$pageview");
    expect(pageviews.map((call) => call[1].$pathname)).toEqual(["/test-my-child", "/about"]);
    expect(pageviews[0][1].$current_url).toContain("/test-my-child");
    expect(pageviews[0][1].paid_click_id).toBe(true);
    expect(pageviews[1][1].paid_click_id).toBe(false);
    expect(pageviews[0][2].timestamp.getTime()).toBeLessThanOrEqual(before);
    // The ended page view's engagement summary was buffered too.
    expect(posthogMock.capture.mock.calls.some((call) => call[0] === "page_engagement" && call[1].path === "/test-my-child")).toBe(true);
    // PostHog itself no longer captures page views (the controller does), so none are doubled.
    expect(posthogMock.init.mock.calls[0][1].capture_pageview).toBe(false);
    // Session recording starts only at the next idle moment.
    expect(posthogMock.startSessionRecording).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(idle.length).toBe(1));
    idle.shift()!();
    await started;
    expect(posthogMock.startSessionRecording).toHaveBeenCalled();
    c.stop();
  });

  it("loads at once on the visitor's first tap or key press", async () => {
    vi.stubGlobal("requestIdleCallback", () => 0);
    const t = await load();
    const c = new t.AnalyticsController();
    c.routeChanged("/");
    void c.start({ ...consent, replay: false });
    // Not idle yet (the idle callback never fires here): PostHog is not loaded…
    await new Promise((r) => setTimeout(r, 20));
    expect(posthogMock.init).not.toHaveBeenCalled();
    expect(posthogImported).toBe(0);
    // …until the first tap.
    window.dispatchEvent(new Event("pointerdown"));
    await vi.waitFor(() => expect(posthogMock.init).toHaveBeenCalled());
    c.stop();
  });

  it("drops buffered events and never loads PostHog when consent is withdrawn while it is loading", async () => {
    const idle: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => idle.push(cb));
    const t = await load();
    const c = new t.AnalyticsController();
    c.routeChanged("/");
    const started = c.start(consent);
    await vi.waitFor(() => expect(idle.length).toBe(1));
    c.stop();
    idle.shift()!();
    await started;
    expect(posthogMock.init).not.toHaveBeenCalled();
    expect(posthogMock.capture).not.toHaveBeenCalled();
  });

  it("tracks without recordings or mouse movement when the tracking level cannot be fetched", async () => {
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => cb());
    const t = await load();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    const c = new t.AnalyticsController();
    c.routeChanged("/");
    await c.start(consent);
    expect(posthogMock.init).toHaveBeenCalled();
    expect(posthogMock.startSessionRecording).not.toHaveBeenCalled();
    c.stop();
    const engagement = posthogMock.capture.mock.calls.find((call) => call[0] === "page_engagement");
    expect(engagement?.[1].tracking_level).toBe("reduced");
  });
});

describe("homepage heading", () => {
  it("has exactly one H1, visually hidden inside the hero", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { HomeHero } = await import("@/components/home/HomeHero");
    const html = renderToStaticMarkup(React.createElement(HomeHero));
    const h1 = html.match(/<h1[^>]*>[^<]*<\/h1>/g) ?? [];
    expect(h1).toHaveLength(1);
    expect(h1[0]).toContain('class="sr-only"');
    expect(h1[0]).toContain("Sportify Academy");
    expect(html).toMatch(/<section[^>]*aria-labelledby="home-title"[^>]*>\s*<h1/);
  });
});
