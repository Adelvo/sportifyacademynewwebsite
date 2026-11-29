import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sessionSecret } from "@/lib/auth/session";

/**
 * TEMPORARY: signed tokens for authorised end-to-end test sessions on production.
 *
 * Tracking normally never runs on unlisted hosts or in automated browsers. A browser holding a valid test
 * token (issued only to a signed-in admin) is tracked anyway, and every event it sends is tagged
 * `sa_test: true` + `sa_test_run`, which the dashboard leaves out unless "test traffic" is chosen.
 *
 * The key is derived from ADMIN_SESSION_SECRET with a separate label, so a test token can never be used as
 * an admin session (and the payload format differs as well).
 */

export const TEST_TOKEN_MAX_MINUTES = 240;

interface TestPayload {
  p: "sa-e2e";
  run: string;
  exp: number;
}

function key(): Buffer | null {
  const secret = sessionSecret();
  return secret ? createHmac("sha256", secret).update("sportify-analytics-e2e-test-token-v1").digest() : null;
}

const sign = (k: Buffer, body: string) => createHmac("sha256", k).update(body).digest("base64url");

export function issueTestToken(minutes: number, nowMs = Date.now()): { token: string; run: string; exp: number } | null {
  const k = key();
  if (!k) return null;
  const mins = Math.min(TEST_TOKEN_MAX_MINUTES, Math.max(1, Math.round(minutes) || 60));
  const payload: TestPayload = { p: "sa-e2e", run: `e2e-${randomBytes(6).toString("hex")}`, exp: Math.floor(nowMs / 1000) + mins * 60 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: `${body}.${sign(k, body)}`, run: payload.run, exp: payload.exp };
}

/** Returns the test run id when the token is genuine and unexpired. */
export function verifyTestToken(token: string | null | undefined, nowMs = Date.now()): string | null {
  if (!token || token.length > 400) return null;
  const k = key();
  const [body, sig, extra] = token.split(".");
  if (!k || !body || !sig || extra !== undefined) return null;
  const expected = Buffer.from(sign(k, body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<TestPayload>;
    if (payload.p !== "sa-e2e" || typeof payload.run !== "string" || !/^e2e-[0-9a-f]{12}$/.test(payload.run)) return null;
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= nowMs) return null;
    if (payload.exp * 1000 - nowMs > (TEST_TOKEN_MAX_MINUTES + 1) * 60_000) return null;
    return payload.run;
  } catch {
    return null;
  }
}
