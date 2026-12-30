/** Organiser marketplace on real PostgreSQL: approval gate, next-day settlement, refunds, bank matching. Runs only with TEST_DATABASE_URL. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { setShopBridgeForTests, type PaidOrder, type ShopEvent } from "../src/lib/marketplace/bridge.ts";
import { cancelOrganiserEvent, publishOrganiserEvents, saveOrganiserEvent } from "../src/lib/marketplace/events.ts";
import { bookingFee, buyerPrice, feeSplit } from "../src/lib/marketplace/fee.ts";
import { confirmMoney, getAdminMoney, getStatement, importBankStatement, markPayoutPaid, markRefundPaid, parseBankStatement, preparePayouts, skippedOrders, syncPaidOrders } from "../src/lib/marketplace/orders.ts";
import { decideOrganiser, openVerification, saveFile, submitVerification } from "../src/lib/marketplace/organisers.ts";
import { createOrganization } from "../src/lib/operationsStore.ts";

const URL_ = process.env.TEST_DATABASE_URL?.trim();
if (URL_ && !["127.0.0.1", "localhost"].includes(new URL(URL_).hostname)) throw new Error("Refusing to run against a non-local database.");

test("booking fee: 10 percent on top, GST inside the fee", () => {
  assert.equal(bookingFee(749), 75); assert.equal(buyerPrice(749), 824); assert.deepEqual(feeSplit(75), { gst: 11.44, net: 63.56 });
  assert.throws(() => bookingFee(99.5));
});
test("bank statements: Indian dates, amounts with commas, credits only, repeated rows", () => {
  const r = parseBankStatement('My Bank\nTxn Date,Narration,Ref No,Debit,Credit\n25/12/2026,"UPI/635900000001/a",1,,"1,648.00"\n25-Dec-26,rent,2,500,\n25-12-2026,CASH,,,"749.00"\n25-12-2026,CASH,,,749\nTotal,,,500,3146\n');
  assert.deepEqual(r.map((x) => [x.date, x.amount]), [["2026-12-25", 1648], ["2026-12-25", 749], ["2026-12-25", 749]]);
  assert.equal(r[0]!.reference, "635900000001"); assert.notEqual(r[1]!.reference, r[2]!.reference);
  assert.throws(() => parseBankStatement("hello\n1,2,3"));
});

test("marketplace on PostgreSQL", { skip: !URL_ ? "Set TEST_DATABASE_URL" : false }, async (t) => {
  const prev = process.env.DATABASE_URL; process.env.DATABASE_URL = URL_;
  await resetPoolForTests(); const pool = getPool()!; await ensureSchemaBootstrapped(pool);
  const run = crypto.randomBytes(3).toString("hex"), owner = { id: `usr-mk-${run}`, email: null, role: "platform_super_admin" }, who = { id: `usr-mo-${run}`, email: null, role: "organiser_owner" };
  for (const u of [owner, who]) await pool.query("INSERT INTO users (id, full_name) VALUES ($1,'Test')", [u.id]);
  let paid: PaidOrder[] = [], shown: ShopEvent[] = [], k = 0;
  setShopBridgeForTests({ list: async () => [], place: async () => ({ error: "x" }), paidSince: async () => paid, publish: async (i) => { shown = i; }, publishCodes: async () => {}, code: async () => ({ error: "x" }), placeAd: async () => ({ error: "x" }), orders: async () => [], redeemCode: async () => null, redeemLogin: async () => null });
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(500)]);
  const day = 864e5, details = (idDocumentId: string) => ({ contactName: "Ravi Kumar", contactPhone: "+91 98123 45678", address: "12, 5th Cross, Indiranagar 560038", pan: "ABCDE1234F", gstin: "", bankHolder: "Ravi", bankAccount: "12345678901", bankAccountAgain: "12345678901", ifsc: "FDRL0001234", noUpi: true, idDocumentId, agree: true });
  const istDay = (d: number) => new Date(d + 330 * 6e4).toISOString().slice(0, 10);
  const starts = new Date(Date.now() + 10 * day).toISOString().slice(0, 16), ends = new Date(Date.now() + 10 * day + 36e5).toISOString().slice(0, 16);
  try {
    const org = (await createOrganization({ name: `Mk ${run}`, legalName: "Mk", contactEmail: "a@b.co", citySlug: "bengaluru" }, who)).id;
    const photo = await saveFile(org, "EVENT", jpg, who);
    const ev = (o = {}) => ({ title: `Night ${run}`, category: "club", starts, ends, venueName: "Loft 38", venueAddress: "100 Feet Road, Indiranagar", about: "Two floors of music all night.", types: [{ name: "Entry pass", price: 700, tickets: 50 }], photoId: photo, publish: true, ...o });
    const order = (tickets: number, o: Partial<PaidOrder> = {}): PaidOrder => { const fee = bookingFee(tickets); return { code: `T${run}${++k}`, name: "Night", when: "Thu 31 Dec, 9 PM", iso: "2026-12-31", place: "Loft", qty: 1, tickets, fee, total: tickets + fee, oid: org, eid: "", buyer: "Anita", age: 26, gender: "Woman", wa: "919900011122", paidAt: Date.now() - day, ...o }; };
    let eid = "";
    const match = async (o: PaidOrder) => confirmMoney(o.code, String(700000000000 + parseInt(run, 16) * 100 + k), owner);

    await t.test("nobody sells before approval; new bank details stop settlements, not sales", async () => {
      await assert.rejects(saveOrganiserEvent(org, ev(), who), /waiting for approval/);
      await assert.rejects(decideOrganiser(org, "APPROVE", "", owner), /not sent the ID/);
      const id = await saveFile(org, "ID", jpg, who);
      await submitVerification(org, details(id), who); await decideOrganiser(org, "APPROVE", "", owner);
      eid = (await saveOrganiserEvent(org, ev(), who)).id;
      assert.deepEqual(shown.filter((x) => x.oid === org).map((x) => [x.p, x.tp, x.cap]), [[770, 700, 50]]);
      await submitVerification(org, { ...details(id), bankAccount: "99999999999", bankAccountAgain: "99999999999" }, who); await publishOrganiserEvents();
      assert.equal(shown.filter((x) => x.oid === org).length, 1);
      await decideOrganiser(org, "APPROVE", "", owner); await publishOrganiserEvents(); assert.equal(shown.filter((x) => x.oid === org).length, 1);
      assert.equal((await openVerification(org, owner))!.bankAccount, "99999999999");
    });
    await t.test("another organiser cannot change or cancel this event", async () => {
      const o2 = (await createOrganization({ name: `Other ${run}`, legalName: "Other", contactEmail: "a@b.co", citySlug: "bengaluru" }, who)).id;
      await assert.rejects(cancelOrganiserEvent(o2, eid, "because I can", who), /not found/);
      await assert.rejects(saveOrganiserEvent(o2, ev({ id: eid, publish: false }), who), /photo|not found/);
    });
    await t.test("an order whose ticket and fee do not add up is never booked", async () => {
      paid = [{ ...order(700), fee: 1 }]; assert.equal(await syncPaidOrders(), 0); assert.match(skippedOrders().join(), /do not add up/); paid = [];
    });
    await t.test("settles once, only matched sales of earlier days, even when pressed many times at once", async () => {
      const a = order(700), b = order(1400, { qty: 2 }), today = order(700, { paidAt: Date.now() }), unmatched = order(500), testOrder = order(700, { test: true });
      paid = [a, b, today, unmatched, testOrder]; await syncPaidOrders(); assert.equal(await syncPaidOrders(), 0);
      k = 1; await match(a); k = 2; await match(b); k = 3; await match(today); k = 20;
      await assert.rejects(confirmMoney(unmatched.code, String(700000000000 + parseInt(run, 16) * 100 + 1), owner), /already used/);
      const r = (await Promise.allSettled(Array.from({ length: 8 }, () => preparePayouts(owner)))).flatMap((x) => (x.status === "fulfilled" ? x.value.made : [])).filter((x) => x.organizationId === org);
      assert.deepEqual(r.map((x) => x.amount), [2100]);
    });
    await t.test("a refund undoes an unpaid settlement, and a paid one is taken from the next", async () => {
      const first = (await getStatement(org)).payouts[0]!;
      const { marked, undone } = await (await import("../src/lib/marketplace/orders.ts")).markRefundDue([paid[0]!.code], "wrong date", owner);
      assert.deepEqual([marked, undone], [1, 1]); assert.equal((await getStatement(org)).payouts.length, 0);
      const p = (await preparePayouts(owner)).made.find((x) => x.organizationId === org)!; assert.equal(p.amount, 1400); assert.notEqual(p.id, first.id);
      await markPayoutPaid(p.id, `NEFT${run}00001`, owner); await assert.rejects(markPayoutPaid(p.id, `NEFT${run}00002`, owner), /already marked/);
      await (await import("../src/lib/marketplace/orders.ts")).markRefundDue([paid[1]!.code], "event moved", owner);
      assert.equal((await getStatement(org)).totals.owes, 1400);
      const c = order(2000); paid = [...paid, c]; await syncPaidOrders(); k = 30; await match(c);
      const n = (await preparePayouts(owner)).made.find((x) => x.organizationId === org)!; assert.equal(n.amount, 600);
      await markPayoutPaid(n.id, `NEFT${run}00003`, owner); assert.equal((await getStatement(org)).totals.owes, 0);
      await markRefundPaid(paid[1]!.code, `RFND${run}0001`, owner); await assert.rejects(markRefundPaid(paid[1]!.code, `RFND${run}0002`, owner));
      const all = await getStatement(org); assert.equal(all.totals.paidOut, 2000);
      // everything he was paid = every matched ticket he keeps: 2000
    });
    await t.test("a suspended organiser is not settled and does not sell", async () => {
      const d = order(900); paid = [...paid, d]; await syncPaidOrders(); k = 40; await match(d);
      await decideOrganiser(org, "SUSPEND", "complaints from buyers", owner); await publishOrganiserEvents();
      assert.equal(shown.filter((x) => x.oid === org).length, 0); assert.equal((await preparePayouts(owner)).made.filter((x) => x.organizationId === org).length, 0);
    });
    await t.test("bank statement matches one credit to one order and never twice", async () => {
      const amt = 5000 + parseInt(run.slice(0, 3), 16), x = order(amt, { paidAt: Date.now() }), y = order(amt, { paidAt: Date.now() }); paid = [x, y]; await syncPaidOrders();
      const u = String(800000000000 + parseInt(run, 16) * 10), csv = `Date,Details,Credit\n${istDay(Date.now())},UPI ${u},${x.total}\n`;
      assert.equal((await importBankStatement(csv, owner)).matched, 1); assert.equal((await importBankStatement(csv, owner)).matched, 0);
      const m = await getAdminMoney(owner); assert.equal(m.orders.filter((o) => [x.code, y.code].includes(o.code) && o.stage === "CHECKING").length, 1);
    });
  } finally {
    setShopBridgeForTests(null); process.env.DATABASE_URL = prev; if (prev === undefined) delete process.env.DATABASE_URL; await resetPoolForTests();
  }
});
