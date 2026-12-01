"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { isInternalBrowser, markInternalBrowser } from "@/lib/analytics/client/consent";
import { fmtDateTime, fmtNum, fmtPct } from "../format";
import { Badge, Card, ErrorState, LoadingState, Notice, PageTitle } from "../ui";
import { useReport } from "../useReport";

interface Config {
  posthogConfigured: boolean;
  publicKeySet: boolean;
  apiHost: string;
  projectId: string;
  timeZone: string;
  replaySampleRate: number;
  trackingOverride: string;
  retentionDays: number;
  billingDay: number;
  billingAnchor: { day: number; hour: number; minute: number; second: number } | null;
  billingAnchorInvalid: boolean;
  security: { sharedStore: boolean; production: boolean };
  allowedHosts: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

interface Usage {
  period: { start: string; end: string };
  counts: { events: number; byEvent: { event: string; count: number }[]; recordings: number | null };
  status: { level: string; replayAllowed: boolean; eventShare: number; recordingShare: number | null; projectedEvents: number; projectedShare: number; warnings: string[]; reason: string };
  limits: { events: number; recordings: number; reduceAt: number; pauseAt: number };
}

interface Conversion {
  id: number;
  name: string;
  kind: "page_visit" | "element_click" | "label_contains";
  match: string;
  createdAt?: string;
}

const KIND_HELP: Record<Conversion["kind"], { label: string; placeholder: string; help: string }> = {
  page_visit: { label: "Page visit", placeholder: "/test-my-child or /early-years*", help: "A visit to this page counts as a conversion. End with * to include subpages." },
  element_click: { label: "Click on element", placeholder: "#book-now, .pricing a, [data-analytics-id=hero-cta]", help: "A click on any element matching this CSS selector. Applies to new page views within about 10 minutes." },
  label_contains: { label: "Click with label", placeholder: "Book", help: "Any tracked button or link click whose text contains this (not case sensitive). Applies to existing data too." },
};

function UsageBar({ label, used, limit, share, reduceAt, pauseAt }: { label: string; used: number; limit: number; share: number | null; reduceAt: number; pauseAt?: number }) {
  const s = share ?? 0;
  const tone = s >= (pauseAt ?? 1) ? "#b91c1c" : s >= reduceAt ? "#b45309" : "#2a78d6";
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span className="font-semibold">{label}</span>
        <span className="tabular-nums text-ink-soft">
          {share === null ? "unknown" : `${fmtNum(used)} of ${fmtNum(limit)} (${fmtPct(s, 1)})`}
        </span>
      </div>
      <div className="relative h-2.5 rounded-full bg-mist" role="img" aria-label={`${label}: ${fmtPct(s)} of limit`}>
        <div className="h-2.5 rounded-full" style={{ width: `${Math.min(100, s * 100)}%`, background: tone }} />
        <span className="absolute top-[-3px] h-4 w-0.5 bg-amber-600" style={{ left: `${reduceAt * 100}%` }} title={`Tracking is reduced at ${fmtPct(reduceAt, 0)}`} />
        {pauseAt && <span className="absolute top-[-3px] h-4 w-0.5 bg-red-700" style={{ left: `${pauseAt * 100}%` }} title={`Tracking pauses at ${fmtPct(pauseAt, 0)}`} />}
      </div>
    </div>
  );
}

async function fetchConversions(): Promise<{ ok: boolean; body: { data?: Conversion[]; error?: string } }> {
  try {
    const res = await fetch("/api/admin/conversions", { cache: "no-store" });
    return { ok: res.ok, body: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, body: { error: "Could not reach the server." } };
  }
}

const noopSubscribe = () => () => {};

function CustomConversions({ enabled }: { enabled: boolean }) {
  const [list, setList] = useState<Conversion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<Conversion["kind"]>("page_visit");
  const [busy, setBusy] = useState(false);

  const apply = useCallback((result: { ok: boolean; body: { data?: Conversion[]; error?: string } }) => {
    if (!result.ok) setError(result.body.error ?? "Could not load custom conversions");
    else {
      setError(null);
      setList(result.body.data ?? []);
    }
  }, []);
  const load = useCallback(async () => apply(await fetchConversions()), [apply]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchConversions().then((result) => {
      if (!cancelled) apply(result);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, apply]);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    setBusy(true);
    const res = await fetch("/api/admin/conversions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: form.get("name"), kind, match: form.get("match") }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(body.error ?? "Could not save");
    else {
      formEl.reset();
      await load();
    }
  }

  async function remove(c: Conversion) {
    if (!window.confirm(`Delete the custom conversion "${c.name}"? Past data stays in PostHog, but it will no longer be counted here.`)) return;
    const res = await fetch(`/api/admin/conversions?id=${c.id}`, { method: "DELETE" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setError(body.error ?? "Could not delete");
    else await load();
  }

  return (
    <Card title="Custom conversions" description="Extra goals, stored as PostHog Actions (so they also appear in PostHog). They count towards conversion rates.">
      <div id="custom-conversions" />
      {!enabled && <p className="text-sm text-ink-soft">Connect PostHog first.</p>}
      {error && <p className="mb-3 text-sm font-semibold text-red-700" role="alert">{error}</p>}
      {list && (
        <ul className="mb-4 divide-y divide-line">
          {list.length === 0 && <li className="py-2 text-sm text-ink-soft">No custom conversions yet.</li>}
          {list.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <strong>{c.name}</strong> <Badge>{KIND_HELP[c.kind].label}</Badge> <code className="ms-1 rounded bg-mist px-1.5 py-0.5 text-xs">{c.match}</code>
              </span>
              <button type="button" onClick={() => remove(c)} className="text-xs font-semibold text-red-700 hover:underline">
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {enabled && (
        <form onSubmit={add} className="grid gap-3 rounded-xl bg-mist p-3 md:grid-cols-[1fr_auto_1.4fr_auto] md:items-end">
          <label className="text-xs font-semibold">
            Name
            <input name="name" required minLength={2} maxLength={60} placeholder="Viewed prices" className="mt-1 block h-9 w-full rounded-lg border border-line px-2 text-sm font-normal" />
          </label>
          <label className="text-xs font-semibold">
            Type
            <select value={kind} onChange={(e) => setKind(e.target.value as Conversion["kind"])} className="mt-1 block h-9 rounded-lg border border-line bg-white px-2 text-sm font-normal">
              {(Object.keys(KIND_HELP) as Conversion["kind"][]).map((k) => (
                <option key={k} value={k}>
                  {KIND_HELP[k].label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold">
            Match
            <input name="match" required maxLength={200} placeholder={KIND_HELP[kind].placeholder} className="mt-1 block h-9 w-full rounded-lg border border-line px-2 font-mono text-sm font-normal" />
          </label>
          <button type="submit" disabled={busy} className="h-9 rounded-lg bg-midnight px-4 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? "Saving…" : "Add"}
          </button>
          <p className="text-xs text-ink-soft md:col-span-4">{KIND_HELP[kind].help}</p>
        </form>
      )}
    </Card>
  );
}

export function SettingsView() {
  const config = useReport<Config>("config", {}, { ignoreFilters: true });
  const usage = useReport<Usage>("usage", {}, { ignoreFilters: true, enabled: !!config.data?.posthogConfigured });
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [internalOverride, setInternal] = useState<boolean | null>(null);
  const internal = internalOverride ?? (mounted && isInternalBrowser());
  const c = config.data;
  const u = usage.data;

  return (
    <>
      <PageTitle title="Settings" description="Connection, free-tier protection, custom conversions and privacy. Values marked “env” are set as environment variables on the server (see .env.example) and need a redeploy to change." />
      {config.loading && <LoadingState rows={2} />}
      {config.error && <ErrorState message={config.error} code={config.code} />}
      {c && (
        <div className="space-y-5">
          <Card title="Connection">
            <ul className="space-y-2 text-sm">
              <li className="flex flex-wrap items-center gap-2">
                {c.publicKeySet ? <Badge tone="good">OK</Badge> : <Badge tone="bad">Missing</Badge>} Tracking key <code className="text-xs">NEXT_PUBLIC_POSTHOG_KEY</code> (env)
              </li>
              <li className="flex flex-wrap items-center gap-2">
                {c.posthogConfigured ? <Badge tone="good">OK</Badge> : <Badge tone="bad">Missing</Badge>} Dashboard API <code className="text-xs">POSTHOG_PROJECT_ID</code> + <code className="text-xs">POSTHOG_PERSONAL_API_KEY</code> (env, server only)
              </li>
              <li>PostHog host: <code className="text-xs">{c.apiHost}</code>{c.projectId && <> · project {c.projectId}</>}</li>
              <li>Tracked hosts: <code className="text-xs">{c.allowedHosts}</code> (env NEXT_PUBLIC_ANALYTICS_HOSTS)</li>
              <li>Dashboard time zone: {c.timeZone} (env ANALYTICS_TIMEZONE)</li>
            </ul>
          </Card>

          <Card title="Admin security">
            <ul className="space-y-2 text-sm">
              <li className="flex flex-wrap items-center gap-2">
                {c.security.sharedStore ? <Badge tone="good">OK</Badge> : <Badge tone={c.security.production ? "bad" : "warning"}>Not configured</Badge>} Shared security store{" "}
                <code className="text-xs">KV_REST_API_URL</code> + <code className="text-xs">KV_REST_API_TOKEN</code> (env, server only)
              </li>
              {c.security.sharedStore ? (
                <li className="text-ink-soft">Login limits apply across all server instances, and signing out invalidates the session everywhere, including copies of the cookie.</li>
              ) : (
                <li>
                  <Notice tone="warning">
                    Without the shared store, login limits are kept per server instance and a copied session cookie stays valid until it expires (signing out only clears this browser). Connect a free Upstash Redis database in Vercel → Storage, then redeploy. See docs/ANALYTICS.md → Security.
                  </Notice>
                </li>
              )}
            </ul>
          </Card>

          <Card
            title="Free-tier protection"
            description={
              u
                ? `Billing period ${fmtDateTime(u.period.start, "UTC")} – ${fmtDateTime(u.period.end, "UTC")} UTC (${
                    c.billingAnchor
                      ? `starts on day ${c.billingAnchor.day} at ${pad(c.billingAnchor.hour)}:${pad(c.billingAnchor.minute)} UTC, env ANALYTICS_BILLING_PERIOD_START`
                      : `starts on day ${c.billingDay} at 00:00 UTC, env ANALYTICS_BILLING_DAY`
                  })`
                : undefined
            }
          >
            {c.billingAnchorInvalid && (
              <Notice tone="warning">ANALYTICS_BILLING_PERIOD_START is not a valid timestamp with a time zone (example: 2026-11-28T10:48:00Z), so ANALYTICS_BILLING_DAY is used.</Notice>
            )}
            {c.posthogConfigured && !c.billingAnchor && !c.billingAnchorInvalid && (
              <p className="mb-3 text-sm text-ink-soft">
                Tip: copy the exact period start from PostHog (Organization → Billing) into ANALYTICS_BILLING_PERIOD_START, so usage is counted from the same minute PostHog counts from.
              </p>
            )}
            {!c.posthogConfigured && <p className="text-sm text-ink-soft">Usage is checked once the dashboard API is connected.</p>}
            {usage.loading && <LoadingState rows={0} />}
            {usage.error && <ErrorState message={usage.error} code={usage.code} onRetry={usage.refresh} />}
            {u && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  Current tracking level:
                  <Badge tone={u.status.level === "full" ? "good" : u.status.level === "reduced" ? "warning" : "bad"}>{u.status.level}</Badge>
                  <span className="text-ink-soft">({u.status.reason})</span>
                  {!u.status.replayAllowed && <Badge tone="warning">recordings paused</Badge>}
                </div>
                {u.status.warnings.map((w) => (
                  <Notice key={w} tone="warning">
                    {w}
                  </Notice>
                ))}
                <UsageBar label="Events" used={u.counts.events} limit={u.limits.events} share={u.status.eventShare} reduceAt={u.limits.reduceAt} pauseAt={u.limits.pauseAt} />
                <UsageBar label="Session recordings" used={u.counts.recordings ?? 0} limit={u.limits.recordings} share={u.status.recordingShare} reduceAt={u.limits.reduceAt} />
                <p className="text-sm text-ink-soft">
                  Projected events by the end of the period: <strong className="text-midnight">{fmtNum(u.status.projectedEvents)}</strong> ({fmtPct(u.status.projectedShare, 0)} of the limit).
                </p>
                <details className="text-sm">
                  <summary className="cursor-pointer font-semibold">Events by type this period</summary>
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                    {u.counts.byEvent.map((e) => (
                      <li key={e.event} className="flex justify-between border-b border-line py-1">
                        <code className="text-xs">{e.event}</code>
                        <span className="tabular-nums">{fmtNum(e.count)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
                <ul className="list-disc space-y-1 ps-5 text-sm text-ink-soft">
                  <li>At {fmtPct(u.limits.reduceAt, 0)} of a limit, tracking is reduced: no new recordings, no mouse movement (env ANALYTICS_REDUCE_AT).</li>
                  <li>At {fmtPct(u.limits.pauseAt, 0)} of the event limit, tracking pauses until the next period (env ANALYTICS_PAUSE_AT).</li>
                  <li>Recording sample rate: {fmtPct(c.replaySampleRate, 0)} of consenting visits (env ANALYTICS_REPLAY_SAMPLE_RATE). Manual override: {c.trackingOverride} (env ANALYTICS_TRACKING).</li>
                  <li>Also set a billing limit of $0 in PostHog (Organization → Billing) as a hard stop. Browsers check the level about every 10 minutes, so a little overshoot is possible.</li>
                </ul>
              </div>
            )}
          </Card>

          <CustomConversions enabled={c.posthogConfigured} />

          <Card title="Privacy and data retention">
            <ul className="list-disc space-y-1.5 ps-5 text-sm">
              <li>Nothing is tracked before a visitor accepts analytics; Do Not Track and Global Privacy Control are respected. Visitors can change their choice on the Cookie Policy page.</li>
              <li>Form values, passwords and payment data are never captured. Recordings mask all inputs and elements marked <code>data-sensitive</code>.</li>
              <li>URLs are cleaned in the browser: only UTM parameters are kept; fragments and other query parameters are removed.</li>
              <li>The dashboard queries at most the last {fmtNum(c.retentionDays)} days (env ANALYTICS_RETENTION_DAYS). PostHog keeps data for 1 year on the free plan and recordings for about 1 month.</li>
              <li>
                Deletion requests: visitors can find their anonymous ID on the Cookie Policy page. Delete their data in PostHog (Persons / data management) or contact PostHog support. See docs/ANALYTICS.md.
              </li>
            </ul>
          </Card>

          <Card title="Internal traffic">
            <p className="text-sm">
              This browser is {internal ? <Badge tone="good">excluded</Badge> : <Badge tone="warning">not excluded</Badge>} from tracking. Signing in to the admin panel excludes the browser automatically.
            </p>
            <button
              type="button"
              className="mt-3 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist"
              onClick={() => {
                markInternalBrowser(!internal);
                setInternal(!internal);
              }}
            >
              {internal ? "Include this browser again" : "Exclude this browser"}
            </button>
            <p className="mt-2 text-xs text-ink-soft">Local and preview hosts are never tracked unless listed in NEXT_PUBLIC_ANALYTICS_HOSTS.</p>
          </Card>
        </div>
      )}
    </>
  );
}
