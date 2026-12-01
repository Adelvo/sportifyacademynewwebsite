/**
 * Measures one page view in the browser: active time, section attention, scroll depth, clicks
 * (with rage and dead click detection), sampled mouse movement and Web Vitals.
 *
 * A `page_engagement` snapshot (cumulative totals) is sent when the page is left or hidden, and as a
 * checkpoint when active time first passes 10 s, 60 s and 4 min (ENGAGEMENT.checkpointActiveMs), so
 * closing the whole browser right after the tab loses at most the time since the last checkpoint. Every
 * snapshot of a page view shares its `pv_id`; the dashboard keeps only the one with the highest `seq`, so
 * nothing is counted twice. At most ENGAGEMENT.maxSnapshotsPerView are sent per page view.
 */
import { ENGAGEMENT, deviceFromWidth } from "../constants";
import {
  clickKind,
  clickTarget,
  elementKey,
  elementLabel,
  findSections,
  isFixed,
  isInteractive,
  sectionElementFor,
  sectionKeyFor,
  type SectionRef,
} from "../dom";
import type { ClickPoint, EngagementPayload, TrackingLevel, WebVitals } from "../types";

export interface EngagementOptions {
  path: string;
  level: TrackingLevel;
  mouseTracking: boolean;
  send: (payload: EngagementPayload) => void;
  onClick?: (info: { target: Element; raw: Element; section: string; event: MouseEvent }) => void;
  onError?: (message: string, source: string) => void;
  /** Injected for tests. */
  now?: () => number;
  /** Tests only: accept synthetic (untrusted) click events. */
  acceptSyntheticEvents?: boolean;
  /** Page load time, only for the first page view of a visit (soft navigations have none). */
  loadMs?: () => number | undefined;
}

interface SectionState {
  ms: number;
  clicks: number;
  reached: boolean;
  inView: boolean;
  visiblePx: number;
}

const round = (n: number, digits = 3) => Math.round(n * 10 ** digits) / 10 ** digits;
const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class PageEngagement {
  readonly pvId = uuid();
  private readonly opts: EngagementOptions;
  private readonly now: () => number;
  private readonly startedAt: number;
  private lastTick: number;
  private lastInput: number;
  private activeMs = 0;
  private maxScrollPct = 0;
  private seq = 0;
  private finished = false;
  private nextCheckpoint = 0;
  private lastSnapshotAt = -Infinity;
  private sections: SectionRef[] = [];
  private readonly sectionState = new Map<string, SectionState>();
  private readonly clicks: ClickPoint[] = [];
  private clickCount = 0;
  private rageCount = 0;
  private deadCount = 0;
  private readonly recentClicks: { t: number; x: number; y: number; point: ClickPoint | null }[] = [];
  private readonly mouse = new Map<string, number>();
  private lastMouseSample = 0;
  private jsErrors = 0;
  private readonly errorMessages = new Set<string>();
  private vitals: WebVitals = {};
  private timer: ReturnType<typeof setInterval> | null = null;
  private observer: IntersectionObserver | null = null;
  private domObserver: MutationObserver | null = null;
  private rescanTimer: ReturnType<typeof setTimeout> | null = null;
  private scrollFrame = 0;
  private readonly cleanups: (() => void)[] = [];
  /**
   * The pathname this page view belongs to. On client-side navigation Next.js renders the next page before the
   * tracker ends this page view, so every measurement first checks that the document still shows this page.
   */
  private readonly startPath = typeof window === "undefined" ? "" : window.location.pathname;
  /** Page height and section positions, last measured while the document still showed this page. */
  private geometry: { pageH: number; sections: Map<string, { top: number; h: number }> } = { pageH: 1, sections: new Map() };

  constructor(opts: EngagementOptions) {
    this.opts = opts;
    this.now = opts.now ?? (() => performance.now());
    this.startedAt = this.now();
    this.lastTick = this.startedAt;
    this.lastInput = this.startedAt;
  }

  start(): void {
    this.scanSections();
    this.updateScroll();
    this.measure();
    this.timer = setInterval(() => this.tick(true), ENGAGEMENT.tickMs);

    const onInput = () => {
      this.lastInput = this.now();
    };
    const onScroll = () => {
      onInput();
      if (this.scrollFrame) return;
      this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = 0;
        this.updateScroll();
      });
    };
    const onPointerMove = (event: PointerEvent) => {
      onInput();
      if (event.pointerType === "mouse") this.sampleMouse(event);
    };
    const onClick = (event: MouseEvent) => this.recordClick(event);
    const onVisibility = () => {
      this.tick();
      if (document.visibilityState === "hidden") this.snapshot(false, "hidden");
      else {
        this.lastTick = this.now();
        this.lastInput = this.now();
      }
    };
    const onError = (event: ErrorEvent) => this.recordError(event.message, event.filename);
    const onRejection = (event: PromiseRejectionEvent) =>
      this.recordError(event.reason instanceof Error ? event.reason.message : String(event.reason), "promise");

    const add = <K extends keyof (WindowEventMap & DocumentEventMap)>(
      target: Window | Document,
      type: K,
      fn: (e: (WindowEventMap & DocumentEventMap)[K]) => void,
      capture = false,
    ) => {
      const listener = fn as EventListener;
      target.addEventListener(type, listener, { passive: true, capture });
      this.cleanups.push(() => target.removeEventListener(type, listener, { capture }));
    };
    add(window, "scroll", onScroll);
    add(window, "resize", onScroll);
    add(window, "pointermove", onPointerMove);
    add(window, "pointerdown", onInput);
    add(window, "keydown", onInput);
    add(window, "touchstart", onInput);
    add(window, "wheel", onInput);
    add(document, "click", onClick, true);
    add(document, "visibilitychange", onVisibility);
    add(window, "error", onError);
    add(window, "unhandledrejection", onRejection);

    // Sections can render late (client components, lazy content). Rescan when the main content changes.
    const main = document.querySelector("main") ?? document.body;
    this.domObserver = new MutationObserver(() => {
      if (this.rescanTimer || !this.onOwnPage()) return;
      this.rescanTimer = setTimeout(() => {
        this.rescanTimer = null;
        if (!this.onOwnPage()) return;
        this.scanSections();
      }, 500);
    });
    this.domObserver.observe(main, { childList: true, subtree: true });
  }

  addVital(name: string, value: number): void {
    const key = name.toLowerCase() as keyof WebVitals;
    if (["lcp", "inp", "cls", "fcp", "ttfb"].includes(key) && Number.isFinite(value)) {
      this.vitals[key] = key === "cls" ? round(value, 4) : Math.round(value);
    }
  }

  /** Ends the page view: sends the final snapshot and removes every listener. */
  finish(): void {
    if (this.finished) return;
    this.tick();
    this.snapshot(true);
    this.teardown();
  }

  teardown(): void {
    this.finished = true;
    if (this.timer) clearInterval(this.timer);
    if (this.rescanTimer) clearTimeout(this.rescanTimer);
    if (this.scrollFrame) cancelAnimationFrame(this.scrollFrame);
    this.observer?.disconnect();
    this.domObserver?.disconnect();
    this.cleanups.forEach((fn) => fn());
    this.cleanups.length = 0;
  }

  /** Builds and sends the current totals. Returns the payload (for tests). The final one is never capped. */
  snapshot(final: boolean, trigger: EngagementPayload["trigger"] = final ? "final" : "hidden"): EngagementPayload | null {
    if (this.finished) return null;
    if (!final && this.seq >= ENGAGEMENT.maxSnapshotsPerView - 1) return null;
    this.seq += 1;
    this.lastSnapshotAt = this.now();
    const payload = this.buildPayload(final, trigger);
    this.opts.send(payload);
    return payload;
  }

  /** Sends a checkpoint when active time has passed the next threshold (skipping thresholds already passed). */
  private maybeCheckpoint(): void {
    const thresholds = ENGAGEMENT.checkpointActiveMs;
    if (this.nextCheckpoint >= thresholds.length || this.activeMs < thresholds[this.nextCheckpoint]) return;
    if (this.now() - this.lastSnapshotAt < ENGAGEMENT.checkpointMinGapMs) return;
    while (this.nextCheckpoint < thresholds.length && this.activeMs >= thresholds[this.nextCheckpoint]) this.nextCheckpoint += 1;
    this.snapshot(false, "checkpoint");
  }

  buildPayload(final: boolean, trigger: EngagementPayload["trigger"] = final ? "final" : "hidden"): EngagementPayload {
    this.measure();
    const pageH = this.geometry.pageH;
    let lastSection = "";
    let bestVisible = 0;
    const sections = this.sections.map(({ key }) => {
      const state = this.stateFor(key);
      const geo = this.geometry.sections.get(key) ?? { top: 0, h: 0 };
      if (state.visiblePx > bestVisible) {
        bestVisible = state.visiblePx;
        lastSection = key;
      }
      return {
        id: key,
        ms: Math.round(state.ms),
        c: state.clicks,
        r: (state.reached ? 1 : 0) as 0 | 1,
        top: geo.top,
        h: geo.h,
      };
    });
    return {
      pv_id: this.pvId,
      seq: this.seq,
      final,
      trigger,
      path: this.opts.path,
      device_type: deviceFromWidth(window.innerWidth),
      viewport_w: window.innerWidth,
      viewport_h: window.innerHeight,
      page_h: pageH,
      active_ms: Math.round(this.activeMs),
      total_ms: Math.round(this.now() - this.startedAt),
      max_scroll_pct: Math.round(this.maxScrollPct),
      sections,
      last_section: lastSection,
      clicks: this.clicks.slice(),
      click_count: this.clickCount,
      rage_count: this.rageCount,
      dead_count: this.deadCount,
      mouse: Array.from(this.mouse, ([cell, count]) => `${cell}|${count}`),
      js_errors: this.jsErrors,
      load_ms: this.opts.loadMs?.(),
      tracking_level: this.opts.level,
      ...this.vitals,
    };
  }

  private stateFor(key: string): SectionState {
    let state = this.sectionState.get(key);
    if (!state) {
      state = { ms: 0, clicks: 0, reached: false, inView: false, visiblePx: 0 };
      this.sectionState.set(key, state);
    }
    return state;
  }

  private scanSections(): void {
    const found = findSections(document);
    const same = found.length === this.sections.length && found.every((s, i) => s.el === this.sections[i]?.el);
    if (same) return;
    this.observer?.disconnect();
    this.sections = found;
    if (typeof IntersectionObserver === "undefined") return;
    const keyByEl = new Map(found.map((s) => [s.el, s.key]));
    const thresholds = Array.from({ length: 21 }, (_, i) => i / 20);
    this.observer = new IntersectionObserver(
      (entries) => {
        this.tick(); // Credit time to the old visibility state before changing it.
        for (const entry of entries) {
          const key = keyByEl.get(entry.target);
          if (!key) continue;
          const state = this.stateFor(key);
          const viewportH = entry.rootBounds?.height || window.innerHeight || 1;
          const visiblePx = entry.isIntersecting ? entry.intersectionRect.height : 0;
          state.visiblePx = visiblePx;
          state.inView =
            entry.isIntersecting &&
            (entry.intersectionRatio >= ENGAGEMENT.sectionVisibleRatio || visiblePx / viewportH >= ENGAGEMENT.sectionViewportRatio);
          if (state.inView) state.reached = true;
        }
      },
      { threshold: thresholds },
    );
    for (const { el } of found) this.observer.observe(el);
  }

  /**
   * Adds the time since the last tick to active time and to every section in view, if the visitor is active.
   * Only the regular timer may send a checkpoint (not the ticks right before a hidden or final snapshot).
   */
  tick(allowCheckpoint = false): void {
    const now = this.now();
    const elapsed = Math.min(now - this.lastTick, ENGAGEMENT.tickMs * 2);
    this.lastTick = now;
    if (elapsed <= 0 || this.finished) return;
    this.measure();
    if (document.visibilityState !== "visible") return;
    if (now - this.lastInput > ENGAGEMENT.inactivityMs) return;
    this.activeMs += elapsed;
    for (const state of this.sectionState.values()) if (state.inView) state.ms += elapsed;
    if (allowCheckpoint && this.onOwnPage()) this.maybeCheckpoint();
  }

  /** False once the document shows another page (client-side navigation in progress). */
  private onOwnPage(): boolean {
    return window.location.pathname === this.startPath;
  }

  /** Records page height and section positions while this page is still shown. */
  private measure(): void {
    if (!this.onOwnPage()) return;
    const pageH = Math.max(document.documentElement.scrollHeight, 1);
    const scrollY = window.scrollY;
    const sections = new Map<string, { top: number; h: number }>();
    for (const { key, el } of this.sections) {
      if (!el.isConnected) {
        const previous = this.geometry.sections.get(key);
        if (previous) sections.set(key, previous);
        continue;
      }
      const rect = el.getBoundingClientRect();
      sections.set(key, { top: round(clamp01((rect.top + scrollY) / pageH)), h: round(clamp01(rect.height / pageH)) });
    }
    this.geometry = { pageH, sections };
  }

  private updateScroll(): void {
    // The next page's DOM can be in place before this page view ends; its height must not count for this page.
    if (!this.onOwnPage()) return;
    const doc = document.documentElement;
    const height = Math.max(doc.scrollHeight, 1);
    const pct = Math.min(100, ((window.scrollY + window.innerHeight) / height) * 100);
    if (pct > this.maxScrollPct) this.maxScrollPct = pct;
  }

  private sampleMouse(event: PointerEvent): void {
    if (!this.opts.mouseTracking || this.opts.level !== "full") return;
    const now = this.now();
    if (now - this.lastMouseSample < ENGAGEMENT.mouseSampleMs) return;
    this.lastMouseSample = now;
    for (const { key, el } of this.sections) {
      const rect = el.getBoundingClientRect();
      if (event.clientY < rect.top || event.clientY > rect.bottom || rect.height <= 0 || rect.width <= 0) continue;
      const col = Math.min(ENGAGEMENT.mouseGrid - 1, Math.floor(((event.clientX - rect.left) / rect.width) * ENGAGEMENT.mouseGrid));
      const row = Math.min(ENGAGEMENT.mouseGrid - 1, Math.floor(((event.clientY - rect.top) / rect.height) * ENGAGEMENT.mouseGrid));
      if (col < 0 || row < 0) return;
      const cell = `${key}|${col}|${row}`;
      if (!this.mouse.has(cell) && this.mouse.size >= ENGAGEMENT.maxMouseCellsPerView) return;
      this.mouse.set(cell, (this.mouse.get(cell) ?? 0) + 1);
      return;
    }
  }

  private recordClick(event: MouseEvent): void {
    if ((!event.isTrusted && !this.opts.acceptSyntheticEvents) || this.finished) return;
    const raw = event.target instanceof Element ? event.target : null;
    if (!raw) return;
    this.lastInput = this.now();
    this.clickCount += 1;
    const target = clickTarget(raw);
    const section = sectionKeyFor(target, this.sections);
    if (section && section !== "header") this.stateFor(section).clicks += 1;
    this.opts.onClick?.({ target, raw, section, event });

    const root = section ? sectionElementFor(document, section, this.sections) : document.body;
    const doc = document.documentElement;
    const pageW = Math.max(doc.scrollWidth, 1);
    const pageH = Math.max(doc.scrollHeight, 1);
    const elRect = target.getBoundingClientRect();
    const rootRect = root?.getBoundingClientRect();
    const fixed = isFixed(target);
    const interactive = isInteractive(target);
    const point: ClickPoint = {
      s: section,
      e: elementKey(target, root),
      ex: round(clamp01((event.clientX - elRect.left) / (elRect.width || 1)), 2),
      ey: round(clamp01((event.clientY - elRect.top) / (elRect.height || 1)), 2),
      sx: rootRect ? round(clamp01((event.clientX - rootRect.left) / (rootRect.width || 1))) : 0,
      sy: rootRect ? round(clamp01((event.clientY - rootRect.top) / (rootRect.height || 1))) : 0,
      px: round(clamp01((event.clientX + window.scrollX) / pageW)),
      py: round(clamp01((event.clientY + (fixed ? 0 : window.scrollY)) / pageH), 4),
      k: clickKind(target, raw),
      i: interactive ? 1 : 0,
      d: 0,
      r: 0,
      f: fixed ? 1 : 0,
      l: elementLabel(target),
    };
    const stored = this.clicks.length < ENGAGEMENT.maxClicksPerView ? point : null;
    if (stored) this.clicks.push(stored);
    this.detectRage(event.clientX, event.clientY, stored);
    if (interactive && stored && point.k !== "form") this.watchForResponse(target, root, stored);
  }

  private detectRage(x: number, y: number, point: ClickPoint | null): void {
    const now = this.now();
    while (this.recentClicks.length && now - this.recentClicks[0].t > ENGAGEMENT.rageWindowMs) this.recentClicks.shift();
    this.recentClicks.push({ t: now, x, y, point });
    const near = this.recentClicks.filter((c) => Math.hypot(c.x - x, c.y - y) <= ENGAGEMENT.rageRadiusPx);
    if (near.length < ENGAGEMENT.rageClicks) return;
    const alreadyRage = near.slice(0, -1).some((c) => c.point?.r === 1);
    for (const c of near) if (c.point) c.point.r = 1;
    if (!alreadyRage) this.rageCount += 1;
  }

  /**
   * Watches for any observable response to a click on an interactive element: DOM changes in the
   * section, header or body, a route or hash change, scrolling, or a focus change. None in 1s = dead click.
   * Links that open a new tab or another app (mailto:, tel:, WhatsApp) cannot be observed and are skipped.
   */
  private watchForResponse(target: Element, root: Element | null, point: ClickPoint): void {
    if (target.matches("a[target=_blank], a[href^='mailto:'], a[href^='tel:'], a[download]")) return;
    if (target instanceof HTMLAnchorElement && target.href && !target.href.startsWith(window.location.origin)) return;
    if (typeof MutationObserver === "undefined") return;
    const startUrl = window.location.href;
    const startScroll = window.scrollY;
    const startFocus = document.activeElement;
    let responded = false;
    const observer = new MutationObserver(() => {
      responded = true;
    });
    const watchRoots = new Set<Node>([root ?? document.body, document.querySelector("header") ?? document.body]);
    for (const node of watchRoots) observer.observe(node, { childList: true, subtree: true, attributes: true, characterData: true });
    observer.observe(document.body, { childList: true });
    observer.observe(document.documentElement, { attributes: true });
    setTimeout(() => {
      observer.disconnect();
      if (this.finished) return;
      const changed =
        responded ||
        window.location.href !== startUrl ||
        Math.abs(window.scrollY - startScroll) > 2 ||
        (document.activeElement !== startFocus && document.activeElement !== target) ||
        !!document.querySelector("dialog[open]");
      if (!changed) {
        point.d = 1;
        this.deadCount += 1;
      }
    }, ENGAGEMENT.deadClickWaitMs);
  }

  private recordError(message: string, source: string): void {
    this.jsErrors += 1;
    const short = (message || "Unknown error").slice(0, 200);
    if (this.errorMessages.has(short) || this.errorMessages.size >= ENGAGEMENT.maxJsErrorsPerView) return;
    this.errorMessages.add(short);
    let file = "";
    try {
      file = source && source !== "promise" ? new URL(source).pathname.slice(0, 120) : source;
    } catch {
      file = "";
    }
    this.opts.onError?.(short, file);
  }
}
