# Workers Free compatibility assessment (PR #41, 2026-12-17)

**Question:** can the production Worker (`wrangler.production.jsonc`, commit 5de1483 on 859264f)
run NIGHTLIFEZ's launch flows on the Cloudflare **Workers Free** plan?

**Answer:** no, not reliably. Every server-rendered page and every essential organiser and
ticketing action exceeds the Free plan's 10 ms CPU limit, most of them several times over. Only
the WhatsApp webhook and the health check plausibly fit. Cron fits only while it has no pass to
send.

## Free plan limits (Cloudflare docs, read 2026-12-17)

- **CPU time:** 10 ms per HTTP request and 10 ms per Cron Trigger. Waiting on the database or `fetch` is not counted. Isolates tolerate *occasional* overruns; consistent ones are terminated with "exceeded CPU time limit".
- **Requests and subrequests:** 100,000 requests a day; 50 subrequests per request.
- **Cron and startup:** 5 Cron Triggers per account; 1 s startup.
- **Worker size:** 64 MiB uncompressed. Since 2026-09-04 there is no compressed limit, so the 14.6 MiB bundle fits.
- **Config:** `limits.cpu_ms` in `wrangler.production.jsonc` (30000) is a Paid-plan setting. It must be removed for a Free deployment.

## Method and evidence class

**No Cloudflare measurement exists yet.** The Worker has not been deployed; the owner hasn't approved a deploy.

These are **local workerd measurements**: the real Workers runtime, run by `wrangler dev`.

**Setup:**
- Build: the production config, built in production mode (`NIGHTLIFEZ_ENV=production`).
- Data: a throwaway local PostgreSQL database `nlz_cpu_*`, filled through the app's own services by `scripts/cf-free/fixture.ts`. It holds a published event, a booking with a UTR claim, organiser bank-credit approval with 2 tickets issued, a pending claim, an organiser and a platform admin.
- Database connection: through the Hyperdrive binding's local emulation.

**Measurement:** `scripts/cf-free/measure_cpu.py` reads the workerd processes' own CPU time
(`proc_pid_rusage`) around a batch of identical requests. It subtracts idle CPU and divides by
the batch size.

**Corrections and caveats:**
- **Local overhead:** a hello-world Worker costs 5.9–7.7 ms per request in this accounting (dev proxy, router, Hyperdrive emulator); on Cloudflare it costs well under 1 ms. The "net" column subtracts 6.5 ms.
- **Hardware:** an Intel i7-8850H (2018), native x86_64. Cloudflare's servers are likely faster per core, so real numbers may be lower, possibly around half. The conclusion holds even at half.
- **"First" column:** the first request in a fresh isolate (module loading). Cloudflare counts some of this too.

## Results (ms CPU per request)

| Route | Local measured | Net (−6.5) | First | Free (10 ms) |
|---|---:|---:|---:|---|
| `GET /` homepage | 92.9 | **86** | 705 | ✘ |
| `GET /events` | 45.8 | **39** | 55 | ✘ |
| `GET /events/<slug>` | 44.9 | **38** | 80 | ✘ |
| `GET /events/<slug>/book` | 39.7 | **33** | 57 | ✘ |
| `GET /api/events` | 23.6 | **17** | 28 | ✘ |
| `GET /api/locations` | 19.6 | **13** | 127 | ✘ (marginal) |
| `POST /api/auth/signin` (organiser, scrypt) | 64.0 | **58** | 82 | ✘ |
| `GET /api/auth/me` (session check) | 14.9 | 8 | 22 | borderline |
| `GET /organiser` page | 25.9 | **19** | 49 | ✘ |
| `GET /api/organiser/payment-inbox` | 21.2 | **15** | 37 | ✘ |
| `POST /api/organiser/payment-inbox/decision` (approve, issues ticket; 1 sample) | 36.3 | **30** | — | ✘ |
| Same approval repeated → `ALREADY_CONFIRMED` (idempotent; 1 sample) | 30.4 | **24** | — | ✘ |
| `GET /admin` page | 27.3 | **21** | 30 | ✘ |
| `GET /api/admin/overview` | 42.3 | **36** | 46 | ✘ |
| `POST /api/staff/scan` first scan → VALID (2 samples) | 31.9 / 25.5 | **25 / 19** | — | ✘ |
| `POST /api/staff/scan` duplicate → ALREADY_USED | 25.3 | **19** | 28 | ✘ |
| `GET /api/bookings/:id/passes/pdf` (2-ticket PDF) | 58.6 | **52** | 511 | ✘ |
| `GET /api/webhooks/whatsapp` challenge | 13.6 | 7 | 22 | ✓ likely |
| `POST /api/webhooks/whatsapp` signed inbound message | 12.5 | 6 | 13 | ✓ likely |
| `GET /api/health` | 14.3 | 8 | 17 | ✓ likely |
| `GET /api/cron/expire-holds` (nothing due) | 18.8 | **12** | 29 | ✘ (marginal) |
| hello-world Worker (baseline) | 5.9–7.7 | 0 | — | ✓ |

**Functional checks:**
- Both tickets scanned VALID the first time; the duplicate scan returned ALREADY_USED.
- Approval issued exactly one ticket; the repeat issued none.
- The stale-UTR guard rejected an approval with the wrong UTR (409).

**Cron recovery:** the `*/5` sweep also sends any queued pass, which renders the PDF first
(`dispatchClaimed` → `renderPasses`). A sweep with a pass to send costs roughly the PDF cost
(about 50 ms) on top.

## Why

- **Next.js floor:** the floor for any route through OpenNext is about 6–7 ms (router + middleware), leaving about 3 ms for application work on Free.
- **No page cache:** pages are server-rendered on every request. PR #41 has no incremental cache, so the prerendered pages are rendered again each time.
- **Password check:** organiser sign-in verifies scrypt (N=16384), about 50 ms by design. Weakening it is not acceptable.
- **PDF:** pdf-lib layout plus QR vector drawing, about 50 ms for 2 tickets.

## Not acceptable as workarounds

- Lowering scrypt cost or skipping password verification.
- Skipping the HMAC check on scan or webhook.
- Skipping the bank-credit confirmation.
- Moving checks to the client.
- Relying on Cloudflare's occasional-overrun tolerance for routes that exceed the limit every time.

## Smallest safe options

1. **Workers Paid (US$5/month minimum)**: no code change; this PR works as is. *Recommended.*
2. **Free plan plus page caching**: add an OpenNext incremental cache (static-assets cache for build-time pages, or the free KV/R2 tiers) so public pages are served from cache, not rendered.
   - It would bring the homepage, events and event pages near the asset cost.
   - It does **not** fix sign-in, inbox, approval, scan, PDF or admin, which are dynamic by nature. Those still need a host with more than 10 ms of CPU.
3. **Split hosting**: Free Worker for public pages, webhook and health, plus a separate Node host for organiser, admin, scanning, PDF and cron. That means two deployments, two sets of secrets, cross-host sessions and a second always-on server, which is more cost and risk than option 1.

## To settle with real Cloudflare numbers

Deploy the **preview** Worker (`nightlifez-web-preview`, staging database only, no secrets from
production, no domain) to the Free account. Exercise these routes, then read Workers & Pages →
Metrics → CPU time, and the `exceededCpu` outcomes in Observability. This needs owner approval and
`wrangler login`.
