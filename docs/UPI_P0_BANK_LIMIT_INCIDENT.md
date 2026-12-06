# P0: Real UPI payments declined with "You exceeded the bank limit for this payment"

**Status: OPEN.** The fix is in draft PR #9 and has not been verified with a real payment.

The incident closes only when both of these happen:
1. A real payment is credited to the organiser's bank account.
2. The organiser verifies the matching booking in NIGHTLIFEZ, and its passes are issued.

A successful redirect to a UPI app does not count.

## Symptom (reported by owner)

- WhatsApp OTP sign-in succeeds. On mobile the customer taps "Pay with UPI" and a UPI app opens.
- Google Pay, PhonePe and other apps then show: *"Your money has not been debited. You exceeded the bank limit for this payment. Try with a smaller amount."*
- This happens on multiple phones, for multiple users.
- No money is debited. NIGHTLIFEZ creates a booking reference as expected.

## Two kinds of UPI request

| | Static P2P request | Dynamic merchant (P2M) collection request |
|---|---|---|
| Parameters | `pa`, `pn`, optional `am`, `cu`, `tn` | `pa` (a bank-onboarded **merchant** VPA), `pn`, `mc` (merchant category code), a unique `tr` per request, `am`, `cu`, `tn`. Depending on the PSP it may also need `url`, `mode`, `orgid` and `sign`. |
| Transaction reference | The payer's UPI app generates it, as with a static QR | The merchant supplies it as `tr` |
| Typical payee | Any UPI ID | A verified merchant |
| What the docs say | Same shape as a static UPI QR | Google Pay's business-integration docs list `tr` and `mc` as mandatory and say `tr` "must be unique for each request". They also say business channels "must … be verified merchants by NPCI/banks". |

**`tr` is not prohibited in general.** It is a required, legitimate field in the dynamic merchant flow. Nothing in this incident shows that `tr` is always rejected for personal VPAs.

## What NIGHTLIFEZ sent before the fix (confirmed from code)

`buildUpiPaymentUri` in `implementation/shared/src/upi.ts` produced this for every surface:

```
upi://pay?pa=<vpa>&pn=<name+with+plus>&am=<amount>&cu=INR&tr=NLZ-XXXXXX&tn=NIGHTLIFEZ+NLZ-XXXXXX
```

This is a **hybrid** of the two request types:
- It has the dynamic-merchant `tr`.
- It has none of `mc`, `url` or a signature.
- It is sent to a VPA whose account type the application cannot know.

## Confirmed facts

| Fact | Evidence |
|---|---|
| Every UPI request carried `tr` = booking reference and no `mc` | Pre-fix `shared/src/upi.ts` on `main` (`e23635a`) |
| Spaces were encoded as `+` (`URLSearchParams`), which some apps display literally | Same file |
| No amount validation: negative → `0.00`, `NaN` → `am=NaN`, no per-transaction ceiling | Same file |
| The note differed by surface (`NIGHTLIFEZ …` vs `nightlifez …`) | `paymentOrderService.ts`, `organiserPaymentService.ts` |
| QR, Android link and iOS links carried the **same** parameters (no divergence) | Client code review and the QR decode test |
| Amounts come from server records on every surface (booking total, trip advance × seats, plan price), never from the client | `api/payments/orders`, `api/trips/[slug]/book`, `api/memberships`, `api/exclusive-access` routes |
| The amount format `NNNN.00` was valid | Same file |
| Duplicate-UTR protection, claim tokens, verification RBAC, state transitions and no-tickets-before-verification were already correct | Existing and new tests |
| Google publishes **no** iOS URL scheme for Google Pay India. Its docs cover only the Android intent (`upi://pay`, optionally pinned to package `com.google.android.apps.nbu.paisa.user`) and the web method `https://tez.google.com/pay` | developers.google.com/pay/india (in-app payments, overview, create-payment-method) |
| PSP docs give these iOS prefixes: `tez://upi/pay?` (Google Pay), `phonepe://pay?`, `paytmmp://pay?`. Juspay maps scheme `tez` to Google Pay. Cashfree and NTT also list `gpay` as a scheme, with no path. | Cashfree UPI-intent and JS SDK docs, Juspay Blaze iOS README, NTT DATA iOS guide |

## Production VPA: what could NOT be verified

**I could not inspect the production organiser VPA or its account type. Nothing in this report establishes whether it is a personal, consumer-app "business" or bank-onboarded merchant VPA.**

- **Where it lives:** the VPA is stored per organisation in Postgres (`organiser_payment_profiles.upi_id`, `payee_display_name`). It is not an environment variable.
- **Vercel:** listing project env vars returned `403 forbidden`. Only variable names would have been read in any case.
- **Public API:** `https://nightlifez.com/api/events` returned **0 published events**, so `/api/events/<slug>/payment-options` could not be queried.
- **Database:** I did not access the production database and hold no credentials for it.

**Owner action.** Check this in the Organiser console → Payments tab, or run the read-only query below, which never prints the full VPA:

```sql
SELECT organization_id,
       upi_enabled,
       left(split_part(upi_id, '@', 1), 2) || '***@' || split_part(upi_id, '@', 2) AS vpa_masked,
       payee_display_name
FROM organiser_payment_profiles
WHERE upi_enabled;
```

Then ask the beneficiary bank or app whether that VPA is a **verified merchant VPA** (with an MCC) or a personal one.

## Hypotheses (not proven)

| # | Hypothesis | Assessment |
|---|---|---|
| D | The hybrid request (dynamic `tr` without `mc` or signature) is rejected by payer apps or PSPs for this VPA, with a generic "bank limit" message | **Leading hypothesis.** It fits "every app, every amount, no debit". Similar public reports exist (one open-source project fixed the same symptom by dropping `tr`), but none is authoritative. **Unproven until a real-device test.** |
| A/B | The VPA is unsupported, or the beneficiary account has merchant or collection restrictions | **Plausible, unverified.** It depends on the VPA's account type (see above). |
| H | Bank-side limits on the payer or the beneficiary | **Unlikely as the sole cause:** the same result occurs on every phone and amount. It can't be ruled out from code. Ask the beneficiary bank about credit limits. |
| C | URI encoding (`+` for spaces) | **Confirmed defect, but unlikely as the decline cause.** Fixed. |
| E | Invalid note | **Unlikely.** The note was valid. It is now canonical and at most 50 characters. |
| F | INR amount format | **Ruled out:** the format was correct. Validation was added. |
| G | Android intent compatibility | **Unlikely:** the same `upi://pay` payload went to all apps through the system chooser. |
| I | QR vs deep-link difference | **Ruled out:** identical before and after. Now enforced by tests. |
| — | The iOS Google Pay scheme `tez://upi/pay` works on current GPay iOS | **Unverified.** It is PSP-documented, not Google-documented. Must be tested on a real iPhone. If it fails, the customer can still scan the QR or pay manually to the displayed VPA. |

## Fix in PR #9

- **One builder.** `buildUpiPaymentRequest` (`shared/src/upi.ts`) emits a **static P2P** request containing only `pa, pn, am, cu, tn`. It omits the dynamic-merchant fields (`tr, tid, mc, mode, orgid, sign, url, mam`) by design.
- **Strict validation.** It checks the VPA, the beneficiary name, the amount and the reference, and throws `UpiPaymentRequestError` instead of emitting an altered request.
  - The amount must be greater than 0, finite, have at most 2 decimals, and be no more than ₹1,00,000.
  - The amount is never rounded, clamped or lowered.
- **Reference in the note.** The booking reference goes in `tn` as `NIGHTLIFEZ <REF>`. Verification still uses the UTR and the organiser's check of the credit.
- **Encoding.** RFC 3986 encoding (`%20`). Inputs are sanitised, so double encoding cannot happen.
- **iOS app links.** `UPI_APP_SCHEME_PREFIX` and `buildUpiAppDeepLink` build them from the same query. The prefixes are pinned by tests, and their provenance is documented in code.
- **Event checkout.** The QR, the Android `upi://` link and the iOS links share one memoized request.
- **All surfaces use the canonical request:** event bookings, payment orders, trips and memberships. Trips and memberships validate the request **before** inserting rows.
- **₹0 totals** produce no UPI link.

**If the static request is also declined and the VPA is a verified merchant VPA,** the next step is a **full dynamic merchant request**: `mc` plus a unique `tr`, PSP-signed where required, still Direct UPI. Never a smaller amount.

## Bank-side dependencies (owner)

1. Account type of the production VPA: personal, consumer-app "business", or bank-onboarded merchant with an MCC.
2. If it is a merchant VPA, the MCC, and whether the bank or PSP allows unsigned intent/QR requests, or requires signed requests or a static merchant QR.
3. Any limits on incoming credit for the beneficiary account.

## Real-device verification plan

Use a small owner-approved amount (for example a ₹10 test event) and the real beneficiary. Record every row.

| # | Device / app | Entry path | Exact URI (VPA masked) | Amount | Error stage (none / app open / beneficiary screen / PIN / post-PIN) | Bank/PSP error text | Beneficiary name shown? | Debit? | Credit seen by organiser? | Booking verified + passes issued? |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Android, Google Pay | Pay with UPI → chooser → GPay | `upi://pay?pa=xx***@hdl&pn=…&am=10.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-…` | | | | | | | |
| 2 | Android, PhonePe | Pay with UPI → chooser → PhonePe | | | | | | | | |
| 3 | Android, Paytm | Pay with UPI → chooser → Paytm | | | | | | | | |
| 4a | iPhone, Google Pay | "Google Pay" button (`tez://upi/pay?…`) | | | | | | | | |
| 4b | iPhone, PhonePe | "PhonePe" button (`phonepe://pay?…`) | | | | | | | | |
| 4c | iPhone, Paytm | "Paytm" button (`paytmmp://pay?…`) | | | | | | | | |
| 5 | Second device | Scan the desktop QR with any UPI app | | | | | | | | |
| 6 | Any | Manual: copy the VPA, pay the exact amount with the reference in the note | — | | | | | | | |

To record a URI, long-press the payment button and choose Copy link, or decode the QR. Mask the VPA to the first 2 characters plus the handle.

**Reading the results:**
- **Rows 1–5 succeed:** the hybrid-`tr` hypothesis is supported. Close the incident only after the organiser verifies the booking and passes are issued.
- **Rows 1–5 fail but row 6 succeeds:** the VPA does not accept intent/QR-initiated requests in this form. Find out the account type (dependency 1). For a merchant VPA, implement the dynamic merchant request.
- **Row 6 also fails:** the beneficiary account or bank is the cause (credit limits, frozen account, KYC). Contact the bank.
- **Only row 4a fails:** the iOS GPay scheme is wrong for the installed version. Customers can still use the QR or manual payment. Revisit `UPI_APP_SCHEME_PREFIX.GOOGLE_PAY`.

## 6 Dec 2026 device evidence

Real Android device, Google Pay as the payer app. Organiser accounts: personal UPI ID `rb***@okicici` and PhonePe merchant ID `Q1***@ybl` (Google Pay shows its holder as an individual's name, i.e. a small merchant registered to an individual).

| # | Payee | Entry path | Parameters | Result |
|---|---|---|---|---|
| 1 | Personal ID `rb***@okicici` | `upi://pay` link | `pa, pn, am, cu, tn` | **Declined**: "You've exceeded the bank limit" (no debit) |
| 2 | Merchant ID `Q1***@ybl` | `upi://pay` link | `pa, pn, am, cu, tn` | **Declined**: "Payment to this receiver was declined by the UPI network" |
| 3 | Merchant ID `Q1***@ybl` | `upi://pay` link | `+ mc=0000&mode=02&purpose=00` | **Declined**: same network decline |
| 4 | Merchant ID `Q1***@ybl` | Manual "Pay to UPI ID" in Google Pay | typed UPI ID + amount | **Credited ₹1**. Visible in the PhonePe Business dashboard. Its *Transaction Reference* `634094802760` equals the buyer's UPI transaction ID (UTR). |

**Conclusion.** NPCI OC-76A blocks link-initiated (intent) payments to this payee, whether personal or small-merchant. No URI parameter changes that, so a pre-filled one-tap UPI payment is impossible without a payment gateway. The no-gateway checkout is therefore **app launch + manual entry**. On Android, the buyer taps an app button: the UPI ID is copied and the app opens on its home screen through a launcher intent that carries no payment data. The buyer then taps "Pay UPI ID", pastes the ID, types the exact amount, pays, returns and submits the UTR. The organiser verifies the UTR against *Transaction Reference* in PhonePe Business (or the bank statement) before passes are issued. A true one-tap payment needs a payment gateway.

## Sources

- Google Pay India developer docs: [in-app payments](https://developers.google.com/pay/india/api/android/in-app-payments), [create payment method](https://developers.google.com/pay/india/api/web/create-payment-method), [business](https://developers.google.com/pay/india/api/web/googlepay-business)
- Cashfree: [UPI intent](https://www.cashfree.com/docs/payments/manage/payment-methods/upi-intent), [UPI intent JS SDK](https://www.cashfree.com/docs/payments/online/mobile/misc/upi_intent_support_js_sdk)
- [Juspay Blaze SDK iOS README](https://github.com/juspay/blaze-sdk-ios/blob/release/README.md)
- [NTT DATA: UPI intent in WebView (iOS)](https://in.nttdatapay.com/docs/integration-guide/use-cases-and-solutions/upi-intent-in-webView-ios)
- Public report of the same symptom (not authoritative): [LiveDrop PR #28](https://github.com/psuvraneel-cyber/LiveDrop/pull/28)
