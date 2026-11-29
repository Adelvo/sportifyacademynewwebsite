import { classifyChannel, normaliseDomain, type Channel } from "../classify";
import { ENGAGEMENT, EVENTS, GOAL_CONVERSION_TYPES, type DeviceType } from "../constants";
import { bucketKey, bucketKeys, type DateRange } from "../ranges";
import { change, groupBy, mean, median, ratio, sum, type EngagementRow, type InteractionRow, type PageviewRow } from "./model";

export interface CustomPageRule {
  name: string;
  /** "/path" (exact) or "/path*" (starts with). */
  match: string;
}

export interface TimelineItem {
  t: number;
  kind: "page" | "event";
  /** Path for pages; event name or "conversion:<type>" for events. */
  value: string;
}

export interface Session {
  id: string;
  did: string;
  start: number;
  end: number;
  durationSec: number;
  activeMs: number;
  pages: string[];
  pageviews: number;
  entry: string;
  exit: string;
  /** Section most in view on the last page when the visit ended. */
  exitSection: string;
  device: DeviceType;
  browser: string;
  os: string;
  screen: string;
  countryCode: string;
  country: string;
  region: string;
  channel: Channel;
  refDomain: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  conversions: string[];
  goal: boolean;
  goalCount: number;
  rageClicks: number;
  deadClicks: number;
  clicks: number;
  maxScroll: number;
  formsStarted: number;
  formsAbandoned: number;
  formsSubmitted: number;
  engaged: boolean;
  bounce: boolean;
  returning: boolean;
  timeline: TimelineItem[];
}

function matchesRule(path: string, rule: CustomPageRule): boolean {
  if (rule.match.endsWith("*")) return path.startsWith(rule.match.slice(0, -1));
  return path === rule.match;
}

export interface BuildOptions {
  /** Visitors first seen before the range started. */
  returningIds?: Set<string>;
  customPageRules?: CustomPageRule[];
  siteHost?: string;
}

/** Joins page views, engagement snapshots and interactions into visits (PostHog session ids). */
export function buildSessions(
  pageviews: PageviewRow[],
  engagement: EngagementRow[],
  interactions: InteractionRow[],
  options: BuildOptions = {},
): Session[] {
  const rules = options.customPageRules ?? [];
  const pvBySession = groupBy(
    pageviews.filter((p) => p.sid),
    (p) => p.sid,
  );
  const engBySession = groupBy(
    engagement.filter((e) => e.sid),
    (e) => e.sid,
  );
  const intBySession = groupBy(
    interactions.filter((i) => i.sid),
    (i) => i.sid,
  );
  const sessionsPerVisitor = new Map<string, number>();
  for (const [, list] of pvBySession) {
    const did = list[0].did;
    sessionsPerVisitor.set(did, (sessionsPerVisitor.get(did) ?? 0) + 1);
  }

  const sessions: Session[] = [];
  for (const [sid, rawPvs] of pvBySession) {
    const pvs = [...rawPvs].sort((a, b) => a.t - b.t);
    const eng = (engBySession.get(sid) ?? []).sort((a, b) => a.t - b.t);
    const ints = (intBySession.get(sid) ?? []).sort((a, b) => a.t - b.t);
    const first = pvs[0];
    const last = pvs[pvs.length - 1];
    const start = first.t;
    const end = Math.max(last.t, eng.length ? eng[eng.length - 1].t : 0, ints.length ? ints[ints.length - 1].t : 0);

    const conversions: string[] = [];
    let goalCount = 0;
    for (const i of ints) {
      if (i.event !== EVENTS.conversion) continue;
      conversions.push(i.type === "custom" && i.customName ? `custom:${i.customName}` : i.type);
      if (GOAL_CONVERSION_TYPES.has(i.type)) goalCount += 1;
    }
    for (const rule of rules) {
      if (pvs.some((p) => matchesRule(p.path, rule))) {
        conversions.push(`custom:${rule.name}`);
        goalCount += 1;
      }
    }

    const timeline: TimelineItem[] = [
      ...pvs.map((p) => ({ t: p.t, kind: "page" as const, value: p.path })),
      ...ints.map((i) => ({ t: i.t, kind: "event" as const, value: i.event === EVENTS.conversion ? `conversion:${i.type}` : i.event })),
      ...rules.flatMap((rule) => {
        const hit = pvs.find((p) => matchesRule(p.path, rule));
        return hit ? [{ t: hit.t, kind: "event" as const, value: "conversion:custom" }] : [];
      }),
    ].sort((a, b) => a.t - b.t);

    const activeMs = sum(eng.map((e) => e.activeMs));
    const lastEng = eng.length ? eng[eng.length - 1] : null;
    const pageviewsCount = pvs.length;
    const goal = goalCount > 0;
    const engaged = pageviewsCount >= 2 || goal || activeMs >= ENGAGEMENT.engagedSessionMs;
    const formsStarted = ints.filter((i) => i.event === EVENTS.formStart).length;
    const formsAbandoned = ints.filter((i) => i.event === EVENTS.formAbandon).length;
    const formsSubmitted = ints.filter((i) => i.event === EVENTS.conversion && i.type === "form_submit").length;

    sessions.push({
      id: sid,
      did: first.did,
      start,
      end,
      durationSec: Math.max(0, Math.round((end - start) / 1000)),
      activeMs,
      pages: pvs.map((p) => p.path),
      pageviews: pageviewsCount,
      entry: first.path,
      exit: last.path,
      exitSection: lastEng && lastEng.path === last.path ? lastEng.lastSection : "",
      device: first.device,
      browser: first.browser,
      os: first.os,
      screen: first.screen,
      countryCode: first.countryCode,
      country: first.country,
      region: first.region,
      channel: classifyChannel({
        referringDomain: first.refDomain,
        utmSource: first.utmSource,
        utmMedium: first.utmMedium,
        paidClickId: first.paid,
        siteHost: options.siteHost,
      }),
      refDomain: normaliseDomain(first.refDomain),
      utmSource: first.utmSource,
      utmMedium: first.utmMedium,
      utmCampaign: first.utmCampaign,
      conversions,
      goal,
      goalCount,
      rageClicks: sum(eng.map((e) => e.rageCount)),
      deadClicks: sum(eng.map((e) => e.deadCount)),
      clicks: sum(eng.map((e) => e.clickCount)),
      maxScroll: eng.length ? Math.max(...eng.map((e) => e.maxScroll)) : 0,
      formsStarted,
      formsAbandoned,
      formsSubmitted,
      engaged,
      bounce: !engaged,
      returning: !!options.returningIds?.has(first.did) || (sessionsPerVisitor.get(first.did) ?? 0) > 1,
      timeline,
    });
  }
  return sessions.sort((a, b) => b.start - a.start);
}

// ---- Overview ----

export interface Totals {
  pageviews: number;
  visitors: number;
  sessions: number;
}

export interface Kpis {
  totalVisitors: number;
  uniqueVisitors: number;
  pageviews: number;
  sessions: number;
  avgSessionSec: number;
  avgActiveSec: number;
  bounceRate: number;
  newVisitors: number;
  returningVisitors: number;
  pagesPerSession: number;
  conversionRate: number;
  conversions: number;
}

/** KPI values. Exact counts come from `totals` (HogQL aggregates); averages and rates from the sessions. */
export function kpis(sessions: Session[], totals: Totals, range: Pick<DateRange, "timeZone">): Kpis {
  const visitorDays = new Set(sessions.map((x) => `${x.did}|${bucketKey(new Date(x.start), "day", range.timeZone)}`));
  const visitors = new Map<string, boolean>();
  for (const x of sessions) visitors.set(x.did, (visitors.get(x.did) ?? false) || x.returning);
  const returning = Array.from(visitors.values()).filter(Boolean).length;
  const sessionCount = sessions.length;
  return {
    totalVisitors: visitorDays.size,
    uniqueVisitors: totals.visitors,
    pageviews: totals.pageviews,
    sessions: totals.sessions,
    avgSessionSec: mean(sessions.map((x) => x.durationSec)),
    avgActiveSec: mean(sessions.map((x) => x.activeMs / 1000)),
    bounceRate: ratio(sessions.filter((x) => x.bounce).length, sessionCount),
    newVisitors: visitors.size - returning,
    returningVisitors: returning,
    pagesPerSession: ratio(sum(sessions.map((x) => x.pageviews)), sessionCount),
    conversionRate: ratio(sessions.filter((x) => x.goal).length, sessionCount),
    conversions: sum(sessions.map((x) => x.goalCount)),
  };
}

export function kpiChanges(current: Kpis, previous: Kpis | null): Record<keyof Kpis, number | null> {
  const out = {} as Record<keyof Kpis, number | null>;
  for (const key of Object.keys(current) as (keyof Kpis)[]) out[key] = previous ? change(current[key], previous[key]) : null;
  return out;
}

export interface SeriesPoint {
  key: string;
  pageviews: number;
  visitors: number;
  sessions: number;
  conversions: number;
}

export function timeseries(pageviews: PageviewRow[], sessions: Session[], range: Pick<DateRange, "from" | "to" | "bucket" | "timeZone">): SeriesPoint[] {
  const keys = bucketKeys(range);
  const points = new Map(keys.map((key) => [key, { key, pageviews: 0, visitors: new Set<string>(), sessions: 0, conversions: 0 }]));
  for (const pv of pageviews) {
    const p = points.get(bucketKey(new Date(pv.t), range.bucket, range.timeZone));
    if (!p) continue;
    p.pageviews += 1;
    p.visitors.add(pv.did);
  }
  for (const x of sessions) {
    const p = points.get(bucketKey(new Date(x.start), range.bucket, range.timeZone));
    if (!p) continue;
    p.sessions += 1;
    p.conversions += x.goalCount;
  }
  return keys.map((key) => {
    const p = points.get(key)!;
    return { key, pageviews: p.pageviews, visitors: p.visitors.size, sessions: p.sessions, conversions: p.conversions };
  });
}

// ---- Breakdowns (traffic sources, technology) ----

export interface BreakdownRow {
  name: string;
  visitors: number;
  sessions: number;
  pageviews: number;
  bounceRate: number;
  avgSessionSec: number;
  avgActiveSec: number;
  pagesPerSession: number;
  conversions: number;
  conversionRate: number;
}

export function breakdown(sessions: Session[], key: (x: Session) => string): BreakdownRow[] {
  const groups = groupBy(sessions, (x) => key(x) || "(none)");
  return Array.from(groups, ([name, list]) => ({
    name,
    visitors: new Set(list.map((x) => x.did)).size,
    sessions: list.length,
    pageviews: sum(list.map((x) => x.pageviews)),
    bounceRate: ratio(list.filter((x) => x.bounce).length, list.length),
    avgSessionSec: mean(list.map((x) => x.durationSec)),
    avgActiveSec: mean(list.map((x) => x.activeMs / 1000)),
    pagesPerSession: ratio(sum(list.map((x) => x.pageviews)), list.length),
    conversions: sum(list.map((x) => x.goalCount)),
    conversionRate: ratio(list.filter((x) => x.goal).length, list.length),
  })).sort((a, b) => b.sessions - a.sessions);
}

export function sourcesReport(sessions: Session[]) {
  return {
    channels: breakdown(sessions, (x) => x.channel),
    utmSources: breakdown(
      sessions.filter((x) => x.utmSource),
      (x) => x.utmSource,
    ),
    utmMediums: breakdown(
      sessions.filter((x) => x.utmMedium),
      (x) => x.utmMedium,
    ),
    utmCampaigns: breakdown(
      sessions.filter((x) => x.utmCampaign),
      (x) => x.utmCampaign,
    ),
    referringDomains: breakdown(
      sessions.filter((x) => x.refDomain && x.channel !== "Internal"),
      (x) => x.refDomain,
    ),
  };
}

export function technologyReport(sessions: Session[]) {
  return {
    countries: breakdown(sessions, (x) => x.country || x.countryCode || "Unknown"),
    regions: breakdown(
      sessions.filter((x) => x.region),
      (x) => `${x.region}${x.country ? `, ${x.country}` : ""}`,
    ),
    devices: breakdown(sessions, (x) => x.device),
    browsers: breakdown(sessions, (x) => x.browser || "Unknown"),
    os: breakdown(sessions, (x) => x.os || "Unknown"),
    screens: breakdown(sessions, (x) => x.screen || "Unknown").slice(0, 30),
    mobileVsDesktop: breakdown(sessions, (x) => (x.device === "desktop" ? "Desktop" : "Mobile & tablet")),
  };
}

// ---- Sessions list (recordings) ----

export const SESSION_FILTERS = ["all", "no-conversion", "high-engagement", "rage", "dead", "form-abandon", "pricing-services"] as const;
export type SessionFilter = (typeof SESSION_FILTERS)[number];

/** Paths treated as "pricing or service pages" for the recordings filter. */
export const SERVICE_PATH_PREFIXES = ["/test-my-child", "/train-with-us", "/adult", "/for-organisations", "/early-years-pe-conference"];

export function filterSessions(sessions: Session[], filter: SessionFilter): Session[] {
  const activeMedian = median(sessions.map((x) => x.activeMs));
  switch (filter) {
    case "no-conversion":
      return sessions.filter((x) => !x.goal);
    case "high-engagement":
      // At least 2 minutes of active time, or in the top quarter of active time with 3+ pages.
      return sessions.filter((x) => x.activeMs >= 120_000 || (x.pageviews >= 3 && x.activeMs >= activeMedian * 2));
    case "rage":
      return sessions.filter((x) => x.rageClicks > 0);
    case "dead":
      return sessions.filter((x) => x.deadClicks > 0);
    case "form-abandon":
      return sessions.filter((x) => x.formsAbandoned > 0 || (x.formsStarted > 0 && x.formsSubmitted === 0));
    case "pricing-services":
      return sessions.filter((x) => x.pages.some((p) => SERVICE_PATH_PREFIXES.some((prefix) => p.startsWith(prefix))));
    default:
      return sessions;
  }
}
