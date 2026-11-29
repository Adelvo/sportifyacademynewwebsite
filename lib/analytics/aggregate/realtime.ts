import { classifyChannel } from "../classify";
import { EVENTS, REALTIME_WINDOW_MINUTES } from "../constants";
import { countBy } from "./model";

export interface RealtimeEvent {
  t: number;
  event: string;
  did: string;
  sid: string;
  path: string;
  type: string;
  label: string;
  refDomain: string;
  utmSource: string;
  utmMedium: string;
  device: string;
  country: string;
}

const LABELS: Record<string, string> = {
  $pageview: "Page view",
  $pageleave: "Left page",
  [EVENTS.engagement]: "Page engagement",
  [EVENTS.conversion]: "Conversion",
  [EVENTS.formStart]: "Form started",
  [EVENTS.formAbandon]: "Form abandoned",
  [EVENTS.formError]: "Form error",
  [EVENTS.jsError]: "JavaScript error",
};

/** Active = any event from the visit in the last REALTIME_WINDOW_MINUTES minutes. */
export function realtimeReport(events: RealtimeEvent[], now: number, siteHost?: string) {
  const windowStart = now - REALTIME_WINDOW_MINUTES * 60_000;
  const recent = events.filter((e) => e.t >= windowStart);
  const latestBySession = new Map<string, RealtimeEvent>();
  for (const e of [...recent].sort((a, b) => a.t - b.t)) {
    if (e.event === "$pageview" || !latestBySession.has(e.sid)) latestBySession.set(e.sid, e);
  }
  const perMinute = Array.from({ length: 30 }, (_, i) => {
    const start = now - (30 - i) * 60_000;
    const inMinute = events.filter((e) => e.t >= start && e.t < start + 60_000);
    return { minute: i - 29, pageviews: inMinute.filter((e) => e.event === "$pageview").length, visitors: new Set(inMinute.map((e) => e.did)).size };
  });
  const pageviews = events.filter((e) => e.event === "$pageview");
  return {
    windowMinutes: REALTIME_WINDOW_MINUTES,
    activeVisitors: new Set(recent.map((e) => e.did)).size,
    activeSessions: latestBySession.size,
    currentPages: Array.from(countBy(Array.from(latestBySession.values()), (e) => e.path || "(unknown)"), ([path, count]) => ({ path, count })).sort(
      (a, b) => b.count - a.count,
    ),
    perMinute,
    recentPageviews: pageviews.slice(0, 25).map((e) => ({ t: e.t, path: e.path, device: e.device, country: e.country, visitor: e.did.slice(-6) })),
    recentConversions: events
      .filter((e) => e.event === EVENTS.conversion)
      .slice(0, 25)
      .map((e) => ({ t: e.t, type: e.type, label: e.label, path: e.path, visitor: e.did.slice(-6) })),
    recentInteractions: events
      .filter((e) => e.event !== "$pageview" && e.event !== "$pageleave")
      .slice(0, 40)
      .map((e) => ({ t: e.t, event: LABELS[e.event] ?? e.event, detail: e.type || e.label || "", path: e.path, visitor: e.did.slice(-6) })),
    recentSources: Array.from(
      countBy(pageviews, (e) => classifyChannel({ referringDomain: e.refDomain, utmSource: e.utmSource, utmMedium: e.utmMedium, siteHost })),
      ([channel, count]) => ({ channel, count }),
    )
      .filter((r) => r.channel !== "Internal")
      .sort((a, b) => b.count - a.count),
  };
}
