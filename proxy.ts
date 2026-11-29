import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, sessionSecret, verifySession } from "@/lib/auth/session";

/**
 * Guards the admin panel and its API before anything renders. Every admin page and API route checks the
 * session again on the server (defence in depth), so this is not the only line of protection.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const isPublicAdmin = pathname === "/admin/login" || pathname.startsWith("/api/admin/auth/");

  let response: NextResponse;
  if (isPublicAdmin) {
    response = NextResponse.next();
  } else {
    const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value, sessionSecret());
    if (session) {
      response = NextResponse.next();
    } else if (isApi) {
      response = NextResponse.json({ error: "Not signed in" }, { status: 401 });
    } else {
      const url = request.nextUrl.clone();
      url.pathname = "/admin/login";
      url.search = pathname === "/admin" ? "" : `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
      response = NextResponse.redirect(url);
    }
  }
  response.headers.set("Cache-Control", "no-store, max-age=0");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Referrer-Policy", "same-origin");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin/:path*"],
};
