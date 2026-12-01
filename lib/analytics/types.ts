import type { ClickKind } from "./dom";
import type { DeviceType } from "./constants";

/** Per-section totals for one page view. */
export interface SectionStat {
  /** Section key (see lib/analytics/dom.ts). */
  id: string;
  /** Active viewing time in ms (tab visible, section visible enough, visitor not idle). */
  ms: number;
  /** Clicks inside the section. */
  c: number;
  /** 1 = the visitor reached the section (it was visible by the rule in ENGAGEMENT). */
  r: 0 | 1;
  /** Position of the section top as a share of the page height, 0..1, at the time of sending. */
  top: number;
  /** Section height as a share of the page height. */
  h: number;
}

/** One recorded click. Coordinates prefer the element, then the section, then the page. */
export interface ClickPoint {
  /** Section key, "header", or "". */
  s: string;
  /** Element key inside the section ("" when not describable). */
  e: string;
  /** Position inside the element, 0..1. */
  ex: number;
  ey: number;
  /** Position inside the section, 0..1. */
  sx: number;
  sy: number;
  /** Position on the page: x as share of page width, y as share of page height. */
  px: number;
  py: number;
  k: ClickKind;
  /** 1 = interactive element. */
  i: 0 | 1;
  /** 1 = dead click (interactive-looking element, no observable response). */
  d: 0 | 1;
  /** 1 = part of a rage-click burst. */
  r: 0 | 1;
  /** 1 = element is fixed/sticky (header, floating buttons). */
  f: 0 | 1;
  /** Visible label for links and buttons only. Never form input. */
  l: string;
}

export interface WebVitals {
  lcp?: number;
  inp?: number;
  cls?: number;
  fcp?: number;
  ttfb?: number;
}

/** Properties of the `page_engagement` event. */
export interface EngagementPayload extends WebVitals {
  pv_id: string;
  seq: number;
  final: boolean;
  /** Why this snapshot was sent: a periodic checkpoint, the tab was hidden, or the page view ended. */
  trigger: "checkpoint" | "hidden" | "final";
  path: string;
  device_type: DeviceType;
  viewport_w: number;
  viewport_h: number;
  page_h: number;
  active_ms: number;
  total_ms: number;
  /** Deepest point seen: (scrollY + viewport height) / page height, 0..100. */
  max_scroll_pct: number;
  sections: SectionStat[];
  /** Section most in view when the snapshot was taken. */
  last_section: string;
  clicks: ClickPoint[];
  click_count: number;
  rage_count: number;
  dead_count: number;
  /** Mouse movement: "section|col|row|count". */
  mouse: string[];
  load_ms?: number;
  js_errors: number;
  tracking_level: TrackingLevel;
}

export type TrackingLevel = "full" | "reduced" | "paused";

/** Returned by /api/analytics/status, read by the tracker before it starts. */
export interface TrackingStatus {
  level: TrackingLevel;
  replaySampleRate: number;
  mouseTracking: boolean;
  /** Custom click conversions defined in admin Settings: CSS selectors only. */
  customClickConversions: { name: string; selector: string }[];
  reason?: string;
}
