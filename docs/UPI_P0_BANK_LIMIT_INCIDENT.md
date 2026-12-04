# P0 — Real UPI payments declined: "You exceeded the bank limit for this payment"

Status: **OPEN — fix in review, not yet verified with a real payment.**
This incident is resolved only when a real payment reaches the organiser's
account **and** the matching booking is verified by the organiser in NIGHTLIFEZ.

## Symptom

On mobile, "Pay with UPI" opened Google Pay, PhonePe and other UPI apps, which then showed
"Your money has not been debited. You exceeded the bank limit for this payment. Try with a
smaller amount." This happened on several phones, for several users and amounts. No debit occurred.

## Root cause (as found in the code)

`buildUpiPaymentUri` (in `implementation/shared/src/upi.ts`) produced, for every surface
(event checkout QR, Android deep link, iOS app links, payment orders, trips, memberships):

```
upi://pay?pa=<vpa>&pn=<payee+name>&am=<amt>&cu=INR&tr=NLZ-XXXXXX&tn=NIGHTLIFEZ+NLZ-XXXXXX
```

1. **`tr` (transaction reference) was always sent.** In the NPCI deep-linking spec `tr` is a
   merchant (P2M) field. A request that carries `tr` is treated as a merchant collection. When
   the payee VPA is not a bank-onboarded merchant VPA (an ordinary personal or "business" VPA
   from GPay, PhonePe, Paytm or BHIM), payer apps and issuing banks decline the payment before
   any debit, often with a generic "bank limit" or "risk" message. This is the most likely
   cause. The failure is the same across all apps and every amount with no debit, which points
   to a payload or beneficiary problem rather than the payer's own limit.
2. **Spaces were encoded as `+`** (`URLSearchParams`). Some UPI apps show `+` literally in the
   payee name or note. This is a compatibility defect, but not the cause of the decline.
3. **No amount validation.** Negative amounts became `0.00`, `NaN` was emitted as `am=NaN`, and
   amounts above the NPCI P2P ceiling were sent anyway.
4. **Notes differed by surface** (`NIGHTLIFEZ …` and `nightlifez …`). The client also rebuilt the
   URI twice instead of building one request.

## Confirmed facts vs. hypotheses

| # | Hypothesis | Status |
|---|---|---|
| A | Incorrect / unsupported merchant VPA | **Needs owner/bank confirmation.** The VPA is stored per organisation in the DB (`organiser_payment_profiles.upi_id`), not in env vars. No public production event exists, so its handle type could not be read. |
| B | Beneficiary/UPI merchant restrictions | **Likely contributor.** A personal VPA cannot accept merchant-shaped requests. Needs bank/PSP confirmation. |
| C | Incorrect URI encoding | **Confirmed defect** (`+` for spaces). Fixed. Not the decline cause on its own. |
| D | Incorrect transaction reference `tr` | **Confirmed in code: `tr` sent on every request.** Most likely cause. Fixed by removing `tr`. |
| E | Unsupported/invalid note | Note was valid. Now canonical and limited to 50 chars. |
| F | Incorrect INR amount representation | Format was `NNNN.00` (correct). Validation was missing. Now strict. |
| G | Intent compatibility across apps | The same payload went to all apps. iOS links are now derived from the same request. |
| H | Merchant collection restrictions / bank-side limits | **Cannot be proven from code.** If the plain P2P request still fails, the payee VPA needs merchant onboarding (see below). |
| I | QR vs deep-link payload differences | None in the payload. QR and link now come from a single request object (tested). |

## Fix

* One canonical builder, `buildUpiPaymentRequest`, in `implementation/shared/src/upi.ts`.
  * It emits only `pa, pn, am, cu, tn`. It never emits `tr, tid, mc, mode, orgid, sign, url, mam`.
  * It validates the VPA, the beneficiary name, the amount and the reference, and throws
    `UpiPaymentRequestError` instead of ever building an altered or malformed request.
  * The amount must be greater than 0, finite, have at most 2 decimals, and be no more than
    ₹1,00,000. It is never rounded, clamped or lowered.
  * The booking reference is carried in `tn` as `NIGHTLIFEZ <REF>`. Verification still uses the
    UTR and the organiser's own check of the credit.
  * Encoding is RFC 3986 (`%20`). Inputs are sanitised so double encoding is impossible.
* `buildUpiAppDeepLink` derives the iOS GPay, PhonePe and Paytm links from the same query.
* The client QR, the Android `upi://` link and the iOS links share one memoized request.
* Trip and membership checkouts build and validate the request **before** inserting the booking.
* A ₹0 total produces no UPI link instead of `am=0.00`.

## Bank-side dependencies (owner action)

1. Confirm what kind of account the production organiser VPA belongs to: personal savings UPI
   ID, a "business" UPI ID from a consumer app, or a bank-onboarded **merchant** VPA (current
   account and merchant onboarding).
2. If the plain P2P request (no `tr`) still fails in GPay or PhonePe, get a merchant VPA from
   the beneficiary bank. Examples are bank merchant onboarding, PhonePe Business, Paytm for
   Business and Google Pay for Business. Ask the bank for the **MCC** and confirm that
   intent/QR collection is allowed. That still counts as Direct UPI; no gateway is involved.
3. Ask the beneficiary bank whether any per-transaction or daily *credit* limits apply to the account.

## Real-device verification plan

Use a small owner-approved amount, for example a ₹10 test event, and the real beneficiary.
Do **not** count a successful redirect as success. Success means the money is credited, the
organiser verifies it in NIGHTLIFEZ, and passes are issued.

| # | Device / app | Entry path | Exact URI (VPA masked) | Amount | Error stage (none / app open / beneficiary screen / PIN / post-PIN) | Bank/PSP error text | Beneficiary name shown? | Debit? | Credit seen by organiser? | Booking verified? |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Android, Google Pay | Pay with UPI → chooser → GPay | `upi://pay?pa=xxxx@hdl&pn=…&am=10.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-…` | | | | | | | |
| 2 | Android, PhonePe | Pay with UPI → chooser → PhonePe | | | | | | | | |
| 3 | Android, Paytm | Pay with UPI → chooser → Paytm | | | | | | | | |
| 4 | iPhone | GPay / PhonePe / Paytm app buttons | | | | | | | | |
| 5 | Second device | Scan desktop QR with any UPI app | | | | | | | | |
| 6 | Any | Manual: copy VPA, pay in app, enter amount and note | — | | | | | | | |

How to record the URI: on the checkout page, long-press "Pay with UPI" and choose Copy link,
or decode the QR. Mask the VPA to the first 2 characters plus the handle before sharing.

Interpreting results:
* Rows 1–5 pass → fixed by removing `tr`. Close the incident after a verified booking.
* Rows 1–5 fail but row 6 passes → the payee VPA does not accept intent/QR-initiated requests.
  Get a merchant VPA (bank dependency 2).
* Row 6 also fails → the problem is on the beneficiary account or bank side (credit limits,
  frozen account or KYC). Contact the bank.
