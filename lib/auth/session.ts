/**
 * Admin session tokens: `base64url(payload).base64url(HMAC-SHA256)`. Uses Web Crypto only, so the same code
 * verifies sessions in proxy.ts and in route handlers.
 */

export const SESSION_COOKIE = "sa_admin_session";

export interface SessionPayload {
  /** Username. */
  u: string;
  /** Expiry, unix seconds. */
  exp: number;
  /** Issued at, unix seconds. */
  iat: number;
}

const encoder = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (const b of arr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export function sessionSecret(): string | null {
  const secret = process.env.ADMIN_SESSION_SECRET ?? "";
  return secret.length >= 32 ? secret : null;
}

export async function signSession(payload: SessionPayload, secret: string): Promise<string> {
  const body = b64url(encoder.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(body));
  return `${body}.${b64url(sig)}`;
}

/** Returns the payload when the signature is valid and the token has not expired. */
export async function verifySession(token: string | undefined | null, secret: string | null, nowSec = Math.floor(Date.now() / 1000)): Promise<SessionPayload | null> {
  if (!token || !secret) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig) as BufferSource, encoder.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as SessionPayload;
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
    if (typeof payload.u !== "string" || !payload.u) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sessionHours(): number {
  const hours = Number(process.env.ADMIN_SESSION_HOURS ?? 12);
  return Number.isFinite(hours) && hours > 0 && hours <= 24 * 7 ? hours : 12;
}
