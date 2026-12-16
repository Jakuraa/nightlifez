# Isolated Cloudflare Workers preview for the WhatsApp phone test

The web app (PRs #39 and #40) on its own Worker, `nightlifez-web-preview`, at
`https://nightlifez-web-preview.<account workers.dev subdomain>.workers.dev`. It uses no custom
domain, no DNS, and no route on `nightlifez.com`, `www`, `admin` or `partner`. It does not use
the default `wrangler.jsonc` Worker (`nightlifez-web`), Vercel, or production PostgreSQL.

Files: `implementation/web/wrangler.preview.jsonc`, `cloudflare/preview-worker.ts` (OpenNext
custom Worker: generated fetch handler + `scheduled()`), `cloudflare/scheduledCron.ts`,
`scripts/seed-preview-staging.ts`.

## 0. Plan and limits

- The Workers **Free** plan allows 10 ms of CPU per request and per Cron run.
- Measured locally on this build (Node, as an estimate):

  | Route | CPU per request |
  |---|---|
  | Homepage | ~11 ms |
  | Event page, event API, health | ~5 ms |
  | Signed webhook | ~6 ms |
  | 5-minute sweep | ~6 ms |
  | Organiser password sign-in (scrypt) | ~50 ms |

  PDF generation was not measured.
- The Free plan can't run organiser sign-in reliably, and organiser sign-in is required to verify payments.
- **Minimum for a reliable test: Workers Paid** (Standard usage model). Billing is the owner's decision; nothing here upgrades it.
- After deploying, check the real numbers under Workers & Pages → `nightlifez-web-preview` → Metrics (CPU time) and Observability.

## 1. Staging database (owner)

Never point the preview at production PostgreSQL. Create a separate, empty PostgreSQL database
named **`nightlifez_preview`** that is reachable from the internet over TLS. One option is a new
free Neon project; a schema-only branch of the existing Neon project is acceptable but less isolated.
Use the pooled connection string.

Seed it from a machine with the repository (`implementation/web`):

```sh
STAGING_DATABASE_URL='<staging connection string>' \
QA_UPI_ID='<the UPI ID testers should pay>' \
NIGHTLIFEZ_AUTH_SECRET='<the preview auth secret>' NIGHTLIFEZ_SESSION_SECRET='<the preview session secret>' \
node --experimental-strip-types scripts/seed-preview-staging.ts --confirm nightlifez_preview
```

The script:

- Refuses to change anything when:
  - `--confirm` doesn't name the connected database;
  - the database holds bookings for any other organisation;
  - `VERCEL_ENV` or `NIGHTLIFEZ_ENV` is `production`.
- Creates:
  - the QA organisation `org-qa-whatsapp` (approved, organiser direct UPI on);
  - a dedicated organiser `qa-organiser@preview.nightlifez.test` (owner role);
  - a published event "NIGHTLIFEZ WhatsApp QA Night" with a ₹10 tier (20 tickets, at most 2 per order).
- Suspends the synthetic QA accounts. Their default password is public in this repository.
- Writes the organiser's generated password to `~/.nightlifez-preview/qa-organiser.txt` (mode 600) and never prints it. Each run issues a new one.
- Prints the event and tier IDs needed for the Catalog mapping.

## 2. Cloudflare (owner, then operator)

```sh
cd implementation/web
npx wrangler login                                   # the NIGHTLIFEZ Cloudflare account
npx wrangler hyperdrive create nightlifez-preview-pg --connection-string='<staging connection string>'
```

Add the printed ID to `wrangler.preview.jsonc` as `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<id>" }]`.
Hyperdrive is included in the Free plan (100,000 queries a day).

Set the secrets on the **preview Worker only**. Each command prompts for the value, which never
appears in a file or in shell history:

```sh
for s in DATABASE_URL NIGHTLIFEZ_AUTH_SECRET NIGHTLIFEZ_SESSION_SECRET CRON_SECRET \
         WHATSAPP_ENABLED WHATSAPP_PHONE_NUMBER_ID WHATSAPP_ACCESS_TOKEN WHATSAPP_APP_SECRET \
         WHATSAPP_WEBHOOK_VERIFY_TOKEN WHATSAPP_API_VERSION; do
  npx wrangler secret put "$s" -c wrangler.preview.jsonc
done
```

- `DATABASE_URL` is the staging connection string, used by the app's guards.
- `NIGHTLIFEZ_AUTH_SECRET`, `NIGHTLIFEZ_SESSION_SECRET` and `CRON_SECRET` must be new values, generated with `openssl rand -base64 32`. Never reuse production's.
- `WHATSAPP_ENABLED` is `true`.
- The WhatsApp values come from the Meta app. Vercel's values don't carry over.

Then deploy:

```sh
npm run cf:preview:deploy
```

## 3. Checks before routing WhatsApp

Run these with `P=https://nightlifez-web-preview.<subdomain>.workers.dev`:

| Check | Expect |
|---|---|
| `curl $P/api/health` | `{"ok":true,"database":"postgres-connected","databaseName":"nightlifez_preview","expectedDatabaseMatches":true}`, or 503 if wired to any other database |
| `$P/` and `$P/events/<qa event slug>` | 200 |
| `curl "$P/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<verify token>&hub.challenge=42"` | `42` (wrong token: 403) |
| `POST` to the webhook with a bad `x-hub-signature-256` | 401 |
| `curl $P/api/organiser/whatsapp-catalog?organizationId=org-qa-whatsapp` | 401 when not signed in |
| `curl $P/api/cron/expire-holds` | 401 without the cron secret |
| `npx wrangler tail nightlifez-web-preview -c wrangler.preview.jsonc` across a `*/5` boundary | `cron.scheduled_ok`; a failure logs `cron.scheduled_failed` and the run shows as failed under Settings → Triggers → Cron events |

After those, sign in as the QA organiser at `$P/organiser` and check the payment inbox. Generate
a pass PDF, then scan it once (accepted) and again (rejected as used).

## 4. Phone test switches (owner-authorised, preview only)

Every switch in `wrangler.preview.jsonc` is OFF, so any plain redeploy turns them all back off.

1. **Tester allowlist.** Set it as a secret; numbers are never committed:
   `npx wrangler secret put WHATSAPP_COMMERCE_TEST_ALLOWLIST -c wrangler.preview.jsonc`. The value is comma-separated E.164 numbers.
2. **Map the Catalog products** to the QA tier. See `docs/whatsapp-catalog-checkout.md` §1, and use the tier ID printed by the seed script.
3. **Turn on the checkout** for this deployment. This redeploys the build already made by `cf:preview:deploy`; there is no OpenNext cache to populate:
   ```sh
   npx wrangler deploy -c wrangler.preview.jsonc --var WHATSAPP_COMMERCE_AUTOMATION_ENABLED:true
   ```
4. **PDF passes over WhatsApp**, only once Meta has approved a UTILITY template with a DOCUMENT header. Add
   `--var WHATSAPP_PASS_DELIVERY_ENABLED:true --var WHATSAPP_PASS_TEMPLATE_NAME:<name> --var WHATSAPP_PASS_TEMPLATE_LANGUAGE:<code>`.
   `PASS_PDF_ENABLED` and its build-time UI flag `NEXT_PUBLIC_PASS_PDF_ENABLED` are needed for the download button. The UI flag is set at build time, so rebuild with it set.
5. **Customer web sign-in** uses WhatsApp OTP. On a preview it is mocked unless `NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW=true` is added the same way. That sends real OTP templates to whoever requests one, so turn it on only for the test window.

To stop the test, run `npm run cf:preview:deploy`, which turns every switch off.

## 5. Meta callback (owner only)

The preview's callback URL is `https://nightlifez-web-preview.<subdomain>.workers.dev/api/webhooks/whatsapp`.
In the Meta app: WhatsApp → Configuration → Webhook → Edit, set that URL and the **same** verify
token as the preview's `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, then Verify and save. Meta calls the GET
above and expects the challenge back.

The callback applies to the whole app and its WhatsApp Business Account. Every incoming message
and status update for that number goes to the preview until it is switched back, so production
stops receiving them. A separate test WABA and phone number avoids this. Note the current
callback before changing it, and restore it after the test.
