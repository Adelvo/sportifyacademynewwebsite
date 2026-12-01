import "server-only";

/**
 * State shared by every server instance: login rate limits and the list of active admin sessions.
 *
 * Vercel runs this app on many short-lived serverless instances that share no memory, so anything that must
 * hold across instances (a login attempt counter, "this session was signed out") needs an external store.
 * This uses Upstash Redis over its REST API (plain `fetch`, no extra dependency). The free plan is enough
 * by a wide margin: each login attempt costs 1 command and each authenticated admin request 1 command.
 *
 * Configure with the variables the Vercel Marketplace integration creates (KV_REST_API_URL /
 * KV_REST_API_TOKEN) or Upstash's own names (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).
 * Without them `sharedStore()` returns null and callers fall back to per-instance behaviour (see the callers).
 */

export interface Bucket {
  key: string;
  limit: number;
  windowMs: number;
}

export interface ConsumeResult {
  ok: boolean;
  /** Key of the first bucket that was full (only when !ok). */
  blockedKey?: string;
  retryAfterSec: number;
}

export interface SharedStore {
  readonly kind: "upstash" | "memory";
  /**
   * Atomically: when every bucket is below its limit, adds one to each and returns ok. Otherwise changes
   * nothing, so a request rejected by one bucket (say, its IP) never uses up another (say, the account's).
   */
  consume(buckets: Bucket[]): Promise<ConsumeResult>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<void>;
}

const PREFIX = "sa:";

/** Fixed-window counters, checked first and incremented only if all have room. One Redis command. */
const CONSUME_SCRIPT = `
for i = 1, #KEYS do
  local c = tonumber(redis.call('GET', KEYS[i]) or '0')
  if c >= tonumber(ARGV[i * 2 - 1]) then
    local ttl = redis.call('PTTL', KEYS[i])
    return {0, i, ttl}
  end
end
for i = 1, #KEYS do
  redis.call('INCR', KEYS[i])
  if redis.call('PTTL', KEYS[i]) < 0 then redis.call('PEXPIRE', KEYS[i], ARGV[i * 2]) end
end
return {1, 0, 0}`;

export class SharedStoreError extends Error {}

export class UpstashStore implements SharedStore {
  readonly kind = "upstash";
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async command(args: (string | number)[]): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(args.map(String)),
        signal: AbortSignal.timeout(3_000),
        cache: "no-store",
      });
    } catch {
      throw new SharedStoreError("Shared store unreachable");
    }
    const body = (await response.json().catch(() => null)) as { result?: unknown; error?: unknown } | null;
    // Never include the response or the token in errors: they could end up in logs.
    if (!response.ok || !body || body.error !== undefined) throw new SharedStoreError(`Shared store error (HTTP ${response.status})`);
    return body.result;
  }

  async consume(buckets: Bucket[]): Promise<ConsumeResult> {
    if (!buckets.length) return { ok: true, retryAfterSec: 0 };
    const keys = buckets.map((b) => PREFIX + b.key);
    const args = buckets.flatMap((b) => [Math.max(0, Math.floor(b.limit)), Math.max(1, Math.floor(b.windowMs))]);
    const result = await this.command(["EVAL", CONSUME_SCRIPT, keys.length, ...keys, ...args]);
    if (!Array.isArray(result) || result.length < 3) throw new SharedStoreError("Unexpected shared store reply");
    const [ok, index, ttl] = result.map(Number);
    if (ok === 1) return { ok: true, retryAfterSec: 0 };
    const bucket = buckets[index - 1];
    const ms = ttl > 0 ? ttl : (bucket?.windowMs ?? 60_000);
    return { ok: false, blockedKey: bucket?.key, retryAfterSec: Math.max(1, Math.ceil(ms / 1000)) };
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    await this.command(["SET", PREFIX + key, value, "PX", Math.max(1, Math.floor(ttlMs))]);
  }

  async get(key: string): Promise<string | null> {
    const result = await this.command(["GET", PREFIX + key]);
    return typeof result === "string" ? result : null;
  }

  async del(key: string): Promise<void> {
    await this.command(["DEL", PREFIX + key]);
  }
}

/** Same semantics in memory. Used for tests and, per instance, as the fallback when no shared store exists. */
export class MemoryStore implements SharedStore {
  readonly kind = "memory";
  private readonly counters = new Map<string, { count: number; expires: number }>();
  private readonly values = new Map<string, { value: string; expires: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  private prune(): void {
    if (this.counters.size + this.values.size < 10_000) return;
    const t = this.now();
    for (const [k, v] of this.counters) if (v.expires <= t) this.counters.delete(k);
    for (const [k, v] of this.values) if (v.expires <= t) this.values.delete(k);
  }

  async consume(buckets: Bucket[]): Promise<ConsumeResult> {
    const t = this.now();
    for (const b of buckets) {
      const c = this.counters.get(b.key);
      if (c && c.expires > t && c.count >= b.limit) return { ok: false, blockedKey: b.key, retryAfterSec: Math.max(1, Math.ceil((c.expires - t) / 1000)) };
    }
    for (const b of buckets) {
      const c = this.counters.get(b.key);
      if (c && c.expires > t) c.count += 1;
      else this.counters.set(b.key, { count: 1, expires: t + b.windowMs });
    }
    this.prune();
    return { ok: true, retryAfterSec: 0 };
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    this.values.set(key, { value, expires: this.now() + ttlMs });
    this.prune();
  }

  async get(key: string): Promise<string | null> {
    const v = this.values.get(key);
    if (!v || v.expires <= this.now()) return null;
    return v.value;
  }

  async del(key: string): Promise<void> {
    this.values.delete(key);
  }
}

export function sharedStoreConfig(): { url: string; token: string } | null {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  // HTTPS only, except a local stand-in (the end-to-end tests run one on localhost).
  if (!url || !token || !/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/.test(url)) return null;
  return { url: url.replace(/\/$/, ""), token };
}

let override: SharedStore | null | undefined;
let cachedStore: { url: string; store: SharedStore } | null = null;

/** The cross-instance store, or null when none is configured. */
export function sharedStore(): SharedStore | null {
  if (override !== undefined) return override;
  const config = sharedStoreConfig();
  if (!config) return null;
  if (cachedStore?.url !== config.url) cachedStore = { url: config.url, store: new UpstashStore(config.url, config.token) };
  return cachedStore.store;
}

/** Tests only: replace the store (null = not configured, undefined = back to the environment). */
export function setSharedStoreForTests(store: SharedStore | null | undefined): void {
  override = store;
}
