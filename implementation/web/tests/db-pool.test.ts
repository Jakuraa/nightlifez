/**
 * Fix 10 (perf/zero-cost-browsing): one module-level pool per instance, small max, pooled Neon
 * endpoint expected.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEFAULT_POOL_MAX, isUnpooledNeonUrl, poolMax } from "../src/lib/db.ts";

test("pool max defaults to 5; NLZ_PG_POOL_MAX override is clamped to 1-20", () => {
  assert.equal(DEFAULT_POOL_MAX, 5);
  assert.equal(poolMax(undefined), 5);
  assert.equal(poolMax(""), 5);
  assert.equal(poolMax("8"), 8);
  assert.equal(poolMax("0"), 5);
  assert.equal(poolMax("50"), 5);
  assert.equal(poolMax("abc"), 5);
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
  assert.equal((db.match(/new Pool\(/g) ?? []).length, 1, "one Pool constructor");
  assert.doesNotMatch(db, /console\.\w+\([^)]*url/, "the URL is never logged");
});
