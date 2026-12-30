import assert from "node:assert/strict"; import test from "node:test"; import fs from "node:fs"; import path from "node:path";
import { checkKey, readCloud, type Fetcher } from "../src/lib/admin/cloudRead.ts";
import { cloudflare } from "./helpers/cloudflare.ts";

test("the whole account is read, and only fully counted numbers are kept", async () => {
  const d = await readCloud(cloudflare(), "k"); assert.deepEqual(d.missing, []);
  assert.equal(d.cost.price, 5); assert.equal(d.cost.periodEnd, "2027-01-25T00:00:00Z"); assert.equal(d.cost.usage![0]!.qty, 200); assert.equal(d.cost.usage![0]!.usd, 0.5); assert.equal(d.cost.bills![0]!.usd, 5.9);
  const z = d.zones.find((x) => x.name === "nightlifez.com")!; assert.equal(z.days!.length, 2); assert.deepEqual(z.countries[0], { name: "IN", requests: 900, threats: 0 }); assert.equal(z.attacks!.total, null, "one row was sampled"); assert.equal(z.attacks!.last[0]!.host, "nightlifez.com"); assert.equal(z.mail!.rules.length, 1);
  assert.equal(d.ai!.find((a) => a.model === "a/full")!.runs, 4); assert.equal(d.ai!.find((a) => a.model === "a/sampled")!.runs, null, "an estimate is never shown");
  assert.equal(d.outside!.find((o) => o.host === "")?.n, undefined); assert.equal(d.stores[0]!.name, "nightlifez-portal: BOT"); assert.equal(d.stores[0]!.bytes, 2000, "the newest day counts");
  assert.ok(!JSON.stringify(d).includes("hidden-value"), "values of settings stay at Cloudflare"); assert.ok(!JSON.stringify(d).includes("203.0.113.9"), "no addresses of people");
  assert.equal(d.keys!.find((k) => k.name === "old")!.change, true); assert.equal(d.log![0]!.what, "Create Token"); assert.equal(d.log![1]!.self, true);
});
test("a part that the key may not read is named, the rest still works", async () => { const d = await readCloud(cloudflare({ deny: /billing|billable/ }), "k"); assert.deepEqual(d.missing.sort(), ["Bills", "Metered use", "Unpaid bills"]); assert.equal(d.cost.bills, null); assert.equal(d.cost.unpaid, null); assert.equal(d.zones.length, 2); });
test("a key that can change things is found out by its rights", async () => {
  assert.deepEqual((await checkKey(cloudflare({ rights: ["DNS Read", "Workers Scripts Read"] }), "k")).change, []); assert.deepEqual((await checkKey(cloudflare({ rights: ["DNS Read", "DNS Write"] }), "k")).change, ["DNS Write"]);
  assert.equal((await checkKey(cloudflare({ deny: /\/tokens\/[a-z0-9]+$/, denyNot: /verify/ }), "k")).change, null); await assert.rejects(checkKey(cloudflare({ deny: /./ }), "k"), /Authentication error/);
});
test("requests use only what cloudflare's own servers know", async () => {
  const used = new Set<unknown>(), f = cloudflare(), spy: Fetcher = (u, i) => { used.add(i.redirect); return f(u, i); }; await readCloud(spy, "k"); assert.deepEqual([...used], ["manual"]);
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|tsx|mjs)$/.test(e.name) ? [path.join(d, e.name)] : [])); for (const p of [...walk("src"), ...walk("cloudflare")]) assert.ok(!/redirect:\s*"error"/.test(fs.readFileSync(p, "utf8")), `${p}: Cloudflare Workers throw on redirect "error"`);
});
