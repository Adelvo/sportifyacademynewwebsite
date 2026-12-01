/**
 * Admin session tokens: `base64url(payload).base64url(HMAC-SHA256)`. Uses Web Crypto only, so the same code
 * verifies sessions in proxy.ts and in route handlers.
 */

export const SESSION_COOKIE = "sa_admin_session";
/** Marks a browser that has signed in before (see lib/auth/loginLimiter.ts). Sent only to the login API. */
export const DEVICE_COOKIE = "sa_admin_device";

export interface SessionPayload {
  /** Username. */
  u: string;
  /** Expiry, unix seconds. */
  exp: number;
  /** Issued at, unix seconds. */
  iat: number;
  /** Random session id. Signing out deletes it from the shared store, which invalidates copies of the cookie. */
  sid?: string;
  /** Password version: changes when ADMIN_PASSWORD_HASH changes, which signs every session out. */
  pwv?: string;
}

export interface DevicePayload {
  /** Token type, so a device token can never be used as a session and vice versa. */
  typ: "device";
  u: string;
  /** Random device id (its own rate-limit bucket). */
  d: string;
  exp: number;
  iat: number;
  pwv?: string;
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

async function signToken(payload: object, secret: string): Promise<string> {
  const body = b64url(encoder.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(body));
  return `${body}.${b64url(sig)}`;
}

async function verifyToken(token: string | undefined | null, secret: string | null, nowSec: number): Promise<Record<string, unknown> | null> {
  if (!token || !secret || token.length > 2000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig) as BufferSource, encoder.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Record<string, unknown>;
    if (!payload || typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
    if (typeof payload.u !== "string" || !payload.u) return null;
    return payload;
  } catch {
    return null;
  }
}

export function signSession(payload: SessionPayload, secret: string): Promise<string> {
  return signToken(payload, secret);
}

/**
 * Returns the payload when the signature is valid, the token has not expired and is a session token. When
 * `expectedPwv` is given, the token must carry that password version (older tokens without one are rejected).
 */
export async function verifySession(
  token: string | undefined | null,
  secret: string | null,
  nowSec = Math.floor(Date.now() / 1000),
  expectedPwv?: string,
): Promise<SessionPayload | null> {
  const payload = await verifyToken(token, secret, nowSec);
  if (!payload || payload.typ !== undefined) return null;
  if (expectedPwv !== undefined && payload.pwv !== expectedPwv) return null;
  return payload as unknown as SessionPayload;
}

export function signDevice(payload: Omit<DevicePayload, "typ">, secret: string): Promise<string> {
  return signToken({ typ: "device", ...payload }, secret);
}

export async function verifyDevice(token: string | undefined | null, secret: string | null, expectedPwv: string, nowSec = Math.floor(Date.now() / 1000)): Promise<DevicePayload | null> {
  const payload = await verifyToken(token, secret, nowSec);
  if (!payload || payload.typ !== "device" || typeof payload.d !== "string" || !/^[\w-]{16,64}$/.test(payload.d)) return null;
  if (payload.pwv !== expectedPwv) return null;
  return payload as unknown as DevicePayload;
}

/**
 * A short fingerprint of the configured password hash (never the hash itself). Sessions and device cookies
 * carry it, so changing the password (ADMIN_PASSWORD_HASH) invalidates all of them, even without a shared store.
 */
export async function passwordVersion(hash = process.env.ADMIN_PASSWORD_HASH ?? ""): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`sa-pwv:${hash}`));
  return b64url(new Uint8Array(digest).slice(0, 12));
}

/** Random id for sessions and devices (128 bits). */
export function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

export function sessionHours(): number {
  const hours = Number(process.env.ADMIN_SESSION_HOURS ?? 12);
  return Number.isFinite(hours) && hours > 0 && hours <= 24 * 7 ? hours : 12;
}
