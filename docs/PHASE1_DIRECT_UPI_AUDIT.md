# Phase 1 — Direct Organiser UPI: Stage 1 Audit

Audited on 2026-12-05 against `origin/main` @ `465dfb4` (PR #9 merged; PR #10 diagnostics NOT merged and not depended on).
No code was changed before this report was written.

## 1. Checkout entry points

| # | Surface | Buyer UI | Create API | Claim API | Organiser action API |
|---|---------|----------|-----------|-----------|----------------------|
| 1 | Event tickets | `web/src/components/BookingFlow.tsx` (event page) | `POST /api/bookings` → `repository.createDemoBooking` | `POST /api/bookings/[id]/upi-claim` → `submitAttendeeUpiClaim` | `POST /api/organiser/payments/[bookingId]/verify` → `verifyOrganiserUpiPayment` |
| 2 | Exclusive Access memberships / passes | `web/src/app/exclusive-access/page.tsx` | `POST /api/exclusive-access` and `POST /api/memberships` → `createMembershipRequest` | `PATCH /api/exclusive-access`, `PATCH /api/memberships` → `submitMembershipUpiClaim` | `PATCH /api/organiser/exclusive-access`, `PATCH /api/organiser/memberships` (`ACTIVATE`/`REJECT`) → `updateMembershipByOrganiser` |
| 3 | Trips (advance) | `web/src/app/trips/page.tsx` | `POST /api/trips/[slug]/book` → `createTripBookingRequest` | `PATCH /api/trips/[slug]/book` → `submitTripAdvanceUpiClaim` | `PATCH /api/organiser/trips` (`VERIFY_ADVANCE`/`REJECT_ADVANCE`/`COLLECT_BALANCE`) → `updateTripBookingByOrganiser` |
| 4 | Payment orders | none (API only) | `POST /api/payments/orders` (`CREATE_ORDER`) → `createServerPaymentOrder` | none | signed webhook `POST /api/webhooks/payments` → `processRawPaymentWebhook` |
| 5 | Wallet | `web/src/app/bookings/page.tsx` shows "Awaiting Direct UPI verification" status only | — | — | — |

Event pass "Exclusive Access passes" are the same `memberships` rows (pass code + access links); there is no separate pass table.

## 2. Where organiser UPI details are stored

- `organiser_payment_profiles` (one row per organization): `upi_enabled`, `upi_id`, `payee_display_name`, `payment_instructions`, `updated_by`, `updated_at`.
- Read via `getOrganiserPaymentProfile` / `getPublicOrganiserPaymentInfo` (`organiserPaymentService.ts`). The public variant hides the profile unless enabled AND the VPA passes `isValidUpiVpa`.
- Edited via `PUT /api/organiser/organizations/[id]/payment-profile` (`org:payments:manage`, org-scoped) with audit log `PAYMENT_PROFILE_UPDATED`.
- `payment_orders.upi_intent_uri` stores a derived `upi://pay` string per order.
- No other copy of the organiser VPA exists. Each surface looks it up from the booking's own `organization_id`, so one organiser's VPA can't be shown for another organiser's booking.

## 3. Existing states

| Module | Column | Values |
|--------|--------|--------|
| Event booking | `bookings.status` | `PENDING_APPROVAL, APPROVED_AWAITING_PAYMENT, AWAITING_PAYMENT_VERIFICATION, REJECTED, EXPIRED, CONFIRMED, CONFIRMED_DEMO, CANCELLED, REFUND_PENDING, REFUNDED` |
| | `bookings.payment_status` | `PENDING, CONFIRMED, FAILED, CANCELLED, REFUND_PENDING, REFUNDED` |
| | claim fields | `payment_submitted_at`, `payment_submitted_ref`, `payment_verified_at/by`, `payment_rejection_reason`, `payment_expires_at` (30 min) |
| Membership | `memberships.status` | `PENDING_PAYMENT, AWAITING_VERIFICATION, ACTIVE, EXPIRED, REJECTED` (+ `revoked_at/reason`) |
| | claim fields | `upi_tx_ref` only. **No submitted-at, verified-at/by or rejection reason** |
| Trip booking | `trip_bookings.approval_status` | `PENDING_APPROVAL, APPROVED, REJECTED` |
| | `trip_bookings.payment_status` | `PENDING, AWAITING_VERIFICATION, ADVANCE_PAID, FULLY_PAID, REJECTED` |
| | claim fields | `upi_tx_ref` only. **No submitted-at, verified-at/by or rejection reason** |
| Payment order | `payment_orders.status` | `CREATED, PENDING, CAPTURED, FAILED, REFUNDED, EXPIRED` |

## 4. Existing claim and verification operations

### Event tickets: mostly sound
- Claim: row lock (`FOR UPDATE`), ownership check (signed-in owner, or HMAC claim token for guests), state check, amount cross-check, org-scoped advisory lock `utr:<org>:<utr>`, duplicate check, plus partial unique index `uniq_bookings_org_submitted_utr`.
- Verify: `org:payments:manage` scoped to the booking's org (route and service), row lock, state must be `AWAITING_PAYMENT_VERIFICATION`, "tickets already issued" guard, tickets + ledger + payment_record + commission inside a single transaction, audit log.
- The second concurrent approval blocks on the row lock, then sees `CONFIRMED` and fails. Tickets are issued exactly once.

### Memberships: weak
- `submitMembershipUpiClaim`: **no status check**. A claim on an `ACTIVE` membership downgrades it to `AWAITING_VERIFICATION`. A claim on `REJECTED`/`EXPIRED` is accepted. No row lock or advisory lock: the duplicate check is check-then-write. The DB unique index catches only same-table races, and the raw `23505` surfaces as an opaque error.
- `updateMembershipByOrganiser('ACTIVATE')`: **no precondition**. It activates a `PENDING_PAYMENT` membership with no claim, re-activates `REJECTED`/`EXPIRED` ones, and every repeat call **re-extends `expires_at`** (not idempotent). The audit log has no amount, UTR or before-state.

### Trips: weakest
- `PATCH /api/trips/[slug]/book` (claim) has **no authentication or ownership check**. Anyone who knows or guesses a `TRP-` reference can attach a UTR. There is no state check (claims are accepted on rejected or already-paid bookings) and no lock.
- `VERIFY_ADVANCE` has **no precondition**. It marks the advance paid with no claim, on rejected travellers, and repeatedly. `REJECT_ADVANCE` leaves the seats held.
- Seats are decremented at request time and never released unless the traveller is rejected. There is no expiry.

### Duplicate UTR
- Event checks are org-scoped and cover the `bookings` table only. Membership and trip checks are global within their own table.
- **No cross-module check.** The same UTR can be submitted for an event booking, a membership and a trip of the same organiser.

### Payment orders / webhook: conflicts with Phase 1 rules
- `processRawPaymentWebhook` parses a Razorpay-shaped payload (`payload.payment.entity`). On `payment.captured` it **automatically confirms bookings and activates memberships** with no organiser action. This breaks non-negotiable rule 8: only organiser-authorised verification of actual incoming credit may confirm payment. It is also gateway-style plumbing, against the "No Razorpay / no payment gateway" rule.
- It **rounds** the amount: `Math.round(entity.amount / 100)`. This breaks the "never round" rule.
- `getPaymentReadinessStatus` reports `BANK_WEBHOOK_RECONCILIATION` whenever `PAYMENT_WEBHOOK_SECRET` is set.

## 5. Critical defect found during the audit
`expireStaleUpiBookings()` expires **every** `AWAITING_PAYMENT_VERIFICATION` booking older than 30 minutes, **including bookings where the buyer has already submitted a UTR**. If an organiser does not verify within 30 minutes of booking creation:
1. the booking becomes `EXPIRED`,
2. inventory is released and can be resold,
3. the organiser can no longer approve the claim ("cannot be verified in state EXPIRED"),
4. the buyer has paid real money and receives nothing.

This runs on every claim, verify and list call, so it fires in normal use.

## 6. Organiser permissions
- `org:payments:manage` covers payment profile, verification queue, verify, and membership/trip payment actions. All routes call `assertAuthorized(session, perm, { organizationId })`.
- The `/api/organiser/payments` list enforces per-org scope. Platform `platform:kpi:read` sees all orgs.
- The membership and trip services re-scope every write with `WHERE organization_id = $2`. Cross-org writes return "not found".
- Gap: the verification queue lists **event bookings only**. Membership and trip claims are buried in separate tabs, with no search, filter or pagination.

## 7. Checkout surfaces that still lead with an intent link
| Surface | Primary payment control today |
|---------|------------------------------|
| Event (`BookingFlow.tsx`) | Mobile: full-width **"Pay with UPI"** `upi://pay` intent button. iOS: Google Pay / PhonePe / Paytm app-scheme links. Manual UPI-ID instructions hidden behind "No UPI app opened?" toggle. QR hidden on mobile. |
| Exclusive Access (`exclusive-access/page.tsx`) | Same intent-first pattern: "Pay with UPI" + iOS app links. |
| Trips (`trips/page.tsx`) | "Open UPI App" intent link + small QR; no copy controls, no instructions. |
| Payment orders | API returns `upiIntentUri` only. |

## 8. Paths without direct manual UPI support
- Trips: no UPI-ID copy, no amount copy, no instructions, unauthenticated claim.
- Payment orders: no manual instructions in the response, and confirmation runs only through the webhook (see §4).
- Every surface builds the UPI payload in the browser (event) or returns only an intent URI. None returns a single server-calculated "payment instructions" object.

## 9. PR #9 / PR #10
- PR #9 (merged) made `buildUpiPaymentRequest` the single canonical static P2P payload (`pa, pn, am, cu, tn`; no `tr`). Phase 1 reuses it unchanged for the QR payload.
- PR #10 (draft, diagnostics-only, `/admin/upi-diagnostics`) is independent. Phase 1 neither merges nor imports it. It stays a separate PR.

## 10. Phase 1 plan derived from this audit
1. One server-built `DirectUpiPaymentInstructions` object, returned by every create endpoint and used by one shared buyer component (copy-first on mobile, large QR on desktop, no intent links).
2. Harden the membership and trip claims to event-booking parity: authentication or claim token, state preconditions, row lock, org-scoped cross-module UTR advisory lock and duplicate check.
3. A guarded, idempotent, audited organiser decision for every module, routed through one unified payment inbox with search, filters, sort and pagination.
4. Fix the claimed-booking expiry defect.
5. Webhook capture no longer confirms anything. It is recorded for organiser review only, and amounts are never rounded.
6. Schema: claim and verification columns for memberships and trips, plus inbox indexes (additive, `IF NOT EXISTS`).
