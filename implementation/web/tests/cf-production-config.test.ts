// Guards the production Cloudflare Worker config and release scripts (docs/cloudflare-production.md).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

function readJsonc(path: string): Record<string, any> {
  const text = readFileSync(new URL(path, import.meta.url), "utf8")
    .split("\n")
    .filter((l) => !/^\s*\/\//.test(l))
    .join("\n");
  return JSON.parse(text);
}

test("production Wrangler config: production runtime, nightlifez.com account, automation off, no domain yet", () => {
  const prod = readJsonc("../wrangler.production.jsonc");
  assert.equal(prod.name, "nightlifez-portal");
  assert.equal(prod.account_id, "73157c419e2ed380bc38cb3bed6607d8");
  assert.equal(prod.main, "cloudflare/production-worker.ts");
  // Load-bearing: anything else makes the schema bootstrap seed QA/demo data into production.
  assert.equal(prod.vars.NIGHTLIFEZ_ENV, "production");
  assert.deepEqual(prod.triggers.crons, ["7 * * * *", "*/5 * * * *"]); // the work is hourly; every 5 minutes only one KV note is read, so the database can sleep
  assert.equal(prod.vars.NIGHTLIFEZ_MARKETPLACE_MODE, "true");
  assert.equal(prod.durable_objects.bindings[0].script_name, "nightlifez-wa-ai");
  assert.ok(prod.compatibility_flags.includes("nodejs_compat"));
  assert.equal(prod.services[0].service, "nightlifez-portal");
  assert.equal(prod.hyperdrive[0].binding, "HYPERDRIVE");
  // Cutover to nightlifez.com is a separate owner-approved step.
  assert.equal(prod.routes, undefined);
  assert.equal(prod.route, undefined);
  assert.equal(prod.workers_dev, true);
  assert.equal(prod.preview_urls, false);
  // Every customer-facing switch is off in the file.
  assert.equal(prod.vars.WHATSAPP_COMMERCE_AUTOMATION_ENABLED, "false");
  assert.equal(prod.vars.WHATSAPP_PASS_DELIVERY_ENABLED, "false");
  assert.equal(prod.vars.PASS_PDF_ENABLED, "false");
  assert.equal(prod.vars.WHATSAPP_PASS_TEMPLATE_NAME, "nightlifez_pass_delivery");
  assert.equal(prod.vars.WHATSAPP_PASS_TEMPLATE_LANGUAGE, "en");
  // Never the staging database, never a secret in the file.
  assert.notEqual(prod.vars.NIGHTLIFEZ_EXPECTED_DATABASE, "nightlifez_preview");
  for (const k of ["DATABASE_URL", "NIGHTLIFEZ_AUTH_SECRET", "NIGHTLIFEZ_SESSION_SECRET", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN", "CRON_SECRET"]) {
    assert.equal(prod.vars[k], undefined, `${k} must not be a plain var`);
  }
});

test("production and preview Workers stay separate", () => {
  const prod = readJsonc("../wrangler.production.jsonc");
  const preview = readJsonc("../wrangler.preview.jsonc");
  assert.notEqual(prod.name, preview.name);
  assert.equal(preview.vars.NIGHTLIFEZ_ENV, "preview");
  assert.equal(preview.vars.NIGHTLIFEZ_EXPECTED_DATABASE, "nightlifez_preview");
  const entry = readFileSync(new URL("../cloudflare/production-worker.ts", import.meta.url), "utf8");
  assert.match(entry, /export \{ default, DOQueueHandler, DOShardedTagCache, BucketCachePurge \} from "\.\/preview-worker\.ts"/);
});

test("release scripts redact secrets and never log a raw secret", async () => {
  const { redactor, secretsFingerprint } = await import("../scripts/cf-prod/common.mjs");
  const secrets = {
    DATABASE_URL: "postgresql://owner:p%40ss-w0rd-xyz@ep-cool-1234-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
    NIGHTLIFEZ_SESSION_SECRET: "session-secret-value-0123456789abcdef"
  };
  const r = redactor(secrets);
  const out = r(`url=${secrets.DATABASE_URL} pw=p@ss-w0rd-xyz enc=p%40ss-w0rd-xyz s=${secrets.NIGHTLIFEZ_SESSION_SECRET}`);
  assert.doesNotMatch(out, /p@ss|p%40ss|session-secret-value/);
  assert.equal(secretsFingerprint(secrets), secretsFingerprint({ ...secrets }));
  assert.notEqual(secretsFingerprint(secrets), secretsFingerprint({ ...secrets, NIGHTLIFEZ_SESSION_SECRET: "x" }));

  const dir = new URL("../scripts/cf-prod/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".mjs"))) {
    const src = readFileSync(new URL(f, dir), "utf8");
    for (const line of src.split("\n")) {
      if (!/console\.(log|error)/.test(line)) continue;
      assert.doesNotMatch(
        line,
        /\bs\.(DATABASE_URL|NIGHTLIFEZ_AUTH_SECRET|NIGHTLIFEZ_SESSION_SECRET|WHATSAPP_ACCESS_TOKEN|WHATSAPP_APP_SECRET|WHATSAPP_WEBHOOK_VERIFY_TOKEN|CRON_SECRET)\b/,
        `${f} logs a secret: ${line.trim()}`
      );
    }
  }
});

test("deploy.mjs asks for explicit owner approval of the migration before building", () => {
  const src = readFileSync(new URL("../scripts/cf-prod/deploy.mjs", import.meta.url), "utf8");
  const gate = src.indexOf("APPROVE MIGRATION");
  const build = src.indexOf('"opennextjs-cloudflare", "build"');
  assert.ok(gate > 0 && build > gate, "approval gate must come before the production build");
  assert.match(src, /if \(typed !== expected\) fail\(/);
});

test("both Workers are pinned to the nightlifez.com account", () => {
  assert.equal(readJsonc("../wrangler.preview.jsonc").account_id, "73157c419e2ed380bc38cb3bed6607d8");
  assert.equal(readJsonc("../wrangler.production.jsonc").account_id, "73157c419e2ed380bc38cb3bed6607d8");
});
