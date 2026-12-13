# NIGHTLIFEZ — Targeted UPI Intent Failure Investigation & Description-Free One-Tap Experiment

**Branch:** `fix/upi-intent-description-experiment`  
**Base (`main`):** `9178645` (PR #27: `feat/live-one-tap-upi-checkout`)  
**Production status:** Untouched (not merged or deployed).

---

## 1. Executive Summary

- **Was `tn` present in the existing Android one-tap intent?** **Yes.** When `UPI_ONE_TAP_INTENT_ENABLED=true` and `UPI_P2M_INTENT_CHECKOUT_ENABLED` is disabled, `evaluateOrgP2mIntentCheckout` calls `buildUpiPaymentRequest` (`implementation/shared/src/upi.ts`), emitting `tn=NIGHTLIFEZ%20<REF>` (for the failed test booking: `tn=NIGHTLIFEZ%20MEM-AFE91A`).
- **Is the QR payload actually identical to the Android intent payload?**
  - **Inner `upi://pay?...` URI:** **Yes, byte-identical** in standard one-tap mode (`UPI_ONE_TAP_INTENT_ENABLED=true`, `UPI_P2M_INTENT_CHECKOUT_ENABLED=false`). Both `buildOrgDirectUpiInstructions` (QR `qrPayload`) and `evaluateOrgP2mIntentCheckout` (intent `upiPayUri`) call `buildUpiPaymentRequest` with the same `upiId`, `payeeDisplayName`, `amountInr`, and `referenceCode`.
  - **Transport & initiation context:** **Different.** QR encodes raw `upi://pay?...` scanned inside the UPI app's camera scanner. Android one-tap wraps `upiPayUri` via `buildP2mAndroidIntentUrl` into `intent://pay?...#Intent;scheme=upi;action=android.intent.action.VIEW;S.browser_fallback_url=...;end` (except Firefox Android, which omits `S.browser_fallback_url`), launching from Chrome as an external browser `ACTION_VIEW` intent.
  - **Code path note:** Previously, `checkoutService.ts` and `app/api/trips/[slug]/book/route.ts` invoked `buildOrgDirectUpiInstructions` and `evaluateOrgP2mIntentCheckout` separately (reading the profile twice and invoking `buildUpiPaymentRequest` twice). Both now derive from the shared `buildCanonicalUpiCheckoutPayloads` / `buildUpiPaymentRequest` builder in `@nightlifez/shared`.
- **Is `tr` currently included?** **No.** `buildUpiPaymentRequest` emits only `["pa", "pn", "am", "cu", "tn"]` (or `["pa", "pn", "am", "cu"]` when `omitTransactionNote: true`). `tr`, `tid`, `mc`, `mode`, `orgid`, `sign`, `url`, `mam`, and `purpose` are excluded from standard one-tap UPI.
- **Experiment implemented:** Added server-controlled flag `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE` (default `false`). When enabled alongside `UPI_ONE_TAP_INTENT_ENABLED=true`, `tn` is completely omitted from the standard UPI Intent URI while preserving `pa`, `pn`, `am`, `cu=INR`, internal DB `referenceCode`, QR fallback (retaining `tn`), manual UPI ID fallback, and organiser bank-credit verification.

---

## 2. Root-Cause Hypotheses

Observed real-device evidence on `biz.falcorco354@fbl` (`FALCOR COMMERCIAL PRIVATE LIMITED`, ₹1):
- **QR scan:** Succeeded.
- **Manual Pay to UPI ID:** Succeeded.
- **Android Google Pay one-tap intent (ICICI Bank payer account, `tn=NIGHTLIFEZ MEM-AFE91A`):** Declined with `"Your money has not been debited. You've exceeded the bank limit for this payment. Retry with a smaller amount."`

Hypotheses ordered by plausibility:

1. **H1 — Browser-originated unsigned standard `upi://pay` intent blocked by payer PSP / NPCI OC-76A risk policy (primary structural risk):**  
   Under NPCI Circular `NPCI/UPI/2023-24/OC/76A` and Google Pay / ICICI PSP risk controls, external browser `ACTION_VIEW` `upi://pay` intents without merchant intent onboarding (`mc`, unique `tr`, and/or PSP signature `sign` + `orgid`) are frequently blocked by Google Pay / ICICI Bank with the generic `"You've exceeded the bank limit"` message, whereas in-app camera QR scanning and manual VPA entry follow different initiation risk paths and succeed.
2. **H2 — Prefilled `tn` (`NIGHTLIFEZ MEM-AFE91A`) triggers intent-specific validation, keyword/brand filtering, or unsigned-intent restriction:**  
   In `upi://pay` browser intents (unlike manual VPA entry where no note is typed or QR scanning where the app handles static/merchant QR context differently), a prefilled free-text `tn` containing uppercase words/hyphens or mismatching expected intent parameters may cause Google Pay or ICICI Bank's UPI switch to reject the intent. Testing the description-free URI (`UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=true`) isolates this variable cleanly without touching any other parameter.
3. **H3 — VPA intent acceptance restriction at acquiring PSP (Federal Bank `@fbl`) or payer bank (ICICI):**  
   Even if `biz.falcorco354@fbl` is an `@fbl` merchant VPA that accepts QR and manual VPA transfers, Federal Bank / NPCI may not have browser-based unsigned UPI Intent enabled on this VPA, or ICICI may require signed P2M intent (`mc`, `tr`, `mode=04`, `sign`). If Variant B (description-free) fails with the same error on a real device, H1/H3 is confirmed and the issue should be escalated to Federal Bank / ICICI / PhonePe merchant intent support rather than blindly mutating URI parameters.

> **Important:** There is **no proof yet** that `tn` caused the failure. Only a controlled real-device Android test comparing Variant A and Variant B can confirm or falsify H2.

---

## 3. Existing Implementation Findings (PR #27 & Checkout Surfaces)

### 3.1 PR #27 (`71cd431` / merge `9178645`)
PR #27 separated `UPI_ONE_TAP_INTENT_ENABLED` (standard direct UPI intent, no invented `mc`) from `UPI_P2M_INTENT_CHECKOUT_ENABLED` (P2M intent requiring explicit `mc` in Production):
- `implementation/web/src/lib/upiP2mIntentService.ts`:
  - `isUpiOneTapIntentEnabled` reads `UPI_ONE_TAP_INTENT_ENABLED`.
  - `evaluateOrgP2mIntentCheckout` falls back to `STANDARD_UPI` when P2M is disabled (or when P2M has no valid MCC in Production and `UPI_ONE_TAP_INTENT_ENABLED=true`), calling `buildUpiPaymentRequest`.
- `implementation/shared/src/checkout.ts`: Added `intentMode: "P2M_MERCHANT" | "STANDARD_UPI"`.
- `implementation/web/src/components/checkout/CheckoutFlow.tsx` & `implementation/web/src/components/DirectUpiPaymentPanel.tsx`: Render **Pay with UPI** button when `p2mIntent.enabled && p2mIntent.eligible && p2mIntent.upiPayUri`, launching via `buildP2mAndroidIntentUrl`.

### 3.2 All Checkout Surfaces & Reference Generation
| Surface | Service / Route | Reference Prefix & Uniqueness | Amount Calculation | URI / QR Builder |
|---|---|---|---|---|
| **Event tickets** | `repository.ts` (`createDemoBooking`), `checkoutService.ts` (`ticketView`) | `NLZ-<6 hex>` (`crypto.randomBytes(3)`) | Server-side `calculateBookingPricingBreakdown` | `buildOrgDirectUpiInstructions` + `evaluateOrgP2mIntentCheckout` → `buildUpiPaymentRequest` |
| **Exclusive Access** | `communityModulesService.ts` (`createMembershipRequest`), `checkoutService.ts` (`passView`) | `MEM-<6 hex>` (`makeRef("MEM")`) | Server-side DB `membership_plans.price_inr` | `buildOrgDirectUpiInstructions` + `evaluateOrgP2mIntentCheckout` → `buildUpiPaymentRequest` |
| **Community trips** | `communityModulesService.ts` (`createTripBookingRequest`), `api/trips/[slug]/book/route.ts` | `TRP-<6 hex>` (`makeRef("TRP")`) | Server-side `trip.advanceInr * seats` | `buildOrgDirectUpiInstructions` + `evaluateOrgP2mIntentCheckout` → `buildUpiPaymentRequest` |
| **Payment orders** | `paymentOrderService.ts` (`createServerPaymentOrder`, `getPaymentOrderInstructions`) | Uses `booking.referenceCode` for UPI note (`orderRef` is `NLZ-ORD-<8 hex>`) | Server-side `booking.totalInr` | `buildUpiPaymentUri` / `buildOrgDirectUpiInstructions` → `buildUpiPaymentRequest` |

### 3.3 Encoding & Android Wrapper Verification
- `encodeUpiComponent` in `implementation/shared/src/upi.ts` uses RFC 3986 `encodeURIComponent(value).replace(/%40/g, "@")`. Spaces are encoded as `%20` (never `+`), `@` remains literal for VPA readability, and `sanitizeUpiPayeeName` strips `&`, `#`, `%`, `+`, `=`, `?`, quotes, and non-ASCII characters.
- `buildP2mAndroidIntentUrl` in `implementation/web/src/lib/upiLaunch.ts`:
  - Extracts the query after `upi://pay?` verbatim and constructs:
    `intent://pay?<query>#Intent;scheme=upi;action=android.intent.action.VIEW;S.browser_fallback_url=<encoded>;end`
  - Does **not** drop, reorder, double-encode, or duplicate any parameter.
  - Does **not** pin `package=`, allowing Android's system UPI chooser / default app to handle the intent.
  - Omits `S.browser_fallback_url` on Firefox Android due to known over-redirection bugs.

---

## 4. Before / After URI Parameter Comparison (Controlled Matrix)

Test input (non-live test data matching the observed failure structure):
- `pa`: `biz.falcorco354@fbl`
- `pn`: `FALCOR COMMERCIAL PRIVATE LIMITED`
- `am`: `1` (`1.00`)
- `cu`: `INR`
- `referenceCode`: `MEM-AFE91A`

| Variant | Flag State | Generated `upi://pay` URI | Included Params | Missing Params | Status |
|---|---|---|---|---|---|
| **A. Existing Baseline** | `UPI_ONE_TAP_INTENT_ENABLED=true`, `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=false` | `upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR&tn=NIGHTLIFEZ%20MEM-AFE91A` | `pa`, `pn`, `am`, `cu`, `tn` | `tr`, `tid`, `mc`, `mode`, `orgid`, `sign`, `url`, `mam`, `purpose` | Active when experiment flag OFF |
| **B. Description Removed** | `UPI_ONE_TAP_INTENT_ENABLED=true`, `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=true` | `upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR` | `pa`, `pn`, `am`, `cu` | `tn`, `tr`, `tid`, `mc`, `mode`, `orgid`, `sign`, `url`, `mam`, `purpose` | Controlled experiment |
| **C. Description Removed + `tr`** | N/A | *Not generated* | — | — | **Deferred:** `tr` is not supported in standard `buildUpiPaymentRequest`; it belongs to P2M (`buildUpiP2mIntentRequest` with `mc`, `mode=04`, `purpose=00`) requiring acquiring bank/PSP approval. |

**Android Intent URL for Variant B:**
```text
intent://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR#Intent;scheme=upi;action=android.intent.action.VIEW;S.browser_fallback_url=<ENCODED_FALLBACK_URL>;end
```

**QR Code Payload (unchanged in all variants):**
```text
upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR&tn=NIGHTLIFEZ%20MEM-AFE91A
```

The machine-generated local matrix report can be regenerated anytime (without initiating transactions) via:
```bash
node --experimental-strip-types implementation/web/scripts/generate-upi-comparison-matrix.mjs
```
This writes `local-artifacts/upi-intent-comparison-matrix.json` (gitignored).

---

## 5. Code Changes

- `implementation/shared/src/upi.ts`:
  - Added `UPI_BASE_ALLOWED_PARAMS = ["pa", "pn", "am", "cu"]`, `UpiPaymentRequestOptions = { omitTransactionNote?: boolean }`, `formatUpiTransactionNote`, and `buildCanonicalUpiCheckoutPayloads`.
  - Updated `buildUpiPaymentRequest` to omit `tn` completely when `omitTransactionNote: true` while still validating `referenceCode`, `pa`, `pn`, and `am`.
- `implementation/shared/src/checkout.ts`:
  - Added `UpiIntentVariant`, `UpiIntentBookingCategory`, `UpiIntentDiagnostics`, and optional `intentVariant` / `diagnostics` fields on `CheckoutP2mIntentView`.
- `implementation/web/src/lib/upiP2mIntentService.ts`:
  - Added `isUpiOneTapOmitTransactionNoteEnabled(env)` reading `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE` (default `false`).
  - Updated `evaluateOrgP2mIntentCheckout` to derive the standard intent payload through `buildCanonicalUpiCheckoutPayloads` with `{ omitIntentTransactionNote: isUpiOneTapOmitTransactionNoteEnabled(env) }` and emit non-sensitive generation diagnostics.
- `implementation/web/src/lib/checkoutService.ts` & `implementation/web/src/app/api/trips/[slug]/book/route.ts`:
  - Passed explicit `bookingCategory` (`EVENT_TICKET`, `EXCLUSIVE_ACCESS`, `TRIP_ADVANCE`) to `evaluateOrgP2mIntentCheckout`.
- `implementation/web/src/lib/upiIntentDiagnostics.ts` & `implementation/web/src/app/api/checkout/upi-diagnostic/route.ts`:
  - Added Zod-allowlisted, rate-limited, PII-free diagnostic logging (`variant`, optional field presence booleans, `paymentMethod`, `bookingCategory`, `attemptTimestamp`, `launchResult`, `correlationRef`). Explicitly non-confirming (`verified: false`).
- `implementation/web/src/lib/upiLaunch.ts`, `implementation/web/src/components/checkout/CheckoutFlow.tsx`, `implementation/web/src/components/DirectUpiPaymentPanel.tsx`:
  - Wired non-blocking diagnostic reporting on `LAUNCH_ATTEMPTED`, `NO_APP`, `BLOCKED`, and `RETURNED_TO_BROWSER`.
- `implementation/shared/tests/upi-request.test.ts` & `implementation/web/tests/upi-description-experiment.test.ts`:
  - Added regression tests covering URI construction, `tn` omission, encoding, Android wrapper, QR/intent parity, all 3 booking categories + payment order, pending states, manual fallbacks, exactly-once ticket issuance, and diagnostic schema safety.
- `implementation/web/scripts/generate-upi-comparison-matrix.mjs`:
  - Reproducible test-only matrix generator script.

---

## 6. Automated Verification Results

- **Typecheck (`npm run typecheck`):** Passed (`@nightlifez/shared` and `@nightlifez/web`, 0 errors).
- **Shared unit tests (`npm run test:shared`):** 43/43 passed (0 failed, 0 skipped).
- **Web unit tests (`npm run test:web`):** 166 passed, 0 failed (16 PG-only tests skipped in default non-DB run).
- **Targeted experiment tests (`node --experimental-strip-types --test implementation/web/tests/upi-description-experiment.test.ts`):** 5/5 passed.
- **PostgreSQL integration tests (isolated local Postgres on port 55499, `phase1-direct-upi-pg.test.ts` & `checkout-hold-pg.test.ts`):** 13/13 passed (concurrency holds, expiry, UTR lock, cross-module verification, exactly-once ticket issuance).
- **Production Next.js build (`npm run build:web`):** Passed cleanly (`next build` compiled all routes including `/api/checkout/upi-diagnostic`).

---

## 7. Real-Device Android Test Plan (Human-Controlled)

Execute on Preview (or an allowlisted test session with `UPI_ONE_TAP_INTENT_ENABLED=true` and `UPI_ONE_TAP_ALLOWED_USER_IDS=<test-user-id>`) **without** enabling globally in production:

### Test Environment Controls
- **Device:** Same physical Android device used in the prior failure.
- **UPI App:** Google Pay.
- **Payer Bank Account:** ICICI Bank.
- **Payee VPA:** `biz.falcorco354@fbl` (`FALCOR COMMERCIAL PRIVATE LIMITED`).
- **Amount:** ₹1.00 (exact server-calculated amount).
- **Network:** Same mobile/Wi-Fi network where practical.
- **Booking References:** Use a **fresh booking/pass request** for each attempt to prevent duplicate charges or stale hold issues.

### Comparison Matrix to Execute
1. **Run 1 — Existing Baseline URI (`UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=false`):**
   - Tap **Pay with UPI** → verify Google Pay opens with `FALCOR COMMERCIAL PRIVATE LIMITED`, `₹1.00`, and note `NIGHTLIFEZ <REF>` → attempt authorisation.
2. **Run 2 — Description-Free URI (`UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=true`):**
   - Tap **Pay with UPI** → verify Google Pay opens with `FALCOR COMMERCIAL PRIVATE LIMITED`, `₹1.00`, and **no** transaction note prefilled → attempt authorisation.
3. **Run 3 — QR Payment Fallback:**
   - Open QR fallback on another screen and scan from Google Pay → ₹1.00 → authorise.
4. **Run 4 — Manual VPA Payment Fallback:**
   - Use **Pay to UPI ID** manually with `biz.falcorco354@fbl` and `₹1.00` → authorise.

### Fields to Record for Each Run
- Booking category & fresh internal `referenceCode`
- App opened (chooser / Google Pay)
- Payee name shown
- Amount shown
- Transaction note shown or absent
- Whether payment was authorised via UPI PIN
- Whether money was debited
- Exact bank/app error code and verbatim message (if declined)
- UPI transaction ID / RRN (if succeeded)
- Confirm NIGHTLIFEZ stayed in `PAY` / `WAITING` until organiser manually confirmed bank credit, and issued exactly 1 pass/ticket after verification.

### Decision Gate After Real-Device Testing
- **If Run 2 (description-free) succeeds while Run 1 fails:** Do **not** enable globally immediately. Repeat 2–3 legitimate manually authorised ₹1 test payments across fresh bookings (and optionally PhonePe/Paytm) to establish repeatability and confirm organiser bank-statement reconciliation works cleanly without `tn` (using payer name + UTR/RRN).
- **If Run 2 fails with the exact same error as Run 1:** Do **not** blindly mutate other URI parameters (`tr`, `mc`, `mode`, etc.). Escalate the recorded evidence (both URIs, timestamps, Google Pay / ICICI exact error, and successful QR/manual RRN) to Federal Bank (`@fbl`) / ICICI / NPCI merchant intent support to confirm whether standard browser UPI Intent acceptance is restricted on `biz.falcorco354@fbl` or requires bank-onboarded signed P2M intent.

---

## 8. Known Limitations & Operational Notes

1. **Dynamic configuration & redeployment:** `isUpiOneTapOmitTransactionNoteEnabled()` reads `process.env.UPI_ONE_TAP_OMIT_TRANSACTION_NOTE` dynamically on every server request (it is never `NEXT_PUBLIC_*` inlined). On self-hosted Node (`next start`), updating the env var and restarting the server takes effect immediately without rebuilding. On Vercel, updating an Environment Variable in project settings requires triggering a redeploy (or Instant Rollback to a previous deployment) for immutable serverless function instances to pick up the new env value.
2. **Bank reconciliation without `tn`:** When `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=true`, the payer's UPI transaction will not carry `NIGHTLIFEZ <REF>` in the bank narration. The organiser still reconciles via amount, payer account name, timestamp, and optional buyer-submitted 12-digit UTR (`DirectUpiPaymentPanel` / `CheckoutFlow` still display `referenceCode` on-screen).
3. **P2M remains disabled:** `UPI_P2M_INTENT_CHECKOUT_ENABLED` is unchanged and remains `false` in production.

---

## 9. Rollback Instructions

To immediately revert to baseline behaviour:
1. Set `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=false` (or remove the env var) in the environment configuration.
2. If on Vercel, redeploy or use **Instant Rollback**; if self-hosted, restart the web process.
3. No database migrations were introduced, so no schema rollback is needed.
4. To disable one-tap intent entirely and fall back to manual UPI ID + QR, set `UPI_ONE_TAP_INTENT_ENABLED=false`.

---

## 10. Recommendation

1. Deploy branch `fix/upi-intent-description-experiment` to **Preview only** with `UPI_ONE_TAP_INTENT_ENABLED=true` and `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=true` (and optionally `UPI_ONE_TAP_INTENT_ALLOWED_USER_IDS` scoped to the test account).
2. Execute the controlled 4-run Android test plan in Section 7 against `biz.falcorco354@fbl` for ₹1.
3. Do not declare the production issue resolved or merge to `main` for global rollout until real-device Android payment repeatability is verified or bank/PSP escalation confirms the exact merchant intent requirement.
