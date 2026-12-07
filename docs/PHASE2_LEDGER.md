# Phase 2 ledger

Persistent state for the Phase 2 programme. Read this first every session and resume from
"Next step". Keep it short and current.

## Spec status (blocker)

`docs/PHASE2_MASTER_SPEC.md` does **not exist** on any branch, in git history, or on disk
(checked 2026-12-07). Until the owner commits it, releases run on the release definitions in
the session brief (R0–R8, absolute rules, section-15 report fields as listed there). R2+ need
the spec's workstream detail (A–H) and release-specific test lists before design starts.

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

## Migration numbering

Schema is applied by `src/lib/bootstrapDb.ts` (`SCHEMA_VERSION`) plus `db/schema.sql`.
Reserve the next version here before writing any DDL.
| Release | SCHEMA_VERSION | Contents |
|---|---|---|
| (main) | nlz-2026-12-08-promoter-hardening-v1 | PR #18 |
| R1 | nlz-2026-12-08-r1-perf-indexes-v1 | 11 additive CREATE INDEX IF NOT EXISTS (used) |
| next | nlz-2026-12-xx-r2-… | reserve before R2 design |

## Releases

### R0 Checkout gate: branch `phase2/r0-checkout-gate`, draft PR #19
Status: **done; blocked on owner device test** (PR #16 yano/applaunch on real Android/iOS).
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
Status: **done; awaiting owner review and decisions.** Full write-up:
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

## Blockers needing the owner

1. **`docs/PHASE2_MASTER_SPEC.md` is missing.** R2 (organiser CRM) and later releases need
   workstream A–H detail and the release-specific test lists before design.
2. **PR #16 device test** (R0).
3. **Merge decision on PR #22 (sin1), and the Neon auto-suspend setting.**
4. **PR #21 (feat/ux-overhaul, not from this programme).**
   - It sets `CHECKOUT_HOLD_MINUTES` to 5 but leaves `tests/e2e-linear-checkout.mjs`
     unchanged. Line 271 there asserts a `29:xx`/`30:xx` hold timer.
   - Once #19 puts that suite in CI, #21 needs the assertion to derive from
     `CHECKOUT_HOLD_MINUTES`.
   - It also touches PassPicker, TicketPicker and repository.ts. The hunks are disjoint
     from #19/#20 apart from adjacent import lines, so expect trivial conflicts.

## Next step

RESUME: if the spec has been committed, start R2 on `phase2/r2-organiser-crm`, branched
from origin/main once #19 and #20 are merged (otherwise from `phase2/r1-perf-baseline`,
noted in the PR). Order:
1. Discovery: what exists in Organizer OS / Attendee CRM (`crmCommsService.ts`,
   `organizerAnalyticsService.ts`, `/api/organiser/*`).
2. Design in the ledger: data model, APIs, permission matrix, metrics with exact SQL.
3. Reserve the `SCHEMA_VERSION` above.

If the spec is still missing, ask the owner for it; do not invent workstream A.
