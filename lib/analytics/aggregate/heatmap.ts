import type { DeviceType } from "../constants";
import { countBy, mean, ratio, sum, type EngagementRow } from "./model";
import type { Session } from "./sessions";

export const HEATMAP_TYPES = ["click", "scroll", "attention", "movement", "dead", "rage", "exit"] as const;
export type HeatmapType = (typeof HEATMAP_TYPES)[number];

/** A click hotspot. Coordinates are resolved in the browser against the live page (element first). */
export interface HeatPoint {
  s: string;
  e: string;
  ex: number;
  ey: number;
  sx: number;
  sy: number;
  px: number;
  py: number;
  f: 0 | 1;
  /** Click type ("button", "nav", "link", "image", "form", "other") or "non-interactive". */
  k: string;
  w: number;
}

export interface HeatElement {
  s: string;
  e: string;
  label: string;
  kind: string;
  interactive: boolean;
  clicks: number;
  dead: number;
  rage: number;
  fixed: boolean;
}

export interface HeatSection {
  id: string;
  top: number;
  height: number;
  views: number;
  reached: number;
  reachRate: number;
  avgActiveSec: number;
  totalActiveSec: number;
  attentionShare: number;
  clicks: number;
  exits: number;
  exitShare: number;
  sessionEnds: number;
  sessionEndShare: number;
}

export interface HeatmapData {
  path: string;
  device: DeviceType | "all";
  pageviews: number;
  totals: { clicks: number; dead: number; rage: number; movementSamples: number; exits: number };
  clickKinds: Record<string, number>;
  points: { click: HeatPoint[]; dead: HeatPoint[]; rage: HeatPoint[] };
  elements: HeatElement[];
  movement: { s: string; col: number; row: number; w: number }[];
  sections: HeatSection[];
  scroll: {
    avgMaxScroll: number;
    /** Share of page views reaching at least each depth (0, 5, ..., 100 %). */
    reach: { depth: number; share: number }[];
    milestones: { depth: number; share: number }[];
  };
}

const MAX_POINTS = 4000;

function addPoint(map: Map<string, HeatPoint>, p: Omit<HeatPoint, "w">) {
  // Points on the same element at nearly the same spot are merged, which keeps the payload small.
  const key = `${p.s}|${p.e}|${p.k}|${p.ex.toFixed(2)}|${p.ey.toFixed(2)}|${p.px.toFixed(3)}|${p.py.toFixed(3)}`;
  const current = map.get(key);
  if (current) current.w += 1;
  else map.set(key, { ...p, w: 1 });
}

function top(map: Map<string, HeatPoint>): HeatPoint[] {
  return Array.from(map.values())
    .sort((a, b) => b.w - a.w)
    .slice(0, MAX_POINTS);
}

/**
 * Everything the heatmap viewer needs for one page and device, in one response:
 * clicks (all, dead, rage), elements, sampled movement, section attention, scroll reach and exits.
 */
export function heatmapData(path: string, device: DeviceType | "all", engagementAll: EngagementRow[], sessions: Session[]): HeatmapData {
  const rows = engagementAll.filter((e) => e.path === path && (device === "all" || e.device === device));
  const clickMap = new Map<string, HeatPoint>();
  const deadMap = new Map<string, HeatPoint>();
  const rageMap = new Map<string, HeatPoint>();
  const elements = new Map<string, HeatElement>();
  const kinds: Record<string, number> = {};
  const movement = new Map<string, number>();
  let movementSamples = 0;

  for (const row of rows) {
    for (const c of row.clicks) {
      const kind = c.i ? c.k : "non-interactive";
      const point = { s: c.s, e: c.e, ex: c.ex, ey: c.ey, sx: c.sx, sy: c.sy, px: c.px, py: c.py, f: c.f, k: kind };
      addPoint(clickMap, point);
      if (c.d) addPoint(deadMap, point);
      if (c.r) addPoint(rageMap, point);
      kinds[kind] = (kinds[kind] ?? 0) + 1;
      const key = `${c.s}|${c.e}`;
      let el = elements.get(key);
      if (!el) {
        el = { s: c.s, e: c.e, label: c.l, kind: c.k, interactive: c.i === 1, clicks: 0, dead: 0, rage: 0, fixed: c.f === 1 };
        elements.set(key, el);
      }
      el.clicks += 1;
      el.dead += c.d;
      el.rage += c.r;
      if (!el.label && c.l) el.label = c.l;
    }
    for (const cell of row.mouse) {
      const parts = cell.split("|");
      if (parts.length !== 4) continue;
      const count = Number(parts[3]);
      if (!Number.isFinite(count)) continue;
      const key = `${parts[0]}|${parts[1]}|${parts[2]}`;
      movement.set(key, (movement.get(key) ?? 0) + count);
      movementSamples += count;
    }
  }

  // Exits: the section most in view when the page view ended (any exit), and when the whole visit ended.
  const sessionIds = new Set(sessions.filter((x) => x.exit === path).map((x) => x.id));
  const lastPvOfSession = new Map<string, EngagementRow>();
  for (const row of rows) {
    if (!sessionIds.has(row.sid)) continue;
    const current = lastPvOfSession.get(row.sid);
    if (!current || row.t > current.t) lastPvOfSession.set(row.sid, row);
  }
  const exitsBySection = countBy(
    rows.filter((r) => r.lastSection),
    (r) => r.lastSection,
  );
  const sessionEndsBySection = countBy(
    Array.from(lastPvOfSession.values()).filter((r) => r.lastSection),
    (r) => r.lastSection,
  );
  const totalExits = sum(Array.from(exitsBySection.values()));
  const totalSessionEnds = sum(Array.from(sessionEndsBySection.values()));

  const secAcc = new Map<string, { tops: number[]; heights: number[]; ms: number[]; reached: number; clicks: number }>();
  for (const row of rows) {
    for (const sec of row.sections) {
      let a = secAcc.get(sec.id);
      if (!a) {
        a = { tops: [], heights: [], ms: [], reached: 0, clicks: 0 };
        secAcc.set(sec.id, a);
      }
      a.tops.push(sec.top);
      a.heights.push(sec.h);
      a.clicks += sec.c;
      if (sec.r) {
        a.reached += 1;
        a.ms.push(sec.ms / 1000);
      }
    }
  }
  const totalActive = sum(Array.from(secAcc.values(), (a) => sum(a.ms)));
  const sections: HeatSection[] = Array.from(secAcc, ([id, a]) => ({
    id,
    top: mean(a.tops),
    height: mean(a.heights),
    views: rows.length,
    reached: a.reached,
    reachRate: ratio(a.reached, rows.length),
    avgActiveSec: mean(a.ms),
    totalActiveSec: sum(a.ms),
    attentionShare: ratio(sum(a.ms), totalActive),
    clicks: a.clicks,
    exits: exitsBySection.get(id) ?? 0,
    exitShare: ratio(exitsBySection.get(id) ?? 0, totalExits),
    sessionEnds: sessionEndsBySection.get(id) ?? 0,
    sessionEndShare: ratio(sessionEndsBySection.get(id) ?? 0, totalSessionEnds),
  })).sort((a, b) => a.top - b.top);

  const depths = Array.from({ length: 21 }, (_, i) => i * 5);
  const reach = depths.map((depth) => ({ depth, share: ratio(rows.filter((r) => r.maxScroll >= depth).length, rows.length) }));

  return {
    path,
    device,
    pageviews: rows.length,
    totals: {
      clicks: sum(rows.map((r) => r.clickCount)),
      dead: sum(rows.map((r) => r.deadCount)),
      rage: sum(rows.map((r) => r.rageCount)),
      movementSamples,
      exits: totalExits,
    },
    clickKinds: kinds,
    points: { click: top(clickMap), dead: top(deadMap), rage: top(rageMap) },
    elements: Array.from(elements.values()).sort((a, b) => b.clicks - a.clicks),
    movement: Array.from(movement, ([key, w]) => {
      const [sec, col, row] = key.split("|");
      return { s: sec, col: Number(col), row: Number(row), w };
    }),
    sections,
    scroll: {
      avgMaxScroll: mean(rows.map((r) => r.maxScroll)),
      reach,
      milestones: [25, 50, 75, 100].map((depth) => ({ depth, share: reach.find((r) => r.depth === depth)?.share ?? 0 })),
    },
  };
}
