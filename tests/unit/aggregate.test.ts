import { describe, expect, it } from "vitest";
import { conversionsReport } from "@/lib/analytics/aggregate/conversions";
import { heatmapData } from "@/lib/analytics/aggregate/heatmap";
import { behaviorInsights } from "@/lib/analytics/aggregate/insights";
import { funnel, journeys } from "@/lib/analytics/aggregate/journeys";
import { dedupeEngagement, jsonArray, median, quantile, type EngagementRow, type InteractionRow, type PageviewRow } from "@/lib/analytics/aggregate/model";
import { elementStats, pageDetail, pageStats, sectionStats } from "@/lib/analytics/aggregate/pages";
import { performanceReport } from "@/lib/analytics/aggregate/performance";
import { realtimeReport } from "@/lib/analytics/aggregate/realtime";
import { buildSessions, filterSessions, kpis, sourcesReport, timeseries } from "@/lib/analytics/aggregate/sessions";
import { resolveRange } from "@/lib/analytics/ranges";
import type { ClickPoint, SectionStat } from "@/lib/analytics/types";

const T0 = Date.parse("2026-11-20T08:00:00Z");
const min = 60_000;

function pv(sid: string, did: string, t: number, path: string, extra: Partial<PageviewRow> = {}): PageviewRow {
  return { t, did, sid, path, refDomain: "", utmSource: "", utmMedium: "", utmCampaign: "", paid: false, browser: "Chrome", os: "Mac OS X", device: "desktop", screen: "1440×900", countryCode: "AE", country: "United Arab Emirates", region: "Dubai", ...extra };
}

function sec(id: string, ms: number, r: 0 | 1, top: number, c = 0): SectionStat {
  return { id, ms, r, top, h: 0.2, c };
}

function click(s: string, e: string, extra: Partial<ClickPoint> = {}): ClickPoint {
  return { s, e, ex: 0.5, ey: 0.5, sx: 0.5, sy: 0.5, px: 0.5, py: 0.1, k: "button", i: 1, d: 0, r: 0, f: 0, l: "Book", ...extra };
}

function eng(sid: string, did: string, t: number, path: string, extra: Partial<EngagementRow> = {}): EngagementRow {
  return { t, did, sid, pvId: `${sid}-${t}`, seq: 1, path, device: "desktop", activeMs: 20_000, totalMs: 30_000, maxScroll: 60, sections: [], lastSection: "", clicks: [], clickCount: 0, rageCount: 0, deadCount: 0, mouse: [], jsErrors: 0, ...extra };
}

function ev(sid: string, did: string, t: number, event: string, extra: Partial<InteractionRow> = {}): InteractionRow {
  return { t, did, sid, event, type: "", customName: "", booking: false, label: "", section: "", path: "/", formId: "", fieldsTouched: 0, lastField: "", message: "", source: "", ...extra };
}

// Visit A: lands on /, goes to /test-my-child, clicks WhatsApp (goal). Google search.
// Visit B: one page, 3 s active, leaves (bounce). Instagram, mobile.
// Visit C: returning visitor B, starts the form and abandons it.
const pageviews = [
  pv("A", "v1", T0, "/", { refDomain: "www.google.com" }),
  pv("A", "v1", T0 + min, "/test-my-child", { refDomain: "www.google.com" }),
  pv("B", "v2", T0 + 5 * min, "/", { refDomain: "l.instagram.com", device: "mobile" }),
  pv("C", "v2", T0 + 120 * min, "/report", { utmSource: "newsletter", utmMedium: "email", device: "mobile" }),
];
const engagement = [
  eng("A", "v1", T0 + min - 1000, "/", { sections: [sec("hero", 8000, 1, 0, 1), sec("faq", 0, 0, 0.7)], lastSection: "hero", clicks: [click("hero", "a:1")], clickCount: 1 }),
  eng("A", "v1", T0 + 3 * min, "/test-my-child", { sections: [sec("prices", 15000, 1, 0.3)], lastSection: "prices", lcp: 1800 }),
  eng("B", "v2", T0 + 5 * min + 4000, "/", { activeMs: 3000, maxScroll: 20, sections: [sec("hero", 3000, 1, 0), sec("faq", 0, 0, 0.7)], lastSection: "hero", lcp: 5200, device: "mobile" }),
  // An earlier snapshot of the same page view (tab hidden then shown): must be replaced by seq 2.
  { ...eng("C", "v2", T0 + 121 * min, "/report", { device: "mobile", activeMs: 1000 }), pvId: "C-pv", seq: 1 },
  { ...eng("C", "v2", T0 + 125 * min, "/report", { device: "mobile", activeMs: 40_000, sections: [sec("form", 30000, 1, 0.2, 2)], lastSection: "form" }), pvId: "C-pv", seq: 2 },
];
const interactions = [
  ev("A", "v1", T0 + 2 * min, "conversion", { type: "whatsapp_click", label: "Book on WhatsApp", booking: true, path: "/test-my-child", section: "prices" }),
  ev("A", "v1", T0 + 2 * min, "conversion", { type: "cta_click", label: "Our offers", path: "/", section: "hero" }),
  ev("C", "v2", T0 + 122 * min, "form_start", { formId: "report-qr", path: "/report" }),
  ev("C", "v2", T0 + 125 * min, "form_abandon", { formId: "report-qr", path: "/report", lastField: "child_name" }),
];

const deduped = dedupeEngagement(engagement);
const sessions = buildSessions(pageviews, deduped, interactions, { returningIds: new Set(), siteHost: "sportify.academy" });
const byId = Object.fromEntries(sessions.map((x) => [x.id, x]));

describe("model helpers", () => {
  it("keeps the latest snapshot per page view", () => {
    expect(deduped).toHaveLength(4);
    expect(deduped.find((e) => e.pvId === "C-pv")?.activeMs).toBe(40_000);
  });
  it("parses JSON arrays from HogQL strings", () => {
    expect(jsonArray('[{"id":"hero"}]')).toEqual([{ id: "hero" }]);
    expect(jsonArray([1, 2])).toEqual([1, 2]);
    expect(jsonArray("not json")).toEqual([]);
    expect(jsonArray(null)).toEqual([]);
  });
  it("computes quantiles", () => {
    expect(median([1, 3, 2])).toBe(2);
    expect(quantile([0, 10], 0.75)).toBe(7.5);
    expect(median([])).toBe(0);
  });
});

describe("sessions", () => {
  it("builds visits with entry, exit, sources and goals", () => {
    expect(sessions).toHaveLength(3);
    expect(byId.A).toMatchObject({ entry: "/", exit: "/test-my-child", pageviews: 2, goal: true, goalCount: 1, channel: "Organic search", engaged: true, bounce: false });
    expect(byId.A.conversions).toEqual(["whatsapp_click", "cta_click"]);
    expect(byId.B).toMatchObject({ bounce: true, channel: "Social media", device: "mobile", exitSection: "hero" });
    expect(byId.C).toMatchObject({ channel: "Email", formsStarted: 1, formsAbandoned: 1, goal: false, exitSection: "form" });
  });
  it("marks visitors with several visits as returning", () => {
    expect(byId.B.returning).toBe(true);
    expect(byId.C.returning).toBe(true);
    expect(byId.A.returning).toBe(false);
  });
  it("uses visitors seen before the range as returning", () => {
    const s = buildSessions(pageviews, deduped, interactions, { returningIds: new Set(["v1"]) });
    expect(s.find((x) => x.id === "A")?.returning).toBe(true);
  });
  it("counts page-visit custom conversions as goals", () => {
    const s = buildSessions(pageviews, deduped, interactions, { customPageRules: [{ name: "Report page", match: "/report" }] });
    const c = s.find((x) => x.id === "C")!;
    expect(c.goal).toBe(true);
    expect(c.conversions).toContain("custom:Report page");
    const prefix = buildSessions(pageviews, deduped, interactions, { customPageRules: [{ name: "Test", match: "/test*" }] });
    expect(prefix.find((x) => x.id === "A")?.conversions).toContain("custom:Test");
  });
  it("computes KPIs", () => {
    const k = kpis(sessions, { pageviews: 4, visitors: 2, sessions: 3 }, { timeZone: "Asia/Dubai" });
    expect(k.uniqueVisitors).toBe(2);
    expect(k.totalVisitors).toBe(2); // v2's two visits are on the same day
    expect(k.bounceRate).toBeCloseTo(1 / 3);
    expect(k.conversionRate).toBeCloseTo(1 / 3);
    expect(k.conversions).toBe(1);
    expect(k.pagesPerSession).toBeCloseTo(4 / 3);
    expect(k.newVisitors + k.returningVisitors).toBe(2);
    expect(k.avgActiveSec).toBeCloseTo((20 + 20 + 3 + 40) / 3);
  });
  it("fills empty buckets in time series", () => {
    const range = resolveRange({ preset: "7d" }, "Asia/Dubai", 365, new Date("2026-11-23T10:00:00Z"));
    const series = timeseries(pageviews, sessions, range);
    expect(series).toHaveLength(7);
    expect(series.reduce((a, p) => a + p.pageviews, 0)).toBe(4);
    expect(series.find((p) => p.key === "2026-11-20")?.visitors).toBe(2);
  });
  it("filters visits for recordings", () => {
    expect(filterSessions(sessions, "no-conversion").map((x) => x.id).sort()).toEqual(["B", "C"]);
    expect(filterSessions(sessions, "form-abandon").map((x) => x.id)).toEqual(["C"]);
    expect(filterSessions(sessions, "pricing-services").map((x) => x.id)).toEqual(["A"]);
  });
  it("breaks down sources", () => {
    const s = sourcesReport(sessions);
    expect(s.channels.map((c) => c.name).sort()).toEqual(["Email", "Organic search", "Social media"]);
    expect(s.channels.find((c) => c.name === "Organic search")?.conversionRate).toBe(1);
    expect(s.utmSources[0].name).toBe("newsletter");
  });
});

describe("pages and sections", () => {
  it("computes page statistics", () => {
    const pages = pageStats(pageviews, deduped, sessions, interactions);
    const home = pages.find((p) => p.path === "/")!;
    expect(home).toMatchObject({ views: 2, uniqueVisitors: 2, entries: 2, exits: 1, clicks: 1 });
    expect(home.exitRate).toBe(0.5);
    expect(home.bounceRate).toBe(0.5);
    expect(home.conversionRate).toBe(0.5);
    expect(pages.find((p) => p.path === "/test-my-child")?.conversions).toBe(1);
  });
  it("computes section reach, viewing time and visit endings", () => {
    const home = sectionStats(deduped, sessions, interactions, "/");
    const hero = home.find((s) => s.section === "hero")!;
    const faq = home.find((s) => s.section === "faq")!;
    expect(hero).toMatchObject({ views: 2, reached: 2, reachRate: 1, clicks: 1 });
    expect(hero.avgActiveSec).toBeCloseTo(5.5);
    expect(faq.reachRate).toBe(0);
    expect(hero.sessionEnds).toBe(1);
    expect(hero.sessionEndShare).toBe(1);
    expect(home[0].section).toBe("hero"); // ordered by position
  });
  it("lists previous and next pages", () => {
    const d = pageDetail("/test-my-child", pageviews, deduped, sessions, interactions);
    expect(d.previousPages).toEqual([{ path: "/", count: 1 }]);
    expect(d.nextPages).toEqual([{ path: "(exit)", count: 1 }]);
  });
  it("aggregates clicked elements", () => {
    const rows = [eng("X", "v", T0, "/", { clicks: [click("hero", "a:1"), click("hero", "a:1", { d: 1 }), click("hero", "a:1", { r: 1 }), click("faq", "", { i: 0, k: "other", l: "" })] })];
    const els = elementStats(rows);
    expect(els[0]).toMatchObject({ section: "hero", element: "a:1", clicks: 3, dead: 1, rage: 1, views: 1, rageViews: 1 });
  });
});

describe("heatmaps", () => {
  const rows = [
    eng("A", "v1", T0, "/", {
      sections: [sec("hero", 8000, 1, 0), sec("faq", 2000, 1, 0.7)],
      lastSection: "faq",
      maxScroll: 100,
      clicks: [click("hero", "a:1"), click("hero", "a:1"), click("faq", "", { i: 0, k: "other", d: 0 }), click("hero", "button:1", { d: 1 })],
      clickCount: 4,
      deadCount: 1,
      mouse: ["hero|1|2|5", "hero|1|2|3", "faq|0|0|1", "broken"],
    }),
    eng("B", "v2", T0, "/", { sections: [sec("hero", 4000, 1, 0), sec("faq", 0, 0, 0.7)], lastSection: "hero", maxScroll: 30, device: "mobile" }),
  ];
  it("aggregates clicks, movement, attention, scroll and exits", () => {
    const h = heatmapData("/", "all", rows, sessions);
    expect(h.pageviews).toBe(2);
    expect(h.points.click.find((p) => p.e === "a:1")?.w).toBe(2);
    expect(h.points.dead).toHaveLength(1);
    expect(h.clickKinds).toEqual({ button: 3, "non-interactive": 1 });
    expect(h.movement.find((m) => m.s === "hero")).toMatchObject({ col: 1, row: 2, w: 8 });
    expect(h.totals.movementSamples).toBe(9);
    const hero = h.sections.find((s) => s.id === "hero")!;
    expect(hero.reachRate).toBe(1);
    expect(hero.avgActiveSec).toBe(6);
    expect(hero.attentionShare).toBeCloseTo(12 / 14);
    expect(h.sections.find((s) => s.id === "faq")?.reachRate).toBe(0.5);
    expect(h.scroll.milestones).toEqual([
      { depth: 25, share: 1 },
      { depth: 50, share: 0.5 },
      { depth: 75, share: 0.5 },
      { depth: 100, share: 0.5 },
    ]);
    expect(h.totals.exits).toBe(2);
  });
  it("filters by device", () => {
    expect(heatmapData("/", "mobile", rows, sessions).pageviews).toBe(1);
  });
});

describe("journeys and funnels", () => {
  it("orders funnel steps within a visit", () => {
    const f = funnel(sessions, [{ kind: "any_page" }, { kind: "service_page" }, { kind: "goal" }]);
    expect(f.steps.map((s) => s.count)).toEqual([3, 1, 1]);
    expect(f.steps[1].fromPrevious).toBeCloseTo(1 / 3);
    expect(f.steps[1].dropOff).toBeCloseTo(2 / 3);
    expect(f.dropOffPages[0].map((d) => d.path).sort()).toEqual(["/", "/report"]);
  });
  it("does not count steps that happened out of order", () => {
    const f = funnel(sessions, [{ kind: "page", value: "/test-my-child" }, { kind: "page", value: "/" }]);
    expect(f.steps[1].count).toBe(0);
  });
  it("summarises paths", () => {
    const j = journeys(sessions);
    expect(j.entryPages[0]).toEqual({ name: "/", count: 2 });
    expect(j.transitions).toEqual([{ name: "/ → /test-my-child", count: 1 }]);
    expect(j.conversionPaths).toEqual([{ name: "/ → /test-my-child", count: 1 }]);
  });
});

describe("conversions", () => {
  it("separates goals from interactions and reports forms", () => {
    const range = resolveRange({ preset: "7d" }, "Asia/Dubai", 365, new Date("2026-11-23T10:00:00Z"));
    const c = conversionsReport(interactions, sessions, range);
    expect(c.totals.goals).toBe(1);
    expect(c.totals.interactions).toBe(1);
    expect(c.totals.conversionRate).toBeCloseTo(1 / 3);
    expect(c.bookingIntent).toBe(1);
    const form = c.forms.find((f) => f.formId === "report-qr")!;
    expect(form).toMatchObject({ starts: 1, submits: 0, abandons: 1, abandonmentRate: 1 });
    expect(form.abandonedAtField).toEqual([{ name: "child_name", count: 1 }]);
  });
});

describe("performance", () => {
  it("reports p75 vitals and the speed/engagement relationship", () => {
    const p = performanceReport(deduped, interactions, sessions);
    expect(p.overall.samples).toBe(4);
    expect(p.overall.lcp).toBeGreaterThan(1800);
    const poor = p.correlation.find((c) => c.rating === "poor")!;
    expect(poor.pageviews).toBe(1);
    expect(poor.exitRate).toBe(1);
    expect(p.correlation.find((c) => c.rating === "good")?.exitRate).toBe(1);
  });
});

describe("behavior insights", () => {
  it("reports nothing below minimum sample sizes", () => {
    const range = resolveRange({ preset: "7d" }, "Asia/Dubai", 365, new Date("2026-11-23T10:00:00Z"));
    const insights = behaviorInsights({
      pages: pageStats(pageviews, deduped, sessions, interactions),
      sections: sectionStats(deduped, sessions, interactions),
      elements: [],
      conversions: conversionsReport(interactions, sessions, range),
      performance: performanceReport(deduped, interactions, sessions),
      siteBounceRate: 0.3,
      siteConversionRate: 0.3,
    });
    expect(insights).toEqual([]);
  });
  it("flags high-abandonment forms, broken elements and slow pages with measured evidence", () => {
    const range = resolveRange({ preset: "7d" }, "Asia/Dubai", 365, new Date("2026-11-23T10:00:00Z"));
    const many = Array.from({ length: 12 }, (_, i) => [
      ev(`F${i}`, `u${i}`, T0 + i, "form_start", { formId: "booking", path: "/" }),
      ev(`F${i}`, `u${i}`, T0 + i + 1, "form_abandon", { formId: "booking", path: "/" }),
    ]).flat();
    const slow = Array.from({ length: 25 }, (_, i) => eng(`S${i}`, `w${i}`, T0 + i, "/slow", { lcp: 6000 }));
    const insights = behaviorInsights({
      pages: [],
      sections: [],
      elements: [{ path: "/", section: "hero", element: "button:1", label: "Send", kind: "button", clicks: 10, dead: 8, rage: 0, interactive: true, views: 8, rageViews: 0 }],
      conversions: conversionsReport(many, [], range),
      performance: performanceReport(slow, [], []),
      siteBounceRate: 0.3,
      siteConversionRate: 0.1,
    });
    const ids = insights.map((i) => i.id);
    expect(ids).toContain("form:booking");
    expect(ids).toContain("dead:/:hero:button:1");
    expect(ids).toContain("slow:/slow");
    for (const insight of insights) {
      expect(insight.observation.length).toBeGreaterThan(20);
      expect(insight.evidence.length).toBeGreaterThan(0);
      expect(insight.possibleCauses.length).toBeGreaterThan(0);
    }
    expect(insights[0].severity).toBe("high");
  });
});

describe("real-time", () => {
  it("counts visitors active in the window and current pages", () => {
    const now = T0 + 10 * min;
    const rows = [
      { t: now - 1 * min, event: "$pageview", did: "a", sid: "s1", path: "/", type: "", label: "", refDomain: "www.google.com", utmSource: "", utmMedium: "", device: "desktop", country: "AE" },
      { t: now - 2 * min, event: "conversion", did: "a", sid: "s1", path: "/", type: "whatsapp_click", label: "Book", refDomain: "", utmSource: "", utmMedium: "", device: "desktop", country: "AE" },
      { t: now - 20 * min, event: "$pageview", did: "b", sid: "s2", path: "/about", type: "", label: "", refDomain: "", utmSource: "", utmMedium: "", device: "mobile", country: "AE" },
    ];
    const r = realtimeReport(rows, now);
    expect(r.activeVisitors).toBe(1);
    expect(r.currentPages).toEqual([{ path: "/", count: 1 }]);
    expect(r.recentConversions).toHaveLength(1);
    expect(r.recentSources.map((s) => s.channel).sort()).toEqual(["Direct", "Organic search"]);
  });
});
