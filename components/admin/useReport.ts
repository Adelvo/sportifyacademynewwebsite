"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const REFRESH_EVENT = "sa-admin-refresh";

export interface Filters {
  range: string;
  from: string;
  to: string;
  device: string;
  /** "real" (visitors) or "test" (end-to-end test traffic only). */
  traffic: string;
}

/** Date range and device filters live in the URL, so they persist across pages and can be shared. */
export function useFilters() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters: Filters = {
    range: sp.get("range") ?? "30d",
    from: sp.get("from") ?? "",
    to: sp.get("to") ?? "",
    device: sp.get("device") ?? "all",
    traffic: sp.get("traffic") === "test" ? "test" : "real",
  };
  const set = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === "") next.delete(k);
        else next.set(k, v);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [sp, router, pathname],
  );
  const get = useCallback((key: string) => sp.get(key), [sp]);
  /** Query string with the shared filters, for links between dashboard pages. */
  const shared = useMemo(() => {
    const q = new URLSearchParams();
    for (const key of ["range", "from", "to", "device", "traffic"]) {
      const v = sp.get(key);
      if (v) q.set(key, v);
    }
    return q.toString();
  }, [sp]);
  return { filters, set, get, shared };
}

export interface ReportMeta {
  range: { preset: string; from: string; to: string; bucket: string; timeZone: string };
  generatedAt: string;
}

export interface ReportState<T> {
  data: T | null;
  meta: ReportMeta | null;
  error: string | null;
  code: string | null;
  loading: boolean;
  refreshing: boolean;
  refresh: () => void;
}

/**
 * Loads a dashboard report from /api/admin/analytics/:report with the current filters.
 * `extra` adds report-specific parameters; pass `enabled: false` to wait (for example for a page choice).
 */
export function useReport<T>(
  report: string,
  extra: Record<string, string | undefined | null> = {},
  options: { enabled?: boolean; pollMs?: number; ignoreFilters?: boolean } = {},
): ReportState<T> {
  const { filters } = useFilters();
  const enabled = options.enabled ?? true;
  const extraKey = JSON.stringify(extra);
  const [state, setState] = useState<Omit<ReportState<T>, "refresh"> & { key: string }>({ key: "", data: null, meta: null, error: null, code: null, loading: false, refreshing: false });
  const query = useMemo(() => {
    const q = new URLSearchParams();
    // The traffic choice applies even to reports that ignore the date and device filters (real-time).
    if (filters.traffic === "test") q.set("traffic", "test");
    if (!options.ignoreFilters) {
      q.set("range", filters.range);
      if (filters.range === "custom") {
        if (filters.from) q.set("from", filters.from);
        if (filters.to) q.set("to", filters.to);
      }
      if (filters.device !== "all") q.set("device", filters.device);
    }
    for (const [k, v] of Object.entries(JSON.parse(extraKey) as Record<string, string | null | undefined>)) if (v) q.set(k, v);
    return q.toString();
  }, [filters.range, filters.from, filters.to, filters.device, filters.traffic, extraKey, options.ignoreFilters]);
  const abortRef = useRef<AbortController | null>(null);

  const key = `${report}?${query}`;

  type Result = { ok: true; data: T; meta: ReportMeta } | { ok: false; error: string; code: string | null } | null;

  /** Fetches the report without touching state; `apply` stores the result. */
  const fetchReport = useCallback(
    async (fresh: boolean): Promise<Result> => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const res = await fetch(`/api/admin/analytics/${report}?${query}${fresh ? "&fresh=1" : ""}`, { signal: controller.signal, cache: "no-store" });
        if (res.status === 401) {
          window.location.href = `/admin/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
          return null;
        }
        const body = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, error: body.error ?? `Request failed (${res.status})`, code: body.code ?? null };
        return { ok: true, data: body.data as T, meta: { range: body.range, generatedAt: body.generatedAt } };
      } catch (err) {
        if ((err as Error).name === "AbortError") return null;
        return { ok: false, error: "Could not reach the server.", code: null };
      }
    },
    [query, report],
  );

  const apply = useCallback(
    (result: Result) => {
      if (!result) return;
      if (result.ok) setState({ key, data: result.data, meta: result.meta, error: null, code: null, loading: false, refreshing: false });
      else setState((s) => ({ ...(s.key === key ? s : { data: null, meta: null }), key, loading: false, refreshing: false, error: result.error, code: result.code }));
    },
    [key],
  );

  /** Background refresh: keeps the current data on screen while loading. */
  const refresh = useCallback(
    (fresh: boolean) => {
      if (!enabled) return;
      setState((s) => (s.key === key ? { ...s, refreshing: true } : s));
      void fetchReport(fresh).then(apply);
    },
    [enabled, fetchReport, apply, key],
  );

  useEffect(() => {
    if (!enabled) return;
    void fetchReport(false).then(apply);
    return () => abortRef.current?.abort();
  }, [fetchReport, apply, enabled]);

  useEffect(() => {
    const onRefresh = () => refresh(true);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(REFRESH_EVENT, onRefresh);
  }, [refresh]);

  useEffect(() => {
    if (!options.pollMs || !enabled) return;
    // Polling pauses while the tab is hidden, so an idle dashboard costs no queries.
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh(false);
    }, options.pollMs);
    return () => clearInterval(id);
  }, [refresh, options.pollMs, enabled]);

  // State from a previous query (filters changed) is never shown for the new one.
  const current = state.key === key;
  const { key: _key, ...rest } = state;
  void _key;
  if (!enabled) return { ...rest, data: null, meta: null, error: null, code: null, loading: false, refreshing: false, refresh: () => undefined };
  if (!current) return { data: null, meta: null, error: null, code: null, loading: true, refreshing: false, refresh: () => refresh(true) };
  return { ...rest, refresh: () => refresh(true) };
}
