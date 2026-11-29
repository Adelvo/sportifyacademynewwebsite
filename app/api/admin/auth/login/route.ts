import { adminConfigured, clientIp, jsonError, sameOrigin } from "@/lib/auth/admin";
import { safeEqual, verifyPassword } from "@/lib/auth/password";
import { SESSION_COOKIE, sessionHours, sessionSecret, signSession } from "@/lib/auth/session";
import { rateLimit } from "@/lib/analytics/server/rateLimit";

/** 5 attempts per 15 minutes per IP, and 20 per 15 minutes for the account (per server instance). */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError(403, "Cross-site request blocked");
  const ip = clientIp(request);
  const perIp = rateLimit(`login:${ip}`, 5, 15 * 60_000);
  const global = rateLimit("login:all", 20, 15 * 60_000);
  if (!perIp.ok || !global.ok) {
    const retry = Math.max(perIp.retryAfterSec, global.retryAfterSec);
    return Response.json({ error: "Too many attempts. Try again later." }, { status: 429, headers: { "Retry-After": String(retry), "Cache-Control": "no-store" } });
  }
  if (!adminConfigured()) return jsonError(503, "The admin login is not configured. Set ADMIN_PASSWORD_HASH and ADMIN_SESSION_SECRET.");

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
  const token = await signSession({ u: expectedUser, iat: now, exp: now + hours * 3600 }, sessionSecret()!);
  const secure = process.env.NODE_ENV === "production";
  const cookie = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${hours * 3600}`,
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
  return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" } });
}
