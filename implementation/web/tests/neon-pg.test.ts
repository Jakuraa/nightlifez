import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { db } from "../src/lib/marketplace/organisers.ts";
import { resetPoolForTests } from "../src/lib/db.ts";
import { cleanDb, cleanSweep, getNeon, roomOf } from "../src/lib/admin/neon.ts";

const skip = !process.env.TEST_DATABASE_URL;
before(async () => { if (skip) return; process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; await resetPoolForTests(); });
after(async () => { if (!skip) await resetPoolForTests(); });
test("the most that Neon allows is read in every way it is written", () => { assert.equal(roomOf("1GB"), 1073741824); assert.equal(roomOf("512MB"), 536870912); assert.equal(roomOf("512"), 536870912); assert.equal(roomOf(null), null); assert.equal(roomOf("-1"), null); });
test("hours awake are counted once, with the 5 minutes before sleep", { skip }, async () => {
  const p = await db(); await p.query("DELETE FROM db_awake"); await p.query("INSERT INTO db_awake VALUES (NOW() - INTERVAL '3 hours', NOW() - INTERVAL '2 hours'), (NOW() - INTERVAL '30 minutes', NOW())");
  const n = await getNeon(), all = n.awake.days.reduce((a, d) => a + d.hours, 0); assert.equal(n.awake.days.length, 30); assert.ok(Math.abs(all - (65 / 60 + 0.5)) < 0.15, String(all)); assert.ok(n.bytes > 1e6); assert.ok(n.tables.length === 12 && n.tables[0]!.bytes >= n.tables[1]!.bytes); assert.equal(n.awake.pace, null); assert.equal(n.awake.cuHours, n.awake.month * 0.25);
});
test("too many hours are said in time", { skip }, async () => {
  const p = await db(); await p.query("DELETE FROM db_awake"); await p.query("INSERT INTO db_awake VALUES (date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - INTERVAL '2 days', NOW())");
  const n = await getNeon(); if (n.awake.counted > 24) assert.ok(n.say.some((s) => s.bad), JSON.stringify(n.awake)); await p.query("DELETE FROM db_awake");
});
test("the cleaning takes only old things and leaves orders, people and the log", { skip }, async () => {
  const p = await db(), count = async (t: string) => Number((await p.query(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n), was = [await count("users"), await count("market_orders"), await count("audit_logs")];
  await p.query("INSERT INTO rate_limits (key, count, reset_at) VALUES ('old-x', 1, NOW() - INTERVAL '3 days'), ('new-x', 1, NOW() + INTERVAL '1 minute') ON CONFLICT (key) DO UPDATE SET reset_at = EXCLUDED.reset_at");
  const r = await cleanDb(); assert.ok(r.rows >= 1); assert.equal((await p.query("SELECT key FROM rate_limits WHERE key IN ('old-x','new-x')")).rows.map((x) => x.key).join(), "new-x"); assert.deepEqual([await count("users"), await count("market_orders"), await count("audit_logs")], was);
  assert.equal(await cleanSweep(), null); // once a day is enough
});
