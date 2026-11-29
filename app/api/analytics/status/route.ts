import { clientIp } from "@/lib/auth/admin";
import { cached } from "@/lib/analytics/server/cache";
import { customConversionsOrEmpty } from "@/lib/analytics/server/customConversions";
import { analyticsEnv, posthogConfigured } from "@/lib/analytics/server/env";
import { rateLimit } from "@/lib/analytics/server/rateLimit";
import { usage } from "@/lib/analytics/server/reports";
import { verifyTestToken } from "@/lib/analytics/server/testSession";
import type { TrackingLevel, TrackingStatus } from "@/lib/analytics/types";

/**
 * Public, tiny and cacheable: tells the browser tracker how much to track (free-tier protection) and which
 * CSS selectors count as custom click conversions. Contains no analytics data.
 */
export async function GET(request: Request) {
  if (!rateLimit(`status:${clientIp(request)}`, 60, 60_000).ok) {
    return Response.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "60" } });
  }
  const status = await cached("tracking-status", 10 * 60_000, async (): Promise<TrackingStatus> => {
    const env = analyticsEnv();
    const manual = ["full", "reduced", "paused"].includes(env.trackingOverride) ? (env.trackingOverride as TrackingLevel) : null;
    if (!posthogConfigured(env)) {
      return { level: manual ?? "full", replaySampleRate: manual === "full" || !manual ? env.replaySampleRate : 0, mouseTracking: manual !== "reduced", customClickConversions: [], reason: "Usage checks need the PostHog API key" };
    }
    try {
      const [u, custom] = await Promise.all([usage(), customConversionsOrEmpty()]);
      return {
        level: u.status.level,
        replaySampleRate: u.status.replayAllowed ? env.replaySampleRate : 0,
        mouseTracking: u.status.level === "full",
        customClickConversions: custom.filter((c) => c.kind === "element_click").map((c) => ({ name: c.name, selector: c.match })),
      };
    } catch {
      // If PostHog cannot be reached, keep tracking but without the most expensive features.
      return { level: manual ?? "reduced", replaySampleRate: 0, mouseTracking: false, customClickConversions: [], reason: "Usage unknown" };
    }
  });
  const { reason: _reason, ...publicStatus } = status;
  void _reason;
  // TEMPORARY: end-to-end test sessions. The browser asks with ?test=1 so the CDN never mixes these
  // answers with the public, cached one.
  if (new URL(request.url).searchParams.has("test")) {
    const run = verifyTestToken(request.headers.get("x-sa-test-token"));
    return Response.json(run ? { ...publicStatus, test: { run } } : publicStatus, { headers: { "Cache-Control": "private, no-store" } });
  }
  return Response.json(publicStatus, {
    headers: { "Cache-Control": "public, max-age=300, s-maxage=600, stale-while-revalidate=3600" },
  });
}
