import { CONVERSION_LABELS, EVENTS, GOAL_CONVERSION_TYPES, type ConversionType } from "../constants";
import { bucketKey, bucketKeys, type DateRange } from "../ranges";
import { countBy, groupBy, ratio, type InteractionRow } from "./model";
import { DEFAULT_FUNNEL, funnel } from "./journeys";
import type { CustomPageRule, Session } from "./sessions";

export function conversionLabel(type: string): string {
  if (type.startsWith("custom:")) return `Custom: ${type.slice(7)}`;
  return CONVERSION_LABELS[type as ConversionType] ?? type;
}

function top(map: Map<string, number>, limit = 20) {
  return Array.from(map, ([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function conversionsReport(
  interactions: InteractionRow[],
  sessions: Session[],
  range: Pick<DateRange, "from" | "to" | "bucket" | "timeZone">,
  customPageRules: CustomPageRule[] = [],
) {
  const conv = interactions.filter((i) => i.event === EVENTS.conversion);
  const typeKey = (i: InteractionRow) => (i.type === "custom" && i.customName ? `custom:${i.customName}` : i.type);
  const byType = countBy(conv, typeKey);
  // Page-visit custom conversions are evaluated from page views, not events.
  for (const rule of customPageRules) {
    const count = sessions.filter((x) => x.conversions.includes(`custom:${rule.name}`)).length;
    if (count) byType.set(`custom:${rule.name}`, (byType.get(`custom:${rule.name}`) ?? 0) + count);
  }
  const sessionsByType = new Map<string, number>();
  for (const x of sessions) for (const t of new Set(x.conversions)) sessionsByType.set(t, (sessionsByType.get(t) ?? 0) + 1);

  const types = Array.from(byType, ([type, count]) => ({
    type,
    label: conversionLabel(type),
    goal: GOAL_CONVERSION_TYPES.has(type.startsWith("custom:") ? "custom" : type),
    count,
    sessions: sessionsByType.get(type) ?? 0,
    sessionRate: ratio(sessionsByType.get(type) ?? 0, sessions.length),
  })).sort((a, b) => b.count - a.count);

  const keys = bucketKeys(range);
  const series = new Map(keys.map((k) => [k, { key: k, goals: 0, interactions: 0 }]));
  for (const i of conv) {
    const p = series.get(bucketKey(new Date(i.t), range.bucket, range.timeZone));
    if (!p) continue;
    if (GOAL_CONVERSION_TYPES.has(i.type)) p.goals += 1;
    else p.interactions += 1;
  }

  const forms = Array.from(
    groupBy(
      interactions.filter((i) => i.formId && (i.event === EVENTS.formStart || i.event === EVENTS.formAbandon || i.event === EVENTS.formError || i.type === "form_submit")),
      (i) => i.formId,
    ),
    ([formId, list]) => {
      const starts = list.filter((i) => i.event === EVENTS.formStart).length;
      const submits = list.filter((i) => i.type === "form_submit").length;
      const abandons = list.filter((i) => i.event === EVENTS.formAbandon).length;
      const errors = list.filter((i) => i.event === EVENTS.formError).length;
      const lastFields = countBy(
        list.filter((i) => i.event === EVENTS.formAbandon && i.lastField),
        (i) => i.lastField,
      );
      return {
        formId,
        pages: Array.from(new Set(list.map((i) => i.path))),
        starts,
        submits,
        abandons,
        errors,
        completionRate: ratio(submits, starts),
        abandonmentRate: ratio(Math.max(abandons, starts - submits), starts),
        abandonedAtField: top(lastFields, 5),
      };
    },
  ).sort((a, b) => b.starts - a.starts);

  return {
    totals: {
      goals: types.filter((t) => t.goal).reduce((a, t) => a + t.count, 0),
      interactions: types.filter((t) => !t.goal).reduce((a, t) => a + t.count, 0),
      convertingSessions: sessions.filter((x) => x.goal).length,
      sessions: sessions.length,
      conversionRate: ratio(sessions.filter((x) => x.goal).length, sessions.length),
    },
    types,
    byPage: top(countBy(
      conv.filter((i) => GOAL_CONVERSION_TYPES.has(i.type)),
      (i) => i.path,
    )),
    bySection: top(countBy(
      conv.filter((i) => i.section),
      (i) => `${i.path} · ${i.section}`,
    )),
    topLabels: top(countBy(
      conv.filter((i) => i.label),
      (i) => `${conversionLabel(typeKey(i))} · ${i.label}`,
    )),
    bookingIntent: conv.filter((i) => i.booking).length,
    externalHosts: top(countBy(
      conv.filter((i) => i.type === "external_link" && i.source),
      (i) => i.source,
    )),
    series: keys.map((k) => series.get(k)!),
    forms,
    funnel: funnel(sessions, DEFAULT_FUNNEL),
  };
}
