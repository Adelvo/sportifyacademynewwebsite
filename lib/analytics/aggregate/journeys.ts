import { GOAL_CONVERSION_TYPES } from "../constants";
import { countBy, mean, ratio } from "./model";
import { SERVICE_PATH_PREFIXES, type Session, type TimelineItem } from "./sessions";

/** One funnel step. Pages match exactly, or by prefix when the value ends in "*". */
export type FunnelStep =
  | { kind: "any_page"; label?: string }
  | { kind: "page"; value: string; label?: string }
  | { kind: "service_page"; label?: string }
  | { kind: "event"; value: string; label?: string }
  | { kind: "conversion"; value: string; label?: string }
  | { kind: "goal"; label?: string };

export const DEFAULT_FUNNEL: FunnelStep[] = [
  { kind: "any_page", label: "Visited the website" },
  { kind: "service_page", label: "Viewed a service page" },
  { kind: "conversion", value: "cta_click|booking_click|whatsapp_click|phone_click|email_click", label: "Clicked a call to action" },
  { kind: "event", value: "form_start|conversion:whatsapp_click|conversion:booking_click", label: "Started a form or booking" },
  { kind: "goal", label: "Converted (goal reached)" },
];

function pageMatches(path: string, value: string): boolean {
  return value.endsWith("*") ? path.startsWith(value.slice(0, -1)) : path === value;
}

function stepMatches(item: TimelineItem, step: FunnelStep): boolean {
  switch (step.kind) {
    case "any_page":
      return item.kind === "page";
    case "page":
      return item.kind === "page" && pageMatches(item.value, step.value);
    case "service_page":
      return item.kind === "page" && SERVICE_PATH_PREFIXES.some((p) => item.value.startsWith(p));
    case "event":
      return item.kind === "event" && step.value.split("|").includes(item.value);
    case "conversion":
      return item.kind === "event" && item.value.startsWith("conversion:") && step.value.split("|").includes(item.value.slice(11));
    case "goal":
      return item.kind === "event" && item.value.startsWith("conversion:") && GOAL_CONVERSION_TYPES.has(item.value.slice(11));
  }
}

export function stepLabel(step: FunnelStep): string {
  if (step.label) return step.label;
  switch (step.kind) {
    case "any_page":
      return "Any page";
    case "page":
      return `Viewed ${step.value}`;
    case "service_page":
      return "Viewed a service page";
    case "event":
      return `Event: ${step.value}`;
    case "conversion":
      return `Conversion: ${step.value}`;
    case "goal":
      return "Goal conversion";
  }
}

export interface FunnelResult {
  steps: { label: string; count: number; fromPrevious: number; fromStart: number; dropOff: number }[];
  /** Where visitors who stopped after each step went last (exit page). */
  dropOffPages: { step: number; path: string; count: number }[][];
}

/** Ordered funnel within a visit: each step must happen at or after the previous one. */
export function funnel(sessions: Session[], steps: FunnelStep[]): FunnelResult {
  const counts = steps.map(() => 0);
  const dropped: Map<string, number>[] = steps.map(() => new Map());
  for (const x of sessions) {
    let index = 0;
    let lastTime = -Infinity;
    for (const item of x.timeline) {
      if (index >= steps.length) break;
      if (item.t >= lastTime && stepMatches(item, steps[index])) {
        counts[index] += 1;
        lastTime = item.t;
        index += 1;
      }
    }
    if (index > 0 && index < steps.length) {
      const m = dropped[index - 1];
      m.set(x.exit, (m.get(x.exit) ?? 0) + 1);
    }
  }
  return {
    steps: steps.map((step, i) => ({
      label: stepLabel(step),
      count: counts[i],
      fromPrevious: i === 0 ? 1 : ratio(counts[i], counts[i - 1]),
      fromStart: ratio(counts[i], counts[0]),
      dropOff: i === 0 ? 0 : 1 - ratio(counts[i], counts[i - 1]),
    })),
    dropOffPages: dropped.map((m, i) =>
      Array.from(m, ([path, count]) => ({ step: i, path, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
    ),
  };
}

function topCounts(map: Map<string, number>, limit = 20) {
  return Array.from(map, ([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

/** Collapses repeats ("/a → /a") so paths read as navigation, not reloads. */
function compact(pages: string[], max = 5): string[] {
  const out: string[] = [];
  for (const p of pages) if (out[out.length - 1] !== p) out.push(p);
  return out.length > max ? [...out.slice(0, max), "…"] : out;
}

export function journeys(sessions: Session[], steps: FunnelStep[] = DEFAULT_FUNNEL) {
  const transitions = new Map<string, number>();
  const pageViews = new Map<string, number>();
  for (const x of sessions) {
    x.pages.forEach((p, i) => {
      pageViews.set(p, (pageViews.get(p) ?? 0) + 1);
      if (i > 0 && x.pages[i - 1] !== p) {
        const key = `${x.pages[i - 1]} → ${p}`;
        transitions.set(key, (transitions.get(key) ?? 0) + 1);
      }
    });
  }
  const exits = countBy(sessions, (x) => x.exit);
  const dropOff = Array.from(pageViews, ([path, views]) => ({
    path,
    views,
    exits: exits.get(path) ?? 0,
    exitRate: ratio(exits.get(path) ?? 0, views),
  })).sort((a, b) => b.exits - a.exits);
  const converting = sessions.filter((x) => x.goal);
  return {
    sessions: sessions.length,
    avgPages: mean(sessions.map((x) => x.pageviews)),
    entryPages: topCounts(countBy(sessions, (x) => x.entry)),
    exitPages: topCounts(exits),
    paths: topCounts(countBy(sessions, (x) => compact(x.pages).join(" → "))),
    transitions: topCounts(transitions, 30),
    dropOff: dropOff.slice(0, 20),
    conversionPaths: topCounts(countBy(converting, (x) => compact(x.pages).join(" → "))),
    funnel: funnel(sessions, steps),
  };
}
