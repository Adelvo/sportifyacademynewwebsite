/**
 * Shared analytics constants. Used by the browser tracker, the admin dashboard and the server queries,
 * so event names and thresholds are defined once.
 */

/** Custom event names. PostHog's own `$pageview` and `$pageleave` are used as well. */
export const EVENTS = {
  /** One per page view (re-sent with a higher `seq` when the tab is hidden and shown again). */
  engagement: "page_engagement",
  conversion: "conversion",
  formStart: "form_start",
  formAbandon: "form_abandon",
  formError: "form_error",
  jsError: "js_error",
} as const;

export const CONVERSION_TYPES = [
  "form_submit",
  "cta_click",
  "booking_click",
  "whatsapp_click",
  "phone_click",
  "email_click",
  "external_link",
  "file_download",
  "custom",
] as const;
export type ConversionType = (typeof CONVERSION_TYPES)[number];

export const CONVERSION_LABELS: Record<ConversionType, string> = {
  form_submit: "Form submission",
  cta_click: "CTA click",
  booking_click: "Booking click",
  whatsapp_click: "WhatsApp click",
  phone_click: "Phone click",
  email_click: "Email click",
  external_link: "External link",
  file_download: "File download",
  custom: "Custom conversion",
};

/**
 * Types that count as a "goal" conversion for conversion rates. CTA clicks, external links and downloads
 * are tracked as interactions but are not goals, so they do not inflate the conversion rate.
 * Custom conversions defined in the admin Settings always count as goals.
 */
export const GOAL_CONVERSION_TYPES: ReadonlySet<string> = new Set([
  "form_submit",
  "booking_click",
  "whatsapp_click",
  "phone_click",
  "email_click",
  "custom",
]);

/** Device classes are based on the viewport width, so they match the site's own breakpoints. */
export type DeviceType = "desktop" | "tablet" | "mobile";
export const DEVICE_TYPES: DeviceType[] = ["desktop", "tablet", "mobile"];
export const DEVICE_PREVIEW_WIDTH: Record<DeviceType, number> = { desktop: 1440, tablet: 820, mobile: 390 };
export const DEVICE_PREVIEW_HEIGHT: Record<DeviceType, number> = { desktop: 900, tablet: 1180, mobile: 844 };

export function deviceFromWidth(width: number): DeviceType {
  if (width < 768) return "mobile";
  if (width < 1024) return "tablet";
  return "desktop";
}

/** Engagement rules. Documented in docs/ANALYTICS.md. */
export const ENGAGEMENT = {
  /** No input (scroll, pointer, key, touch) for this long pauses the active-time clock. */
  inactivityMs: 30_000,
  /** The clock ticks in this step. */
  tickMs: 1_000,
  /** A section counts as viewed while at least this share of it is visible... */
  sectionVisibleRatio: 0.5,
  /** ...or while it fills at least this share of the viewport (for sections taller than the screen). */
  sectionViewportRatio: 0.5,
  /** Rage click: this many clicks... */
  rageClicks: 3,
  /** ...within this time... */
  rageWindowMs: 1_000,
  /** ...and this radius in CSS pixels. */
  rageRadiusPx: 30,
  /** A click on an interactive-looking element with no DOM change, navigation, scroll or focus change in this time is "dead". */
  deadClickWaitMs: 1_000,
  /** Pointer movement is sampled at most this often. */
  mouseSampleMs: 150,
  /** Section grid for the movement heatmap (columns x rows per section). */
  mouseGrid: 10,
  /** Caps per page view, so one long visit cannot produce a huge event. */
  maxClicksPerView: 60,
  maxMouseCellsPerView: 400,
  maxSnapshotsPerView: 5,
  /**
   * Checkpoints: a snapshot is also sent while the page is open, when active time first passes each of these.
   * If the exit-time snapshot is lost (the whole browser is closed or killed right after the tab), the dashboard
   * still has the totals up to the last checkpoint. Short page views (most of them) send none; snapshots are
   * cumulative and deduplicated by pv_id (highest seq wins), so no time or click is counted twice.
   * The first one matches engagedSessionMs, so a lost exit snapshot cannot turn an engaged visit into a bounce.
   */
  checkpointActiveMs: [10_000, 60_000, 240_000],
  /** No checkpoint within this long after any other snapshot (e.g. right after the tab was shown again). */
  checkpointMinGapMs: 10_000,
  maxJsErrorsPerView: 3,
  /** A session is "engaged" (not a bounce) with 2+ page views, a goal conversion, or this much active time. */
  engagedSessionMs: 10_000,
} as const;

/** Client-side protection against runaway event volume. */
export const LIMITS = {
  maxEventsPerSession: 400,
} as const;

/** Only these query parameters survive URL sanitising. Everything else (tokens, emails, ids) is removed. */
export const ALLOWED_QUERY_PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref"] as const;

/** Click ids are removed from the URL but remembered as "paid" traffic. */
export const PAID_CLICK_ID_PARAMS = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid", "ttclid", "li_fat_id", "twclid"] as const;

/** Paths that are never tracked. */
export const EXCLUDED_PATH_PREFIXES = ["/admin", "/api"] as const;

/** Query parameter that puts the site into heatmap preview mode (no tracking, no consent banner). */
export const PREVIEW_PARAM = "sa_preview";

/** localStorage keys used in the visitor's browser. */
export const STORAGE = {
  consent: "sa_analytics_consent",
  /** Set in an administrator's browser so their own visits are not tracked. */
  internal: "sa_internal_traffic",
  status: "sa_analytics_status",
  sessionEvents: "sa_session_events",
} as const;

export const CONSENT_VERSION = 1;

/** PostHog EU Cloud ingestion host. Override with NEXT_PUBLIC_POSTHOG_API_HOST (for example a reverse proxy). */
export const DEFAULT_INGEST_HOST = "https://eu.i.posthog.com";

/** Attribute names. */
export const ATTR = {
  section: "data-analytics-section",
  id: "data-analytics-id",
  cta: "data-analytics-cta",
  conversion: "data-analytics-conversion",
  form: "data-analytics-form",
  ignore: "data-analytics-ignore",
  sensitive: "data-sensitive",
} as const;

/** "Active visitors" in the real-time view means activity in this window. */
export const REALTIME_WINDOW_MINUTES = 5;

/** File extensions that count as downloads. */
export const DOWNLOAD_EXTENSIONS = /\.(pdf|docx?|xlsx?|pptx?|csv|zip|rar|7z|mp3|mp4|mov|ics|apk|dmg|exe)$/i;

export const BOOKING_TEXT = /\b(book|booking|reserve|schedule|appointment|register|sign me up|enrol|enroll)\b/i;
