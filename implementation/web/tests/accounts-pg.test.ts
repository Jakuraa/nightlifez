/** The accounts on real PostgreSQL. Random sales, refunds, ads and settlements; after every step both books must add up. Runs only with TEST_DATABASE_URL. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { asRange, getAccounts, getOwnerAccounts, getSettlement, removeEntry, saveEntry } from "../src/lib/marketplace/accounts.ts";
import { setShopBridgeForTests, type PaidOrder } from "../src/lib/marketplace/bridge.ts";
import { HOUSE_ORG_ID } from "../src/lib/marketplace/config.ts";
import { bookingFee } from "../src/lib/marketplace/fee.ts";
import { askForMoney, confirmMoney, getAdminMoney, getStatement, markNotReceived, markPayoutPaid, markRefundDue, markRefundPaid, preparePayouts, settleRequests, skippedOrders, syncPaidOrders } from "../src/lib/marketplace/orders.ts";
import { checkBrandName, decideOrganiser, saveContact, saveFile, submitVerification } from "../src/lib/marketplace/organisers.ts";
import { createOrganization } from "../src/lib/operationsStore.ts";

const URL_ = process.env.TEST_DATABASE_URL?.trim();
if (URL_ && !["127.0.0.1", "localhost"].includes(new URL(URL_).hostname)) throw new Error("Refusing to run against a non-local database.");
test("days are Indian days, wrong ones fall back", () => {
  assert.deepEqual(asRange("2026-02-30", "x").from.slice(8), "01"); assert.deepEqual(asRange("2026-12-05", "2026-12-01"), { from: "2026-12-01", to: "2026-12-05" });
});
test("accounts on PostgreSQL", { skip: !URL_ ? "Set TEST_DATABASE_URL" : false }, async (t) => {
  const prev = process.env.DATABASE_URL; process.env.DATABASE_URL = URL_; await resetPoolForTests(); const pool = getPool()!; await ensureSchemaBootstrapped(pool);
  const run = crypto.randomBytes(3).toString("hex"), owner = { id: `usr-ak-${run}`, email: null, role: "platform_super_admin" }, who = { id: `usr-ao-${run}`, email: null, role: "organiser_owner" };
  for (const u of [owner, who]) await pool.query("INSERT INTO users (id, full_name) VALUES ($1,'Test')", [u.id]);
  let paid: PaidOrder[] = [], k = 0, utr = 0; const DAY = 864e5, ref = () => String(100000000000 + parseInt(run, 16) * 1000 + ++utr), neft = () => `NEFT${run.toUpperCase()}${String(++utr).padStart(6, "0")}`;
  setShopBridgeForTests({ list: async () => [], place: async () => ({ error: "x" }), paidSince: async () => paid, publish: async () => {}, publishCodes: async () => {}, code: async () => ({ error: "x" }), placeAd: async () => ({ error: "x" }), orders: async () => [], redeemCode: async () => null, redeemLogin: async () => null });
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(500)]);
  const details = (idDocumentId: string, bank = "12345678901") => ({ contactName: "Ravi Kumar", contactPhone: "9812345678", address: "12, 5th Cross, Indiranagar 560038", pan: "ABCDE1234F", gstin: "", bankHolder: "Ravi", bankAccount: bank, bankAccountAgain: bank, ifsc: "FDRL0001234", upiId: "Ravi@okicici", idDocumentId, agree: true });
  const make = async (n: string) => { const id = (await createOrganization({ name: `${n} ${run}`, legalName: n, contactEmail: "a@b.co", citySlug: "bengaluru" }, who)).id, f = await saveFile(id, "ID", jpg, who); await submitVerification(id, details(f), who); await decideOrganiser(id, "APPROVE", "", owner); return { id, f }; };
  const order = (oid: string | null, tickets: number, o: Partial<PaidOrder> = {}): PaidOrder => { const fee = oid ? bookingFee(tickets) : 0; return { code: `A${run}${++k}`, name: `Night ${k % 3}`, when: "Thu 31 Dec, 9 PM", iso: "2026-12-31", place: "Loft", qty: 1, tickets, fee, total: tickets + fee, ...(oid ? { oid } : {}), buyer: "Anita", age: 26, gender: "Woman", wa: "919900011122", paidAt: Date.now() - DAY, ...o }; };
  const all = { from: "2020-01-01", to: asRange(null, null).to }, add = async (...l: PaidOrder[]) => { paid = l; await syncPaidOrders(); paid = []; };
  /** the two books, the two old screens and the raw tables have to say the same */
  const check = async (orgs: string[], step: string) => {
    const o = await getOwnerAccounts(all.from, all.to), m = await getAdminMoney(owner); assert.ok(o.now.balanced, `${step}: owner's book ${JSON.stringify(o.now)}`); assert.ok(o.now.free >= 0 && o.now.free <= Math.max(0, o.now.bank - o.now.refunds) + 0.01, `${step}: he can never take more than what is free ${JSON.stringify(o.now)}`); assert.equal(o.period.fees, m.fees.total, `${step}: fees`);
    for (const id of orgs) {
      const a = await getAccounts(id, all.from, all.to), s = await getStatement(id), last = a.lines.at(-1)?.balance ?? 0, adj = (await pool.query("SELECT COALESCE(SUM(a.amount_inr),0)::int AS n FROM organiser_adjustments a LEFT JOIN market_payouts p ON p.id = a.payout_id WHERE a.organization_id = $1 AND (p.id IS NULL OR p.status <> 'PAID')", [id])).rows[0].n as number;
      assert.equal(a.closing, last); assert.equal(a.closing, a.totals.sales - a.totals.refunds - a.totals.ads + a.totals.back - a.totals.settled, `${step}: sheet`);
      assert.equal(a.closing, s.totals.toCome - s.totals.owes + adj, `${step}: his balance and his money page`); assert.equal(a.totals.settled, s.totals.paidOut, step);
      assert.equal(a.closing, o.organisers.find((x) => x.id === id)?.owed ?? 0, `${step}: owner sees the same balance`); assert.equal(a.totals.tickets, s.totals.passes, `${step}: tickets`);
      assert.equal(a.events.reduce((x, e) => x + e.sales - e.refunds, 0), a.totals.sales - a.totals.refunds, `${step}: events`);
    }
  };
  try {
    const A = await make("Acc"), B = await make("Bcc"), orgs = [A.id, B.id];
    await t.test("one broken order never stops the others", async () => {
      await add({ ...order(A.id, 700), fee: 1 }, { ...order("org_nobody", 500) }, order(A.id, 700)); assert.equal(skippedOrders().length, 2); assert.equal((await getStatement(A.id)).totals.sold, 700); await check(orgs, "broken");
    });
    await t.test("new bank details: the ready settlement hides the account and cannot be paid before approval", async () => {
      const x = order(B.id, 900); await add(x); await confirmMoney(x.code, ref(), owner); await askForMoney(B.id, who);
      let m = await getAdminMoney(owner); const p = m.payouts.find((q) => q.organizationId === B.id && q.status === "READY")!; assert.equal(m.bank[B.id]!.account, "12345678901");
      await submitVerification(B.id, details(B.f, "66666666666"), who); m = await getAdminMoney(owner); assert.equal(m.bank[B.id], undefined); await assert.rejects(markPayoutPaid(p.id, neft(), owner), /bank details are new/);
      await decideOrganiser(B.id, "APPROVE", "", owner); await markPayoutPaid(p.id, neft(), owner); assert.equal((await getSettlement(B.id, p.id))!.account4, "6666"); assert.equal(await getSettlement(A.id, p.id), null); await check(orgs, "bank");
    });
    await t.test("money that never came: the order leaves the accounts and no longer blocks the settlement", async () => {
      const x = order(A.id, 400), y = order(A.id, 300); await add(x, y); await confirmMoney(x.code, ref(), owner); const first = (await getStatement(A.id)).orders.find((q) => q.stage === "CHECKING" && q.code !== y.code)!; await confirmMoney(first.code, ref(), owner);
      await askForMoney(A.id, who); assert.equal((await getStatement(A.id)).payouts.filter((q) => q.status === "READY").length, 0); await markNotReceived(y.code, owner); await settleRequests(owner);
      const p = (await getStatement(A.id)).payouts.find((q) => q.status === "READY")!; assert.equal(p.amount, 1100); await assert.rejects(markNotReceived(x.code, owner), /matched/); await markPayoutPaid(p.id, neft(), owner); await check(orgs, "void");
      await confirmMoney(y.code, ref(), owner); assert.equal((await getAccounts(A.id, all.from, all.to)).closing, 300); await check(orgs, "came after all");
    });
    await t.test("a request with nothing left closes, so he can ask again", async () => {
      await askForMoney(A.id, who); const p = (await getStatement(A.id)).payouts.find((q) => q.status === "READY")!, code = (await getSettlement(A.id, p.id))!.orders[0]!.code; await markRefundDue([code], "buyer is ill", owner); await settleRequests(owner);
      assert.equal((await getStatement(A.id)).ask!.open, null); await check(orgs, "closed"); const z = order(A.id, 200); await add(z); await askForMoney(A.id, who); await confirmMoney(z.code, ref(), owner); await settleRequests(owner);
      const q = (await getStatement(A.id)).payouts.find((v) => v.status === "READY")!; assert.equal(q.amount, 200); await markPayoutPaid(q.id, neft(), owner); await check(orgs, "asked again");
    });
    await t.test("ticket-only refund keeps our fee, a full one gives it back", async () => {
      const f0 = (await getOwnerAccounts(all.from, all.to)).period.fees, x = order(A.id, 1000), y = order(A.id, 1000); await add(x, y); for (const o of [x, y]) await confirmMoney(o.code, ref(), owner);
      await markRefundDue([x.code], "changed plans", owner, true); await markRefundDue([y.code], "cancelled", owner); const m = await getAdminMoney(owner); assert.equal(m.orders.find((o) => o.code === x.code)!.refund, 1000); assert.equal(m.orders.find((o) => o.code === y.code)!.refund, 1100);
      assert.equal((await getOwnerAccounts(all.from, all.to)).period.fees, f0 + 100); await assert.rejects(markRefundDue([x.code], "again", owner), /already/); await check(orgs, "refund kinds"); await markRefundPaid(x.code, neft(), owner); await check(orgs, "refund sent");
    });
    await t.test("300 random steps, both books add up after every one", async () => {
      let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n, pick = <T,>(l: T[]) => l[rnd(l.length)]; let done: Record<string, number> = {};
      const did = (s: string) => { done[s] = (done[s] ?? 0) + 1; };
      for (let i = 0; i < 300; i++) {
        const id = pick(orgs)!, st = await getStatement(id), r = rnd(11); let what = "none";
        try {
          if (r < 3) { what = "sale"; const own = rnd(6) === 0; await add(order(own ? null : id, 50 + rnd(3000), { paidAt: Date.now() - rnd(40) * DAY - 3e6 })); }
          else if (r === 3) { what = "bank"; const o = pick((await getAdminMoney(owner)).orders.filter((x) => x.stage === "CHECKING")); if (o) await confirmMoney(o.code, ref(), owner); }
          else if (r === 4) { what = "ask"; await askForMoney(id, who); }
          else if (r === 5) { what = "pay"; const p = pick(st.payouts.filter((x) => x.status === "READY")); if (p) await markPayoutPaid(p.id, neft(), owner); }
          else if (r === 6) { what = "refund"; const o = pick((await getAdminMoney(owner)).orders.filter((x) => ["CHECKING", "MATCHED", "READY", "PAID"].includes(x.stage))); if (o) await markRefundDue([o.code], "random", owner, rnd(2) === 0); }
          else if (r === 7) { what = "refunded"; const o = pick((await getAdminMoney(owner)).orders.filter((x) => x.stage === "REFUND DUE")); if (o) await markRefundPaid(o.code, neft(), owner); }
          else if (r === 8) { what = "ad"; await pool.query("INSERT INTO organiser_adjustments (id, organization_id, amount_inr, reason, ref) VALUES ($1,$2,$3,'Instagram ad',$1)", [`adj_${run}${i}`, id, rnd(3) ? -(100 + rnd(400)) : 100 + rnd(200)]); }
          else if (r === 9) { what = "prepare"; await preparePayouts(owner); }
          else { what = "void"; const o = pick(st.orders.filter((x) => x.stage === "CHECKING")); if (o && rnd(3) === 0) await markNotReceived(o.code, owner); await settleRequests(owner); }
          did(what);
        } catch (e) { const m = (e as Error).message; assert.match(m, /nothing to ask|already asked|refunded already/i, `${what}: ${m}`); did(`${what}, refused`); }
        await check(orgs, `step ${i} ${what}`);
      }
      const now = await getOwnerAccounts(all.from, all.to); assert.ok(done.pay! > 5 && done.refunded! > 5, JSON.stringify(done));
      // months cut anywhere join without a gap
      for (const id of orgs) { const cut = new Date(Date.now() - 12 * DAY).toISOString().slice(0, 10), next = new Date(Date.parse(cut) + DAY).toISOString().slice(0, 10), x = await getAccounts(id, all.from, cut), y = await getAccounts(id, next, all.to), z = await getAccounts(id, all.from, all.to); assert.equal(x.closing, y.opening); assert.equal(y.closing, z.closing); assert.equal(x.totals.sales + y.totals.sales, z.totals.sales); }
      await saveEntry(HOUSE_ORG_ID, { kind: "DRAW", category: "Commission", amount: 100, day: all.to }, owner); const after = await getOwnerAccounts(all.from, all.to); assert.equal(Math.round(now.now.mine * 100 - after.now.mine * 100), 10000); assert.ok(after.now.balanced);
      await removeEntry(HOUSE_ORG_ID, after.draws[0]!.id, owner);
    });
    await t.test("his own costs: profit per event, only his book", async () => {
      await saveEntry(A.id, { kind: "COST", category: "Venue", amount: 5000, day: all.to, what: "Hall" }, who); await saveEntry(A.id, { kind: "INCOME", category: "Sponsor", amount: 800, day: all.to }, who); const a = await getAccounts(A.id, all.from, all.to);
      assert.equal(a.totals.costs, 5000); assert.equal(a.totals.income, 800); assert.equal(a.totals.profit, a.totals.sales - a.totals.refunds + 800 - 5000 - a.totals.adCosts); const c0 = a.closing;
      await assert.rejects(removeEntry(B.id, a.entries[0]!.id, who), /not in your book/); await assert.rejects(saveEntry(A.id, { kind: "DRAW", category: "Commission", amount: 1, day: all.to }, who), /choose the kind/);
      for (const bad of [{ amount: 1.5 }, { amount: -5 }, { amount: 0 }, { day: "2999-01-01" }, { category: "x" }, { eventId: "evt_x" }]) await assert.rejects(saveEntry(A.id, { kind: "COST", category: "Venue", amount: 10, day: all.to, ...bad }, who));
      assert.equal((await getAccounts(A.id, all.from, all.to)).closing, c0); await check(orgs, "costs");
    });
    await t.test("names and contact", async () => {
      for (const n of ["NIGHTLIFEZ", "Night Lifez", "N1ghtl1fez Events", "nightlifes", "NIGHT-LIFEZ official"]) await assert.rejects(checkBrandName(n), /our own name/, n); for (const n of ["Neon Tribe", "Nightlife Kings", "Friday Nights"]) await checkBrandName(n);
      await assert.rejects(checkBrandName(`acc ${run}`), /already uses/); await saveContact(A.id, { contactPhone: "98765 43210", address: "99, New Street, Chennai 600001", socialLink: "" }, who); assert.equal((await pool.query("SELECT status FROM organiser_verifications WHERE organization_id = $1", [A.id])).rows[0].status, "APPROVED");
      await assert.rejects(saveContact(A.id, { contactPhone: "123", address: "x" }, who));
    });
  } finally { setShopBridgeForTests(null); if (prev === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prev; await resetPoolForTests(); }
});
