"use client";

import { useState } from "react";
import type { BreakdownRow } from "@/lib/analytics/aggregate/sessions";
import { BarList } from "../charts/charts";
import { ExportButton } from "../ExportButton";
import { fmtPct } from "../format";
import { Card, DataNotes, ErrorState, LoadingState, Notice, PageTitle, Segmented } from "../ui";
import { useReport } from "../useReport";
import { BreakdownTable } from "./BreakdownTable";

interface Sources {
  channels: BreakdownRow[];
  utmSources: BreakdownRow[];
  utmMediums: BreakdownRow[];
  utmCampaigns: BreakdownRow[];
  referringDomains: BreakdownRow[];
  notes: { truncated: boolean; rowLimit: number };
}

const TABS = [
  { value: "utmSources", label: "UTM source" },
  { value: "utmMediums", label: "UTM medium" },
  { value: "utmCampaigns", label: "UTM campaign" },
  { value: "referringDomains", label: "Referring domain" },
] as const;
type Tab = (typeof TABS)[number]["value"];

export function SourcesView() {
  const r = useReport<Sources>("sources");
  const [tab, setTab] = useState<Tab>("utmSources");
  return (
    <>
      <PageTitle
        title="Traffic Sources"
        description="Where visits come from, based on the first page of each visit: UTM parameters, ad click ids and the referring website."
        actions={<ExportButton dataset="sources" />}
      />
      {r.loading && <LoadingState />}
      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.data && (
        <div className="space-y-5">
          <DataNotes notes={r.data.notes} />
          <div className="grid gap-5 lg:grid-cols-3">
            <Card title="Channels" description="Visits per channel">
              <BarList items={r.data.channels.map((c) => ({ key: c.name, label: c.name, value: c.sessions, detail: `${fmtPct(c.conversionRate)} conversion rate` }))} />
            </Card>
            <Card title="Channel performance" className="lg:col-span-2">
              <BreakdownTable rows={r.data.channels} label="Channel" />
            </Card>
          </div>
          <Card title="Campaigns and referrers" actions={<Segmented label="Breakdown" value={tab} onChange={setTab} options={[...TABS]} />}>
            <BreakdownTable rows={r.data[tab]} label={TABS.find((t) => t.value === tab)!.label} />
          </Card>
          <Notice>
            Rules: an ad click id (gclid, fbclid…) or a paid utm_medium (cpc, paid…) = Paid advertising; utm_medium email/newsletter = Email; search engines = Organic search; social networks
            = Social media; any other website = Referral; no referrer and no UTM = Direct. Add UTM parameters to campaign links so they are classified correctly.
          </Notice>
        </div>
      )}
    </>
  );
}
