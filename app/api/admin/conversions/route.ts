import { currentAdmin, jsonError, sameOrigin } from "@/lib/auth/admin";
import { addCustomConversion, listCustomConversions, removeCustomConversion, validateConversion } from "@/lib/analytics/server/customConversions";
import { posthogConfigured } from "@/lib/analytics/server/env";
import { PosthogError } from "@/lib/analytics/server/posthog";
import { rateLimit } from "@/lib/analytics/server/rateLimit";

async function guard(request: Request, write: boolean): Promise<Response | null> {
  const admin = await currentAdmin();
  if (!admin) return jsonError(401, "Not signed in");
  if (write && !sameOrigin(request)) return jsonError(403, "Cross-site request blocked");
  if (write && !rateLimit(`conv-write:${admin.u}`, 20, 60_000).ok) return jsonError(429, "Too many changes. Wait a moment.");
  if (!posthogConfigured()) return jsonError(503, "PostHog is not configured on the server.", { code: "not_configured" });
  return null;
}

function fail(err: unknown): Response {
  if (err instanceof PosthogError) {
    const hint = err.code === "unauthorized" ? " The personal API key needs the action:read and action:write scopes." : "";
    return jsonError(err.status, err.message + hint, { code: err.code });
  }
  console.error("[analytics] custom conversions failed", err);
  return jsonError(500, "Could not update custom conversions.");
}

export async function GET(request: Request) {
  const blocked = await guard(request, false);
  if (blocked) return blocked;
  try {
    return Response.json({ data: await listCustomConversions() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(request: Request) {
  const blocked = await guard(request, true);
  if (blocked) return blocked;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid request");
  }
  const rule = validateConversion(body);
  if (typeof rule === "string") return jsonError(400, rule);
  try {
    const existing = await listCustomConversions();
    if (existing.some((c) => c.name.toLowerCase() === rule.name.toLowerCase())) return jsonError(409, "A custom conversion with this name already exists.");
    if (existing.length >= 50) return jsonError(400, "Up to 50 custom conversions are supported.");
    await addCustomConversion(rule);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(request: Request) {
  const blocked = await guard(request, true);
  if (blocked) return blocked;
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return jsonError(400, "Invalid id");
  try {
    const existing = await listCustomConversions();
    if (!existing.some((c) => c.id === id)) return jsonError(404, "Not found");
    await removeCustomConversion(id);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return fail(err);
  }
}
