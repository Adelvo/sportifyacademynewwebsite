import { EVENTS, GOAL_CONVERSION_TYPES } from "../constants";
import { countBy, groupBy, mean, median, quantile, ratio, sum, type EngagementRow, type InteractionRow, type PageviewRow } from "./model";
import type { Session } from "./sessions";

export interface PageStat {
  path: string;
  views: number;
  uniqueVisitors: number;
  avgActiveSec: number;
  medianActiveSec: number;
  entries: number;
  exits: number;
  exitRate: number;
  bounceRate: number;
  avgScroll: number;
  clicks: number;
  conversions: number;
  conversionRate: number;
  lcpP75: number | null;
  /** Page views that sent engagement data (consenting, modern browsers). */
  measuredViews: number;
}

/**
 * Per page. "Conversion rate" = share of visits that viewed the page and reached a goal in the same visit.
 * Active time, scroll and clicks come from engagement snapshots (one per page view, deduplicated).
 */
export function pageStats(pageviews: PageviewRow[], engagement: EngagementRow[], sessions: Session[], interactions: InteractionRow[]): PageStat[] {
  const pvByPath = groupBy(pageviews, (p) => p.path);
  const engByPath = groupBy(engagement, (e) => e.path);
  const entries = countBy(sessions, (x) => x.entry);
  const exits = countBy(sessions, (x) => x.exit);
  const bounces = countBy(
    sessions.filter((x) => x.bounce),
    (x) => x.entry,
  );
  const goalsByPath = countBy(
    interactions.filter((i) => i.event === EVENTS.conversion && GOAL_CONVERSION_TYPES.has(i.type)),
    (i) => i.path,
  );
  const sessionsByPath = new Map<string, { total: number; goal: number }>();
  for (const x of sessions) {
    for (const path of new Set(x.pages)) {
      const entry = sessionsByPath.get(path) ?? { total: 0, goal: 0 };
      entry.total += 1;
      if (x.goal) entry.goal += 1;
      sessionsByPath.set(path, entry);
    }
  }
  const paths = new Set([...pvByPath.keys(), ...engByPath.keys()]);
  return Array.from(paths, (path) => {
    const pvs = pvByPath.get(path) ?? [];
    const eng = engByPath.get(path) ?? [];
    const active = eng.map((e) => e.activeMs / 1000);
    const lcps = eng.map((e) => e.lcp).filter((v): v is number => typeof v === "number" && v > 0);
    const views = pvs.length || eng.length;
    const s = sessionsByPath.get(path);
    return {
      path,
      views,
      uniqueVisitors: new Set((pvs.length ? pvs : eng).map((p) => p.did)).size,
      avgActiveSec: mean(active),
      medianActiveSec: median(active),
      entries: entries.get(path) ?? 0,
      exits: exits.get(path) ?? 0,
      exitRate: ratio(exits.get(path) ?? 0, views),
      bounceRate: ratio(bounces.get(path) ?? 0, entries.get(path) ?? 0),
      avgScroll: mean(eng.map((e) => e.maxScroll)),
      clicks: sum(eng.map((e) => e.clickCount)),
      conversions: goalsByPath.get(path) ?? 0,
      conversionRate: ratio(s?.goal ?? 0, s?.total ?? 0),
      lcpP75: lcps.length ? quantile(lcps, 0.75) : null,
      measuredViews: eng.length,
    };
  }).sort((a, b) => b.views - a.views);
}

export interface SectionReport {
  path: string;
  section: string;
  /** Average position of the section top on the page, 0..1 (for ordering). */
  top: number;
  height: number;
  views: number;
  reached: number;
  reachRate: number;
  avgActiveSec: number;
  medianActiveSec: number;
  clicks: number;
  conversions: number;
  /** Share of visits that ended on this page while this section was in view. */
  sessionEndShare: number;
  sessionEnds: number;
  /** Average active time relative to the page's average section (1 = average). */
  relativeEngagement: number;
}

export function sectionStats(engagement: EngagementRow[], sessions: Session[], interactions: InteractionRow[], path?: string): SectionReport[] {
  const rows = path ? engagement.filter((e) => e.path === path) : engagement;
  const viewsByPath = countBy(rows, (e) => e.path);
  const endsByPath = countBy(sessions, (x) => x.exit);
  const endsBySection = countBy(
    sessions.filter((x) => x.exitSection),
    (x) => `${x.exit}|${x.exitSection}`,
  );
  const goalsBySection = countBy(
    interactions.filter((i) => i.event === EVENTS.conversion && GOAL_CONVERSION_TYPES.has(i.type) && i.section),
    (i) => `${i.path}|${i.section}`,
  );
  const acc = new Map<string, { path: string; section: string; tops: number[]; heights: number[]; reachedMs: number[]; clicks: number }>();
  for (const e of rows) {
    for (const sec of e.sections) {
      const key = `${e.path}|${sec.id}`;
      let a = acc.get(key);
      if (!a) {
        a = { path: e.path, section: sec.id, tops: [], heights: [], reachedMs: [], clicks: 0 };
        acc.set(key, a);
      }
      a.tops.push(sec.top);
      a.heights.push(sec.h);
      a.clicks += sec.c;
      if (sec.r) a.reachedMs.push(sec.ms / 1000);
    }
  }
  const out: SectionReport[] = Array.from(acc, ([key, a]) => {
    const views = viewsByPath.get(a.path) ?? 0;
    const ends = endsBySection.get(key) ?? 0;
    return {
      path: a.path,
      section: a.section,
      top: median(a.tops),
      height: median(a.heights),
      views,
      reached: a.reachedMs.length,
      reachRate: ratio(a.reachedMs.length, views),
      avgActiveSec: mean(a.reachedMs),
      medianActiveSec: median(a.reachedMs),
      clicks: a.clicks,
      conversions: goalsBySection.get(key) ?? 0,
      sessionEnds: ends,
      sessionEndShare: ratio(ends, endsByPath.get(a.path) ?? 0),
      relativeEngagement: 0,
    };
  });
  for (const [, list] of groupBy(out, (r) => r.path)) {
    const avg = mean(list.filter((r) => r.reached > 0).map((r) => r.avgActiveSec));
    for (const r of list) r.relativeEngagement = avg > 0 ? r.avgActiveSec / avg : 0;
  }
  return out.sort((a, b) => (a.path === b.path ? a.top - b.top : a.path.localeCompare(b.path)));
}

export interface ElementStat {
  section: string;
  element: string;
  label: string;
  kind: string;
  clicks: number;
  dead: number;
  rage: number;
  interactive: boolean;
  /** Page views with at least one click on this element. */
  views: number;
  /** Page views with rage clicks on this element. */
  rageViews: number;
}

export function elementStats(engagement: EngagementRow[]): ElementStat[] {
  const acc = new Map<string, ElementStat & { pv: Set<string>; ragePv: Set<string> }>();
  for (const e of engagement) {
    for (const c of e.clicks) {
      const key = `${c.s}|${c.e}`;
      let a = acc.get(key);
      if (!a) {
        a = { section: c.s, element: c.e, label: c.l, kind: c.k, clicks: 0, dead: 0, rage: 0, interactive: c.i === 1, views: 0, rageViews: 0, pv: new Set(), ragePv: new Set() };
        acc.set(key, a);
      }
      a.clicks += 1;
      a.dead += c.d;
      a.rage += c.r;
      if (!a.label && c.l) a.label = c.l;
      a.pv.add(e.pvId);
      if (c.r) a.ragePv.add(e.pvId);
    }
  }
  return Array.from(acc.values(), ({ pv, ragePv, ...rest }) => ({ ...rest, views: pv.size, rageViews: ragePv.size })).sort((a, b) => b.clicks - a.clicks);
}

export interface PageDetail {
  stat: PageStat | null;
  sections: SectionReport[];
  elements: ElementStat[];
  previousPages: { path: string; count: number }[];
  nextPages: { path: string; count: number }[];
  devices: { name: string; views: number; avgActiveSec: number }[];
}

export function pageDetail(
  path: string,
  pageviews: PageviewRow[],
  engagement: EngagementRow[],
  sessions: Session[],
  interactions: InteractionRow[],
): PageDetail {
  const prev = new Map<string, number>();
  const next = new Map<string, number>();
  for (const x of sessions) {
    x.pages.forEach((p, i) => {
      if (p !== path) return;
      const before = i > 0 ? x.pages[i - 1] : "(entrance)";
      const after = i < x.pages.length - 1 ? x.pages[i + 1] : "(exit)";
      prev.set(before, (prev.get(before) ?? 0) + 1);
      next.set(after, (next.get(after) ?? 0) + 1);
    });
  }
  const top = (m: Map<string, number>) =>
    Array.from(m, ([p, count]) => ({ path: p, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);
  const eng = engagement.filter((e) => e.path === path);
  const stat = pageStats(
    pageviews.filter((p) => p.path === path),
    eng,
    sessions,
    interactions,
  ).find((p) => p.path === path);
  return {
    stat: stat ?? null,
    sections: sectionStats(eng, sessions, interactions, path),
    elements: elementStats(eng).slice(0, 50),
    previousPages: top(prev),
    nextPages: top(next),
    devices: Array.from(groupBy(eng, (e) => e.device), ([name, list]) => ({
      name,
      views: list.length,
      avgActiveSec: mean(list.map((e) => e.activeMs / 1000)),
    })),
  };
}
