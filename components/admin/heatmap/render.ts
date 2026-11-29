/**
 * Draws heatmaps inside the same-origin preview iframe. Positions are resolved against the live page in
 * this order: the recorded element (stable key), then its section, then the page as a whole, so layouts
 * that reflow at different widths still line up. Fixed elements (header, WhatsApp button) are drawn on a
 * separate fixed layer so they stay with the element while the preview scrolls.
 */
import type { HeatmapData, HeatmapType, HeatPoint, HeatSection } from "@/lib/analytics/aggregate/heatmap";
import { findSections, isFixed, resolveElement, sectionElementFor, type SectionRef } from "@/lib/analytics/dom";

const ROOT_ID = "sa-heatmap-root";
const MAX_CANVAS_PIXELS = 40_000_000;

/** Blue (low) → green → yellow → orange → red (high). */
const STOPS: [number, [number, number, number]][] = [
  [0, [37, 99, 235]],
  [0.3, [16, 185, 129]],
  [0.55, [250, 204, 21]],
  [0.78, [249, 115, 22]],
  [1, [220, 38, 38]],
];

export function heatColor(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < STOPS.length; i += 1) {
    const [p1, c1] = STOPS[i];
    const [p0, c0] = STOPS[i - 1];
    if (x <= p1) {
      const f = (x - p0) / (p1 - p0);
      return [0, 1, 2].map((k) => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

export const GRADIENT_CSS = `linear-gradient(90deg, ${STOPS.map(([p, c]) => `rgb(${c.join(",")}) ${p * 100}%`).join(", ")})`;

export interface Hotspot {
  /** Doc (or viewport, when fixed) rectangle. */
  rect: { x: number; y: number; w: number; h: number };
  fixed: boolean;
  title: string;
  lines: string[];
}

export interface RenderOptions {
  type: HeatmapType;
  opacity: number;
  hiddenKinds: Set<string>;
  highlight?: { s: string; e: string } | null;
}

export interface RenderResult {
  hotspots: Hotspot[];
  resolved: number;
  fallback: number;
  docHeight: number;
}

function ensureRoot(doc: Document): { root: HTMLDivElement; fixedRoot: HTMLDivElement } {
  let root = doc.getElementById(ROOT_ID) as HTMLDivElement | null;
  let fixedRoot = doc.getElementById(`${ROOT_ID}-fixed`) as HTMLDivElement | null;
  if (!root) {
    const style = doc.createElement("style");
    // Reveal-on-scroll transitions finish instantly so positions are stable. Animations are left alone: the homepage
    // intro uses scroll-driven animations, which break if their duration is overridden.
    style.textContent = `*,*::before,*::after{transition:none!important;scroll-behavior:auto!important}
      #${ROOT_ID},#${ROOT_ID}-fixed{pointer-events:none;z-index:2147483646}
      #${ROOT_ID} .sa-label,#${ROOT_ID}-fixed .sa-label{position:absolute;font:600 12px/1.3 system-ui,sans-serif;color:#fff;background:rgba(10,31,51,.88);padding:4px 8px;border-radius:6px;white-space:nowrap;max-width:min(360px,calc(100vw - 16px));overflow:hidden;text-overflow:ellipsis;box-sizing:border-box}`;
    doc.head.appendChild(style);
    root = doc.createElement("div");
    root.id = ROOT_ID;
    root.style.cssText = "position:absolute;left:0;top:0;";
    doc.body.appendChild(root);
    fixedRoot = doc.createElement("div");
    fixedRoot.id = `${ROOT_ID}-fixed`;
    fixedRoot.style.cssText = "position:fixed;left:0;top:0;right:0;bottom:0;";
    doc.body.appendChild(fixedRoot);
  }
  return { root, fixedRoot: fixedRoot! };
}

function docRect(el: Element, win: Window) {
  const r = el.getBoundingClientRect();
  return { x: r.left + win.scrollX, y: r.top + win.scrollY, w: r.width, h: r.height };
}

interface Placed {
  x: number;
  y: number;
  w: number;
  fixed: boolean;
  exact: boolean;
}

function placePoint(doc: Document, win: Window, sections: SectionRef[], p: HeatPoint, docW: number, docH: number, cache: Map<string, Element | null>): Placed {
  const sectionEl = p.s ? sectionElementFor(doc, p.s, sections) : doc.body;
  const cacheKey = `${p.s}|${p.e}`;
  let el = cache.get(cacheKey);
  if (el === undefined) {
    el = sectionEl ? resolveElement(doc, sectionEl, p.e) : null;
    cache.set(cacheKey, el);
  }
  if (el && el !== doc.body) {
    const fixed = isFixed(el, win);
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      const x = r.left + p.ex * r.width + (fixed ? 0 : win.scrollX);
      const y = r.top + p.ey * r.height + (fixed ? 0 : win.scrollY);
      return { x, y, w: p.w, fixed, exact: true };
    }
  }
  if (sectionEl && sectionEl !== doc.body) {
    const r = docRect(sectionEl, win);
    return { x: r.x + p.sx * r.w, y: r.y + p.sy * r.h, w: p.w, fixed: false, exact: false };
  }
  return { x: p.px * docW, y: p.py * docH, w: p.w, fixed: p.f === 1, exact: false };
}

function makeCanvas(parent: HTMLElement, width: number, height: number): CanvasRenderingContext2D | null {
  const scale = Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height)));
  const canvas = parent.ownerDocument.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(width * scale));
  canvas.height = Math.max(1, Math.floor(height * scale));
  canvas.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px;`;
  parent.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  ctx?.scale(scale, scale);
  return ctx;
}

/** Classic heatmap: grey-scale alpha blobs, then colourised through the gradient. */
function drawHeat(ctx: CanvasRenderingContext2D, points: { x: number; y: number; w: number }[], radius: number, opacity: number) {
  if (!points.length) return;
  const max = Math.max(...points.map((p) => p.w));
  ctx.globalCompositeOperation = "source-over";
  for (const p of points) {
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, radius);
    const a = Math.max(0.08, p.w / max);
    g.addColorStop(0, `rgba(0,0,0,${a})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(p.x - radius, p.y - radius, radius * 2, radius * 2);
  }
  const { width, height } = ctx.canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const alpha = d[i + 3] / 255;
    if (alpha < 0.02) continue;
    const [r, g2, b] = heatColor(alpha);
    d[i] = r;
    d[i + 1] = g2;
    d[i + 2] = b;
    d[i + 3] = Math.round(Math.min(1, alpha * 1.6 + 0.15) * 255 * opacity);
  }
  ctx.putImageData(image, 0, 0);
}

function label(parent: HTMLElement, text: string, x: number, y: number) {
  const el = parent.ownerDocument.createElement("div");
  el.className = "sa-label";
  el.textContent = text;
  el.style.left = `${Math.max(0, x)}px`;
  el.style.top = `${y}px`;
  parent.appendChild(el);
  // Keep the label inside the page width, so it never widens the previewed page.
  const maxLeft = parent.ownerDocument.documentElement.clientWidth - el.offsetWidth - 8;
  if (x > maxLeft) el.style.left = `${Math.max(0, maxLeft)}px`;
}

function pct(v: number) {
  return `${Math.round(v * 100)}%`;
}

function sectionBox(parent: HTMLElement, r: { x: number; y: number; w: number; h: number }, t: number, opacity: number, text: string) {
  const [cr, cg, cb] = heatColor(t);
  const box = parent.ownerDocument.createElement("div");
  // Sections wider than the page (carousel tracks clipped by overflow) are drawn only within the page width,
  // so the overlay never widens the previewed page.
  const pageW = parent.ownerDocument.documentElement.clientWidth;
  const left = Math.max(0, r.x);
  const width = Math.max(0, Math.min(r.x + r.w, pageW) - left);
  box.style.cssText = `position:absolute;left:${left}px;top:${r.y}px;width:${width}px;height:${r.h}px;background:rgba(${cr},${cg},${cb},${0.15 + 0.5 * t * opacity});outline:2px solid rgba(${cr},${cg},${cb},${0.9 * opacity});outline-offset:-2px;`;
  parent.appendChild(box);
  label(parent, text, left + 12, r.y + 12);
}

export function clearHeatmap(doc: Document) {
  doc.getElementById(ROOT_ID)?.replaceChildren();
  doc.getElementById(`${ROOT_ID}-fixed`)?.replaceChildren();
}

export function renderHeatmap(iframe: HTMLIFrameElement, data: HeatmapData, options: RenderOptions): RenderResult | null {
  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win || !doc.body) return null;
  const { root, fixedRoot } = ensureRoot(doc);
  root.replaceChildren();
  fixedRoot.replaceChildren();
  // Measure the page itself: the overlay keeps its previous size until reset, which would feed back into scrollWidth.
  root.style.width = "0px";
  root.style.height = "0px";
  const docW = doc.documentElement.scrollWidth;
  const docH = doc.documentElement.scrollHeight;
  root.style.width = `${docW}px`;
  root.style.height = `${docH}px`;
  const sections = findSections(doc);
  const secById = new Map<string, HeatSection>(data.sections.map((s) => [s.id, s]));
  const hotspots: Hotspot[] = [];
  let resolved = 0;
  let fallback = 0;
  const { type, opacity } = options;

  if (type === "click" || type === "dead" || type === "rage" || type === "movement") {
    const cache = new Map<string, Element | null>();
    let raw: HeatPoint[];
    if (type === "movement") {
      raw = data.movement.map((m) => ({ s: m.s, e: "", ex: 0.5, ey: 0.5, sx: (m.col + 0.5) / 10, sy: (m.row + 0.5) / 10, px: 0, py: 0, f: 0, k: "move", w: m.w }));
    } else {
      raw = data.points[type].filter((p) => !options.hiddenKinds.has(p.k));
    }
    const placed = raw.map((p) => (type === "movement" ? placeMovement(doc, win, sections, p) : placePoint(doc, win, sections, p, docW, docH, cache)));
    for (const p of placed) {
      if (p.exact) resolved += 1;
      else fallback += 1;
    }
    const docCtx = makeCanvas(root, docW, docH);
    const fixedCtx = makeCanvas(fixedRoot, win.innerWidth, win.innerHeight);
    const radius = type === "movement" ? Math.max(30, docW / 22) : type === "click" ? 22 : 26;
    if (docCtx) drawHeat(docCtx, placed.filter((p) => !p.fixed), radius, opacity);
    if (fixedCtx) drawHeat(fixedCtx, placed.filter((p) => p.fixed), radius, opacity);

    // Hover targets: every clicked element with its statistics.
    if (type !== "movement") {
      const total = data.elements.reduce((a, e) => a + e.clicks, 0) || 1;
      for (const el of data.elements) {
        if (type === "dead" && !el.dead) continue;
        if (type === "rage" && !el.rage) continue;
        const sectionEl = el.s ? sectionElementFor(doc, el.s, sections) : doc.body;
        const node = sectionEl ? resolveElement(doc, sectionEl, el.e) : null;
        if (!node || node === doc.body) continue;
        const fixed = isFixed(node, win);
        const r = node.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        hotspots.push({
          rect: { x: r.left + (fixed ? 0 : win.scrollX), y: r.top + (fixed ? 0 : win.scrollY), w: r.width, h: r.height },
          fixed,
          title: el.label || `${el.kind} element`,
          lines: [
            `${el.clicks} clicks (${pct(el.clicks / total)} of all clicks)`,
            `Section: ${el.s || "page"} · ${el.interactive ? el.kind : "not interactive"}`,
            ...(el.dead ? [`${el.dead} dead clicks (no response within 1 s)`] : []),
            ...(el.rage ? [`${el.rage} rage clicks`] : []),
          ],
        });
        if (options.highlight && options.highlight.s === el.s && options.highlight.e === el.e) {
          const box = doc.createElement("div");
          const h = hotspots[hotspots.length - 1].rect;
          box.style.cssText = `position:absolute;left:${h.x - 4}px;top:${h.y - 4}px;width:${h.w + 8}px;height:${h.h + 8}px;border:3px solid #00dafa;border-radius:8px;box-shadow:0 0 0 9999px rgba(10,31,51,.25);`;
          (fixed ? fixedRoot : root).appendChild(box);
          if (!fixed) win.scrollTo({ top: Math.max(0, h.y - win.innerHeight / 3) });
        }
      }
    }
  } else {
    const maxAvg = Math.max(0.001, ...data.sections.map((s) => s.avgActiveSec));
    const maxExit = Math.max(0.001, ...data.sections.map((s) => s.exitShare));
    for (const ref of sections) {
      const s = secById.get(ref.key);
      const r = docRect(ref.el, win);
      if (!s || r.h <= 0) continue;
      resolved += 1;
      if (type === "attention") {
        sectionBox(root, r, s.avgActiveSec / maxAvg, opacity, `${s.avgActiveSec.toFixed(1)} s avg · ${pct(s.attentionShare)} of attention · ${pct(s.reachRate)} reached`);
      } else if (type === "exit") {
        sectionBox(root, r, s.exitShare / maxExit, opacity, `${pct(s.exitShare)} of page exits · ${pct(s.sessionEndShare)} of visit endings`);
      } else if (type === "scroll") {
        label(root, `${pct(s.reachRate)} reached "${ref.key}"`, r.x + r.w - 260, r.y + 12);
      }
      hotspots.push({
        rect: r,
        fixed: false,
        title: `Section: ${ref.key}`,
        lines: [
          `Reached by ${pct(s.reachRate)} of page views (${s.reached})`,
          `Avg active viewing ${s.avgActiveSec.toFixed(1)} s (${pct(s.attentionShare)} of attention)`,
          `${s.clicks} clicks`,
          `${pct(s.exitShare)} of page exits · ${pct(s.sessionEndShare)} of visit endings`,
        ],
      });
    }
    fallback = data.sections.filter((s) => !sections.some((ref) => ref.key === s.id)).length;
    if (type === "scroll") drawScroll(root, data, docW, docH, win.innerHeight, opacity);
  }
  return { hotspots, resolved, fallback, docHeight: docH };
}

function placeMovement(doc: Document, win: Window, sections: SectionRef[], p: HeatPoint): Placed {
  const el = sectionElementFor(doc, p.s, sections);
  if (!el) return { x: 0, y: -9999, w: 0, fixed: false, exact: false };
  const r = docRect(el, win);
  return { x: r.x + p.sx * r.w, y: r.y + p.sy * r.h, w: p.w, fixed: false, exact: true };
}

/** Bands coloured by the share of page views that scrolled at least that far, plus 25/50/75/100% markers. */
function drawScroll(root: HTMLElement, data: HeatmapData, docW: number, docH: number, viewportH: number, opacity: number) {
  const doc = root.ownerDocument;
  const reach = data.scroll.reach;
  const band = docH / (reach.length - 1);
  for (let i = 0; i < reach.length - 1; i += 1) {
    const share = reach[i + 1].share;
    const [r, g, b] = heatColor(share);
    const div = doc.createElement("div");
    div.style.cssText = `position:absolute;left:0;top:${i * band}px;width:${docW}px;height:${band + 1}px;background:rgba(${r},${g},${b},${0.42 * opacity});`;
    root.appendChild(div);
  }
  for (const m of data.scroll.milestones) {
    const y = Math.min(docH - 2, (m.depth / 100) * docH);
    const line = doc.createElement("div");
    line.style.cssText = `position:absolute;left:0;top:${y}px;width:${docW}px;border-top:2px dashed rgba(10,31,51,.8);`;
    root.appendChild(line);
    label(root, `${pct(m.share)} reached ${m.depth}% of the page`, 12, Math.max(0, y - 28));
  }
  const fold = doc.createElement("div");
  fold.style.cssText = `position:absolute;left:0;top:${viewportH}px;width:${docW}px;border-top:2px solid #00dafa;`;
  root.appendChild(fold);
  label(root, "Preview fold (first screen)", docW - 230, viewportH + 6);
  const avgY = (data.scroll.avgMaxScroll / 100) * docH;
  const avg = doc.createElement("div");
  avg.style.cssText = `position:absolute;left:0;top:${avgY}px;width:${docW}px;border-top:3px solid #fff;box-shadow:0 0 0 1px #0a1f33;`;
  root.appendChild(avg);
  label(root, `Average deepest point: ${Math.round(data.scroll.avgMaxScroll)}%`, docW / 2 - 120, avgY + 6);
}
