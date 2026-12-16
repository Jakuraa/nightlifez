/**
 * Fix 10 (perf/zero-cost-browsing): one module-level pool per instance, pooled Neon endpoint
 * expected. max stays 15: 5 starved concurrent payment approvals (see src/lib/db.ts).
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEFAULT_POOL_MAX, isUnpooledNeonUrl, poolMax } from "../src/lib/db.ts";

test("pool max defaults to 15 (concurrent payment approvals need it); override clamped to 1-20", () => {
  assert.equal(DEFAULT_POOL_MAX, 15);
  assert.equal(poolMax(undefined), 15);
  assert.equal(poolMax(""), 15);
  assert.equal(poolMax("8"), 8);
  assert.equal(poolMax("0"), 15);
  assert.equal(poolMax("50"), 15);
  assert.equal(poolMax("abc"), 15);
});

test("detects Neon's direct (unpooled) endpoint from the host only", () => {
  assert.equal(isUnpooledNeonUrl("postgresql://u:p@ep-cool-name-123456.ap-southeast-1.aws.neon.tech/db?sslmode=require"), true);
  assert.equal(isUnpooledNeonUrl("postgresql://u:p@ep-cool-name-123456-pooler.ap-southeast-1.aws.neon.tech/db?sslmode=require"), false);
  assert.equal(isUnpooledNeonUrl("postgres://nlz@127.0.0.1:55432/db"), false);
  assert.equal(isUnpooledNeonUrl("not a url"), false);
});

test("the pool is a module-level singleton created once per instance", () => {
  const db = fs.readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
  assert.match(db, /if \(!globalThis\.__nightlifezPool\) \{/);
  assert.match(db, /max: poolMax\(\),/);
  // One process-wide Pool (Node/Vercel) plus one inside requestScopedPool, which runs only on
  // Cloudflare Workers, where sockets can't outlive their request (tests/cloudflare-runtime.test.ts).
  assert.equal((db.match(/new Pool\(/g) ?? []).length, 2, "one process-wide and one Workers request-scoped Pool constructor");
  const workersFn = db.slice(db.indexOf("function requestScopedPool("), db.indexOf("export function getPool("));
  assert.equal((workersFn.match(/new Pool\(/g) ?? []).length, 1, "the extra Pool is only built in the Workers path");
  assert.match(db, /if \(workersScope\) return requestScopedPool\(workersScope, url\);/);
  assert.doesNotMatch(db, /console\.\w+\([^)]*url/, "the URL is never logged");
});
