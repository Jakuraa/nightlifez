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

### R2.5 Creator portal launch (inserted before R3 by the owner, 2026-12-08)
Goal: creators can start promoting live events within 2 sessions. R3 resumes after.
Branch `phase2/r25-creator-portal` from main 66ce8bf. UI copy says "Creator"; DB and API keep
`promoter*` names.

**Step 1 audit (gap table, 2026-12-08).** One read-only subagent pass at 66ce8bf. Paths are
relative to `implementation/web/`.

| # | Scope | Status | Evidence |
|---|---|---|---|
| 1 | Invite by WhatsApp no. / application approval / first-run screen | partial | Self-apply and approval: `src/lib/creatorService.ts:47,233`. Role granted on approval: `:355`. No invite flow or first-run screen. `INVITED` status is defined but unused. |
| 2 | `/r/<handle>[/<campaign>]` 302, cookie + server record, 30-day last-click, handle rules | partial | `src/app/r/[code]/route.ts` handles one segment only; it records a CLICK touchpoint (:39). Visitor cookie is 30 days; `nlz_ref_code` cookie is 14 days (:62). Campaign window defaults to 14 days (`db/schema.sql` marketing_campaigns). `promoters.handle` is free text, never validated or routed. |
| 3 | Per-creator coupon, campaign discount, capped, server-side, code beats link, source | mostly exists | Offers carry `promoter_id`/`campaign_id` (`db/schema.sql:250`); coupon wins (`src/lib/growthEngineService.ts:1490`); `coupon_code` and `attribution_source` recorded (:1595); FLAT capped at subtotal (`shared/src/pricing.ts:57`). The discount is per offer, not campaign-defined, and there is no creator→code sync. |
| 4 | Campaign flat/% + per-creator override; verify-only; pending→earned→held→payable→paid; reversed; idempotent | partial, **broken** | Created on organiser verify (`src/lib/organiserPaymentService.ts:983` → `growthEngineService.ts:1669`), idempotent on booking_id. Reversal works and is idempotent per refund key (:1887, :1977). **Broken:** the rule reads promoter fields only (:1791). Campaigns have no rate, and `promoter_event_assignments` overrides are stored but ignored. The hold is `hold_days` (7) from verification, not 48h after the event. ON_HOLD becomes ELIGIBLE only when a payout runs (:2209). |
| 5 | Payout (amount, UPI ID, UTR, date); creator sees paid; FY ₹20k TDS warning | partial | `recordPromoterPayout` (:2076): advisory lock, idempotency key, duplicate-ref block, balance cap. No UPI ID or date column, and no TDS logic. |
| 6 | Creator portal KPIs, per-campaign, masked recent sales, brief/assets, dates, status | partial | `src/app/promoter/page.tsx:186-212`: clicks, visitors, orders, commission totals. `checkoutStarts` exists, but nothing sends CHECKOUT_START. No per-campaign view, recent sales, brief or dates. |
| 7 | Organiser list + KPIs, ranking, audited no-PII CSV, settings, overrides, suspend, payout, flags | partial | `src/components/organizer-os/PromotersGrowthPanel.tsx`: list, settings, suspend via status, payout, approval. No ranking, no creator CSV, no fraud view. |
| 8 | Fraud flags: self-referral, buyer across many codes, click spike, duplicate UTR; flagged ≠ payable | partial | Self-referral, IP match and velocity set HELD_REVIEW, which is excluded from payable (:1551-1568, :1815). Missing: many codes per buyer, click spike, and duplicate UTR as a commission flag. `approvePromoterCommission` clears HELD_REVIEW without a suspension check (:2056). |
| 9 | Super admin read-only cross-org creator table | missing | `src/app/admin/page.tsx` has no creator view. |
| 10 | WhatsApp `creator_approved`, test-recipient mode | missing | The generic sender `deliverViaMetaWhatsApp` (`src/lib/crmCommsService.ts:626`) falls back to a sandbox mock. No allowlist or dry-run flag. |

Other audit notes: `createCampaignAsset` doesn't check that the campaign or event belongs to
the org (`growthEngineService.ts:1250`). Unclaimed applications are visible, masked, to every
organiser (`creatorService.ts:211`). `promoters.referral_code` is unique platform-wide.

**Build status (2026-12-08): BUILT, two stacked draft PRs (diff 3.3k non-test lines > 2.5k).**
- PR A `phase2/r25a-backend-portal` (off main 66ce8bf): schema, shared rules, services/APIs,
  `/r/<handle>[/<campaign>]`, creator portal `/creator`, PG + rule tests. PR: #25
- PR B `phase2/r25b-organiser-admin` (stacked on A): organiser Creators tab, super-admin
  creators tab, Promoter→Creator copy in organiser panels, R2.5 e2e + CI. PR: #26
- All 10 gap rows are closed. The `createCampaignAsset` cross-org gap is fixed too.

**Decisions (R2.5).**
1. Campaign terms (flat ₹ or % of net paid) with a per-creator override in `campaign_creators`.
   The old per-event assignment rates stay ignored: every row carries a 10% default that the
   organiser never chose. Without campaign terms the legacy promoter rule (and its hold_days)
   still applies, so live commissions don't change.
2. Hold: payable at max(event end, verification) + `refund_hold_hours` (default 48). States as
   the creator sees them: pending → earned → held → payable → paid, plus reversed and review.
3. A creator code is an offer per campaign event (id `off_cr_<hash>`), kept in sync with the
   campaign discount, dates and creator status. It is capped at the ticket price server-side.
   The per-buyer limit is 5. Code beats link; the source is recorded (COUPON / REFERRAL_LINK).
4. The attribution window default changes 14 → 30 days. Cookies are 30 days. Last click.
5. Fraud flags never reject. A flagged commission is HELD_REVIEW and stays out of payable until
   the organiser clears it (audited). Kinds: SELF_REFERRAL (phone/email/account), BUYER_MANY_CODES
   (≥3 creators in 30 days), CLICK_SPIKE_NO_CHECKOUT (≥50 clicks, 0 checkouts), DUPLICATE_UTR
   (any booking, pass or trip payment).
6. Super-admin creators view: `platform:kpi:read` AND the `platform_super_admin` role; audited.
7. WhatsApp `creator_approved`: `NIGHTLIFEZ_CREATOR_WHATSAPP_MODE` = off (default, dry run) |
   test (only `WHATSAPP_TEST_RECIPIENTS`) | live. Live stays off; the owner enables it.
8. `/r` redirects use a relative Location, and portal links use the caller's host, so the
   first-party cookie lives on the host the buyer actually uses.
9. `/promoter` stays for legacy partners and shows a banner to `/creator` for campaign creators.
   No redirect: a legacy partner who is also a creator keeps the old view.
10. Payout PAID-marking now spends unmatched credit from earlier partial payouts. Before, ₹100
    and then ₹402 against ₹102 + ₹200 + ₹200 left a sale "payable" with a ₹0 balance. Found by
    the e2e; regression-tested in PG.
11. Approving an application reuses the person's existing creator record in that organisation
    (matched by user or phone, as invites already do) and keeps their code. Before, an invited
    creator who also applied got a second record and a second code. Suspended creators are
    refused. Found by the e2e; regression-tested in PG.

**Test evidence (local, 2026-12-08, re-run after decision 11).** typecheck 0 errors; build OK;
unit 177 (160 pass / 17 skip / 0 fail); full serial PG 227 (225 pass / 2 skip / 0 fail). New:
R2.5 PG 20/20, rules 7/7. e2e in CI order on a fresh DB: otp-login, organizer-os,
**r25-creator** (360x800 onboards by invite, 1440x900 by application + approval; payout leg
verified in both; no sideways scroll on /creator or the Creators tab at 360x800, 844x390,
820x1180, 1440x900; a re-run on the same DB also passes), phase2-11, organiser-customers,
responsive, legal-pages: all pass.

## Blockers needing the owner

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

## Next step

RESUME: R2.5 is built as draft PRs #25 (A) and #26 (B, stacked). Owner: review/merge A then B,
then run the launch checklist in PR A. After that, R3 (workstream C: event
tracking, funnel, attribution, abandonment) on `phase2/r3-…` branched from `phase2/r2-organiser-crm`
unless #19–#23 are merged: discovery → design in ledger → reserve the next schema version. The
spec's workstream C section is a summary with OPEN items; record any owner-only decisions.
Optional hardening before R3: S4/S5 from spec §9.9.
