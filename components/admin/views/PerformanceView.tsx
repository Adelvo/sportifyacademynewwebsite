"use client";

import { VITAL_THRESHOLDS } from "@/lib/analytics/aggregate/performance";
import { fmtDateTime, fmtDuration, fmtMs, fmtNum, fmtPct } from "../format";
import { Badge, Card, DataNotes, DataTable, ErrorState, Kpi, KpiGrid, LoadingState, Notice, PageTitle } from "../ui";
import { useReport } from "../useReport";

interface Vitals {
  samples: number;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
  fcp: number | null;
  ttfb: number | null;
  load: number | null;
  jsErrors: number;
}

interface PerfData {
  overall: Vitals;
  byDevice: (Vitals & { device: string })[];
  byPage: (Vitals & { path: string; avgActiveSec: number; exitRate: number })[];
  correlation: { rating: string; pageviews: number; avgActiveSec: number; avgScroll: number; exitRate: number; bounceRate: number }[];
  errors: { message: string; count: number; sessions: number; pages: string[]; source: string; lastSeen: number }[];
  failedInteractions: { formErrors: { formId: string; count: number }[]; deadClicks: number; rageClicks: number };
  notes: { truncated: boolean; rowLimit: number };
}

function rating(metric: keyof typeof VITAL_THRESHOLDS, v: number | null) {
  if (v === null) return <Badge>no data</Badge>;
  const t = VITAL_THRESHOLDS[metric];
  if (v <= t.good) return <Badge tone="good">Good</Badge>;
  if (v <= t.poor) return <Badge tone="warning">Needs improvement</Badge>;
  return <Badge tone="bad">Poor</Badge>;
}

const RATING_LABEL: Record<string, string> = { good: "Good LCP (≤ 2.5 s)", "needs-improvement": "LCP 2.5–4 s", poor: "Poor LCP (> 4 s)" };

export function PerformanceView() {
  const r = useReport<PerfData>("performance");
  const d = r.data;
  return (
    <>
      <PageTitle title="Performance" description="Real-visitor speed (75th percentile, as Google measures Core Web Vitals), JavaScript errors and failed interactions, and how speed relates to engagement." />
      {r.loading && <LoadingState />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {d && (
        <div className="space-y-5">
          <DataNotes notes={d.notes} />
          <KpiGrid>
            <Kpi label="LCP (p75)" value={fmtMs(d.overall.lcp)} sub={rating("lcp", d.overall.lcp)} info="Largest Contentful Paint: when the main content appeared. Good ≤ 2.5 s." />
            <Kpi label="INP (p75)" value={fmtMs(d.overall.inp)} sub={rating("inp", d.overall.inp)} info="Interaction to Next Paint: how quickly the page responds to taps and clicks. Good ≤ 200 ms." />
            <Kpi label="CLS (p75)" value={d.overall.cls === null ? "–" : d.overall.cls.toFixed(3)} sub={rating("cls", d.overall.cls)} info="Cumulative Layout Shift: how much the layout jumps. Good ≤ 0.1." />
            <Kpi label="Page load (p75)" value={fmtMs(d.overall.load)} sub={rating("load", d.overall.load)} info="Full load event on the first page of a visit (later pages load without a full reload)." />
            <Kpi label="First Contentful Paint" value={fmtMs(d.overall.fcp)} />
            <Kpi label="Time to First Byte" value={fmtMs(d.overall.ttfb)} />
            <Kpi label="JavaScript errors" value={fmtNum(d.overall.jsErrors)} />
            <Kpi label="Measured page views" value={fmtNum(d.overall.samples)} />
          </KpiGrid>

          <Card title="Does speed affect engagement?" description="Page views grouped by their LCP. Differences show correlation, not cause: slow pages may also differ in content or audience.">
            <DataTable
              rows={d.correlation}
              rowKey={(c) => c.rating}
              searchable={false}
              initialSort={{ key: "rating", dir: "asc" }}
              columns={[
                { key: "rating", label: "Group", value: (c) => ["good", "needs-improvement", "poor"].indexOf(c.rating), render: (c) => <span className="font-semibold">{RATING_LABEL[c.rating]}</span> },
                { key: "pv", label: "Page views", value: (c) => c.pageviews, align: "right", render: (c) => fmtNum(c.pageviews) },
                { key: "active", label: "Avg active time", value: (c) => c.avgActiveSec, align: "right", render: (c) => fmtDuration(c.avgActiveSec) },
                { key: "scroll", label: "Avg scroll", value: (c) => c.avgScroll, align: "right", render: (c) => `${Math.round(c.avgScroll)}%` },
                { key: "exit", label: "Exit rate", value: (c) => c.exitRate, align: "right", render: (c) => fmtPct(c.exitRate) },
              ]}
            />
          </Card>

          <Card title="Desktop vs mobile">
            <DataTable
              rows={d.byDevice}
              rowKey={(x) => x.device}
              searchable={false}
              columns={[
                { key: "device", label: "Device", value: (x) => x.device, render: (x) => <span className="font-semibold capitalize">{x.device}</span> },
                { key: "samples", label: "Samples", value: (x) => x.samples, align: "right", render: (x) => fmtNum(x.samples) },
                { key: "lcp", label: "LCP", value: (x) => x.lcp, align: "right", render: (x) => <span>{fmtMs(x.lcp)} {rating("lcp", x.lcp)}</span> },
                { key: "inp", label: "INP", value: (x) => x.inp, align: "right", render: (x) => fmtMs(x.inp) },
                { key: "cls", label: "CLS", value: (x) => x.cls, align: "right", render: (x) => (x.cls === null ? "–" : x.cls.toFixed(3)) },
                { key: "load", label: "Load", value: (x) => x.load, align: "right", render: (x) => fmtMs(x.load) },
                { key: "err", label: "JS errors", value: (x) => x.jsErrors, align: "right", render: (x) => fmtNum(x.jsErrors) },
              ]}
            />
          </Card>

          <Card title="By page">
            <DataTable
              rows={d.byPage}
              rowKey={(x) => x.path}
              initialSort={{ key: "samples", dir: "desc" }}
              columns={[
                { key: "path", label: "Page", value: (x) => x.path, render: (x) => <span className="font-semibold">{x.path}</span> },
                { key: "samples", label: "Samples", value: (x) => x.samples, align: "right", render: (x) => fmtNum(x.samples) },
                { key: "lcp", label: "LCP", value: (x) => x.lcp, align: "right", render: (x) => <span>{fmtMs(x.lcp)} {rating("lcp", x.lcp)}</span> },
                { key: "inp", label: "INP", value: (x) => x.inp, align: "right", render: (x) => fmtMs(x.inp), optional: true },
                { key: "cls", label: "CLS", value: (x) => x.cls, align: "right", render: (x) => (x.cls === null ? "–" : x.cls.toFixed(3)), optional: true },
                { key: "active", label: "Avg active", value: (x) => x.avgActiveSec, align: "right", render: (x) => fmtDuration(x.avgActiveSec) },
                { key: "exit", label: "Exit rate", value: (x) => x.exitRate, align: "right", render: (x) => fmtPct(x.exitRate) },
              ]}
            />
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="JavaScript errors" description="Up to 3 different errors per page view are recorded (message and file only).">
              <DataTable
                rows={d.errors}
                rowKey={(e) => e.message}
                searchable={false}
                initialSort={{ key: "count", dir: "desc" }}
                empty={<p className="py-6 text-center text-sm text-ink-soft">No JavaScript errors recorded.</p>}
                columns={[
                  { key: "message", label: "Error", value: (e) => e.message, render: (e) => <span className="break-words text-xs"><span className="font-semibold">{e.message}</span><span className="block text-ink-soft">{e.pages.join(", ")} · last {fmtDateTime(e.lastSeen, r.meta?.range.timeZone)}</span></span> },
                  { key: "count", label: "Count", value: (e) => e.count, align: "right", render: (e) => fmtNum(e.count) },
                  { key: "sessions", label: "Visits", value: (e) => e.sessions, align: "right", render: (e) => fmtNum(e.sessions) },
                ]}
              />
            </Card>
            <Card title="Failed interactions">
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-mist p-3">
                  <dt className="text-xs text-ink-soft">Dead clicks</dt>
                  <dd className="text-xl font-bold">{fmtNum(d.failedInteractions.deadClicks)}</dd>
                </div>
                <div className="rounded-xl bg-mist p-3">
                  <dt className="text-xs text-ink-soft">Rage clicks</dt>
                  <dd className="text-xl font-bold">{fmtNum(d.failedInteractions.rageClicks)}</dd>
                </div>
              </dl>
              <p className="mt-4 text-xs font-bold uppercase tracking-wide text-ink-soft">Form send errors</p>
              {d.failedInteractions.formErrors.length ? (
                <ul className="mt-1 text-sm">
                  {d.failedInteractions.formErrors.map((f) => (
                    <li key={f.formId} className="flex justify-between border-b border-line py-1.5">
                      <span>{f.formId}</span>
                      <Badge tone="bad">{f.count}</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-ink-soft">None recorded.</p>
              )}
            </Card>
          </div>
          <Notice>Web Vitals are measured in the visitor&apos;s browser with Next.js&apos;s built-in reporting. Some browsers (for example older Safari versions) do not report LCP or INP, so sample sizes differ by metric.</Notice>
        </div>
      )}
    </>
  );
}
