import { jsonError } from "@/lib/auth/admin";
import { adminHandler, BadRequest } from "@/lib/analytics/server/request";
import * as reports from "@/lib/analytics/server/reports";

const REPORTS = {
  overview: reports.overviewReport,
  realtime: (p) => reports.realtime(p.traffic),
  visitors: reports.visitorsReport,
  pages: reports.pagesReport,
  page: (p) => {
    if (!p.path) throw new BadRequest("Choose a page");
    return reports.pageReport({ ...p, path: p.path });
  },
  sections: reports.sectionsReport,
  heatmap: (p) => {
    if (!p.path) throw new BadRequest("Choose a page");
    return reports.heatmapReport({ ...p, path: p.path });
  },
  recordings: reports.recordingsReport,
  journeys: reports.journeysReport,
  conversions: reports.conversionsReportFor,
  sources: reports.sourcesReportFor,
  performance: reports.performanceReportFor,
  insights: reports.insightsReport,
  "page-list": reports.pageList,
  usage: () => reports.usage(),
  config: async () => reports.configSummary(),
} satisfies Record<string, (p: reports.ReportParams) => Promise<unknown>>;

export async function GET(request: Request, ctx: { params: Promise<{ report: string }> }) {
  const { report } = await ctx.params;
  if (!Object.hasOwn(REPORTS, report)) return jsonError(404, "Unknown report");
  return adminHandler(request, (params) => REPORTS[report as keyof typeof REPORTS](params), { requirePosthog: report !== "config" });
}
