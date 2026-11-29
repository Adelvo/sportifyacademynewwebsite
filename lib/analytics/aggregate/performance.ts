import { EVENTS } from "../constants";
import { countBy, groupBy, mean, quantile, ratio, type EngagementRow, type InteractionRow } from "./model";
import type { Session } from "./sessions";

/** Google's Core Web Vitals thresholds (good / poor). */
export const VITAL_THRESHOLDS = {
  lcp: { good: 2500, poor: 4000, unit: "ms" },
  inp: { good: 200, poor: 500, unit: "ms" },
  cls: { good: 0.1, poor: 0.25, unit: "" },
  load: { good: 3000, poor: 6000, unit: "ms" },
} as const;

export type VitalRating = "good" | "needs-improvement" | "poor";

export function rate(metric: keyof typeof VITAL_THRESHOLDS, value: number): VitalRating {
  const t = VITAL_THRESHOLDS[metric];
  if (value <= t.good) return "good";
  if (value <= t.poor) return "needs-improvement";
  return "poor";
}

function p75(values: (number | undefined)[]): number | null {
  const v = values.filter((x): x is number => typeof x === "number" && x >= 0);
  return v.length ? quantile(v, 0.75) : null;
}

function vitals(rows: EngagementRow[]) {
  return {
    samples: rows.length,
    lcp: p75(rows.map((r) => r.lcp)),
    inp: p75(rows.map((r) => r.inp)),
    cls: p75(rows.map((r) => r.cls)),
    fcp: p75(rows.map((r) => r.fcp)),
    ttfb: p75(rows.map((r) => r.ttfb)),
    load: p75(rows.map((r) => (r.loadMs && r.loadMs > 0 ? r.loadMs : undefined))),
    jsErrors: rows.reduce((a, r) => a + r.jsErrors, 0),
  };
}

/**
 * Web Vitals (p75, as Google reports them), errors and failed interactions, plus the relationship between
 * loading speed and engagement: page views are grouped by their LCP rating and compared.
 */
export function performanceReport(engagement: EngagementRow[], interactions: InteractionRow[], sessions: Session[]) {
  const exitPv = new Set<string>();
  const lastBySession = new Map<string, EngagementRow>();
  for (const e of engagement) {
    const current = lastBySession.get(e.sid);
    if (!current || e.t > current.t) lastBySession.set(e.sid, e);
  }
  for (const e of lastBySession.values()) exitPv.add(e.pvId);
  const bounced = new Set(sessions.filter((x) => x.bounce).map((x) => x.id));

  const byRating = groupBy(
    engagement.filter((e) => typeof e.lcp === "number" && e.lcp > 0),
    (e) => rate("lcp", e.lcp!),
  );
  const correlation = (["good", "needs-improvement", "poor"] as VitalRating[]).map((rating) => {
    const list = byRating.get(rating) ?? [];
    return {
      rating,
      pageviews: list.length,
      avgActiveSec: mean(list.map((e) => e.activeMs / 1000)),
      avgScroll: mean(list.map((e) => e.maxScroll)),
      exitRate: ratio(list.filter((e) => exitPv.has(e.pvId)).length, list.length),
      bounceRate: ratio(list.filter((e) => bounced.has(e.sid) && exitPv.has(e.pvId)).length, list.length),
    };
  });

  const errors = interactions.filter((i) => i.event === EVENTS.jsError);
  const errorGroups = Array.from(
    groupBy(errors, (i) => i.message || "Unknown error"),
    ([message, list]) => ({
      message,
      count: list.length,
      sessions: new Set(list.map((i) => i.sid)).size,
      pages: Array.from(new Set(list.map((i) => i.path))).slice(0, 5),
      source: list[0]?.source ?? "",
      lastSeen: Math.max(...list.map((i) => i.t)),
    }),
  ).sort((a, b) => b.count - a.count);

  const formErrors = countBy(
    interactions.filter((i) => i.event === EVENTS.formError),
    (i) => i.formId || "(unknown form)",
  );

  return {
    overall: vitals(engagement),
    byDevice: Array.from(groupBy(engagement, (e) => e.device), ([device, rows]) => ({ device, ...vitals(rows) })),
    byPage: Array.from(groupBy(engagement, (e) => e.path), ([path, rows]) => ({
      path,
      ...vitals(rows),
      avgActiveSec: mean(rows.map((r) => r.activeMs / 1000)),
      exitRate: ratio(rows.filter((r) => exitPv.has(r.pvId)).length, rows.length),
    })).sort((a, b) => b.samples - a.samples),
    correlation,
    errors: errorGroups.slice(0, 50),
    failedInteractions: {
      formErrors: Array.from(formErrors, ([formId, count]) => ({ formId, count })),
      deadClicks: engagement.reduce((a, e) => a + e.deadCount, 0),
      rageClicks: engagement.reduce((a, e) => a + e.rageCount, 0),
    },
  };
}
