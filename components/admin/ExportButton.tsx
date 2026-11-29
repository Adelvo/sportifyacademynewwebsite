"use client";

import { useFilters } from "./useReport";

/** Downloads a CSV for the current filters. */
export function ExportButton({ dataset, label = "Export CSV", extra = {} }: { dataset: string; label?: string; extra?: Record<string, string | undefined> }) {
  const { filters } = useFilters();
  const q = new URLSearchParams({ dataset, range: filters.range });
  if (filters.range === "custom") {
    if (filters.from) q.set("from", filters.from);
    if (filters.to) q.set("to", filters.to);
  }
  if (filters.device !== "all") q.set("device", filters.device);
  if (filters.traffic === "test") q.set("traffic", "test");
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  return (
    <a
      href={`/api/admin/analytics/export?${q.toString()}`}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-sm font-semibold hover:bg-mist"
      download
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 19h16" />
      </svg>
      {label}
    </a>
  );
}
