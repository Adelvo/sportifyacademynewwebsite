/**
 * Starts and stops analytics in the visitor's browser. Loaded only after consent, and only on the
 * production hosts. posthog-js is imported dynamically, so visitors who decline never download it.
 */
import type { CaptureResult, PostHog } from "posthog-js";
import { DEFAULT_INGEST_HOST, EVENTS, LIMITS, PREVIEW_PARAM, STORAGE } from "../constants";
import { hasPaidClickId, isExcludedPath, sanitizePath, sanitizeUrl } from "../sanitize";
import type { EngagementPayload, TrackingStatus } from "../types";
import { browserOptOut, isInternalBrowser, readConsent, type ConsentState } from "./consent";
import { PageEngagement } from "./engagement";
import { InteractionTracker } from "./interactions";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY ?? "";
const API_HOST = process.env.NEXT_PUBLIC_POSTHOG_API_HOST || DEFAULT_INGEST_HOST;
const UI_HOST = process.env.NEXT_PUBLIC_POSTHOG_UI_HOST || "https://eu.posthog.com";
const ALLOWED_HOSTS = (process.env.NEXT_PUBLIC_ANALYTICS_HOSTS ?? "")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
const STATUS_TTL_MS = 10 * 60 * 1000;
const DEDUPE_MS = 1500;
let initialized = false;
/** TEMPORARY: run id of a server-verified end-to-end test session. Every event is then tagged `sa_test`. */
let testRun: string | null = null;

/** TEMPORARY: a test token placed in localStorage by an authorised end-to-end test. Verified by the server. */
function testToken(): string | null {
  try {
    const token = window.localStorage.getItem(STORAGE.testToken);
    return token && token.length < 400 ? token : null;
  } catch {
    return null;
  }
}

/** Why tracking is off on this page, or null when it may run. Exported for tests and the consent UI. */
export function blockedReason(): string | null {
  if (typeof window === "undefined") return "server";
  if (!KEY) return "not-configured";
  const params = new URLSearchParams(window.location.search);
  if (params.has(PREVIEW_PARAM)) return "preview";
  try {
    if (window.top !== window.self) return "framed";
  } catch {
    return "framed";
  }
  if (isInternalBrowser()) return "internal";
  if (isExcludedPath(window.location.pathname)) return "excluded-path";
  if (browserOptOut()) return "browser-opt-out";
  // An end-to-end test session may run on any host and in automated browsers, but only once the server has
  // verified its token (see loadStatus): without that, init() stops before posthog-js is loaded.
  if (testToken()) return null;
  const host = window.location.hostname.toLowerCase();
  if (ALLOWED_HOSTS.length ? !ALLOWED_HOSTS.includes(host) : host === "localhost" || host === "127.0.0.1") return "host";
  if ((navigator as Navigator & { webdriver?: boolean }).webdriver) return "automation";
  return null;
}

/** TEMPORARY: a test session asks the server to verify its token. Not cached, so an expired token stops at once. */
async function loadTestStatus(token: string): Promise<TrackingStatus | null> {
  try {
    const response = await fetch("/api/analytics/status?test=1", { credentials: "omit", cache: "no-store", headers: { "x-sa-test-token": token } });
    if (!response.ok) return null;
    const status = (await response.json()) as TrackingStatus;
    return status.test?.run ? status : null;
  } catch {
    return null;
  }
}

async function loadStatus(): Promise<TrackingStatus> {
  const fallback: TrackingStatus = { level: "full", replaySampleRate: 0, mouseTracking: true, customClickConversions: [] };
  try {
    const cached = sessionStorage.getItem(STORAGE.status);
    if (cached) {
      const { at, status } = JSON.parse(cached) as { at: number; status: TrackingStatus };
      if (Date.now() - at < STATUS_TTL_MS) return status;
    }
  } catch {
    /* ignore */
  }
  try {
    const response = await fetch("/api/analytics/status", { credentials: "omit" });
    if (!response.ok) return fallback;
    const status = (await response.json()) as TrackingStatus;
    try {
      sessionStorage.setItem(STORAGE.status, JSON.stringify({ at: Date.now(), status }));
    } catch {
      /* ignore */
    }
    return status;
  } catch {
    return fallback;
  }
}

function sessionEventCount(increment: boolean): number {
  try {
    const current = Number(sessionStorage.getItem(STORAGE.sessionEvents) ?? "0");
    if (increment) sessionStorage.setItem(STORAGE.sessionEvents, String(current + 1));
    return current;
  } catch {
    return 0;
  }
}

/** Any property named like a URL, referrer or path is cleaned, so new PostHog properties are covered too. */
const URL_KEY = /(url|referrer)$/i;
const PATH_KEY = /pathname$/i;

function cleanBag(bag: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(bag)) {
    if (typeof value === "string" && value) {
      if (URL_KEY.test(key) && value !== "$direct" && /^(https?:)?\/\//.test(value)) bag[key] = sanitizeUrl(value, window.location.origin);
      else if (PATH_KEY.test(key) && value.startsWith("/")) bag[key] = sanitizePath(value);
    } else if (key === "$initial_person_info" && value && typeof value === "object") {
      // { r: referrer, u: url }
      const info = value as Record<string, unknown>;
      for (const k of ["r", "u"]) if (typeof info[k] === "string" && /^https?:\/\//.test(info[k] as string)) info[k] = sanitizeUrl(info[k] as string, window.location.origin);
    }
  }
}

/** posthog-js `before_send`: sanitises URLs, drops excluded paths and enforces the per-session event budget. */
export function sanitizeEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null;
  if (sessionEventCount(false) >= LIMITS.maxEventsPerSession && event.event !== EVENTS.engagement) return null;
  const props = event.properties ?? {};
  const pathname = typeof props.$pathname === "string" ? props.$pathname : window.location.pathname;
  if (isExcludedPath(pathname)) return null;
  if (event.event === "$pageview") props.paid_click_id = hasPaidClickId(window.location.search);
  if (testRun) {
    props.sa_test = true;
    props.sa_test_run = testRun;
  }
  for (const bag of [props, event.$set_once, event.$set, props.$set_once, props.$set] as (Record<string, unknown> | undefined)[]) {
    if (bag && typeof bag === "object") cleanBag(bag);
  }
  // Element text and attributes are never needed: autocapture is off, but strip them defensively.
  delete props.$elements;
  delete props.$el_text;
  sessionEventCount(true);
  return event;
}

/**
 * Removes PostHog's identifiers from this browser: `ph_*` entries in local and session storage, and `ph_*`
 * cookies on this host and its parent domains (posthog-js sets its cookie on the parent domain, e.g.
 * .sportify.academy). The opt-out marker (`__ph_opt_in_out_*`) contains no identifier and is kept.
 */
export function clearPosthogStorage(): void {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      for (const key of Object.keys(storage)) if (key.startsWith("ph_")) storage.removeItem(key);
    } catch {
      /* storage blocked */
    }
  }
  try {
    const names = document.cookie
      .split(";")
      .map((c) => c.split("=")[0].trim())
      .filter((name) => name.startsWith("ph_"));
    const parts = window.location.hostname.split(".");
    const domains = [""];
    for (let i = 0; i < parts.length - 1; i += 1) domains.push(`; domain=.${parts.slice(i).join(".")}`);
    for (const name of names) for (const domain of domains) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}`;
  } catch {
    /* cookies blocked */
  }
}

/** Sanitises URLs inside session recordings (see `maskCapturedNetworkRequestFn` in initPosthog). */
export function maskRecordingUrl<T extends { name?: string; url?: string }>(request: T): T {
  const out = { ...request };
  if (typeof out.name === "string" && out.name) out.name = sanitizeUrl(out.name, window.location.origin);
  if (typeof out.url === "string" && out.url) out.url = sanitizeUrl(out.url, window.location.origin);
  return out;
}

export class AnalyticsController {
  private posthog: PostHog | null = null;
  private status: TrackingStatus | null = null;
  private page: PageEngagement | null = null;
  private interactions: InteractionTracker | null = null;
  private path = "";
  private firstView = true;
  private readonly recent = new Map<string, number>();
  private starting: Promise<void> | null = null;
  private readonly onPageHide = () => this.endPageView();
  /** A page restored from the back/forward cache starts a new page view. */
  private readonly onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted && !this.page && this.path) this.beginPageView(this.path);
  };

  get active(): boolean {
    return !!this.posthog;
  }

  /** Starts tracking if consent and every guard allow it. Safe to call repeatedly. */
  async start(consent: ConsentState | null = readConsent()): Promise<void> {
    if (this.posthog || this.starting) return this.starting ?? undefined;
    if (!consent?.analytics || blockedReason()) return;
    this.starting = this.init(consent).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async init(consent: ConsentState): Promise<void> {
    const token = testToken();
    let status: TrackingStatus;
    if (token) {
      const verified = await loadTestStatus(token);
      // Invalid or expired token: behave exactly as without one (the host and automation checks apply).
      if (!verified) {
        testRun = null;
        const host = window.location.hostname.toLowerCase();
        const hostOk = ALLOWED_HOSTS.length ? ALLOWED_HOSTS.includes(host) : host !== "localhost" && host !== "127.0.0.1";
        if (!hostOk || (navigator as Navigator & { webdriver?: boolean }).webdriver) return;
        status = await loadStatus();
      } else {
        testRun = verified.test!.run;
        status = verified;
      }
    } else {
      status = await loadStatus();
    }
    if (status.level === "paused") return;
    this.status = status;
    const { default: posthog } = await import("posthog-js");
    if (initialized) {
      // Consent was withdrawn and given again in the same tab: store an identifier again and capture.
      posthog.set_config({ persistence: "localStorage+cookie" });
      posthog.opt_in_capturing();
    } else {
      initialized = true;
      this.initPosthog(posthog);
    }
    this.posthog = posthog;
    // Debug mode only: expose the instance for troubleshooting in the browser console.
    if (debugEnabled()) (window as Window & { __saPosthog?: PostHog }).__saPosthog = posthog;
    if (consent.replay) this.maybeStartReplay();
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("pageshow", this.onPageShow);
    if (this.path) this.beginPageView(this.path);
  }

  private initPosthog(posthog: PostHog): void {
    posthog.init(KEY, {
      api_host: API_HOST,
      ui_host: UI_HOST,
      person_profiles: "identified_only",
      persistence: "localStorage+cookie",
      autocapture: false,
      rageclick: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_exceptions: false,
      capture_performance: false,
      capture_pageview: "history_change",
      capture_pageleave: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      respect_dnt: true,
      mask_personal_data_properties: true,
      disable_session_recording: true,
      // Never record console output or network requests, whatever the PostHog project settings say
      // (the project's "capture console logs" switch is on by default and would otherwise apply).
      enable_recording_console_log: false,
      // Fragments can hold tokens; they are never needed (pages are tracked by path).
      disable_capture_url_hashes: true,
      session_recording: {
        recordHeaders: false,
        recordBody: false,
        // Recordings carry page URLs outside before_send (rrweb meta "href", the first navigation entry).
        // PostHog passes those through this function, so they get the same sanitising as event URLs.
        maskCapturedNetworkRequestFn: maskRecordingUrl,
        maskAllInputs: true,
        maskTextSelector: "[data-sensitive], [data-sensitive] *, input, textarea, select",
        blockSelector: "[data-analytics-block-replay]",
      },
      before_send: sanitizeEvent,
      // TEMPORARY: posthog-js drops events from automated browsers. A server-verified test session is an automated
      // browser on purpose, so only it keeps them (PostHog then labels them $browser_type "bot", besides sa_test).
      ...(testRun ? { opt_out_useragent_filter: true } : {}),
    });
  }

  private maybeStartReplay(): void {
    if (!this.posthog || !this.status || this.status.level !== "full") return;
    const rate = this.status.replaySampleRate;
    if (rate <= 0) return;
    let sampled: boolean;
    try {
      const saved = sessionStorage.getItem("sa_replay_sampled");
      sampled = saved ? saved === "1" : Math.random() < rate;
      sessionStorage.setItem("sa_replay_sampled", sampled ? "1" : "0");
    } catch {
      sampled = Math.random() < rate;
    }
    if (sampled) this.posthog.startSessionRecording();
  }

  /** Withdraws consent: stops everything and removes PostHog's stored identifier. */
  stop(): void {
    this.endPageView();
    window.removeEventListener("pagehide", this.onPageHide);
    window.removeEventListener("pageshow", this.onPageShow);
    if (this.posthog) {
      this.posthog.stopSessionRecording();
      // reset() first: it clears stored state, including an opt-out, so the opt-out must come after it.
      // `true` also replaces the device ID, which reset() otherwise keeps.
      this.posthog.reset(true);
      this.posthog.opt_out_capturing();
      // Keep nothing in the browser from now on, then remove what was stored (anonymous ID, device ID, session).
      this.posthog.set_config({ persistence: "memory" });
    }
    clearPosthogStorage();
    this.posthog = null;
  }

  setReplay(on: boolean): void {
    if (!this.posthog) return;
    if (on) this.maybeStartReplay();
    else this.posthog.stopSessionRecording();
  }

  anonymousId(): string | null {
    return this.posthog?.get_distinct_id() ?? null;
  }

  /** Called on every route change, before or after start(). */
  routeChanged(pathname: string): void {
    const path = sanitizePath(pathname);
    if (path === this.path && this.page) return;
    this.endPageView();
    this.path = path;
    if (this.posthog && !isExcludedPath(path)) this.beginPageView(path);
  }

  vital(name: string, value: number): void {
    this.page?.addVital(name, value);
  }

  private capture(event: string, properties: Record<string, unknown>, beacon = false): void {
    if (debugEnabled()) console.info("[analytics]", event, this.posthog ? "" : "(not started)", properties);
    if (!this.posthog) return;
    // Duplicate prevention: the same interaction twice within DEDUPE_MS (double clicks) is sent once.
    if (event !== EVENTS.engagement) {
      const key = `${event}|${String(properties.conversion_type ?? "")}|${String(properties.label ?? properties.form_id ?? "")}`;
      const now = Date.now();
      const last = this.recent.get(key);
      if (last && now - last < DEDUPE_MS) return;
      this.recent.set(key, now);
    }
    // Exit-time events (engagement summary, form abandonment, conversions just before navigating away) are sent
    // immediately with sendBeacon: posthog-js flushes its own queue on pagehide before our handlers run.
    this.posthog.capture(event, properties, beacon ? { transport: "sendBeacon", send_instantly: true } : undefined);
  }

  private beginPageView(path: string): void {
    const status = this.status;
    if (debugEnabled()) console.info("[analytics] page view starts", path, status);
    if (!status) return;
    const isFirst = this.firstView;
    this.firstView = false;
    this.interactions = new InteractionTracker((event, props) => this.capture(event, props, true), path, status.customClickConversions);
    this.interactions.start();
    this.page = new PageEngagement({
      path,
      level: status.level,
      mouseTracking: status.mouseTracking,
      send: (payload: EngagementPayload) => this.capture(EVENTS.engagement, { ...payload }, true),
      onClick: ({ target, section }) => this.interactions?.onClick(target, section),
      onError: (message, source) => this.capture(EVENTS.jsError, { message, source, path }),
      loadMs: () => {
        if (!isFirst) return undefined;
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        return nav && nav.loadEventEnd > 0 ? Math.round(nav.loadEventEnd) : undefined;
      },
    });
    this.page.start();
  }

  private endPageView(): void {
    this.page?.finish();
    this.interactions?.finish();
    this.page = null;
    this.interactions = null;
  }
}

/** Set localStorage.sa_debug = "1" to log every analytics event to the browser console. */
function debugEnabled(): boolean {
  try {
    return window.localStorage.getItem("sa_debug") === "1";
  } catch {
    return false;
  }
}

/** One controller per browser tab. */
let controller: AnalyticsController | null = null;
export function getController(): AnalyticsController {
  controller ??= new AnalyticsController();
  return controller;
}
