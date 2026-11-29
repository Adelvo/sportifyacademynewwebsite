// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regression tests for issues found in the production end-to-end test against the real PostHog project
// (November 2026), and the test-traffic exclusion that keeps that test data out of visitor reports.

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
vi.mock("posthog-js", () => ({ default: posthogMock }));


describe("test-traffic exclusion in dashboard queries", () => {
  it("excludes tagged test events by default and isolates them on request", async () => {
    const { trafficFilter } = await import("@/lib/analytics/server/datasets");
    expect(trafficFilter()).toBe("isNull(properties.sa_test)");
    expect(trafficFilter("real")).toBe("isNull(properties.sa_test)");
    expect(trafficFilter("test")).toBe("isNotNull(properties.sa_test)");
    const { parseParams } = await import("@/lib/analytics/server/request");
    const url = (q: string) => new URL(`https://sportify.academy/api/admin/analytics/pages?${q}`);
    expect(parseParams(url("range=7d")).traffic).toBe("real");
    expect(parseParams(url("range=7d&traffic=test")).traffic).toBe("test");
    expect(parseParams(url("range=7d&traffic=all")).traffic).toBe("real");
  });
});

describe("tracker configuration and consent withdrawal", () => {
  async function load(env: Record<string, string>) {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    return import("@/lib/analytics/client/tracker");
  }
  const consent = { analytics: true, replay: false, v: 1, at: new Date().toISOString() };
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    posthogMock.init.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("turns off every remote-controlled capture the site does not use (project settings cannot re-enable them)", async () => {
    const t = await load({ NEXT_PUBLIC_POSTHOG_KEY: "phc_test", NEXT_PUBLIC_ANALYTICS_HOSTS: "localhost" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ level: "full", replaySampleRate: 0, mouseTracking: true, customClickConversions: [] }))));
    await new t.AnalyticsController().start(consent);
    const config = posthogMock.init.mock.calls[0][1];
    expect(config).toMatchObject({
      autocapture: false,
      capture_heatmaps: false,
      capture_dead_clicks: false,
      capture_performance: false,
      capture_exceptions: false,
      rageclick: false,
      enable_recording_console_log: false,
      disable_session_recording: true,
      disable_capture_url_hashes: true,
      session_recording: { recordHeaders: false, recordBody: false, maskAllInputs: true },
    });
    // posthog-js's own bot filter stays on.
    expect(config.opt_out_useragent_filter).toBeUndefined();
    // Regression (production end-to-end test, Nov 2026): recordings kept the raw landing URL with email, token and
    // phone parameters, because replay URLs bypass before_send.
    const mask = config.session_recording.maskCapturedNetworkRequestFn;
    expect(mask).toBe(t.maskRecordingUrl);
    expect(mask({ name: "https://sportify.academy/?utm_source=ig&email=a%40b.c&token=SECRET123&phone=0501234567#private" })).toEqual({ name: "https://sportify.academy/?utm_source=ig" });
    expect(mask({ name: "https://sportify.academy/reset/me@example.com", url: "https://sportify.academy/x?token=abc" })).toEqual({ name: "https://sportify.academy/reset/:redacted", url: "https://sportify.academy/x" });
  });

  it("removes every PostHog identifier from the browser when consent is withdrawn", async () => {
    const t = await load({ NEXT_PUBLIC_POSTHOG_KEY: "phc_test", NEXT_PUBLIC_ANALYTICS_HOSTS: "localhost" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ level: "full", replaySampleRate: 0, mouseTracking: true, customClickConversions: [] }))));
    const c = new t.AnalyticsController();
    await c.start(consent);
    localStorage.setItem("ph_phc_test_posthog", JSON.stringify({ distinct_id: "a", $device_id: "d" }));
    localStorage.setItem("__ph_opt_in_out_phc_test", "0");
    sessionStorage.setItem("ph_phc_test_window_id", "w");
    document.cookie = "ph_phc_test_posthog=%7B%22distinct_id%22%3A%22a%22%7D; path=/";
    for (const fn of [posthogMock.reset, posthogMock.opt_out_capturing, posthogMock.set_config]) fn.mockClear();
    c.stop();
    expect(posthogMock.reset).toHaveBeenCalledWith(true);
    expect(posthogMock.opt_out_capturing).toHaveBeenCalled();
    expect(posthogMock.set_config).toHaveBeenCalledWith({ persistence: "memory" });
    expect(posthogMock.reset.mock.invocationCallOrder[0]).toBeLessThan(posthogMock.opt_out_capturing.mock.invocationCallOrder[0]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith("ph_"))).toEqual([]);
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith("ph_"))).toEqual([]);
    expect(document.cookie).not.toContain("ph_phc_test_posthog");
    expect(localStorage.getItem("__ph_opt_in_out_phc_test")).toBe("0");
    // Consenting again in the same tab stores an identifier again.
    posthogMock.set_config.mockClear();
    await c.start(consent);
    expect(posthogMock.set_config).toHaveBeenCalledWith({ persistence: "localStorage+cookie" });
    expect(posthogMock.opt_in_capturing).toHaveBeenCalled();
  });

});

describe("PostHog query client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  // Regression (production end-to-end test, Nov 2026): PostHog served an hour-old cached answer for the usage
  // query (its text is constant for a billing period), so Settings showed 0 events and free-tier protection lagged.
  it("always asks PostHog for a recomputed result", async () => {
    vi.stubEnv("POSTHOG_PROJECT_ID", "1");
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_test");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ columns: ["c"], results: [[5]] })));
    vi.stubGlobal("fetch", fetchMock);
    const { hogql } = await import("@/lib/analytics/server/posthog");
    expect((await hogql("usage", "SELECT 5 AS c")).rows).toEqual([{ c: 5 }]);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.refresh).toBe("force_blocking");
  });
});

describe("sitemap", () => {
  it("lists the Early Years PE Conference page and leaves out /report", async () => {
    const { default: sitemap } = await import("@/app/sitemap");
    const urls = sitemap().map((e) => e.url);
    expect(urls).toContain("https://sportify.academy/early-years-pe-conference");
    expect(urls.some((u) => u.endsWith("/report"))).toBe(false);
  });
});
