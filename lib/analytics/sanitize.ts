import { ALLOWED_QUERY_PARAMS, EXCLUDED_PATH_PREFIXES, PAID_CLICK_ID_PARAMS } from "./constants";

const allowed = new Set<string>(ALLOWED_QUERY_PARAMS);
const clickIds = new Set<string>(PAID_CLICK_ID_PARAMS);

/** Strings that look like an email address, a long digit run (phone/card), or a token-like blob. */
const SENSITIVE_SEGMENT = /(@|%40|\d{6,}|[A-Za-z0-9_-]{32,})/;

/**
 * Removes everything from a URL that could identify a person: the fragment, every query parameter
 * that is not a UTM, and path segments that look like emails, numbers or tokens.
 */
export function sanitizeUrl(input: string, base = "https://example.invalid"): string {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    return "";
  }
  const kept = new URLSearchParams();
  url.searchParams.forEach((value, key) => {
    const name = key.toLowerCase();
    if (allowed.has(name)) kept.set(name, value.slice(0, 100));
  });
  url.search = kept.toString();
  url.hash = "";
  url.username = "";
  url.password = "";
  url.pathname = sanitizePath(url.pathname);
  return url.toString();
}

export function sanitizePath(pathname: string): string {
  const parts = pathname.split("/").map((part) => (SENSITIVE_SEGMENT.test(part) ? ":redacted" : part));
  let path = parts.join("/") || "/";
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path.slice(0, 200);
}

/** True when the URL carries an ad click id (gclid, fbclid, ...). */
export function hasPaidClickId(search: string): boolean {
  try {
    const params = new URLSearchParams(search);
    for (const key of params.keys()) if (clickIds.has(key.toLowerCase())) return true;
  } catch {
    /* ignore */
  }
  return false;
}

export function isExcludedPath(pathname: string): boolean {
  return EXCLUDED_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** Only the host of an external link is kept, never the full URL. */
export function hostOf(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Short, single-line visible label for a clicked element. Never used for form fields. */
export function cleanLabel(text: string | null | undefined, max = 60): string {
  if (!text) return "";
  const single = text.replace(/\s+/g, " ").trim();
  // Never keep anything that looks like an email address or a phone number.
  const scrubbed = single.replace(/\S+@\S+/g, "[email]").replace(/\+?\d[\d\s-]{6,}\d/g, "[number]");
  return scrubbed.length > max ? `${scrubbed.slice(0, max - 1)}…` : scrubbed;
}
