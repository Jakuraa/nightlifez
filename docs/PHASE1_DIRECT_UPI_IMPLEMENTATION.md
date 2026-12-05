# Phase 1 — Direct Organiser UPI: Implementation

Branch `feat/phase1-direct-organiser-upi`, based on `465dfb4` (PR #9 merged). It builds on the findings in
[`PHASE1_DIRECT_UPI_AUDIT.md`](PHASE1_DIRECT_UPI_AUDIT.md). PR #10 (diagnostics) is not merged and not imported.

## 1. Rules this implementation enforces

- Money goes from the buyer straight to the organiser's personal UPI ID. NIGHTLIFEZ never collects, holds or pools funds. There is no gateway and no Razorpay.
- The buyer UI contains **no `upi://` intent links** (a source scan in a test enforces this). Paying is manual: copy the UPI ID and amount, or scan the optional QR.
- Nothing confirms a payment except an organiser with `org:payments:manage` on the record's own organisation. That organiser must tick "I have checked my bank account and ₹X has been credited". Opening a UPI app, scanning a QR, returning to the page, submitting a UTR, or a webhook never issues tickets, activates passes or confirms seats.
- Amounts are always computed on the server and never rounded. Paise are kept (₹10.50 → `am=10.50`). Zero, negative, sub-paise, non-finite and over-₹1,00,000 amounts are refused.

## 2. Architecture

```
            server (single source of truth)                         browser
 ┌───────────────────────────────────────────────┐      ┌──────────────────────────────────────┐
 │ create booking / membership / trip / order    │      │ DirectUpiPaymentPanel (shared)        │
 │   └─ buildDirectUpiInstructions()  (shared)   │ ───▶ │  mobile: "Copy UPI ID & Amount" +     │
 │        upiId, payeeName, amountInr,           │      │          copy UPI / amount / ref,     │
 │        amountText, referenceCode, qrPayload,  │      │          optional save-able QR        │
 │        payBy, organiserNote                   │      │  desktop: large QR + copy controls    │
 │                                               │      │  8-step instructions, UTR form        │
 │ claim UTR (per module, owner/claim-token)     │ ◀─── │  submit UTR → AWAITING verification   │
 │   └─ cross-module UTR lock utr:<org>:<utr>    │      └──────────────────────────────────────┘
 │                                               │      ┌──────────────────────────────────────┐
 │ paymentInboxService                           │      │ OrganiserPaymentInbox (Ticket Ops →   │
 │   listPaymentInbox(): events+passes+trips     │ ───▶ │  Payments): search, filters, sort,    │
 │   decidePaymentClaim(): guarded, idempotent,  │ ◀─── │  pagination, dup-UTR warnings,        │
 │     audited approve / reject                  │      │  confirm-credit dialog                │
 └───────────────────────────────────────────────┘      └──────────────────────────────────────┘
```

### Shared (`implementation/shared/src/directUpi.ts`)
- `buildDirectUpiInstructions()` builds one `DirectUpiPaymentInstructions` object. It reuses PR #9's `buildUpiPaymentRequest`, a static P2P payload (`pa, pn, am, cu, tn`) with **no `tr`**, so the bank-limit P0 fix is preserved.
- `normalize{EventBooking,Membership,Trip}PaymentStatus()` map every module's columns to one lifecycle: `PENDING_PAYMENT → AWAITING_ORGANISER_VERIFICATION → CONFIRMED`, or `REJECTED / EXPIRED / CANCELLED`.
- `formatExactInr()` is for display only (₹1,605.00) and never throws. An empty inbox totals ₹0.00.
- Types: `PaymentInboxItem`, `PaymentInboxPage`, `PaymentInboxQuery` (zod), `PaymentDecision`.

### Server
| File | Responsibility |
|------|----------------|
| `web/src/lib/utrRegistry.ts` | Cross-module UTR duplicate check under the org-scoped advisory lock `utr:<org>:<utr-lowercase>`. It covers events, memberships and trips. A rejected claim releases its UTR. |
| `web/src/lib/paymentInboxService.ts` | Unified inbox: memory and PG implementations, `UNION ALL` over the three tables, search (UTR, reference, buyer name, email, phone), filters (status, kind, product, date range, duplicates only), sort (time or amount), pagination of at most 100 per page, summary counts, product facets and duplicate-UTR flags. `decidePaymentClaim()` dispatches to the module's guarded transition. |
| `web/src/lib/organiserPaymentService.ts` | Event claim and verify (pre-existing row-locked path, kept). **Fix:** stale-booking expiry no longer expires bookings that already carry a submitted UTR (audit §5). |
| `web/src/lib/communityModulesService.ts` | Membership and trip claims hardened to event parity: ownership (signed-in owner, or the HMAC claim token for guest trips), state preconditions, row lock, cross-module UTR lock. `ACTIVATE` / `VERIFY_ADVANCE` now need a submitted claim, a matching amount and the expected state, and return `ALREADY_*` on replay instead of re-extending expiry. |
| `web/src/lib/paymentOrderService.ts` | Returns manual instructions. `payment.captured` webhooks are **recorded for organiser review only** and never confirm. The amount is `entity.amount / 100` with no rounding. Readiness is `MANUAL_UTR_REVIEW`. |
| `web/src/app/api/organiser/payment-inbox/route.ts` | `GET` inbox (org-scoped, `org:payments:manage`). |
| `web/src/app/api/organiser/payment-inbox/decision/route.ts` | `POST` approve or reject. The organisation is resolved from the record, never from the request body. Rate limit 120/min per user. Responses: 404, 403, 409 (conflict, duplicate, amount or reference mismatch, already decided) or 400. |

### Buyer UI
- `web/src/components/DirectUpiPaymentPanel.tsx`: one component for all surfaces. `BookingFlow.tsx` (events), `app/exclusive-access/page.tsx` (passes and memberships) and `app/trips/page.tsx` (trips) all render it.
- `web/src/lib/directUpiUi.ts` holds the pure UI logic: copy sequence, step copy, UTR validation and status copy. It has unit tests.
- If the server returns no valid instructions (organiser UPI missing or invalid), the buyer sees "Payment details unavailable … Do not pay yet" instead of a payment form.

### Organiser UI
- `web/src/components/OrganiserPaymentInbox.tsx` sits in Organiser OS → Ticket Operations → Payments, above the UPI settings.
  - Approving opens a dialog. It shows the buyer, reference, exact amount and UTR, plus instructions to check the bank or UPI app (not an SMS or buyer screenshot). "Verify & Activate" stays disabled until the bank-credit box is ticked.
  - Rejecting needs a reason.
  - **No bulk approve, by design.** Every approval is an individual bank-credit confirmation.
- The legacy one-click "Verify & Approve" queue (`OrganiserPaymentsPanel`) and the trip and membership one-click verify buttons were removed. Those panels now point to the inbox.

## 3. State machine

| Unified state | Event `bookings.status` | Membership `status` | Trip `payment_status` |
|---------------|------------------------|---------------------|-----------------------|
| PENDING_PAYMENT | `AWAITING_PAYMENT_VERIFICATION` with no UTR | `PENDING_PAYMENT` | `PENDING` (approved) |
| AWAITING_ORGANISER_VERIFICATION | `AWAITING_PAYMENT_VERIFICATION` with UTR | `AWAITING_VERIFICATION` | `AWAITING_VERIFICATION` |
| CONFIRMED | `CONFIRMED` (tickets issued) | `ACTIVE` (links unlocked) | `ADVANCE_PAID` / `FULLY_PAID` |
| REJECTED | `REJECTED` / payment `FAILED` | `REJECTED` | `REJECTED` |
| EXPIRED / CANCELLED | `EXPIRED` / `CANCELLED` | `EXPIRED` | — |

Every approval runs in one transaction. It row-locks the record, checks the state, amount and reference, and then issues tickets, activates access or confirms the seat. It writes the audit log in the same transaction. A concurrent second approval blocks on the lock, sees the new state and returns `ALREADY_CONFIRMED` with no second issuance. The PG test covers this with 2 parallel approvals and 1 ticket set.

## 4. Database changes (additive, idempotent)

`web/db/schema.sql` and `bootstrapDb.ts` (`SCHEMA_VERSION = nlz-2026-12-05-phase1-direct-upi-v1`). All statements use `IF NOT EXISTS`. Nothing is dropped, renamed or backfilled destructively.
- `memberships`: `amount_inr`, `payment_submitted_at`, `payment_verified_at`, `payment_verified_by`, `payment_rejection_reason`.
- `trip_bookings`: `payment_submitted_at`, `payment_verified_at`, `payment_verified_by`, `payment_rejection_reason`.
- Inbox indexes: `idx_{bookings,memberships,trip_bookings}_upi_inbox` on (org, status, submitted_at DESC), and `idx_*_org_utr_lookup` on (org, lower(trim(utr))).

## 5. Environment variables

**No new mandatory environment variables, and no secrets changed.** Variables the e2e script reads (test-only, never read by the app):

| Variable | Purpose |
|----------|---------|
| `E2E_BASE_URL` | Server under test (default `http://127.0.0.1:3100`). |
| `E2E_SCREENSHOT_DIR` | Where Phase 1 screenshots are written. |
| `E2E_VERCEL_BYPASS` | Optional Vercel protection-bypass token, sent as `x-vercel-protection-bypass` when testing a protected Preview. |
| `E2E_VERCEL_SHARE_URL` | Alternative to the bypass token: a temporary Vercel share link (`…/?_vercel_share=…`). Each browser context opens it once to get the deployment-access cookie. Never commit the link. |
| `E2E_EVENT_SLUG` | Event used for checkout (default `solstice-soundwave-bengaluru-2026`). |

`PAYMENT_WEBHOOK_SECRET` keeps its existing meaning. Webhooks are verified and recorded, but they no longer confirm anything.

## 6. Tests

| Suite | What it covers |
|-------|----------------|
| `shared/tests/direct-upi.test.ts` | Payload (pa, pn, exact am, no `tr`), paise kept, invalid amounts and VPA refused, status normalisation, display formatting. |
| `web/tests/phase1-direct-upi-ui.test.ts` | Copy sequence, mobile and desktop steps, UTR validation, QR decodes (jsQR) to the exact payload, no-intent-link source scan. |
| `web/tests/phase1-direct-upi.test.ts` (10) | In-memory: instructions (UPI ID, payee, exact amount, reference; none when unconfigured or ₹0), zero or fractional payment orders refused, no tickets before approval, exactly-once issuance and idempotent replay, rejection releases the UTR, expiry (claimed bookings never expire), pass and trip ownership and one-time activation, cross-module duplicate UTR, org boundaries, and inbox search, filters, sort and pagination at volume. |
| `web/tests/phase1-direct-upi-pg.test.ts` (8) | PostgreSQL: concurrent approvals issue, activate or credit exactly once (events, passes, trips), approve racing reject, one UTR claimed concurrently across three modules (one succeeds), claimed-booking expiry, inbox SQL (filters, search, sort, pagination, summary, facets, duplicate flags, org isolation). |
| `web/tests/phase2-11-features.test.ts` (updated) | A signed `payment.captured` webhook leaves the membership pending. Only claim plus organiser ACTIVATE activates it. Readiness is `MANUAL_UTR_REVIEW`. |
| `web/tests/e2e-phase1-direct-upi.mjs` (18 checks) | Playwright, buyer → organiser on events, passes and trips. Desktop and mobile layouts, clipboard contents, QR decode, untruncated UPI ID, forged trip claim → 403, cross-module duplicate UTR, permission matrix (anonymous 401, attendee 403, venue staff 403), decision guards (no bank confirmation → 400, wrong amount or reference → 409), approve through the dialog, replay → `ALREADY_CONFIRMED` with the ticket count unchanged, reject with a reason, no horizontal overflow on a 390px phone, buyer wallet shows PAID / PAYMENT VERIFIED, 11 screenshots. |
| Updated e2e: `e2e-milestone2-upi`, `e2e-phase2-11`, `e2e-organizer-os` | Moved from the removed intent-first UI and one-click verify to the copy-first panel and inbox dialog. They still assert that nothing confirms before organiser verification. |

CI (`.github/workflows/ci.yml`) now also runs `phase1-direct-upi-pg.test.ts` and `e2e-phase1-direct-upi.mjs`.

### Vercel Preview run (2026-12-05)

`e2e-phase1-direct-upi.mjs` passed **18/18** against the PR's Preview deployment `nightlifez-6uxnpx3wb-jakuraa.vercel.app` (app code as in commit `c764cc9`, PostgreSQL-backed, `productionMode:false`). The full log is in [`qa/phase1-direct-upi/preview-e2e-run.log`](qa/phase1-direct-upi/preview-e2e-run.log).

Before running, I confirmed that Preview and Production use **different databases**:
- `DATABASE_URL` has separate Preview and Production entries.
- The public plan listings differ: Production shows 1 plan and the Preview shows 4 different ones.

Five attempts were run. Two passed in full: the 17-check version, and this 18-check version that adds the wallet check. Three stopped early on network timeouts between the test machine and Vercel: a page load waiting for network idle, a 30 s load timeout, and a socket ETIMEDOUT. The script was hardened after each:
- it waits for page load plus up to 8 s of network idle;
- navigation timeout is 60 s;
- teardown retries each request and never hides the original error.

After every attempt, the organiser's payment profile was back in its original state: disabled, no UPI ID, the owner's own payee name and instructions. The test pass plans were archived. Pending claims left by the stopped attempts (`NLZ-64ABC9`, `NLZ-2EFE20`, `NLZ-DF5AD6`, `NLZ-3C34F0`, `MEM-21EB47`, `TRP-1A9331`) were rejected through the inbox as "e2e cleanup", which releases their UTRs and inventory.

Test records that remain on the Preview database (named `Phase1 …`, `… Buyer`, UTRs starting `MXA`):
- from the two passing runs: confirmed test tickets, active test passes, confirmed trip seats and rejected mobile claims;
- the test trips (`Phase1 Hampi …`), since trips have no unpublish action.

Screenshots from the Preview run, in [`qa/phase1-direct-upi/`](qa/phase1-direct-upi/):

| # | Screen |
|---|--------|
| 01 | Buyer, desktop event checkout: payee, UPI ID, exact amount, reference, large QR, 8 steps |
| 02 | Buyer, desktop, after UTR submission: awaiting organiser verification, no tickets |
| 03 | Buyer, mobile (iPhone): "Copy UPI ID & Amount" first, full UPI ID visible |
| 04 | Buyer, mobile: optional QR expanded with save link |
| 05 | Buyer, mobile (Android): Exclusive Access pass, pending payment |
| 06 | Buyer, desktop: trip advance submitted |
| 07 | Organiser inbox: needs-verification list across events, passes and trips |
| 08 | Organiser approval dialog: bank-credit confirmation required |
| 09 | Organiser inbox filtered to verified |
| 10 | Organiser inbox on a 390px phone |
| 11 | Buyer ticket wallet after verification: booking shows PAID / PAYMENT VERIFIED |

## 7. Known limitations

1. Pending memberships and trip advances have **no automatic expiry** (event bookings do: 30 min, unless a UTR was submitted). Organisers reject stale ones from the inbox.
2. If the buyer reloads the checkout page, the panel is gone (there is no endpoint to re-fetch instructions). The booking and claim survive and appear in the wallet. Submitting the UTR after a reload needs the reference and the original page.
3. After a trip claim is rejected, the trip page doesn't offer to resubmit, although the API allows it.
4. No bulk approval, by design: each payment needs its own bank-credit confirmation.
5. `next lint` is not configured in this repo (pre-existing).
6. Bank credit itself can't be verified by the platform. The organiser's tick-box confirmation is the control, as the spec requires.
