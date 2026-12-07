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

### R1 Performance: branch `phase2/r1-perf-baseline` (from R0's branch, for the CI gate)
Status: **implemented and tested locally; PR pending this session.**
Full write-up: `docs/PHASE2_R1_PERFORMANCE.md`.

Production baseline (median TTFB): home 1157 ms, /events 794 ms.
Functions run in iad1; the DB is about 220 ms per round trip away.

Bench with a 220 ms simulated round trip (before → after, ms):

| Endpoint | Before | After |
|---|---|---|
| quote poll | 1118 | 453 |
| organiser overview | 2488 | 909 |
| event detail | 477 | 240 |
| book page | 681 | 458 |
| auth/me | 451 | 228 |
| my bookings | 675 | 450 |

Tests:
- New `tests/r1-perf-paths-pg.test.ts`: 5/5 pass.
- web unit: 143 pass, 14 skip.
- serial PG suite: 166 pass, 2 skip, 0 fail (before the new test was added).

Region: **recommendation only.** Move functions next to Neon (sin1 or bom1). The owner must
confirm the Neon region; that is a production infrastructure change.

Deferred, with reasons, in the doc section 5:
- org-scoped SQL for the overview and analytics (R2/R4); this includes the ledger 500-row
  cutoff correctness issue
- caching for public pages
- AppHeader bundle size

## Next step

RESUME: R1 needs these steps:
1. Confirm the checkout e2e gate passed on the R1 build.
2. Commit, push, and open a draft PR based on `phase2/r0-checkout-gate`.
3. Verify the Preview: `Server-Timing` on `/api/ready`, plus health and events.
4. Comment the result on the PR.

Then R2 (organiser CRM), which needs `docs/PHASE2_MASTER_SPEC.md` (still missing) before design.
