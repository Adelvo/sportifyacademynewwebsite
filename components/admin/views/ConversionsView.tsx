"use client";

import Link from "next/link";
import type { FunnelResult } from "@/lib/analytics/aggregate/journeys";
import { BarList, Funnel, LineChart } from "../charts/charts";
import { ExportButton } from "../ExportButton";
import { fmtBucket, fmtNum, fmtPct } from "../format";
import { Badge, Card, DataNotes, DataTable, ErrorState, Kpi, KpiGrid, LoadingState, PageTitle } from "../ui";
import { useReport } from "../useReport";

interface FormRow {
  formId: string;
  pages: string[];
  starts: number;
  submits: number;
  abandons: number;
  errors: number;
  completionRate: number;
  abandonmentRate: number;
  abandonedAtField: { name: string; count: number }[];
}

interface ConversionsData {
  totals: { goals: number; interactions: number; convertingSessions: number; sessions: number; conversionRate: number };
  types: { type: string; label: string; goal: boolean; count: number; sessions: number; sessionRate: number }[];
  byPage: { name: string; count: number }[];
  bySection: { name: string; count: number }[];
  topLabels: { name: string; count: number }[];
  bookingIntent: number;
  externalHosts: { name: string; count: number }[];
  series: { key: string; goals: number; interactions: number }[];
  forms: FormRow[];
  funnel: FunnelResult;
  custom: { id: number; name: string; kind: string; match: string }[];
  notes: { truncated: boolean; rowLimit: number };
}

export function ConversionsView() {
  const r = useReport<ConversionsData>("conversions");
  const items = (list: { name: string; count: number }[]) => list.map((x) => ({ key: x.name, label: x.name, value: x.count }));
  return (
    <>
      <PageTitle
        title="Conversions"
        description="Goals (forms sent, WhatsApp, phone, email, booking and custom conversions) and other tracked interactions (CTA clicks, external links, downloads). Form contents are never recorded."
        actions={
          <>
            <Link href="/admin/analytics/settings#custom-conversions" className="inline-flex h-9 items-center rounded-lg border border-line bg-white px-3 text-sm font-semibold hover:bg-mist">
              Custom conversions
            </Link>
            <ExportButton dataset="conversions" />
          </>
        }
      />
      {r.loading && <LoadingState />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-5">
          <DataNotes notes={r.data.notes} />
          <KpiGrid>
            <Kpi label="Goal conversions" value={fmtNum(r.data.totals.goals)} />
            <Kpi label="Conversion rate" value={fmtPct(r.data.totals.conversionRate)} info="Visits with at least one goal ÷ all visits." />
            <Kpi label="Converting visits" value={fmtNum(r.data.totals.convertingSessions)} />
            <Kpi label="Other interactions" value={fmtNum(r.data.totals.interactions)} info="CTA clicks, external links and downloads. Not counted as goals." />
          </KpiGrid>
          <Card title="Conversions over time">
            <LineChart
              title="Goal conversions and other interactions over time"
              labels={r.data.series.map((s) => fmtBucket(s.key, r.meta?.range.bucket))}
              series={[
                { name: "Goals", values: r.data.series.map((s) => s.goals) },
                { name: "Other interactions", values: r.data.series.map((s) => s.interactions) },
              ]}
            />
          </Card>
          <Card title="Conversion funnel" description="Default funnel. Build your own in Visitor Journeys.">
            <Funnel steps={r.data.funnel.steps} />
          </Card>
          <Card title="By type">
            <DataTable
              rows={r.data.types}
              rowKey={(t) => t.type}
              searchable={false}
              initialSort={{ key: "count", dir: "desc" }}
              columns={[
                { key: "label", label: "Type", value: (t) => t.label, render: (t) => <span className="font-semibold">{t.label} {t.goal ? <Badge tone="good">goal</Badge> : <Badge>interaction</Badge>}</span> },
                { key: "count", label: "Count", value: (t) => t.count, align: "right", render: (t) => fmtNum(t.count) },
                { key: "sessions", label: "Visits", value: (t) => t.sessions, align: "right", render: (t) => fmtNum(t.sessions) },
                { key: "rate", label: "Share of visits", value: (t) => t.sessionRate, align: "right", render: (t) => fmtPct(t.sessionRate) },
              ]}
            />
            {r.data.bookingIntent > 0 && <p className="mt-3 text-xs text-ink-soft">{fmtNum(r.data.bookingIntent)} clicks had booking wording (for example “Book”), including WhatsApp booking buttons.</p>}
          </Card>
          <Card title="Forms" description="Started = a field was focused. Abandoned = started but not sent before leaving the page. Only field names are recorded, never values.">
            <DataTable
              rows={r.data.forms}
              rowKey={(f) => f.formId}
              searchable={false}
              initialSort={{ key: "starts", dir: "desc" }}
              columns={[
                { key: "form", label: "Form", value: (f) => f.formId, render: (f) => <span><span className="font-semibold">{f.formId}</span><span className="block text-xs text-ink-soft">{f.pages.join(", ")}</span></span> },
                { key: "starts", label: "Starts", value: (f) => f.starts, align: "right", render: (f) => fmtNum(f.starts) },
                { key: "submits", label: "Sent", value: (f) => f.submits, align: "right", render: (f) => fmtNum(f.submits) },
                { key: "abandon", label: "Abandonment", value: (f) => f.abandonmentRate, align: "right", render: (f) => fmtPct(f.abandonmentRate) },
                { key: "errors", label: "Send errors", value: (f) => f.errors, align: "right", render: (f) => (f.errors ? <Badge tone="bad">{f.errors}</Badge> : "0") },
                { key: "field", label: "Last field before leaving", value: (f) => f.abandonedAtField[0]?.name ?? "", optional: true, render: (f) => f.abandonedAtField.map((x) => `${x.name} (${x.count})`).join(", ") || "–" },
              ]}
            />
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Goal conversions by page">
              <BarList items={items(r.data.byPage)} />
            </Card>
            <Card title="By section" description="Where on the page the click happened">
              <BarList items={items(r.data.bySection)} />
            </Card>
            <Card title="Top clicked calls to action">
              <BarList items={items(r.data.topLabels)} />
            </Card>
            <Card title="External link destinations">
              <BarList items={items(r.data.externalHosts)} />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
