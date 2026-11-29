"use client";

import { useState } from "react";
import type { FunnelResult, FunnelStep } from "@/lib/analytics/aggregate/journeys";
import { CONVERSION_LABELS, CONVERSION_TYPES } from "@/lib/analytics/constants";
import { PUBLIC_PAGES } from "@/lib/analytics/publicPages";
import { BarList, Funnel } from "../charts/charts";
import { fmtNum, fmtPct } from "../format";
import { Card, DataNotes, DataTable, ErrorState, Kpi, LoadingState, PageTitle } from "../ui";
import { useFilters, useReport } from "../useReport";

interface Journeys {
  sessions: number;
  avgPages: number;
  entryPages: { name: string; count: number }[];
  exitPages: { name: string; count: number }[];
  paths: { name: string; count: number }[];
  transitions: { name: string; count: number }[];
  dropOff: { path: string; views: number; exits: number; exitRate: number }[];
  conversionPaths: { name: string; count: number }[];
  funnel: FunnelResult;
  notes: { truncated: boolean; rowLimit: number };
}

type Draft = { kind: FunnelStep["kind"]; value: string };

const STEP_KINDS: { value: FunnelStep["kind"]; label: string }[] = [
  { value: "any_page", label: "Any page view" },
  { value: "page", label: "Viewed page" },
  { value: "service_page", label: "Viewed a service page" },
  { value: "conversion", label: "Conversion of type" },
  { value: "event", label: "Started a form" },
  { value: "goal", label: "Any goal conversion" },
];

export function JourneysView() {
  const { get, set } = useFilters();
  const funnelParam = get("funnel") ?? undefined;
  const r = useReport<Journeys>("journeys", { funnel: funnelParam });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft[]>(() => {
    try {
      return funnelParam ? (JSON.parse(funnelParam) as Draft[]) : [];
    } catch {
      return [];
    }
  });
  const items = (list: { name: string; count: number }[]) => list.map((x) => ({ key: x.name, label: x.name, value: x.count }));

  const applyFunnel = () => {
    const steps = draft.map((d) => ({ kind: d.kind, value: d.kind === "event" ? "form_start" : d.value }));
    set({ funnel: steps.length >= 2 ? JSON.stringify(steps) : null });
    setEditing(false);
  };

  return (
    <>
      <PageTitle title="Visitor Journeys" description="How visitors move through the site, where they enter and leave, and where potential customers drop off before converting." />
      {r.loading && <LoadingState />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-5">
          <DataNotes notes={r.data.notes} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Kpi label="Visits" value={fmtNum(r.data.sessions)} />
            <Kpi label="Avg pages per visit" value={fmtNum(r.data.avgPages, { digits: 2 })} />
            <Kpi label="Converting visits" value={fmtNum(r.data.funnel.steps[r.data.funnel.steps.length - 1]?.count ?? 0)} sub="reached the last funnel step" />
          </div>
          <Card
            title="Conversion funnel"
            description="Steps must happen in this order within one visit."
            actions={
              <div className="flex gap-2">
                {funnelParam && (
                  <button type="button" onClick={() => { set({ funnel: null }); setDraft([]); }} className="text-xs font-semibold text-ink-soft hover:underline">
                    Reset to default
                  </button>
                )}
                <button type="button" onClick={() => { setEditing((v) => !v); if (!draft.length) setDraft([{ kind: "any_page", value: "" }, { kind: "service_page", value: "" }, { kind: "goal", value: "" }]); }} className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:bg-mist">
                  {editing ? "Cancel" : "Edit funnel"}
                </button>
              </div>
            }
          >
            {editing && (
              <div className="mb-5 space-y-2 rounded-xl bg-mist p-3">
                {draft.map((step, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <span className="grid size-6 place-items-center rounded-full bg-midnight text-xs font-bold text-white">{i + 1}</span>
                    <select value={step.kind} aria-label={`Step ${i + 1} type`} onChange={(e) => setDraft((d) => d.map((s, j) => (j === i ? { kind: e.target.value as FunnelStep["kind"], value: "" } : s)))} className="h-9 rounded-lg border border-line bg-white px-2 text-sm">
                      {STEP_KINDS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                    {step.kind === "page" && (
                      <select value={step.value} aria-label={`Step ${i + 1} page`} onChange={(e) => setDraft((d) => d.map((s, j) => (j === i ? { ...s, value: e.target.value } : s)))} className="h-9 rounded-lg border border-line bg-white px-2 text-sm">
                        <option value="">Choose page</option>
                        {PUBLIC_PAGES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    )}
                    {step.kind === "conversion" && (
                      <select value={step.value} aria-label={`Step ${i + 1} conversion`} onChange={(e) => setDraft((d) => d.map((s, j) => (j === i ? { ...s, value: e.target.value } : s)))} className="h-9 rounded-lg border border-line bg-white px-2 text-sm">
                        <option value="">Choose type</option>
                        {CONVERSION_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {CONVERSION_LABELS[t]}
                          </option>
                        ))}
                      </select>
                    )}
                    <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))} className="text-sm text-ink-soft hover:text-red-700">
                      ✕
                    </button>
                  </div>
                ))}
                <div className="flex gap-2 pt-1">
                  {draft.length < 8 && (
                    <button type="button" onClick={() => setDraft((d) => [...d, { kind: "goal", value: "" }])} className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs font-semibold">
                      + Add step
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={draft.length < 2 || draft.some((d) => (d.kind === "page" || d.kind === "conversion") && !d.value)}
                    onClick={applyFunnel}
                    className="rounded-lg bg-midnight px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}
            <Funnel
              steps={r.data.funnel.steps}
              extra={(i) =>
                r.data!.funnel.dropOffPages[i - 1]?.length ? (
                  <p className="mt-0.5 text-xs text-ink-soft">
                    Visitors who stopped after step {i} most often left from: {r.data!.funnel.dropOffPages[i - 1].map((d) => `${d.path} (${d.count})`).join(", ")}
                  </p>
                ) : null
              }
            />
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Entry pages">
              <BarList items={items(r.data.entryPages)} />
            </Card>
            <Card title="Exit pages">
              <BarList items={items(r.data.exitPages)} />
            </Card>
            <Card title="Most common paths" description="Pages in order within one visit">
              <BarList items={items(r.data.paths)} />
            </Card>
            <Card title="Paths of converting visits">
              <BarList items={items(r.data.conversionPaths)} empty={<p className="py-6 text-center text-sm text-ink-soft">No converting visits in this period.</p>} />
            </Card>
            <Card title="Page transitions" description="From → to, within a visit">
              <BarList items={items(r.data.transitions)} />
            </Card>
            <Card title="Navigation drop-off points">
              <DataTable
                rows={r.data.dropOff}
                rowKey={(d) => d.path}
                searchable={false}
                initialSort={{ key: "exits", dir: "desc" }}
                columns={[
                  { key: "path", label: "Page", value: (d) => d.path },
                  { key: "views", label: "Views", value: (d) => d.views, align: "right", render: (d) => fmtNum(d.views) },
                  { key: "exits", label: "Exits", value: (d) => d.exits, align: "right", render: (d) => fmtNum(d.exits) },
                  { key: "rate", label: "Exit rate", value: (d) => d.exitRate, align: "right", render: (d) => fmtPct(d.exitRate) },
                ]}
              />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
