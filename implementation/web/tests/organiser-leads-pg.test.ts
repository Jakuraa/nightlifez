/** Organiser leads, UPI ID and organiser steps on real PostgreSQL. Runs only with TEST_DATABASE_URL. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { getSettlement } from "../src/lib/marketplace/accounts.ts";
import { setShopBridgeForTests, type PaidOrder } from "../src/lib/marketplace/bridge.ts";
import { saveContact as book } from "../src/lib/marketplace/contacts.ts";
import { bookingFee } from "../src/lib/marketplace/fee.ts";
import { leadPhone, leadStory, listLeads, noteStep, organiserBehaviour, saveLead, saveSheet, sendToSheet, sheetRows, sheetState } from "../src/lib/marketplace/leads.ts";
import { askForMoney, confirmMoney, getAdminMoney, markPayoutPaid, syncPaidOrders } from "../src/lib/marketplace/orders.ts";
import { decideOrganiser, openVerification, saveFile, saveUpi, submitVerification, upiShown } from "../src/lib/marketplace/organisers.ts";
import { createOrganization } from "../src/lib/operationsStore.ts";

const URL_ = process.env.TEST_DATABASE_URL?.trim();
if (URL_ && !["127.0.0.1", "localhost"].includes(new URL(URL_).hostname)) throw new Error("Refusing to run against a non-local database.");
test("numbers have one spelling, a UPI ID is never shown whole", () => {
  for (const x of ["9812345678", "+91 98123 45678", "09812345678", "919812345678"]) assert.equal(leadPhone(x), "919812345678");
  assert.equal(upiShown("ravikumar@okicici"), "ra•••@okicici"); assert.equal(upiShown(""), null);
});
test("organiser leads on PostgreSQL", { skip: !URL_ ? "Set TEST_DATABASE_URL" : false }, async (t) => {
  const prev = process.env.DATABASE_URL, realFetch = globalThis.fetch; process.env.DATABASE_URL = URL_; await resetPoolForTests(); const pool = getPool()!; await ensureSchemaBootstrapped(pool);
  const run = crypto.randomBytes(3).toString("hex"), num = () => `9${String(crypto.randomInt(1e9)).padStart(9, "0")}`, mine = num(), staff = num(), chat = num(), hand = num();
  const boss = { id: `usr-lb-${run}`, email: null, role: "platform_super_admin" }, who = { id: `usr-lo-${run}`, email: null, role: "organiser_owner" };
  await pool.query("INSERT INTO users (id, full_name) VALUES ($1,'Boss')", [boss.id]); await pool.query("INSERT INTO users (id, full_name, phone) VALUES ($1,'Ravi',$2)", [who.id, `+91${mine}`]);
  let paid: PaidOrder[] = [];
  setShopBridgeForTests({ list: async () => [], place: async () => ({ error: "x" }), paidSince: async () => paid, publish: async () => {}, publishCodes: async () => {}, code: async () => ({ error: "x" }), placeAd: async () => ({ error: "x" }), orders: async () => [], redeemCode: async () => null, redeemLogin: async () => null });
  const lead = async (p: string) => (await listLeads()).find((l) => l.phone === `91${p}`);
  const details = (idDocumentId: string, x = {}) => ({ contactName: "Ravi Kumar", contactPhone: "9812345678", address: "12, 5th Cross, Indiranagar 560038", pan: "ABCDE1234F", gstin: "", bankHolder: "Ravi", bankAccount: "12345678901", bankAccountAgain: "12345678901", ifsc: "FDRL0001234", idDocumentId, agree: true, ...x });
  try {
    let org = "", file = "";
    await t.test("the step follows the account, staff are not leads", async () => {
      await book(`91${mine}`, "ORGANISER", "", "Login"); await book(chat, "ORGANISER", "Chat person", "WhatsApp chat"); await book(`91${staff}`, "ORGANISER", "", "Login");
      assert.equal((await lead(mine))!.step, 1); assert.equal((await lead(chat))!.step, 0); assert.equal((await lead(chat))!.status, "NOT_SPOKEN");
      org = (await createOrganization({ name: `Lead ${run}`, legalName: "Lead", contactEmail: "a@b.co", citySlug: "bengaluru" }, who)).id;
      await pool.query("INSERT INTO organiser_team (id, organization_id, phone, name, role, created_by) VALUES ($1,$2,$3,'Door','DOOR','x')", [`tm-${run}`, org, `+91${staff}`]);
      assert.equal(await lead(staff), undefined); assert.equal((await lead(mine))!.step, 2); assert.equal((await lead(mine))!.brand, `Lead ${run}`);
    });
    await t.test("UPI ID: asked for, checked, stored encrypted", async () => {
      file = await saveFile(org, "ID", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(300)]), who);
      await assert.rejects(submitVerification(org, details(file), who), /type your UPI ID/); await assert.rejects(submitVerification(org, details(file, { upiId: "ravi.okicici" }), who), /does not look right/);
      await submitVerification(org, details(file, { upiId: " Ravi.K@OkIcici " }), who); assert.equal((await openVerification(org, boss))!.upiId, "ravi.k@okicici");
      const raw = (await pool.query("SELECT * FROM organiser_verifications WHERE organization_id = $1", [org])).rows[0]; assert.equal(raw.upi_shown, "ra•••@okicici"); assert.ok(!JSON.stringify(raw).includes("ravi.k@")); assert.equal((await lead(mine))!.step, 4);
      await decideOrganiser(org, "APPROVE", "", boss); assert.equal((await lead(mine))!.step, 5);
    });
    await t.test("a new UPI ID stops the payment until it is approved; the settlement says where the money went", async () => {
      const o: PaidOrder = { code: `L${run}1`, name: "Night", when: "Thu 31 Dec, 9 PM", iso: "2026-12-31", place: "Loft", qty: 1, tickets: 800, fee: bookingFee(800), total: 800 + bookingFee(800), oid: org, buyer: "Anita", age: 26, gender: "Woman", wa: "919900011122", paidAt: Date.now() - 864e5 };
      paid = [o]; await syncPaidOrders(); paid = []; assert.equal((await lead(mine))!.step, 7); await confirmMoney(o.code, String(700000000000 + parseInt(run, 16)), boss); await askForMoney(org, who);
      let m = await getAdminMoney(boss); const p = m.payouts.find((x) => x.organizationId === org)!; assert.equal(m.bank[org]!.upi, "ravi.k@okicici");
      await saveUpi(org, "other@ybl", who); m = await getAdminMoney(boss); assert.equal(m.bank[org], undefined); await assert.rejects(markPayoutPaid(p.id, `UPI${run}0000001`, boss, "UPI"), /new/);
      assert.equal((await openVerification(org, boss))!.bankAccount, "12345678901"); await decideOrganiser(org, "APPROVE", "", boss); await saveUpi(org, "other@ybl", who); assert.ok((await getAdminMoney(boss)).bank[org], "the same UPI ID again needs no new check");
      await saveUpi(org, "", who); await decideOrganiser(org, "APPROVE", "", boss); await assert.rejects(markPayoutPaid(p.id, `UPI${run}0000001`, boss, "UPI"), /no UPI ID/);
      await saveUpi(org, "other@ybl", who); await decideOrganiser(org, "APPROVE", "", boss); await markPayoutPaid(p.id, `UPI${run}0000001`, boss, "UPI"); assert.equal((await getSettlement(org, p.id))!.upi, "ot•••@ybl");
    });
    await t.test("the owner's status, note, day and calls stay", async () => {
      await saveLead({ phone: chat, status: "PENDING", note: "Wants to think", nextOn: "2026-12-29", name: "Asha", city: "Kochi", called: true }, boss); await saveLead({ phone: `91${chat}`, status: "CONVERTED", note: "Yes", name: "Asha", city: "Kochi" }, boss);
      const l = (await lead(chat))!; assert.deepEqual([l.status, l.note, l.nextOn, l.calls, l.name, l.city], ["CONVERTED", "Yes", "", 1, "Asha", "Kochi"]); assert.ok(l.calledAt);
      await saveLead({ phone: hand, name: "By hand", status: "NOT_SPOKEN", add: true }, boss); assert.equal((await lead(hand))!.source, "Added by hand"); await assert.rejects(saveLead({ phone: `0${hand}`, add: true }, boss), /already/);
      await assert.rejects(saveLead({ phone: "123", status: "PENDING" }, boss), /mobile/); await assert.rejects(saveLead({ phone: chat, status: "MAYBE" }, boss), /status/); await assert.rejects(saveLead({ phone: chat, status: "PENDING", nextOn: "2026-02-30" }, boss), /day/);
    });
    await t.test("steps of organisers: kept per person, long numbers never", async () => {
      await noteStep(null, who.id, "did", "Create brand"); await noteStep(org, who.id, "open", "Money"); await noteStep(org, who.id, "error", "Send details: 12345678901 is wrong");
      const s = await leadStory(mine); assert.deepEqual(s.map((x) => x.kind), ["error", "open", "did"]); assert.ok(!s[0]!.what.includes("123456")); assert.equal((await leadStory(chat)).length, 0);
      const b = await organiserBehaviour("today", await listLeads()); assert.ok(b.active >= 1); assert.ok(b.opens.some((x) => x.name === "Money")); assert.ok(b.reached[0]!.people >= b.reached[7]!.people);
    });
    await t.test("Google Sheet: whole list, only on a change, a fault is told", async () => {
      await assert.rejects(saveSheet("https://evil.example/exec", boss), /web app link/); assert.equal(await sendToSheet(), "off");
      const url = `https://script.google.com/macros/s/${"A".repeat(40)}/exec`, sent: { key: string; rows: string[][] }[] = []; let answer = '{"ok":true}'; await saveSheet(url, boss);
      globalThis.fetch = (async (u: string, o: RequestInit) => { assert.equal(u, url); sent.push(JSON.parse(String(o.body))); return new Response(answer); }) as typeof fetch;
      assert.equal(await sendToSheet(), "ok"); assert.equal(await sendToSheet(), "same"); assert.equal(sent.length, 1); assert.equal(sent[0]!.key, (await sheetState()).key); assert.equal(sent[0]!.rows.find((r) => r[0] === `91${chat}`)![4], "Converted");
      await saveLead({ phone: chat, status: "PENDING", note: "=IMPORTXML(1)" }, boss); answer = "<html>log in</html>"; assert.equal(await sendToSheet(), "error"); assert.match((await sheetState()).error, /Anyone/); answer = '{"ok":true}'; assert.equal(await sendToSheet(), "ok"); assert.equal((await sheetState()).error, "");
      assert.equal(sheetRows([(await lead(chat))!])[0]![6], "'=IMPORTXML(1)"); await saveSheet("", boss);
    });
  } finally {
    globalThis.fetch = realFetch; setShopBridgeForTests(null); process.env.DATABASE_URL = prev; if (prev === undefined) delete process.env.DATABASE_URL; await resetPoolForTests();
  }
});
