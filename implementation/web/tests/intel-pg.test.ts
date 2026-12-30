/** Whole rounds of the autopilot on real PostgreSQL with a pretend ad account. Runs only with TEST_DATABASE_URL. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { answerMove, getPlan, getView, HOUSE, moves, savePlan, think } from "../src/lib/intel/engine.ts";
import { setShopBridgeForTests, type AnyOrder, type ShopItem } from "../src/lib/marketplace/bridge.ts";
import { syncHouseCatalogue } from "../src/lib/marketplace/house.ts";
import { createOrganization } from "../src/lib/operationsStore.ts";

const URL_ = process.env.TEST_DATABASE_URL?.trim();
if (URL_ && !["127.0.0.1", "localhost"].includes(new URL(URL_).hostname)) throw new Error("Refusing to run against a non-local database.");
test("the autopilot on PostgreSQL", { skip: !URL_ ? "Set TEST_DATABASE_URL" : false }, async (t) => {
  const prev = process.env.DATABASE_URL, prevBot = process.env.NIGHTLIFEZ_SHOP_DEV_URL; process.env.DATABASE_URL = URL_; const DAY = 864e5, day = (n: number) => new Date(Date.now() + n * DAY + 330 * 6e4).toISOString().slice(0, 10), run = crypto.randomBytes(3).toString("hex"), num = String(9e8 + parseInt(run, 16));
  const did: { m: string; a: unknown[] }[] = []; let refuse = false, results: Record<string, { spend: number }> = {};
  const ads = [{ id: num, name: `Loser ${run}`, set: "", campaign: "Own test", status: "ACTIVE", spend: 3000, shown: 9000, reach: 8000, clicks: 300, freq: 1, landed: 200, chats: 0 }, { id: `${num}1`, name: `Paid by an organiser ${run}`, set: "", campaign: "ORG | Gig | 12345678", status: "ACTIVE", spend: 9000, shown: 9000, reach: 8000, clicks: 300, freq: 1, landed: 200, chats: 0 }];
  const bot = http.createServer((q, r) => { let s = ""; q.on("data", (c) => (s += c)); q.on("end", () => { const x = JSON.parse(s) as { m: string; a: unknown[] }; if (["stopAd", "adOn", "launchAd", "toOwner"].includes(x.m)) did.push(x); r.setHeader("content-type", "application/json"); r.end(JSON.stringify(x.m === "launchAd" ? (refuse ? { ok: false, error: "Meta said no." } : { ok: true, campaign: `c${did.length}` }) : x.m === "stopAd" || x.m === "adOn" ? { ok: true } : x.m === "ads" ? { connected: true, at: Date.now(), ads, days: [] } : x.m === "adReady" ? { connected: true, manage: true } : x.m === "adResults" ? results : ["costs", "visits", "leads", "notes"].includes(x.m) ? [] : {})); }); });
  await new Promise<void>((ok) => bot.listen(0, "127.0.0.1", ok)); process.env.NIGHTLIFEZ_SHOP_DEV_URL = `http://127.0.0.1:${(bot.address() as { port: number }).port}`; await resetPoolForTests(); const pool = getPool()!; await ensureSchemaBootstrapped(pool);
  const boss = { id: `usr-bi-${run}`, email: null, role: "platform_super_admin" }, who = { id: `usr-bo-${run}`, email: null, role: "organiser_owner" }; for (const u of [boss, who]) await pool.query("INSERT INTO users (id, full_name) VALUES ($1,'Test')", [u.id]);
  let paidAds: AnyOrder[] = []; const history = () => { ads.push({ id: `${num}2`, name: "Speed Bangalore", set: "", campaign: "WhatsApp pay", status: "PAUSED", spend: 500, shown: 900, reach: 800, clicks: 90, freq: 1, landed: 0, chats: 0 }); paidAds = Array.from({ length: 10 }, (_, i) => ({ code: `NZH${run}${i}`, slug: "s", name: "Speed", qty: 1, total: 599, status: "paid", buyer: "T", at: Date.now() - DAY, paidAt: Date.now() - DAY, wa: `91${i}`, src: "pay-blr-speed" })); }, due = () => pool.query("UPDATE bi_moves SET due_at = NOW() - INTERVAL '1 minute' WHERE org = $1 AND state = 'WAITS' AND due_at IS NOT NULL", [HOUSE]);
  const items: ShopItem[] = [{ id: `sp${run}`, slug: `speed-${run}`, name: "Speed Meet", cat: "meet", pic: "abc", price: 599, date: "soon", iso: day(9), start: `${day(9)}T19:00`, place: "Loft, Indiranagar", what: "Meet ten new people in one evening.", left: 20, city: "Bengaluru", speed: true, theme: "speed" }];
  setShopBridgeForTests({ list: async () => items, place: async () => ({ error: "x" }), paidSince: async () => [], publish: async () => {}, publishCodes: async () => {}, code: async () => ({ error: "x" }), placeAd: async () => ({ error: "x" }), orders: async () => paidAds, redeemCode: async () => null, redeemLogin: async () => null });
  bot.unref(); const wipe = () => pool.query("DELETE FROM bi_moves WHERE org = $1", [HOUSE]).then(() => pool.query("DELETE FROM market_settings WHERE key LIKE 'bi\\_%'")).then(() => pool.query("DELETE FROM notices WHERE org = $1", [HOUSE])); await wipe();
  let n = 0; const sale = (src: string, inr: number, ago: number) => pool.query("INSERT INTO market_orders (code, organization_id, event_name, event_when, buyer, qty, tickets_inr, fee_inr, total_inr, paid_at, src) VALUES ($1,$2,'Speed Meet','soon','Test',1,$3,0,$3,NOW() - $4 * INTERVAL '1 day',$5)", [`B${run}${++n}`, HOUSE, inr, ago, src]);
  try {
    await syncHouseCatalogue(); const slug = (await pool.query("SELECT slug, starts_at, artwork_url FROM events WHERE slug = $1", [`speed-${run}`])).rows[0]; assert.ok(slug?.artwork_url);
    for (let i = 0; i < 12; i++) await sale("", 599, i);

    await t.test("looking at the page never does anything", async () => { const v = await getView(HOUSE); assert.equal(did.length, 0); assert.ok(v.waits.some((m) => m.title.includes(`Loser ${run}`))); assert.equal(v.log.length, 0); assert.ok(v.ranges[2]!.money.own >= 12 * 599); assert.equal(v.ranges[2]!.money.ads, 3000, "the organiser's ad is not our cost"); assert.equal(v.ranges[2]!.money.profit, null); });
    await t.test("no sale can be matched to any ad: it asks and does not stop", async () => { await think(HOUSE); assert.equal(did.length, 0); });
    await t.test("a tap stops the ad, undo starts it again, both only once", async () => {
      const m = (await moves(HOUSE)).find((x) => x.act?.do === "stopAd")!; await answerMove(HOUSE, m.id, "do", boss); assert.deepEqual(did.map((x) => [x.m, x.a[0]]), [["stopAd", num]]); await assert.rejects(answerMove(HOUSE, m.id, "do", boss), /decided already/);
      await assert.rejects(answerMove("org-someone-else", m.id, "undo", who), /gone/); await answerMove(HOUSE, m.id, "undo", boss); assert.equal(did.at(-1)!.m, "adOn"); await assert.rejects(answerMove(HOUSE, m.id, "undo", boss), /cannot be undone/);
    });
    await t.test("no ad without a limit; with one it starts exactly one, inside it", async () => {
      did.length = 0; await think(HOUSE); assert.equal(did.filter((x) => x.m === "launchAd").length, 0);
      await assert.rejects(savePlan(HOUSE, { cap: -5 }, boss)); await assert.rejects(savePlan(HOUSE, { keep: 140 }, boss)); await assert.rejects(savePlan(HOUSE, { goal: { amount: 5e4, by: "2020-01-01" } }, boss)); await savePlan(HOUSE, { cap: 2000, keep: 60, gst: "month", goal: { amount: 500000, by: day(90) } }, boss);
      await think(HOUSE); assert.equal(did.filter((x) => x.m === "launchAd").length, 0, "nothing measured: it asks"); assert.ok((await getView(HOUSE)).waits.some((m) => m.can && !m.due && /ad for/.test(m.title)));
      history(); await think(HOUSE); assert.equal(did.filter((x) => x.m === "launchAd").length, 0, "first it says what it will do"); const plan = (await getView(HOUSE)).waits.find((m) => /ad for/.test(m.title))!; assert.ok(plan.due && Date.parse(plan.due) > Date.now()); assert.ok((await pool.query("SELECT 1 FROM notices WHERE org = $1 AND kind = 'plan'", [HOUSE])).rowCount);
      await due(); await Promise.all([think(HOUSE), think(HOUSE)]); await think(HOUSE); const l = did.filter((x) => x.m === "launchAd"); assert.equal(l.length, 1); const x = l[0]!.a[0] as { id: string; budget: number; link: string; ageMin: number }; assert.ok(x.budget <= 2000 && x.budget > 0); assert.equal(x.ageMin, 21); assert.equal(x.link, `https://nightlifez.com/events/speed-${run}?utm_content=ad-${x.id}`);
      const v = await getView(HOUSE); assert.ok(v.adsUsed > 0 && v.adsUsed <= 2000); assert.ok(v.goal); assert.ok(v.dues.some((d) => d.name === "GSTR-3B")); assert.ok(v.ranges[2]!.money.profit !== null);
    });
    await t.test("later it checks itself with real sales and names the result", async () => {
      const m = (await moves(HOUSE)).find((x) => x.act?.do === "ad" && x.state === "DONE")!; await sale(`ad-${m.id}`, 599, 0); results = { [m.ref]: { spend: 1000 } }; await pool.query("UPDATE bi_moves SET check_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [m.id]); await think(HOUSE);
      const j = (await moves(HOUSE)).find((x) => x.id === m.id)!; assert.equal(j.verdict, "WRONG"); assert.equal(j.gain, Math.round(599 * 0.6 - 1180)); assert.match(j.lesson, /3 weeks/); const v = await getView(HOUSE); assert.equal(v.card.wrong, 1); assert.equal(did.filter((x) => x.m === "launchAd").length, 1);
    });
    await t.test("Meta refuses: it is written down, costs nothing and is not tried again at once", async () => {
      await wipe(); did.length = 0; refuse = true; await savePlan(HOUSE, { cap: 3000, keep: 60 }, boss); await think(HOUSE); await due(); await think(HOUSE); await think(HOUSE); assert.equal(did.filter((x) => x.m === "launchAd").length, 1); const v = await getView(HOUSE), f = v.log.find((m) => m.state === "FAILED")!; assert.match(f.result, /Meta said no/); assert.equal(v.adsUsed, 0);
    });
    await t.test("a no to the plan is a no", async () => { await wipe(); did.length = 0; refuse = false; await savePlan(HOUSE, { cap: 3000, keep: 60 }, boss); await think(HOUSE); const m = (await getView(HOUSE)).waits.find((x) => x.due && /ad for/.test(x.title))!; await answerMove(HOUSE, m.id, "no", boss); await due(); await think(HOUSE); assert.equal(did.filter((x) => x.m === "launchAd").length, 0); });
    await t.test("autopilot off: only advice", async () => { await wipe(); did.length = 0; refuse = false; await savePlan(HOUSE, { auto: false, cap: 3000, keep: 60 }, boss); await think(HOUSE); await due(); await think(HOUSE); assert.equal(did.length, 0); assert.ok((await getView(HOUSE)).waits.length); });
    await t.test("an organiser sees only his own numbers, and nothing runs alone", async () => {
      const a = (await createOrganization({ name: `Bi ${run}`, legalName: "Bi", contactEmail: "a@b.co", citySlug: "bengaluru" }, who)).id; const v = await getView(a), s = JSON.stringify(v); assert.equal(v.side, "organiser"); assert.equal(v.plan.auto, false); assert.equal(v.ranges[2]!.money.revenue, 0); assert.ok(!s.includes(`Loser ${run}`) && !s.includes("Speed Meet"), "nothing of the owner");
      assert.ok(v.waits.some((m) => /next event on sale/.test(m.title))); assert.equal((await getPlan(a)).keep, 100); await think(a); assert.equal(did.length, 0);
      const no = (await moves(a)).find((m) => m.state === "WAITS")!; await answerMove(a, no.id, "no", who); await think(a); assert.ok(!(await getView(a)).waits.some((m) => m.key === no.key));
    });
  } finally { await wipe().catch(() => {}); await pool.query("DELETE FROM market_orders WHERE code LIKE $1", [`B${run}%`]).catch(() => {}); await pool.query("UPDATE events SET lifecycle_status = 'PAUSED' WHERE slug = $1", [`speed-${run}`]).catch(() => {}); bot.close(); setShopBridgeForTests(null); process.env.DATABASE_URL = prev; if (prevBot === undefined) delete process.env.NIGHTLIFEZ_SHOP_DEV_URL; else process.env.NIGHTLIFEZ_SHOP_DEV_URL = prevBot; await resetPoolForTests(); }
});
