import "server-only";
import { currentAdmin, jsonError } from "@/lib/auth/admin";
import { SESSION_FILTERS, type SessionFilter } from "../aggregate/sessions";
import type { FunnelStep } from "../aggregate/journeys";
import { DEVICE_TYPES, type DeviceType } from "../constants";
import { isValidPath } from "../publicPages";
import { RangeError400, resolveRange } from "../ranges";
import { analyticsEnv, posthogConfigured } from "./env";
import { PosthogError } from "./posthog";
import { rateLimit } from "./rateLimit";
import type { ReportParams } from "./reports";

export class BadRequest extends Error {}

const FUNNEL_KINDS = new Set(["any_page", "page", "service_page", "event", "conversion", "goal"]);

function parseFunnel(raw: string | null): FunnelStep[] | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequest("Invalid funnel");
  }
  if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 8) throw new BadRequest("A funnel needs 2 to 8 steps");
  return parsed.map((step) => {
    const s = step as { kind?: unknown; value?: unknown; label?: unknown };
    if (typeof s.kind !== "string" || !FUNNEL_KINDS.has(s.kind)) throw new BadRequest("Unknown funnel step");
    const value = typeof s.value === "string" ? s.value.slice(0, 200) : "";
    const label = typeof s.label === "string" ? s.label.slice(0, 80) : undefined;
    if ((s.kind === "page" && !isValidPath(value.replace(/\*$/, ""))) || ((s.kind === "event" || s.kind === "conversion") && !/^[\w:|]+$/.test(value))) {
      throw new BadRequest("Invalid funnel step value");
    }
    return { kind: s.kind, value, label } as FunnelStep;
  });
}

export function parseParams(url: URL): ReportParams {
  const env = analyticsEnv();
  const sp = url.searchParams;
  const range = resolveRange({ preset: sp.get("range"), from: sp.get("from"), to: sp.get("to") }, env.timeZone, env.retentionDays);
  const deviceRaw = sp.get("device") ?? "all";
  const device = (DEVICE_TYPES as string[]).includes(deviceRaw) ? (deviceRaw as DeviceType) : "all";
  const path = sp.get("path") ?? undefined;
  if (path !== undefined && !isValidPath(path)) throw new BadRequest("Invalid page path");
  const filterRaw = sp.get("filter") ?? "all";
  const filter = (SESSION_FILTERS as readonly string[]).includes(filterRaw) ? (filterRaw as SessionFilter) : "all";
  const traffic = sp.get("traffic") === "test" ? "test" : "real";
  return { range, device, path, filter, funnel: parseFunnel(sp.get("funnel")), traffic, opts: { fresh: sp.get("fresh") === "1" } };
}

/** Authenticates, rate-limits and runs an admin report, mapping failures to safe JSON errors. */
export async function adminHandler(
  request: Request,
  run: (params: ReportParams, url: URL) => Promise<Response | unknown>,
  { requirePosthog = true }: { requirePosthog?: boolean } = {},
): Promise<Response> {
  const admin = await currentAdmin();
  if (!admin) return jsonError(401, "Not signed in");
  const limit = rateLimit(`admin:${admin.u}`, 240, 60_000);
  if (!limit.ok) return jsonError(429, "Too many dashboard requests. Wait a moment.");
  if (requirePosthog && !posthogConfigured()) {
    return jsonError(503, "PostHog is not configured on the server. Set POSTHOG_PROJECT_ID and POSTHOG_PERSONAL_API_KEY.", { code: "not_configured" });
  }
  const url = new URL(request.url);
  try {
    const params = parseParams(url);
    // Forced refreshes bypass the cache, so they are limited more strictly.
    if (params.opts.fresh && !rateLimit(`fresh:${admin.u}`, 10, 60_000).ok) params.opts.fresh = false;
    const result = await run(params, url);
    if (result instanceof Response) return result;
    return Response.json(
      { data: result, range: { preset: params.range.preset, from: params.range.from, to: params.range.to, bucket: params.range.bucket, timeZone: params.range.timeZone }, generatedAt: new Date() },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    if (err instanceof BadRequest || err instanceof RangeError400) return jsonError(400, err.message);
    if (err instanceof PosthogError) return jsonError(err.status, err.message, { code: err.code });
    console.error("[analytics] report failed", err);
    return jsonError(500, "The report could not be generated.");
  }
}
