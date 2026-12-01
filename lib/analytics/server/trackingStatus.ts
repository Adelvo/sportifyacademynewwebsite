import "server-only";
import type { TrackingLevel, TrackingStatus } from "../types";
import { customConversionsOrEmpty } from "./customConversions";
import { analyticsEnv, posthogConfigured } from "./env";
import { usage } from "./reports";

/**
 * The tracking level browsers use (free-tier protection), served by /api/analytics/status.
 *
 * Fails safe: whenever usage cannot be checked (no API key, PostHog unreachable, query error), tracking runs
 * "reduced" (no recordings, no mouse movement), or "paused" if the last successful check said paused. A
 * fallback is cached for only 1 minute, so normal tracking resumes soon after PostHog answers again.
 */

const OK_TTL_MS = 10 * 60_000;
const FALLBACK_TTL_MS = 60_000;
const ORDER: TrackingLevel[] = ["full", "reduced", "paused"];

let cache: { status: TrackingStatus; expires: number; fallback: boolean } | null = null;
let inflight: Promise<{ status: TrackingStatus; fallback: boolean }> | null = null;
/** Last level computed from real usage data on this instance. */
let lastKnownLevel: TrackingLevel | null = null;

function stricter(a: TrackingLevel, b: TrackingLevel): TrackingLevel {
  return ORDER[Math.max(ORDER.indexOf(a), ORDER.indexOf(b))];
}

function manualLevel(override: string): TrackingLevel | null {
  return (ORDER as string[]).includes(override) ? (override as TrackingLevel) : null;
}

/** Status used when usage is unknown. A manual ANALYTICS_TRACKING level still wins. */
export function fallbackStatus(reason: string, override: string, lastKnown: TrackingLevel | null): TrackingStatus {
  const level = manualLevel(override) ?? stricter("reduced", lastKnown ?? "reduced");
  const env = analyticsEnv();
  return {
    level,
    replaySampleRate: level === "full" ? env.replaySampleRate : 0,
    mouseTracking: level === "full",
    customClickConversions: [],
    reason,
  };
}

async function compute(): Promise<{ status: TrackingStatus; fallback: boolean }> {
  const env = analyticsEnv();
  if (!posthogConfigured(env)) return { status: fallbackStatus("Usage checks need the PostHog API key", env.trackingOverride, null), fallback: true };
  try {
    const [u, custom] = await Promise.all([usage(), customConversionsOrEmpty()]);
    lastKnownLevel = u.status.level;
    return {
      status: {
        level: u.status.level,
        replaySampleRate: u.status.replayAllowed ? env.replaySampleRate : 0,
        mouseTracking: u.status.level === "full",
        customClickConversions: custom.filter((c) => c.kind === "element_click").map((c) => ({ name: c.name, selector: c.match })),
      },
      fallback: false,
    };
  } catch {
    return { status: fallbackStatus("Usage unknown", env.trackingOverride, lastKnownLevel), fallback: true };
  }
}

/** Returns the status and whether it is a fallback (callers cache fallbacks only briefly). */
export async function trackingStatus(now = Date.now()): Promise<{ status: TrackingStatus; fallback: boolean }> {
  if (cache && cache.expires > now) return { status: cache.status, fallback: cache.fallback };
  inflight ??= compute().finally(() => {
    inflight = null;
  });
  const result = await inflight;
  cache = { ...result, expires: Date.now() + (result.fallback ? FALLBACK_TTL_MS : OK_TTL_MS) };
  return result;
}

/** Tests only. */
export function resetTrackingStatus(): void {
  cache = null;
  inflight = null;
  lastKnownLevel = null;
}
