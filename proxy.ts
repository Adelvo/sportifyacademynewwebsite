import { NextResponse, type NextRequest } from "next/server";
import { adminApiCsp, adminPageCsp, createNonce } from "@/lib/auth/csp";
import { passwordVersion, SESSION_COOKIE, sessionSecret, verifySession } from "@/lib/auth/session";

/**
 * Guards the admin panel and its API before anything renders. This checks the cookie's signature, expiry and
 * password version only; every admin page and API route then checks the session again on the server,
 * including whether it was signed out (lib/auth/admin.ts). So this is not the only line of protection.
 *
 * Admin pages get a strict, nonce-based Content Security Policy (lib/auth/csp.ts). They are rendered per
 * request (they read the session cookie), so Next.js adds the nonce to its own scripts.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const isPublicAdmin = pathname === "/admin/login" || pathname.startsWith("/api/admin/auth/");
  const nonce = isApi ? "" : createNonce();
  const csp = isApi ? adminApiCsp() : adminPageCsp(nonce, process.env.NODE_ENV === "development");

  let response: NextResponse;
  const next = () => {
    if (isApi) return NextResponse.next();
    // Next.js reads the nonce from the request's CSP header while rendering.
    const headers = new Headers(request.headers);
    headers.set("Content-Security-Policy", csp);
    headers.set("x-nonce", nonce);
    return NextResponse.next({ request: { headers } });
  };
  if (isPublicAdmin) {
    response = next();
  } else {
    const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value, sessionSecret(), undefined, await passwordVersion());
    if (session) {
      response = next();
    } else if (isApi) {
      response = NextResponse.json({ error: "Not signed in" }, { status: 401 });
    } else {
      const url = request.nextUrl.clone();
      url.pathname = "/admin/login";
      url.search = pathname === "/admin" ? "" : `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
      response = NextResponse.redirect(url);
    }
  }
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Cache-Control", "no-store, max-age=0");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Referrer-Policy", "same-origin");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  return response;
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin/:path*"],
};
