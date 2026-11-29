/**
 * Behavior Insights: rule-based flags from measured data. Every insight states the observation (what was
 * measured, with the numbers and sample size) separately from possible explanations, which are clearly
 * labelled as unverified. Nothing is reported below the minimum sample sizes.
 */
import { mean, ratio } from "./model";
import type { ElementStat, PageStat, SectionReport } from "./pages";
import type { conversionsReport } from "./conversions";
import type { performanceReport } from "./performance";

export const INSIGHT_THRESHOLDS = {
  minPageViews: 30,
  minEntries: 30,
  minSectionReach: 30,
  minSessionEnds: 20,
  minFormStarts: 10,
  minVitalSamples: 20,
  /** Section exit share at least this multiple of the page's average section... */
  sectionExitMultiple: 2,
  /** ...and at least this share of visit endings on the page. */
  sectionExitMinShare: 0.2,
  /** Section engagement below this share of the page average. */
  lowEngagement: 0.35,
  /** Section engagement above this multiple of the page average... */
  highEngagement: 1.5,
  rageSessionsMin: 3,
  deadClickRate: 0.3,
  deadClicksMin: 5,
  formAbandonment: 0.5,
  bounceAboveSitePoints: 0.2,
  lcpPoor: 4000,
  lcpNeedsImprovement: 2500,
  rarelyReached: 0.25,
  /** Top share of pages by views counted as "high traffic". */
  highTrafficTopShare: 0.25,
  lowConversionMultiple: 0.5,
} as const;

export type Severity = "high" | "medium" | "low";

export interface Insight {
  id: string;
  category: "exits" | "engagement" | "frustration" | "forms" | "bounce" | "performance" | "reach" | "conversion";
  severity: Severity;
  title: string;
  /** What was measured. */
  observation: string;
  evidence: { label: string; value: string }[];
  /** Possible explanations. Not verified. */
  possibleCauses: string[];
  /** What to check to confirm or rule out the explanations. */
  nextSteps: string[];
  link?: { href: string; label: string };
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const sec = (v: number) => `${v.toFixed(1)} s`;

export interface InsightInput {
  pages: PageStat[];
  sections: SectionReport[];
  elements: (ElementStat & { path: string })[];
  conversions: ReturnType<typeof conversionsReport>;
  performance: ReturnType<typeof performanceReport>;
  siteBounceRate: number;
  siteConversionRate: number;
}

export function behaviorInsights(input: InsightInput): Insight[] {
  const T = INSIGHT_THRESHOLDS;
  const out: Insight[] = [];
  const heat = (path: string) => ({ href: `/admin/analytics/heatmaps?path=${encodeURIComponent(path)}`, label: "Open heatmap" });

  // 1 & 2 & 3: sections
  const byPage = new Map<string, SectionReport[]>();
  for (const s of input.sections) byPage.set(s.path, [...(byPage.get(s.path) ?? []), s]);
  for (const [path, list] of byPage) {
    const endsTotal = list.reduce((a, s) => a + s.sessionEnds, 0);
    const avgEndShare = list.length ? 1 / list.length : 0;
    for (const s of list) {
      if (endsTotal >= T.minSessionEnds && s.sessionEndShare >= T.sectionExitMinShare && s.sessionEndShare >= avgEndShare * T.sectionExitMultiple) {
        out.push({
          id: `section-exit:${path}:${s.section}`,
          category: "exits",
          severity: s.sessionEndShare >= 0.4 ? "high" : "medium",
          title: `Many visits end at "${s.section}" on ${path}`,
          observation: `${pct(s.sessionEndShare)} of visits that ended on ${path} ended while "${s.section}" was the section most in view (${s.sessionEnds} of ${endsTotal}). An even spread would be about ${pct(avgEndShare)} per section.`,
          evidence: [
            { label: "Visit endings here", value: `${s.sessionEnds}` },
            { label: "Share of endings on page", value: pct(s.sessionEndShare) },
            { label: "Reach rate", value: pct(s.reachRate) },
          ],
          possibleCauses: [
            "Visitors found what they needed (for example contact details) and left satisfied.",
            "The section does not offer a clear next step.",
            "Content in this section is confusing or discouraging.",
          ],
          nextSteps: ["Watch recordings of visits that ended on this page.", "Check whether the section has a visible call to action."],
          link: heat(path),
        });
      }
      if (s.reached >= T.minSectionReach && s.relativeEngagement > 0 && s.relativeEngagement < T.lowEngagement) {
        out.push({
          id: `section-low:${path}:${s.section}`,
          category: "engagement",
          severity: "low",
          title: `Low attention on "${s.section}" (${path})`,
          observation: `Visitors who reached this section viewed it for ${sec(s.avgActiveSec)} on average, ${pct(s.relativeEngagement)} of the page's average section.`,
          evidence: [
            { label: "Reached by", value: `${s.reached} page views` },
            { label: "Avg active viewing", value: sec(s.avgActiveSec) },
            { label: "Relative engagement", value: `${s.relativeEngagement.toFixed(2)}×` },
          ],
          possibleCauses: ["The section is short or visual, so little viewing time is expected.", "Visitors scroll past it quickly because it is not relevant to them."],
          nextSteps: ["Compare with the section's size: short sections naturally get less time.", "Review the attention heatmap."],
          link: heat(path),
        });
      }
      const otherSectionsConvert = list.some((o) => o !== s && o.conversions > 0);
      if (s.reached >= T.minSectionReach && s.relativeEngagement >= T.highEngagement && s.conversions === 0 && otherSectionsConvert) {
        out.push({
          id: `section-highlow:${path}:${s.section}`,
          category: "conversion",
          severity: "medium",
          title: `High attention but no conversions from "${s.section}" (${path})`,
          observation: `This section gets ${s.relativeEngagement.toFixed(1)}× the page's average attention, but no goal conversions started in it, while other sections on the page did produce conversions.`,
          evidence: [
            { label: "Avg active viewing", value: sec(s.avgActiveSec) },
            { label: "Clicks in section", value: `${s.clicks}` },
            { label: "Goal conversions from section", value: "0" },
          ],
          possibleCauses: ["The section is informational and has no call to action.", "A call to action exists but is not noticed."],
          nextSteps: ["Check the click heatmap for this section.", "Consider whether a next step belongs here."],
          link: heat(path),
        });
      }
      if (s.views >= 50 && s.reachRate < T.rarelyReached && s.section !== "footer") {
        out.push({
          id: `section-reach:${path}:${s.section}`,
          category: "reach",
          severity: "low",
          title: `Few visitors reach "${s.section}" (${path})`,
          observation: `Only ${pct(s.reachRate)} of ${s.views} page views reached this section.`,
          evidence: [
            { label: "Reached", value: `${s.reached} of ${s.views}` },
            { label: "Position on page", value: `${Math.round(s.top * 100)}% down` },
          ],
          possibleCauses: ["The section is far down the page.", "Visitors find what they need earlier on the page."],
          nextSteps: ["If the content matters, consider moving it higher.", "Check the scroll heatmap."],
          link: heat(path),
        });
      }
    }
  }

  // 4 & 5: frustration
  for (const el of input.elements) {
    if (el.rageViews >= T.rageSessionsMin) {
      out.push({
        id: `rage:${el.path}:${el.section}:${el.element}`,
        category: "frustration",
        severity: el.rageViews >= 10 ? "high" : "medium",
        title: `Repeated rapid clicks on ${el.label ? `"${el.label}"` : "an element"} (${el.path})`,
        observation: `${el.rageViews} page views had rage clicks (3+ clicks within 1 s in the same spot) on this element in "${el.section || "page"}".`,
        evidence: [
          { label: "Rage clicks", value: `${el.rage}` },
          { label: "Total clicks", value: `${el.clicks}` },
          { label: "Interactive element", value: el.interactive ? "Yes" : "No" },
        ],
        possibleCauses: ["The element responds slowly or not at all.", "It looks clickable but is not.", "Some visitors double- or triple-click by habit."],
        nextSteps: ["Click it yourself on desktop and mobile.", "Watch recordings filtered to rage clicks."],
        link: heat(el.path),
      });
    }
    if (el.interactive && el.dead >= T.deadClicksMin && ratio(el.dead, el.clicks) >= T.deadClickRate) {
      out.push({
        id: `dead:${el.path}:${el.section}:${el.element}`,
        category: "frustration",
        severity: ratio(el.dead, el.clicks) >= 0.6 ? "high" : "medium",
        title: `Possibly broken: ${el.label ? `"${el.label}"` : "interactive element"} (${el.path})`,
        observation: `${pct(ratio(el.dead, el.clicks))} of clicks (${el.dead} of ${el.clicks}) on this element produced no observable response within 1 second (no page change, navigation, scroll or focus change).`,
        evidence: [
          { label: "Dead clicks", value: `${el.dead}` },
          { label: "Dead-click rate", value: pct(ratio(el.dead, el.clicks)) },
        ],
        possibleCauses: ["The element is broken or disabled.", "It responds in a way the tracker cannot see (for example a video player inside an iframe)."],
        nextSteps: ["Test the element in the browser.", "Watch recordings filtered to dead clicks."],
        link: heat(el.path),
      });
    }
  }

  // 6: forms
  for (const form of input.conversions.forms) {
    if (form.starts >= T.minFormStarts && form.abandonmentRate >= T.formAbandonment) {
      out.push({
        id: `form:${form.formId}`,
        category: "forms",
        severity: form.abandonmentRate >= 0.75 ? "high" : "medium",
        title: `High abandonment on form "${form.formId}"`,
        observation: `${pct(form.abandonmentRate)} of visitors who started this form did not submit it (${form.starts} starts, ${form.submits} submissions).`,
        evidence: [
          { label: "Starts", value: `${form.starts}` },
          { label: "Submissions", value: `${form.submits}` },
          { label: "Errors on submit", value: `${form.errors}` },
          ...(form.abandonedAtField[0] ? [{ label: "Most common last field", value: form.abandonedAtField[0].name }] : []),
        ],
        possibleCauses: ["The form asks for too much information.", "A field is confusing or fails validation.", "Visitors chose WhatsApp instead."],
        nextSteps: ["Look at the most common last field.", "Watch recordings filtered to abandoned forms."],
      });
    }
  }

  // 7 & 10: pages
  const ranked = [...input.pages].sort((a, b) => b.views - a.views);
  const topCount = Math.max(1, Math.ceil(ranked.length * T.highTrafficTopShare));
  ranked.forEach((p, index) => {
    if (p.entries >= T.minEntries && p.bounceRate >= input.siteBounceRate + T.bounceAboveSitePoints) {
      out.push({
        id: `bounce:${p.path}`,
        category: "bounce",
        severity: p.bounceRate >= 0.8 ? "high" : "medium",
        title: `High bounce rate on ${p.path}`,
        observation: `${pct(p.bounceRate)} of visits that started on this page bounced (site average: ${pct(input.siteBounceRate)}).`,
        evidence: [
          { label: "Entrances", value: `${p.entries}` },
          { label: "Bounce rate", value: pct(p.bounceRate) },
          { label: "Avg active time", value: sec(p.avgActiveSec) },
        ],
        possibleCauses: ["Traffic to this page does not match its content (check the traffic source).", "The page answers the question quickly.", "Slow loading."],
        nextSteps: ["Compare traffic sources for visits landing here.", "Check this page in Performance."],
        link: { href: `/admin/analytics/pages?path=${encodeURIComponent(p.path)}`, label: "Open page report" },
      });
    }
    if (index < topCount && p.views >= 50 && input.siteConversionRate > 0 && p.conversionRate < input.siteConversionRate * T.lowConversionMultiple) {
      out.push({
        id: `lowconv:${p.path}`,
        category: "conversion",
        severity: "medium",
        title: `High traffic, low conversion: ${p.path}`,
        observation: `This is one of the most viewed pages (${p.views} views), but only ${pct(p.conversionRate)} of visits that saw it converted (site: ${pct(input.siteConversionRate)}).`,
        evidence: [
          { label: "Views", value: `${p.views}` },
          { label: "Visit conversion rate", value: pct(p.conversionRate) },
          { label: "Exit rate", value: pct(p.exitRate) },
        ],
        possibleCauses: ["The page is informational (for example legal pages).", "The next step is unclear."],
        nextSteps: ["Check whether this page is meant to convert.", "Review its funnel in Visitor Journeys."],
        link: { href: `/admin/analytics/pages?path=${encodeURIComponent(p.path)}`, label: "Open page report" },
      });
    }
  });

  // 8: slow pages
  for (const p of input.performance.byPage) {
    if (p.samples < T.minVitalSamples || p.lcp === null) continue;
    if (p.lcp > T.lcpNeedsImprovement) {
      out.push({
        id: `slow:${p.path}`,
        category: "performance",
        severity: p.lcp > T.lcpPoor ? "high" : "low",
        title: `Slow loading on ${p.path}`,
        observation: `75% of measured page views had a Largest Contentful Paint of ${Math.round(p.lcp)} ms or less, so 1 in 4 was slower. Google rates over ${T.lcpNeedsImprovement} ms as "needs improvement" and over ${T.lcpPoor} ms as "poor".`,
        evidence: [
          { label: "LCP (p75)", value: `${Math.round(p.lcp)} ms` },
          { label: "Samples", value: `${p.samples}` },
          { label: "Exit rate", value: pct(p.exitRate) },
        ],
        possibleCauses: ["Large images or video above the fold.", "Slow mobile connections among visitors."],
        nextSteps: ["Run Lighthouse on this page.", "Compare desktop and mobile in Performance."],
        link: { href: "/admin/analytics/performance", label: "Open performance" },
      });
    }
  }

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

export function siteAverages(pages: PageStat[]) {
  return { avgActiveSec: mean(pages.map((p) => p.avgActiveSec)) };
}
