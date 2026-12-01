import "server-only";
import { conversionsReport } from "../aggregate/conversions";
import { heatmapData } from "../aggregate/heatmap";
import { behaviorInsights, INSIGHT_THRESHOLDS } from "../aggregate/insights";
import { DEFAULT_FUNNEL, journeys, type FunnelStep } from "../aggregate/journeys";
import { dedupeEngagement, groupBy, type EngagementRow, type InteractionRow, type PageviewRow } from "../aggregate/model";
import { elementStats, pageDetail, pageStats, sectionStats } from "../aggregate/pages";
import { performanceReport } from "../aggregate/performance";
import { realtimeReport } from "../aggregate/realtime";
import { buildSessions, filterSessions, kpiChanges, kpis, sourcesReport, technologyReport, timeseries, type Session, type SessionFilter } from "../aggregate/sessions";
import { billingPeriod, usageStatus } from "../aggregate/usage";
import { type DeviceType } from "../constants";
import { PUBLIC_PAGES } from "../publicPages";
import { bucketKey, type DateRange } from "../ranges";
import { applyLabelRules, customConversionsOrEmpty, pageRules, type CustomConversion } from "./customConversions";
import * as data from "./datasets";
import { analyticsEnv, posthogConfigured, replayUrl } from "./env";
import { securityStatus } from "@/lib/auth/sessions";

type Opts = { fresh?: boolean };

export interface DataNotes {
  /** Row limits were hit: some charts cover only the most recent data. */
  truncated: boolean;
  rowLimit: number;
}

interface Core {
  pageviews: PageviewRow[];
  engagement: EngagementRow[];
  interactions: InteractionRow[];
  sessions: Session[];
  totals: data.TotalsRow;
  custom: CustomConversion[];
  notes: DataNotes;
}

async function core(span: data.Span, opts: Opts, withReturning = true): Promise<Core> {
  const env = analyticsEnv();
  const [pv, eng, ints, tot, custom, returning] = await Promise.all([
    data.pageviews(span, opts),
    data.engagement(span, opts),
    data.interactions(span, opts),
    data.totals(span, opts),
    customConversionsOrEmpty(),
    withReturning ? data.returningIds(span, env.retentionDays, opts) : Promise.resolve(new Set<string>()),
  ]);
  const engagement = dedupeEngagement(eng.rows);
  const interactions = applyLabelRules(ints.rows, custom);
  const sessions = buildSessions(pv.rows, engagement, interactions, {
    returningIds: returning,
    customPageRules: pageRules(custom),
    siteHost: env.siteHost,
  });
  return {
    pageviews: pv.rows,
    engagement,
    interactions,
    sessions,
    totals: tot,
    custom,
    notes: { truncated: pv.truncated || eng.truncated || ints.truncated, rowLimit: data.ROW_LIMIT },
  };
}

function span(range: DateRange, traffic: data.Traffic = "real"): data.Span {
  return { from: range.from, to: range.to, key: `${traffic}:${range.key}`, traffic };
}

function previousSpan(range: DateRange, traffic: data.Traffic = "real"): data.Span | null {
  if (!range.previous) return null;
  return { ...range.previous, key: `${traffic}:prev:${range.key}`, traffic };
}

function filterDevice(c: Core, device: DeviceType | "all"): Core {
  if (device === "all") return c;
  const sessions = c.sessions.filter((x) => x.device === device);
  const ids = new Set(sessions.map((x) => x.id));
  const pageviews = c.pageviews.filter((p) => ids.has(p.sid));
  return {
    ...c,
    sessions,
    pageviews,
    engagement: c.engagement.filter((e) => e.device === device),
    interactions: c.interactions.filter((i) => ids.has(i.sid)),
    // Exact totals are only available without a device filter, so fall back to counts from rows.
    totals: { pageviews: pageviews.length, visitors: new Set(pageviews.map((p) => p.did)).size, sessions: sessions.length },
  };
}

export interface ReportParams {
  range: DateRange;
  device: DeviceType | "all";
  path?: string;
  filter?: SessionFilter;
  funnel?: FunnelStep[];
  /** "real" (default) excludes test traffic; "test" shows only test traffic. */
  traffic?: data.Traffic;
  opts: Opts;
}

export async function overviewReport(p: ReportParams) {
  const prevSpan = previousSpan(p.range, p.traffic);
  const [current, previous, realtime] = await Promise.all([
    core(span(p.range, p.traffic), p.opts).then((c) => filterDevice(c, p.device)),
    prevSpan ? core(prevSpan, p.opts, false).then((c) => filterDevice(c, p.device)) : Promise.resolve(null),
    realtimeLite(p.traffic),
  ]);
  const k = kpis(current.sessions, current.totals, p.range);
  const prevK = previous ? kpis(previous.sessions, previous.totals, p.range) : null;
  return {
    kpis: k,
    previous: prevK,
    changes: kpiChanges(k, prevK),
    series: timeseries(current.pageviews, current.sessions, p.range),
    previousSeries: previous && p.range.previous ? timeseries(previous.pageviews, previous.sessions, { ...p.range, ...p.range.previous }) : null,
    topPages: pageStats(current.pageviews, current.engagement, current.sessions, current.interactions).slice(0, 8),
    channels: sourcesReport(current.sessions).channels.slice(0, 8),
    devices: technologyReport(current.sessions).devices,
    activeNow: realtime,
    notes: current.notes,
  };
}

async function realtimeLite(traffic?: data.Traffic): Promise<number | null> {
  try {
    const events = await data.realtimeEvents(new Date(), traffic);
    return realtimeReport(events, Date.now()).activeVisitors;
  } catch {
    return null;
  }
}

export async function realtime(traffic?: data.Traffic) {
  const now = new Date();
  const events = await data.realtimeEvents(now, traffic);
  return realtimeReport(events, now.getTime(), analyticsEnv().siteHost);
}

export async function visitorsReport(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  const k = kpis(c.sessions, c.totals, p.range);
  const series = timeseries(c.pageviews, c.sessions, p.range);
  // Visits per bucket from new and from returning visitors.
  const split = new Map(series.map((s) => [s.key, { key: s.key, newVisits: 0, returningVisits: 0 }]));
  for (const x of c.sessions) {
    const point = split.get(bucketKey(new Date(x.start), p.range.bucket, p.range.timeZone));
    if (!point) continue;
    if (x.returning) point.returningVisits += 1;
    else point.newVisits += 1;
  }
  return { kpis: k, series, newVsReturning: Array.from(split.values()), technology: technologyReport(c.sessions), notes: c.notes };
}

export async function pagesReport(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  const pages = pageStats(c.pageviews, c.engagement, c.sessions, c.interactions);
  const tracked = new Set(pages.map((x) => x.path));
  // Public pages with no visits yet are listed with zeros, so nothing is silently missing.
  for (const path of PUBLIC_PAGES) {
    if (!tracked.has(path)) {
      pages.push({
        path,
        views: 0,
        uniqueVisitors: 0,
        avgActiveSec: 0,
        medianActiveSec: 0,
        entries: 0,
        exits: 0,
        exitRate: 0,
        bounceRate: 0,
        avgScroll: 0,
        clicks: 0,
        conversions: 0,
        conversionRate: 0,
        lcpP75: null,
        measuredViews: 0,
      });
    }
  }
  return { pages, notes: c.notes };
}

export async function pageReport(p: ReportParams & { path: string }) {
  const [c, detailed] = await Promise.all([core(span(p.range, p.traffic), p.opts), data.pageEngagement(span(p.range, p.traffic), p.path, p.opts)]);
  const f = filterDevice(c, p.device);
  const eng = dedupeEngagement(detailed.rows).filter((e) => p.device === "all" || e.device === p.device);
  const detail = pageDetail(p.path, f.pageviews, eng, f.sessions, f.interactions);
  const views = f.pageviews.filter((x) => x.path === p.path);
  const series = timeseries(views, [], p.range).map((s) => ({ key: s.key, views: s.pageviews, visitors: s.visitors }));
  return { path: p.path, ...detail, series, notes: { ...c.notes, truncated: c.notes.truncated || detailed.truncated } };
}

export async function sectionsReport(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  return { sections: sectionStats(c.engagement, c.sessions, c.interactions, p.path), notes: c.notes };
}

export async function heatmapReport(p: ReportParams & { path: string }) {
  const [c, detailed] = await Promise.all([core(span(p.range, p.traffic), p.opts, false), data.pageEngagement(span(p.range, p.traffic), p.path, p.opts)]);
  return {
    ...heatmapData(p.path, p.device, dedupeEngagement(detailed.rows), c.sessions),
    notes: { truncated: detailed.truncated, rowLimit: 20_000 },
  };
}

export async function recordingsReport(p: ReportParams) {
  const [c, recorded] = await Promise.all([
    core(span(p.range, p.traffic), p.opts).then((x) => filterDevice(x, p.device)),
    data.recordedSessions(span(p.range, p.traffic), p.opts),
  ]);
  const filtered = filterSessions(c.sessions, p.filter ?? "all");
  const env = analyticsEnv();
  return {
    total: c.sessions.length,
    matching: filtered.length,
    recordingIndexAvailable: recorded !== null,
    sessions: filtered.slice(0, 300).map((x) => ({
      id: x.id,
      visitor: x.did.slice(-8),
      start: x.start,
      durationSec: x.durationSec,
      activeSec: Math.round(x.activeMs / 1000),
      pages: x.pages,
      device: x.device,
      browser: x.browser,
      os: x.os,
      country: x.country,
      channel: x.channel,
      source: x.utmSource || x.refDomain || "",
      clicks: x.clicks,
      maxScroll: x.maxScroll,
      converted: x.goal,
      conversions: x.conversions,
      rageClicks: x.rageClicks,
      deadClicks: x.deadClicks,
      formsAbandoned: x.formsAbandoned,
      hasRecording: recorded ? recorded.has(x.id) : null,
      replayUrl: replayUrl(x.id, env),
    })),
    notes: c.notes,
  };
}

export async function journeysReport(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  return { ...journeys(c.sessions, p.funnel?.length ? p.funnel : DEFAULT_FUNNEL), notes: c.notes };
}

export async function conversionsReportFor(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  return { ...conversionsReport(c.interactions, c.sessions, p.range, pageRules(c.custom)), custom: c.custom, notes: c.notes };
}

export async function sourcesReportFor(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  return { ...sourcesReport(c.sessions), notes: c.notes };
}

export async function performanceReportFor(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  return { ...performanceReport(c.engagement, c.interactions, c.sessions), notes: c.notes };
}

export async function insightsReport(p: ReportParams) {
  const c = filterDevice(await core(span(p.range, p.traffic), p.opts), p.device);
  const pages = pageStats(c.pageviews, c.engagement, c.sessions, c.interactions);
  const k = kpis(c.sessions, c.totals, p.range);
  const elements = Array.from(groupBy(c.engagement, (e) => e.path), ([path, rows]) => elementStats(rows).map((el) => ({ ...el, path }))).flat();
  const insights = behaviorInsights({
    pages,
    sections: sectionStats(c.engagement, c.sessions, c.interactions),
    elements,
    conversions: conversionsReport(c.interactions, c.sessions, p.range, pageRules(c.custom)),
    performance: performanceReport(c.engagement, c.interactions, c.sessions),
    siteBounceRate: k.bounceRate,
    siteConversionRate: k.conversionRate,
  });
  return { insights, thresholds: INSIGHT_THRESHOLDS, sessions: c.sessions.length, notes: c.notes };
}

/** Tracked pages (for selectors): public pages plus any path seen in the range. */
export async function pageList(p: ReportParams) {
  const pv = await data.pageviews(span(p.range, p.traffic), p.opts);
  const counts = new Map<string, number>();
  for (const row of pv.rows) counts.set(row.path, (counts.get(row.path) ?? 0) + 1);
  for (const path of PUBLIC_PAGES) if (!counts.has(path)) counts.set(path, 0);
  return { pages: Array.from(counts, ([path, views]) => ({ path, views })).sort((a, b) => b.views - a.views) };
}

/** Usage against the free-tier limits, and the resulting tracking level. */
export async function usage() {
  const env = analyticsEnv();
  const now = new Date();
  const period = billingPeriod(now, env.billingAnchor ?? env.billingDay);
  const counts = await data.usageCounts(period.start);
  const status = usageStatus({
    events: counts.events,
    recordings: counts.recordings,
    eventLimit: env.monthlyEventLimit,
    recordingLimit: env.monthlyRecordingLimit,
    periodStart: period.start,
    periodEnd: period.end,
    now,
    reduceAt: env.reduceAt,
    pauseAt: env.pauseAt,
    override: env.trackingOverride,
  });
  return { period, counts, status, limits: { events: env.monthlyEventLimit, recordings: env.monthlyRecordingLimit, reduceAt: env.reduceAt, pauseAt: env.pauseAt } };
}

export function configSummary() {
  const env = analyticsEnv();
  return {
    posthogConfigured: posthogConfigured(env),
    publicKeySet: env.publicKeySet,
    apiHost: env.apiHost,
    projectId: env.projectId ? `${env.projectId}` : "",
    timeZone: env.timeZone,
    replaySampleRate: env.replaySampleRate,
    trackingOverride: env.trackingOverride,
    retentionDays: env.retentionDays,
    billingDay: env.billingDay,
    billingAnchor: env.billingAnchor,
    billingAnchorInvalid: env.billingAnchorInvalid,
    security: securityStatus(),
    allowedHosts: process.env.NEXT_PUBLIC_ANALYTICS_HOSTS || "(any host except localhost)",
  };
}
