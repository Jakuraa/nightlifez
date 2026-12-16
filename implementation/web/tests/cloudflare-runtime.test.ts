/**
 * Cloudflare Workers (OpenNext) runtime guards: request-scoped PostgreSQL pools, Hyperdrive,
 * fail-closed database requirement, and a secret-free wrangler config. No network: pg pools
 * connect lazily and none of these tests run a query.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WORKERS_REQUEST_POOL_MAX, getPool, resetPoolForTests } from "../src/lib/db.ts";
import { isCloudflareWorkersRuntime, isHostedDeployment } from "../src/lib/runtimeEnv.ts";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
type Slot = Record<symbol, unknown>;
const LOCAL_URL = "postgres://nlz@localhost:5432/nlz_cf_unit";

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function withCloudflareContext<T>(store: { ctx: object; env: Record<string, unknown> } | undefined, fn: () => T): T {
  (globalThis as unknown as Slot)[CF_CONTEXT] = store;
  try {
    return fn();
  } finally {
    delete (globalThis as unknown as Slot)[CF_CONTEXT];
  }
}

function withWorkersUserAgent<T>(fn: () => T): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Cloudflare-Workers" }, configurable: true });
  try {
    return fn();
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
}

const connectionString = (pool: unknown) => (pool as { options: { connectionString: string } }).options.connectionString;

test("Node (Vercel, next start, tests) is not detected as Workers", () => {
  assert.equal(isCloudflareWorkersRuntime(), false);
});

test("outside Workers getPool keeps the single process-wide pool", async () => {
  await resetPoolForTests();
  withEnv({ DATABASE_URL: LOCAL_URL, NIGHTLIFEZ_DEMO_MODE: undefined }, () => {
    const a = getPool();
    const b = getPool();
    assert.ok(a);
    assert.equal(a, b);
    assert.equal(a, globalThis.__nightlifezPool);
  });
  await resetPoolForTests();
});

test("on Workers each request gets its own pool, reused within that request", async () => {
  await resetPoolForTests();
  const ctxA = {};
  const ctxB = {};
  const pools = withEnv({ DATABASE_URL: LOCAL_URL, NIGHTLIFEZ_DEMO_MODE: undefined }, () => {
    const a1 = withCloudflareContext({ ctx: ctxA, env: {} }, () => getPool());
    const a2 = withCloudflareContext({ ctx: ctxA, env: {} }, () => getPool());
    const b = withCloudflareContext({ ctx: ctxB, env: {} }, () => getPool());
    return { a1, a2, b };
  });
  assert.ok(pools.a1 && pools.b);
  assert.equal(pools.a1, pools.a2, "same request reuses its pool (nested transactions need it)");
  assert.notEqual(pools.a1, pools.b, "a socket never crosses requests");
  assert.equal(globalThis.__nightlifezPool, undefined, "the process-wide pool is never created on Workers");
  assert.equal((pools.a1 as unknown as { options: { max: number } }).options.max, WORKERS_REQUEST_POOL_MAX);
  assert.ok(WORKERS_REQUEST_POOL_MAX >= 2, "payment approval takes a second client inside its transaction");
  await Promise.all([pools.a1.end(), pools.b.end()]);
});

test("on Workers a HYPERDRIVE binding is preferred over DATABASE_URL", async () => {
  const hyperdrive = "postgres://app@hyperdrive.example.invalid:5432/nightlifez";
  const pool = withEnv({ DATABASE_URL: "postgres://app@db.example.invalid:5432/nightlifez", NIGHTLIFEZ_DEMO_MODE: undefined }, () =>
    withCloudflareContext({ ctx: {}, env: { HYPERDRIVE: { connectionString: hyperdrive } } }, () => getPool())
  );
  assert.ok(pool);
  assert.equal(connectionString(pool), hyperdrive);
  await pool.end();
});

test("on Workers a missing DATABASE_URL fails closed instead of using the per-isolate memory store", () => {
  withEnv({ DATABASE_URL: undefined, NIGHTLIFEZ_DEMO_MODE: undefined, NIGHTLIFEZ_ENV: "preview" }, () =>
    withWorkersUserAgent(() => {
      assert.equal(isCloudflareWorkersRuntime(), true);
      assert.equal(isHostedDeployment(), true);
      assert.throws(() => getPool(), /DATABASE_URL is required on Cloudflare Workers/);
    })
  );
});

test("wrangler.jsonc enables nodejs_compat and carries no secrets", () => {
  const raw = fs.readFileSync(path.join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
  const json = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1")) as {
    main: string;
    compatibility_flags: string[];
    vars?: Record<string, string>;
  };
  assert.equal(json.main, ".open-next/worker.js");
  assert.ok(json.compatibility_flags.includes("nodejs_compat"));
  for (const key of Object.keys(json.vars ?? {})) {
    assert.doesNotMatch(key, /SECRET|TOKEN|PASSWORD|DATABASE_URL|ACCESS|KEY/i, `${key} must be a wrangler secret`);
  }
  assert.equal(json.vars?.WHATSAPP_PASS_DELIVERY_ENABLED, "false", "delivery ships switched off");
  assert.equal(json.vars?.PASS_PDF_ENABLED, "false", "PDF route ships switched off");
});
