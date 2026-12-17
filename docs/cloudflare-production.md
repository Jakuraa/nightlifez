# NIGHTLIFEZ production on Cloudflare Workers (Paid)

Release: branch `release/cf-production` = `859264f` (PRs #39 + #40 + Workers preview) plus the
production config, release scripts and test in this commit. Owner decision (2026-12-17): Workers
Paid on the Cloudflare account that owns `nightlifez.com`. Vercel is not used for hosting.

| | |
|---|---|
| Cloudflare account | `56bbee1ae042d8a991d6d8b5eddad865` (owns zone `nightlifez.com`, workers.dev subdomain `satelinkinternet`) |
| Worker | `nightlifez-web` (`wrangler.production.jsonc`, entry `cloudflare/production-worker.ts`) |
| Pre-cutover URL | `https://nightlifez-web.satelinkinternet.workers.dev` |
| Database | production Neon project `misty-rain-95375143`, through Hyperdrive `nightlifez-prod-pg` (query cache off) |
| Scheduler | Cron Trigger `*/5 * * * *` → `/api/cron/expire-holds` with the Worker's `CRON_SECRET` |
| R2 | not used. OpenNext runs without an incremental cache; pages render per request |

All commands run from `implementation/web` in **your own terminal**. Every secret is entered at a
hidden prompt and kept in `~/.nightlifez-prod/` (directory 700, files 600). Scripts print names,
counts and pass/fail only.

## 0. Plan (owner, in the Cloudflare dashboard)

Workers & Pages → Plans → **Workers Paid**: US$5.00 per month minimum per account, billed monthly.
It includes 10 million requests and 30 million CPU-ms a month. Beyond that, US$0.30 per extra
million requests and US$0.02 per extra million CPU-ms. Static asset requests are free. CPU time is
up to 5 min per request (this Worker caps it at 30 s). The Free plan's 10 ms limit cannot run
organiser sign-in (scrypt, about 50 ms). Do not add other paid products. Optionally set a Workers
spending limit on the same page.

## 1. Sign in

```sh
npx wrangler login      # choose the account that owns nightlifez.com (56bbee…)
npx wrangler whoami     # must list 56bbee1ae042d8a991d6d8b5eddad865
```

## 2. Secrets (owner): `node scripts/cf-prod/collect-secrets.mjs`

Prompts for `DATABASE_URL`, `NIGHTLIFEZ_AUTH_SECRET`, `NIGHTLIFEZ_SESSION_SECRET`,
`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET` and `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.

- **Auth and session secrets must be the existing production values** from their original
  source. They are write-only on Vercel and can't be read back. The session secret signs every
  ticket QR code and the auth secret signs wallet links, so new values would invalidate tickets
  already sold. The scripts never generate them.
- It also copies the non-sensitive production settings (phone number ID, API version, OTP
  template, …) from the old host's config. Write-only ones come back empty and are skipped.
- It generates a new `CRON_SECRET`.

## 3. Prove them: `node scripts/cf-prod/verify-secrets.mjs`

All checks run in a READ ONLY transaction or as read-only Meta calls.

- **Database:** checks the name (refuses preview, test, staging or QA), the Neon host, and that real data exists (users, bookings, tickets counts).
- **Session secret:** re-signs every stored ticket QR token. All must match.
- **Auth secret:** checks the HMAC of stored wallet-access links, or reports UNVERIFIABLE if none are stored.
- **Access token:** must read the production number `1474079892450993`.
- **App secret:** must obtain an app token for Meta app `1454741800175905`.
- **Verify token:** checked for presence only.

Any FAIL stops the release.

## 4. Snapshot: `node scripts/cf-prod/snapshot.mjs`

Run this before anything can touch the production schema.

With a Neon API key:
1. Confirms the DATABASE_URL endpoint belongs to project `misty-rain-95375143`.
2. Creates branch `pre-cf-cutover-<UTC>` from the production branch.
3. Compares row counts and newest-row times of users, organisations, payment profiles, tiers, bookings, items, attendees, payment records and orders, tickets, scan logs and trip bookings. It compares production before, the snapshot, and production after. They must be identical.

Without an API key, create the branch in the Neon Console and paste its connection string at the prompt.

**Restore:** Neon Console → production branch → Restore → from `pre-cf-cutover-…`.

## 5. Database connection: `node scripts/cf-prod/hyperdrive.mjs`

Creates Hyperdrive `nightlifez-prod-pg` (direct Neon host, query cache off) through the
Cloudflare API, with the password in the request body only, and writes its ID into
`wrangler.production.jsonc`. Commit that one-line change. The ID is not secret.

## 6. Build, migrate, deploy to workers.dev: `node scripts/cf-prod/deploy.mjs`

Gates: verified secrets, a verified snapshot under 12 hours old, Hyperdrive bound, wrangler on
`56bbee…`, and a clean tree.

0. **Owner approval.** The script shows the migration review, the backup branch and the restore path, then asks you to type `APPROVE MIGRATION <snapshot branch>`. Anything else stops it before the build.
1. **Build.** Production mode against the production DB. Public pages prerender from it. Output is redacted.
2. **Migration.** The app applies its schema at startup (`ensureSchemaBootstrapped`, version `nlz-2026-12-16-wa-catalog-checkout-v2`). The migration is **additive only**:
   - 5 nullable or defaulted columns on `communication_outbox`;
   - new tables `whatsapp_catalog_products`, `whatsapp_inbound_messages` and `whatsapp_checkouts`, with indexes;
   - no DROP, RENAME, TRUNCATE or DELETE of business data. Its production cleanup (QA accounts suspended, seed events kept private) is unchanged from what production already runs.

   The protected row counts are compared with the snapshot after the build, and again after the Worker's first requests. Any difference stops the release.
3. **Deploy.** `wrangler deploy --secrets-file` with `NIGHTLIFEZ_EXPECTED_DATABASE` set to the verified DB name. `/api/health` returns 503 if the Worker is ever wired to another database. workers.dev only; no route or domain.
4. **Smoke checks** (`scripts/cf-prod/smoke.mjs <url>`, re-runnable):
   - health and identity, `/`, `/events`;
   - webhook GET challenge (right token returns the challenge, wrong token 403);
   - signed POST 200 and bad signature 401;
   - cron 401 without the secret and 200 with it;
   - PDF, staff scan and organiser Catalog all refused without a session.

### Manual checks on workers.dev (owner, before any cutover)

On workers.dev, organiser pages work directly; there are no partner-host redirects.

1. **Organiser sign-in.** Open `https://nightlifez-web.satelinkinternet.workers.dev/organiser` and sign in with the real organiser account. Open the **payment inbox**.
2. **Pass PDF.** For an existing verified booking, download the pass PDF. This needs `PASS_PDF_ENABLED`. For the test window only:
   `npx wrangler deploy -c wrangler.production.jsonc --var PASS_PDF_ENABLED:true --var NIGHTLIFEZ_EXPECTED_DATABASE:<db>`
   Plain `deploy.mjs` turns it off again.
3. **QR.** Scan a test ticket in the staff scanner: first VALID, second ALREADY_USED. Use a ₹10 canary ticket, never a customer's ticket.
4. **CPU.** Dashboard → Workers & Pages → nightlifez-web → Metrics → CPU time. Record p50 and p99 for page, sign-in and PDF requests.

## 7. Cutover (needs explicit owner approval; nothing below has been changed)

**Current DNS for `nightlifez.com`.** None of these records are proxied.

| Type | Name | Content |
|---|---|---|
| A | nightlifez.com | 76.76.21.21 (Vercel) |
| CNAME | www | cname.vercel-dns.com |
| CNAME | partner | cname.vercel-dns.com |
| CNAME | admin | cname.vercel-dns.com |
| CNAME | demo | cname.vercel-dns.com (stays as is; the separate demo project) |
| MX ×3, TXT (SPF, DKIM ×2, DMARC), CNAME send/rsend | email | unchanged |

**Change.** For each of `nightlifez.com`, `www`, `partner` and `admin`:
1. Delete the Vercel record.
2. In Workers & Pages → nightlifez-web → Settings → Domains & Routes → Add **Custom Domain**, add the same hostname. Cloudflare creates the proxied record and the certificate.

`partner.` and `admin.` must move too: organiser and admin pages redirect there. Email records
are not touched.

**Meta callback.**
- The original is `https://nightlifez.com/api/webhooks/whatsapp`, fields `messages` and `automatic_events`.
- The new one is **the same URL**. Once DNS points at the Worker, Meta reaches it with no change in Meta, so nothing to re-verify.
- If you prefer to switch Meta before DNS (not recommended), the temporary callback would be `https://nightlifez-web.satelinkinternet.workers.dev/api/webhooks/whatsapp` with the same verify token.

**Rollback.**
- **Code:** `npx wrangler rollback -c wrangler.production.jsonc` restores the previous Worker version.
- **DNS:** remove the custom domains and recreate the four records above. The old host currently returns 402, so DNS rollback restores the outage, not a working site.
- **Data:** restore the production branch from `pre-cf-cutover-…`. The new WhatsApp tables are additive, so the previous code ignores them.

## 8. Switches (each one needs owner approval; all OFF in the file)

| Switch | Turn on with | Precondition |
|---|---|---|
| PDF download | `--var PASS_PDF_ENABLED:true` | manual PDF check passed |
| WhatsApp PDF delivery | `--var WHATSAPP_PASS_DELIVERY_ENABLED:true` | template `nightlifez_pass_delivery` APPROVED (it is); **Meta payment method on the WhatsApp account** |
| Catalog checkout (canary) | secret `WHATSAPP_COMMERCE_TEST_ALLOWLIST` (owner numbers), then `--var WHATSAPP_COMMERCE_AUTOMATION_ENABLED:true` | Catalog mappings for owner-approved products only; Meta Business Agent OFF |

Each `--var` deploy must repeat `--var NIGHTLIFEZ_EXPECTED_DATABASE:<db>`. A plain
`node scripts/cf-prod/deploy.mjs` (or `wrangler deploy -c wrangler.production.jsonc` with
that one var) turns every switch off: that is the **emergency stop** for automated checkout.
Existing bookings and payments are untouched by it.

## 9. Canary

Use an owner-approved number from the allowlist:
1. Catalog product → age, gender, city (questions don't reset checkout).
2. UPI instructions for the right organiser.
3. Submit the UTR.
4. The organiser confirms the bank credit in the payment inbox.
5. One ticket is issued and one PDF is sent through the template.
6. The QR scans VALID, then ALREADY_USED on the second scan.
7. A replayed webhook causes no duplicate ticket or pass.

Influencer traffic only after the owner reviews the canary.
