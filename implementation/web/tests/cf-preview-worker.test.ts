/**
 * Isolated Cloudflare preview: the custom Worker's scheduled() path (cloudflare/scheduledCron.ts),
 * the preview Wrangler config, and (with TEST_DATABASE_URL) the real /api/cron/expire-holds route
 * driven by a scheduled event, the /api/health database identity check, and the bootstrap's
 * refusal to give synthetic QA accounts the public default password on Workers.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CRON_SWEEP_PATH, runScheduledCron } from "../cloudflare/scheduledCron.ts";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier.startsWith("@/")) {
      const base = SRC + specifier.slice(2);
      for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base]) {
        if (existsSync(candidate)) return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  }
});

const SECRET = "cron-secret-for-preview-tests-0123456789";
const okBody = { ok: true, released: {}, passDelivery: { requeued: 0, uncertain: 0, retried: 0, sent: 0 }, whatsappCheckout: { suppressed: 0 } };

function capture() {
  const lines: string[] = [];
  return { lines, log: { info: (l: string) => lines.push(l), error: (l: string) => lines.push(l) } };
}

test("scheduled(): calls the sweep route internally with the cron secret and returns its result", async () => {
  const seen: Request[] = [];
  const { lines, log } = capture();
  const env = { CRON_SECRET: SECRET };
  const ctx = { waitUntil() {} };
  const result = await runScheduledCron(
    async (req, e, c) => {
      seen.push(req);
      assert.equal(e, env, "same Worker env");
      assert.equal(c, ctx, "same execution context");
      return Response.json(okBody);
    },
    env,
    ctx,
    { cron: "*/5 * * * *", scheduledTime: 1 },
    log
  );
  assert.equal(seen.length, 1);
  assert.equal(new URL(seen[0]!.url).pathname, CRON_SWEEP_PATH);
  assert.equal(seen[0]!.method, "GET");
  assert.equal(seen[0]!.headers.get("authorization"), `Bearer ${SECRET}`);
  assert.deepEqual(result.passDelivery, okBody.passDelivery);
  assert.match(lines.join("\n"), /cron\.scheduled_ok/);
  assert.ok(!lines.join("\n").includes(SECRET), "secret never logged");
});

test("scheduled(): every unsuccessful outcome is logged without the secret and rejected", async () => {
  const cases: Array<[string, () => Promise<Response>, RegExp]> = [
    ["401", async () => Response.json({ error: "Unauthorized." }, { status: 401 }), /HTTP 401/],
    ["500 echoing the secret", async () => new Response(`boom ${SECRET}`, { status: 500 }), /HTTP 500/],
    ["not ok", async () => Response.json({ ok: false }), /did not return/],
    ["not JSON", async () => new Response("<html>"), /did not return/],
    ["failed pass sweep", async () => Response.json({ ...okBody, passDelivery: null }), /passDelivery/],
    ["failed checkout sweep", async () => Response.json({ ...okBody, whatsappCheckout: null }), /whatsappCheckout/],
    [
      "handler throws",
      async () => {
        throw new Error(`socket closed ${SECRET}`);
      },
      /threw: socket closed \[redacted\]/
    ]
  ];
  for (const [name, respond, pattern] of cases) {
    const { lines, log } = capture();
    await assert.rejects(runScheduledCron(respond, { CRON_SECRET: SECRET }, {}, {}, log), pattern, name);
    assert.match(lines.join("\n"), /cron\.scheduled_failed/, name);
    assert.ok(!lines.join("\n").includes(SECRET), `${name}: secret never logged`);
  }
});

test("scheduled(): a missing or short CRON_SECRET fails before calling the route", async () => {
  for (const env of [{}, { CRON_SECRET: "" }, { CRON_SECRET: "short" }]) {
    let called = false;
    const { log } = capture();
    await assert.rejects(
      runScheduledCron(async () => ((called = true), Response.json(okBody)), env, {}, {}, log),
      /CRON_SECRET is not set/
    );
    assert.equal(called, false);
  }
});

function readJsonc(path: string) {
  const text = readFileSync(new URL(path, import.meta.url), "utf8")
    .split("\n")
    .filter((l) => !/^\s*\/\//.test(l))
    .join("\n");
  return JSON.parse(text);
}

test("preview Wrangler config is isolated from production and keeps automation off", () => {
  const preview = readJsonc("../wrangler.preview.jsonc");
  const main = readJsonc("../wrangler.jsonc");
  assert.equal(preview.name, "nightlifez-web-preview");
  assert.notEqual(preview.name, main.name);
  assert.equal(main.name, "nightlifez-web", "default config untouched");
  assert.equal(main.main, ".open-next/worker.js");
  assert.equal(preview.workers_dev, true);
  for (const key of ["routes", "route", "custom_domain", "zone_id", "zone_name"]) {
    assert.equal(preview[key], undefined, `no ${key}: workers.dev only`);
  }
  assert.equal(preview.main, "cloudflare/preview-worker.ts");
  assert.deepEqual(preview.triggers.crons, ["*/5 * * * *"]);
  assert.equal(preview.services[0].service, preview.name, "self-reference points at the preview, not production");
  const vars = preview.vars as Record<string, string>;
  assert.equal(vars.NIGHTLIFEZ_ENV, "preview");
  for (const flag of ["WHATSAPP_COMMERCE_AUTOMATION_ENABLED", "WHATSAPP_PASS_DELIVERY_ENABLED", "PASS_PDF_ENABLED", "NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW"]) {
    assert.equal(vars[flag], "false", `${flag} off by default`);
  }
  for (const secret of ["DATABASE_URL", "CRON_SECRET", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "NIGHTLIFEZ_AUTH_SECRET", "WHATSAPP_COMMERCE_TEST_ALLOWLIST"]) {
    assert.equal(vars[secret], undefined, `${secret} is a secret, never a var`);
  }
  const worker = readFileSync(new URL("../cloudflare/preview-worker.ts", import.meta.url), "utf8");
  assert.match(worker, /export \{ DOQueueHandler, DOShardedTagCache, BucketCachePurge \} from "\.\.\/\.open-next\/worker\.js"/);
});

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) throw new Error(`Refusing non-local test database host: ${host}`);
}

test(
  "PG: a scheduled event runs the real sweep route; health checks the database identity; no public demo password on Workers",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async (t) => {
    const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const fresh = `nlz_cfprev_${RUN}`;
    const { default: pg } = await import("pg");
    const admin = new pg.Client({ connectionString: TEST_DB_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${fresh}`);
    const freshUrl = new URL(TEST_DB_URL!);
    freshUrl.pathname = `/${fresh}`;

    const KEYS = ["DATABASE_URL", "CRON_SECRET", "NIGHTLIFEZ_EXPECTED_DATABASE", "WHATSAPP_COMMERCE_AUTOMATION_ENABLED", "WHATSAPP_PASS_DELIVERY_ENABLED", "NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD"] as const;
    const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    process.env.DATABASE_URL = freshUrl.toString();
    process.env.CRON_SECRET = SECRET;
    process.env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED = "false";
    process.env.WHATSAPP_PASS_DELIVERY_ENABLED = "false";
    delete process.env.NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD;
    delete process.env.NIGHTLIFEZ_EXPECTED_DATABASE;

    const { getPool, resetPoolForTests } = await import("../src/lib/db.ts");
    await resetPoolForTests();
    try {
      const pool = getPool()!;
      const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
      const { SYNTHETIC_QA_IDENTITIES } = await import("../../shared/src/qa-directory.ts");

      await t.test("first bootstrap on Workers leaves synthetic QA accounts without the public password", async () => {
        const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
        Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Cloudflare-Workers" }, configurable: true });
        try {
          await ensureSchemaBootstrapped(pool);
        } finally {
          if (original) Object.defineProperty(globalThis, "navigator", original);
          else delete (globalThis as Record<string, unknown>).navigator;
        }
        const { rows } = await pool.query("SELECT id, password_hash FROM users WHERE id = ANY($1::text[])", [SYNTHETIC_QA_IDENTITIES.map((u) => u.id)]);
        assert.ok(rows.length > 0, "synthetic accounts exist");
        assert.ok(rows.every((r) => r.password_hash === null), "none can sign in with a password");
      });

      const cron = await import("../src/app/api/cron/expire-holds/route.ts");
      const dispatch = async (req: Request) => {
        assert.equal(new URL(req.url).pathname, "/api/cron/expire-holds");
        return cron.GET(req);
      };
      const ORG = "org-nightlifez-originals";
      const row = (id: string, kind: string, status: string, extra = "") =>
        pool.query(
          `INSERT INTO communication_outbox (id, organization_id, recipient_phone, recipient_user_id, recipient_name, purpose, rendered_body,
             variables_json, idempotency_key, status, provider, message_kind${extra ? ", send_started_at, provider_attempted_at" : ""})
           VALUES ($1,$2,'+910000000000','u-cf','x','TRANSACTIONAL','body','{}'::jsonb,$3,$4,'whatsapp',$5${extra})`,
          [id, ORG, `cf-${id}`, status, kind]
        );

      await t.test("the 5-minute scheduled event recovers stuck pass sends and suppresses replies while automation is off", async () => {
        await row(`cf_attempted_${RUN}`, "PASS_DOCUMENT", "SENDING", ", NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour'");
        await row(`cf_unattempted_${RUN}`, "PASS_DOCUMENT", "SENDING", ", NOW() - INTERVAL '1 hour', NULL");
        await row(`cf_reply_${RUN}`, "SESSION_TEXT", "QUEUED");
        const { lines, log } = capture();
        const result = await runScheduledCron(dispatch, { CRON_SECRET: SECRET }, {}, { cron: "*/5 * * * *" }, log);
        assert.deepEqual(result.passDelivery, { requeued: 1, uncertain: 1, retried: 0, sent: 0 });
        assert.equal((result.whatsappCheckout as { suppressed: number }).suppressed, 1);
        const status = async (id: string) => (await pool.query("SELECT status FROM communication_outbox WHERE id = $1", [id])).rows[0].status;
        assert.equal(await status(`cf_attempted_${RUN}`), "UNCERTAIN", "may have been delivered: never resent automatically");
        assert.equal(await status(`cf_unattempted_${RUN}`), "FAILED", "never reached Meta: due for retry");
        assert.equal(await status(`cf_reply_${RUN}`), "SUPPRESSED");
        assert.ok(!lines.join("\n").includes(SECRET));
      });

      await t.test("a Worker whose secret doesn't match the route's is a failed scheduled run", async () => {
        const { log } = capture();
        await assert.rejects(runScheduledCron(dispatch, { CRON_SECRET: `${SECRET}-wrong` }, {}, {}, log), /HTTP 401/);
      });

      await t.test("/api/health fails closed when connected to a database other than the expected one", async () => {
        const health = await import("../src/app/api/health/route.ts");
        process.env.NIGHTLIFEZ_EXPECTED_DATABASE = fresh;
        const ok = await health.GET();
        assert.equal(ok.status, 200);
        assert.deepEqual(await ok.json(), { ok: true, database: "postgres-connected", databaseName: fresh, expectedDatabaseMatches: true });
        process.env.NIGHTLIFEZ_EXPECTED_DATABASE = "nightlifez_preview";
        const wrong = await health.GET();
        assert.equal(wrong.status, 503);
        assert.equal((await wrong.json()).expectedDatabaseMatches, false);
        delete process.env.NIGHTLIFEZ_EXPECTED_DATABASE;
        assert.deepEqual(await (await health.GET()).json(), { ok: true, database: "postgres-connected" }, "unchanged when not configured");
      });
    } finally {
      for (const k of KEYS) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
      await resetPoolForTests();
      await admin.query(`DROP DATABASE IF EXISTS ${fresh} WITH (FORCE)`);
      await admin.end();
    }
  }
);
