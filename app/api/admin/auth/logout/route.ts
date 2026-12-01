import { jsonError, sameOrigin } from "@/lib/auth/admin";
import { SESSION_COOKIE, sessionSecret, verifySession } from "@/lib/auth/session";
import { revokeSession } from "@/lib/auth/sessions";

/** Signs out: the session id is deleted on the server, so copies of the cookie stop working too. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError(403, "Cross-site request blocked");
  const token = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  const payload = await verifySession(token, sessionSecret());
  if (payload) await revokeSession(payload);
  return Response.json(
    { ok: true },
    { headers: { "Set-Cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`, "Cache-Control": "no-store" } },
  );
}
