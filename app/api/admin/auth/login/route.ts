import { adminConfigured, clientIp, jsonError, sameOrigin } from "@/lib/auth/admin";
import { consumeLoginAttempt } from "@/lib/auth/loginLimiter";
import { safeEqual, verifyPassword } from "@/lib/auth/password";
import {
  DEVICE_COOKIE,
  passwordVersion,
  randomId,
  SESSION_COOKIE,
  sessionHours,
  sessionSecret,
  signDevice,
  signSession,
  verifyDevice,
} from "@/lib/auth/session";
import { registerSession, SessionStoreUnavailable } from "@/lib/auth/sessions";

const DEVICE_DAYS = 180;

function cookieHeader(name: string, value: string, maxAgeSec: number, path: string): string {
  return [`${name}=${value}`, `Path=${path}`, "HttpOnly", "SameSite=Strict", `Max-Age=${maxAgeSec}`, process.env.NODE_ENV === "production" ? "Secure" : ""]
    .filter(Boolean)
    .join("; ");
}

function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

/** Limits: see lib/auth/loginLimiter.ts. They hold across server instances when a shared store is configured. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError(403, "Cross-site request blocked");
  if (!adminConfigured()) return jsonError(503, "The admin login is not configured. Set ADMIN_PASSWORD_HASH and ADMIN_SESSION_SECRET.");
  const secret = sessionSecret()!;
  const pwv = await passwordVersion();
  const device = await verifyDevice(readCookie(request, DEVICE_COOKIE), secret, pwv);

  const limit = await consumeLoginAttempt(clientIp(request), device?.d ?? null);
  if (!limit.ok) {
    return Response.json({ error: "Too many attempts. Try again later." }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSec), "Cache-Control": "no-store" } });
  }

  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid request");
  }
  const username = typeof body.username === "string" ? body.username.slice(0, 100) : "";
  const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
  const expectedUser = process.env.ADMIN_USERNAME || "admin";
  // Always run the password check, so a wrong username takes as long as a wrong password.
  const passwordOk = await verifyPassword(password, process.env.ADMIN_PASSWORD_HASH ?? "");
  const userOk = safeEqual(username, expectedUser);
  if (!passwordOk || !userOk) return jsonError(401, "Wrong username or password");

  const hours = sessionHours();
  const now = Math.floor(Date.now() / 1000);
  const session = { u: expectedUser, iat: now, exp: now + hours * 3600, sid: randomId(), pwv };
  try {
    await registerSession(session);
  } catch (err) {
    if (err instanceof SessionStoreUnavailable) return jsonError(503, "Sign-in is temporarily unavailable. Try again in a minute.");
    throw err;
  }
  const token = await signSession(session, secret);
  // Marks this browser as a known device for the login limits. Sent only to the login API.
  const deviceToken = await signDevice({ u: expectedUser, d: device?.d ?? randomId(), iat: now, exp: now + DEVICE_DAYS * 86_400, pwv }, secret);
  const headers = new Headers({ "Cache-Control": "no-store" });
  headers.append("Set-Cookie", cookieHeader(SESSION_COOKIE, token, hours * 3600, "/"));
  headers.append("Set-Cookie", cookieHeader(DEVICE_COOKIE, deviceToken, DEVICE_DAYS * 86_400, "/api/admin/auth"));
  return Response.json({ ok: true }, { headers });
}
