# Sportify Academy website

Next.js (App Router), TypeScript and Tailwind CSS. All public pages are static. Deploy on Vercel.
A private analytics dashboard lives at `/admin` (see [Analytics dashboard](#analytics-dashboard)).

## Commands

```
npm install
npm run dev           # local site at http://localhost:3000
npm run build         # production build
npm run lint
npm run typecheck
npm run todos         # list every [TODO: ...] marker left in /content
npm run placeholders  # recreate placeholder images (overwrites public/placeholders and og-image.png)
npm test              # unit tests (Vitest)
npm run test:e2e      # end-to-end tests in Chrome (builds the site with test settings)
npm run admin:hash    # create the admin password hash and session secret
```

Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_FORM_WEBHOOK_URL`, plus the analytics values below.

## Editing content

All wording, prices, FAQs, partners and figures are in `/content/en`.

| To change | Edit |
|---|---|
| Packages, prices, helper rules | `content/en/packages.ts` |
| Figures | `content/en/stats.ts` |
| Parent FAQ | `content/en/faq.ts` |
| B2B pages | `content/en/b2b/*.ts` |
| Forms | `content/en/forms.ts` |
| WhatsApp messages per page | `content/en/whatsapp.ts` |
| Photos | `content/en/images.ts` and `public/placeholders/` (homepage hero: `public/hero/`) |
| Videos | `content/en/testimonials.ts` |
| Address, phone, menus | `content/en/site.ts` |

Any text written as `[TODO: ...]` shows as an amber marker on the page. Delete the marker when the fact is confirmed.
FAQ answers with a TODO are kept out of the FAQPage search data until then.

## Form data

Every form sends a JSON POST to the webhook. It includes the form fields, plus:

- `source`: `booking-home`, `booking-assessments` (and so on for each page), `schools`, `nurseries`, `companies`, `clubs`, `report-qr` or `contact`
- `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, when present. UTMs from the landing page are kept for the whole visit.
- `page` and `submitted_at`

Forms show success only when the webhook answers with a 2xx status.

## Adding Arabic later

Add `content/ar` with the same shape as `content/en`, add locale routing, and set `lang` and `dir` from `lib/i18n.ts`.
Layouts already use logical CSS (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`).

## Performance note

Lighthouse scores were measured with very small placeholder images. Real photos are heavier.
`next/image` resizes them, but test again after replacing them. The B2B and About pages are the ones to watch, because a photo is their largest element on mobile.

If you replace a photo but keep its file name, your local site can keep showing the old one. Delete `.next/cache/images` and `.next/dev/cache/images`, then reload.

## Analytics dashboard

Visitor analytics use [PostHog](https://posthog.com) (EU Cloud, free plan) and are shown in a private admin panel at
`/admin/analytics`: Overview, Real-Time, Visitors, Pages, Heatmaps, Session Recordings, Visitor Journeys,
Behavior Insights, Conversions, Traffic Sources, Performance and Settings. CSV exports are available on most pages.

Nothing is tracked until a visitor accepts the consent banner. Form values are never collected. Visitors can change
their choice on `/cookies`. **The full guide is in [docs/ANALYTICS.md](docs/ANALYTICS.md)**: setup, the data
collected, privacy and policy notes, free-tier protection, metric definitions and known limitations.

### Setup in short

1. Create a PostHog project in the **EU** region. In its settings turn off autocapture, heatmaps, dead clicks and web
   vitals, turn on session recording with "mask all inputs", and set a **$0 billing limit** under Organization → Billing.
2. Create a **personal API key** with the scopes `query:read`, `action:read` and `action:write`.
3. Run `npm run admin:hash` to create the admin password hash and session secret.
4. Set the environment variables from `.env.example` in Vercel (`NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_ANALYTICS_HOSTS`,
   `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID`, `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET`).
5. Redeploy, open `/admin`, sign in, and check **Settings**.

### Deployment notes

- Public pages stay static. The admin panel and `/api/*` routes run as Vercel functions on the free Hobby plan.
- `proxy.ts` protects `/admin` and `/api/admin`. Every admin route checks the session again on the server.
- The PostHog personal API key is server-only. Never give it a `NEXT_PUBLIC_` prefix.
- Signing in to `/admin` marks that browser as internal, so your own visits are not counted.
- Give new sections `data-analytics-section="name"` and important buttons `data-analytics-id="name"`, so heatmaps stay
  aligned through redesigns. Mark private content with `data-sensitive` to mask it in recordings.

