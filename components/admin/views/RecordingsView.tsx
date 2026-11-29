"use client";

import { fmtDateTime, fmtDuration, fmtNum } from "../format";
import { Badge, Card, DataNotes, DataTable, ErrorState, LoadingState, Notice, PageTitle, Segmented, type Column } from "../ui";
import { useFilters, useReport } from "../useReport";

interface SessionRow {
  id: string;
  visitor: string;
  start: number;
  durationSec: number;
  activeSec: number;
  pages: string[];
  device: string;
  browser: string;
  os: string;
  country: string;
  channel: string;
  source: string;
  clicks: number;
  maxScroll: number;
  converted: boolean;
  conversions: string[];
  rageClicks: number;
  deadClicks: number;
  formsAbandoned: number;
  hasRecording: boolean | null;
  replayUrl: string;
}

interface Recordings {
  total: number;
  matching: number;
  recordingIndexAvailable: boolean;
  sessions: SessionRow[];
  notes: { truncated: boolean; rowLimit: number };
}

const FILTERS = [
  { value: "all", label: "All visits" },
  { value: "no-conversion", label: "No conversion" },
  { value: "high-engagement", label: "High engagement" },
  { value: "rage", label: "Rage clicks" },
  { value: "dead", label: "Dead clicks" },
  { value: "form-abandon", label: "Abandoned form" },
  { value: "pricing-services", label: "Service pages" },
] as const;

export function RecordingsView() {
  const { get, set } = useFilters();
  const filter = (FILTERS.some((f) => f.value === get("filter")) ? get("filter") : "all") as (typeof FILTERS)[number]["value"];
  const r = useReport<Recordings>("recordings", { filter });
  const tz = r.meta?.range.timeZone;

  const columns: Column<SessionRow>[] = [
    {
      key: "start",
      label: "Started",
      value: (x) => x.start,
      render: (x) => (
        <span>
          <span className="font-semibold">{fmtDateTime(x.start, tz)}</span>
          <span className="block text-xs text-ink-soft" title={`Anonymous session ${x.id}`}>
            Visitor …{x.visitor}
          </span>
        </span>
      ),
    },
    { key: "duration", label: "Duration", value: (x) => x.durationSec, align: "right", render: (x) => <span>{fmtDuration(x.durationSec)}<span className="block text-xs text-ink-soft">{fmtDuration(x.activeSec)} active</span></span> },
    {
      key: "pages",
      label: "Pages visited",
      value: (x) => x.pages.length,
      render: (x) => (
        <span className="block max-w-80 text-xs" title={x.pages.join(" → ")}>
          <strong className="text-sm">{x.pages.length}</strong> · {x.pages.slice(0, 4).join(" → ")}
          {x.pages.length > 4 ? " → …" : ""}
        </span>
      ),
    },
    { key: "device", label: "Device", value: (x) => x.device, optional: true, render: (x) => <span className="text-xs">{x.device}<span className="block text-ink-soft">{[x.browser, x.os].filter(Boolean).join(" · ")}</span></span> },
    { key: "source", label: "Source", value: (x) => x.channel, optional: true, render: (x) => <span className="text-xs">{x.channel}{x.source && <span className="block text-ink-soft">{x.source}</span>}</span> },
    { key: "clicks", label: "Clicks", value: (x) => x.clicks, align: "right", optional: true, render: (x) => <span>{fmtNum(x.clicks)}<span className="block text-xs text-ink-soft">{Math.round(x.maxScroll)}% scroll</span></span> },
    {
      key: "signals",
      label: "Signals",
      value: (x) => x.rageClicks * 10 + x.deadClicks + (x.converted ? 100 : 0),
      render: (x) => (
        <span className="flex flex-wrap gap-1">
          {x.converted ? <Badge tone="good">Converted</Badge> : <Badge>No conversion</Badge>}
          {x.rageClicks > 0 && <Badge tone="bad">{x.rageClicks} rage</Badge>}
          {x.deadClicks > 0 && <Badge tone="warning">{x.deadClicks} dead</Badge>}
          {x.formsAbandoned > 0 && <Badge tone="warning">Form abandoned</Badge>}
        </span>
      ),
    },
    {
      key: "replay",
      label: "Recording",
      value: (x) => (x.hasRecording ? 1 : 0),
      render: (x) =>
        x.hasRecording === false ? (
          <span className="text-xs text-ink-soft">Not recorded</span>
        ) : (
          <a href={x.replayUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-midnight px-2.5 py-1 text-xs font-semibold text-white hover:bg-midnight-700" onClick={(e) => e.stopPropagation()}>
            ▶ {x.hasRecording === null ? "Try in PostHog" : "Watch in PostHog"}
          </a>
        ),
    },
  ];

  return (
    <>
      <PageTitle title="Session Recordings" description="Find visits worth watching. Recordings open in PostHog, which requires a PostHog login with access to the project." />
      <div className="mb-4 overflow-x-auto">
        <Segmented label="Filter visits" value={filter} onChange={(v) => set({ filter: v === "all" ? null : v })} options={[...FILTERS]} />
      </div>
      {r.loading && <LoadingState rows={1} />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-4">
          <DataNotes notes={r.data.notes} />
          {!r.data.recordingIndexAvailable && (
            <Notice tone="warning">Recording availability could not be checked (PostHog&apos;s replay table was not queryable). Links still open PostHog, which shows the recording if one exists.</Notice>
          )}
          <Card title={`${fmtNum(r.data.matching)} of ${fmtNum(r.data.total)} visits`} description={r.data.matching > 300 ? "Showing the 300 most recent." : undefined}>
            <DataTable rows={r.data.sessions} columns={columns} rowKey={(x) => x.id} initialSort={{ key: "start", dir: "desc" }} pageSize={20} searchPlaceholder="Search pages, sources, devices…" />
          </Card>
          <Notice>
            Only visitors who allowed recordings are recorded, and only a sample of them (the sample rate is shown in Settings). All form input and elements marked as sensitive are masked in the visitor&apos;s browser before
            anything is sent. Recordings are not embedded here because PostHog&apos;s embed requires a public share link for each recording.
          </Notice>
        </div>
      )}
    </>
  );
}
