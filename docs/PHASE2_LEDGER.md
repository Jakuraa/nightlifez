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
Reserved: none yet. Next reservation goes here before any file is written:
- R1: bump `SCHEMA_VERSION` for additive `CREATE INDEX IF NOT EXISTS` only (reserve on start).

## Releases

### R0 Checkout gate — branch `phase2/r0-checkout-gate`
Status: **blocked on owner device test** (PR #16 yano/applaunch on real Android/iOS).
Draft PR: https://github.com/Jakuraa/nightlifez/pull/19 (head c8f84b1). Local e2e gate: yano 13 + upi-hardening + applaunch 17 = 36 checks PASS.
Preview `dpl_D4ufPn1zdbK5bQoQ4p8TZ1ujKVfn` was BUILDING at session end — not yet verified; PR #19 CI run not yet observed.
Done:
- CI gap found: 6 PG suites guarding #16/#17/#18 (checkout-hold-pg, payment-webhook-refund-
  adversarial, promoter-hardening, readiness-readonly, security-audit-regression,
  demo-persona-audit-actor) only ever skipped in CI. Added a serial full-suite PG step.
- e2e-linear-checkout (yano + applaunch, 4 viewports, prod lab-404) and
  e2e-upi-mobile-hardening were not in CI. Added via `scripts/run-checkout-e2e.sh`.
- Bug fixed: signed-in buyer tapping Continue before `/api/auth/me` answered got the phone OTP
  gate, which then vanished and swallowed the tap (PassPicker + TicketPicker). New hook
  `useSessionUser`; deterministic e2e regression (auth lookup delayed 1.5 s).
Owner action: run the device checklist from PR #16 and report results.

### R1 Performance — branch `phase2/r1-perf-baseline` (next)
Production measurement (2026-12-07, from India, 7 samples, median TTFB):
home 1157 ms; /events 794; /api/events 817; /api/health 994; /api/ready 788;
edge-static /account 245. Path is `bom1::iad1` (Mumbai edge → Washington function).
`/api/ready` reports `dbLatencyMs: 231` constant across 11 cache-busted samples (locally
0–3 ms, varies) — not trustworthy; add Server-Timing with a monotonic clock.
Runtime logs + observability unavailable (empty / 404 on this plan). Env-var listing 403,
so Neon region not confirmed: **owner to state the Neon region** (Neon console → project).
Region change = recommendation only, never executed.

Code audit (file:line in R1 PR): unbounded `listCitiesAndEvents` on every public page;
write-sweep `expireStaleUpiBookings` (+N+1) on anonymous 15 s quote poll and 5 s checkout
poll; 3 queries/authenticated request incl. unfiltered `organizations`; organiser overview
~26 queries with platform-wide lists; ~12 missing indexes (booking_items(booking_id),
role_assignments(user_id), ticket_tiers(event_id), offers(event_id), memberships(plan_id) …).

## Next step

RESUME: (1) check PR #19 CI + verify Preview dpl_D4uf… (/api/health, /api/ready, /events, pass picker) and post result as a PR comment; (2) start R1 on `phase2/r1-perf-baseline` off origin/main: reserve schema
bump, add Server-Timing, then quick wins in audit order with before/after local timings.
