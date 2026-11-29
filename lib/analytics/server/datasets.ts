import "server-only";
import { EVENTS } from "../constants";
import { bool, device, jsonArray, n, optNum, s, time, type EngagementRow, type InteractionRow, type PageviewRow } from "../aggregate/model";
import type { RealtimeEvent } from "../aggregate/realtime";
import type { ClickPoint, SectionStat } from "../types";
import { cached } from "./cache";
import { hogql, int, str, strList, ts, type Row } from "./posthog";

/**
 * Raw datasets fetched from PostHog with HogQL and normalised. Each is cached per date range, and the reports
 * reuse them, so opening several dashboard pages costs only a handful of PostHog queries.
 */

export const ROW_LIMIT = 50_000;
const TTL = 5 * 60_000;

/**
 * "real" (default) leaves out test traffic: events tagged `sa_test` by authorised end-to-end test sessions.
 * "test" shows only that test traffic, so test runs can be checked without mixing with visitor data.
 */
export type Traffic = "real" | "test";

export interface Span {
  from: Date;
  to: Date;
  /** Cache key. Must differ between traffic modes (see `span()` in reports.ts). */
  key: string;
  traffic?: Traffic;
}

export function trafficFilter(traffic: Traffic = "real"): string {
  return traffic === "test" ? "isNotNull(properties.sa_test)" : "isNull(properties.sa_test)";
}

function where(span: Span, extra = ""): string {
  return `timestamp >= ${ts(span.from)} AND timestamp < ${ts(span.to)} AND ${trafficFilter(span.traffic)}${extra ? ` AND ${extra}` : ""}`;
}

export interface Dataset<T> {
  rows: T[];
  truncated: boolean;
}

function mapPageview(r: Row): PageviewRow {
  const sw = n(r.sw);
  const sh = n(r.sh);
  return {
    t: time(r.timestamp),
    did: s(r.distinct_id),
    sid: s(r.sid),
    path: s(r.path) || "/",
    refDomain: s(r.ref_domain),
    utmSource: s(r.utm_source),
    utmMedium: s(r.utm_medium),
    utmCampaign: s(r.utm_campaign),
    paid: bool(r.paid),
    browser: s(r.browser),
    os: s(r.os),
    device: device(null, r.vw || r.sw),
    screen: sw && sh ? `${sw}×${sh}` : "",
    countryCode: s(r.country_code),
    country: s(r.country),
    region: s(r.region),
  };
}

export function pageviews(span: Span, options: { fresh?: boolean } = {}): Promise<Dataset<PageviewRow>> {
  return cached(
    `pv:${span.key}`,
    TTL,
    async () => {
      const { rows, truncated } = await hogql(
        "pageviews",
        `SELECT timestamp, distinct_id, properties.$session_id AS sid, properties.$pathname AS path,
          properties.$referring_domain AS ref_domain, properties.utm_source AS utm_source, properties.utm_medium AS utm_medium,
          properties.utm_campaign AS utm_campaign, properties.paid_click_id AS paid, properties.$browser AS browser, properties.$os AS os,
          properties.$viewport_width AS vw, properties.$screen_width AS sw, properties.$screen_height AS sh,
          properties.$geoip_country_code AS country_code, properties.$geoip_country_name AS country,
          properties.$geoip_subdivision_1_name AS region
        FROM events WHERE event = '$pageview' AND ${where(span)}
        ORDER BY timestamp DESC LIMIT ${ROW_LIMIT}`,
        ROW_LIMIT,
      );
      return { rows: rows.map(mapPageview), truncated };
    },
    options,
  );
}

const ENGAGEMENT_BASE = `timestamp, distinct_id, properties.$session_id AS sid, properties.pv_id AS pv_id, properties.seq AS seq,
  properties.path AS path, properties.device_type AS device_type, properties.viewport_w AS vw, properties.active_ms AS active_ms,
  properties.total_ms AS total_ms, properties.max_scroll_pct AS max_scroll, properties.sections AS sections,
  properties.last_section AS last_section, properties.click_count AS click_count, properties.rage_count AS rage_count,
  properties.dead_count AS dead_count, properties.lcp AS lcp, properties.inp AS inp, properties.cls AS cls, properties.fcp AS fcp,
  properties.ttfb AS ttfb, properties.load_ms AS load_ms, properties.js_errors AS js_errors`;

function mapEngagement(r: Row): EngagementRow {
  return {
    t: time(r.timestamp),
    did: s(r.distinct_id),
    sid: s(r.sid),
    pvId: s(r.pv_id),
    seq: n(r.seq),
    path: s(r.path) || "/",
    device: device(r.device_type, r.vw),
    activeMs: n(r.active_ms),
    totalMs: n(r.total_ms),
    maxScroll: n(r.max_scroll),
    sections: jsonArray<SectionStat>(r.sections).filter((x) => x && typeof x.id === "string"),
    lastSection: s(r.last_section),
    clicks: jsonArray<ClickPoint>(r.clicks).filter((x) => x && typeof x.px === "number"),
    clickCount: n(r.click_count),
    rageCount: n(r.rage_count),
    deadCount: n(r.dead_count),
    mouse: jsonArray<string>(r.mouse).filter((x) => typeof x === "string"),
    lcp: optNum(r.lcp),
    inp: optNum(r.inp),
    cls: optNum(r.cls),
    fcp: optNum(r.fcp),
    ttfb: optNum(r.ttfb),
    loadMs: optNum(r.load_ms),
    jsErrors: n(r.js_errors),
  };
}

/** Engagement snapshots without mouse movement (for site-wide reports). */
export function engagement(span: Span, options: { fresh?: boolean } = {}): Promise<Dataset<EngagementRow>> {
  return cached(
    `eng:${span.key}`,
    TTL,
    async () => {
      const { rows, truncated } = await hogql(
        "engagement",
        `SELECT ${ENGAGEMENT_BASE}, properties.clicks AS clicks FROM events WHERE event = ${str(EVENTS.engagement)} AND ${where(span)}
        ORDER BY timestamp DESC LIMIT ${ROW_LIMIT}`,
        ROW_LIMIT,
      );
      return { rows: rows.map(mapEngagement), truncated };
    },
    options,
  );
}

/** Full snapshots for one page, including clicks and mouse movement (for heatmaps and page detail). */
export function pageEngagement(span: Span, path: string, options: { fresh?: boolean } = {}): Promise<Dataset<EngagementRow>> {
  return cached(
    `engp:${span.key}:${path}`,
    TTL,
    async () => {
      const limit = 20_000;
      const { rows, truncated } = await hogql(
        "page_engagement",
        `SELECT ${ENGAGEMENT_BASE}, properties.clicks AS clicks, properties.mouse AS mouse FROM events
        WHERE event = ${str(EVENTS.engagement)} AND properties.path = ${str(path)} AND ${where(span)}
        ORDER BY timestamp DESC LIMIT ${limit}`,
        limit,
      );
      return { rows: rows.map(mapEngagement), truncated };
    },
    options,
  );
}

function mapInteraction(r: Row): InteractionRow {
  return {
    t: time(r.timestamp),
    did: s(r.distinct_id),
    sid: s(r.sid),
    event: s(r.event),
    type: s(r.conversion_type),
    customName: s(r.custom_name),
    booking: bool(r.booking_intent),
    label: s(r.label),
    section: s(r.section),
    path: s(r.path) || s(r.pathname) || "/",
    formId: s(r.form_id),
    fieldsTouched: n(r.fields_touched),
    lastField: s(r.last_field),
    message: s(r.message),
    source: s(r.source) || s(r.target_host),
  };
}

const INTERACTION_EVENTS = [EVENTS.conversion, EVENTS.formStart, EVENTS.formAbandon, EVENTS.formError, EVENTS.jsError];

export function interactions(span: Span, options: { fresh?: boolean } = {}): Promise<Dataset<InteractionRow>> {
  return cached(
    `int:${span.key}`,
    TTL,
    async () => {
      const { rows, truncated } = await hogql(
        "interactions",
        `SELECT timestamp, distinct_id, event, properties.$session_id AS sid, properties.$pathname AS pathname, properties.path AS path,
          properties.conversion_type AS conversion_type, properties.custom_name AS custom_name, properties.booking_intent AS booking_intent,
          properties.label AS label, properties.section AS section, properties.form_id AS form_id, properties.fields_touched AS fields_touched,
          properties.last_field AS last_field, properties.message AS message, properties.source AS source, properties.target_host AS target_host
        FROM events WHERE event IN ${strList(INTERACTION_EVENTS)} AND ${where(span)}
        ORDER BY timestamp DESC LIMIT ${ROW_LIMIT}`,
        ROW_LIMIT,
      );
      return { rows: rows.map(mapInteraction), truncated };
    },
    options,
  );
}

export interface TotalsRow {
  pageviews: number;
  visitors: number;
  sessions: number;
}

/** Exact counts (not affected by the row limit). */
export function totals(span: Span, options: { fresh?: boolean } = {}): Promise<TotalsRow> {
  return cached(
    `tot:${span.key}`,
    TTL,
    async () => {
      const { rows } = await hogql(
        "totals",
        `SELECT count() AS pageviews, uniq(distinct_id) AS visitors, uniq(properties.$session_id) AS sessions
        FROM events WHERE event = '$pageview' AND ${where(span)}`,
      );
      const r = rows[0] ?? {};
      return { pageviews: n(r.pageviews), visitors: n(r.visitors), sessions: n(r.sessions) };
    },
    options,
  );
}

/** Visitors in the range who were already seen before it started (returning visitors). */
export function returningIds(span: Span, lookbackDays: number, options: { fresh?: boolean } = {}): Promise<Set<string>> {
  return cached(
    `ret:${span.key}`,
    TTL,
    async () => {
      const since = new Date(span.from.getTime() - lookbackDays * 86_400_000);
      const { rows } = await hogql(
        "returning",
        `SELECT DISTINCT distinct_id FROM events
        WHERE event = '$pageview' AND timestamp >= ${ts(since)} AND timestamp < ${ts(span.from)} AND ${trafficFilter(span.traffic)}
          AND distinct_id IN (SELECT DISTINCT distinct_id FROM events WHERE event = '$pageview' AND ${where(span)})
        LIMIT ${ROW_LIMIT}`,
      );
      return new Set(rows.map((r) => s(r.distinct_id)));
    },
    options,
  );
}

/** Session ids that have a recording. Returns null when the replay table cannot be queried. */
export function recordedSessions(span: Span, options: { fresh?: boolean } = {}): Promise<Set<string> | null> {
  return cached(
    `rec:${span.key}`,
    TTL,
    async () => {
      try {
        const { rows } = await hogql(
          "recordings",
          `SELECT session_id FROM raw_session_replay_events
          WHERE min_first_timestamp >= ${ts(span.from)} AND min_first_timestamp < ${ts(span.to)}
          GROUP BY session_id LIMIT ${int(ROW_LIMIT)}`,
        );
        return new Set(rows.map((r) => s(r.session_id)));
      } catch {
        return null;
      }
    },
    options,
  );
}

/** Events in the last 30 minutes, newest first. Cached briefly so polling stays cheap. */
export function realtimeEvents(now: Date, traffic: Traffic = "real"): Promise<RealtimeEvent[]> {
  const since = new Date(now.getTime() - 30 * 60_000);
  return cached(`rt:${traffic}:${Math.floor(now.getTime() / 15_000)}`, 15_000, async () => {
    const { rows } = await hogql(
      "realtime",
      `SELECT timestamp, event, distinct_id, properties.$session_id AS sid, properties.$pathname AS pathname, properties.path AS path,
        properties.conversion_type AS conversion_type, properties.label AS label, properties.$referring_domain AS ref_domain,
        properties.utm_source AS utm_source, properties.utm_medium AS utm_medium, properties.$viewport_width AS vw,
        properties.device_type AS device_type, properties.$geoip_country_name AS country
      FROM events WHERE timestamp >= ${ts(since)} AND event != '$pageleave' AND ${trafficFilter(traffic)}
      ORDER BY timestamp DESC LIMIT 2000`,
    );
    return rows.map((r) => ({
      t: time(r.timestamp),
      event: s(r.event),
      did: s(r.distinct_id),
      sid: s(r.sid),
      path: s(r.path) || s(r.pathname),
      type: s(r.conversion_type),
      label: s(r.label),
      refDomain: s(r.ref_domain),
      utmSource: s(r.utm_source),
      utmMedium: s(r.utm_medium),
      device: device(r.device_type, r.vw),
      country: s(r.country),
    }));
  });
}

export interface UsageCounts {
  events: number;
  byEvent: { event: string; count: number }[];
  recordings: number | null;
}

/** Month-to-date usage for free-tier protection. */
export function usageCounts(since: Date): Promise<UsageCounts> {
  return cached(`usage:${since.toISOString()}`, 15 * 60_000, async () => {
    const { rows } = await hogql(
      "usage",
      `SELECT event, count() AS c FROM events WHERE timestamp >= ${ts(since)} GROUP BY event ORDER BY c DESC LIMIT 200`,
    );
    let recordings: number | null = null;
    try {
      const rec = await hogql("usage_recordings", `SELECT uniq(session_id) AS c FROM raw_session_replay_events WHERE min_first_timestamp >= ${ts(since)}`);
      recordings = n(rec.rows[0]?.c);
    } catch {
      recordings = null;
    }
    const byEvent = rows.map((r) => ({ event: s(r.event), count: n(r.c) }));
    return { events: byEvent.reduce((a, r) => a + r.count, 0), byEvent, recordings };
  });
}
