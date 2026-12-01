import "server-only";
import { parseBillingAnchor } from "../aggregate/usage";

/** Server-only configuration. Private keys never use the NEXT_PUBLIC_ prefix, so they never reach the browser. */

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function analyticsEnv() {
  return {
    /** App host for the query API: https://eu.posthog.com (EU Cloud) or https://us.posthog.com. */
    apiHost: (process.env.POSTHOG_API_HOST || "https://eu.posthog.com").replace(/\/$/, ""),
    projectId: process.env.POSTHOG_PROJECT_ID ?? "",
    personalApiKey: process.env.POSTHOG_PERSONAL_API_KEY ?? "",
    publicKeySet: !!process.env.NEXT_PUBLIC_POSTHOG_KEY,
    timeZone: process.env.ANALYTICS_TIMEZONE || "Asia/Dubai",
    replaySampleRate: num("ANALYTICS_REPLAY_SAMPLE_RATE", 0.2, 0, 1),
    monthlyEventLimit: num("ANALYTICS_MONTHLY_EVENT_LIMIT", 1_000_000, 1_000, 1e12),
    monthlyRecordingLimit: num("ANALYTICS_MONTHLY_RECORDING_LIMIT", 5_000, 0, 1e9),
    /** Share of a limit at which tracking is reduced (no replay, no mouse movement). */
    reduceAt: num("ANALYTICS_REDUCE_AT", 0.8, 0.1, 1),
    /** Share of the event limit at which tracking pauses until the next billing period. */
    pauseAt: num("ANALYTICS_PAUSE_AT", 0.95, 0.1, 1),
    /** Day of month the PostHog billing period starts (Organization → Billing), at 00:00 UTC. */
    billingDay: num("ANALYTICS_BILLING_DAY", 1, 1, 31),
    /** Exact period start (day and UTC time) from ANALYTICS_BILLING_PERIOD_START. Takes precedence over billingDay. */
    billingAnchor: parseBillingAnchor(process.env.ANALYTICS_BILLING_PERIOD_START),
    billingAnchorInvalid: !!process.env.ANALYTICS_BILLING_PERIOD_START && !parseBillingAnchor(process.env.ANALYTICS_BILLING_PERIOD_START),
    /** Manual override: "auto" (default), "full", "reduced" or "paused". */
    trackingOverride: (process.env.ANALYTICS_TRACKING || "auto").toLowerCase(),
    /** The dashboard never queries further back than this. PostHog's own retention applies too (1 year on the free plan). */
    retentionDays: num("ANALYTICS_RETENTION_DAYS", 365, 1, 3650),
    siteHost: (() => {
      try {
        return new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://sportify.academy").hostname.replace(/^www\./, "");
      } catch {
        return "sportify.academy";
      }
    })(),
  };
}

export type AnalyticsEnv = ReturnType<typeof analyticsEnv>;

export function posthogConfigured(env = analyticsEnv()): boolean {
  return !!(env.projectId && env.personalApiKey);
}

/** Link to a recording in the PostHog app. Only people with access to the PostHog project can open it. */
export function replayUrl(sessionId: string, env = analyticsEnv()): string {
  return `${env.apiHost}/project/${encodeURIComponent(env.projectId)}/replay/${encodeURIComponent(sessionId)}`;
}
