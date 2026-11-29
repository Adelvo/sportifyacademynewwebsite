import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionSecret, verifySession, type SessionPayload } from "./session";

/** Reads and verifies the admin session cookie. Use in every admin page and API route (defence in depth). */
export async function currentAdmin(): Promise<SessionPayload | null> {
  const store = await cookies();
  return verifySession(store.get(SESSION_COOKIE)?.value, sessionSecret());
}

export function adminConfigured(): boolean {
  return !!(process.env.ADMIN_PASSWORD_HASH && sessionSecret());
}

/** JSON error for API routes. Never includes internal details. */
export function jsonError(status: number, error: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ error, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Rejects cross-site POSTs (the session cookie is SameSite=Strict as well). */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return request.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === new URL(request.url).host || origin === process.env.NEXT_PUBLIC_SITE_URL;
  } catch {
    return false;
  }
}

export function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}
