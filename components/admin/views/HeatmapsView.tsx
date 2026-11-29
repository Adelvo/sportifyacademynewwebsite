"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HeatmapData, HeatmapType } from "@/lib/analytics/aggregate/heatmap";
import { DEVICE_PREVIEW_HEIGHT, DEVICE_PREVIEW_WIDTH, PREVIEW_PARAM, type DeviceType } from "@/lib/analytics/constants";
import { BarList } from "../charts/charts";
import { fmtNum, fmtPct, labelSection } from "../format";
import { GRADIENT_CSS, renderHeatmap, type Hotspot } from "../heatmap/render";
import { Badge, Card, DataNotes, EmptyState, ErrorState, LoadingState, Notice, PageTitle, Segmented } from "../ui";
import { useFilters, useReport } from "../useReport";

const TYPES: { value: HeatmapType; label: string; help: string }[] = [
  { value: "click", label: "Clicks", help: "Where visitors click or tap, on any element." },
  { value: "scroll", label: "Scroll", help: "How far down the page visitors scroll. Each band shows the share of page views that reached it." },
  { value: "attention", label: "Attention", help: "Average active viewing time per section: tab visible, section at least half visible, visitor active. This is not eye tracking." },
  { value: "movement", label: "Mouse movement", help: "Sampled mouse positions (desktop only), aggregated per section grid cell. Movement is not the same as attention." },
  { value: "dead", label: "Dead clicks", help: "Clicks on interactive-looking elements that produced no observable response within 1 second." },
  { value: "rage", label: "Rage clicks", help: "3 or more clicks within 1 second in the same spot." },
  { value: "exit", label: "Exits", help: "The section most in view when the page view ended. This is where visitors were, not why they left." },
];

const KINDS = [
  { value: "button", label: "Buttons" },
  { value: "nav", label: "Navigation" },
  { value: "link", label: "Links" },
  { value: "image", label: "Images" },
  { value: "form", label: "Form fields" },
  { value: "other", label: "Other interactive" },
  { value: "non-interactive", label: "Non-interactive" },
];

interface PageList {
  pages: { path: string; views: number }[];
}

type Data = HeatmapData & { notes: { truncated: boolean; rowLimit: number } };

export function HeatmapsView() {
  const { get, set } = useFilters();
  const pages = useReport<PageList>("page-list");
  const path = get("path") ?? "/";
  const device = (["desktop", "tablet", "mobile"].includes(get("hdevice") ?? "") ? get("hdevice") : "desktop") as DeviceType;
  const type = (TYPES.some((t) => t.value === get("type")) ? get("type") : "click") as HeatmapType;
  const r = useReport<Data>("heatmap", { path, device });
  const [opacity, setOpacity] = useState(0.75);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [highlight, setHighlight] = useState<{ s: string; e: string } | null>(null);
  const frameKey = `${path}|${device}`;
  // Preview state belongs to one iframe; it resets automatically when the page or device changes.
  const [tipState, setTipState] = useState<{ key: string; x: number; y: number; spot: Hotspot } | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [stats, setStats] = useState<{ resolved: number; fallback: number } | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null);
  const loaded = loadedKey === frameKey;
  const tip = tipState?.key === frameKey ? tipState : null;
  const frameError = errorState?.key === frameKey ? errorState.message : null;
  const setFrameError = (message: string) => setErrorState({ key: frameKey, message });
  const [scale, setScale] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const hotspotsRef = useRef<Hotspot[]>([]);
  const width = DEVICE_PREVIEW_WIDTH[device];
  const height = DEVICE_PREVIEW_HEIGHT[device];

  // Fit the device-width preview into the available space. The container appears only once data has loaded,
  // so it is tracked with a callback ref.
  useEffect(() => {
    if (!wrapEl) return;
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1, entry.contentRect.width / width)));
    ro.observe(wrapEl);
    return () => ro.disconnect();
  }, [wrapEl, width]);

  const draw = useCallback(() => {
    const frame = frameRef.current;
    if (!frame || !loaded || !r.data) return;
    try {
      const result = renderHeatmap(frame, r.data, { type, opacity, hiddenKinds: hidden, highlight });
      if (!result) return;
      hotspotsRef.current = result.hotspots;
      setStats({ resolved: result.resolved, fallback: result.fallback });
    } catch (err) {
      setErrorState({ key: frameKey, message: `The preview could not be drawn: ${(err as Error).message}` });
    }
  }, [loaded, r.data, type, opacity, hidden, highlight, frameKey]);

  useEffect(() => {
    draw();
  }, [draw]);

  // Redraw when the page inside the preview changes size (fonts, images, lazy content).
  useEffect(() => {
    const doc = frameRef.current?.contentDocument;
    if (!loaded || !doc?.body) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastH = doc.documentElement.scrollHeight;
    const ro = new ResizeObserver(() => {
      const h = doc.documentElement.scrollHeight;
      if (Math.abs(h - lastH) < 4) return;
      lastH = h;
      if (timer) clearTimeout(timer);
      timer = setTimeout(draw, 250);
    });
    ro.observe(doc.body);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [loaded, draw]);

  const onFrameLoad = () => {
    const frame = frameRef.current;
    const doc = frame?.contentDocument;
    const win = frame?.contentWindow;
    if (!doc || !win) {
      setFrameError("The page could not be opened for preview.");
      return;
    }
    // Block navigation inside the preview and track the pointer for tooltips.
    doc.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
      true,
    );
    doc.addEventListener("mousemove", (event) => {
      const x = event.clientX;
      const y = event.clientY;
      const docX = x + win.scrollX;
      const docY = y + win.scrollY;
      let best: Hotspot | null = null;
      for (const spot of hotspotsRef.current) {
        const px = spot.fixed ? x : docX;
        const py = spot.fixed ? y : docY;
        const { rect } = spot;
        if (px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h) {
          if (!best || rect.w * rect.h < best.rect.w * best.rect.h) best = spot;
        }
      }
      setTipState(best ? { key: frameKey, x, y, spot: best } : null);
    });
    doc.addEventListener("mouseleave", () => setTipState(null));
    setLoadedKey(frameKey);
  };

  const toggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) await document.exitFullscreen();
    else await el.requestFullscreen().catch(() => setFullscreen((v) => !v));
  };
  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const typeInfo = TYPES.find((t) => t.value === type)!;
  const d = r.data;
  const interactions = d ? (type === "movement" ? d.totals.movementSamples : type === "dead" ? d.totals.dead : type === "rage" ? d.totals.rage : type === "exit" ? d.totals.exits : d.totals.clicks) : 0;

  return (
    <>
      <PageTitle title="Heatmaps" description="Aggregated visitor behaviour drawn over a live preview of the page. Positions are matched to page elements, so they stay accurate across layout changes." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-ink-soft">
          Page
          <select value={path} onChange={(e) => set({ path: e.target.value })} className="mt-1 block h-9 min-w-48 rounded-lg border border-line bg-white px-2 text-sm font-semibold text-midnight">
            {(pages.data?.pages ?? [{ path, views: 0 }]).map((p) => (
              <option key={p.path} value={p.path}>
                {p.path} {p.views ? `(${fmtNum(p.views)} views)` : ""}
              </option>
            ))}
          </select>
        </label>
        <div className="text-xs font-semibold text-ink-soft">
          Device
          <div className="mt-1">
            <Segmented label="Preview device" value={device} onChange={(v) => set({ hdevice: v })} options={[{ value: "desktop", label: "Desktop" }, { value: "tablet", label: "Tablet" }, { value: "mobile", label: "Mobile" }]} />
          </div>
        </div>
        <label className="text-xs font-semibold text-ink-soft">
          Opacity {Math.round(opacity * 100)}%
          <input type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="mt-2 block w-36 accent-cyan-deep" />
        </label>
        <button type="button" onClick={() => { r.refresh(); frameRef.current?.contentWindow?.location.reload(); }} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-semibold hover:bg-mist">
          Refresh
        </button>
        <button type="button" onClick={toggleFullscreen} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-semibold hover:bg-mist">
          {fullscreen ? "Exit fullscreen" : "Fullscreen"}
        </button>
      </div>
      <div className="mb-4 overflow-x-auto">
        <Segmented label="Heatmap type" value={type} onChange={(v) => set({ type: v })} options={TYPES.map((t) => ({ value: t.value, label: t.label }))} />
      </div>

      {r.error && <ErrorState message={r.error} code={r.code} onRetry={r.refresh} />}
      {r.loading && <LoadingState rows={1} />}
      {d && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div ref={stageRef} className={`min-w-0 ${fullscreen ? "overflow-auto bg-[#f6f8fb] p-4" : ""}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-3">
              <p className="text-sm">
                <strong>{typeInfo.label}</strong>: {typeInfo.help}
              </p>
              <div className="flex items-center gap-2 text-xs text-ink-soft" aria-label="Colour legend">
                Low
                <span className="inline-block h-2.5 w-28 rounded-full" style={{ background: GRADIENT_CSS }} aria-hidden />
                High
              </div>
            </div>
            <div ref={setWrapEl} className="relative w-full">
              <div className="relative mx-auto overflow-hidden rounded-xl border border-line bg-white shadow-sm" style={{ width: width * scale, height: height * scale }}>
                <iframe
                  key={`${path}-${device}`}
                  ref={frameRef}
                  src={`${path}?${PREVIEW_PARAM}=1`}
                  title={`Preview of ${path}`}
                  onLoad={onFrameLoad}
                  style={{ width, height, transform: `scale(${scale})`, transformOrigin: "0 0", border: 0 }}
                  sandbox="allow-same-origin allow-scripts"
                />
                {!loaded && <div className="absolute inset-0 grid place-items-center bg-white/80 text-sm text-ink-soft">Loading page preview…</div>}
                {tip && (
                  <div
                    className="pointer-events-none absolute z-10 max-w-72 rounded-lg bg-midnight px-3 py-2 text-xs text-white shadow-lg"
                    style={{ left: Math.min(tip.x * scale + 14, width * scale - 290), top: Math.min(tip.y * scale + 14, height * scale - 110) }}
                  >
                    <p className="mb-1 font-semibold">{tip.spot.title}</p>
                    {tip.spot.lines.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </div>
                )}
              </div>
              <p className="mt-2 text-center text-xs text-ink-soft">
                Preview at {width}×{height}px{scale < 1 ? `, shown at ${Math.round(scale * 100)}%` : ""}. Scroll inside the preview. Clicks in the preview are disabled.
              </p>
            </div>
            {frameError && <div className="mt-3"><ErrorState message={frameError} /></div>}
          </div>

          <div className="space-y-4">
            <Card title="Summary">
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-ink-soft">Page views</dt>
                  <dd className="text-lg font-bold">{fmtNum(d.pageviews)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-soft">Tracked {type === "movement" ? "samples" : type === "exit" ? "exits" : "interactions"}</dt>
                  <dd className="text-lg font-bold">{fmtNum(interactions)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-soft">Avg deepest scroll</dt>
                  <dd className="text-lg font-bold">{Math.round(d.scroll.avgMaxScroll)}%</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-soft">Dead / rage clicks</dt>
                  <dd className="text-lg font-bold">
                    {fmtNum(d.totals.dead)} / {fmtNum(d.totals.rage)}
                  </dd>
                </div>
              </dl>
              {stats && stats.fallback > 0 && (
                <p className="mt-3 text-xs text-ink-soft">
                  {fmtNum(stats.fallback)} {type === "attention" || type === "exit" || type === "scroll" ? "sections" : "hotspots"} could not be matched to an element on the current page (the layout may have changed) and are placed by section or page position.
                </p>
              )}
            </Card>
            {d.pageviews === 0 && <EmptyState text={`No ${device} page views of ${path} in this period. Try another device or a longer range.`} />}
            {(type === "click" || type === "dead" || type === "rage") && (
              <Card title="Click types" description="Select to show or hide">
                <ul className="space-y-1.5">
                  {KINDS.map((k) => {
                    const count = d.clickKinds[k.value] ?? 0;
                    const off = hidden.has(k.value);
                    return (
                      <li key={k.value}>
                        <button
                          type="button"
                          aria-pressed={!off}
                          onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(k.value)) n.delete(k.value); else n.add(k.value); return n; })}
                          className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-sm ${off ? "text-ink-soft line-through" : "hover:bg-mist"}`}
                        >
                          <span className="flex items-center gap-2">
                            <span className={`inline-block size-3 rounded-sm border ${off ? "border-line bg-white" : "border-midnight bg-midnight"}`} aria-hidden />
                            {k.label}
                          </span>
                          <span className="tabular-nums">{fmtNum(count)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
            {(type === "click" || type === "dead" || type === "rage") && (
              <Card title="Most clicked" description="Select one to highlight it in the preview">
                <BarList
                  limit={8}
                  items={d.elements
                    .filter((e) => (type === "dead" ? e.dead : type === "rage" ? e.rage : e.clicks) > 0)
                    .map((e) => ({
                      key: `${e.s}|${e.e}`,
                      label: (
                        <span>
                          {e.label || <span className="text-ink-soft">({e.kind})</span>} <span className="text-xs text-ink-soft">· {labelSection(e.s)}</span>
                        </span>
                      ),
                      value: type === "dead" ? e.dead : type === "rage" ? e.rage : e.clicks,
                      onClick: () => setHighlight((h) => (h && h.s === e.s && h.e === e.e ? null : { s: e.s, e: e.e })),
                    }))}
                />
              </Card>
            )}
            {(type === "attention" || type === "exit" || type === "scroll") && (
              <Card title="Sections">
                <ul className="space-y-2 text-sm">
                  {d.sections.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{labelSection(s.id)}</span>
                      <span className="shrink-0 tabular-nums text-ink-soft">
                        {type === "attention" ? `${s.avgActiveSec.toFixed(1)} s` : type === "exit" ? fmtPct(s.exitShare) : fmtPct(s.reachRate, 0)}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {type === "scroll" && (
              <Card title="Scroll depth">
                <ul className="space-y-1 text-sm">
                  {d.scroll.milestones.map((m) => (
                    <li key={m.depth} className="flex justify-between">
                      <span>Reached {m.depth}%</span>
                      <Badge tone={m.share >= 0.5 ? "good" : m.share >= 0.25 ? "warning" : "bad"}>{fmtPct(m.share, 0)}</Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <DataNotes notes={d.notes} />
            <Notice>
              Heatmaps are aggregated, not individual. Attention uses section visibility and active time; it is not eye tracking. Exit locations show where visitors were, not why they left.
            </Notice>
          </div>
        </div>
      )}
    </>
  );
}
