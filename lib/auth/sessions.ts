import "server-only";
import { sharedStore } from "@/lib/server/sharedStore";
import type { SessionPayload } from "./session";

/**
 * Server-side session registry. With a shared store, a session is valid only while its id is listed there:
 * signing out deletes it, so a copied cookie stops working everywhere at once.
 *
 * Without a shared store there is nowhere to keep that list across serverless instances. Sessions then fall
 * back to signature + expiry + password version, and a signed-out id is remembered only on the instance that
 * handled the sign-out. Settings shows a warning in that case (see securityStatus()).
 */

const key = (sid: string) => `session:${sid}`;
/** Best-effort, per-instance list of signed-out ids, used only when there is no shared store. */
const locallyRevoked = new Map<string, number>();

export class SessionStoreUnavailable extends Error {}

/** Records a new session. Throws SessionStoreUnavailable when the shared store is configured but fails. */
export async function registerSession(payload: SessionPayload): Promise<void> {
  const store = sharedStore();
  if (!store || !payload.sid) return;
  const ttlMs = Math.max(1, payload.exp * 1000 - Date.now());
  try {
    await store.set(key(payload.sid), payload.u, ttlMs);
  } catch {
    throw new SessionStoreUnavailable();
  }
}

/** True when the (already signature-checked) session has not been signed out. Fails closed on store errors. */
export async function sessionActive(payload: SessionPayload): Promise<boolean> {
  if (!payload.sid) return false;
  const store = sharedStore();
  if (!store) {
    const revokedUntil = locallyRevoked.get(payload.sid);
    return !(revokedUntil && revokedUntil > Date.now());
  }
  try {
    return (await store.get(key(payload.sid))) === payload.u;
  } catch {
    console.error("[auth] shared store unavailable; denying admin access");
    return false;
  }
}

export async function revokeSession(payload: SessionPayload): Promise<void> {
  if (!payload.sid) return;
  locallyRevoked.set(payload.sid, payload.exp * 1000);
  if (locallyRevoked.size > 1000) {
    const now = Date.now();
    for (const [sid, until] of locallyRevoked) if (until <= now) locallyRevoked.delete(sid);
  }
  const store = sharedStore();
  if (!store) return;
  try {
    await store.del(key(payload.sid));
  } catch {
    // The cookie is cleared anyway; the stored entry expires with the session.
    console.error("[auth] could not revoke session in the shared store");
  }
}

/** Shown in admin Settings. Contains no secrets. */
export function securityStatus(): { sharedStore: boolean; production: boolean } {
  return { sharedStore: sharedStore() !== null, production: process.env.NODE_ENV === "production" };
}
