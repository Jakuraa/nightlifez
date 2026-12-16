# PDF passes — implementation plan

Status: proposed · Date: 2026-12-16 · Scope: `implementation/web`

## Goal

Let a customer download a branded PDF of each paid ticket (and each RSVP pass) from the web app. The PDF's QR code is the **existing signed `NLZ1` token**, so `/api/staff/scan` check-in keeps working unchanged. The same PDF bytes can later be delivered on WhatsApp.

## Background

A separate pass-fulfilment prototype built on Hatchable generated PDF passes and sent them on WhatsApp. Its pass design and WhatsApp media upload are worth reusing, but its data model, unsigned QR (a pass UUID inside a link), its use of `api.qrserver.com` for QR images, its unauthenticated `/api/verify`, and its free-form (non-template) WhatsApp send are **not** carried over. The Next.js app already has signed QR tokens (`signQrPayload` / `verifyQrPayload` in `src/lib/auth.ts`), single-use check-in with row locks and `ticket_scan_logs`, and a WhatsApp template outbox. It has no PDF output today; tickets can only be downloaded as PNG.

## Design decisions

| Decision | Choice | Reason |
|---|---|---|
| Generation | **On demand, never stored** | No storage exists in the app today; revocation and check-in show immediately; no PII at rest in a bucket. |
| Library | **`pdf-lib` + `@pdf-lib/fontkit`** (pure JS, no Chromium) | Headless Chromium adds ~50 MB, cold starts and Fluid CPU cost, against the recent CPU-cost work. pdf-lib renders a page in the Node runtime. |
| QR | Vector modules from `QRCode.create(token, { errorCorrectionLevel: "M" })` (existing `qrcode` package) | Sharp at any print size, no PNG step, no third-party service. |
| QR payload | Existing `tickets.qr_token` / `event_rsvps.qr_token` | Scanner already verifies the HMAC and enforces single use. |
| Fonts | Manrope + DM Mono TTF (OFL), embedded with `subset: true` | pdf-lib's standard fonts are WinAnsi only: no `₹` and no non-Latin names. |
| Look | Adapted from the Hatchable `render-pass.js` layout | Reuses the existing pass design. |

## Files

```
src/lib/pdf/fonts.ts          load TTF bytes once per process (fs.readFile, cached promise)
src/lib/pdf/qrVector.ts       qrMatrix(token) + drawQr(page, matrix, x, y, size) — pure, testable
src/lib/pdf/passDocument.ts   renderPassPdf(model: PassPdfModel): Promise<Uint8Array> — no DB access
src/lib/passPdfService.ts     loadBookingPassModel / loadTicketPassModel / loadRsvpPassModel
src/app/api/bookings/[id]/passes/pdf/route.ts   whole booking, one page per ticket
src/app/api/rsvps/[id]/pass/pdf/route.ts        RSVP pass
assets/fonts/{Manrope-*.ttf, DMMono-Regular.ttf, OFL.txt}
next.config.ts                outputFileTracingIncludes for both routes -> assets/fonts/**
src/components/ui/DigitalTicket.tsx, TicketCard.tsx, src/app/bookings/page.tsx   "Download PDF" action
```

Both routes declare `export const runtime = "nodejs"`. In Next 15.5, `outputFileTracingIncludes` keys are route globs and values are project-root globs, so the fonts read with `fs` are bundled into the function.

## Phases

### Phase 0 — spike (half a day)

- Render one page; confirm the file size is under 150 KB.
- Confirm the route builds and the fonts are bundled on a Vercel preview.
- **Test a Tamil holder name.** It is unverified whether pdf-lib shapes Indic scripts correctly. If it does not, fall back to a Latin name (or the booking name) plus the ticket code, and document the limitation.

### Phase 1 — renderer (`src/lib/pdf/*`)

- Page: A6 portrait, or 105×190 mm to match the phone ticket.
- Content:
  - NIGHTLIFEZ mark and event title
  - tier name (and seat label, if any)
  - holder name
  - date and time formatted in `Asia/Kolkata`
  - venue and city
  - large QR, at least 35 mm, with a 4-module quiet zone
  - ticket code in DM Mono, for manual entry (the scanner accepts a code or a token)
  - booking reference
  - "One entry per QR · valid only when scanned at entry"
  - support line
- Deliberately excluded: phone number, email address, amount paid.
- Status labels:
  - `USED` → "CHECKED IN" banner
  - demo mode (`isDemoMode()`) → "DEMO – NOT VALID FOR ENTRY" watermark
- PDF metadata: title `NIGHTLIFEZ pass <code>`; no PII in the author or subject fields.

### Phase 2 — data loading and authorisation

- `loadBookingPassModel(bookingId)` loads one booking by ID with its tickets and event in a single query, with in-memory-store parity like the other services.
  - Do **not** copy the current wallet branch of `GET /api/bookings`, which calls `listBookings({})` and searches the whole list.
- Access is granted to:
  1. a signed-in user who owns the booking (same `userId` / `email` rule as `listBookings`);
  2. a visitor whose `nlz_wallet` cookie verifies and matches both `bookingId` and `referenceCode`;
  3. an organiser or support user who passes `assertAuthorized` for that organisation (for resends).
- Everyone else gets **404**, never 403, so booking IDs can't be enumerated.
- Printable tickets: `VALID` and `USED` only, on a booking that is not cancelled or refunded. A cancelled ticket returns 410; a booking with nothing printable returns 404.
- Rate limit: `checkSharedRateLimit("passpdf:<actor>", 20, 60_000)`.
- Response headers:
  - `Content-Type: application/pdf`
  - `Content-Disposition: attachment; filename="nightlifez-pass-<ref>.pdf"`
  - `Cache-Control: private, no-store`
  - the existing `SECURITY_HEADERS`
- Record a `PASS_PDF_DOWNLOADED` ops event with the actor, booking and ticket count, and no PII.

### Phase 3 — UI

- A "Download PDF" button next to the existing PNG download on `/bookings` and `/exclusive-access/wallet`, plus a per-booking "All passes (PDF)" action.
- Hidden unless `PASS_PDF_ENABLED=true`, following the `WHATSAPP_ENABLED` pattern.

### Phase 4 — tests (existing `node --test` runner and Playwright)

- `tests/pass-pdf.test.ts`:
  - output starts with `%PDF-`
  - page count equals the number of printable tickets
  - size stays within budget
  - the demo watermark appears in demo mode
- QR round trip with no new dependencies: paint the same `qrMatrix()` onto a PNG with `pngjs`, decode it with `jsqr` (both already dev dependencies), and assert the result equals `qr_token` and passes `verifyQrPayload`.
- `tests/pass-pdf-authz-pg.test.ts`:
  - owner → 200
  - another user → 404
  - wallet cookie for booking A requesting booking B → 404
  - cancelled ticket → 410
  - over the rate limit → 429
  - organiser of another organisation → 404
- Performance: add a render-time budget to `fluid-cpu-perf-regression.test.ts`, e.g. a 4-ticket booking in under 150 ms locally.
- E2E: `tests/e2e-pass-pdf.mjs` books, downloads the PDF, and checks the headers and the `%PDF` signature.
- Manual: print one pass, and scan both the printout and a phone screenshot with the real `/staff` scanner. The first scan checks in; the second is rejected as already used.

### Phase 5 — WhatsApp delivery (separate PR, depends on this one)

- Export `renderBookingPassesPdf(bookingId)`, which returns the PDF bytes.
- The comms outbox worker uploads the bytes to `/{phone-number-id}/media`, then sends a **template message with a DOCUMENT header** (reusing the Hatchable upload-then-send code, but through an approved template).
- Store `provider_message_id` so the existing WhatsApp webhook can track delivery.
- Prerequisite: create a UTILITY-category template with a DOCUMENT header and get it approved in Meta before enabling this phase. Confirm that the booking-confirmation template name configured in the comms service (`communication_templates.meta_template_name`) exists and is approved in the WhatsApp account; an unapproved or missing template makes every business-initiated send fail outside the 24-hour customer-service window.

## Rollout

1. Branch from `origin/main`.
2. Phases 0–4 ship as one PR with `PASS_PDF_ENABLED` off by default; phase 5 ships as a separate PR.
3. Verify on a Vercel preview: download the PDF, scan it, and check the file size and function duration.
4. Production prerequisites before turning the flag on:
   - the production Vercel deployment is serving normally on all production domains (no platform-level deployment errors such as `DEPLOYMENT_DISABLED`);
   - the WhatsApp webhook route responds on production, so delivery status from phase 5 can be recorded.

   Then turn the flag on in production.

## Out of scope and open questions

- Out of scope: Apple and Google Wallet passes, stored PDF copies, and email delivery.
- Open: whether the Hatchable prototype issued passes to real customers. If it did, decide whether to honour them manually or re-issue them as real tickets before shutting it down.
- Open: one file per booking (assumed, one page per ticket) versus per-ticket downloads; the latter is easy to add.
