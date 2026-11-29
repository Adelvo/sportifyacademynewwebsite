"use client";

import Link from "next/link";
import { useState } from "react";
import type { Kpis, SeriesPoint, BreakdownRow } from "@/lib/analytics/aggregate/sessions";
import type { PageStat } from "@/lib/analytics/aggregate/pages";
import { REALTIME_WINDOW_MINUTES } from "@/lib/analytics/constants";
import { BarList, LineChart, ShareBar } from "../charts/charts";
import { ExportButton } from "../ExportButton";
import { fmtBucket, fmtDuration, fmtNum, fmtPct } from "../format";
import { Card, DataNotes, EmptyState, ErrorState, Kpi, KpiGrid, LoadingState, PageTitle, Segmented } from "../ui";
import { useFilters, useReport } from "../useReport";

interface Overview {
  kpis: Kpis;
  previous: Kpis | null;
  changes: Record<keyof Kpis, number | null>;
  series: SeriesPoint[];
  previousSeries: SeriesPoint[] | null;
  topPages: PageStat[];
  channels: BreakdownRow[];
  devices: BreakdownRow[];
  activeNow: number | null;
  notes: { truncated: boolean; rowLimit: number };
}

const METRICS = [
  { value: "visitors", label: "Visitors" },
  { value: "pageviews", label: "Page views" },
  { value: "sessions", label: "Visits" },
  { value: "conversions", label: "Conversions" },
] as const;
type Metric = (typeof METRICS)[number]["value"];

export function OverviewView() {
  const r = useReport<Overview>("overview");
  const { shared } = useFilters();
  const [metric, setMetric] = useState<Metric>("visitors");
  const link = (path: string) => (shared ? `${path}?${shared}` : path);

  return (
    <>
      <PageTitle
        title="Overview"
        description="How many people visit, how long they stay and how many get in touch. Only visitors who accepted analytics are counted."
        actions={<ExportButton dataset="visitors" />}
      />
      {r.loading && <LoadingState />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-5">
          <DataNotes notes={r.data.notes} />
          <KpiGrid>
            <Kpi label="Active now" value={r.data.activeNow === null ? "–" : fmtNum(r.data.activeNow)} info={`Visitors with any activity in the last ${REALTIME_WINDOW_MINUTES} minutes.`} sub={<Link href="/admin/analytics/realtime" className="font-semibold text-cyan-deep">Live view →</Link>} />
            <Kpi label="Unique visitors" value={fmtNum(r.data.kpis.uniqueVisitors)} change={r.data.changes.uniqueVisitors} info="Distinct anonymous browser IDs. One person on two devices counts twice." />
            <Kpi label="Total visitors" value={fmtNum(r.data.kpis.totalVisitors)} change={r.data.changes.totalVisitors} info="Visitor-days: a visitor who comes back on another day counts again." />
            <Kpi label="Page views" value={fmtNum(r.data.kpis.pageviews)} change={r.data.changes.pageviews} />
            <Kpi label="Visits (sessions)" value={fmtNum(r.data.kpis.sessions)} change={r.data.changes.sessions} info="A visit ends after 30 minutes without activity (PostHog's session rule)." />
            <Kpi label="Avg visit duration" value={fmtDuration(r.data.kpis.avgSessionSec)} change={r.data.changes.avgSessionSec} info="From the first page view to the last recorded activity of the visit." />
            <Kpi label="Avg active time" value={fmtDuration(r.data.kpis.avgActiveSec)} change={r.data.changes.avgActiveSec} info="Time per visit with the tab visible and the visitor active (no input for 30 s pauses the clock)." />
            <Kpi label="Bounce rate" value={fmtPct(r.data.kpis.bounceRate)} change={r.data.changes.bounceRate} invert info="Visits with one page view, no goal conversion and under 10 s of active time." />
            <Kpi label="Pages per visit" value={fmtNum(r.data.kpis.pagesPerSession, { digits: 2 })} change={r.data.changes.pagesPerSession} />
            <Kpi label="Conversion rate" value={fmtPct(r.data.kpis.conversionRate)} change={r.data.changes.conversionRate} info="Share of visits with at least one goal: form sent, WhatsApp, phone, email, booking or custom conversion." />
            <Kpi label="Conversions" value={fmtNum(r.data.kpis.conversions)} change={r.data.changes.conversions} info="Number of goal conversions." />
            <Kpi label="New vs returning" value={`${fmtNum(r.data.kpis.newVisitors)} / ${fmtNum(r.data.kpis.returningVisitors)}`} info="Returning = seen before this period, or more than one visit in it." />
          </KpiGrid>

          <Card
            title="Trend"
            description={r.data.previousSeries ? "Dashed line: previous period of the same length." : undefined}
            actions={<Segmented label="Metric" value={metric} onChange={setMetric} options={[...METRICS]} />}
          >
            {r.data.kpis.pageviews === 0 ? (
              <EmptyState />
            ) : (
              <LineChart
                title={`${METRICS.find((m) => m.value === metric)?.label} over time`}
                labels={r.data.series.map((p) => fmtBucket(p.key, r.meta?.range.bucket))}
                series={[
                  { name: "This period", values: r.data.series.map((p) => p[metric]) },
                  ...(r.data.previousSeries ? [{ name: "Previous period", comparison: true, values: r.data.previousSeries.map((p) => p[metric]) }] : []),
                ]}
              />
            )}
          </Card>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card title="Top pages" actions={<Link href={link("/admin/analytics/pages")} className="text-xs font-semibold text-cyan-deep">All pages →</Link>}>
              <BarList items={r.data.topPages.map((p) => ({ key: p.path, label: p.path, value: p.views, detail: `${fmtNum(p.views)} views · ${fmtPct(p.exitRate)} exit rate`, href: link(`/admin/analytics/pages?path=${encodeURIComponent(p.path)}`) }))} />
            </Card>
            <Card title="Traffic sources" actions={<Link href={link("/admin/analytics/sources")} className="text-xs font-semibold text-cyan-deep">Details →</Link>}>
              <BarList items={r.data.channels.map((c) => ({ key: c.name, label: c.name, value: c.sessions, detail: `${fmtPct(c.conversionRate)} conversion rate` }))} />
            </Card>
            <Card title="Devices">
              <ShareBar label="Visits by device" parts={r.data.devices.map((d) => ({ name: d.name[0].toUpperCase() + d.name.slice(1), value: d.sessions }))} />
              <div className="mt-5">
                <ShareBar label="New and returning visitors" parts={[{ name: "New", value: r.data.kpis.newVisitors }, { name: "Returning", value: r.data.kpis.returningVisitors }]} />
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
