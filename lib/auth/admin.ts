import "server-only";
import { cookies } from "next/headers";
import { passwordVersion, SESSION_COOKIE, sessionSecret, verifySession, type SessionPayload } from "./session";
import { sessionActive } from "./sessions";

/**
 * Reads and fully verifies the admin session cookie: signature, expiry, password version and, with a shared
 * store, that the session has not been signed out. Use in every admin page and API route (defence in depth).
 */
export async function currentAdmin(): Promise<SessionPayload | null> {
  const store = await cookies();
  return verifyAdminToken(store.get(SESSION_COOKIE)?.value);
}

export async function verifyAdminToken(token: string | undefined): Promise<SessionPayload | null> {
  const payload = await verifySession(token, sessionSecret(), undefined, await passwordVersion());
  if (!payload) return null;
  return (await sessionActive(payload)) ? payload : null;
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
