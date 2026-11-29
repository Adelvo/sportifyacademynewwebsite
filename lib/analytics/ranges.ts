/** Date ranges for the dashboard, computed in the site's time zone. Pure: shared by server and tests. */

export const RANGE_PRESETS = ["today", "yesterday", "7d", "30d", "90d", "all", "custom"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const RANGE_LABELS: Record<RangePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  all: "All time",
  custom: "Custom range",
};

export type Bucket = "hour" | "day" | "week";

export interface DateRange {
  preset: RangePreset;
  from: Date;
  to: Date;
  /** The period of equal length right before, for comparisons. Null for "all time". */
  previous: { from: Date; to: Date } | null;
  bucket: Bucket;
  timeZone: string;
  /** Stable cache key. Rounded so a few seconds of difference reuse the cache. */
  key: string;
}

const DAY = 86_400_000;

function parts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return { y: out.year, m: out.month, d: out.day, h: out.hour === 24 ? 0 : out.hour, min: out.minute, s: out.second };
}

/** Offset of the zone from UTC at that instant, in ms. */
export function tzOffsetMs(date: Date, timeZone: string): number {
  const p = parts(date, timeZone);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Midnight (local) of the day that contains `date`, as a UTC instant. */
export function startOfDay(date: Date, timeZone: string): Date {
  const p = parts(date, timeZone);
  const guess = Date.UTC(p.y, p.m - 1, p.d);
  let result = guess - tzOffsetMs(new Date(guess), timeZone);
  // Second pass for zones whose offset changes on that day (DST).
  result = guess - tzOffsetMs(new Date(result), timeZone);
  return new Date(result);
}

/** Midnight (local) of a "YYYY-MM-DD" date. */
export function startOfLocalDate(ymd: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return null;
  const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (!Number.isFinite(guess)) return null;
  let result = guess - tzOffsetMs(new Date(guess), timeZone);
  result = guess - tzOffsetMs(new Date(result), timeZone);
  return new Date(result);
}

export function localDayKey(date: Date, timeZone: string): string {
  const p = parts(date, timeZone);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export function bucketKey(date: Date, bucket: Bucket, timeZone: string): string {
  const p = parts(date, timeZone);
  const day = `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
  if (bucket === "hour") return `${day} ${String(p.h).padStart(2, "0")}:00`;
  if (bucket === "week") {
    const start = startOfDay(date, timeZone);
    const weekday = new Date(start.getTime() + tzOffsetMs(start, timeZone)).getUTCDay(); // 0 = Sunday
    const monday = new Date(start.getTime() - ((weekday + 6) % 7) * DAY);
    return localDayKey(new Date(monday.getTime() + 12 * 3_600_000), timeZone);
  }
  return day;
}

/** Every bucket key between from and to, so charts show zero days instead of skipping them. */
export function bucketKeys(range: Pick<DateRange, "from" | "to" | "bucket" | "timeZone">, max = 400): string[] {
  const keys: string[] = [];
  const step = range.bucket === "hour" ? 3_600_000 : range.bucket === "week" ? 7 * DAY : DAY;
  // Sample the middle of each bucket, so DST shifts cannot skip or repeat one.
  const mid = range.bucket === "hour" ? 1_800_000 : 12 * 3_600_000;
  for (let start = range.from.getTime(); start < range.to.getTime() && keys.length < max; start += step) {
    const key = bucketKey(new Date(start + mid), range.bucket, range.timeZone);
    if (keys[keys.length - 1] !== key) keys.push(key);
  }
  return keys;
}

export interface RangeInput {
  preset?: string | null;
  from?: string | null;
  to?: string | null;
}

export class RangeError400 extends Error {}

export function resolveRange(input: RangeInput, timeZone: string, retentionDays: number, now = new Date()): DateRange {
  const preset = (RANGE_PRESETS as readonly string[]).includes(input.preset ?? "") ? (input.preset as RangePreset) : "30d";
  const today = startOfDay(now, timeZone);
  const earliest = new Date(today.getTime() - retentionDays * DAY);
  let from: Date;
  let to: Date = now;
  switch (preset) {
    case "today":
      from = today;
      break;
    case "yesterday":
      from = startOfDay(new Date(today.getTime() - DAY / 2), timeZone);
      to = today;
      break;
    case "7d":
      from = startOfDay(new Date(today.getTime() - 6 * DAY + DAY / 2), timeZone);
      break;
    case "30d":
      from = startOfDay(new Date(today.getTime() - 29 * DAY + DAY / 2), timeZone);
      break;
    case "90d":
      from = startOfDay(new Date(today.getTime() - 89 * DAY + DAY / 2), timeZone);
      break;
    case "all":
      from = earliest;
      break;
    case "custom": {
      const f = startOfLocalDate(input.from ?? "", timeZone);
      const t = startOfLocalDate(input.to ?? "", timeZone);
      if (!f || !t) throw new RangeError400("Custom ranges need from and to dates (YYYY-MM-DD).");
      if (t < f) throw new RangeError400("The end date is before the start date.");
      from = f;
      // Inclusive end date: up to the following midnight, never past now.
      const end = startOfDay(new Date(t.getTime() + DAY + DAY / 2), timeZone);
      to = end > now ? now : end;
      break;
    }
  }
  if (from < earliest) from = earliest;
  if (from >= to) to = new Date(Math.min(now.getTime(), from.getTime() + 60_000));
  const span = to.getTime() - from.getTime();
  const bucket: Bucket = span <= 2 * DAY ? "hour" : span <= 120 * DAY ? "day" : "week";
  const previous = preset === "all" ? null : { from: new Date(from.getTime() - span), to: new Date(from.getTime()) };
  // The cache key rounds the end to 5 minutes, so repeated requests share cached results (refresh bypasses it).
  // Queries still run up to the real end, so new data appears as soon as the cache expires.
  const round = (d: Date, step: number) => Math.floor(d.getTime() / step);
  return { preset, from, to, previous, bucket, timeZone, key: `${preset}:${round(from, 60_000)}:${round(to, 300_000)}` };
}
