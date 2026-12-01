import type { TrackingLevel } from "../types";

export interface UsageInput {
  events: number;
  recordings: number | null;
  eventLimit: number;
  recordingLimit: number;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
  reduceAt: number;
  pauseAt: number;
  override: string;
}

export interface UsageStatus {
  level: TrackingLevel;
  replayAllowed: boolean;
  eventShare: number;
  recordingShare: number | null;
  projectedEvents: number;
  projectedShare: number;
  warnings: string[];
  reason: string;
}

/**
 * Decides how much to track from month-to-date usage:
 *  - "paused" when events reach `pauseAt` of the limit,
 *  - "reduced" (no replay, no mouse movement) at `reduceAt`, or when the current pace would pass the limit,
 *  - replay stops separately when recordings reach `reduceAt` of their limit.
 */
export function usageStatus(u: UsageInput): UsageStatus {
  const elapsed = Math.max(1, u.now.getTime() - u.periodStart.getTime());
  const period = Math.max(elapsed, u.periodEnd.getTime() - u.periodStart.getTime());
  const projectedEvents = Math.round((u.events / elapsed) * period);
  const eventShare = u.events / u.eventLimit;
  const projectedShare = projectedEvents / u.eventLimit;
  const recordingShare = u.recordings === null || u.recordingLimit <= 0 ? null : u.recordings / u.recordingLimit;
  const warnings: string[] = [];
  const pctText = (x: number) => `${Math.round(x * 100)}%`;

  if (eventShare >= u.reduceAt) warnings.push(`Events this billing period are at ${pctText(eventShare)} of the configured limit.`);
  else if (projectedShare >= 1 && elapsed > 3 * 86_400_000) warnings.push(`At the current pace, events will reach ${pctText(projectedShare)} of the limit by the end of the period.`);
  if (recordingShare !== null && recordingShare >= u.reduceAt) warnings.push(`Session recordings are at ${pctText(recordingShare)} of the configured limit. New recordings are paused.`);
  if (u.recordings === null && u.recordingLimit > 0) warnings.push("Recording usage could not be checked, so new recordings are paused until it can.");

  let level: TrackingLevel = "full";
  let reason = "Within limits";
  if (eventShare >= u.pauseAt) {
    level = "paused";
    reason = `Events at ${pctText(eventShare)} of limit`;
  } else if (eventShare >= u.reduceAt || (projectedShare >= 1.1 && elapsed > 3 * 86_400_000)) {
    level = "reduced";
    reason = eventShare >= u.reduceAt ? `Events at ${pctText(eventShare)} of limit` : `Projected ${pctText(projectedShare)} of limit`;
  }
  if (["full", "reduced", "paused"].includes(u.override)) {
    level = u.override as TrackingLevel;
    reason = `Set manually (ANALYTICS_TRACKING=${u.override})`;
  }
  // Fails safe: when recording usage is unknown, no new recordings start (a recording limit of 0 means "off").
  const replayAllowed = level === "full" && recordingShare !== null && recordingShare < u.reduceAt;
  return { level, replayAllowed, eventShare, recordingShare, projectedEvents, projectedShare, warnings, reason };
}

/**
 * When PostHog's monthly billing period starts, in UTC. PostHog bills in UTC and starts each period on the
 * same day of the month and time of day as the first one (Organization → Billing shows it). Months without
 * that day (e.g. the 31st) start on their last day.
 */
export interface BillingAnchor {
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/**
 * Parses ANALYTICS_BILLING_PERIOD_START: any period start as an ISO timestamp, e.g. "2026-11-28T10:48:00Z".
 * A timestamp without a zone is rejected rather than guessed, because PostHog's periods are in UTC.
 */
export function parseBillingAnchor(raw: string | undefined): BillingAnchor | null {
  const text = (raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(text)) return null;
  const d = new Date(text);
  if (!Number.isFinite(d.getTime())) return null;
  return { day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() };
}

function startInMonth(year: number, month: number, a: BillingAnchor): Date {
  const first = new Date(Date.UTC(year, month, 1));
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(a.day, daysInMonth), a.hour, a.minute, a.second));
}

/** Start (inclusive) and end (exclusive) of the billing period containing `now`. A number is a day at 00:00 UTC. */
export function billingPeriod(now: Date, anchor: number | BillingAnchor): { start: Date; end: Date } {
  const a: BillingAnchor = typeof anchor === "number" ? { day: anchor, hour: 0, minute: 0, second: 0 } : anchor;
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  let start = startInMonth(y, m, a);
  if (start > now) start = startInMonth(y, m - 1, a);
  const end = startInMonth(start.getUTCFullYear(), start.getUTCMonth() + 1, a);
  return { start, end };
}
