import "server-only";
import type { InteractionRow } from "../aggregate/model";
import type { CustomPageRule } from "../aggregate/sessions";
import { cached, clearCache } from "./cache";
import { createAction, deleteAction, listActions } from "./posthog";

/**
 * Custom conversions are stored as PostHog Actions (so they also work inside PostHog), named with a fixed
 * prefix and with the rule in the description. No extra database is needed.
 *  - page_visit: a page view of a path ("/path" exact, "/path*" prefix)
 *  - element_click: a click on elements matching a CSS selector (evaluated in the browser)
 *  - label_contains: any tracked click (CTA, link, WhatsApp...) whose label contains the text
 */

export const CONVERSION_KINDS = ["page_visit", "element_click", "label_contains"] as const;
export type ConversionKind = (typeof CONVERSION_KINDS)[number];

export interface CustomConversion {
  id: number;
  name: string;
  kind: ConversionKind;
  match: string;
  createdAt?: string;
}

const PREFIX = "[Sportify dashboard] ";
const MARKER = "sportify-dashboard-conversion:";

export function listCustomConversions(): Promise<CustomConversion[]> {
  return cached("custom-conversions", 60_000, async () => {
    const actions = await listActions();
    const out: CustomConversion[] = [];
    for (const action of actions) {
      if (!action.name.startsWith(PREFIX) || !action.description?.startsWith(MARKER)) continue;
      try {
        const rule = JSON.parse(action.description.slice(MARKER.length)) as { kind: ConversionKind; match: string };
        if (!CONVERSION_KINDS.includes(rule.kind)) continue;
        out.push({ id: action.id, name: action.name.slice(PREFIX.length), kind: rule.kind, match: rule.match, createdAt: action.created_at });
      } catch {
        /* Not one of ours. */
      }
    }
    return out;
  });
}

/** Safe version for public endpoints and reports: an empty list when PostHog is unavailable. */
export async function customConversionsOrEmpty(): Promise<CustomConversion[]> {
  try {
    return await listCustomConversions();
  } catch {
    return [];
  }
}

export function validateConversion(input: { name?: unknown; kind?: unknown; match?: unknown }): { name: string; kind: ConversionKind; match: string } | string {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const kind = input.kind as ConversionKind;
  const match = typeof input.match === "string" ? input.match.trim() : "";
  if (!/^[\p{L}\p{N} _\-.]{2,60}$/u.test(name)) return "Name must be 2–60 letters, numbers, spaces, dots, dashes or underscores.";
  if (!CONVERSION_KINDS.includes(kind)) return "Unknown conversion type.";
  if (!match || match.length > 200) return "Enter what to match (up to 200 characters).";
  if (kind === "page_visit" && !/^\/[\w\-/.]*\*?$/.test(match)) return 'Page paths start with "/" and may end with "*" to match subpages.';
  if (kind === "element_click" && /[<>{};]/.test(match)) return "That does not look like a CSS selector.";
  return { name, kind, match };
}

function steps(rule: { name: string; kind: ConversionKind; match: string }): Record<string, unknown>[] {
  switch (rule.kind) {
    case "page_visit":
      return rule.match.endsWith("*")
        ? [{ event: "$pageview", url: rule.match.slice(0, -1), url_matching: "contains" }]
        : [{ event: "$pageview", url: `${rule.match}$`, url_matching: "regex" }];
    case "element_click":
      return [{ event: "conversion", properties: [{ key: "custom_name", value: rule.name, operator: "exact", type: "event" }] }];
    case "label_contains":
      return [{ event: "conversion", properties: [{ key: "label", value: rule.match, operator: "icontains", type: "event" }] }];
  }
}

export async function addCustomConversion(rule: { name: string; kind: ConversionKind; match: string }): Promise<void> {
  await createAction({ name: `${PREFIX}${rule.name}`, description: `${MARKER}${JSON.stringify({ kind: rule.kind, match: rule.match })}`, steps: steps(rule) });
  clearCache("custom-conversions");
}

export async function removeCustomConversion(id: number): Promise<void> {
  await deleteAction(id);
  clearCache("custom-conversions");
}

export function pageRules(list: CustomConversion[]): CustomPageRule[] {
  return list.filter((c) => c.kind === "page_visit").map((c) => ({ name: c.name, match: c.match }));
}

/** Adds a "custom" conversion row for every tracked click whose label matches a label_contains rule. */
export function applyLabelRules(rows: InteractionRow[], list: CustomConversion[]): InteractionRow[] {
  const rules = list.filter((c) => c.kind === "label_contains");
  if (!rules.length) return rows;
  const extra: InteractionRow[] = [];
  for (const row of rows) {
    if (row.event !== "conversion" || !row.label || row.type === "custom") continue;
    for (const rule of rules) {
      if (row.label.toLowerCase().includes(rule.match.toLowerCase())) extra.push({ ...row, type: "custom", customName: rule.name });
    }
  }
  return extra.length ? [...rows, ...extra] : rows;
}
