/** Display formatting for the dashboard. */

export const SERIES = ["#2a78d6", "#eb6834", "#1baf7a"] as const;
/** Single-hue magnitude colour (bars, single-series lines). */
export const MAGNITUDE = "#2a78d6";
export const STATUS = { good: "#0b7a3e", warning: "#b45309", serious: "#c2410c", critical: "#b91c1c" } as const;

const nf = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function fmtNum(v: number | null | undefined, opts: { compact?: boolean; digits?: number } = {}): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  if (opts.compact && Math.abs(v) >= 10_000) return compact.format(v);
  if (opts.digits !== undefined) return v.toLocaleString("en-US", { minimumFractionDigits: opts.digits, maximumFractionDigits: opts.digits });
  return nf.format(Math.round(v));
}

export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  return `${(v * 100).toFixed(digits)}%`;
}

export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "–";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

export function fmtDateTime(t: number | string, timeZone?: string): string {
  const d = new Date(t);
  return d.toLocaleString("en-GB", { timeZone, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function fmtTime(t: number | string, timeZone?: string): string {
  return new Date(t).toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Chart axis label for a bucket key ("2026-11-28", "2026-11-28 14:00"). */
export function fmtBucket(key: string, bucket?: string): string {
  if (bucket === "hour" || key.includes(" ")) return key.slice(11, 16);
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return key;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function labelSection(id: string): string {
  if (!id) return "(outside sections)";
  return id.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
