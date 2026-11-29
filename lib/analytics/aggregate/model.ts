/**
 * Normalised rows the aggregation functions work on. The server maps HogQL results into these, and the
 * tests build them directly. Every function in lib/analytics/aggregate is pure.
 */
import { deviceFromWidth, type DeviceType } from "../constants";
import type { ClickPoint, SectionStat } from "../types";

export interface PageviewRow {
  t: number;
  did: string;
  sid: string;
  path: string;
  refDomain: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  paid: boolean;
  browser: string;
  os: string;
  device: DeviceType;
  screen: string;
  countryCode: string;
  country: string;
  region: string;
}

export interface EngagementRow {
  t: number;
  did: string;
  sid: string;
  pvId: string;
  seq: number;
  path: string;
  device: DeviceType;
  activeMs: number;
  totalMs: number;
  maxScroll: number;
  sections: SectionStat[];
  lastSection: string;
  clicks: ClickPoint[];
  clickCount: number;
  rageCount: number;
  deadCount: number;
  mouse: string[];
  lcp?: number;
  inp?: number;
  cls?: number;
  fcp?: number;
  ttfb?: number;
  loadMs?: number;
  jsErrors: number;
}

export interface InteractionRow {
  t: number;
  did: string;
  sid: string;
  event: string;
  type: string;
  customName: string;
  booking: boolean;
  label: string;
  section: string;
  path: string;
  formId: string;
  fieldsTouched: number;
  lastField: string;
  message: string;
  source: string;
}

// ---- Normalisers for raw HogQL values ----

export function s(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v);
}

export function n(v: unknown): number {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

export function optNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const x = Number(v);
  return Number.isFinite(x) ? x : undefined;
}

export function bool(v: unknown): boolean {
  return v === true || v === "true" || v === 1 || v === "1";
}

export function time(v: unknown): number {
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  const t = Date.parse(s(v));
  return Number.isFinite(t) ? t : 0;
}

/** HogQL returns nested JSON properties as strings. Accepts a string or an already-parsed array. */
export function jsonArray<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (typeof v !== "string" || !v) return [];
  try {
    const parsed = JSON.parse(v);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function device(v: unknown, widthFallback?: unknown): DeviceType {
  const d = s(v).toLowerCase();
  if (d === "desktop" || d === "tablet" || d === "mobile") return d;
  const w = n(widthFallback);
  return w > 0 ? deviceFromWidth(w) : "desktop";
}

// ---- Small statistics helpers ----

export function sum(values: number[]): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

export function mean(values: number[]): number {
  return values.length ? sum(values) / values.length : 0;
}

export function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export const median = (values: number[]) => quantile(values, 0.5);

export function ratio(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0;
}

/** Relative change; null when there is no previous value to compare with. */
export function change(current: number, previous: number | null | undefined): number | null {
  if (previous === null || previous === undefined) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / previous;
}

export function countBy<T>(items: T[], key: (item: T) => string): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}

export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** Keeps the latest snapshot (highest seq) of every page view. */
export function dedupeEngagement(rows: EngagementRow[]): EngagementRow[] {
  const best = new Map<string, EngagementRow>();
  for (const row of rows) {
    const key = row.pvId || `${row.sid}|${row.t}`;
    const current = best.get(key);
    if (!current || row.seq > current.seq || (row.seq === current.seq && row.t > current.t)) best.set(key, row);
  }
  return Array.from(best.values());
}
