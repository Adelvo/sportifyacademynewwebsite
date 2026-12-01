# Website analytics

The site tracks visitor behaviour with **PostHog** (EU Cloud, free plan) and shows it in a private admin
dashboard at **`/admin`**. Nothing is tracked until a visitor accepts analytics.

- [How it works](#how-it-works)
- [Setup](#setup)
- [What is collected](#what-is-collected)
- [Privacy](#privacy)
- [Free-tier protection](#free-tier-protection)
- [Metric definitions](#metric-definitions)
- [Heatmaps](#heatmaps)
- [Behavior Insights rules](#behavior-insights-rules)
- [Conversions](#conversions)
- [Security](#security)
- [Testing](#testing)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## How it works

```
Visitor's browser                          Vercel (this app)                    PostHog EU Cloud
─────────────────                          ─────────────────                    ────────────────
Consent banner ── accept ──┐
                           ▼
lib/analytics/client/*  ── events ───────────────────────────────────────────▶  eu.i.posthog.com
  (page views, one engagement summary                                            (stores events,
   per page view, conversions, forms)                                             recordings)
        ▲
        └─ GET /api/analytics/status ◀── tracking level, cached ── usage check ─▶ HogQL query API
                                                                                       ▲
Admin browser ── /admin (login) ──▶ proxy.ts + route checks ──▶ /api/admin/* ── HogQL ─┘
                                     (session cookie)            (cached 5 min, private key)
```

- **Browser:** `components/analytics/AnalyticsProvider.tsx` loads `posthog-js` only after consent, with
  autocapture off, and only once the browser is idle after the page has loaded (or at the first tap or key
  press, at most 3 s later). Measuring starts at once; the page view and anything else from that short gap
  wait in a small buffer and are sent with their original time and URL. The session recorder starts at the
  next idle moment. `lib/analytics/client/engagement.ts` measures each page view in memory and sends a
  cumulative `page_engagement` summary when the page is left or hidden, plus a checkpoint when active time
  first passes 10 s, 60 s and 4 min. It covers active time, sections, scroll, clicks, sampled movement and
  Web Vitals. Most page views are shorter than 10 s and send one summary, which keeps the event count low.
- **Server:** `lib/analytics/server/*` runs a handful of HogQL queries per date range (page views, engagement
  summaries, interactions, totals) and caches them for 5 minutes. `lib/analytics/aggregate/*` turns the rows
  into every report. Those functions are pure and unit-tested.
- **Dashboard:** `app/admin/(panel)/analytics/*` with views in `components/admin/views/*`. The charts are plain
  SVG and HTML, with no chart library.

No database is needed. Custom conversions are stored as PostHog Actions.

## Setup

1. **Create a PostHog account** at <https://eu.posthog.com/signup> (EU region). The free plan needs no card.
2. **Project settings** (PostHog → Settings → Project):
   - *General*: copy the **Project API key** (`phc_…`) and the **Project ID**.
   - *Autocapture & heatmaps*: turn off **autocapture**, **heatmaps**, **dead clicks** and **web vitals**.
     The site sends its own aggregated versions, so these would only cost extra events.
   - *Session replay*: turn on **Record user sessions** (the site still decides per visit, after consent),
     **mask all inputs**, and leave **network/console capture** off. A **minimum duration** of 2–5 seconds
     saves recordings.
   - *IP data capture*: turn on **Discard client IP data** if you do not want IP addresses stored. Check
     whether country data is still filled in afterwards: see [Known limitations](#known-limitations).
   - *Data retention*: the free plan keeps events for 1 year and recordings for about 1 month.
3. **Billing limits** (Organization → Billing): set a **$0 billing limit** for Product analytics and Session
   replay. This is the hard stop if the site's own protection is ever exceeded.
4. **Personal API key** (Account → Personal API keys → Create): scopes **`query:read`**, **`action:read`** and
   **`action:write`**, limited to this project. It is used only on the server.
5. **Admin login:** run `npm run admin:hash`, enter a strong password, and copy the two lines it prints.
6. **Environment variables:** set them in `.env.local` for local use and in Vercel → Project → Settings →
   Environment Variables for production (see `.env.example`):

   | Variable | Where | Required |
   |---|---|---|
   | `NEXT_PUBLIC_POSTHOG_KEY` | browser + server | yes |
   | `NEXT_PUBLIC_ANALYTICS_HOSTS` | browser | yes (e.g. `sportify.academy,www.sportify.academy`) |
   | `POSTHOG_PERSONAL_API_KEY` | server only | yes |
   | `POSTHOG_PROJECT_ID` | server only | yes |
   | `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET` | server only | yes |
   | `KV_REST_API_URL`, `KV_REST_API_TOKEN` (shared security store, see [Security](#security)) | server only | strongly recommended |
   | `ANALYTICS_BILLING_PERIOD_START` (exact billing period start from PostHog, e.g. `2026-11-28T10:48:00Z`) | server only | recommended |
   | `ANALYTICS_*`, `POSTHOG_API_HOST`, `NEXT_PUBLIC_POSTHOG_*_HOST`, `ADMIN_SESSION_HOURS` | server / browser | optional |

7. **Redeploy.** `NEXT_PUBLIC_` values are built into the page code.
8. Open `https://sportify.academy/admin`, sign in, and check **Settings**. Every item under *Connection*
   should be green.

Local development: tracking is off on `localhost` unless `NEXT_PUBLIC_ANALYTICS_HOSTS` includes `localhost`.
Use a separate PostHog project for testing so test data does not mix with real data.

## What is collected

Only after the visitor accepts analytics. The ID is random and stored in a first-party cookie and local
storage (`ph_<key>_posthog`). No person profiles are created (`person_profiles: identified_only`, and the
site never identifies anyone).

| Event | When | Properties (besides PostHog's standard browser, OS, screen, referrer and session id) |
|---|---|---|
| `$pageview` | each page, including client-side navigation | sanitised URL and path, `paid_click_id` (true/false) |
| `$pageleave` | leaving a page | sanitised URL |
| `page_engagement` | page hidden or left, and checkpoints at 10 s / 60 s / 4 min of active time (≤ 5 per page view; cumulative, so the dashboard keeps only the highest `seq` per `pv_id`; `trigger` = `checkpoint`, `hidden` or `final`) | `path`, `device_type`, viewport, page height, `active_ms`, `total_ms`, `max_scroll_pct`, `sections[]` (id, active ms, clicks, reached, position), `last_section`, `clicks[]` (≤ 60: section, element key, relative position, type, dead/rage flags, button or link text), `mouse[]` (≤ 400 grid cells with counts), Web Vitals (`lcp`, `inp`, `cls`, `fcp`, `ttfb`), `load_ms`, `js_errors` |
| `conversion` | WhatsApp, phone, email, booking, CTA, external link or download click; form sent; custom selector | `conversion_type`, `label` (button text), `section`, `path`, `booking_intent`, `target_host` (host only), `form_id`, `custom_name` |
| `form_start` | first focus in a form | `form_id`, `path` |
| `form_abandon` | started but not sent when the page ends | `form_id`, `path`, `fields_touched`, `last_field` (field **name**) |
| `form_error` | a form reported that sending failed | `form_id`, `path` |
| `js_error` | an uncaught JavaScript error (≤ 3 different per page view) | message (≤ 200 characters), script path |
| Session recording | only with separate consent, sampled | DOM snapshots with every input and `[data-sensitive]` element masked in the browser |

**Never collected:** form values, passwords, payment data, tokens, the full URL of mailto/tel/WhatsApp links,
email addresses or phone numbers, precise location, and admin pages.

## Privacy

- **Consent first.** `posthog-js` is not even downloaded before consent. Reject is as prominent as Accept.
  Visitors can change or withdraw consent on `/cookies` ("Your analytics choices"). Withdrawing stops
  tracking, stops recording and deletes the stored ID from the browser.
- **Do Not Track and Global Privacy Control** are honoured: no banner and no tracking.
- **URL sanitising** (`lib/analytics/sanitize.ts`, applied in `before_send` to every property whose name
  ends in `url`, `referrer` or `pathname`): only `utm_*` and `ref` parameters are kept. Fragments,
  credentials and every other parameter are removed. Path segments that look like emails, long numbers or
  tokens become `:redacted`. Ad click IDs (gclid, fbclid…) are reduced to `paid_click_id: true`.
- **Masking.** Recordings mask every input, textarea and select, plus anything marked `data-sensitive`. The
  forms carry `data-sensitive`. Mark any other private element with `data-sensitive`, or block it from
  recordings entirely with `data-analytics-block-replay`.
- **Exclusions.** Tracking is off for `/admin` and `/api`, in heatmap previews, in frames, in browsers that
  signed in to the admin panel, on hosts not listed in `NEXT_PUBLIC_ANALYTICS_HOSTS`, and for automated
  browsers (`navigator.webdriver`). PostHog's own bot filter applies too.
- **EU hosting:** events go straight to `eu.i.posthog.com` (Frankfurt).
- **Retention and deletion:** PostHog keeps events for 1 year (free plan) and recordings for about 1 month.
  Visitors can see their anonymous ID on `/cookies`. To delete someone's data, search that ID in PostHog
  (Activity / People) and delete it, or ask PostHog support. The dashboard never reads further back than
  `ANALYTICS_RETENTION_DAYS`.

### Privacy policy updates (for the client's lawyer)

`content/en/legal.ts` now has a filled-in **Analytics** section on the Cookie Policy page and mentions PostHog
under "Who receives data" in the Privacy Policy. Both still carry the lawyer TODO marker. The lawyer should
confirm or cover:

- the legal basis (consent) and PostHog Inc. as processor, with its DPA (<https://posthog.com/dpa>) and EU hosting;
- the cookies and storage keys: `ph_<project key>_posthog` (analytics ID and session) and
  `sa_analytics_consent` (the visitor's choice). The `sa_*` keys in session storage are technical only;
- session recordings, which are sampled, masked and kept about 1 month;
- retention: 1 year for events;
- how to withdraw consent (the `/cookies` page) and how to request deletion (quote the anonymous ID);
- whether UAE PDPL requirements need anything beyond this, given the EU data transfer.

## Free-tier protection

PostHog free plan (checked on posthog.com/pricing, November 2026): **1,000,000 events**, **5,000 session
recordings** and 100,000 exceptions per month; 1 project; 1 year retention; no card needed.

| Measure | Where |
|---|---|
| Autocapture, PostHog heatmaps, dead clicks, web vitals, exceptions and surveys off | `tracker.ts` init |
| One summary event per page view instead of an event per scroll, click or movement | `engagement.ts` |
| Movement sampled every 150 ms into a 10×10 grid per section (≤ 400 cells per page view) | `engagement.ts` |
| Caps: 60 clicks and 5 snapshots per page view, 3 JS errors per page view, 400 events per visit | `constants.ts` |
| Duplicate prevention: same interaction within 1.5 s sent once; snapshots deduplicated by `pv_id` | `tracker.ts`, `model.ts` |
| Event batching by posthog-js; exit-time events via `sendBeacon` | posthog-js, `tracker.ts` |
| Session recording sampling (`ANALYTICS_REPLAY_SAMPLE_RATE`, default 20% of consenting visits) | `tracker.ts` |
| Usage check against limits for the current billing period, with projection | `aggregate/usage.ts` |
| Automatic levels: **full**; **reduced** at 80% of a limit or when the pace would pass it (no recordings, no movement); **paused** at 95% of events | `server/trackingStatus.ts` |
| Fails safe: if usage cannot be checked (no API key, PostHog unreachable, query error), tracking runs **reduced**, or stays **paused** if the last successful check said so. Unknown recording usage stops new recordings. The browser also falls back to reduced if it cannot fetch the level. Fallbacks are cached for 1 minute only | `server/trackingStatus.ts`, `tracker.ts` |
| Usage counted from PostHog's exact billing period start (UTC day and minute, `ANALYTICS_BILLING_PERIOD_START`), independent of the dashboard time zone. Test events count too, because PostHog bills them | `aggregate/usage.ts` |
| Usage warnings and bars in Settings | `SettingsView.tsx` |
| Server cache (5 min reports, 15 s real-time, 10–15 min usage) and at most 2 concurrent PostHog queries (PostHog allows 3) | `server/cache.ts`, `server/posthog.ts` |
| Rate limits: dashboard 240 req/min per admin, forced refresh 10/min, status 60/min per IP | `server/rateLimit.ts` |
| Hard stop: $0 billing limit in PostHog | PostHog settings |

Browsers re-check the tracking level about every 10 minutes (session cache, plus a 5–10 minute CDN cache),
so a small overshoot is possible. The $0 billing limit covers that.

Rough estimate: about 3–4 events per page view (page view, page leave, engagement, sometimes a conversion).
1 million events is therefore roughly 250,000 page views a month from consenting visitors.

## Metric definitions

| Metric | Definition |
|---|---|
| Unique visitors | Distinct anonymous browser IDs in the period. One person on two devices counts twice. |
| Total visitors | Visitor-days: a visitor counts once per day they visit. |
| Visit (session) | PostHog session: ends after 30 minutes without activity. |
| Visit duration | First page view to last recorded activity of the visit. |
| Active time | Time with the tab visible and input (scroll, pointer, key, touch) in the last 30 s. |
| Section viewing time | Active time while the section is ≥ 50% visible, or fills ≥ 50% of the viewport (tall sections). |
| Reached (section) | The section met the visibility rule at least once in the page view. |
| Bounce | A visit with 1 page view, no goal conversion and under 10 s active time. |
| Returning visitor | Seen before the period started, or more than one visit in the period. |
| Exit rate | Visits ending on the page ÷ views of the page. |
| Conversion rate | Visits with at least one goal conversion ÷ visits. Page: visits that saw the page and converted. |
| Scroll depth | Deepest point seen: (scroll position + window height) ÷ page height. |
| Dead click | A click on an interactive-looking element with no DOM change (section, header or body), navigation, scroll or focus change within 1 s. Links that open new tabs or other apps are not tested. |
| Rage click | 3 or more clicks within 1 s inside a 30 px radius. |
| Active now (real-time) | Visitors with any event in the last 5 minutes. |
| Web Vitals | 75th percentile, measured with Next.js `useReportWebVitals`. |
| Traffic channel | From the first page of the visit: paid click ID or paid `utm_medium` → Paid; email medium → Email; social medium or domain → Social; search engine → Organic; other site → Referral; none → Direct. |

Breakdowns are computed from up to 50,000 rows per data type and period. If a period has more, the
dashboard says so and uses the most recent rows. Totals for page views, visitors and visits are always exact.

## Heatmaps

The admin page loads the real page in a same-origin iframe (`?sa_preview=1`, which disables tracking and the
banner) at the chosen device width (1440, 820 or 390 px) and draws on top of it.

- **Stable identifiers first** (`lib/analytics/dom.ts`). Sections use `data-analytics-section`, then a stable
  `id`, then `aria-labelledby`, then their heading text, then their position. Elements use
  `data-analytics-id`, then a stable `id`, then a short tag path from the section. A click is drawn on its
  element if found, else at its position in the section, else at its page position. So responsive
  layouts and content changes stay aligned, and the summary says how many points needed a fallback.
- Add `data-analytics-section="name"` to new sections and `data-analytics-id="name"` to important buttons
  to keep them stable through redesigns.
- **Fixed elements** (header, WhatsApp button) are drawn on a fixed layer, so they line up while scrolling.
- **Click / dead / rage / movement:** density heatmap (blue → green → yellow → orange → red).
- **Scroll:** bands coloured by the share of page views reaching each depth, plus 25/50/75/100% markers, the
  fold and the average deepest point. **Attention:** each section coloured by average active viewing time.
  This is visibility-based, not eye tracking. **Exits:** the section most in view when the page view ended.
  That shows where visitors were, not why they left.

## Behavior Insights rules

Defined in `lib/analytics/aggregate/insights.ts` (`INSIGHT_THRESHOLDS`). Each insight shows the measured
observation and its numbers, and separately lists *possible* explanations, which are not verified.

| Insight | Rule |
|---|---|
| Section with many visit endings | ≥ 20 visit endings on the page, and a section holds ≥ 20% of them and ≥ 2× an even share |
| Low section engagement | Reached ≥ 30 times and < 35% of the page's average section viewing time |
| High attention, no conversions | Reached ≥ 30 times, ≥ 1.5× average attention, 0 goals from the section while other sections convert |
| Rarely reached content | ≥ 50 page views and reached by < 25% (footer excluded) |
| Rage clicks | ≥ 3 page views with rage clicks on the same element |
| Possibly broken element | Interactive, ≥ 5 dead clicks and ≥ 30% of its clicks dead |
| Form abandonment | ≥ 10 starts and ≥ 50% not sent |
| High bounce | ≥ 30 entrances and bounce rate ≥ site average + 20 points |
| Slow page | ≥ 20 samples and LCP p75 > 2.5 s (low) or > 4 s (high) |
| High traffic, low conversion | In the top 25% by views, ≥ 50 views, and conversion < 50% of the site rate |

## Conversions

Detected automatically (`lib/analytics/client/interactions.ts`):

| Type | How it is detected | Goal? |
|---|---|---|
| Form submission | A form calls `reportFormResult` after it is sent. The site currently has no forms, so this stays at zero. | yes |
| WhatsApp / phone / email click | `wa.me`/`whatsapp.com`, `tel:`, `mailto:` links | yes |
| Booking click | Button-styled link or button whose text says book/schedule/register…, or `data-analytics-conversion="booking"` | yes |
| CTA click | Any button-styled link or button (background or border, padding), or `data-analytics-cta` | no |
| External link / file download | Another host, or a file extension or `download` attribute | no |
| Custom | Defined in admin Settings (see below) | yes |

**Custom conversions** (admin → Settings) are stored as PostHog Actions named `[Sportify dashboard] …`:

- *Page visit*: a path, with `*` for subpages. Evaluated from page views, so it also applies to past data.
- *Click on element*: a CSS selector. Browsers fetch it from `/api/analytics/status` and report matching
  clicks as `conversion` events, so it applies from then on.
- *Click with label*: text contained in a tracked click's label. Also applies to past data.

Appointment *confirmations* cannot be tracked. Bookings happen in WhatsApp, outside the site.

## Security

- `proxy.ts` blocks `/admin/*` and `/api/admin/*` without a validly signed session. Every admin page and API
  route checks the session again on the server, including whether it was signed out (`lib/auth/admin.ts`).
- **Shared security store.** Vercel runs many serverless instances that share no memory, so login limits and
  "this session was signed out" are kept in a free Upstash Redis database (`KV_REST_API_URL` /
  `KV_REST_API_TOKEN`; `lib/server/sharedStore.ts`, plain REST calls, no extra package). Setup: Vercel →
  project → Storage → Create → *Upstash for Redis* → Free plan → connect to this project (Production), then
  redeploy. Do not add a payment method or upgrade the database: the free plan then cannot cost anything. Use
  is tiny (one command per login attempt and per admin request). Settings → *Admin security* shows whether it
  is connected. **Without it** the site still works, but login limits are per instance and signing out cannot
  invalidate a copied cookie on other instances (it stays valid until it expires); this cannot be solved
  without shared storage.
- Sessions are HMAC-SHA256 signed tokens in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production),
  12 hours by default. Each has a random id that is registered in the shared store at sign-in and deleted at
  sign-out, so a copied cookie stops working everywhere at once. If the store is configured but unreachable,
  admin access is denied (fails closed). Sessions also carry a fingerprint of the password hash, so changing
  `ADMIN_PASSWORD_HASH` signs everyone out (with or without the store); so does changing `ADMIN_SESSION_SECRET`.
- Passwords are stored only as scrypt hashes. Comparisons run in constant time. Cross-site POSTs are rejected.
- **Login limits** (`lib/auth/loginLimiter.ts`, 15-minute windows, shared across instances with the store):
  a successful sign-in gives the browser a signed *device cookie* (sent only to the login API, 180 days).
  Browsers with one get their own bucket of 10 attempts, which nobody else can use up, even from the same IP.
  Browsers without one are limited to 5 attempts per IP (IPv6 per /64) and 30 together. So an attacker can
  at most delay sign-ins from browsers that have never signed in before, never lock out the administrator's
  usual browser. Buckets are checked atomically, and rejected attempts count nowhere else. If the store is
  unreachable, per-instance limits apply instead (never no limits).
- **Content Security Policy** on every admin page (`lib/auth/csp.ts`): scripts only with a fresh per-request
  nonce (`'strict-dynamic'`), no eval, connections, frames, forms and `<base>` same-origin only, no plugins,
  and no framing (`frame-ancestors 'none'`). Inline style attributes are allowed because React renders them
  for charts; styles cannot run code. Admin API responses send `default-src 'none'`. Public pages are not
  affected.
- Admin responses also send `no-store`, `noindex`, `X-Frame-Options: DENY`, `nosniff`,
  `Cross-Origin-Opener-Policy: same-origin` and a restrictive `Permissions-Policy`. `robots.txt` disallows
  `/admin` and `/api/`.
- The PostHog personal API key exists only on the server. HogQL values are validated and escaped
  (`str()`/`int()`); paths must match a strict pattern.
- The public `/api/analytics/status` endpoint returns only the tracking level, the sampling rate and custom
  CSS selectors. It contains no analytics data.

## Testing

```
npm test           # unit tests (Vitest): sanitising, channels, ranges, auth, shared store, login limits, session
                   # revocation, CSP, tracking in jsdom (idle loading, checkpoints), forms (no values), consent,
                   # aggregation, heatmaps, funnels, insights, billing periods, fail-safe levels, test-traffic
                   # exclusion in every report, CSV
npm run test:e2e   # end-to-end tests in real Chrome against a production build, a local PostHog stand-in and a
                   # local Upstash REST stand-in (tests/e2e/mock-redis.mjs)
```

The end-to-end suite (`tests/e2e/run.mjs`) builds the site with test-only settings and starts it. It then runs a
mock PostHog (`tests/e2e/mock-posthog.mjs`) that receives the real events from `posthog-js` and answers the
dashboard's HogQL queries from them. It covers consent (before, reject, accept, withdraw), page, section,
click and movement tracking, form start and abandon without values leaving the browser, mobile
classification, WhatsApp conversions, preview mode, admin redirects and 401s, forged cookies, wrong
passwords, cross-site login, login rate limiting, lockout resistance (known device signs in during a distributed
attack), admin CSP (nonces on every script, no violations on any dashboard page), copied cookies rejected after
sign-out, fail-closed access while the store is down, engagement checkpoints surviving a killed browser, the
homepage H1, sign-in and sign-out, every dashboard view, heatmap drawing
(all types, desktop and mobile), CSV export, custom conversions, admin browser exclusion, phone layout, and
that every public page still renders. It needs Google Chrome (`CHROME_PATH` to override). Pass
`--screens <dir>` to save screenshots.

The mock checks the full data flow, but it is not PostHog. Before relying on the dashboard, check it once
against your real project (see below).

## Known limitations

- **Real PostHog not tested here.** The HogQL queries use documented tables and functions (`events`,
  `raw_session_replay_events`, JSON properties) but were verified only against the local stand-in. After
  setup, open each dashboard page once. If a page shows a PostHog error, the message names the query.
- **Recordings open in PostHog** rather than being embedded. PostHog's embed needs a public share link per
  recording, which conflicts with the privacy goals. The links require a PostHog login.
- **"Recorded" markers** depend on PostHog's `raw_session_replay_events` table. If it cannot be queried, the
  dashboard says so and links every visit to PostHog anyway.
- **Country and region** come from PostHog's GeoIP. With "Discard client IP data" on, check that they are still
  filled in. PostHog also adds city-level properties to raw events. The dashboard never reads or shows
  them, but they exist in PostHog. To avoid them entirely, disable GeoIP in PostHog (data pipeline /
  transformations).
- **Visitors who decline, block scripts, or use Do Not Track** are not counted. Ad blockers often block
  `eu.i.posthog.com`. A first-party reverse proxy (PostHog docs: "Next.js rewrites") would reduce that, at
  the cost of Vercel bandwidth. Set `NEXT_PUBLIC_POSTHOG_API_HOST` to the proxy path if you add one.
- **Exit-time data** (`page_engagement`, `form_abandon`) relies on `pagehide`/`visibilitychange` and
  `sendBeacon`. If the whole browser is closed or killed before that beacon leaves, the dashboard keeps the
  last checkpoint (10 s / 60 s / 4 min of active time), so at most the time since then is lost. A form
  abandonment at that moment cannot be recovered.
- **Idle loading.** If a visitor leaves within the first moments of their first page, before the browser
  was idle and before any tap or key press (at most 3 s), that page view is not sent. Such visits are bounces
  of under 3 s.
- **INP/LCP** are not reported by some browsers (older Safari), so samples differ by metric. Page load time is
  measured only for the first page of a visit.
- **Homepage intro (desktop)** uses scroll-driven animations, so heatmap positions inside that block are
  approximate while it animates.
- **Usage counts** come from the `events` table for the configured billing period (all events, including test
  traffic, because PostHog bills them). PostHog's billing page is the source of truth: it may exclude a few
  non-billable event types, so this check errs on the high side.
- **Dashboard rate limits and caches are per server instance** (dashboard requests, the public status endpoint,
  report caches). They protect PostHog's query quota, not security. Login limits and sessions are shared
  across instances when the shared store is configured.
- **Attack traffic and the free store quota.** Each login attempt that passes the per-instance shield costs one
  Upstash command. A very large distributed attack could use up the free monthly quota; the store then refuses
  commands, login limits fall back to per instance, and admin access fails closed until the next month or until
  the attack stops. Vercel's platform DDoS protection applies before this.
- **One admin account.** For several people, share the account or extend `lib/auth`.

## Troubleshooting

- Set `localStorage.sa_debug = "1"` in the browser console on the public site. Every analytics event is then
  logged and the PostHog instance is available as `window.__saPosthog`.
- No banner? The host must be in `NEXT_PUBLIC_ANALYTICS_HOSTS`, the browser must not send DNT/GPC, and the
  browser must not be marked internal (admin sign-in). Settings → Internal traffic shows this browser's state.
- Dashboard says "not connected": check `POSTHOG_PROJECT_ID`, `POSTHOG_PERSONAL_API_KEY` and its scopes,
  then redeploy.
