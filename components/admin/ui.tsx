"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { fmtPct } from "./format";

export function PageTitle({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl tracking-tight sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-ink-soft">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, description, actions, children, className = "" }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-line bg-white p-4 shadow-[0_1px_2px_rgba(10,31,51,0.04)] sm:p-5 ${className}`}>
      {(title || actions) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="font-sans text-base font-bold tracking-normal">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-ink-soft">{description}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

/** Small "i" button with an explanation. Keyboard and touch accessible. */
export function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-flex align-middle">
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-label="More information"
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        className="ms-1 grid size-4 place-items-center rounded-full border border-ink-soft/40 text-[10px] font-bold text-ink-soft hover:border-midnight hover:text-midnight"
      >
        i
      </button>
      {open && (
        <span id={id} role="tooltip" className="absolute start-1/2 top-6 z-30 w-64 -translate-x-1/2 rounded-lg bg-midnight px-3 py-2 text-xs font-normal leading-snug text-white shadow-lg">
          {text}
        </span>
      )}
    </span>
  );
}

export function Delta({ value, invert = false }: { value: number | null | undefined; invert?: boolean }) {
  if (value === null || value === undefined) return <span className="text-xs text-ink-soft">no comparison</span>;
  const good = invert ? value < 0 : value > 0;
  const flat = Math.abs(value) < 0.005;
  const color = flat ? "text-ink-soft bg-mist" : good ? "text-[#0b7a3e] bg-[#e7f6ee]" : "text-[#b91c1c] bg-[#fdecec]";
  const arrow = flat ? "→" : value > 0 ? "↑" : "↓";
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-semibold ${color}`} title="Compared with the previous period of the same length">
      <span aria-hidden>{arrow}</span>
      {fmtPct(Math.abs(value), Math.abs(value) < 0.1 ? 1 : 0)}
      <span className="sr-only">{value > 0 ? "increase" : "decrease"} versus previous period</span>
    </span>
  );
}

export function Kpi({ label, value, change, info, invert, sub }: { label: string; value: string; change?: number | null; info?: string; invert?: boolean; sub?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-white p-4">
      <p className="flex items-center text-xs font-semibold uppercase tracking-wide text-ink-soft">
        <span className="truncate">{label}</span>
        {info && <InfoTip text={info} />}
      </p>
      <p className="mt-2 text-2xl font-extrabold tabular-nums text-midnight sm:text-[1.7rem]">{value}</p>
      <div className="mt-1 flex min-h-5 flex-wrap items-center gap-2">
        {change !== undefined && <Delta value={change} invert={invert} />}
        {sub && <span className="text-xs text-ink-soft">{sub}</span>}
      </div>
    </div>
  );
}

export function KpiGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">{children}</div>;
}

export function Skeleton({ className = "h-40" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-mist ${className}`} aria-hidden />;
}

export function LoadingState({ label = "Loading analytics…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">{label}</span>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-48" />
      ))}
    </div>
  );
}

export function ErrorState({ message, code, onRetry }: { message: string; code?: string | null; onRetry?: () => void }) {
  const notConfigured = code === "not_configured";
  return (
    <div role="alert" className={`rounded-2xl border p-5 ${notConfigured ? "border-amber-400 bg-amber-50 text-amber-950" : "border-red-300 bg-red-50 text-red-900"}`}>
      <p className="font-bold">{notConfigured ? "Analytics is not connected yet" : "Something went wrong"}</p>
      <p className="mt-1 text-sm">{message}</p>
      {notConfigured && (
        <p className="mt-2 text-sm">
          See <strong>Settings</strong> and the README section “Analytics dashboard” for the setup steps.
        </p>
      )}
      {onRetry && !notConfigured && (
        <button type="button" onClick={onRetry} className="mt-3 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-midnight shadow-sm ring-1 ring-line hover:bg-mist">
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title = "No data for this period", text }: { title?: string; text?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-mist/60 px-4 py-8 text-center">
      <p className="font-semibold text-midnight">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-ink-soft">
        {text ?? "Try a longer date range. Data appears once visitors who accepted analytics use the site."}
      </p>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warning"; children: ReactNode }) {
  const style = tone === "warning" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-[#bfdbfe] bg-[#eff6ff] text-[#1e3a5f]";
  return <div className={`rounded-xl border px-4 py-3 text-sm ${style}`}>{children}</div>;
}

export function DataNotes({ notes }: { notes?: { truncated: boolean; rowLimit: number } | null }) {
  if (!notes?.truncated) return null;
  return (
    <Notice tone="warning">
      This period has more than {notes.rowLimit.toLocaleString()} rows of a data type, so breakdowns use the most recent {notes.rowLimit.toLocaleString()}. Totals for page views, visitors
      and visits are exact. Choose a shorter range for complete breakdowns.
    </Notice>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "warning" | "bad" | "info" }) {
  const tones = {
    neutral: "bg-mist text-ink-soft",
    good: "bg-[#e7f6ee] text-[#0b5f31]",
    warning: "bg-amber-100 text-amber-900",
    bad: "bg-[#fdecec] text-[#9b1c1c]",
    info: "bg-[#e6f0fb] text-[#1d4f91]",
  };
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-xl bg-mist p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${value === o.value ? "bg-white text-midnight shadow-sm" : "text-ink-soft hover:text-midnight"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---- Sortable, searchable table ----

export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => string | number | null;
  render?: (row: T) => ReactNode;
  align?: "left" | "right";
  info?: string;
  /** Hidden on small screens. */
  optional?: boolean;
}

export function DataTable<T>({
  rows,
  columns,
  initialSort,
  searchable = true,
  searchPlaceholder = "Search…",
  pageSize = 15,
  onRowClick,
  rowKey,
  empty,
}: {
  rows: T[];
  columns: Column<T>[];
  initialSort?: { key: string; dir: "asc" | "desc" };
  searchable?: boolean;
  searchPlaceholder?: string;
  pageSize?: number;
  onRowClick?: (row: T) => void;
  rowKey: (row: T) => string;
  empty?: ReactNode;
}) {
  const [sort, setSort] = useState(initialSort ?? { key: columns[1]?.key ?? columns[0].key, dir: "desc" as const });
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort.key) ?? columns[0];
    const q = query.trim().toLowerCase();
    const filtered = q ? rows.filter((r) => columns.some((c) => String(c.value(r) ?? "").toLowerCase().includes(q))) : rows;
    return [...filtered].sort((a, b) => {
      const va = col.value(a);
      const vb = col.value(b);
      const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va ?? "").localeCompare(String(vb ?? ""));
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [rows, columns, sort, query]);

  return (
    <div className="min-w-0">
      {searchable && rows.length > 5 && (
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(pageSize);
          }}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="mb-3 w-full rounded-lg border border-line px-3 py-2 text-sm sm:max-w-xs"
        />
      )}
      {sorted.length === 0 ? (
        (empty ?? <EmptyState title={query ? "No matches" : "No data for this period"} />)
      ) : (
        <div className="-mx-4 overflow-x-auto sm:mx-0">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-xs uppercase tracking-wide text-ink-soft">
                {columns.map((c) => (
                  <th key={c.key} scope="col" className={`px-3 py-2 font-semibold ${c.align === "right" ? "text-end" : "text-start"} ${c.optional ? "hidden md:table-cell" : ""}`}>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 hover:text-midnight"
                      onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key && s.dir === "desc" ? "asc" : "desc" }))}
                      aria-label={`Sort by ${c.label}`}
                    >
                      {c.label}
                      <span aria-hidden className={sort.key === c.key ? "text-midnight" : "opacity-30"}>
                        {sort.key === c.key && sort.dir === "asc" ? "▲" : "▼"}
                      </span>
                    </button>
                    {c.info && <InfoTip text={c.info} />}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.slice(0, limit).map((row) => (
                <tr
                  key={rowKey(row)}
                  className={`border-b border-line/70 last:border-0 ${onRowClick ? "cursor-pointer hover:bg-mist" : ""}`}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={`px-3 py-2.5 align-top ${c.align === "right" ? "text-end tabular-nums" : ""} ${c.optional ? "hidden md:table-cell" : ""}`}>
                      {c.render ? c.render(row) : (c.value(row) ?? "–")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sorted.length > limit && (
        <button type="button" onClick={() => setLimit((l) => l + pageSize * 2)} className="mt-3 text-sm font-semibold text-cyan-deep hover:underline">
          Show more ({sorted.length - limit} more)
        </button>
      )}
    </div>
  );
}
