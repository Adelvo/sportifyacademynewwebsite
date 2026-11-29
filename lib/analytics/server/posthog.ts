import "server-only";
import { analyticsEnv, posthogConfigured } from "./env";

/**
 * Minimal client for PostHog's officially documented REST APIs:
 *  - HogQL queries: POST /api/projects/:id/query/ (personal API key scope "query:read")
 *  - Actions (used to store custom conversions): /api/projects/:id/actions/ ("action:read", "action:write")
 * PostHog runs at most 3 queries per project at once, so this client runs at most 2 and queues the rest.
 */

export class PosthogError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: "not_configured" | "unauthorized" | "rate_limited" | "bad_query" | "timeout" | "upstream",
  ) {
    super(message);
  }
}

const MAX_CONCURRENT = 2;
let running = 0;
const queue: (() => void)[] = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => queue.push(resolve));
  running += 1;
  try {
    return await fn();
  } finally {
    running -= 1;
    queue.shift()?.();
  }
}

async function request(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
  const env = analyticsEnv();
  if (!posthogConfigured(env)) throw new PosthogError("PostHog is not configured", 503, "not_configured");
  const url = `${env.apiHost}/api/projects/${encodeURIComponent(env.projectId)}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${env.personalApiKey}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(init.timeoutMs ?? 25_000),
      cache: "no-store",
    });
  } catch (err) {
    const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new PosthogError(timeout ? "PostHog did not answer in time" : "Could not reach PostHog", 504, timeout ? "timeout" : "upstream");
  }
  if (response.status === 401 || response.status === 403) {
    throw new PosthogError("PostHog rejected the personal API key or its scopes", 502, "unauthorized");
  }
  if (response.status === 429) throw new PosthogError("PostHog query rate limit reached. Try again in a minute.", 429, "rate_limited");
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const detail = typeof body?.detail === "string" ? body.detail : `HTTP ${response.status}`;
    throw new PosthogError(`PostHog error: ${detail}`, response.status >= 500 ? 502 : 400, response.status >= 500 ? "upstream" : "bad_query");
  }
  return body;
}

export type Row = Record<string, unknown>;

export interface QueryResult {
  rows: Row[];
  /** True when the row limit was hit, so results cover only the newest rows. */
  truncated: boolean;
}

/** Runs a HogQL query and maps rows to objects keyed by column name. */
export async function hogql(name: string, query: string, limit?: number): Promise<QueryResult> {
  return withSlot(async () => {
    const body = (await request("/query/", {
      method: "POST",
      // PostHog caches query results by query text for up to an hour. Queries whose text stays the same (the usage
      // check for a whole billing period, "today" ranges) would keep returning an old answer, so the result is always
      // recomputed. How often PostHog is asked is controlled by this app's own cache (server/cache.ts).
      body: JSON.stringify({ query: { kind: "HogQLQuery", query }, name: `sportify_dashboard_${name}`, refresh: "force_blocking" }),
    })) as { results?: unknown[][]; columns?: string[] };
    const columns = body.columns ?? [];
    const rows = (body.results ?? []).map((values) => {
      const row: Row = {};
      columns.forEach((col, i) => {
        row[col] = values[i];
      });
      return row;
    });
    return { rows, truncated: limit !== undefined && rows.length >= limit };
  });
}

/** HogQL string literal. All user-supplied values go through this or `int`. */
export function str(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

export function int(value: number): string {
  if (!Number.isFinite(value)) throw new PosthogError("Invalid number", 400, "bad_query");
  return String(Math.trunc(value));
}

/** A UTC timestamp literal. */
export function ts(date: Date): string {
  return `toDateTime(${str(date.toISOString().replace(/\.\d{3}Z$/, "Z"))})`;
}

export function strList(values: readonly string[]): string {
  return `(${values.map(str).join(", ")})`;
}

// ---- Actions (custom conversion storage) ----

export interface PosthogAction {
  id: number;
  name: string;
  description?: string;
  deleted?: boolean;
  created_at?: string;
}

export async function listActions(): Promise<PosthogAction[]> {
  const body = (await request("/actions/?limit=200", { method: "GET" })) as { results?: PosthogAction[] };
  return (body.results ?? []).filter((a) => !a.deleted);
}

export async function createAction(action: { name: string; description: string; steps: Record<string, unknown>[] }): Promise<PosthogAction> {
  return (await request("/actions/", { method: "POST", body: JSON.stringify(action) })) as PosthogAction;
}

/** PostHog deletes actions by marking them deleted. */
export async function deleteAction(id: number): Promise<void> {
  await request(`/actions/${int(id)}/`, { method: "PATCH", body: JSON.stringify({ deleted: true }) });
}
