import { clientIp } from "@/lib/auth/admin";
import { rateLimit } from "@/lib/analytics/server/rateLimit";
import { trackingStatus } from "@/lib/analytics/server/trackingStatus";

/**
 * Public, tiny and cacheable: tells the browser tracker how much to track (free-tier protection) and which
 * CSS selectors count as custom click conversions. Contains no analytics data.
 */
export async function GET(request: Request) {
  if (!rateLimit(`status:${clientIp(request)}`, 60, 60_000).ok) {
    return Response.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "60" } });
  }
  const { status, fallback } = await trackingStatus();
  const { reason: _reason, ...publicStatus } = status;
  void _reason;
  return Response.json(publicStatus, {
    // A fail-safe answer (usage unknown) is cached only briefly, so full tracking resumes soon after recovery.
    headers: { "Cache-Control": fallback ? "public, max-age=60, s-maxage=60" : "public, max-age=300, s-maxage=600, stale-while-revalidate=3600" },
  });
}
