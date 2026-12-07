# R1 — Performance baseline, quick wins, region recommendation

Status labels: **measured** (numbers below were taken), **implemented / automated-tested**
(code in this branch, covered by tests), **recommendation** (owner decision, not executed).

## 1. Production baseline (measured 2026-12-07, before R1)

The probe was anonymous GETs from the owner's machine in India, 7 samples each, using `curl`
time-to-first-byte (TTFB). No PII was read.

| Path | Median TTFB | Notes |
|---|---|---|
| `/` (home) | 1157 ms | `bom1::iad1`: Mumbai edge → Washington DC function |
| `/events` | 794 ms | |
| `/api/events` | 817 ms | |
| `/api/health` | 994 ms | one `SELECT 1` |
| `/api/ready` | 788 ms | |
| `/account` (edge-cached static) | 245 ms | `bom1` only: no function, no DB |

- **Deployment.** Production deployment `dpl_BjGM…` = commit 564664f. Functions run in
  `regions: ["iad1"]`. `vercel.json` sets no region, so this is the default.
- **Function → DB latency.** `/api/ready` reports `dbLatencyMs` 231 in production and
  219/221 on Preview. All of these come from iad1 to the Neon database, for one warm
  `SELECT 1`.
  - **Interpretation:** about 220 ms is one transcontinental round trip, so the database is
    almost certainly in Asia.
  - **Caveat:** production returned exactly 231 on 11 cache-busted calls. That looks like a
    coarse or frozen `Date.now()` on the hosted runtime.
  - **Fix in R1:** a `Server-Timing: db;dur=…` header on `/api/ready`, from
    `performance.now()`, so the next deploy shows the true value.
- **Tooling unavailable.** Vercel runtime logs and observability are empty or 404 on this
  plan. The env-var list is forbidden to this agent (403), so the Neon region is unconfirmed.

## 2. Method for before/after

Production can't be changed to test, so the hop is reproduced locally:

- **Latency proxy.** `scripts/pg-latency-proxy.mjs` adds 110 ms each way to every Postgres
  packet. That gives about 220 ms per round trip, matching the measurement above.
- **Benchmark.** `scripts/perf-bench.mjs` signs in a synthetic buyer and the synthetic
  organiser through the Preview OTP flow. It times each endpoint 7 times, after one warm-up,
  against a production build (`next start`).

Median server time, ms (220 ms simulated function→DB round trip):

| Endpoint | Before | After | Δ | Change |
|---|---|---|---|---|
| quote poll (anonymous, every 15 s per viewer) | 1118 | 453 | −665 | sweep: 4 + 2N round trips → 1 statement |
| organiser overview | 2488 | 909 | −1579 | sweeps ∥ org list; finance summaries in the main batch |
| event detail page | 477 | 240 | −237 | `getEventDetail` 2 rounds → 1 |
| book page | 681 | 458 | −223 | `getEventDetail` 2 → 1 |
| `/api/auth/me` (every authenticated call) | 451 | 228 | −223 | session + roles + org names in 1 query |
| my bookings | 675 | 450 | −225 | session lookup |
| home, /events, /api/events, health | 227–260 | 227–251 | ≈0 | already 1 round |

The checkout poll (every 5 s per waiting buyer) uses the same sweep and session lookup as the
quote poll, so it gains about 665 + 223 ms per poll. It isn't in the table because the bench
has no pending booking.

## 3. What changed (implemented, automated-tested)

1. **`expireStaleUpiBookings` and `expireStaleHolds`.** Each is now one data-modifying CTE.
   It expires the rows, sums the quantities per tier, and restocks `ticket_tiers` in one atomic
   statement. Before, it was BEGIN + UPDATE + one SELECT and one UPDATE per booking item +
   COMMIT. Concurrency is unchanged: a concurrent sweep blocks on the row lock, re-checks
   `status` and skips the row.
2. **`getSessionByToken`.** One query returns the session, the user, and the user's role
   assignments with *their* org names (`json_agg`). Before, it was two rounds, one of which was
   `SELECT id, name FROM organizations` with no filter, on every request.
3. **`getEventDetail`.** The event, tiers, offers and venue are read in parallel. Each
   dependent query resolves the event by slug itself, so it is one round instead of two. The
   event pick is now deterministic: a slug match wins. Before, `LIMIT 1` was arbitrary in the
   theoretical case of one event's slug equalling another's id.
4. **`/api/organiser/overview`.** The sweeps still run in order (both restock `ticket_tiers`,
   and running them concurrently could deadlock), but now overlap `listOrganizations()`.
   Per-org finance summaries join the main parallel batch. No permission filter changed.
5. **Indexes** (additive `CREATE INDEX IF NOT EXISTS` only; `SCHEMA_VERSION` →
   `nlz-2026-12-08-r1-perf-indexes-v1`):
   - `booking_items(booking_id)`
   - `role_assignments(user_id)`
   - `ticket_tiers(event_id)`
   - `offers(event_id)`
   - `memberships(plan_id)`
   - `memberships(user_id)`
   - `bookings(user_id, created_at DESC)`
   - `audit_logs(action, target_id, created_at DESC)`
   - partial: unpaid-UPI expiry on `bookings`, active-hold expiry on `inventory_holds`, and
     pending-pass expiry on `memberships`
6. **Bootstrap.** After taking the advisory lock, production re-checks `schema_migrations`.
   Before, instances that cold-started together after a version bump each re-ran the full DDL,
   one after another.
7. **`/api/ready`.** Adds a `Server-Timing` header and `Cache-Control: no-store`. JSON fields
   are unchanged.

## 4. Region recommendation (owner decision, NOT executed)

**Recommendation:** run Vercel Functions in **`sin1`**. The owner confirmed on 2026-12-07
that Neon is in `aws-ap-southeast-1` (Singapore).

The change is ready as draft **PR #22**: `implementation/web/vercel.json` →
`"regions": ["sin1"]`. Merging it is the production change.

**Measured on Previews of identical code, from India** (median TTFB, 7 samples, PR #22
comment):

| Path | iad1 | sin1 |
|---|---|---|
| DB round trip (`Server-Timing`) | 227.8 ms | **2.1 ms** |
| home | 1252 ms | **473 ms** |
| `/events` | 1245 ms | **492 ms** |
| `/api/events` | 1287 ms | **431 ms** |
| event page | 1185 ms | **473 ms** |
| book page | 1379 ms | **442 ms** |
| quote poll | 1516 ms | **412 ms** |

Routing changes from `bom1::iad1` to `bom1::sin1`.

**Why:**

- Every DB round trip from iad1 costs about 220 ms. Users reach Vercel at `bom1`.
- Co-locating the function with the DB makes each round trip about 1–5 ms.
- The cost moves to one bom1→sin1 hop, roughly 60 ms, paid once per request rather than per
  query.

Even after the R1 cuts, every remaining sequential query on iad1 still pays the full ~220 ms,
so this is the single largest remaining win. That is confirmed by the table above.

**Owner steps:**

1. Merge #19, then #20, then #22.
2. After the production deploy, check that `x-vercel-id` on nightlifez.com shows `::sin1::`.
3. Check that `Server-Timing: db` on `/api/ready` reads in single-digit milliseconds.

**Rollback:** restore `iad1` and redeploy. No data moves; only where functions execute
changes.

**Risk:** Vercel's own services used from functions, if any (Blob, KV), may also be
regional. Check that none sits in iad1. `vercel.json` currently configures none.

**Cold starts (measured on the R1 Preview with `Server-Timing`):**

- The first `SELECT 1` after the deploy took **2652 ms**.
- The next three took **223.2, 223.6 and 223.2 ms**.

The first request pays a new TLS connection to Neon and, most likely, a wake-up of a
suspended Neon compute. That suspension is Neon's scale-to-zero.

**Second recommendation (owner decision, cost trade-off):** for the production branch,
either disable Neon auto-suspend, or raise its delay above typical traffic gaps. With
scale-to-zero on, the first buyer after an idle period waits several seconds.

Check Neon's own `-pooler` connection string as well, and its compute settings. This agent
could not read `DATABASE_URL`, so whether the pooler endpoint is in use is unverified.

## 5. Not done in R1 (recorded for later releases)

- **Organiser overview and analytics still load platform-wide lists and filter in JS.**
  These include refunds, staff invitations, settlements, the latest 500 ledger rows, and all
  `users` with a phone for CRM.
  - The global 500-row ledger cutoff can also hide an org's own rows. That is a correctness
    issue, not just a speed one.
  - Fix with `WHERE organization_id = ANY($orgs)` plus SQL aggregation. This changes
    permission-adjacent code, so it belongs with R2 (organiser CRM) and R4 (command centre),
    with authorization tests.
- **Public pages are `force-dynamic`, and `listCitiesAndEvents` reads full `events`,
  `ticket_tiers` and `offers`.** The four queries are already parallel (one round). Move the
  filters into SQL and use tag-revalidated caching once catalogue volume grows; today
  production has 0 events.
- **`AppHeader` (a client component) imports the 5,073-entry locations catalogue.** Its
  bundle cost is not measured yet. Measure it with `next build` analysis in R6 (city
  discovery).
