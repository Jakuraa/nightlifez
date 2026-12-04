# P0 follow-up: UPI intent vs manual payment isolation

**Status: OPEN.** Follows [UPI_P0_BANK_LIMIT_INCIDENT.md](UPI_P0_BANK_LIMIT_INCIDENT.md) (PR #9, merged to `main` as `465dfb4`).

The incident closes only when a **NIGHTLIFEZ-generated** request completes and the beneficiary's bank account shows the credit. A manual payment, a redirect into a UPI app, or a diagnostic run does not close it.

## New fact (owner, 2026-12-05)

- A **manual** UPI payment to the organiser's beneficiary VPA (payer types the UPI ID and amount in their app) **succeeds and is credited**.
- **App-generated** requests to the same VPA, after PR #9, still fail with *"You exceeded the bank limit for this payment"*.

So the VPA, the beneficiary bank account, the payer account and the amount range are all able to transact. The failure is specific to how NIGHTLIFEZ hands the payment to the payer app.

## 1. Audit: what Production emits today (main @ `465dfb4`)

Every surface derives its payload from one function, `buildUpiPaymentRequest` (`implementation/shared/src/upi.ts`). Nothing in the frontend or the payment adapter appends, reorders or re-encodes parameters:

| Surface | Code path | Generic intent | iOS app links | QR |
|---|---|---|---|---|
| Event booking checkout | `BookingFlow.tsx` → `buildUpiPaymentRequest` | `<a href={request.uri}>` | `buildUpiAppDeepLink(request, app)`, only when the UA is iOS | `QRCode.toDataURL(request.uri)`, **desktop only** (hidden on Android and iOS) |
| Server booking payload | `organiserPaymentService.buildBookingUpiPayload` → `buildUpiPaymentUri` | same URI | n/a | n/a |
| Payment adapter | `paymentAdapter.DirectOrganiserUpiAdapter` → `buildUpiPaymentUri` | same URI (`null` for ₹0) | n/a | n/a |
| Payment orders | `paymentOrderService` → `buildUpiPaymentUri` | same URI | n/a | n/a |
| Trips advance | `communityModulesService` → `buildUpiPaymentUri`; `trips/page.tsx` | `<a href={upiUri}>` | none | `QRCode.toDataURL(upiUri)`, all devices |
| Exclusive Access | `communityModulesService` → `buildUpiPaymentUri`; `exclusive-access/page.tsx` | `<a href={upiUri}>` | `buildUpiAppDeepLink(upiUri, app)`, iOS only | `QRCode.toDataURL(upiUri)` |

Exact production format. The VPA here is synthetic; the production VPA is deliberately not recorded:

| Target | Payload |
|---|---|
| Generic UPI intent | `upi://pay?pa=organiser.events@okicici&pn=Aurora%20Nights&am=499.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-XXXXXX` |
| Google Pay (iOS) | `tez://upi/pay?pa=…&pn=…&am=499.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-XXXXXX` |
| PhonePe (iOS) | `phonepe://pay?pa=…&pn=…&am=499.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-XXXXXX` |
| Paytm (iOS) | `paytmmp://pay?pa=…&pn=…&am=499.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-XXXXXX` |
| Desktop QR | byte-identical to the generic intent URI |

Parameters: `pa`, `pn`, `am`, `cu`, `tn`, in that order. There is no `tr`, `tid`, `mc`, `mode`, `orgid`, `sign`, `url` or `mam`. `pn` is restricted to `[A-Za-z0-9 .-]`. `am` always has 2 decimals and is never rounded (invalid amounts are refused). Encoding is RFC 3986 with a literal `@`.

## 2. Controlled variants (Preview diagnostic page)

Same beneficiary, same payer account and same amount for all three:

| Variant | Parameters | Example (synthetic VPA, ₹499) | Difference from production |
|---|---|---|---|
| **A** Minimal static | `pa pn am cu` | `upi://pay?pa=organiser.events@okicici&pn=Aurora%20Nights&am=499.00&cu=INR` | `tn` absent |
| **B** Static with note | `pa pn am cu tn` | `…&cu=INR&tn=Payment` | `tn` is a plain word with no brand and no reference |
| **C** Production | `pa pn am cu tn` | `…&cu=INR&tn=NIGHTLIFEZ%20DIAG-7F3A9C` | none: produced by calling `buildUpiPaymentRequest` itself |

A's query string is a strict prefix of B's and C's, so the shared parameters are encoded byte-for-byte identically (tested). Each variant is also emitted under `tez://upi/pay`, `phonepe://pay` and `paytmmp://pay` with the identical query, and as a QR whose decoded content equals the URI (tested via a `qrcode` → `jsQR` round-trip).

**Since PR #9, the production request already has the minimal P2P shape.** Its only difference from A is the `tn` field. If A, B and C all fail the same way, the payload is not the cause.

## 3. Root-cause evidence: initiation mode, not payload

NPCI circular **"Revision in transaction limits based on merchant & transaction types – Addendum to OC76"** (NPCI/UPI/OC No. 76A, letter dated 12 March 2024, compliance by 1 April 2024; signed by NPCI's Chief Risk Officer) states:

> "Payer PSP shall ensure P2P Intent based transactions (Initiation mode '04' and '05') shall be disallowed."
>
> "QR share & Pay shall have a limit of INR 2000/- for all P2P transactions"
>
> (Payee side) "Intent based transactions (Initiation mode '04') shall be disallowed for all 'Offline' non-verified merchants"

Source: TaxGuru's reproduction of the circular. The circular number in the OCR text is ambiguous (`2019-20/OC/76A` vs `2023-24/OC/76A`); confirm it against the NPCI PDF.

How this maps onto the symptom:

| Payment path | UPI initiation mode | Allowed to a personal / non-verified VPA? | Observed |
|---|---|---|---|
| Payer types the UPI ID and amount manually | default (not intent) | Yes | **Credited** |
| Tap `upi://pay…` / `tez://` / `phonepe://` / `paytmmp://` link on the phone | **Intent (04)** | **No: Payer PSP must disallow P2P intent** | **Declined: "exceeded the bank limit"** |
| Scan the QR live from another screen | QR scan | Yes (this is how every personal UPI QR works) | Not yet tested |
| Upload a saved QR image ("share & pay") | QR share & pay | Yes, up to ₹2,000 for P2P | Not yet tested |

**Leading hypothesis:** the declines are the payer PSP enforcing NPCI's P2P-intent prohibition and reporting it with a generic, misleading "bank limit" message. If true, no P2P payload change (A, B, C, or PR #9's removal of `tr`) can make an intent succeed. That is consistent with PR #9 not fixing the issue.

Caveats (not proven yet):
- The account type of the beneficiary VPA is not visible to NIGHTLIFEZ. If it is a **verified** merchant VPA, P2M intent is permitted and this hypothesis would not apply as stated.
- The exact error text a PSP shows for an intent-policy decline is not documented by NPCI. The "bank limit" wording is the payer app's.
- The ₹2,000 figure applies to QR share & pay, not to live scanning.

The diagnostic below turns this into a falsifiable test.

### Predicted outcomes and what each would mean

| Result on real devices | Conclusion |
|---|---|
| A, B, C **all decline when tapped**; A, B, C **all succeed when the QR is scanned live** | Initiation mode is the root cause (P2P intent blocked). Payload is irrelevant. |
| A or B succeeds when tapped, C declines | Note content (`NIGHTLIFEZ …` reference) triggers PSP risk; change `tn`. |
| All succeed when tapped | Not reproducible with these variants; compare with the failing production attempt (amount, payer bank, device). |
| QR live scan also declines for all | Payee-side restriction (for example a non-verified merchant account); owner must check the account with the bank. |

## 4. Diagnostic UI

Path: **`/admin/upi-diagnostics`** on a **Preview** deployment.

- **Preview-only.** The page calls `notFound()` and the API returns 404 whenever `isProductionRuntime()` is true, for every user including a super admin.
- **Owner/admin only.** Access requires `org:payments:manage` scoped to the organisation: organiser owner, organiser admin, or platform super admin. Support, ops, finance, event-manager and attendee roles get 403, as do owners of other organisations.
- **Read-only.** The page only reads the organisation and its payment profile. It writes no booking, order, claim, ticket, ledger, audit or profile row (tested). References are `DIAG-XXXXXXXX`; no booking/order/trip/membership path issues or accepts that prefix, so **a diagnostic payment can never confirm a booking or issue a ticket.**
- Shows variants A/B/C with: masked beneficiary VPA (`or•••s@okicici`), payee name, exact amount, a masked URI, decoded parameter table, ten automated payload checks, the diff against production, **Copy URI**, **Show QR**, and the four app links.
- Includes a recorder for each variant × method (tap generic, GPay, PhonePe or Paytm link; live QR scan; QR image upload) plus the manual control, and **Copy results** to paste a masked markdown table into this doc or the PR.
- If the Preview database does not hold the real beneficiary, the owner can enter the UPI ID and payee name as an override. It is used only to build the request and is never stored.

## 5. Real-device test protocol

Use **one** payer account, **one** amount (for example ₹10.00) and the real beneficiary for every attempt. Use the smallest amount the owner is willing to send several times: each successful attempt is a real transfer to the organiser.

1. On a laptop, open the Preview URL `/admin/upi-diagnostics` and sign in as the organiser owner. Select the organisation, enter the amount and generate. Note the `DIAG-` reference.
2. **Control.** On the payer phone, pay the beneficiary manually ("Pay to UPI ID") for the same amount. Record the outcome. This should match the known success.
3. **QR live scan (laptop screen → phone camera).** For A, then B, then C: click *Show QR* on the laptop, scan it from the payer app's scanner, and stop at the PIN screen or complete the payment. Record each outcome.
4. **Intent tap (phone).** Open the same Preview page on the payer phone, sign in, and generate with the **same** amount. For A, B and C tap *Generic intent*. On iOS also tap the Google Pay, PhonePe and Paytm links. Record each outcome and the exact error text, and screenshot any decline.
5. Optional: save one QR as an image and pay it via the app's "upload from gallery" option (share & pay, ₹2,000 P2P cap).
6. In the beneficiary's bank statement, confirm each credit by amount and time. Notes (`tn`) are often not shown, so match by UTR as well.
7. Click *Copy results* and paste the table into this doc under **Results**, with the payer app, bank, device/OS and the UTRs of any credited attempts (masked as needed).

Cap the number of real successful transfers. Once a path is shown to work (for example a QR scan), stop repeating it.

## 6. Regression guarantees (unchanged by this PR)

This PR changes **no** production code path. `upi.ts`, `paymentAdapter.ts`, the checkout pages and the booking services are untouched. The full existing suite still passes. Specifically, these still hold:

- Server-calculated amount (the client never supplies the UPI amount for a booking).
- A unique internal booking reference per booking (`NLZ-…`), carried in `tn`.
- Bookings remain `AWAITING_PAYMENT_VERIFICATION` / pending until verified.
- Duplicate UTR prevention (`normalizeUtrReference` plus uniqueness checks).
- The organiser verifies payment manually.
- No ticket is issued before the organiser verifies the actual payment.

## 7. What happens after the evidence (requires owner approval, not in this PR)

If the device tests confirm that P2P intent is blocked:
- **Short term:** on mobile, stop presenting "Pay with UPI" (intent) as the primary path for a personal VPA. Lead with "Copy UPI ID + exact amount → pay in your UPI app" and the booking reference. Show the QR on mobile for "scan from another device" and for gallery upload (≤ ₹2,000).
- **Durable:** move collection to a **verified merchant** VPA (P2M), or to a payment aggregator / PSP intent flow with merchant onboarding (`mc`, unique `tr`, signing as the PSP requires). Only that makes one-tap UPI intent a supported path.

## Results

_To be filled from the diagnostic page's "Copy results" after the real-device run._

## Sources

- NPCI addendum to OC-76 (12 Mar 2024), as reproduced by TaxGuru: https://taxguru.in/finance/npci-circular-revision-transaction-limits-upi-merchants.html
- MediaNama on the 2019 OC-76 framework and the end of P2P collect (Oct 2025): https://www.medianama.com/2025/08/223-npci-p2p-collect-payments-oct-1-what-it-means/
- Google Pay India, in-app payments (generic UPI intent): https://developers.google.com/pay/india/api/android/in-app-payments
