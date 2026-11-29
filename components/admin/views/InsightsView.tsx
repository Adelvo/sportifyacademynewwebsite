"use client";

import Link from "next/link";
import { useState } from "react";
import type { Insight } from "@/lib/analytics/aggregate/insights";
import { fmtNum } from "../format";
import { Badge, Card, DataNotes, EmptyState, ErrorState, LoadingState, Notice, PageTitle, Segmented } from "../ui";
import { useFilters, useReport } from "../useReport";

interface InsightsData {
  insights: Insight[];
  thresholds: Record<string, number>;
  sessions: number;
  notes: { truncated: boolean; rowLimit: number };
}

const CATEGORY_LABEL: Record<Insight["category"], string> = {
  exits: "Exits",
  engagement: "Engagement",
  frustration: "Frustration",
  forms: "Forms",
  bounce: "Bounce",
  performance: "Performance",
  reach: "Reach",
  conversion: "Conversion",
};

export function InsightsView() {
  const r = useReport<InsightsData>("insights");
  const { shared } = useFilters();
  const [severity, setSeverity] = useState<"all" | Insight["severity"]>("all");
  const list = r.data?.insights.filter((i) => severity === "all" || i.severity === severity) ?? [];
  return (
    <>
      <PageTitle
        title="Behavior Insights"
        description="Possible usability issues found automatically from measured data. Each item separates what was observed from possible explanations, which are not verified."
      />
      {r.loading && <LoadingState rows={2} />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-4">
          <DataNotes notes={r.data.notes} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label="Severity"
              value={severity}
              onChange={setSeverity}
              options={[
                { value: "all", label: `All (${r.data.insights.length})` },
                { value: "high", label: `High (${r.data.insights.filter((i) => i.severity === "high").length})` },
                { value: "medium", label: `Medium (${r.data.insights.filter((i) => i.severity === "medium").length})` },
                { value: "low", label: `Low (${r.data.insights.filter((i) => i.severity === "low").length})` },
              ]}
            />
            <p className="text-xs text-ink-soft">Based on {fmtNum(r.data.sessions)} visits</p>
          </div>
          {list.length === 0 ? (
            <EmptyState
              title="No issues found"
              text={`Nothing crossed the thresholds in this period. Insights need minimum sample sizes (for example ${r.data.thresholds.minPageViews} page views or ${r.data.thresholds.minFormStarts} form starts) before they appear.`}
            />
          ) : (
            list.map((insight) => (
              <Card key={insight.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap gap-1.5">
                      <Badge tone={insight.severity === "high" ? "bad" : insight.severity === "medium" ? "warning" : "info"}>{insight.severity} priority</Badge>
                      <Badge>{CATEGORY_LABEL[insight.category]}</Badge>
                    </div>
                    <h2 className="font-sans text-base font-bold tracking-normal">{insight.title}</h2>
                  </div>
                  {insight.link && (
                    <Link href={`${insight.link.href}${shared ? `&${shared}` : ""}`} className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:bg-mist">
                      {insight.link.label} →
                    </Link>
                  )}
                </div>
                <div className="mt-3 grid gap-4 md:grid-cols-[1.3fr_1fr]">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-ink-soft">Observation (measured)</p>
                    <p className="mt-1 text-sm">{insight.observation}</p>
                    <dl className="mt-3 flex flex-wrap gap-2">
                      {insight.evidence.map((e) => (
                        <div key={e.label} className="rounded-lg bg-mist px-2.5 py-1.5">
                          <dt className="text-[11px] text-ink-soft">{e.label}</dt>
                          <dd className="text-sm font-bold">{e.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div className="rounded-xl border border-dashed border-line p-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-ink-soft">Possible explanations (not verified)</p>
                    <ul className="mt-1 list-disc space-y-0.5 ps-4 text-sm text-ink-soft">
                      {insight.possibleCauses.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    <p className="mt-3 text-xs font-bold uppercase tracking-wide text-ink-soft">How to check</p>
                    <ul className="mt-1 list-disc space-y-0.5 ps-4 text-sm text-ink-soft">
                      {insight.nextSteps.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </Card>
            ))
          )}
          <Notice>Thresholds are defined in lib/analytics/aggregate/insights.ts and documented in docs/ANALYTICS.md.</Notice>
        </div>
      )}
    </>
  );
}
