"use client";

import Link from "next/link";
import type { ElementStat, PageStat, SectionReport } from "@/lib/analytics/aggregate/pages";
import { BarList, LineChart } from "../charts/charts";
import { ExportButton } from "../ExportButton";
import { fmtBucket, fmtDuration, fmtMs, fmtNum, fmtPct, labelSection } from "../format";
import { Badge, Card, DataNotes, DataTable, ErrorState, Kpi, KpiGrid, LoadingState, PageTitle, type Column } from "../ui";
import { useFilters, useReport } from "../useReport";

interface PagesData {
  pages: PageStat[];
  notes: { truncated: boolean; rowLimit: number };
}

interface PageData {
  path: string;
  stat: PageStat | null;
  sections: SectionReport[];
  elements: ElementStat[];
  previousPages: { path: string; count: number }[];
  nextPages: { path: string; count: number }[];
  devices: { name: string; views: number; avgActiveSec: number }[];
  series: { key: string; views: number; visitors: number }[];
  notes: { truncated: boolean; rowLimit: number };
}

export function PagesView() {
  const { get, set } = useFilters();
  const path = get("path");
  return path ? <PageDetailView path={path} onBack={() => set({ path: null })} /> : <PageList onOpen={(p) => set({ path: p })} />;
}

function PageList({ onOpen }: { onOpen: (path: string) => void }) {
  const r = useReport<PagesData>("pages");
  const columns: Column<PageStat>[] = [
    { key: "path", label: "Page", value: (p) => p.path, render: (p) => <span className="font-semibold text-cyan-deep">{p.path}</span> },
    { key: "views", label: "Views", value: (p) => p.views, align: "right", render: (p) => fmtNum(p.views) },
    { key: "visitors", label: "Visitors", value: (p) => p.uniqueVisitors, align: "right", render: (p) => fmtNum(p.uniqueVisitors) },
    { key: "active", label: "Avg active", value: (p) => p.avgActiveSec, align: "right", render: (p) => fmtDuration(p.avgActiveSec), info: "Average active time per page view." },
    { key: "median", label: "Median", value: (p) => p.medianActiveSec, align: "right", render: (p) => fmtDuration(p.medianActiveSec), optional: true },
    { key: "entries", label: "Entries", value: (p) => p.entries, align: "right", render: (p) => fmtNum(p.entries), optional: true },
    { key: "exits", label: "Exits", value: (p) => p.exits, align: "right", render: (p) => fmtNum(p.exits), optional: true },
    { key: "exitRate", label: "Exit rate", value: (p) => p.exitRate, align: "right", render: (p) => fmtPct(p.exitRate), info: "Exits ÷ views of this page." },
    { key: "scroll", label: "Avg scroll", value: (p) => p.avgScroll, align: "right", render: (p) => `${Math.round(p.avgScroll)}%`, optional: true },
    { key: "clicks", label: "Clicks", value: (p) => p.clicks, align: "right", render: (p) => fmtNum(p.clicks), optional: true },
    { key: "cr", label: "Conv. rate", value: (p) => p.conversionRate, align: "right", render: (p) => fmtPct(p.conversionRate), info: "Share of visits that viewed this page and reached a goal in the same visit." },
  ];
  return (
    <>
      <PageTitle title="Pages" description="Every public page, including pages with no visits yet. Select a page for its full report." actions={<ExportButton dataset="pages" />} />
      {r.loading && <LoadingState rows={1} />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-4">
          <DataNotes notes={r.data.notes} />
          <Card>
            <DataTable rows={r.data.pages} columns={columns} rowKey={(p) => p.path} initialSort={{ key: "views", dir: "desc" }} onRowClick={(p) => onOpen(p.path)} searchPlaceholder="Search pages…" pageSize={25} />
          </Card>
        </div>
      )}
    </>
  );
}

function PageDetailView({ path, onBack }: { path: string; onBack: () => void }) {
  const r = useReport<PageData>("page", { path });
  const { shared } = useFilters();
  const s = r.data?.stat;
  const sectionCols: Column<SectionReport>[] = [
    { key: "section", label: "Section", value: (x) => x.top, render: (x) => <span className="font-semibold">{labelSection(x.section)}</span> },
    { key: "reach", label: "Reached", value: (x) => x.reachRate, align: "right", render: (x) => `${fmtPct(x.reachRate, 0)} (${fmtNum(x.reached)})` },
    { key: "avg", label: "Avg viewing", value: (x) => x.avgActiveSec, align: "right", render: (x) => fmtDuration(x.avgActiveSec) },
    { key: "median", label: "Median", value: (x) => x.medianActiveSec, align: "right", render: (x) => fmtDuration(x.medianActiveSec), optional: true },
    { key: "clicks", label: "Clicks", value: (x) => x.clicks, align: "right", render: (x) => fmtNum(x.clicks) },
    { key: "ends", label: "Visits ending here", value: (x) => x.sessionEndShare, align: "right", render: (x) => fmtPct(x.sessionEndShare), info: "Of visits that ended on this page, the share whose last view was this section." },
    { key: "rel", label: "Relative", value: (x) => x.relativeEngagement, align: "right", render: (x) => `${x.relativeEngagement.toFixed(2)}×`, info: "Average viewing time compared with the page's average section (1.00× = average)." },
  ];
  const elementCols: Column<ElementStat>[] = [
    { key: "label", label: "Element", value: (e) => e.label || e.element, render: (e) => <span><span className="font-semibold">{e.label || <span className="text-ink-soft">(no label)</span>}</span><span className="ms-2 text-xs text-ink-soft">{labelSection(e.section)} · {e.kind}</span></span> },
    { key: "clicks", label: "Clicks", value: (e) => e.clicks, align: "right", render: (e) => fmtNum(e.clicks) },
    { key: "dead", label: "Dead", value: (e) => e.dead, align: "right", render: (e) => (e.dead ? <Badge tone="warning">{e.dead}</Badge> : "0") },
    { key: "rage", label: "Rage", value: (e) => e.rage, align: "right", render: (e) => (e.rage ? <Badge tone="bad">{e.rage}</Badge> : "0") },
  ];
  return (
    <>
      <PageTitle
        title={path}
        description={<button type="button" onClick={onBack} className="font-semibold text-cyan-deep hover:underline">← All pages</button>}
        actions={
          <>
            <Link href={`/admin/analytics/heatmaps?${shared ? `${shared}&` : ""}path=${encodeURIComponent(path)}`} className="inline-flex h-9 items-center rounded-lg bg-midnight px-3 text-sm font-semibold text-white hover:bg-midnight-700">
              Open heatmap
            </Link>
            <ExportButton dataset="clicks" label="Export clicks" extra={{ path }} />
          </>
        }
      />
      {r.loading && <LoadingState />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-5">
          <DataNotes notes={r.data.notes} />
          <KpiGrid>
            <Kpi label="Views" value={fmtNum(s?.views ?? 0)} />
            <Kpi label="Unique visitors" value={fmtNum(s?.uniqueVisitors ?? 0)} />
            <Kpi label="Avg active time" value={fmtDuration(s?.avgActiveSec ?? 0)} info="Tab visible and visitor active." />
            <Kpi label="Median active time" value={fmtDuration(s?.medianActiveSec ?? 0)} />
            <Kpi label="Entries" value={fmtNum(s?.entries ?? 0)} />
            <Kpi label="Exits" value={fmtNum(s?.exits ?? 0)} />
            <Kpi label="Exit rate" value={fmtPct(s?.exitRate ?? 0)} />
            <Kpi label="Avg scroll depth" value={`${Math.round(s?.avgScroll ?? 0)}%`} />
            <Kpi label="Total clicks" value={fmtNum(s?.clicks ?? 0)} />
            <Kpi label="Conversion rate" value={fmtPct(s?.conversionRate ?? 0)} info="Visits that saw this page and reached a goal." />
            <Kpi label="Bounce rate" value={fmtPct(s?.bounceRate ?? 0)} />
            <Kpi label="LCP (p75)" value={fmtMs(s?.lcpP75)} />
          </KpiGrid>
          <Card title="Views over time">
            <LineChart
              title={`Views of ${path} over time`}
              labels={r.data.series.map((p) => fmtBucket(p.key, r.meta?.range.bucket))}
              series={[
                { name: "Views", values: r.data.series.map((p) => p.views) },
                { name: "Visitors", values: r.data.series.map((p) => p.visitors) },
              ]}
            />
          </Card>
          <Card title="Sections" description="In page order. Viewing time counts only while the section is at least half visible (or fills half the screen), the tab is visible and the visitor is active.">
            <DataTable rows={r.data.sections} columns={sectionCols} rowKey={(x) => x.section} initialSort={{ key: "section", dir: "asc" }} searchable={false} pageSize={30} />
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Came from">
              <BarList items={r.data.previousPages.map((p) => ({ key: p.path, label: p.path, value: p.count }))} />
            </Card>
            <Card title="Went to next">
              <BarList items={r.data.nextPages.map((p) => ({ key: p.path, label: p.path, value: p.count }))} />
            </Card>
          </div>
          <Card title="Most clicked elements">
            <DataTable rows={r.data.elements} columns={elementCols} rowKey={(e) => `${e.section}|${e.element}`} initialSort={{ key: "clicks", dir: "desc" }} />
          </Card>
          <Card title="By device">
            <BarList items={r.data.devices.map((d) => ({ key: d.name, label: d.name, value: d.views, detail: `${fmtDuration(d.avgActiveSec)} average active time` }))} />
          </Card>
        </div>
      )}
    </>
  );
}
