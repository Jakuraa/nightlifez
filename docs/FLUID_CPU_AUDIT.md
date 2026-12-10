# Fluid Active CPU audit (2026-12-10)

Branch `perf/fluid-active-cpu-audit` off `origin/main` 9178645. Draft PR; not merged, nothing
promoted, no production writes.

Status labels: **measured** (numbers taken here), **implemented / tested**, **blocked**.

## 0. Production is down (observed 2026-12-10 14:40 IST)

- `https://nightlifez.com/` and the production deployment URL answer **HTTP 402
  `DEPLOYMENT_DISABLED`** ("Payment required").
- Pushing this branch produced the GitHub status **"Vercel – nightlifez: Account is blocked"**
  (same for `district-app-research`). No Preview deployment was created.
- The team is on **Hobby**. This is Vercel's usage block. Only the owner can lift it in the
  Vercel dashboard (upgrade to Pro, or wait for the usage window to reset). This PR lowers the
  CPU that caused it. It cannot unblock the account by itself.

## 1. Route ranking: what Vercel would tell us, and what it did not

**Blocked.** I tried every Vercel source for 7-day per-route CPU and invocations:

| Source | Result |
|---|---|
| MCP `get_observability_schema` / observability query | 404 `Observability Data not found` |
| CLI `vercel metrics vercel.function_invocation.function_cpu_time_ms` (grouped by `route`, and ungrouped) | `payment_required`: Observability Plus (Pro/Enterprise) needed |
| Runtime logs, 7 days | Hobby keeps **1 hour**; the last hour had 0 records (deployment disabled) |
| CLI `vercel logs` request logs, 24h | 0 records |
| CLI `vercel usage` | `Costs not found (404)` |

So the ranking below comes from the code: requests per active user × CPU per request,
measured on a local production build (section 3). Read it as an estimate. Use the real ranking
once Pro or Observability Plus is on: `vercel metrics … --group-by route -a sum --since 7d`.

| Rank | Route | Why it is expensive (before) | Calls driven by |
|---|---|---|---|
| 1 | `GET /api/checkout/{kind}/{id}` (waiting screen) | Every 5 s for as long as the tab is open: 720 calls/h per waiting buyer. Each ran an expiry **write** sweep. | Each buyer waiting for the organiser's Confirm (minutes to hours) |
| 2 | `GET /api/checkout/quote` | Every 15 s per open picker; each ran the UPI expiry **write** sweep | Each buyer on a picker |
| 3 | `GET /api/locations` | **70 ms CPU per call.** It loads and maps all ~5,000 active cities on every keystroke search. | City picker / location directory |
| 4 | Every public page (`/`, `/events`, `/events/[slug]`, venue, artist, search, checkout, book) | Full-table `events` + `ticket_tiers` + `offers` read on every render, just for the header city list | All anonymous traffic |
| 5 | `GET /api/bookings` | Expiry write sweep per call. The wallet-token branch scanned the 100 newest bookings to find one. | My bookings |
| 6 | Middleware | Invoked for every `/art`, `/brand`, `/icons`, `sw.js`… asset, only to return early | Every page view |

## 2. What changed (implemented, tested)

1. **Waiting-screen polling** (`CheckoutFlow.tsx`, shared `checkout.ts`). The delay starts at
   10 s and grows ×1.5 per poll up to 30 s. Polling pauses while the tab is hidden (one refresh
   and a delay reset on return). It stops on any final state, and after a 30-minute budget the
   screen shows **Check again**.
   - Over 30 minutes this is 61 calls instead of 360. After that it is 0 instead of 720/h.
2. **No write sweep on polling endpoints.** These are now read-only:
   - checkout ticket/pass view
   - `/api/checkout/quote`
   - pass spots
   - `GET /api/bookings`

   How reads stay correct without the sweep:
   - A hold that ran out but has not been swept yet is shown as `EXPIRED` (`presentLapsedHold`,
     `isLapsedUnpaidPassRequest`).
   - The quote adds that hold's quantity back to "remaining" (`getLapsedHeldQuantities`: one
     indexed read).

   Writes still sweep first, so stock is never wrongly refused and a late claim fails closed:
   - reservations (`createInventoryHold`, `createDemoBooking`, pass requests)
   - "I've paid"
   - organiser decisions
3. **Vercel Cron** `GET /api/cron/expire-holds`, `*/5 * * * *`. It runs the three sweeps in
   order. It requires `Authorization: Bearer $CRON_SECRET` (constant-time compare, refused if
   the secret is unset or shorter than 16 characters). Correctness does **not** depend on it:
   it only tidies rows and stock between reservations.
4. **Public catalogue cache** (`lib/publicCatalog.ts`).
   - Events list and event detail use the Next Data Cache (`unstable_cache`, 60 s, tag
     `public-catalog`). Six mutation routes invalidate it: organiser events, offers, duplicate,
     admin cities, moderation, venue portal.
   - `/api/events`, `/api/events/[slug]` and `/api/locations` send
     `Cache-Control: public, s-maxage=60, stale-while-revalidate=240`. On Vercel the CDN then
     answers repeats without invoking a function.
   - The city directory is kept per warm instance for 5 minutes. It is too large for one
     data-cache item.
   - **Not cached:** checkout, quote, bookings, auth, organiser, payment/payee, and the book
     page's event read (live stock). A test enforces this.
5. **Bounded catalogue SQL.** The public `listCitiesAndEvents` path:
   - filters `PUBLISHED / PUBLIC / publish_at <= NOW()` in SQL
   - has `LIMIT 500`
   - reads tiers and offers only for the listed events (still one round trip)

   The organiser and admin (`includeNonPublished`) paths are unchanged. They are
   permission-adjacent, and R1 §5 deferred them to R2/R4. `/api/locations` was already
   clamped to 1000 rows.
6. **Wallet lookup** fetches one booking by id. Before, it fetched the 100 newest bookings on
   the platform with all their items and tickets, then scanned them. That was also a bug: any
   older booking came back 404.
7. **Middleware matcher** excludes the static asset paths the middleware already passed
   through. Behaviour is unchanged.
8. **N+1 sweep.** The only per-item query loops left are inside booking or seller write
   transactions over the line items of one order. They are bounded and row-locked, so I left
   them alone.

The CI hold-timer fix requested for `tests/e2e-linear-checkout.mjs:271` was **already on
main** (273caea). Line 51 parses `CHECKOUT_HOLD_MINUTES` from `shared/src/checkout.ts`, and
the assertion (now line 275) and the expiry log use it. No change was needed.

## 3. Before / after (measured)

**Method.**
- `scripts/cpu-bench.mjs` runs against `next start` (production build): first `origin/main`
  9178645, then this branch.
- Each run used its own fresh local PostgreSQL 18 with the same seed data. `VERCEL_ENV=preview`.
- It signs in a synthetic buyer and creates one real WAITING booking.
- Each route: 5 warm-ups, then 200 sequential requests.
- **CPU/req** is the server process's user+sys CPU time across those 200 requests (from `ps`),
  divided by 200. That is the same quantity Fluid bills as Active CPU.
- TTFB is local, so it shows server time only, with no network.

| Route | CPU/req before | after | Δ | TTFB before | after |
|---|---|---|---|---|---|
| checkout poll (waiting) | 10.30 ms | 8.45 ms | −18% | 8.7 ms | 9.1 ms |
| quote poll | 6.40 | 4.90 | −23% | 5.5 | 4.4 |
| my bookings | 6.40 | 5.00 | −22% | 7.0 | 5.3 |
| `/api/events` | 5.00 | 3.45 | −31% | 6.5 | 3.2 |
| `/api/events/[slug]` | 5.20 | 3.15 | −39% | 4.3 | 2.8 |
| `/api/locations?q=ben` | **70.15** | **7.60** | **−89%** | 70.7 | 7.2 |
| home | 35.50 | 34.25 | −4% | 18.2 | 17.1 |
| `/events` | 23.40 | 20.80 | −11% | 12.9 | 11.0 |
| event page | 20.30 | 20.95 | ≈0 (noise) | 12.0 | 10.9 |
| book page | 16.35 | 15.80 | −3% | 10.2 | 10.2 |

**Per waiting buyer**, the biggest real-traffic driver:
- 30-minute wait: 360 × 10.30 ms = 3.7 s of CPU before; 61 × 8.45 ms = 0.52 s after (**−86%**).
- A tab left open for an hour: 7.4 s before; 0.52 s after (**−93%**).
- 0 database writes after, instead of 360–720.

**On Vercel** (not reproducible locally): repeat `/api/events`, `/api/events/[slug]` and
`/api/locations` calls within 60 s are CDN hits with **no function invocation**. Page renders
reuse the shared Data Cache across instances.

**Page renders** barely move. Their CPU is React server rendering, not data. The next step
would be full-route ISR for `/events/[slug]` and `/`. That needs the referral pass-through and
the preferred-city cookie read moved to the client. I did not do it here.

**Preview TTFB: blocked.** The account block (§0) stops any Preview from building. When the
account is unblocked:
1. Redeploy this branch.
2. Run `E2E_BASE_URL=<preview> node implementation/web/scripts/perf-bench.mjs` against it and
   against a `main` Preview.
3. Post both on the PR.

## 4. Tests

- Unit: 185 tests, 169 pass, 16 skipped (PG), 0 fail. This includes the new
  `fluid-active-cpu.test.ts` (8 tests: backoff sequence, lapsed predicates, cron auth,
  "polling routes never sweep / writes still sweep", lapsed-hold read path, cache scope,
  bounded SQL, middleware matcher).
- With PostgreSQL (`--test-concurrency=1`, throwaway local cluster): 219 tests, 217 pass,
  2 skipped, 0 fail. This includes the new `fluid-active-cpu-pg.test.ts`: read-only poll,
  per-tier add-back, concurrent sweeps return stock once, public SQL hides drafts, private and
  scheduled events. It is added to CI.
- Typecheck 0. `next build` passes; `/api/cron/expire-holds` is registered.
- `checkout-linear.test.ts` now asserts the new contract: the poll shows EXPIRED without
  writing, and the sweep returns the stock.

## 5. Owner actions

1. **Unblock the Vercel account.** Upgrade the team to Pro, or wait for the Hobby reset.
   Production stays 402 until this is done.
2. Set **`CRON_SECRET`** (16+ random characters) on the `nightlifez` project, Production and
   Preview, before this PR ships. Without it the cron route answers 401 and does nothing.
   That is safe, but the tidy-up then happens only on the next reservation.
3. **Cron frequency (unverified).** Hobby has historically limited cron jobs to once a day. I
   could not confirm the current limit: the docs search did not state it, and the installed
   CLI (54.18.7) has no `vercel pricing`. The account block also hid any deploy-time check.
   If you stay on Hobby and the `*/5` schedule is refused, change it to daily (`0 3 * * *`) or
   drop it: correctness does not depend on it.
4. Once on Pro, record the real 7-day ranking with
   `vercel metrics vercel.function_invocation.function_cpu_time_ms --project nightlifez --group-by route -a sum --since 7d`.
   It needs Observability Plus for the grouped query.
