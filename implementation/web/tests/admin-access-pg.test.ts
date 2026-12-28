import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, test } from "node:test";
import { cleanGrants, masked, TABS, TEMPLATES } from "../src/lib/admin/powers.ts";

const url = process.env.TEST_DATABASE_URL, pg = { skip: url ? false : "TEST_DATABASE_URL is not set" } as const;
test("templates: read only changes nothing, and only the full one changes the team", () => {
  const ro = TEMPLATES.find((t) => t.id === "readonly")!; for (const t of TABS) assert.equal(ro.can[t], "r"); assert.equal(ro.papers || ro.phones, false);
  for (const t of TEMPLATES) assert.equal(cleanGrants(t.can).team === "w", false);
});
test("grants: unknown pages and levels are dropped, home is always open", () => {
  assert.deepEqual(cleanGrants({ money: "w", team: "w", evil: "w", orders: "w", ads: "x", customers: 1 }), { home: "r", money: "w", orders: "r", team: "r" });
  assert.deepEqual(cleanGrants(null), { home: "r" }); assert.deepEqual(cleanGrants(JSON.parse('{"__proto__":{"money":"w"},"constructor":"w"}')), { home: "r" });
});
test("phone numbers and mail addresses are hidden, prices, dates and codes stay", () => {
  const m = masked({ phone: "+919845012345", wa: 919845012345, text: "call 98450 12345 or +91-98450-12345, mail a.b@c.com", list: ["919845012345"], total: 1760, code: "NZABCDE", at: "2026-12-28T10:00:00.000Z", utr: "634512345678", "919845012345": 1 });
  const s = JSON.stringify(m); assert.ok(!/98450/.test(s), s); assert.ok(!s.includes("a.b@c.com")); assert.equal(m.total, 1760); assert.equal(m.code, "NZABCDE"); assert.equal(m.at, "2026-12-28T10:00:00.000Z"); assert.equal(m.utr, "634512345678");
});

const mod = { people: null as unknown as typeof import("../src/lib/admin/people.ts"), push: null as unknown as typeof import("../src/lib/marketplace/push.ts"), rep: null as unknown as typeof import("../src/lib/marketplace/reports.ts"), auth: null as unknown as typeof import("../src/lib/authStore.ts"), org: null as unknown as typeof import("../src/lib/marketplace/organisers.ts"), tech: null as unknown as typeof import("../src/lib/admin/tech.ts") };
const run = crypto.randomUUID().slice(0, 6), id = (s: string) => `t_${run}_${s}`, phone = (n: number) => `+9197${String(parseInt(run, 16) % 1e6).padStart(6, "0")}${String(n).padStart(2, "0")}`, boss = { actor: { id: id("boss"), email: null, role: "platform_super_admin" }, main: true };
const view = (uid: string, ph: string, proven = true, roles: string[] = []) => ({ user: { id: uid, phone: ph, phoneVerifiedAt: proven ? new Date().toISOString() : null, status: "ACTIVE", fullName: "T", email: null }, assignments: roles.map((role) => ({ id: "x", userId: uid, role, organizationId: null, venueSlug: null, eventId: null })), roles }) as never;
before(async () => {
  if (!url) return; process.env.DATABASE_URL = url; process.env.NIGHTLIFEZ_KYC_KEY ??= "test-only-placeholder-kyc-key-32-bytes!";
  mod.people = await import("../src/lib/admin/people.ts"); mod.push = await import("../src/lib/marketplace/push.ts"); mod.rep = await import("../src/lib/marketplace/reports.ts"); mod.auth = await import("../src/lib/authStore.ts"); mod.org = await import("../src/lib/marketplace/organisers.ts"); mod.tech = await import("../src/lib/admin/tech.ts");
  const p = await mod.org.db(); for (const [n, i] of [["boss", 1], ["a", 2], ["g", 3]] as const) await p.query("INSERT INTO users (id, full_name, phone, phone_verified_at) VALUES ($1,$2,$3,NOW())", [id(n), n, phone(i)]);
});
after(async () => { if (!url) return; const p = await mod.org.db(); await p.query("DELETE FROM reports WHERE user_id LIKE $1 OR body LIKE $2", [`t_${run}%`, `%${run}%`]); await p.query("DELETE FROM admin_access WHERE created_by = $1", [id("boss")]); await p.query("DELETE FROM users WHERE id LIKE $1", [`t_${run}%`]); await (await import("../src/lib/db.ts")).getPool()?.end().catch(() => {}); });

test("access works at once, ends at once, and only for a proven number", pg, async () => {
  const { savePerson, accessOf, setPerson } = mod.people, a = view(id("a"), phone(2)); assert.equal(await accessOf(a), null);
  const pid = await savePerson({ name: "Anna", phone: phone(2), template: "support" }, boss); const x = await accessOf(a); assert.equal(x?.can.reports, "w"); assert.equal(x?.can.money, undefined); assert.equal(x?.papers, false);
  assert.equal(await accessOf(view(id("a"), phone(2), false)), null);
  await setPerson(pid, "off", boss); assert.equal(await accessOf(a), null); await setPerson(pid, "on", boss); assert.ok(await accessOf(a));
  await savePerson({ name: "Anna", phone: phone(2), template: "custom", can: { money: "w" }, days: 1 }, boss); const y = await accessOf(a); assert.deepEqual(y?.can, { home: "r", money: "w" });
  await (await mod.org.db()).query("UPDATE admin_access SET until_at = NOW() - INTERVAL '1 second' WHERE id = $1", [pid]); assert.equal(await accessOf(a), null);
  await assert.rejects(savePerson({ name: "Eve", phone: phone(9), template: "full" }, { ...boss, main: false }), /main owner/);
  await savePerson({ name: "Anna", phone: phone(2), template: "full" }, boss); assert.equal((await accessOf(a))?.boss, true); assert.equal((await accessOf(a))?.main, false); await assert.rejects(setPerson(pid, "off", { ...boss, main: false }), /main owner/); await setPerson(pid, "remove", boss); assert.equal(await accessOf(a), null);
});
test("the older roles keep what they had", pg, async () => {
  const f = await mod.people.accessOf(view("x", "+910000000000", true, ["finance_ops"])); assert.equal(f?.can.results, "r"); assert.equal(f?.can.money, undefined); assert.equal(f?.can.team, undefined);
  const o = await mod.people.accessOf(view("x", "+910000000000", true, ["platform_operations"])); assert.equal(o?.can.customers, undefined); assert.equal(o?.can.settings, "w"); assert.equal(await mod.people.accessOf(view("x", "+910000000000", true, ["organiser_owner"])), null);
});
test("notifications: signed as the standard asks, only to real push services, gone phones are forgotten", pg, async () => {
  const { saveSub, pushTo, publicKey, setPushFetchForTests, pushHost } = mod.push, calls: { url: string; auth: string; body: unknown }[] = []; let status = 201;
  setPushFetchForTests((async (u: string, o: RequestInit) => { calls.push({ url: String(u), auth: (o.headers as Record<string, string>).Authorization!, body: o.body }); return new Response(null, { status }); }) as never);
  await assert.rejects(saveSub(id("g"), "USER", "https://evil.example/x", ""), /cannot get/); assert.equal(pushHost("https://web.push.apple.com/abc"), true); assert.equal(pushHost("https://web.push.apple.com.evil.com/abc"), false);
  await saveSub(id("g"), "USER", `https://fcm.googleapis.com/fcm/send/${run}`, "Test"); assert.equal(await pushTo("TEAM", [id("g")]), 0); assert.equal(await pushTo("USER", [id("g")]), 1);
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(calls[0]!.auth)!, [h, b, s] = t!.split("."); assert.equal(k, await publicKey()); assert.equal(calls[0]!.body, undefined);
  const raw = Buffer.from(k!, "base64url"), key = await crypto.webcrypto.subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]); assert.equal(await crypto.webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(s!, "base64url"), Buffer.from(`${h}.${b}`)), true);
  const c = JSON.parse(Buffer.from(b!, "base64url").toString()); assert.equal(c.aud, "https://fcm.googleapis.com"); assert.ok(c.exp * 1000 - Date.now() < 24 * 36e5);
  status = 410; assert.equal(await pushTo("USER", [id("g")]), 0); assert.equal((await (await mod.org.db()).query("SELECT 1 FROM push_subs WHERE user_id = $1", [id("g")])).rowCount, 0); setPushFetchForTests(null);
});
test("a refused listing is reported once a day with every try", pg, async () => {
  const o = { orgId: null, org: "Test brand", userId: id("g"), phone: phone(3), what: "Save event" };
  for (let i = 0; i < 3; i++) await assert.rejects(mod.rep.guardSave({ ...o, title: `Hookup ${run} ${i}`, data: { title: `Hookup ${run} ${i}` } }), /cannot be listed/);
  await mod.rep.guardSave({ ...o, title: "Quiz night", data: { title: "Quiz night", rules: ["No drugs"] } });
  const r = (await (await mod.org.db()).query("SELECT * FROM reports WHERE user_id = $1 AND kind = 'guard'", [id("g")])).rows; assert.equal(r.length, 1); assert.equal(r[0].times, 3); assert.equal(r[0].detail_json.tries.length, 3); assert.equal(r[0].level, "high");
});
test("bill month: from the bill day to the next one, over the year end", () => {
  const f = (d: string) => { const m = mod.tech.billMonth(25, Date.parse(d)); return `${m.from} ${m.next} ${m.left}`; }; if (!url) return;
  assert.equal(f("2026-12-28T12:00:00Z"), "2026-12-25 2027-01-25 28"); assert.equal(f("2027-01-10T00:00:00Z"), "2026-12-25 2027-01-25 15"); assert.equal(f("2027-01-25T00:00:00Z"), "2027-01-25 2027-02-25 31");
});
test("a cloudflare key that can do more than read statistics is refused, a good one is stored sealed", pg, async () => {
  const { saveKey, getCloud, setCloudFetchForTests } = mod.tech, KEY = "abcdefghijklmnopqrstuvwxyz0123456789ABCD"; let scripts = 200;
  setCloudFetchForTests((async (u: string) => { const p = String(u), j = (result: unknown, s = 200) => new Response(JSON.stringify(s === 200 ? { success: true, result, errors: [] } : { success: false, errors: [{ message: "no" }] }), { status: s });
    if (p.endsWith("/graphql")) return new Response(JSON.stringify({ data: { viewer: { accounts: [{ k: [{ dimensions: { date: "2026-12-28", actionType: "write" }, sum: { requests: 900 } }], w: [{ dimensions: { date: "2026-12-28" }, sum: { requests: 5, errors: 0, cpuTimeUs: 9000 } }], n: [], o: [] }] } }, errors: null })); if (p.includes("/workers/scripts")) return j([], scripts); if (p.includes("/subscriptions")) return j([{ price: 5, state: "Paid", current_period_end: "2027-01-25T00:00:00Z", rate_plan: { id: "workers_paid", public_name: "Workers Paid" } }]); if (p.includes("/billing/history")) return j([{ occurred_at: "2026-12-25T15:00:00Z", amount: 5.9, description: "Workers" }]); if (p.includes("/unpaid")) return j({ invoices: [] }); return j([], 403); }) as never);
  await assert.rejects(saveKey(KEY, boss.actor), /more than the statistics/); scripts = 403; await saveKey(KEY, boss.actor); const pool = await mod.org.db(); assert.ok(!String((await pool.query("SELECT value FROM market_settings WHERE key = 'cloudflare_key'")).rows[0].value).includes(KEY));
  const c = await getCloud(); assert.equal(c.accounts.length, 2); assert.equal(c.accounts[0]!.plan, "Workers Paid"); assert.equal(c.accounts[0]!.free, false); assert.equal(c.accounts[0]!.days[0]!.kvWrite, 900); assert.equal(c.accounts[0]!.bills![0]!.usd, 5.9); assert.ok(!JSON.stringify(c).includes(KEY)); await saveKey("", boss.actor); assert.equal((await getCloud()).connected, false); setCloudFetchForTests(null);
});
test("marketplace: the old organiser addresses cannot go around the listing check", async () => {
  const was = process.env.NIGHTLIFEZ_MARKETPLACE_MODE; process.env.NIGHTLIFEZ_MARKETPLACE_MODE = "true"; const { assertAuthorized } = await import("../src/lib/auth.ts");
  const s = { user: { id: "u", status: "ACTIVE" }, roles: ["organiser_owner"], assignments: [{ id: "a", userId: "u", role: "organiser_owner", organizationId: "o", venueSlug: null, eventId: null }] } as never;
  for (const p of ["org:write", "org:events:write", "org:guests:manage", "org:offers:write"] as const) assert.equal(assertAuthorized(s, p, { organizationId: "o" }).ok, false, p); process.env.NIGHTLIFEZ_MARKETPLACE_MODE = was ?? "";
});
