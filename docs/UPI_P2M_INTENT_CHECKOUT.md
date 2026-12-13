# NIGHTLIFEZ — Surgical Build: One-Tap UPI P2M Intent Checkout

**Feature flags:**
- `UPI_ONE_TAP_INTENT_ENABLED` — standard direct-to-organiser one-tap UPI app-launch intent (`pa, pn, am, cu, tn`; no invented MCC or P2M claim).
- `UPI_P2M_INTENT_CHECKOUT_ENABLED` — P2M merchant intent (`pa, pn, mc, tr, am, cu, tn, mode=04, purpose=00`; requires explicit bank-confirmed 4-digit MCC in Production).

---

## 1. Objective & Non-Negotiable Architecture

This build implements a **reversible, server-gated one-tap UPI app-launch checkout** (**Pay with UPI**) separated cleanly from P2M merchant metadata requirements:

- **Direct organiser-to-buyer only:** Uses only the organiser's configured VPA (`organiser_payment_profiles.upi_id`) and payee name (`payee_display_name`). Never substitutes a platform VPA or payment gateway.
- **No auto-confirmation:** App launch, browser `visibilitychange` / `pageshow` return, `#upi-app-unavailable`, QR scan, or buyer UTR submission **never** marks a booking/pass/trip paid or issues tickets.
- **Single confirmation authority:** Organiser-side bank-credit verification (`bankCreditConfirmed: true` with exact amount & reference match inside row-locked transactions) remains the sole authority for ticket/pass/trip activation.
- **Instant rollback:** Setting `UPI_P2M_INTENT_CHECKOUT_ENABLED=false` (or unsetting it) immediately restores the existing production checkout (`yano` / `applaunch`) with zero schema rollback required.

---

## 2. Exact P2M Intent URI Fields & Transport

Built server-side by `buildUpiP2mIntentRequest` (`implementation/shared/src/upi.ts`) from trusted DB records:

```text
upi://pay?pa=<vpa>&pn=<payee>&mc=<mcc>&tr=<ref>&am=<amount>&cu=INR&tn=NIGHTLIFEZ%20<REF>&mode=04&purpose=00
```

| Parameter | Source / Value | Validation / Encoding |
|---|---|---|
| `pa` | Organiser's configured `upiId` | `UPI_VPA_REGEX` (`^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$`) |
| `pn` | Organiser's `payeeDisplayName` | `sanitizeUpiPayeeName` (NFKD stripped, `[A-Za-z0-9 .-]+`, `>= 2` alnum chars, max 50, RFC 3986 `%20`) |
| `mc` | 4-digit ISO 18245 MCC | `UPI_P2M_MERCHANT_MCC_ORGS` (`orgId=XXXX`), else `UPI_P2M_DEFAULT_MCC`, else `"7922"` (Event/Ticket Agencies). Rejects `"0000"`. |
| `tr` | Booking / pass / trip `referenceCode` | `UPI_REFERENCE_REGEX` (`^[A-Z0-9][A-Z0-9-]{3,34}$`) |
| `am` | Server-calculated payable amount | Finite, `> 0`, `<= 2` decimal places, `<= ₹1,00,000`, `toFixed(2)` |
| `cu` | `"INR"` | Fixed |
| `tn` | `"NIGHTLIFEZ <REF>"` | Max 50 chars, RFC 3986 `%20` |
| `mode` | `"04"` | NPCI UPI Intent (app-to-app / mWeb intent; distinguishes from `02` QR tested on Dec 6) |
| `purpose` | `"00"` | Default retail / general payment |

### Android Chrome / Browser Wrapping

On eligible Android browsers, `buildP2mAndroidIntentUrl` wraps the URI as:

```text
intent://pay?<P2M_QUERY>#Intent;scheme=upi;action=android.intent.action.VIEW;S.browser_fallback_url=<ENCODED_FALLBACK_URL>;end
```

- **No `package=` parameter:** Allows Android's system UPI chooser (or default UPI app) to handle **Pay with any UPI app**.
- **`S.browser_fallback_url`:** Points to `<current-checkout-url>#upi-app-unavailable` so missing UPI apps return to NIGHTLIFEZ's manual/QR fallback instead of `ERR_UNKNOWN_URL_SCHEME` or Play Store. (Omitted on Firefox for Android due to known `S.browser_fallback_url` over-redirection, using JS timer/visibility fallback instead.)

---

## 3. Regulatory & Eligibility Reality (Not Faked)

Per **NPCI UPI Linking & Intent Specification** and **NPCI Circular `NPCI/UPI/2023-24/OC/76A`** (effective April 1, 2024):

1. **Merchant VPA & MCC requirement:** P2M intent requires a bank/PSP-onboarded **merchant** VPA matching the declared `mc`. NIGHTLIFEZ's `organiser_payment_profiles` table stores `upi_id` without NPCI/acquirer VPA-type verification; if an organiser configures a personal VPA or an offline small-merchant VPA blocked by OC-76A, payer PSP apps (GPay/PhonePe/Paytm) will decline the intent at runtime.
2. **Unsigned intent (`signed: false`):** Major PSPs frequently require `sign` (RSA-SHA256 cryptographic signature using a registered merchant/aggregator private key) and `orgid` for online P2M intent (`mode=04`/`05`). Because NIGHTLIFEZ is gateway-free and holds no PSP private key, this build emits **unsigned** P2M intent URIs and explicitly sets `signed: false`.
3. **Prior Dec 6, 2026 baseline evidence (`docs/UPI_P0_BANK_LIMIT_INCIDENT.md`):**
   - Personal VPA (`rb***@okicici`) with `upi://pay`: declined (`You've exceeded the bank limit`).
   - Small-merchant PhonePe Business VPA (`Q1***@ybl`) with `mc=0000&mode=02`: declined (`Payment to this receiver was declined by the UPI network`).
   - This surgical build tests whether `mc=7922` (or org-configured MCC), `tr=<REF>`, `mode=04`, `purpose=00` succeeds for genuine merchant VPAs on real Android devices, while providing immediate manual/QR fallback if declined.

---

## 4. Platform & Browser Compatibility Matrix

| Platform / Browser | Server Eligibility | Behaviour When Flag ON |
|---|---|---|
| Android Chrome / Edge / Brave / Samsung Internet | `eligible: true` | Primary CTA **Pay with any UPI app** (`intent://pay?...` + `S.browser_fallback_url` + 2.2s timeout fallback + manual/QR fallback) |
| Android Firefox | `eligible: true` | Primary CTA **Pay with any UPI app** (`intent://pay?...` without `S.browser_fallback_url` + 2.2s timeout fallback) |
| Android In-App WebView (`; wv)`, Instagram, Facebook, WhatsApp) | `eligible: false` (`UNSUPPORTED_BROWSER`) | Shows in-app browser warning ("Open in Chrome") + existing manual UPI ID & QR fallback |
| iOS / iPadOS (Safari, Chrome iOS) | `eligible: false` (`UNSUPPORTED_DEVICE`) | No OS `upi://` app chooser; keeps existing manual UPI ID & optional QR |
| Desktop (macOS / Windows / Linux) | `eligible: false` (`UNSUPPORTED_DEVICE`) | Preserves existing desktop scannable QR experience |

---

## 5. Controlled Production Test & Rollback Procedure

### Server-side Owner / Org Allowlists (Zero Public Exposure)

Before running a controlled production test, **do not** enable `UPI_P2M_INTENT_CHECKOUT_ENABLED=true` without restricting it via the built-in server allowlists:

- `UPI_P2M_INTENT_ALLOWED_USER_IDS`: comma-separated `userId`s (only the owner's test user ID). Ordinary buyers receive `ALLOWLIST_RESTRICTED` and see the unchanged production checkout.
- `UPI_P2M_INTENT_ALLOWED_ORGS`: comma-separated `organizationId`s (only the verified merchant test organisation).
- `UPI_P2M_MERCHANT_MCC_ORGS`: explicit `orgId=XXXX` 4-digit MCC (in Production, unconfigured MCCs fail closed as `INVALID_MCC` rather than guessing a default).

### Rollback Procedure

1. Set `UPI_P2M_INTENT_CHECKOUT_ENABLED=false` (or delete the env var) in the environment/Vercel project settings and redeploy/reload config.
2. Server `isUpiP2mIntentCheckoutEnabled()` immediately returns `false`, `GET /api/checkout/[kind]/[id]` and `POST /api/trips/[slug]/book` emit `upiPayUri: null` (`FEATURE_DISABLED`), and all surfaces render the unchanged production checkout.
3. No database migration was added, so no schema rollback is required.

---

## 6. Real-Device Verification Plan

Execute only with owner approval using a small owner-approved amount (e.g., ₹1 or ₹10) on an actual Android phone with at least two installed UPI apps (e.g., GPay + PhonePe) and a genuine organiser-authorised merchant VPA:

1. Ensure Preview has `UPI_P2M_INTENT_CHECKOUT_ENABLED=true`.
2. Open an event ticket checkout on Android Chrome -> tap **Pay with any UPI app**.
3. Record:
   - Did Android open a UPI app or system app chooser?
   - Which app opened?
   - Were payee name, VPA, exact amount, and booking reference prefilled accurately?
   - Did the payment succeed or get declined by NPCI/PSP (record exact error text if declined)?
   - Did NIGHTLIFEZ remain pending (`PAY` -> `I've paid` -> `Payment submitted — awaiting organiser verification`) without auto-confirming?
   - Did organiser independently verify actual credit in their bank/merchant app?
   - After organiser confirms with bank-credit checkbox, was **exactly one** ticket/pass issued?
4. Test failure cases on device: cancel inside UPI app and return; disable/uninstall UPI handler or use browser without UPI app to verify `#upi-app-unavailable` fallback; test flag OFF to confirm existing checkout is unchanged.
