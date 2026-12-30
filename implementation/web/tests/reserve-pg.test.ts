/** Reservations, the bell and the door price on real PostgreSQL. Runs only with TEST_DATABASE_URL. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import type { AuthSessionView } from "@nightlifez/shared";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { getBell, latest, ring, saveBell, seenBell } from "../src/lib/marketplace/bell.ts";
import { defaults } from "../src/lib/marketplace/bellTypes.ts";
import { setShopBridgeForTests, type ShopEvent } from "../src/lib/marketplace/bridge.ts";
import { getDoor, checkIn } from "../src/lib/marketplace/door.ts";
import { getEventExtras, listOrganiserEvents, saveOrganiserEvent } from "../src/lib/marketplace/events.ts";
import { setPushFetchForTests } from "../src/lib/marketplace/push.ts";
import { askReserve, cancelReserve, decideReserve, listReservations, reserveState } from "../src/lib/marketplace/reserve.ts";
import { createOrganization } from "../src/lib/operationsStore.ts";

const URL_ = process.env.TEST_DATABASE_URL?.trim();
if (URL_ && !["127.0.0.1", "localhost"].includes(new URL(URL_).hostname)) throw new Error("Refusing to run against a non-local database.");
test("reservations and the bell on PostgreSQL", { skip: !URL_ ? "Set TEST_DATABASE_URL" : false }, async (t) => {
  const prev = process.env.DATABASE_URL; process.env.DATABASE_URL = URL_; await resetPoolForTests(); const pool = getPool()!; await ensureSchemaBootstrapped(pool); const run = crypto.randomBytes(3).toString("hex"), who = { id: `usr-rv-${run}`, email: null, role: "organiser_owner" }, tel = (n: number) => `9${String(parseInt(run, 16) % 1e8).padStart(8, "0")}${n}`;
  await pool.query("INSERT INTO users (id, full_name, phone, phone_verified_at) VALUES ($1,'Owner',$2,NOW())", [who.id, `+91${tel(9)}`]); let sent: ShopEvent[] = [], knocks = 0;
  setShopBridgeForTests({ list: async () => [], place: async () => ({ error: "x" }), paidSince: async () => [], publish: async (l) => { sent = l; }, publishCodes: async () => {}, code: async () => ({ error: "x" }), placeAd: async () => ({ error: "x" }), orders: async () => [], redeemCode: async () => null, redeemLogin: async () => null });
  setPushFetchForTests((async () => { knocks++; return new Response(null, { status: 201 }); }) as typeof fetch); const seal = process.env.NIGHTLIFEZ_KYC_KEY; process.env.NIGHTLIFEZ_KYC_KEY = "test-only-kyc-key-32-bytes-long-xx"; const fresh = () => pool.query("DELETE FROM market_settings WHERE key = 'push_key'"); await fresh();
  try {
    const org = (await createOrganization({ name: `Rv ${run}`, legalName: "Rv", contactEmail: "a@b.co", citySlug: "bengaluru" }, who)).id, other = (await createOrganization({ name: `Rw ${run}`, legalName: "Rw", contactEmail: "a@b.co", citySlug: "bengaluru" }, { ...who })).id;
    await pool.query("UPDATE organizations SET approval_status = 'APPROVED' WHERE id = $1", [org]); await pool.query("INSERT INTO organiser_verifications (organization_id, status, contact_name, contact_phone, address, sealed_json, pan_last4, account_last4, agreed_terms_version, agreed_at) VALUES ($1,'APPROVED','x','9','x','x','x','x','1',NOW())", [org]).catch(() => {});
    const photo = `ev_${crypto.randomBytes(16).toString("hex")}`; await pool.query("INSERT INTO media_files (id, organization_id, kind, content_type, bytes) VALUES ($1,$2,'EVENT','image/jpeg','\\xffd8ff')", [photo, org]); const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
    const made = await saveOrganiserEvent(org, { title: `Table Night ${run}`, category: "party", starts: `${day}T19:00`, ends: `${day}T23:30`, city: "bengaluru", venueName: "Loft", venueAddress: "12 Church Street, Bengaluru", about: "A long enough text about the night.", photoId: photo, publish: true, extras: { phone: "9876543210", reserve: { on: true, max: 6, seats: 10, note: "We hold it 20 minutes" } }, types: [{ name: "Entry", price: 500, tickets: 50, door: 800 }] }, who);
    const ask = (n: number, people: number, x = {}) => askReserve(made.slug, { name: `Guest ${n === 1 ? "One" : "More"}`, phone: tel(n), age: 25, people, arrive: "20:30", ...x });

    await t.test("the door price reaches the page, the organiser and WhatsApp", async () => { const x = (await getEventExtras(made.id))!; assert.deepEqual(x.walkin, [{ name: "Entry", now: 550, door: 800 }]); assert.equal((await listOrganiserEvents(org))[0]!.types[0]!.door, 800); assert.match(sent.find((e) => e.eid === made.id)!.types![0]!.x!, /₹800 at the door/); assert.equal(sent.find((e) => e.eid === made.id)!.p, 550, "nobody is charged the door price"); });
    await t.test("bad requests are refused", async () => { for (const x of [{ age: 20 }, { phone: "123" }, { name: "<b>" }, { people: 7 }, { people: 0 }, { people: 1.5 }, { arrive: "25:99" }]) assert.ok("error" in (await ask(1, 2, x)), JSON.stringify(x)); assert.ok("error" in (await askReserve("no-such-event", { name: "Guest", phone: tel(1), age: 25, people: 2 }))); });
    let token = "";
    await t.test("a guest reserves, waits, and the organiser hears it", async () => {
      const r = await ask(1, 4); assert.ok("token" in r); token = r.token; assert.equal((await reserveState(token))!.status, "WAITING"); assert.equal((await reserveState(token))!.code, "", "no code before the yes"); assert.ok("error" in (await ask(1, 2)), "one number, one reservation");
      assert.equal(await reserveState(token.slice(0, -1) + (token.endsWith("0") ? "1" : "0")), null, "a guessed key opens nothing"); assert.equal(await reserveState("rv_000000000000.000000000000000000000000"), null);
      const b = await getBell(who.id, "ORG", org, () => true); assert.equal(b.waiting.length, 1); assert.equal(b.items[0]!.kind, "reserve"); const door = await getBell(who.id, "ORG", org, (p) => p === "door"); assert.equal(door.waiting.length, 0); assert.equal(door.items.length, 0, "the door person sees no reservations here"); assert.equal((await getBell(who.id, "ORG", other, () => true)).items.length, 0);
      const n = await latest({ user: { id: who.id, phone: `+91${tel(9)}`, phoneVerifiedAt: "x" }, roles: ["organiser_owner"], assignments: [{ role: "organiser_owner", organizationId: org }] } as unknown as AuthSessionView); assert.equal(n!.kind, "reserve"); assert.equal(n!.answer!.org, org); assert.ok(n!.hold);
    });
    await t.test("only his own organiser may answer, and two taps count once", async () => {
      const id = token.split(".")[0]!; await assert.rejects(decideReserve(other, id, true, "", who), /gone/); const both = await Promise.allSettled([decideReserve(org, id, true, "", who), decideReserve(org, id, true, "", who)]); assert.equal(both.filter((x) => x.status === "fulfilled").length, 1);
      const s = (await reserveState(token))!; assert.equal(s.status, "YES"); assert.match(s.code, /^R[A-Z2-9]{5}$/); const d = await getDoor(org, made.id); assert.equal(d.guests.length, 1); assert.equal(d.guests[0]!.people, 4); assert.match(d.guests[0]!.note, new RegExp(s.code)); assert.equal((await listOrganiserEvents(org))[0]!.reserved.people, 4);
    });
    await t.test("30 people at the same second never get more than the places", async () => { const l = await Promise.all(Array.from({ length: 30 }, (_, i) => askReserve(made.slug, { name: "Guest More", phone: `8${String(parseInt(run, 16) % 1e7).padStart(7, "0")}${String(i).padStart(2, "0")}`, age: 25, people: 1 }))); assert.equal(l.filter((x) => "token" in x).length, 6, "10 places, 4 taken"); assert.match((l.find((x) => "error" in x) as { error: string }).error, /taken/); });
    await t.test("a guest who cancels leaves the door list and gives the place back", async () => { assert.ok(await cancelReserve(token)); assert.equal((await getDoor(org, made.id)).guests.length, 0); assert.equal(await cancelReserve(token), false); await assert.rejects(decideReserve(org, token.split(".")[0]!, true, "", who), /cancelled/); assert.ok("token" in (await ask(2, 4)), "4 places are free again"); });
    await t.test("nobody is thrown out who is inside already", async () => { const w = (await listReservations(org, made.id)).find((r) => r.status === "WAITING" && r.people === 4)!; await decideReserve(org, w.id, true, "", who); const g = (await getDoor(org, made.id)).guests[0]!; assert.ok((await checkIn(org, made.id, g.ref, null, { ...who, name: "Door" })).ok); await assert.rejects(decideReserve(org, w.id, false, "", who), /inside already/); const no = (await listReservations(org, made.id)).find((r) => r.status === "WAITING")!; await decideReserve(org, no.id, false, "We are full", who); assert.equal((await listReservations(org, made.id)).find((r) => r.id === no.id)!.reason, "We are full"); });
    await t.test("the bell: same news once, silence is respected, read stays read", async () => {
      await pool.query("INSERT INTO push_subs (id, user_id, kind, endpoint) VALUES ($1,$2,'USER',$3)", [`ps_${run}`, who.id, `https://fcm.googleapis.com/${run}`]); knocks = 0; assert.ok(await ring(org, "sale", "2 tickets", "", "", `t:${run}`)); assert.equal(await ring(org, "sale", "2 tickets", "", "", `t:${run}`), false); assert.equal(knocks, 1);
      await saveBell(who.id, "ORG", { ...defaults("ORG"), muted: new Date(Date.now() + 36e5).toISOString() }); knocks = 0; await ring(org, "sale", "silent"); assert.equal(knocks, 0); await saveBell(who.id, "ORG", { ...defaults("ORG"), on: { sale: false } }); await ring(org, "sale", "off"); assert.equal(knocks, 0); await ring(org, "money", "money"); assert.equal(knocks, 1);
      const b = await getBell(who.id, "ORG", org, () => true); assert.equal(b.settings.on.sale, false); await seenBell(who.id, "ORG", b.items[0]!.id); await seenBell(who.id, "ORG", 1); assert.equal((await getBell(who.id, "ORG", org, () => true)).seen, b.items[0]!.id);
    });
  } finally { await fresh().catch(() => {}); if (seal === undefined) delete process.env.NIGHTLIFEZ_KYC_KEY; else process.env.NIGHTLIFEZ_KYC_KEY = seal; setPushFetchForTests(null); await pool.query("UPDATE events SET lifecycle_status = 'PAUSED' WHERE title = $1", [`Table Night ${run}`]).catch(() => {}); setShopBridgeForTests(null); process.env.DATABASE_URL = prev; await resetPoolForTests(); }
});
