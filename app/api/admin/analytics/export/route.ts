import { toCsv } from "@/lib/analytics/aggregate/csv";
import { adminHandler, BadRequest } from "@/lib/analytics/server/request";
import * as reports from "@/lib/analytics/server/reports";
import { jsonError } from "@/lib/auth/admin";

const DATASETS = ["visitors", "pages", "sections", "clicks", "conversions", "sources"] as const;
type Dataset = (typeof DATASETS)[number];

/** CSV exports for the selected date range (and device filter). */
export async function GET(request: Request) {
  const dataset = new URL(request.url).searchParams.get("dataset") as Dataset | null;
  if (!dataset || !DATASETS.includes(dataset)) return jsonError(400, "Unknown export");
  return adminHandler(request, async (p) => {
    let rows: Record<string, unknown>[];
    switch (dataset) {
      case "visitors": {
        const r = await reports.visitorsReport(p);
        rows = r.series.map((s, i) => ({ period: s.key, visitors: s.visitors, sessions: s.sessions, pageviews: s.pageviews, conversions: s.conversions, new_visits: r.newVsReturning[i]?.newVisits, returning_visits: r.newVsReturning[i]?.returningVisits }));
        break;
      }
      case "pages":
        rows = (await reports.pagesReport(p)).pages.map((x) => ({
          path: x.path,
          views: x.views,
          unique_visitors: x.uniqueVisitors,
          avg_active_sec: x.avgActiveSec,
          median_active_sec: x.medianActiveSec,
          entries: x.entries,
          exits: x.exits,
          exit_rate: x.exitRate,
          bounce_rate: x.bounceRate,
          avg_scroll_pct: x.avgScroll,
          clicks: x.clicks,
          conversions: x.conversions,
          conversion_rate: x.conversionRate,
          lcp_p75_ms: x.lcpP75,
        }));
        break;
      case "sections":
        rows = (await reports.sectionsReport(p)).sections.map((x) => ({
          path: x.path,
          section: x.section,
          page_views: x.views,
          reached: x.reached,
          reach_rate: x.reachRate,
          avg_active_sec: x.avgActiveSec,
          median_active_sec: x.medianActiveSec,
          clicks: x.clicks,
          conversions: x.conversions,
          session_end_share: x.sessionEndShare,
          relative_engagement: x.relativeEngagement,
        }));
        break;
      case "clicks": {
        if (!p.path) throw new BadRequest("Choose a page to export its clicks");
        const r = await reports.pageReport({ ...p, path: p.path });
        rows = r.elements.map((x) => ({ path: p.path, section: x.section, element: x.element, label: x.label, kind: x.kind, interactive: x.interactive, clicks: x.clicks, dead_clicks: x.dead, rage_clicks: x.rage, page_views: x.views }));
        break;
      }
      case "conversions": {
        const r = await reports.conversionsReportFor(p);
        rows = [
          ...r.types.map((x) => ({ group: "type", name: x.label, goal: x.goal, count: x.count, sessions: x.sessions, session_rate: x.sessionRate })),
          ...r.forms.map((f) => ({ group: "form", name: f.formId, starts: f.starts, submits: f.submits, abandons: f.abandons, errors: f.errors, abandonment_rate: f.abandonmentRate })),
          ...r.series.map((s) => ({ group: "period", name: s.key, goals: s.goals, interactions: s.interactions })),
        ];
        break;
      }
      case "sources": {
        const r = await reports.sourcesReportFor(p);
        const groups = { channel: r.channels, utm_source: r.utmSources, utm_medium: r.utmMediums, utm_campaign: r.utmCampaigns, referring_domain: r.referringDomains };
        rows = Object.entries(groups).flatMap(([group, list]) =>
          list.map((x) => ({ group, name: x.name, visitors: x.visitors, sessions: x.sessions, pageviews: x.pageviews, bounce_rate: x.bounceRate, avg_session_sec: x.avgSessionSec, avg_active_sec: x.avgActiveSec, conversions: x.conversions, conversion_rate: x.conversionRate })),
        );
        break;
      }
    }
    const from = p.range.from.toISOString().slice(0, 10);
    const to = p.range.to.toISOString().slice(0, 10);
    const name = `sportify-${dataset}-${from}-to-${to}${p.device !== "all" ? `-${p.device}` : ""}.csv`;
    return new Response(toCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  });
}
