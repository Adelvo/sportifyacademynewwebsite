"use client";

import type { BreakdownRow, Kpis, SeriesPoint } from "@/lib/analytics/aggregate/sessions";
import { BarList, LineChart, ShareBar } from "../charts/charts";
import { ExportButton } from "../ExportButton";
import { fmtBucket, fmtNum } from "../format";
import { Card, DataNotes, ErrorState, Kpi, KpiGrid, LoadingState, Notice, PageTitle } from "../ui";
import { useReport } from "../useReport";
import { BreakdownTable } from "./BreakdownTable";

interface Visitors {
  kpis: Kpis;
  series: SeriesPoint[];
  newVsReturning: { key: string; newVisits: number; returningVisits: number }[];
  technology: Record<"countries" | "regions" | "devices" | "browsers" | "os" | "screens" | "mobileVsDesktop", BreakdownRow[]>;
  notes: { truncated: boolean; rowLimit: number };
}

const bars = (rows: BreakdownRow[]) => rows.map((r) => ({ key: r.name, label: r.name, value: r.sessions, detail: `${fmtNum(r.visitors)} visitors` }));

export function VisitorsView() {
  const r = useReport<Visitors>("visitors");
  const t = r.data?.technology;
  return (
    <>
      <PageTitle title="Visitors" description="Who visits, from where and on which devices. All figures are aggregated; no visitor is identified." actions={<ExportButton dataset="visitors" />} />
      {r.loading && <LoadingState />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && t && (
        <div className="space-y-5">
          <DataNotes notes={r.data.notes} />
          <KpiGrid>
            <Kpi label="Unique visitors" value={fmtNum(r.data.kpis.uniqueVisitors)} />
            <Kpi label="New visitors" value={fmtNum(r.data.kpis.newVisitors)} />
            <Kpi label="Returning visitors" value={fmtNum(r.data.kpis.returningVisitors)} />
            <Kpi label="Visits" value={fmtNum(r.data.kpis.sessions)} />
          </KpiGrid>
          <Card title="Visits from new and returning visitors">
            <LineChart
              title="Visits from new and returning visitors over time"
              labels={r.data.newVsReturning.map((p) => fmtBucket(p.key, r.meta?.range.bucket))}
              series={[
                { name: "New", values: r.data.newVsReturning.map((p) => p.newVisits) },
                { name: "Returning", values: r.data.newVsReturning.map((p) => p.returningVisits) },
              ]}
            />
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Desktop vs mobile">
              <ShareBar label="Desktop versus mobile and tablet" parts={t.mobileVsDesktop.map((d) => ({ name: d.name, value: d.sessions }))} />
              <div className="mt-5">
                <ShareBar label="Visits by device type" parts={t.devices.map((d) => ({ name: d.name[0].toUpperCase() + d.name.slice(1), value: d.sessions }))} />
              </div>
            </Card>
            <Card title="Countries" description="From PostHog GeoIP. Only country and region are shown.">
              <BarList items={bars(t.countries)} />
            </Card>
            <Card title="Regions" description="Approximate, where available">
              <BarList items={bars(t.regions)} />
            </Card>
            <Card title="Browsers">
              <BarList items={bars(t.browsers)} />
            </Card>
            <Card title="Operating systems">
              <BarList items={bars(t.os)} />
            </Card>
            <Card title="Screen resolutions">
              <BarList items={bars(t.screens)} />
            </Card>
          </div>
          <Card title="Devices in detail">
            <BreakdownTable rows={t.devices} label="Device" />
          </Card>
          <Notice>Locations come from the visitor&apos;s IP address at PostHog and are approximate. This dashboard never shows cities or coordinates.</Notice>
        </div>
      )}
    </>
  );
}
