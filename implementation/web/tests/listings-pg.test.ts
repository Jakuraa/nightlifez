/** New kinds of listings, guests who ask first, the door with memberships and rest payments, settings, and ads that wait for the owner. PostgreSQL part only with TEST_DATABASE_URL. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { applyEventListFilters, dateWindow, eventDays, parseEventListFilters } from "../src/lib/eventFilters.ts";
import { asPeriod, daysOf, phoneOf, phoneParts, readCross, readFilter } from "../src/lib/insights/dims.ts";
import { editAd, listAds, orderAd, runAds, stopAd } from "../src/lib/marketplace/adrun.ts";
import { setShopBridgeForTests, type PaidOrder, type ShopCode, type ShopEvent } from "../src/lib/marketplace/bridge.ts";
import { checkIn, getDoor, guestPass, importGuests, readGuestLines } from "../src/lib/marketplace/door.ts";
import { checkGoals, getEventExtras, listCodes, listOrganiserEvents, publishOrganiserEvents, saveOrganiserEvent, sideWaits } from "../src/lib/marketplace/events.ts";
import { bookingFee } from "../src/lib/marketplace/fee.ts";
import { advanceOk, CATEGORIES, FIRST, KINDS } from "../src/lib/marketplace/kinds.ts";
import { makeLink, listSources, paidPromoter } from "../src/lib/marketplace/links.ts";
import { getMe, saveMe, slotOf } from "../src/lib/marketplace/me.ts";
import { confirmMoney, syncPaidOrders } from "../src/lib/marketplace/orders.ts";
import { decideOrganiser, saveFile, submitVerification } from "../src/lib/marketplace/organisers.ts";
import { askState, askToJoin, decideAsks, listAsks } from "../src/lib/marketplace/requests.ts";
import { getSettings, saveSettings } from "../src/lib/marketplace/settings.ts";
import { createOrganization } from "../src/lib/operationsStore.ts";

const URL_ = process.env.TEST_DATABASE_URL?.trim();
if (URL_ && !["127.0.0.1", "localhost"].includes(new URL(URL_).hostname)) throw new Error("Refusing to run against a non-local database.");

test("every category has a home in the assistant and on the public list", () => {
  assert.equal(new Set(CATEGORIES.map((c) => c.id)).size, CATEGORIES.length);
  for (const old of ["club", "party", "meet", "music", "comedy", "games", "trips", "fun"]) assert.ok(CATEGORIES.some((c) => c.id === old), old);
  for (const k of KINDS) assert.ok(CATEGORIES.some((c) => c.id === FIRST[k.id]), k.id);
  assert.equal(advanceOk(300, 700), true); assert.equal(advanceOk(299, 701), false);
});
test("a balanced room: the side that is ahead waits, couples and old open orders do not count", () => {
  const o = (gender: string, qty = 1, status = "paid", at = 0) => ({ gender, qty, status, at });
  assert.equal(sideWaits(3, "Man", 1, [o("Man", 3)], 1e9), true); assert.equal(sideWaits(3, "Man", 1, [o("Man", 3), o("Woman")], 1e9), false); assert.equal(sideWaits(3, "Woman", 2, [o("Man", 3)], 1e9), false);
  assert.equal(sideWaits(3, "Man", 1, [o("Man", 3, "new", 0)], 1e9), false); assert.equal(sideWaits(0, "Man", 9, [], 1e9), false);
});
test("pasted guest lists: numbers, commas, Excel tabs; phone numbers are not kept", () => {
  assert.deepEqual(readGuestLines("1. Priya Rao\n- Arjun, 2\nMeera\t1\tfriend of the DJ\n\nSam, 9845012345, 3"), [{ name: "Priya Rao", people: 1, note: "" }, { name: "Arjun", people: 2, note: "" }, { name: "Meera", people: 1, note: "friend of the DJ" }, { name: "Sam", people: 3, note: "" }]);
});
test("report dates and filters", () => {
  const now = Date.parse("2026-12-28T06:00:00Z");
  assert.equal(asPeriod("2026-12-30..2026-12-20", now), "2026-12-20..2026-12-28"); assert.equal(asPeriod("2026-01-01..2026-12-28", now), "2026-10-30..2026-12-28"); assert.equal(asPeriod("'; drop", now), "today");
  assert.deepEqual(daysOf("2026-12-26..2026-12-28", now), ["2026-12-28", "2026-12-27", "2026-12-26"]);
  assert.deepEqual(readFilter(new URLSearchParams("f_city=Chennai&f_os=&x=1&f_bad=2")), { city: "Chennai" });
  assert.equal(phoneOf("Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120 Mobile Safari/537.36 Instagram 310"), "Android, Instagram");
  assert.deepEqual(phoneParts("Android, Instagram"), { device: "Phone", os: "Android", browser: "Instagram app" });
});
test("a buyer's tickets: today, coming and past, also for nights that end at 4 in the morning", () => {
  const t = (starts: string, ends = "", o = {}) => ({ starts, ends, until: "", kind: "event", off: false, ...o }), night = Date.parse("2026-12-29T20:30:00Z") /* 2 am on the 30th in India */, noon = Date.parse("2026-12-30T06:30:00Z");
  assert.equal(slotOf(t("2026-12-29T21:00", "2026-12-30T04:00"), night), "today"); assert.equal(slotOf(t("2026-12-29T21:00", "2026-12-30T04:00"), noon), "past");
  assert.equal(slotOf(t("2026-12-29"), night), "today"); assert.equal(slotOf(t("2026-12-29"), noon), "past"); assert.equal(slotOf(t("2026-12-31T18:00", "2026-12-31T22:00"), noon), "coming");
  assert.equal(slotOf(t("2026-12-01T18:00", "2026-12-01T22:00", { until: "2027-01-01" }), noon), "coming"); assert.equal(slotOf(t("2026-12-31", "", { off: true }), noon), "off");
  assert.deepEqual(readCross(new URLSearchParams("cross=city,hour")), ["city", "hour"]); assert.equal(readCross(new URLSearchParams("cross=city,phone")), null);
});
test("public list: days, times, prices", () => {
  const e = (id: string, startsAt: string, endsAt: string, o = {}) => ({ id, title: id, startsAt, endsAt, dateLabel: "x", category: "parties", citySlug: "bengaluru", venueName: "V", organizerName: "O", summary: "", lineup: [], isFeatured: false, tiers: [{ priceInr: 500 }], ...o }) as never;
  const night = e("night", "2026-12-28T15:30:00Z", "2026-12-28T20:30:00Z"), late = e("late", "2026-12-28T19:30:00Z", "2026-12-28T23:00:00Z", { tiers: [{ priceInr: 0 }] }), trip = e("trip", "2026-12-29T01:00:00Z", "2026-12-31T12:00:00Z"), own = e("own", "2026-12-28T12:30:00Z", "2026-12-28T17:30:00Z", { dateLabel: "Mon 28 Dec to Fri 1 Jan" });
  assert.deepEqual(eventDays(night), ["2026-12-28", "2026-12-28"]); assert.deepEqual(eventDays(trip), ["2026-12-29", "2026-12-31"]); assert.deepEqual(eventDays(own), ["2026-12-28", "2027-01-01"]);
  const mon = Date.parse("2026-12-28T06:00:00Z"); assert.deepEqual(dateWindow("weekend", mon), ["2027-01-01", "2027-01-03"]); assert.deepEqual(dateWindow("weekend", mon + 6 * 864e5), ["2027-01-03", "2027-01-03"]); assert.deepEqual(dateWindow("tomorrow", mon), ["2026-12-29", "2026-12-29"]);
  const ids = (q: string) => (applyEventListFilters([night, late, trip, own], parseEventListFilters(new URLSearchParams(q))) as { id: string }[]).map((x) => x.id);
  assert.deepEqual(ids("from=2026-12-30&to=2026-12-30"), ["trip", "own"]); assert.deepEqual(ids("to=2026-12-28"), ["night", "own"]); assert.deepEqual(ids("time=night"), ["night", "late"]); assert.deepEqual(ids("free=1"), ["late"]); assert.deepEqual(ids("find=TRIP"), ["trip"]); assert.deepEqual(ids("from=nonsense"), ["night", "late", "trip", "own"]);
});

test("listings on PostgreSQL", { skip: !URL_ ? "Set TEST_DATABASE_URL" : false }, async (t) => {
  const prev = process.env.DATABASE_URL, prevBot = process.env.NIGHTLIFEZ_SHOP_DEV_URL; process.env.DATABASE_URL = URL_;
  const asked: { name: string; m: string; a: unknown[] }[] = [], bot = http.createServer((q, r) => { let s = ""; q.on("data", (c) => (s += c)); q.on("end", () => { const x = JSON.parse(s); asked.push(x); r.setHeader("content-type", "application/json"); r.end(JSON.stringify(x.m === "launchAd" ? { ok: true, campaign: "c1" } : x.m === "visits" ? [] : x.m === "hits" ? {} : true)); }); });
  await new Promise<void>((ok) => bot.listen(0, "127.0.0.1", ok)); process.env.NIGHTLIFEZ_SHOP_DEV_URL = `http://127.0.0.1:${(bot.address() as { port: number }).port}`;
  await resetPoolForTests(); const pool = getPool()!; await ensureSchemaBootstrapped(pool);
  const run = crypto.randomBytes(3).toString("hex"), owner = { id: `usr-lk-${run}`, email: null, role: "platform_super_admin" }, who = { id: `usr-lo-${run}`, email: null, role: "organiser_owner" }, door = { ...who, name: "Door" };
  for (const u of [owner, who]) await pool.query("INSERT INTO users (id, full_name, phone) VALUES ($1,'Test',$2)", [u.id, `+9198${String(parseInt(run, 16)).padStart(8, "0").slice(-8)}${u === owner ? "1" : ""}`.slice(0, 13 + (u === owner ? 1 : 0))]);
  let paid: PaidOrder[] = [], shown: ShopEvent[] = [], codes: Record<string, ShopCode[]> = {}, k = 0;
  setShopBridgeForTests({ list: async () => [], place: async () => ({ error: "x" }), paidSince: async () => paid, publish: async (i) => { shown = i; }, publishCodes: async (c) => { codes = c; }, code: async () => ({ error: "x" }), placeAd: async ({ total }) => ({ code: `NZAD${run.slice(0, 3).toUpperCase()}`, total }), orders: async () => [], redeemCode: async () => null, redeemLogin: async () => null });
  const jpg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(500)]), at = (h: number) => new Date(Date.now() + 330 * 6e4 + h * 36e5).toISOString().slice(0, 16);
  try {
    const org = (await createOrganization({ name: `Ls ${run}`, legalName: "Ls", contactEmail: "a@b.co", citySlug: "bengaluru" }, who)).id, photo = await saveFile(org, "EVENT", jpg(), who);
    await submitVerification(org, { contactName: "Ravi Kumar", contactPhone: "+91 98123 45678", address: "12, 5th Cross, Indiranagar 560038", pan: "ABCDE1234F", gstin: "", bankHolder: "Ravi", bankAccount: "12345678901", bankAccountAgain: "12345678901", ifsc: "FDRL0001234", noUpi: true, idDocumentId: await saveFile(org, "ID", jpg(), who), agree: true }, who); await decideOrganiser(org, "APPROVE", "", owner);
    const ev = (o: Record<string, unknown> = {}, x: Record<string, unknown> = {}) => ({ title: `Listing ${run} ${++k}`, category: "singles", starts: at(240), ends: at(245), venueName: "Loft 38", venueAddress: "100 Feet Road, Indiranagar", about: "Two floors of music all night.", types: [{ name: "Entry pass", price: 700, tickets: 50 }], photoId: photo, publish: true, extras: { phone: "+91 98450 12345", ...x }, ...o });
    const make = async (o = {}, x = {}) => { const r = await saveOrganiserEvent(org, ev(o, x), who), e = (await listOrganiserEvents(org)).find((y) => y.id === r.id)!; return { ...r, e, shop: shown.find((y) => y.eid === r.id)! }; };
    const order = (eid: string, tid: string, tickets: number, o: Partial<PaidOrder> = {}): PaidOrder => { const fee = bookingFee(tickets); return { code: `NZ${[...crypto.randomBytes(5)].map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ"[b % 24]).join("")}`, name: "x", when: "x", iso: "2026-12-31", place: "x", qty: 1, tickets, fee, total: tickets + fee, oid: org, eid, tid, tn: "x", admits: 1, buyer: "Anita", age: 26, gender: "Woman", wa: "919900011122", paidAt: Date.now() - 864e5, ...o }; };

    await t.test("the phone number is cleaned and public, the hidden address is not", async () => {
      const { id, e, shop } = await make({}, { hideAddress: true }); assert.equal(e.extras.phone, "9845012345");
      const x = (await getEventExtras(id))!; assert.equal(x.phone, "9845012345"); assert.equal(x.secretAddress, ""); assert.ok(!JSON.stringify([x, shop.v, shop.a]).includes("100 Feet Road")); assert.match(shop.nt ?? "", /100 Feet Road/);
      assert.equal(e.venueAddress, "100 Feet Road, Indiranagar"); assert.equal(shop.c, "meet");
      await assert.rejects(saveOrganiserEvent(org, ev({}, { phone: "12345" }), who), /10 digits/);
    });
    await t.test("a guest asks, only a yes gives a code, and the code is private and works once", async () => {
      const { id, slug, shop } = await make({}, { approve: true }); assert.ok(shop.types?.every((y) => y.hid));
      assert.match(JSON.stringify(await askToJoin(slug, { name: "Asha", phone: "98450 00001", age: 19, gender: "Woman" })), /21 or above/);
      const a = await askToJoin(slug, { name: "Asha", phone: "+91 98450 00001", age: 26, gender: "Woman", instagram: "https://instagram.com/asha.r?x=1" }); assert.ok("token" in a);
      assert.match(JSON.stringify(await askToJoin(slug, { name: "Spy", phone: "9845000001", age: 30, gender: "Man" })), /asked already/);
      assert.deepEqual(await askState(a.token), { status: "WAITING" }); assert.equal(await askState(`${a.token.split(".")[0]}.${"0".repeat(24)}`), null);
      const l = await listAsks(org, id); assert.equal(l[0]!.instagram, "asha.r"); assert.ok(!JSON.stringify(l).includes("9845000001"));
      await assert.rejects(decideAsks("org-other", [l[0]!.id], true, who), /answered already/);
      assert.equal(await decideAsks(org, [l[0]!.id], true, who), 1); const s = (await askState(a.token))!; assert.match(s.code ?? "", /^Y[0-9A-F]{14}$/);
      assert.deepEqual(codes[id]?.map((c) => [c.c, c.v, c.max]), [[s.code, 0, 1]]); assert.equal((await listCodes(org, id)).length, 0);
      assert.ok(asked.some((x) => x.m === "notice" && String(x.a[0]).includes("Asha asks to join")));
    });
    await t.test("a membership pass opens the door once a day until it ends; a rest is told to the door", async () => {
      const m = await make({ category: "community", types: [{ name: "1 month", price: 1000, tickets: 100, validDays: 30, max: 1 }] }, { kind: "member" }); assert.equal(m.e.extras.daily, true);
      const o = order(m.id, m.e.types[0]!.id, 1000), old = order(m.id, m.e.types[0]!.id, 1000, { paidAt: Date.now() - 40 * 864e5 });
      const p = await make({ types: [{ name: "Trip", price: 300, tickets: 20, rest: 700 }] }, { pickups: [{ place: "Silk Board", time: "06:00" }] }), q = order(p.id, p.e.types[0]!.id, 600, { qty: 2, ans: [{ q: "Where do you get in?", a: "Silk Board, 6:00 AM" }] });
      paid = [o, old, q]; assert.equal(await syncPaidOrders(), 3);
      assert.equal((await checkIn(org, m.id, o.code, null, door)).ok, true); assert.equal(((await checkIn(org, m.id, o.code, null, door)) as { reason: string }).reason, "used");
      await pool.query("UPDATE market_checkins SET at = at - INTERVAL '1 day' WHERE ref = $1", [o.code]); assert.equal((await checkIn(org, m.id, o.code, null, door)).ok, true);
      assert.equal(((await checkIn(org, m.id, old.code, null, door)) as { reason: string }).reason, "over");
      const g = (await getDoor(org, p.id)).guests[0]!; assert.deepEqual([g.due, g.pickup, g.people], [1400, "Silk Board, 6:00 AM", 2]);
      const r = await checkIn(org, p.id, q.code, null, door); assert.ok(r.ok && r.due === 1400);
      assert.equal(p.shop.p, 330); assert.match(p.shop.types?.[0]?.x ?? "", /₹700 more at the venue/);
      await assert.rejects(saveOrganiserEvent(org, ev({ types: [{ name: "Trip", price: 100, tickets: 20, rest: 900 }] }), who), /30%/);
    });
    await t.test("too few guests: the organiser is told once, when it is time to decide", async () => {
      const g = await make({ starts: at(20), ends: at(24) }, { minGuests: 10, decideHours: 24 }), tell: string[] = [], say = async (_o: string, x: string) => { tell.push(x); };
      await checkGoals(say); await checkGoals(say); assert.equal(tell.filter((x) => x.includes(g.e.title)).length, 1);
    });
    await t.test("pasted guests get their own pass page", async () => {
      const e = await make(); assert.equal(await importGuests(org, e.id, "Meera, 2\nSam", who), 2); const g = (await getDoor(org, e.id)).guests.find((x) => x.name === "Meera")!;
      assert.equal((await guestPass(g.ref))!.people, 2); assert.equal(await guestPass("gl_000000000000"), null); assert.equal((await checkIn(org, e.id, g.ref, null, door)).ok, true);
    });
    await t.test("settings: the number goes to all coming events only when asked", async () => {
      const e = await make(), s = { about: "We dance", instagram: "@ls.events", coverId: photo, phone: "9900000009", city: "chennai", refund: "24h", closes: "1h", showCount: true, noindex: false, tellSales: false };
      await saveSettings(org, s, who, false); assert.equal((await getEventExtras(e.id))!.phone, "9845012345"); await saveSettings(org, s, who, true); assert.equal((await getEventExtras(e.id))!.phone, "9900000009");
      const r = await getSettings(org); assert.deepEqual([r.instagram, r.city, r.tellSales, r.coverId], ["ls.events", "chennai", false, photo]); assert.equal((await getEventExtras(e.id))!.org.instagram, "ls.events");
    });
    await t.test("promoters: what is owed follows the tickets", async () => {
      const e = await make(), l = await makeLink(org, { eventId: e.id, name: "Priya", channel: "Promoter", pay: 50 }, who); paid = [order(e.id, e.e.types[0]!.id, 1400, { qty: 2, src: l.code })]; await syncPaidOrders();
      await paidPromoter(org, l.code, 60, who); const r = (await listSources(org, null)).find((x) => x.src === l.code)!; assert.deepEqual([r.tickets, r.pay, r.paidOut], [2, 50, 60]);
    });
    await t.test("the ticket wallet shows only the proven number's own tickets", async () => {
      const e = await make(), wa = `91${String(6000000000 + parseInt(run, 16) % 1e9)}`, uid = `u-${run}`, me = (o = {}) => ({ user: { id: uid, phone: `+${wa}`, phoneVerifiedAt: new Date().toISOString(), ...o }, roles: [], assignments: [] }) as never;
      await getPool()!.query("INSERT INTO users (id, full_name, phone) VALUES ($1,'NIGHTLIFEZ Member',$2)", [uid, `+${wa}`]);
      const a = order(e.id, e.e.types[0]!.id, 700, { wa, buyer: "Mira" }), b = order(e.id, e.e.types[0]!.id, 700, { wa: "919999900001", buyer: "Else" }); paid = [a, b]; await syncPaidOrders();
      const m = await getMe(me()); assert.deepEqual(m.tickets.map((x) => x.code), [a.code]); assert.equal(m.profile.name, "Mira"); assert.ok(!JSON.stringify(m).includes("9999900001"));
      await assert.rejects(getMe(me({ phoneVerifiedAt: null })), /log in/); await assert.rejects(saveMe(me(), { name: "Mira R", gender: "Woman", age: 20, city: "chennai" }), /21/);
      await saveMe(me(), { name: "Mira R", gender: "Woman", age: 29, city: "chennai" }); const p = (await getMe(me())).profile; assert.deepEqual([p.name, p.age, p.city], ["Mira R", 29, "chennai"]);
    });
    await t.test("a link to a paused, cancelled or finished event says so, a draft says nothing", async () => {
      const { closedEvent } = await import("../src/lib/marketplace/events.ts"), e = await make(), st = async (x: string) => { await getPool()!.query("UPDATE events SET lifecycle_status=$2 WHERE id=$1", [e.id, x]); return (await closedEvent(e.slug))?.state ?? null; };
      assert.equal(await st("PAUSED"), "paused"); assert.equal(await st("CANCELLED"), "cancelled"); assert.equal(await st("DRAFT"), null);
      await getPool()!.query("UPDATE events SET lifecycle_status='PUBLISHED', starts_at=NOW()-INTERVAL '2 days', ends_at=NOW()-INTERVAL '1 day' WHERE id=$1", [e.id]); assert.equal((await closedEvent(e.slug))!.state, "over"); assert.equal(await closedEvent("never-was"), null);
      await getPool()!.query("UPDATE events SET lifecycle_status='CANCELLED' WHERE id=$1", [e.id]);
    });
    await t.test("no ad spends money before the owner says yes; then Meta gets the whole brief", async () => {
      const e = await make(), brief = { goal: "tickets", from: at(24).slice(0, 10), cities: [{ id: "bengaluru", km: 25 }, { id: "chennai", km: 40 }], interests: ["nightlife", "nonsense"], headline: "Dance till 2", instagram: "@ls.events", collab: true, offer: "Early bird", notes: "Blue look", language: "Tamil" }, raw = { eventId: e.id, budget: 1000, days: 4, km: 25, ageMin: 23, ageMax: 35, who: "all", text: "Two floors of music all night, come and dance.", payBy: "UPI", brief };
      await assert.rejects(orderAd(org, { ...raw, text: "Call me on 9845012345 for the best night" }, who), /phone numbers/); await assert.rejects(orderAd(org, { ...raw, brief: { ...brief, instagram: "" } }, who), /Instagram name/);
      const a = await orderAd(org, raw, who); assert.ok(a.pay); const code = `NZAD${run.slice(0, 3).toUpperCase()}`, launched = () => asked.filter((x) => x.m === "launchAd" && (x.a[0] as { id: string }).id === a.id);
      await runAds(); assert.equal((await listAds(org))[0]!.status, "WAITING"); await runAds(a.id); assert.equal(launched().length, 0, "not paid, not started, even when forced");
      paid = [{ ...order("", "", 0), code, kind: "ad", adId: a.id, total: 1000, tickets: undefined, fee: undefined, eid: undefined, tid: undefined }]; await syncPaidOrders(); await confirmMoney(code, String(800000000000 + parseInt(run, 16)), owner);
      await runAds(); await runAds(); const h = (await listAds(org)).find((x) => x.id === a.id)!; assert.equal(h.status, "HELD"); assert.equal(launched().length, 0); assert.deepEqual([h.brief!.interests, h.brief!.instagram, h.brief!.language], [["nightlife"], "ls.events", "Tamil"]);
      assert.equal(asked.filter((x) => x.name === "__asks" && x.m === "toOwner" && String(x.a[0]).includes(e.e.title)).length, 1);
      await editAd(a.id, { text: "Two floors of music all night. Bring your friends.", headline: "Dance with us" }, owner); assert.equal(await runAds(a.id), 1);
      const sent = launched()[0]!.a[0] as Record<string, unknown>; assert.deepEqual(sent.cities, [{ name: "Bangalore", km: 25 }, { name: "Chennai", km: 40 }]); assert.deepEqual([sent.headline, sent.interests, sent.budget, sent.ageMin], ["Dance with us", ["Nightclubs"], 847, 23]);
      await runAds(a.id); assert.equal(launched().length, 1); await assert.rejects(editAd(a.id, { text: "Another text for the running ad." }, owner), /started already/);
      await assert.rejects(stopAd("org-other", a.id, who), /not found/);
    });
  } finally {
    bot.close(); setShopBridgeForTests(null); await resetPoolForTests(); process.env.DATABASE_URL = prev; if (prev === undefined) delete process.env.DATABASE_URL; if (prevBot === undefined) delete process.env.NIGHTLIFEZ_SHOP_DEV_URL; else process.env.NIGHTLIFEZ_SHOP_DEV_URL = prevBot;
  }
});
