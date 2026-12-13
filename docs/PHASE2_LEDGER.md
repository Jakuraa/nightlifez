# Phase 2 ledger

Persistent state for the Phase 2 programme. Read this first every session and resume from
"Next step". Keep it short and current.

## Spec status

`docs/PHASE2_MASTER_SPEC.md` committed 2026-12-07 (695a2d1, on the R2 branch). Part II
(workstream A) is complete; workstreams B–H are summaries with OPEN owner items.

## Baseline (verified 2026-12-07, origin/main 564664f)

| PR | Head | Merged | Reachable from main |
|---|---|---|---|
| #13 UPI mobile hardening | 556073b0 | 2026-12-05 | yes |
| #14 approval-link fail-closed | b0233f8e | 2026-12-05 | yes |
| #15 UPI app launch | 5becd46d | 2026-12-06 | yes |
| #16 linear checkout + yano/applaunch | 5b12ca42 | 2026-12-06 | yes |
| #17 Dec 8 readiness | 32b231ef | 2026-12-07 | yes |
| #18 launch hardening | c4a8cffe | 2026-12-07 | yes |

Open PRs: #10 (draft, UPI intent diagnostics, superseded by #16; owner to close or keep).
Production deployment `dpl_BjGM…` = 564664f, region **iad1** only.

Local gate on 564664f: typecheck 0; shared 39/39; web unit 143 pass / 14 skip (157);
web suite on throwaway PG, serial: 166 pass / 2 skip / 0 fail (168); build 0.

## Merge state (recorded 2026-12-08, verified via the GitHub API)

| PR | Head | Merge commit | State |
|---|---|---|---|
| #19 R0 checkout gate | c8df508e | 897df17 | merged to main 2026-12-07 22:26Z |
| #20 R1 perf | c6fd502f | 2b7971e | merged 22:27Z |
| #22 R1b sin1 | db9ba43d | 3f9204f | merged 22:27Z (production now serves from `sin1`) |
| #23 R2 CRM | a5692b64 | f8c853a | merged 22:30Z |
| #10 UPI diagnostics | — | — | closed, not merged |
| #21 feat/ux-overhaul | 9586b911 | 66ce8bf | **owner says "on hold, don't touch". GitHub shows it MERGED 22:36Z; it is main's tip (66ce8bf).** Not touched. Owner to confirm whether a revert is intended; R2.5 branches from 66ce8bf, so it includes #21. |

main = 66ce8bf. Local gate on 66ce8bf (2026-12-08): typecheck 0; web unit 169 (153 pass,
16 skip, 0 fail); full serial PG suite 200 (198 pass, 2 skip, 0 fail).

**Post-merge production check (2026-12-08, from India).** Anonymous `curl` TTFB, 20 samples per
path, same method as the R1 baseline (which used 7). No PII read.

| Path | Before: R1 prod baseline (iad1) | After: main (sin1), median / p90 |
|---|---|---|
| `/` | 1157 ms | **416 / 496 ms** |
| `/events` | 794 ms | **407 / 553 ms** |
| `/api/events` | 817 ms | **365 / 1473 ms** (p90 is a cold-start tail) |
| event page | 1185 ms (Preview, iad1) | 386 / 456 ms, but **404**: see below |

`/api/ready`: DB 2 ms (`Server-Timing`), `x-vercel-id bom1::sin1`. No regressions and no 5xx.

Two findings (data/config state, not code regressions; the listing code is unchanged since
564664f apart from the R1 round-trip change):
- Production `/api/events` returns **0 events**. No live event page exists, so the event-page
  sample hit the R1 Preview slug and got a 404.
- `/api/ready` reports `checkoutAvailable:false` and `directUpiConfigured:false`.

## Migration numbering

Schema is applied by `src/lib/bootstrapDb.ts` (`SCHEMA_VERSION`) plus `db/schema.sql`.
Reserve the next version here before writing any DDL.
| Release | SCHEMA_VERSION | Contents |
|---|---|---|
| (main) | nlz-2026-12-08-promoter-hardening-v1 | PR #18 |
| R1 | nlz-2026-12-08-r1-perf-indexes-v1 | 11 additive CREATE INDEX IF NOT EXISTS (used) |
| R2 | nlz-2026-12-09-r2-crm-readmodel-v1 | RESERVED: crm_normalize_phone(), VIEW crm_org_purchases, 5 indexes (spec §12) |
| R2.5 | nlz-2026-12-10-r25-creator-portal-v1 | USED (2026-12-08): additive columns on promoters, marketing_campaigns, promoter_commissions, promoter_payouts; new tables campaign_creators, creator_fraud_flags; indexes (see R2.5 below) |
| next | nlz-2026-12-xx-r3-… | reserve before R3 design |

## Releases

### R0 Checkout gate: branch `phase2/r0-checkout-gate`, draft PR #19
Status: **merged 2026-12-07 (897df17).** Owner device test (PR #16 yano/applaunch on real Android/iOS) still outstanding.
- Head c8df508. CI verify **pass**: full PG suite 166/168 (2 skip, 0 fail); checkout gate
  yano 13 + upi-hardening + applaunch 17 checks.
- Preview `dpl_EaeMhCrehrXJT3MJDRMXfm3ZkrHG` **preview-verified**:
  - health 200
  - ready 200 (db 221/219 ms from iad1)
  - /api/events 200 (10 events)
  - result posted as a PR comment
- Done:
  - 6 PG suites guarding #16/#17/#18 now run in CI.
  - Both checkout e2e suites now run in CI.
  - Signed-in fast-Continue OTP-gate bug fixed (`useSessionUser`) with a deterministic e2e.
- Owner action: run the PR #16 device checklist and report.

### R1 Performance: branch `phase2/r1-perf-baseline`, draft PR #20 (stacked on #19)
Status: **merged 2026-12-07 (2b7971e); R1b #22 merged (3f9204f), production is on sin1.** Full write-up:
`docs/PHASE2_R1_PERFORMANCE.md`.

- **CI (head a531671): verify pass.**
  - full PG suite: 173 tests, 171 pass, 2 skip, 0 fail (includes the new
    `r1-perf-paths-pg`, 5/5)
  - unit: 143 pass, 15 skip
  - checkout gate: 13 + 17 checks, plus upi-hardening
- **Preview `dpl_Es4fg1wMcNNF1zSPYyuXLMeSMTLf`: preview-verified.**
  - health 200
  - ready 200 with `Server-Timing`
  - quote 200 (bootstrap with new indexes and the new sweep)
  - book page 200
- **Production baseline (median TTFB):** home 1157 ms, /events 794 ms.
- **DB hop from iad1, confirmed with a monotonic clock:** 223 ms warm, 2652 ms cold
  (likely a Neon wake from scale-to-zero).
- **Bench, with a simulated 220 ms round trip (ms):**

| Endpoint | Before | After |
|---|---|---|
| quote poll | 1118 | 453 |
| organiser overview | 2488 | 909 |
| event detail | 477 | 240 |
| book page | 681 | 458 |
| auth/me | 451 | 228 |
| my bookings | 675 | 450 |

- **Region.** The owner confirmed Neon is `aws-ap-southeast-1` (Singapore) on 2026-12-07.
  - **Draft PR #22** (`phase2/r1b-region-sin1`, stacked on #20) sets
    `vercel.json` `regions: ["sin1"]`. Merging it is the production change, which is the
    owner's decision.
  - Measured on Previews of identical code, from India (median TTFB):

| Path | iad1 | sin1 |
|---|---|---|
| DB round trip | 227.8 ms | 2.1 ms |
| home | 1252 ms | 473 ms |
| /events | 1245 ms | 492 ms |
| book page | 1379 ms | 442 ms |
| quote poll | 1516 ms | 412 ms |

- **Still an owner decision:** disable or extend Neon auto-suspend for production (a cold
  first query took 2.65 s).
- **Deferred (doc §5):**
  - org-scoped SQL for overview and analytics, including the ledger 500-row cutoff
    correctness issue (R2/R4)
  - public-page caching
  - AppHeader bundle


### R2 Organiser CRM (workstream A): branch `phase2/r2-organiser-crm`, stacked on #20 (base c6fd502)
Status: **merged 2026-12-07 (f8c853a).** Was draft PR #23 (base `phase2/r1-perf-baseline`), commits 1042a26 (S1 fix +
export audits), 055bd27 (feature), 1b688c7 (docs). Schema `nlz-2026-12-09-r2-crm-readmodel-v1`.

- **Tests (local):** full serial PG suite 194 (192 pass, 2 skip, 0 fail), incl. r2-organiser-crm-pg
  17/17 and r2-crm-permissions 4/4; unit 160 (144 pass, 16 skip); shared 39/39; build pass;
  e2e-organiser-customers 17 checks at 4 viewports (added to ci.yml); organizer-os 21; checkout
  gate 13/6/17. Scale (12k purchases / 4k customers): list 511 ms, metrics 867 ms, detail 368 ms.
- **Security:** S1 (high, on main) cross-account phone disclosure in legacy CRM, fixed; S2/S3
  fixed; S4 (legacy route event scope) and S5 (suspension outside CRM) OPEN. Spec §9.9.
- **Preview:** see PR #23 comment.

- **Spec:** `docs/PHASE2_MASTER_SPEC.md` Part II, written 2026-12-07 from the owner's R2 brief.
- **Base:** #19 and #20 are unmerged (verified via the GitHub API). R0 head c8df508 is an
  ancestor of R1 head c6fd502, so R2 branches from c6fd502.
- **Reuse:**
  - `assertAuthorized` / `ROLE_PERMISSIONS` (`org:crm:read`, `org:crm:export`)
  - `recordAuditLog`
  - `csvCell` / `csvRow`
  - `maskPhoneNumber` / `maskEmailAddress`
  - the `listPaymentInbox` pagination pattern
  - the organiser OS tab pattern
- **Gaps found (spec §5):**
  - The legacy CRM reads every platform user with a phone, keys customers by email only,
    has no pagination, and covers no passes or trips.
  - No export is audited.
  - The analytics CSV has no formula guard.
  - Event-scoped event managers see the whole organisation's CRM.
  - Organisation suspension is never enforced.
- **Design (spec §6–§11):**
  - Derived phone-first customer identity; opaque `c_<md5>` id.
  - Additive VIEW `crm_org_purchases` over bookings, memberships and trip_bookings, with a
    normalised payment state. A submitted UTR is never "verified".
  - New permission `org:crm:pii` (owner, admin, super admin).
  - 4 endpoints under `/api/organiser/customers`.
  - New "customers" tab.
  - Every detail view, export and platform access is audited.
- **Metrics:** 14 metrics plus segments, each defined in spec §10. Null means unavailable,
  which is distinct from 0.

### Fluid Active CPU audit: branch `perf/fluid-active-cpu-audit` off main 9178645 (2026-12-10)

Full write-up in `docs/FLUID_CPU_AUDIT.md`.

- **Production down.** `nightlifez.com` returns 402 `DEPLOYMENT_DISABLED`, and the push status
  reads "Account is blocked". This is the Hobby usage block. No Preview could be built.
- **7-day route ranking: unavailable.** Vercel metrics need Observability Plus
  (`payment_required`), Hobby keeps runtime logs for only 1 hour (0 records), and usage
  returns 404. The ranking was derived from code plus measured CPU per request instead:
  1. checkout waiting poll
  2. quote poll
  3. `/api/locations` (70 ms CPU per call)
  4. full-catalogue read on every public page
  5. `GET /api/bookings`
  6. middleware on static assets
- **Fixed:**
  - Waiting poll: 10 s → 30 s backoff, pauses on hidden tabs, 30-minute budget.
  - Polls are read-only (lapsed holds derived at read time). Cron `/api/cron/expire-holds`
    runs every 5 minutes behind `CRON_SECRET`.
  - Public catalogue: Data Cache plus CDN for 60 s, tag-invalidated on changes.
  - Bounded public SQL (`LIMIT 500`).
  - Wallet lookup by id.
  - Middleware matcher.
  - The e2e hold-timer fix was already on main (273caea).
- **Measured** (local production build, CPU per request):
  - locations 70.2 → 7.6 ms
  - api/events 5.0 → 3.45 ms
  - checkout poll 10.3 → 8.45 ms
  - per 30-minute wait, checkout poll CPU −86%, with 0 DB writes
- **Tests:** unit 185 (169 pass / 16 skip), with PG 219 (217 pass / 2 skip), build passes.

### Zero-cost anonymous browsing: branch `perf/zero-cost-browsing` stacked on PR #28 (head bd1c5df, 2026-12-13)

PR #28 (`perf/fluid-active-cpu-audit`) was unmerged, so this branch starts at its head, and the
draft PR targets that branch. Goal: an anonymous visitor browsing home → city → events → event
page triggers 0 function renders and 0 DB queries (cache HITs only, plus edge middleware).

- **Measure:** `tests/perf-anon-journey.mjs` runs 50 anonymous journeys on a local production
  build with local PG. Counters come from `src/instrumentation.ts` plus `src/lib/perfCounters.node.ts`,
  and are on only when `NLZ_PERF_COUNTERS=1`.

  | per journey | BEFORE | AFTER |
  |---|---|---|
  | server dynamic renders | 31 | **0** |
  | ISR/static HIT | 27 | 38.8 |
  | ISR STALE/MISS (background regen) | 0 | 1.56 |
  | browser API calls | 8 (5 demo/status, 3 saved) | **0** |
  | RSC prefetch requests | 51 | 36 (all to cached routes) |
  | DB queries | 4.24 | 7.36 avg, **0 in request path** (see note) |

  DB note: all 368 AFTER queries come from 78 ISR background regenerations, about 4.7 queries
  each. The 19 of 50 journeys that hit no stale page made 0 queries. Regeneration happens once
  per page per revalidate window (60 s for detail pages, 300 s for city pages), so this load
  scales with catalogue size and time, not with visitors. BEFORE, every visitor triggered queries.
- **Commits** (one per fix, revert individually):
  - d603d89 event ISR
  - 7af2444 city pages, edge rewrite, picker, 308, sitemap
  - fd8ef9d venue/artist/storefront ISR
  - 330f8fc `nlz_si` hint cookie
  - 69042a3 beacon-only tracking
  - 8ab2e73 prefetch control
  - dd341f7 CDN headers plus the never-cached test
  - 1e0e94d middleware matcher
  - baadc1e robots.txt plus rate limits
  - d765ddd images config
  - b24d21e pool singleton (+ ce8b296, max back to 15)
  - f802409 vercel.json maxDuration
  - a344371 e2e
- **Limiter:** the existing `checkSharedRateLimit`, in `src/lib/rateLimit.ts` (PG `rate_limits`
  upsert with a memory fallback).
  - Added: upi-claim per-identity 30 per 10 min.
  - Already present: OTP 15/IP and 5/phone per 10 min; `I've paid` 10/min; touchpoint 60/min/IP.
- **Deviations:**
  - The tracking endpoint still resolves the ref code before its single INSERT, needed for the
    foreign keys and campaign liveness. It runs only when a code is present, once per session.
  - `/movies|dining|play/[slug]` stay ƒ (placeholder pages); follow-up.
  - Pool max stays 15: approval holds a transaction client and acquires a second one, and max 5
    starved the concurrent-approval PG test.
- **Verified:**
  - npm ci, typecheck, build: route table has ● for `/c/[city]`, `/c/[city]/events`,
    `/events/[slug]`, `/venues/[slug]`, `/artists/[slug]`, `/o/[orgSlug]`, and ○ for `/`, `/events`.
  - unit: 222 pass / 18 skip.
  - full PG serial: 270 pass / 3 skip; 8/8 PG integration files.
  - e2e (12 CI suites incl. the new `e2e-zero-cost-browsing`): all pass.
  - Checkout gate: everything passes except `e2e-linear-checkout`'s "waiting screen polls every 5s"
    assertion, which also fails on PR #28's own CI: #28 moved the poll to 10 s → 30 s. With that
    one window widened locally to 10.6 s (not committed), the whole gate passes (yano 13 checks,
    applaunch 17). Fixing the assertion belongs on #28.
- **Not done (blocked):** the Preview `x-vercel-cache` HIT ratio. The Vercel account is still 402.
  When it is unblocked, run `E2E_BASE_URL=<preview> node implementation/web/tests/perf-anon-journey.mjs`;
  the script reports the ratio (target ≥ 90%).

## Blockers needing the owner

0. **Vercel account blocked (production 402).** Upgrade to Pro or wait for the reset. Then set
   `CRON_SECRET`. A `*/5` cron may be refused on Hobby (unverified); see
   `docs/FLUID_CPU_AUDIT.md` §5.

1. **Spec OPEN items (owner):** `docs/PHASE2_MASTER_SPEC.md`. Workstreams B–H still need
   detail before their releases start. Two A-items are open: customer merge/split, and a
   masked support view.
2. **PR #16 device test** (R0).
3. **Merge decision on PR #22 (sin1), and the Neon auto-suspend setting.**
4. **PR #21 (feat/ux-overhaul, not from this programme).** GitHub shows it merged (main 66ce8bf),
   but the owner said "on hold, don't touch". Owner to confirm whether a revert is intended.
   - It sets `CHECKOUT_HOLD_MINUTES` to 5 but leaves `tests/e2e-linear-checkout.mjs`
     unchanged. Line 271 there asserts a `29:xx`/`30:xx` hold timer.
   - Once #19 puts that suite in CI, #21 needs the assertion to derive from
     `CHECKOUT_HOLD_MINUTES`.
   - It also touches PassPicker, TicketPicker and repository.ts. The hunks are disjoint
     from #19/#20 apart from adjacent import lines, so expect trivial conflicts.

5. **R2.5 launch:** production has 0 published events and checkout unavailable (Step 0). Live
   WhatsApp sends and the Meta template approval for `creator_approved` are the owner's.
6. **perf/zero-cost-browsing (draft PR, stacked on #28):**
   - Vercel Firewall: turn on Bot Protection and the AI-bot block (steps in the PR; not changed
     by Claude).
   - Confirm `DATABASE_URL` uses Neon's `-pooler` host (env not read).
   - Fix #28's 5 s poll assertion in `e2e-linear-checkout.mjs`.
   - Preview HIT ratio once the account is unblocked.

## Next step

RESUME: R2.5 is built as draft PRs #25 (A) and #26 (B, stacked). Owner: review/merge A then B,
then run the launch checklist in PR A. After that, R3 (workstream C: event
tracking, funnel, attribution, abandonment) on `phase2/r3-…` branched from `phase2/r2-organiser-crm`
unless #19–#23 are merged: discovery → design in ledger → reserve the next schema version. The
spec's workstream C section is a summary with OPEN items; record any owner-only decisions.
Optional hardening before R3: S4/S5 from spec §9.9.

RESUME: perf/zero-cost-browsing draft PR is open, stacked on #28. When Vercel is unblocked:
1. Deploy a Preview.
2. Run `E2E_BASE_URL=<preview-url> node implementation/web/tests/perf-anon-journey.mjs` and
   record the `x-vercel-cache` HIT ratio (target ≥ 90%).
3. Apply the Firewall steps from the PR.
Merge order: #28, then this PR (rebase on main once #28 lands). Earlier pending item, still open:
confirm PR #23 CI + Preview, then R3 (workstream C) as previously planned.
