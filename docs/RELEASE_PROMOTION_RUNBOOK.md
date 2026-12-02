# nightlifez — Three-Domain Release Promotion & Rollback Runbook

## 1. Synchronized Three-Domain Release Architecture

All three production/partner/demo surfaces deploy from the **same approved release commit**:

| Surface | Hostname | Vercel Target / Env | Database | Session Cookie |
| :--- | :--- | :--- | :--- | :--- |
| Consumer Platform | `nightlifez.com`, `www.nightlifez.com` | Production (`VERCEL_ENV=production`, `NIGHTLIFEZ_DEMO_MODE=false`) | Production Neon DB | `nlz_session` |
| Partner Operations Hub | `partner.nightlifez.com` | Production (`VERCEL_ENV=production`, `NIGHTLIFEZ_DEMO_MODE=false`) | Production Neon DB | `nlz_session` |
| Admin Governance Console | `admin.nightlifez.com` | Production (`VERCEL_ENV=production`, `NIGHTLIFEZ_DEMO_MODE=false`) | Production Neon DB | `nlz_session` |
| Public Demo Environment | `demo.nightlifez.com` | Demo Project (`NIGHTLIFEZ_DEMO_MODE=true`) | Isolated Demo Neon DB | `nlz_demo_session` |

### Fail-Closed Isolation Guarantees
- `middleware.ts` returns `HTTP 403` if a `demo.*` host receives production runtime or if `nightlifez.com` / `partner.nightlifez.com` / `admin.nightlifez.com` receives `NIGHTLIFEZ_DEMO_MODE=true`.
- `assertDemoDatabaseIsolation()` throws on boot/query if demo `DATABASE_URL` equals `NIGHTLIFEZ_PRODUCTION_DATABASE_URL` or shares `NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID`.
- Demo session cookies use `nlz_demo_session` with a `:demo-isolated` domain-separated HMAC signing key.

## 2. Pre-Promotion External Infrastructure Checklist (Owner Action Required)

1. **Cloudflare DNS (`alexandra.ns.cloudflare.com`, `chance.ns.cloudflare.com`)**:
   - Add `CNAME` record for `partner` -> `cname.vercel-dns.com` (attach `partner.nightlifez.com` to `nightlifez` Vercel project).
   - Add `CNAME` record for `demo` -> `cname.vercel-dns.com` (attach `demo.nightlifez.com` to the dedicated demo Vercel project, e.g. `district-app-research`).
2. **Vercel Domain Cleanup**:
   - Detach `nightlifez.com` from the legacy `strangersmeetup` Vercel project so `nightlifez` (`prj_JqOYvlhXBkDVBe1S65jffTahoMyK`) holds exclusive ownership.
3. **Demo Vercel Project Environment Variables**:
   - `NIGHTLIFEZ_DEMO_MODE=true`
   - `DATABASE_URL=<isolated demo Neon connection string>`
   - `NIGHTLIFEZ_PRODUCTION_DATABASE_URL=<production Neon connection string>` (isolation assertion guard only)
   - `NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID=<production Neon project id>`
   - Separate `NIGHTLIFEZ_AUTH_SECRET` and `NIGHTLIFEZ_SESSION_SECRET`

## 3. Synchronized Promotion Procedure

1. Verify PR stack (`PR #5` -> `PR #6` -> `feat/nightlifez-production-release`) passes GitHub Actions CI (`typecheck`, shared/Android/web unit tests, PG concurrency tests, Next.js build, and all 8 Playwright E2E scripts).
2. Run DB schema verification on target DBs (`psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f implementation/web/db/schema.sql`).
3. Merge PR stack into `main` in order (`#5` -> `#6` -> release branch) with owner sign-off.
4. Promote the exact resulting `main` commit SHA simultaneously to:
   - Production Vercel project (`nightlifez.com` / `partner.nightlifez.com` / `admin.nightlifez.com`)
   - Demo Vercel project (`demo.nightlifez.com`)
5. Verify both post-deploy readiness checks:
   - `GET https://nightlifez.com/api/ready` (`ready: true, environment: "production"`)
   - `GET https://demo.nightlifez.com/api/ready` (`ready: true, demoMode: true`)

## 4. Rollback Plan

1. **Application Rollback**: Re-promote the previous known-good Vercel deployment on both `nightlifez` and the Demo Vercel project in lockstep (`vercel rollback` / Vercel Dashboard).
2. **Database Schema Compatibility**: All schema changes in `implementation/web/db/schema.sql` (`event_rsvps`, `membership_access_links`, `payment_orders`, `webhook_events`, `creator_applications`, `promoter_event_assignments`, `ops_events`, and additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements) are strictly backward-compatible with previous release code, allowing zero-downtime app rollback without destructive schema drops.
