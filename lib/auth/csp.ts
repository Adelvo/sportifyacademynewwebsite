/**
 * Content Security Policy for the admin panel (set in proxy.ts). Runs in the proxy, so Web APIs only.
 *
 * - Scripts: only Next.js's own, which carry a per-request nonce ('strict-dynamic' lets them load their chunks).
 *   Injected or inline scripts without the nonce, eval and javascript: URLs are blocked.
 * - Styles: same origin plus inline styles. React renders `style="…"` attributes (charts, bars, heatmap
 *   controls) and CSP cannot allow attributes by nonce, so 'unsafe-inline' is needed here. Styles cannot run code.
 * - Connections: same origin only. The browser never talks to PostHog from the admin panel; the server does.
 * - Frames: same origin only (the heatmap preview of the public site). Nobody may frame the admin panel.
 * - Forms and <base>: same origin only. Plugins: none.
 */

export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function adminPageCsp(nonce: string, dev = false): string {
  return [
    "default-src 'self'",
    // 'unsafe-eval' only in development: React uses eval there for better error stacks.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "frame-src 'self'",
    "worker-src 'self' blob:",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // No upgrade-insecure-requests: Vercel serves HTTPS only, and it would break local production builds on http.
  ].join("; ");
}

/** Admin API responses are JSON or CSV: nothing in them may load or run anything. */
export function adminApiCsp(): string {
  return "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
}
