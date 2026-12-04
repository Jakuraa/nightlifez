# nightlifez — Three-Domain Release Promotion & Rollback Runbook

## 1. Synchronized Three-Domain Release Architecture

All three production/partner/demo surfaces deploy from the **same approved release commit**:

| Surface | Hostname | Vercel Project & Target Env | Database | Session Cookie |
| :--- | :--- | :--- | :--- | :--- |
| Consumer Platform | `nightlifez.com`, `www.nightlifez.com` | `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`) · `VERCEL_ENV=production`, `NIGHTLIFEZ_DEMO_MODE=false` | Production Neon DB | `nlz_session` |
| Partner Operations Hub | `partner.nightlifez.com` | `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`) · `VERCEL_ENV=production`, `NIGHTLIFEZ_DEMO_MODE=false` | Production Neon DB | `nlz_session` |
| Admin Governance Console | `admin.nightlifez.com` | `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`) · `VERCEL_ENV=production`, `NIGHTLIFEZ_DEMO_MODE=false` | Production Neon DB | `nlz_session` |
| Public Demo Environment | `demo.nightlifez.com` | `district-app-research` (`prj_RZceCJ5Oul0xKXXhkxw5HHht4dPR`) · `NIGHTLIFEZ_DEMO_MODE=true` | Separate Isolated Demo Neon DB | `nlz_demo_session` |

### Fail-Closed Isolation Guarantees
- `middleware.ts` returns `HTTP 403` if a `demo.*` host receives production runtime or if `nightlifez.com` / `partner.nightlifez.com` / `admin.nightlifez.com` receives `NIGHTLIFEZ_DEMO_MODE=true`.
- `assertDemoDatabaseIsolation()` fails closed on boot, readiness, and mutations if hosted demo lacks a persistent `DATABASE_URL` (no memory fallback), lacks `NIGHTLIFEZ_PRODUCTION_DATABASE_URL` or `NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID`, resolves to the same Neon endpoint root / Postgres host + database, or shares production session/auth secrets.
- Global demo reset (`POST /api/demo/reset` with `{ "scope": "all" }`) rejects public/anonymous requests (`401`/`403`) unless `x-demo-reset-secret` matches `NIGHTLIFEZ_DEMO_RESET_SECRET` or the caller holds `platform_super_admin`. Signed-in demo personas may only reset their own practice records (`{ "scope": "self" }`).

## 2. Pre-Promotion External Infrastructure Checklist (Owner Action Required)

1. **Cloudflare DNS (`alexandra.ns.cloudflare.com`, `chance.ns.cloudflare.com`)**:
   - `nightlifez.com` & `www.nightlifez.com`: keep pointed to Vercel for `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`).
   - Add `CNAME` record `partner` -> `cname.vercel-dns.com` (DNS only / Proxied after Vercel TLS issuance) and attach `partner.nightlifez.com` to `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`).
   - Add `CNAME` record `admin` -> `cname.vercel-dns.com` and attach `admin.nightlifez.com` to `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`).
   - Add `CNAME` record `demo` -> `cname.vercel-dns.com` and attach `demo.nightlifez.com` to `district-app-research` (`prj_RZceCJ5Oul0xKXXhkxw5HHht4dPR`).
2. **Vercel Domain Cleanup**:
   - Detach `nightlifez.com` and `www.nightlifez.com` from legacy `strangersmeetup` (`prj_JtY6c5SRSt1NHE5sjSZFZAYwYqaa`) so `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`) holds exclusive domain ownership.
3. **Production Payment Configuration (`nightlifez` `prj_JqOYvlhXBkDVBe1S65jffTahoMyK`)**:
   - **Direct UPI Only**: Production checkout uses direct-to-organiser UPI exclusively (no payment gateway or card processor).
   - Ensure approved production organisers configure valid Direct UPI VPAs in Partner Payout & UPI Settings (`verificationModel: "MANUAL_UTR_REVIEW"` or optional bank reconciliation webhook via `PAYMENT_WEBHOOK_SECRET`).
4. **Demo Vercel Project Environment Variables (`district-app-research` `prj_RZceCJ5Oul0xKXXhkxw5HHht4dPR`)**:
   - `NIGHTLIFEZ_DEMO_MODE=true`
   - `DATABASE_URL=<separate persistent demo Neon connection string>`
   - `NIGHTLIFEZ_PRODUCTION_DATABASE_URL=<production Neon connection string>` (comparison guard only — never queried by demo)
   - `NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID=<production Neon project id>`
   - `NIGHTLIFEZ_DEMO_SESSION_SECRET=<separate >=32 char demo-only secret>`
   - `NIGHTLIFEZ_DEMO_AUTH_SECRET=<separate >=32 byte demo-only secret>`
   - `NIGHTLIFEZ_DEMO_RESET_SECRET=<separate >=32 char operator secret for full wipe>`
   - Ensure WhatsApp Cloud API production credentials remain unset in Demo.

## 3. Synchronized Promotion Procedure

1. Verify PR stack (`PR #5` -> `PR #6` -> `feat/nightlifez-production-release`) passes GitHub Actions CI (`typecheck`, shared/Android/web unit tests, PG concurrency tests, Next.js build, and all Playwright E2E suites).
2. Run DB schema verification on target DBs before traffic shift (`psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f implementation/web/db/schema.sql`), ensuring `schema_migrations` (`nlz-2026-12-04-p0-v4:prod` for Production, `nlz-2026-12-04-p0-v4:nonprod` for Preview/Demo) is applied out-of-band so hot serverless `/api/ready` requests execute only lightweight SQL checks.
3. Merge PR stack into `main` in order (`#5` -> `#6` -> release branch) with explicit owner approval.
4. Promote the exact resulting `main` commit SHA simultaneously to:
   - Production Vercel project (`nightlifez` `prj_JqOYvlhXBkDVBe1S65jffTahoMyK` -> `nightlifez.com`, `partner.nightlifez.com`, `admin.nightlifez.com`)
   - Demo Vercel project (`district-app-research` `prj_RZceCJ5Oul0xKXXhkxw5HHht4dPR` -> `demo.nightlifez.com`)
5. Verify both post-deploy readiness checks:
   - `GET https://nightlifez.com/api/ready` (`ready: true, environment: "production", database: "postgres-connected"`)
   - `GET https://demo.nightlifez.com/api/ready` (`ready: true, demoMode: true, database: "postgres-connected", demo.personasCount: 7, demo.isolated: true`)

## 4. Rollback Plan

1. **Application Rollback**: Re-promote the previous known-good Vercel deployment on both `nightlifez` and the Demo Vercel project in lockstep (`vercel rollback` / Vercel Dashboard).
2. **Database Schema Compatibility**: All schema changes in `implementation/web/db/schema.sql` (`event_rsvps`, `membership_access_links`, `payment_orders`, `webhook_events`, `creator_applications`, `promoter_event_assignments`, `ops_events`, and additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements) are strictly backward-compatible with previous release code, allowing zero-downtime app rollback without destructive schema drops.
