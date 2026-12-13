# NIGHTLIFEZ Phase 2 — Master Specification

| | |
|---|---|
| Status | **v1.0 (2026-12-07).** Workstream A is fully specified; B–H are summarised and must be expanded before their release starts. |
| Sources | The owner's Phase 2 master engineering brief (session brief, release order R0–R8, absolute rules) and the owner's R2 brief "R2 unblock and organiser CRM master spec" (2026-12-07). |
| Ledger | `docs/PHASE2_LEDGER.md` (progress, migration numbering, resume point) |

**Rule for this file.** Every requirement is the owner's, restated. Anything this document had
to decide that the owner did not specify is marked **DECISION (agent)** with its trade-off.
Anything that still needs the owner is marked **OPEN (owner)**.

---

## Part I — Programme

### I.1 Release order (owner-decided)

| Release | Workstream | Scope | Depends on |
|---|---|---|---|
| R0 | — | Checkout gate: PR #16 flow kept green in CI | — |
| R1 | H | Performance baseline and quick wins; region change is recommendation-only | — |
| R2 | A | Organiser customer workspace / CRM (**Part II**) | R1 branch |
| R2.5 | — | Creator portal launch (inserted by the owner 2026-12-08; scope in the ledger's R2.5 section) | R2 merged |
| R3 | C | Event tracking, funnel, attribution, abandonment | — |
| R4 | B | Super-admin command centre | R3 data |
| R5 | D | WhatsApp engagement and campaigns (dry-run and test-recipient modes only) | R3 data |
| R6 | G | City discovery and GPS | — |
| R7 | F | Combined organiser/venue ownership | — |
| R8 | E | Partner onboarding and demo practice environment | — |

### I.2 Absolute rules (bind every release)

1. The agent never merges, force-pushes to main, bypasses checks or promotes to production.
   The owner merges.
2. **Migrations:** no destructive migrations. Additive, backward-compatible ones only. The
   production database is never written by the agent; read-only measurement queries must
   touch no PII.
3. **Payments:** no payment gateway; direct organiser UPI only. **Only organiser
   verification confirms a payment.** A UPI app launch, a return to the site, a screenshot
   or a submitted UTR is never treated as payment.
4. **WhatsApp:** the existing Meta Cloud API integration only.
   - Never send a real marketing message.
   - A live send needs an explicit test-recipient allowlist plus dry-run turned off, and is
     logged.
5. No SMS OTP. Demo, Preview and production stay isolated.
6. Preserve PR #18's guarantees: webhook idempotency, refund and commission reconciliation,
   attribution, and influencer suspension. `tests/upi-intent-link-guard.test.ts` stays green.
7. **Tenancy:** every query is tenant-scoped on the server. Every privileged action and every
   export is audited.
8. **Numbers:** no fake numbers. A chart exists only if its query exists, and "0" is
   distinct from "unavailable".
9. **Stop and ask the owner only for:**
   - a production infrastructure or region change;
   - a destructive or non-additive migration;
   - anything that sends real messages or moves real money;
   - a discovered P0 security hole, reported first with evidence.

### I.3 Release report (spec §15 format; every draft PR carries it)

Summary · baseline · decisions · features · migrations · API changes · security findings ·
test evidence · Preview URL · limitations · rollback · readiness decision · next release.

Each claim is labelled **implemented**, **automated-tested** or **preview-verified**. No PR
ever says "production deployed" or "real-world verified".

### I.4 Test bar (every release)

All of these must actually run, with exact counts reported:

- typecheck, build
- unit tests
- PostgreSQL integration tests on a throwaway local database
- authorization and cross-tenant denial
- e2e at 360×800, 844×390, 820×1180 and 1440×900
- the release-specific tests

Never skip a test to go green. Measure performance before and after for any hot path.

### I.5 Workstreams B–H (summary; expand before each release starts)

| WS | Owner requirement (as given) | Status |
|---|---|---|
| B | Super-admin command centre | OPEN (owner): detail to be written at R4 |
| C | Event tracking, funnel, attribution, abandonment | OPEN (owner): detail to be written at R3 |
| D | WhatsApp engagement and campaigns; dry-run and test-recipient only | OPEN (owner): detail to be written at R5 |
| E | Partner onboarding and demo practice environment | OPEN (owner): detail to be written at R8 |
| F | Combined organiser/venue ownership | OPEN (owner): detail to be written at R7 |
| G | City discovery and GPS | OPEN (owner): detail to be written at R6 |
| H | Performance | Done in R1; see `docs/PHASE2_R1_PERFORMANCE.md` |

---

## Part II — Workstream A: Organiser customer workspace / CRM (R2)

### 1. Business objective

Organiser owners, and the staff they authorise, can see who their customers are and what each
customer bought, paid, got refunded and attended. They can find a customer quickly, act on a
payment or attendance question, and export their own customer list.

All of this happens without seeing any other organisation's data, and without the platform
leaking PII beyond what each role needs.

### 2. User personas and permissions

| Persona | Role id (`shared/src/roles.ts`) | CRM access |
|---|---|---|
| Organiser owner | `organiser_owner` | Full: list, detail, metrics, raw contact details, payment references (UTR), export |
| Organiser administrator | `organiser_admin` | Same as owner, because the role map grants it `org:crm:read`, `org:crm:export`, `org:crm:pii` and `org:payments:manage`. The owner controls who holds this role (team & permissions). |
| Event manager | `event_manager` | List, detail and metrics with **masked** phone and email, no UTR, no export. An event-scoped assignment sees only customers of the assigned events. |
| Box office / check-in staff | `box_office`, `checkin_staff` | No CRM access. Their duties use ticket lookup at the door, which already exists. |
| Venue manager, promoter partner | `venue_manager`, `promoter_partner` | No CRM access |
| Super admin | `platform_super_admin` | Any organisation, but must name the organisation explicitly. **Every** CRM access is audited. |
| Platform operations, support, finance | `platform_operations`, `support_agent`, `finance_ops` | No CRM access. They do not hold `org:crm:read` today. **OPEN (owner):** grant support a masked view later? |

**DECISION (agent): new permission `org:crm:pii`.** It is granted to `platform_super_admin`,
`organiser_owner` and `organiser_admin`.

- **Why:** the brief requires that admins get only explicitly authorised capabilities, and
  staff only what their duties need. A separate permission makes "may see raw phone/email" an
  explicit grant, rather than a side effect of `org:crm:read`.
- **Payment references:** UTR and transaction references are shown only with
  `org:payments:manage`, the permission that already governs payment verification.

**Matrix (enforced on the server):**

| Capability | Permission | owner | admin | event_manager | staff | super admin |
|---|---|---|---|---|---|---|
| List / search / filter customers | `org:crm:read` | ✓ | ✓ | ✓ (own events if event-scoped) | ✗ | ✓ (audited) |
| Customer detail and timeline | `org:crm:read` | ✓ | ✓ | ✓ (own events) | ✗ | ✓ (audited) |
| Customer metrics | `org:crm:read` | ✓ | ✓ | ✓ (own events) | ✗ | ✓ (audited) |
| Raw phone / email | `org:crm:pii` | ✓ | ✓ | masked | ✗ | ✓ |
| UTR / payment reference | `org:payments:manage` | ✓ | ✓ | hidden | ✗ | ✓ |
| CSV export | `org:crm:export` | ✓ | ✓ | ✗ | ✗ | ✓ (audited) |

**Suspensions:**

- **Suspended user** (`users.status='SUSPENDED'`): 403 on every CRM endpoint. This is existing
  behaviour of `assertAuthorized`.
- **Suspended organisation** (`organizations.approval_status='SUSPENDED'`): 403 for every
  non-platform role. Super admin can still read it, audited.
- **DECISION (agent):** suspension is enforced on CRM endpoints only in R2. The fact that other
  organiser endpoints do not check organisation suspension is recorded as a security finding,
  not changed in R2.

### 3. Functional requirements

**FR-A: customer information.** For each customer of the organisation, show:

- full name, WhatsApp/mobile number, email, customer identifier;
- registration information: whether the customer has a NIGHTLIFEZ account, and when it was
  registered;
- purchase history across products:
  - event tickets: `bookings` / `booking_items` / `tickets`;
  - exclusive-access passes and memberships: `memberships`;
  - trips: `trip_bookings`;
- booking and transaction references;
- payment amount, payment status and payment verification status;
- UTR/reference, when permitted;
- refund and cancellation history;
- check-in status: tickets checked in, trips boarded;
- influencer and promoter attribution;
- relevant communication history: WhatsApp outbox messages and consent records for this
  organisation.

**FR-B: search and management.**

- **Search** by name, email, or booking/pass/trip reference code (substring, case-insensitive); and by phone when the whole query is phone-shaped (digits, spaces, `+`, `-`, parentheses) with 4 or more digits, matched against the digits of the stored phone. A name query containing digits is not a phone search.
- **Filters:**
  - date range on purchase creation;
  - event;
  - product kind (ticket / pass / trip);
  - payment status (normalised, see §6.3);
  - booking status (raw per product).
- **Customer detail page,** with purchase history, transaction history and an activity
  timeline.
- **Bounded server-side pagination.**
- **CSV export:** customer list, plus a per-purchase transaction export.
- **Access auditing,** see §9.4.

**FR-C: customer intelligence.** Every metric is listed with its exact definition in §10.
Metrics are computed only where the data supports them. Where a denominator is zero, the API
returns `null` ("unavailable"), never 0.

**FR-D: tenant and role permissions.** See §2. Enforced in server-side SQL and route handlers,
not only in the UI.

**FR-E: privacy and exports.** See §9 and §11.

**FR-F: customer data architecture.** See §6.

### 4. Non-functional requirements

| NFR | Target |
|---|---|
| Tenant isolation | Every CRM query has `organization_id = $1` in SQL. No cross-organisation row ever leaves the database. |
| List latency | Under 1.5 s server time with 5,000 purchases per organisation on a local Postgres. Per-request bounded work (§13). |
| Page size | 25 by default, 100 maximum. Page ≤ 400. |
| Export bound | 10,000 rows per file. Above that: 422, "narrow the filters". |
| Freshness | Live. Every response is computed from the transactional tables at request time. `asOf` is returned. |
| Availability without DB | CRM workspace endpoints return 503 with no Postgres. The in-memory dev store is not supported for R2 endpoints. |
| Accessibility / layout | Usable at 360×800, 844×390, 820×1180 and 1440×900. Cards on mobile, table on desktop, 44 px tap targets. |

### 5. Existing architecture assessment (at R1 head `c6fd502`)

| Area | Exists | Gap / finding |
|---|---|---|
| CRM service | `getOrganizerCrmProfiles` (`crmCommsService.ts:371`): email-keyed profiles, segments, masked PII | (1) Loads **every platform user with a phone** (`:454`). (2) Groups by email only, so one person with two emails counts twice. (3) No pagination; all aggregation in JS. (4) Ignores `bookings.attendee_phone`. (5) No passes or trips. |
| CRM API | `GET /api/organiser/crm` (+ `exportCsv=1`) | Export **not audited**. Header row not run through the CSV guard. |
| CRM UI | `AttendeeCrmPanel` (40 cards, segment pills, export link) | No search, filters, pagination or detail page |
| Analytics CSV | `GET /api/organiser/analytics?format=csv` | **No formula-injection guard** (escapes quotes only). Not audited. |
| Guest CSV | `GET /api/organiser/events/[id]/guests/export` | Not audited; no `Cache-Control: no-store` |
| Authorization | `assertAuthorized` + `ROLE_PERMISSIONS`; `org:crm:read` / `org:crm:export` exist | Event-scoped `event_manager` passes an organisation-scope check, so it sees the whole organisation's CRM. Organisation `SUSPENDED` is never checked. |
| Audit | `recordAuditLog` (`authStore.ts:57`); `audit_logs` has no `organization_id` | No `*EXPORT*` action anywhere |
| CSV guard | `csvCell` / `csvRow` (`lib/csv.ts`), formula prefix `'` | Good; reuse |
| Masking | `maskPhoneNumber` (shared), `maskEmailAddress` (crmCommsService) | Good; reuse |
| Paginated list pattern | `listPaymentInbox` (`paymentInboxService.ts:312`): `COUNT(*) OVER()`, `LIMIT/OFFSET` | Reuse the pattern |

### 6. Data model and entity relationships

#### 6.1 Entities (existing; unchanged by R2)

```
users (identity; phone UNIQUE when present) 1─* sessions, role_assignments
organizations 1─* events 1─* ticket_tiers
organizations 1─* bookings (organization_id denormalised) 1─* booking_items, tickets, booking_attendees, refund_requests
bookings ─ promoter_id / referral_code / campaign_id / utm_* ─> promoters, referral_attributions, promoter_commissions
organizations 1─* membership_plans 1─* memberships        (passes / exclusive access)
organizations 1─* trips 1─* trip_bookings                 (trips / experiences)
organizations 1─* communication_outbox, communication_consents (keyed by phone)
audit_logs (actor, action, target)
```

The brief requires these to stay distinct concepts, each with its own table:

- **customer identity:** derived; see §6.2;
- **organisation relationship:** a customer is "of" an organisation if they have ≥1 purchase
  row with that `organization_id`;
- **booking / order:** a `bookings` row is the order; `booking_items` are its lines;
- **payment:** status, channel, UTR and verification columns on the purchase row, plus
  `payment_records` / `payment_orders`;
- **ticket / pass:** `tickets`, `memberships.pass_code`;
- **refund:** `refund_requests`, plus booking status `REFUND_PENDING` / `REFUNDED`;
- **influencer attribution:** promoter and attribution columns, plus attribution tables.

#### 6.2 Customer identity (DECISION, agent)

**No new customer table.** A customer is derived per organisation from purchase rows, with
one deterministic key:

```
customer_key =
  'p:' || crm_normalize_phone(<account phone if user_id else purchase contact phone>)   -- preferred
  'e:' || lower(trim(email))                                                             -- no usable phone
  'x:' || <purchase id>                                                                  -- neither
customer_id  = 'c_' || left(md5(customer_key), 20)                                       -- opaque, URL-safe, no PII
```

`crm_normalize_phone`:

1. Keep digits only.
2. If 10 digits, prefix `91`.
3. If 11 digits starting with `0`, use `91` + the remaining 10.
4. Accept only 8–15 digits. Anything else is NULL.

The India default matches `normalizePhoneNumber`'s default country (`shared/src/phone.ts`).

**Why phone first:**

- Phone is the verified identity on NIGHTLIFEZ. It is OTP-verified, and unique on `users`.
- Production checkout requires a phone-verified session.
- Email is optional and unverified.

**Why derived, not a table:**

- No backfill, and no new write path on the three purchase flows. A missed write path would
  silently fork identities.
- A customer can buy from several organisations. Each organisation computes its own customers
  from its own rows, so nothing about the customer's other-organisation activity is reachable.
- Trade-off: aggregation is computed per request (bounded; §13). A materialised table can be
  introduced later behind the same API if volume requires it.

**Known limits:**

- Two different people who share a phone number merge into one customer.
- A customer who uses two phones and no account appears as two customers.
- **OPEN (owner):** manual merge/split of customers is out of scope for R2.

#### 6.3 Read model: `crm_org_purchases` view (additive)

One row per purchase across the three product tables, with normalised columns:

| Column | Tickets (`bookings`) | Passes (`memberships`) | Trips (`trip_bookings`) |
|---|---|---|---|
| `purchase_kind` | `TICKET` | `PASS` | `TRIP` |
| `product_id` / `product_title` | `event_id` / `event_title` | `plan_id` / plan name | `trip_id` / trip title |
| contact name/email/phone | `attendee_*`, falling back to the account's | `member_*` | `traveller_*` |
| `amount_inr` | `total_inr` | `amount_inr` (**NULL** on legacy rows; never estimated) | `paid_inr` |
| `payment_ref` (UTR) | `payment_submitted_ref` | `upi_tx_ref` | `upi_tx_ref` |
| `raw_status` | `status` | `status` | `approval_status/payment_status` |

**`payment_state`** is normalised per product:

**Tickets (`bookings`):**

| `payment_state` | Condition |
|---|---|
| `VERIFIED` | `CONFIRMED` and `total_inr > 0` |
| `FREE` | `CONFIRMED` and `total_inr = 0` |
| `DEMO` | `CONFIRMED_DEMO` |
| `AWAITING_VERIFICATION` | `AWAITING_PAYMENT_VERIFICATION` and `payment_submitted_at IS NOT NULL`. A UTR was submitted; **not paid**. |
| `PENDING` | `AWAITING_PAYMENT_VERIFICATION` with nothing submitted, `PENDING_APPROVAL`, or `APPROVED_AWAITING_PAYMENT` |
| `REJECTED` / `EXPIRED` / `CANCELLED` | the same raw status |
| `REFUND_PENDING` / `REFUNDED` | the same raw status |

**Passes (`memberships`):**

| `payment_state` | Condition |
|---|---|
| `VERIFIED` or `FREE` | `ACTIVE`, or `EXPIRED` with `starts_at` set (the pass ran its term); `FREE` when `amount_inr = 0` |
| `AWAITING_VERIFICATION` | `AWAITING_VERIFICATION` |
| `PENDING` | `PENDING_PAYMENT` |
| `REJECTED` | `REJECTED` |
| `EXPIRED` | `EXPIRED` with `starts_at IS NULL` (unpaid hold expired) |

**Trips (`trip_bookings`):**

| `payment_state` | Condition |
|---|---|
| `VERIFIED` | `ADVANCE_PAID` or `FULLY_PAID` (organiser-verified) |
| `AWAITING_VERIFICATION` | `AWAITING_VERIFICATION` |
| `REJECTED` | `REJECTED` |
| `CANCELLED` | approval `REJECTED` |
| `PENDING` | otherwise |

`is_verified_paid` = `payment_state IN ('VERIFIED','REFUND_PENDING')`. Money was verified by
the organiser and has not yet been returned.

**A submitted UTR never makes a row verified** (absolute rule I.2.3).

### 7. API contracts

All endpoints:

- take `organizationId`, which is required;
- return JSON unless they are CSV;
- send `Cache-Control: no-store`;
- run `assertAuthorized` first (401 unauthenticated, 403 suspended or missing permission);
- return 403 for a suspended organisation (non-platform roles) and 404 for an unknown
  organisation;
- return 503 without a database.

| Method / path | Permission | Purpose |
|---|---|---|
| `GET /api/organiser/customers` | `org:crm:read` | Paginated customer list |
| `GET /api/organiser/customers/{customerId}` | `org:crm:read` | Profile, purchases, refunds, attribution, communications, timeline |
| `GET /api/organiser/customers/metrics` | `org:crm:read` | §10 metrics for a period |
| `GET /api/organiser/customers/export` | `org:crm:export` | CSV; `type=customers` (default) or `type=purchases` |

**List query parameters:**

| Parameter | Meaning |
|---|---|
| `q` | 2–100 characters |
| `from`, `to` | ISO dates, inclusive day range on purchase `created_at`, Asia/Kolkata |
| `eventId` | |
| `productKind` | `TICKET` \| `PASS` \| `TRIP` |
| `paymentState` | One of the §6.3 states |
| `bookingStatus` | |
| `sort` | `last_activity` (default) \| `value` \| `name` \| `first_seen` |
| `page`, `pageSize` | |

**Filter semantics:** filters select **purchases**. A customer appears when ≥1 of their
purchases matches. Lifetime columns always summarise **all** of the customer's in-scope
purchases with this organisation.

**List response:**

```json
{ "organizationId": "…", "asOf": "ISO", "page": 1, "pageSize": 25, "total": 123,
  "capabilities": { "canViewContact": true, "canViewPaymentRef": true, "canExport": true, "eventScoped": false },
  "customers": [ { "customerId": "c_…", "name": "…", "phone": "+91…|+91 ••••• 1234", "email": "…|ab***@x",
     "registered": true, "firstSeenAt": "ISO", "lastActivityAt": "ISO",
     "verifiedPurchases": 3, "verifiedValueInr": 4497, "valueUnavailablePurchases": 0,
     "refundedPurchases": 0, "productKinds": ["TICKET","PASS"], "latestPaymentState": "VERIFIED" } ] }
```

**Detail response:**

```json
{ "customer": {…list fields…, "registeredAt": "ISO|null", "consent": [{ "channel","purpose","status","at" }] },
  "purchases": [ { "kind","purchaseId","reference","productId","productTitle","createdAt","amountInr|null",
      "paymentState","rawStatus","paymentChannel","paymentRef|undefined","paymentSubmittedAt","paymentVerifiedAt",
      "quantity","tickets":[{"code","tier","status","checkedInAt"}], "boardedAt",
      "refunds":[{"amountInr","status","reason","createdAt"}], "cancellation":{"at","reason"}|null,
      "attribution":{"promoterName","referralCode","campaignId","utmSource","utmMedium","utmCampaign"}|null } ],
  "communications": [ { "purpose","status","createdAt","sentAt","deliveredAt" } ],
  "timeline": [ { "at":"ISO","type":"PURCHASE_CREATED|PAYMENT_SUBMITTED|PAYMENT_VERIFIED|PAYMENT_REJECTED|CANCELLED|REFUND_REQUESTED|REFUND_UPDATED|CHECKED_IN|TRIP_BOARDED|MESSAGE_SENT|CONSENT", "label":"…","reference":"…" } ] }
```

Purchases are capped at 200 (newest first), communications at 50, and the timeline at 300.
An unknown `customerId`, or one that has no purchase in this organisation (or in the caller's
allowed events), returns **404**. It is never a 403, so existence elsewhere is not revealed.

**Error codes:**

| Code | Meaning |
|---|---|
| 400 | Invalid parameter (bad date, unknown enum, `q` too short) |
| 401 | Unauthenticated |
| 403 | Forbidden, suspended user or suspended organisation |
| 404 | Unknown organisation or customer |
| 422 | Export over the row cap |
| 503 | No database |

### 8. UI and navigation requirements

- A new organiser workspace tab, **"customers"**, in `OS_SECTIONS`. It is linkable with
  `/organiser?org=<id>&section=customers`.
- The existing "attendee crm" tab (segments plus consent) stays unchanged.
- **Metric tiles:** each shows its value or "—" (unavailable), with a one-line definition.
- **Filter bar:**
  - search;
  - date from/to;
  - event;
  - product;
  - payment status;
  - booking status;
  - reset.
- **Results:** a card list below 768 px and a table at 768 px and above; pagination
  (previous / next, "x–y of N").
- **Detail:** a bottom sheet on mobile and a modal on desktop.
  - Profile header: masked or raw contact, depending on capability.
  - Purchases, with payment state, refund, check-in and attribution.
  - Activity timeline, newest first.
- **States:**
  - Export buttons are shown only when `capabilities.canExport` is set.
  - A "contact details hidden for your role" note is shown when contact is masked.
  - Labels for the two payment states that are easiest to confuse:

| State | Label |
|---|---|
| `AWAITING_VERIFICATION` | "UTR submitted — not verified" |
| `VERIFIED` | "Verified by organiser" |

### 9. Security and privacy requirements

1. **Tenant scope in SQL.** Every query starts from `crm_org_purchases WHERE organization_id =
   $1` (plus `product_id = ANY($allowedEvents)` for event-scoped roles). Detail sub-queries
   (tickets, refunds, outbox, consents) also bind `organization_id`, or join through an
   org-scoped purchase id.
2. **IDOR.**
   - `customerId` is an opaque hash, and is always re-checked against the organisation.
   - A purchase id is never accepted from the client.
3. **Masking.**
   - Without `org:crm:pii`, phone and email are masked on the server (`maskPhoneNumber`,
     `maskEmailAddress`).
   - Search still works on the server side, but the raw value is never returned.
4. **Auditing.**
   - **Always audited:**
     - customer detail view (`CRM_CUSTOMER_VIEWED`);
     - export (`CRM_CUSTOMERS_EXPORTED` / `CRM_PURCHASES_EXPORTED`, with filters and row
       count);
     - any access by a platform role (`CRM_PLATFORM_ACCESS`).
   - **Also audited after R2's hygiene fixes:**
     - the legacy CRM export (`CRM_LEGACY_EXPORTED`);
     - the analytics export (`ANALYTICS_EXPORTED`);
     - the guest export (`GUEST_LIST_EXPORTED`).
   - **DECISION (agent):** organiser list and metrics reads are **not** audited per request.
     That would flood `audit_logs`, and those reads return masked or aggregate data.
5. **UTR.** Only with `org:payments:manage`, and never in the customer export. The purchases
   export includes it only for that permission.
6. **No secrets.** Payment credentials, OTPs and session tokens are never selected.
7. **Suspended user or organisation:** see §2.
8. **Input bounds:** `q` ≤ 100 characters, page ≤ 400, pageSize ≤ 100, date range ≤ 731 days.
   Everything is parameterised SQL; there is no string interpolation of user input.
9. **Findings from the R2 audit (fixed in R2 unless marked open).**
   - **S1 (high; code on main): cross-account phone disclosure in the legacy CRM.**
     `crmCommsService.getOrganizerCrmProfiles` loaded every platform user with a phone and
     mapped a guest booking's typed attendee email to that account's phone. An organiser who
     added a manual guest with someone's email could read that person's phone in the legacy
     CRM CSV, or message it through comms with raw PII. **Fix:** only accounts linked by
     `user_id` to the organisation's own bookings are read; otherwise the booking's own
     attendee phone is used. Regression test T19. Whether this was ever exploited in production
     was not checked (the production database is out of bounds for the agent).
   - **S2 (medium):** exports (legacy CRM, analytics, guest list) were not audited. Fixed (§9.4).
   - **S3 (medium):** the analytics CSV had no formula-injection guard. Fixed (`csvRow`).
   - **S4 (medium):** event-scoped event managers saw the whole organisation in the CRM. Fixed for
     the new endpoints. **OPEN:** the legacy `/api/organiser/crm` route still checks org scope only.
   - **S5 (medium, OPEN):** organisation suspension is enforced in the new CRM endpoints only;
     other organiser endpoints ignore it.

### 10. Analytics and metric definitions

**Basis:**

- **Source:** `crm_org_purchases` for the organisation (and allowed events), plus `tickets`.
- **Freshness:** live at request time.
- **Period:** `[from, to]` in Asia/Kolkata. The default is the last 30 days.
- **Verified purchase:** `is_verified_paid` (§6.3).
- **Known amount:** `amount_inr IS NOT NULL`.

| Metric | Definition (exact) | Null when |
|---|---|---|
| `payingCustomersAllTime` | Distinct customers with ≥1 verified purchase | never (0 allowed) |
| `payingCustomersInPeriod` | Distinct customers with ≥1 verified purchase created in the period | never |
| `firstTimeCustomers` | Customers whose earliest verified purchase falls in the period | never |
| `returningCustomers` | Customers with a verified purchase in the period **and** one created before `from` | never |
| `repeatCustomers` | Customers with ≥2 verified purchases (all time) | never |
| `repeatRate` | `repeatCustomers / payingCustomersAllTime` | payingAllTime = 0 |
| `averageOrderValueInr` | `SUM(amount_inr) / COUNT(*)` over verified purchases in the period with a known amount | that count = 0 |
| `purchaseFrequency` | Verified purchases in the period / `payingCustomersInPeriod` | payingInPeriod = 0 |
| `historicalValuePerCustomerInr` | All-time `SUM(amount_inr)` of verified, known-amount purchases / `payingCustomersAllTime`. **Historical to date; not a prediction.** This is the "customer lifetime value" the brief asks for. | payingAllTime = 0 |
| `retentionRate` | Of customers with a verified purchase in the previous period of equal length, the share who also have one in this period | previous = 0 |
| `refundRate` | Ticket purchases created in the period with raw status `REFUNDED` / (verified + `REFUNDED`) ticket purchases created in the period. Tickets only; passes and trips have no refund records. | denominator = 0 |
| `attendanceRate` | Checked-in tickets / issued tickets (status ≠ `CANCELLED`/`REVOKED`) for events that started before now, among the organisation's verified ticket purchases | issued = 0 |
| `eventsAttendedPerCustomer` | Distinct (customer, event) pairs with ≥1 checked-in ticket / distinct customers holding ≥1 issued ticket for a started event | denominator = 0 |
| `valueUnavailablePurchases` | Verified purchases with a NULL amount (legacy passes). Shown so that value metrics are not over-trusted. | never |
| `segments` | Counts, sorted descending (see below) | never |

**Segments:**

| Segment | Definition |
|---|---|
| `first_time` | exactly 1 verified purchase |
| `repeat` | ≥2 verified purchases |
| `lapsed` | ≥1 verified purchase, the latest more than 90 days ago |
| `never_paid` | 0 verified purchases (pending, expired or rejected only) |
| `refunded` | ≥1 `REFUNDED` |
| `registered` | has an account |
| `guest` | has no account |

**Excluded by design:**

- `DEMO` and `FREE` purchases never count as revenue.
- `AWAITING_VERIFICATION` never counts as paid.
- No projected or predicted values are shown.

### 11. Export requirements

- **Permission:** `org:crm:export`. The same filters as the list. A 10,000-row cap; above it,
  422 with the matched count.
- **Customer export columns:** CustomerId, Name, Phone, Email, Registered, FirstSeenAt,
  LastActivityAt, VerifiedPurchases, VerifiedValueInr, ValueUnavailablePurchases,
  RefundedPurchases, Products.
  - Contact is raw only with `org:crm:pii`. Today every role with export also has pii, but the
    check is independent.
- **Purchase export columns:** Reference, Kind, Product, CustomerId, Name, Phone, Email,
  CreatedAt, AmountInr, PaymentState, RawStatus, PaymentChannel, PaymentRef (only with
  `org:payments:manage`, otherwise the column is omitted), PaymentSubmittedAt,
  PaymentVerifiedAt, Promoter/ReferralCode.
- **Every cell, the header included,** goes through `csvCell`. That neutralises leading
  `= + - @ TAB CR` with a `'` prefix, keeps plain phone numbers intact, and always
  double-quotes.
- **Response headers:** `Content-Type: text/csv; charset=utf-8`,
  `Content-Disposition: attachment; filename="nightlifez-<org>-customers-<yyyymmdd>.csv"`,
  `Cache-Control: no-store`.
- **Audited** before the response is returned, with the filters and the row count.

### 12. Database migration strategy

Reserved version `nlz-2026-12-09-r2-crm-readmodel-v1` (ledger). All changes are additive,
appended to `bootstrapDb.ts` DDL and mirrored in `db/schema.sql`:

1. `CREATE OR REPLACE FUNCTION crm_normalize_phone(text) RETURNS text IMMUTABLE`
2. `CREATE OR REPLACE VIEW crm_org_purchases AS …`
3. Indexes, all `IF NOT EXISTS`:
   - `bookings(organization_id, created_at DESC)`
   - `memberships(organization_id, created_at DESC)`
   - `trip_bookings(organization_id, created_at DESC)`
   - `refund_requests(booking_id)`
   - `communication_outbox(organization_id, created_at DESC)`

No table or column is altered or dropped. Old code ignores the view and function.

### 13. Performance requirements

- **Bounded:** one SQL statement per list request (aggregate plus `COUNT(*) OVER()` plus
  `LIMIT/OFFSET`). Detail is one parallel batch of at most 6 queries. Metrics is one
  statement.
- **No unbounded reads:** no full-table scans of `users`, and no JS-side filtering of other
  organisations' rows.
- **Target:** list p50 under 1.5 s and detail under 1 s, at 5,000 purchases per organisation on
  local Postgres. Measured in the PG suite and reported in the PR.
- **Region:** latency is dominated by the DB hop until PR #22 (`sin1`) is merged. Every CRM
  endpoint is one or two round trips.

### 14. Error and empty states

| Case | UI |
|---|---|
| No customers yet | "No customers yet — they appear here after the first booking, pass or trip." |
| Filters match nothing | "No customers match these filters." + reset |
| Metric unavailable (`null`) | "—" plus the reason ("no verified purchases in this period") |
| 403 | "You don't have access to customer data for this organisation." |
| Suspended organisation | "This organisation is suspended." |
| 422 export | "Too many rows (N). Narrow the filters to export." |
| 503 | "Customer data is temporarily unavailable." |
| Network error | Inline retry |

### 15. Test matrix

| # | Test | Type |
|---|---|---|
| T1 | Owner: list, detail, metrics, raw contact, UTR, export | PG |
| T2 | Admin: same as owner | PG |
| T3 | Event manager (organisation-wide): masked contact, no UTR, export 403 | PG |
| T4 | Event manager (event-scoped): sees only customers of the assigned event; another event's customer detail is 404 | PG |
| T5 | Box office / check-in staff / venue / promoter: 403 on all CRM endpoints | PG |
| T6 | Super admin: any organisation, and the access is audited | PG |
| T7 | Cross-tenant: an organisation A owner querying B is 403; B's `customerId` under A's `organizationId` is 404 | PG |
| T8 | A customer who bought from A and B: A's view shows only A's purchases, communications and refunds | PG |
| T9 | Suspended user: 403. Suspended organisation: 403 for owner, allowed for super admin. | PG |
| T10 | Unauthenticated: 401 on every endpoint | PG |
| T11 | Search by name, phone digits, email, reference. Every filter. Sort. | PG |
| T12 | Pagination: bounds, `total` stable, `pageSize` > 100 is clamped/400 | PG |
| T13 | Transaction history: payment states, including that a UTR alone is not verified | PG |
| T14 | Refund history and cancellation on detail and timeline | PG |
| T15 | Export: CSV headers, filters honoured, audit row written, formula-injection cells neutralised, 422 over the cap | PG |
| T16 | Large dataset: 5,000 purchases and ~2,000 customers, list/detail/metrics within target | PG |
| T17 | Concurrent requests: 20 parallel list calls give identical totals; no pool exhaustion | PG |
| T18 | Metrics: exact expected values on a hand-built dataset, and `null` versus 0 | PG |
| T19 | Legacy CRM / analytics / guest exports are audited; analytics CSV neutralises formulas | PG / unit |
| T20 | UI: customers tab, filters, detail, pagination, at 360×800 / 844×390 / 820×1180 / 1440×900 | e2e |
| T21 | Existing suites stay green: R0 checkout gate, upi-intent-link-guard, full PG suite | CI |

All test data is synthetic, in throwaway local databases. No real customer PII is read or
exported.

### 16. Acceptance criteria

1. **T1–T21 pass** in CI and locally, with exact counts in the PR.
2. **Owner and admin** can find any of their customers by name, phone, email or reference, and
   open a full history with payment, refund, check-in, attribution and communications.
3. **Event manager** sees masked contact details and no UTR, and cannot export.
4. **Others:** staff and other tenants get 403 or 404.
5. **No cross-organisation data** in any response or export (asserted by tests).
6. **Exports** are audited and formula-safe.
7. **Metrics** match their §10 definitions on a known dataset. Unavailable is distinct from 0.
8. **Preview:** the deployment serves the new tab and APIs. Unauthenticated is 401 and
   cross-tenant is 403.

### 17. Rollback strategy

- **Code:** revert the R2 PR. No consumer outside R2 uses the view or function.
- **Schema:** leave it in place. It is additive and harmless. To remove it, the owner runs:

  ```sql
  DROP VIEW IF EXISTS crm_org_purchases;
  DROP FUNCTION IF EXISTS crm_normalize_phone(text);
  ```

  The five indexes can be dropped with `DROP INDEX IF EXISTS`. None of this deletes data.
- **Permissions:** `org:crm:pii` disappears with the revert. Event managers then fall back to
  the legacy CRM tab's behaviour.

### 18. Out of scope (R2)

- **Manual customer merge or split; tags and notes.** **OPEN (owner):** wanted?
- **Sending messages from the CRM.** That is R5 (dry-run and test-recipient only).
- **Predictive customer lifetime value, cohort charts, and the funnel.** R3/R4, once tracking
  data exists.
- **Super-admin cross-tenant customer search UI.** R4. R2 provides audited per-organisation
  access only.
- **Fixing organisation-suspension enforcement on non-CRM organiser endpoints.** Recorded as a
  finding.
- **Replacing the legacy "attendee crm" tab.** It stays, with its full-user-table read fixed.
