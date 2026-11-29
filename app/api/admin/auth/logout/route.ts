import { jsonError, sameOrigin } from "@/lib/auth/admin";
import { SESSION_COOKIE } from "@/lib/auth/session";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError(403, "Cross-site request blocked");
  return Response.json(
    { ok: true },
    { headers: { "Set-Cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`, "Cache-Control": "no-store" } },
  );
}
