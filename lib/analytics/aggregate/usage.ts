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
  const replayAllowed = level === "full" && (recordingShare === null ? true : recordingShare < u.reduceAt);
  return { level, replayAllowed, eventShare, recordingShare, projectedEvents, projectedShare, warnings, reason };
}

/** Start and end of the current billing period, given the day of month it starts (UTC). */
export function billingPeriod(now: Date, billingDay: number): { start: Date; end: Date } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  let start = new Date(Date.UTC(y, m, billingDay));
  if (start > now) start = new Date(Date.UTC(y, m - 1, billingDay));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, billingDay));
  return { start, end };
}
