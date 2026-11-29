"use client";

import { CONVERSION_LABELS, type ConversionType } from "@/lib/analytics/constants";
import { BarList, ColumnChart } from "../charts/charts";
import { fmtNum, fmtTime } from "../format";
import { Card, EmptyState, ErrorState, Kpi, LoadingState, PageTitle } from "../ui";
import { useReport } from "../useReport";

interface Realtime {
  windowMinutes: number;
  activeVisitors: number;
  activeSessions: number;
  currentPages: { path: string; count: number }[];
  perMinute: { minute: number; pageviews: number; visitors: number }[];
  recentPageviews: { t: number; path: string; device: string; country: string; visitor: string }[];
  recentConversions: { t: number; type: string; label: string; path: string; visitor: string }[];
  recentInteractions: { t: number; event: string; detail: string; path: string; visitor: string }[];
  recentSources: { channel: string; count: number }[];
}

const POLL_MS = 15_000;

export function RealtimeView() {
  const r = useReport<Realtime>("realtime", {}, { pollMs: POLL_MS, ignoreFilters: true });
  const tz = r.meta?.range.timeZone;
  return (
    <>
      <PageTitle
        title="Real-Time"
        description={`Updates every ${POLL_MS / 1000} seconds while this tab is open. "Active" means any activity in the last ${r.data?.windowMinutes ?? 5} minutes. Engagement details arrive when a visitor leaves a page, so they appear with a delay.`}
      />
      {r.loading && <LoadingState rows={2} />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Kpi label="Active visitors" value={fmtNum(r.data.activeVisitors)} sub={<span className="inline-flex items-center gap-1.5"><span className="size-2 animate-pulse rounded-full bg-[#0b7a3e]" aria-hidden />live</span>} />
            <Kpi label="Active visits" value={fmtNum(r.data.activeSessions)} />
            <Kpi label="Page views (30 min)" value={fmtNum(r.data.perMinute.reduce((a, m) => a + m.pageviews, 0))} />
          </div>
          <Card title="Page views per minute" description="Last 30 minutes">
            <ColumnChart title="Page views per minute, last 30 minutes" items={r.data.perMinute.map((m) => ({ key: String(m.minute), label: m.minute === 0 ? "now" : `${m.minute} min`, value: m.pageviews }))} />
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Pages being viewed now">
              <BarList items={r.data.currentPages.map((p) => ({ key: p.path, label: p.path, value: p.count }))} empty={<EmptyState title="Nobody is on the site right now" text=" " />} />
            </Card>
            <Card title="Recent traffic sources" description="Last 30 minutes">
              <BarList items={r.data.recentSources.map((s) => ({ key: s.channel, label: s.channel, value: s.count }))} />
            </Card>
            <Card title="Recent page views">
              <Feed rows={r.data.recentPageviews.map((p) => ({ t: p.t, title: p.path, meta: [p.device, p.country].filter(Boolean).join(" · "), visitor: p.visitor }))} tz={tz} />
            </Card>
            <Card title="Recent conversions">
              <Feed rows={r.data.recentConversions.map((c) => ({ t: c.t, title: CONVERSION_LABELS[c.type as ConversionType] ?? c.type, meta: [c.label, c.path].filter(Boolean).join(" · "), visitor: c.visitor }))} tz={tz} />
            </Card>
            <Card title="Recent interactions" className="lg:col-span-2">
              <Feed rows={r.data.recentInteractions.map((i) => ({ t: i.t, title: i.event, meta: [i.detail, i.path].filter(Boolean).join(" · "), visitor: i.visitor }))} tz={tz} />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function Feed({ rows, tz }: { rows: { t: number; title: string; meta: string; visitor: string }[]; tz?: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-ink-soft">Nothing in the last 30 minutes.</p>;
  return (
    <ul className="max-h-80 divide-y divide-line overflow-y-auto text-sm">
      {rows.map((row, i) => (
        <li key={`${row.t}-${i}`} className="flex items-baseline justify-between gap-3 py-2">
          <span className="min-w-0">
            <span className="font-semibold">{row.title}</span>
            {row.meta && <span className="ms-2 text-ink-soft">{row.meta}</span>}
          </span>
          <span className="shrink-0 text-xs tabular-nums text-ink-soft" title={`Anonymous visitor …${row.visitor}`}>
            {fmtTime(row.t, tz)}
          </span>
        </li>
      ))}
    </ul>
  );
}
