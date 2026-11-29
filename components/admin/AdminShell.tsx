"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { excludeAdminBrowser } from "@/lib/analytics/client/consent";
import { RANGE_LABELS, RANGE_PRESETS } from "@/lib/analytics/ranges";
import { BrandLogo } from "../ui/BrandLogo";
import { REFRESH_EVENT, useFilters } from "./useReport";

export const NAV = [
  { href: "/admin/analytics", label: "Overview", icon: "M3 13h4v8H3zM10 9h4v12h-4zM17 4h4v17h-4z" },
  { href: "/admin/analytics/realtime", label: "Real-Time", icon: "M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8" },
  { href: "/admin/analytics/visitors", label: "Visitors", icon: "M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0zM4 21a8 8 0 0 1 16 0" },
  { href: "/admin/analytics/pages", label: "Pages", icon: "M6 2h9l5 5v15H6zM14 2v6h6" },
  { href: "/admin/analytics/heatmaps", label: "Heatmaps", icon: "M12 22c4-3 7-6.5 7-11a7 7 0 1 0-14 0c0 4.5 3 8 7 11zM12 8v6" },
  { href: "/admin/analytics/recordings", label: "Session Recordings", icon: "M4 5h12v14H4zM16 10l5-3v10l-5-3" },
  { href: "/admin/analytics/journeys", label: "Visitor Journeys", icon: "M4 6h6v4H4zM14 14h6v4h-6zM7 10v4a3 3 0 0 0 3 3h4" },
  { href: "/admin/analytics/insights", label: "Behavior Insights", icon: "M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" },
  { href: "/admin/analytics/conversions", label: "Conversions", icon: "M20 6 9 17l-5-5" },
  { href: "/admin/analytics/sources", label: "Traffic Sources", icon: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2c3 3 4 6.5 4 10s-1 7-4 10c-3-3-4-6.5-4-10s1-7 4-10z" },
  { href: "/admin/analytics/performance", label: "Performance", icon: "M13 2 3 14h9l-1 8 10-12h-9z" },
  { href: "/admin/analytics/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" },
];

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function Sidebar({ onNavigate, shared }: { onNavigate?: () => void; shared: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Analytics" className="flex flex-col gap-0.5 px-3">
      <p className="px-3 pb-2 pt-1 text-[11px] font-bold uppercase tracking-[0.14em] text-on-midnight-soft/70">Analytics</p>
      {NAV.map((item) => {
        const active = item.href === "/admin/analytics" ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={shared ? `${item.href}?${shared}` : item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${active ? "bg-white/10 text-white" : "text-on-midnight-soft hover:bg-white/5 hover:text-white"}`}
          >
            <span className={active ? "text-cyan" : ""}>
              <Icon d={item.icon} />
            </span>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function FilterBar() {
  const { filters, set } = useFilters();
  const pathname = usePathname();
  const hideFilters = pathname.startsWith("/admin/analytics/realtime") || pathname.startsWith("/admin/analytics/settings");
  const [spinning, setSpinning] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!hideFilters && (
        <>
          <label className="sr-only" htmlFor="sa-range">
            Date range
          </label>
          <select
            id="sa-range"
            value={filters.range}
            onChange={(e) => set({ range: e.target.value, ...(e.target.value !== "custom" ? { from: null, to: null } : {}) })}
            className="h-9 rounded-lg border border-line bg-white px-2 text-sm font-semibold"
          >
            {RANGE_PRESETS.map((p) => (
              <option key={p} value={p}>
                {RANGE_LABELS[p]}
              </option>
            ))}
          </select>
          {filters.range === "custom" && (
            <span className="flex items-center gap-1">
              <input type="date" aria-label="Start date" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} className="h-9 rounded-lg border border-line px-2 text-sm" />
              <span className="text-ink-soft">–</span>
              <input type="date" aria-label="End date" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} className="h-9 rounded-lg border border-line px-2 text-sm" />
            </span>
          )}
          <label className="sr-only" htmlFor="sa-device">
            Device
          </label>
          <select id="sa-device" value={filters.device} onChange={(e) => set({ device: e.target.value })} className="h-9 rounded-lg border border-line bg-white px-2 text-sm font-semibold">
            <option value="all">All devices</option>
            <option value="desktop">Desktop</option>
            <option value="tablet">Tablet</option>
            <option value="mobile">Mobile</option>
          </select>
        </>
      )}
      {!pathname.startsWith("/admin/analytics/settings") && (
        <>
          <label className="sr-only" htmlFor="sa-traffic">
            Traffic
          </label>
          <select
            id="sa-traffic"
            value={filters.traffic}
            onChange={(e) => set({ traffic: e.target.value === "test" ? "test" : null })}
            className={`h-9 rounded-lg border px-2 text-sm font-semibold ${filters.traffic === "test" ? "border-amber-400 bg-amber-50 text-amber-950" : "border-line bg-white"}`}
            title="Test traffic comes from authorised end-to-end tests and is never included in visitor numbers."
          >
            <option value="real">Visitors</option>
            <option value="test">Test traffic only</option>
          </select>
        </>
      )}
      <button
        type="button"
        onClick={() => {
          setSpinning(true);
          window.dispatchEvent(new Event(REFRESH_EVENT));
          setTimeout(() => setSpinning(false), 800);
        }}
        className="grid size-9 place-items-center rounded-lg border border-line bg-white hover:bg-mist"
        aria-label="Refresh data"
        title="Refresh (fetches new data from PostHog)"
      >
        <svg viewBox="0 0 24 24" className={`size-4 ${spinning ? "animate-spin" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6" />
        </svg>
      </button>
    </div>
  );
}

function ShellInner({ user, children }: { user: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { shared } = useFilters();
  const pathname = usePathname();
  const current = NAV.find((n) => (n.href === "/admin/analytics" ? pathname === n.href : pathname.startsWith(n.href)));

  useEffect(() => {
    // An administrator's own visits to the public site should never be counted.
    excludeAdminBrowser();
  }, []);

  const logout = async () => {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    window.location.href = "/admin/login";
  };

  const sidebar = (
    <div className="flex h-full flex-col bg-midnight py-5">
      <Link href="/admin/analytics" className="mb-6 flex items-center gap-3 px-6">
        <BrandLogo variant="light" alt="Sportify Academy" className="h-9 w-auto" />
        <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-cyan">Admin</span>
      </Link>
      <div className="flex-1 overflow-y-auto">
        <Sidebar onNavigate={() => setOpen(false)} shared={shared} />
      </div>
      <div className="mt-4 border-t border-white/10 px-6 pt-4 text-sm text-on-midnight-soft">
        <p className="truncate">
          Signed in as <strong className="text-white">{user}</strong>
        </p>
        <div className="mt-2 flex gap-3">
          <Link href="/" className="font-semibold hover:text-cyan">
            View site
          </Link>
          <button type="button" onClick={logout} className="font-semibold hover:text-cyan">
            Sign out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f6f8fb] text-midnight">
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-midnight/50" onClick={() => setOpen(false)} />
          <div className="relative h-full w-72 max-w-[85vw] animate-menu-in">{sidebar}</div>
        </div>
      )}
      <div className="lg:ps-64">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-white/90 px-4 py-3 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button type="button" className="grid size-9 place-items-center rounded-lg border border-line lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <p className="font-bold">{current?.label ?? "Analytics"}</p>
          </div>
          <FilterBar />
        </header>
        <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:py-8">{children}</main>
      </div>
    </div>
  );
}

export function AdminShell({ user, children }: { user: string; children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ShellInner user={user}>{children}</ShellInner>
    </Suspense>
  );
}
