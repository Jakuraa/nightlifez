# WhatsApp Catalog checkout and PDF pass delivery: operator guide

Covers PR #39 (PDF passes on WhatsApp) and PR #40 (Catalog-to-pass checkout). Both are
switched off by default. Payments are confirmed **only** by the organiser in the payment inbox;
nothing a customer sends on WhatsApp (message, screenshot, UTR) confirms a payment or issues a ticket.

## 1. Map Catalog products to ticket tiers

A cart is accepted only if **every** product in it is mapped to a ticket tier. Unmapped products
are refused and listed under *Unmapped catalog products* in the operational checks.

The mapping endpoint is organiser-only:

- `GET  /api/organiser/whatsapp-catalog?organizationId=<org>`: list mappings.
- `POST /api/organiser/whatsapp-catalog`: create or update one mapping.
- Requires a signed-in user with `org:events:write` for that organisation (organiser owner,
  organiser admin, event manager, or platform super admin).
  - Anonymous calls get 401; other organisations get 403.
  - Cross-site writes are rejected by middleware, so run it from the dashboard tab, not from another site.
- A product already mapped by another organisation can't be taken over.

### Step by step

1. **Catalog ID** (`catalogId`). In Meta Commerce Manager, open the catalog connected to the
   WhatsApp business number, then **Settings** and copy the catalog ID. It also appears in a
   refused cart: the *Unmapped catalog products* check shows `catalog <id>, product_retailer_id <id>`.
2. **Product retailer ID** (`productRetailerId`). In Commerce Manager, go to **Catalog → Items**,
   open the item and copy its **Content ID**. WhatsApp sends this as `product_retailer_id`. Copy it
   exactly; it is matched character for character.
3. **Price and currency.** The item's price in Commerce Manager must be in **INR** and equal the
   tier's price exactly, before fees.
   - The server charges the tier price plus the usual booking fees; the catalog price is only compared.
   - A mismatch refuses the cart (`PRICE_MISMATCH`); a non-INR or missing currency refuses it (`CURRENCY`).
4. **Event and tier IDs** (`eventId`, `tierId`). Open `https://<site>/api/events/<event-slug>`
   (the slug is the last part of the event page URL). Use `event.id` and the `id` of the right
   entry in `event.tiers` (match it by `name` and `priceInr`). The event must be published, and
   must not require organiser approval before payment.
5. **Create the mapping.** Sign in to the organiser dashboard, open the browser developer console
   on that tab, and run:

   ```js
   await fetch("/api/organiser/whatsapp-catalog", {
     method: "POST",
     headers: { "Content-Type": "application/json" },
     body: JSON.stringify({
       organizationId: "<your organisation id>",
       catalogId: "<catalog id>",
       productRetailerId: "<content id>",
       eventId: "<event id>",
       tierId: "<tier id>"
     })
   }).then((r) => r.json());
   ```

   The response echoes the mapping. Errors are explicit, for example "Ticket tier not found on this event."
6. **Check.** `GET /api/organiser/whatsapp-catalog?organizationId=<org>` in the same tab.
7. **Retire a product.** Post the same body with `"active": false`.

One cart may contain several products and quantities, all for **one** event. Each tier's
`maxPerOrder` and 10 tickets per order apply.

## 2. Switches and environment variables

| Variable | Default | Effect |
|---|---|---|
| `WHATSAPP_COMMERCE_AUTOMATION_ENABLED` | off | Master switch for the checkout conversation. Checked at intake, when processing, and again before every reply is sent. When off, queued replies are marked not sent, and messages older than an hour are never answered late (they're marked STALE for a person). |
| `WHATSAPP_COMMERCE_TEST_ALLOWLIST` | empty | Comma-separated E.164 numbers or WhatsApp user IDs. When set, only these customers are processed or messaged. When empty, nobody is messaged outside production. |
| `WHATSAPP_COMMERCE_CATALOG_URL` | unset | Catalog link sent to people who message without a cart. |
| `WHATSAPP_COMMERCE_DEFAULT_ORG_ID` | platform org | Owner of replies sent before a cart maps to an event. |
| `WHATSAPP_PASS_DELIVERY_ENABLED` | off | Send PDF passes on WhatsApp after the organiser verifies payment. |
| `WHATSAPP_PASS_TEMPLATE_NAME` / `_LANGUAGE` | unset / `en` | Approved UTILITY template with a DOCUMENT header. Body: `{{1}}` first name, `{{2}}` event, `{{3}}` booking reference. |

## 3. Delivery states and what to do

| Status | Meaning | Action |
|---|---|---|
| SENT / DELIVERED / READ | WhatsApp accepted or delivered it. | None. |
| FAILED | WhatsApp definitely didn't take it (it answered with an error, or we never called it). | Passes are retried every 5 minutes, up to 3 attempts. Template or configuration errors need fixing first. |
| UNCERTAIN | WhatsApp **may** have accepted it: timeout, no answer, server error, or a crash after the call. | It is never resent automatically, and it settles itself if Meta's status webhook arrives. Otherwise, check with the customer, then use **Customer has it** or **Not received: resend** in the comms panel (`POST /api/organiser/comms/delivery`). Only PDF passes can be resent; answer chat replies directly. |
| SUPPRESSED | Not sent on purpose: opted out (STOP), not on the test allowlist, outside the 24-hour window, or automation off. | None, or follow up personally. |

Customers can always download their pass from their booking page, whatever the WhatsApp status.

## 4. Operational checks

Shown on the admin console's operations panel (`/api/admin/ops`, field `whatsapp`, platform-wide)
and in each organiser's comms panel (`/api/organiser/whatsapp-health?organizationId=<org>`).

| Check | Raised when |
|---|---|
| Pass document template | The template name is not set, or WhatsApp refused sends for the template. |
| Unmapped catalog products | A cart in the last 7 days was refused because a product has no mapping. |
| Payment verification | The organiser rejected a WhatsApp booking's payment, a UTR could not be recorded, or a claim has waited over 2 hours. |
| Stuck PDF pass delivery | A paid pass is queued or in flight too long, UNCERTAIN, or was never queued. |
| Failed WhatsApp pass delivery | A pass send failed or was suppressed (CRITICAL once it won't be retried). |
| Inbound WhatsApp backlog | Customer messages pending over 2 minutes, failed, or STALE. |

## 5. Native WhatsApp UPI payments

Not used. Every India payment option in Meta's documentation gets its payment confirmation
from a payment gateway, which is out of scope. Customers pay the organiser's UPI ID manually
and send the UTR, and the organiser verifies the bank credit in the payment inbox.
