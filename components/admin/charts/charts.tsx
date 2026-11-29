"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fmtNum, fmtPct, MAGNITUDE, SERIES } from "../format";

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

export interface LineSeries {
  name: string;
  values: number[];
  /** Dashed grey comparison line (previous period). */
  comparison?: boolean;
}

/**
 * Line chart with a crosshair tooltip. At most 3 coloured series (plus one comparison line); a legend is
 * shown for 2+ series and the "Table" toggle gives a data view for screen readers and colour-blind users.
 */
export function LineChart({
  labels,
  series,
  height = 220,
  format = (v: number) => fmtNum(v),
  title,
}: {
  labels: string[];
  series: LineSeries[];
  height?: number;
  format?: (v: number) => string;
  title: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const pad = { top: 12, right: 12, bottom: 26, left: 44 };
  const w = Math.max(width, 200);
  const innerW = w - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const rawMax = Math.max(1, ...series.flatMap((s) => s.values));
  const integers = series.every((s) => s.values.every((v) => Number.isInteger(v)));
  // Whole-number data with a small maximum gets one tick per unit, so the axis never repeats a rounded label.
  const max = integers && rawMax <= 4 ? Math.ceil(rawMax) : niceMax(rawMax);
  const n = labels.length;
  const x = (i: number) => pad.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;
  const colored = series.filter((s) => !s.comparison);
  const colorOf = (s: LineSeries) => (s.comparison ? "#9aa4b2" : SERIES[colored.indexOf(s) % SERIES.length]);
  const ticks = integers && max <= 4 ? Array.from({ length: max + 1 }, (_, i) => i) : [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 70))));

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const i = Math.round(((px - pad.left) / innerW) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        {series.length > 1 ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft" aria-label="Legend">
            {series.map((s) => (
              <li key={s.name} className="flex items-center gap-1.5">
                <svg width="16" height="8" aria-hidden>
                  <line x1="0" x2="16" y1="4" y2="4" stroke={colorOf(s)} strokeWidth="2" strokeDasharray={s.comparison ? "4 3" : undefined} />
                </svg>
                {s.name}
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <button type="button" onClick={() => setTable((t) => !t)} className="text-xs font-semibold text-cyan-deep hover:underline">
          {table ? "Show chart" : "Show table"}
        </button>
      </div>
      {table ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr className="border-b border-line text-xs text-ink-soft">
                <th className="py-1 text-start">Period</th>
                {series.map((s) => (
                  <th key={s.name} className="py-1 text-end">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((label, i) => (
                <tr key={`${label}-${i}`} className="border-b border-line/60">
                  <td className="py-1">{label}</td>
                  {series.map((s) => (
                    <td key={s.name} className="py-1 text-end tabular-nums">
                      {format(s.values[i] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative w-full">
          {width > 0 && (
            <svg width={w} height={height} role="img" aria-label={title} onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="touch-none select-none">
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={pad.left} x2={w - pad.right} y1={y(t)} y2={y(t)} stroke="#e6eaf0" strokeWidth="1" />
                  <text x={pad.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-ink-soft text-[10px] tabular-nums">
                    {Number.isInteger(t) ? fmtNum(t, { compact: true }) : t.toFixed(1)}
                  </text>
                </g>
              ))}
              {labels.map((label, i) =>
                i % labelEvery === 0 || i === n - 1 ? (
                  <text key={`${label}-${i}`} x={x(i)} y={height - 8} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className="fill-ink-soft text-[10px]">
                    {label}
                  </text>
                ) : null,
              )}
              {[...series].reverse().map((s) => {
                const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
                return (
                  <g key={s.name}>
                    {!s.comparison && colored.length === 1 && <path d={`${d} L${x(n - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={colorOf(s)} opacity="0.08" />}
                    <path d={d} fill="none" stroke={colorOf(s)} strokeWidth="2" strokeDasharray={s.comparison ? "4 3" : undefined} strokeLinejoin="round" strokeLinecap="round" />
                    {n === 1 && <circle cx={x(0)} cy={y(s.values[0] ?? 0)} r="4" fill={colorOf(s)} />}
                  </g>
                );
              })}
              {hover !== null && (
                <g>
                  <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke="#0a1f33" strokeOpacity="0.25" />
                  {series.map((s) => (
                    <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r="4" fill={colorOf(s)} stroke="#fff" strokeWidth="2" />
                  ))}
                </g>
              )}
            </svg>
          )}
          {hover !== null && width > 0 && (
            <div
              className="pointer-events-none absolute top-1 z-10 min-w-36 rounded-lg bg-midnight px-3 py-2 text-xs text-white shadow-lg"
              style={{ left: Math.min(Math.max(x(hover) - 72, 0), w - 150) }}
            >
              <p className="mb-1 font-semibold">{labels[hover]}</p>
              {series.map((s) => (
                <p key={s.name} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-3" style={{ background: colorOf(s) }} />
                    {s.name}
                  </span>
                  <span className="font-semibold tabular-nums">{format(s.values[hover] ?? 0)}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface BarItem {
  label: ReactNode;
  key: string;
  value: number;
  /** Shown at the end of the row, defaults to the formatted value. */
  display?: string;
  /** Extra detail shown on hover/focus. */
  detail?: string;
  href?: string;
  onClick?: () => void;
}

/** Horizontal bars with labels (PostHog-style breakdown list). */
export function BarList({ items, max: maxIn, empty, limit = 10, format = (v: number) => fmtNum(v) }: { items: BarItem[]; max?: number; empty?: ReactNode; limit?: number; format?: (v: number) => string }) {
  const [showAll, setShowAll] = useState(false);
  const max = maxIn ?? Math.max(1, ...items.map((i) => i.value));
  const shown = showAll ? items : items.slice(0, limit);
  if (!items.length) return <>{empty ?? <p className="py-6 text-center text-sm text-ink-soft">No data for this period</p>}</>;
  return (
    <div>
      <ul className="space-y-1.5">
        {shown.map((item) => {
          const content = (
            <>
              <span className="absolute inset-y-0 start-0 rounded-md" style={{ width: `${Math.max(1.5, (item.value / max) * 100)}%`, background: MAGNITUDE, opacity: 0.14 }} aria-hidden />
              <span className="relative min-w-0 flex-1 truncate">{item.label}</span>
              <span className="relative shrink-0 font-semibold tabular-nums">{item.display ?? format(item.value)}</span>
            </>
          );
          const cls = "relative flex items-center gap-3 rounded-md px-2 py-1.5 text-sm";
          return (
            <li key={item.key} title={item.detail}>
              {item.href ? (
                <a href={item.href} className={`${cls} hover:bg-mist`}>
                  {content}
                </a>
              ) : item.onClick ? (
                <button type="button" onClick={item.onClick} className={`${cls} w-full text-start hover:bg-mist`}>
                  {content}
                </button>
              ) : (
                <div className={cls}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      {items.length > limit && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs font-semibold text-cyan-deep hover:underline">
          {showAll ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

/** Vertical columns (single series), with a hover tooltip per column. */
export function ColumnChart({ items, height = 120, title, format = (v: number) => fmtNum(v) }: { items: { key: string; label: string; value: number }[]; height?: number; title: string; format?: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(1, ...items.map((i) => i.value)));
  return (
    <div className="relative">
      <div role="img" aria-label={title} className="flex items-end gap-[2px]" style={{ height }} onPointerLeave={() => setHover(null)}>
        {items.map((item, i) => (
          <div key={item.key} className="flex h-full flex-1 items-end" onPointerEnter={() => setHover(i)}>
            <div className="w-full rounded-t-[3px]" style={{ height: `${(item.value / max) * 100}%`, minHeight: item.value ? 3 : 0, background: MAGNITUDE, opacity: hover === null || hover === i ? 1 : 0.45 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-ink-soft">
        <span>{items[0]?.label}</span>
        <span>{items[items.length - 1]?.label}</span>
      </div>
      {hover !== null && items[hover] && (
        <div className="pointer-events-none absolute -top-2 z-10 rounded-md bg-midnight px-2 py-1 text-xs text-white" style={{ left: `${Math.min(80, (hover / items.length) * 100)}%` }}>
          {items[hover].label}: <strong>{format(items[hover].value)}</strong>
        </div>
      )}
    </div>
  );
}

/** 100% stacked bar for 2–3 parts, always with a labelled legend (identity is never colour-only). */
export function ShareBar({ parts, label }: { parts: { name: string; value: number }[]; label: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-mist" role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${fmtPct(total ? p.value / total : 0)}`).join(", ")}`}>
        {parts.map((p, i) => (
          <div key={p.name} style={{ width: `${total ? (p.value / total) * 100 : 0}%`, background: SERIES[i % SERIES.length] }} title={`${p.name}: ${fmtNum(p.value)}`} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        {parts.map((p, i) => (
          <li key={p.name} className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-sm" style={{ background: SERIES[i % SERIES.length] }} aria-hidden />
            {p.name} <strong className="text-midnight">{fmtPct(total ? p.value / total : 0, 0)}</strong> ({fmtNum(p.value)})
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface FunnelStepView {
  label: string;
  count: number;
  fromPrevious: number;
  fromStart: number;
  dropOff: number;
}

/** Funnel as stepped horizontal bars, with step-to-step conversion and drop-off. */
export function Funnel({ steps, extra }: { steps: FunnelStepView[]; extra?: (index: number) => ReactNode }) {
  const first = steps[0]?.count ?? 0;
  const widths = useMemo(() => steps.map((s) => (first ? Math.max(2, (s.count / first) * 100) : 0)), [steps, first]);
  if (!first) return <p className="py-6 text-center text-sm text-ink-soft">No visits reached the first step in this period.</p>;
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={`${s.label}-${i}`}>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold">
              <span className="me-2 inline-grid size-5 place-items-center rounded-full bg-midnight text-[11px] text-white">{i + 1}</span>
              {s.label}
            </span>
            <span className="tabular-nums text-ink-soft">
              <strong className="text-midnight">{fmtNum(s.count)}</strong> · {fmtPct(s.fromStart, 1)} of start
            </span>
          </div>
          <div className="h-7 w-full rounded-md bg-mist">
            <div className="h-7 rounded-md" style={{ width: `${widths[i]}%`, background: MAGNITUDE }} title={`${fmtNum(s.count)} visits`} />
          </div>
          {i > 0 && (
            <p className="mt-1 text-xs text-ink-soft">
              {fmtPct(s.fromPrevious)} continued from step {i} · <span className="font-semibold text-[#b91c1c]">{fmtPct(s.dropOff)} dropped off</span>
            </p>
          )}
          {extra?.(i)}
        </li>
      ))}
    </ol>
  );
}
