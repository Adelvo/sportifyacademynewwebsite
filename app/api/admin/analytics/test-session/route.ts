import { currentAdmin, jsonError, sameOrigin } from "@/lib/auth/admin";
import { rateLimit } from "@/lib/analytics/server/rateLimit";
import { issueTestToken } from "@/lib/analytics/server/testSession";

/** TEMPORARY: issues a signed test-session token to a signed-in admin. See lib/analytics/server/testSession.ts. */
export async function POST(request: Request) {
  const admin = await currentAdmin();
  if (!admin) return jsonError(401, "Not signed in");
  if (!sameOrigin(request)) return jsonError(403, "Cross-site request blocked");
  if (!rateLimit(`test-token:${admin.u}`, 10, 60 * 60_000).ok) return jsonError(429, "Too many test tokens. Wait a moment.");
  const body = (await request.json().catch(() => ({}))) as { minutes?: unknown };
  const issued = issueTestToken(typeof body.minutes === "number" ? body.minutes : 60);
  if (!issued) return jsonError(503, "ADMIN_SESSION_SECRET is not configured.");
  return Response.json(issued, { headers: { "Cache-Control": "no-store" } });
}
