"use client";

import type { BreakdownRow } from "@/lib/analytics/aggregate/sessions";
import { fmtDuration, fmtNum, fmtPct } from "../format";
import { DataTable, type Column } from "../ui";

/** Shared table for traffic sources and visitor technology breakdowns. */
export function BreakdownTable({ rows, label, compact = false }: { rows: BreakdownRow[]; label: string; compact?: boolean }) {
  const columns: Column<BreakdownRow>[] = [
    { key: "name", label, value: (r) => r.name, render: (r) => <span className="font-semibold">{r.name}</span> },
    { key: "visitors", label: "Visitors", value: (r) => r.visitors, align: "right", render: (r) => fmtNum(r.visitors) },
    { key: "sessions", label: "Visits", value: (r) => r.sessions, align: "right", render: (r) => fmtNum(r.sessions) },
    ...(compact
      ? []
      : ([
          { key: "bounce", label: "Bounce", value: (r) => r.bounceRate, align: "right", render: (r) => fmtPct(r.bounceRate), optional: true },
          { key: "active", label: "Avg active", value: (r) => r.avgActiveSec, align: "right", render: (r) => fmtDuration(r.avgActiveSec), optional: true },
          { key: "pps", label: "Pages/visit", value: (r) => r.pagesPerSession, align: "right", render: (r) => fmtNum(r.pagesPerSession, { digits: 1 }), optional: true },
        ] as Column<BreakdownRow>[])),
    { key: "conversions", label: "Conversions", value: (r) => r.conversions, align: "right", render: (r) => fmtNum(r.conversions) },
    { key: "cr", label: "Conv. rate", value: (r) => r.conversionRate, align: "right", render: (r) => fmtPct(r.conversionRate), info: "Share of visits with at least one goal conversion." },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.name} initialSort={{ key: "sessions", dir: "desc" }} pageSize={10} />;
}
