import crypto from "node:crypto";
import { hasPermission, normalizePhoneNumber, type AuthSessionView, type Permission } from "@nightlifez/shared";
import { recordAuditLog } from "../authStore.ts";
import { getPool } from "../db.ts";
import { callBot, requireShopBridge } from "../marketplace/bridge.ts";
import { db, tx, type Actor } from "../marketplace/organisers.ts";
import { cleanGrants, TABS, templateOf, type Grants, type Level, type Person, type Tab } from "./powers.ts";

/** What this login may do. boss = super admin; main = the first owner, whom nobody else can remove. */
export interface Access { boss: boolean; main: boolean; papers: boolean; phones: boolean; can: Grants; template: string }
const BOSS: Omit<Access, "main"> = { boss: true, papers: true, phones: true, can: Object.fromEntries(TABS.map((t) => [t, "w"])) as Grants, template: "full" };

/** The older platform roles keep exactly what they could do before. */
function fromRoles(s: AuthSessionView): Access | null {
  const p = (...l: Permission[]) => l.every((x) => hasPermission(s.assignments, x)), can: Grants = {}, set = (t: Tab, r: boolean, w: boolean) => { if (r) can[t] = w ? "w" : "r"; };
  if (!p("platform:kpi:read")) return null;
  for (const t of ["home", "behaviour", "ads", "instagram"] as const) can[t] = "r";
  const care = p("platform:users:manage", "platform:bookings:support"), money = p("platform:orgs:approve", "platform:settlements:operate");
  set("results", p("platform:settlements:operate"), p("platform:settlements:operate", "platform:roles:manage"));
  for (const t of ["customers", "orders", "whatsapp"] as const) set(t, care, p("platform:events:moderate"));
  set("events", care && money, p("platform:events:moderate")); for (const t of ["money", "accounts", "organisers"] as const) set(t, money, true);
  set("reports", p("platform:support:manage"), true); set("team", p("platform:roles:manage"), true); set("settings", p("platform:audit:read"), p("platform:flags:manage", "platform:masterdata:manage", "platform:notifications:broadcast"));
  return { boss: false, main: false, papers: money, phones: care, can, template: "role" };
}
const join = (a: Access | null, b: Access | null): Access | null => {
  if (!a || !b) return a ?? b; const can: Grants = { ...a.can }; for (const t of TABS) if (b.can[t] === "w" || (b.can[t] && !can[t])) can[t] = b.can[t];
  return { boss: a.boss || b.boss, main: a.main || b.main, papers: a.papers || b.papers, phones: a.phones || b.phones, can, template: b.template };
};
/** Read on every request, so taking a power away works at once. Only a phone number WhatsApp has proven counts. */
/** A mentor sees every page, also one that was built after he got the access. */
const grantsOf = (r: { template: unknown; grants_json: unknown }): Grants => (r.template === "readonly" ? templateOf("readonly")!.can : cleanGrants(r.grants_json));
export async function accessOf(s: AuthSessionView): Promise<Access | null> {
  const u = s.user; if (!u || u.status === "SUSPENDED") return null;
  if (s.roles.includes("platform_super_admin")) return { ...BOSS, main: await isMain(u.id) };
  const old = fromRoles(s); if (!getPool() || !u.phone || !u.phoneVerifiedAt) return old;
  const r = (await (await db()).query("SELECT * FROM admin_access WHERE phone = $1 AND NOT off AND (until_at IS NULL OR until_at > NOW())", [u.phone])).rows[0]; if (!r) return old;
  if (!r.last_seen_at || Date.now() - new Date(r.last_seen_at).getTime() > 6e5) await (await db()).query("UPDATE admin_access SET last_seen_at = NOW() WHERE id = $1", [r.id]);
  if (r.template === "full") return { ...BOSS, main: false };
  return join(old, { boss: false, main: false, papers: r.papers, phones: r.phones, can: grantsOf(r), template: String(r.template) });
}
export const levelOf = (a: Access | null, t: Tab): Level | null => a?.can[t] ?? null;

/** The main owner: the first super admin. Written down once, so a super admin added later can never take his place. */
export async function mainOwner(): Promise<string | null> {
  if (!getPool()) return null;
  const pool = await db(), was = (await pool.query("SELECT s.value FROM market_settings s JOIN role_assignments r ON r.user_id = s.value AND r.role = 'platform_super_admin' WHERE s.key = 'main_owner' LIMIT 1")).rows[0]?.value as string | undefined; if (was) return was;
  const first = (await pool.query("SELECT r.user_id FROM role_assignments r JOIN users u ON u.id = r.user_id WHERE r.role = 'platform_super_admin' AND u.status <> 'SUSPENDED' ORDER BY r.created_at, r.id LIMIT 1")).rows[0]?.user_id as string | undefined; if (!first) return null;
  await pool.query("INSERT INTO market_settings (key, value) VALUES ('main_owner', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [first]); return first;
}
/** Without a database (tests, demo) every super admin counts as the owner. */
export const isMain = async (id: string) => !getPool() || (await mainOwner()) === id;

const day = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
export async function listPeople(me: string | null): Promise<Person[]> {
  const pool = await db(), [rows, roles, main] = await Promise.all([
    pool.query("SELECT a.*, u.id AS uid FROM admin_access a LEFT JOIN users u ON u.phone = a.phone AND u.phone_verified_at IS NOT NULL ORDER BY a.created_at"),
    pool.query("SELECT r.id, r.role, r.created_at, u.id AS uid, u.full_name, u.phone, u.email FROM role_assignments r JOIN users u ON u.id = r.user_id WHERE r.role LIKE 'platform_%' OR r.role IN ('support_agent','finance_ops') ORDER BY r.created_at"), mainOwner()]);
  return [
    ...roles.rows.map((r): Person => ({ id: `role:${r.id}`, phone: String(r.phone ?? r.email ?? ""), name: String(r.full_name), template: r.uid === main ? "main" : r.role === "platform_super_admin" ? "full" : String(r.role), can: {}, papers: true, phones: true, until: null, off: false, joined: true, lastSeen: null, addedAt: day(r.created_at)!, me: r.uid === me })),
    ...rows.rows.map((r): Person => ({ id: String(r.id), phone: String(r.phone), name: String(r.name), template: String(r.template), can: grantsOf(r as { template: unknown; grants_json: unknown }), papers: r.papers, phones: r.phones, until: day(r.until_at), off: r.off || Boolean(r.until_at && new Date(r.until_at) < new Date()), joined: Boolean(r.uid && r.last_seen_at), lastSeen: day(r.last_seen_at), addedAt: day(r.created_at)!, me: Boolean(me && r.uid === me) }))
  ];
}
const phoneOf = (raw: unknown) => { try { return normalizePhoneNumber(String(raw ?? "")); } catch { throw new Error("Please type the 10-digit WhatsApp number."); } };
/** Adds a person or changes what he may do. Works before his first login: the phone number is the key. */
export async function savePerson(raw: Record<string, unknown>, by: { actor: Actor; main: boolean }): Promise<string> {
  const phone = phoneOf(raw.phone), name = String(raw.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60), t = templateOf(String(raw.template ?? "")), days = Number(raw.days ?? 0);
  if (name.length < 2) throw new Error("Please type the name."); if (!t) throw new Error("Please choose what this person does."); if (![0, 1, 7, 30, 90, 365].includes(days)) throw new Error("Please choose how long.");
  const can = t.id === "custom" ? cleanGrants(raw.can) : cleanGrants(t.can), papers = t.id === "custom" ? raw.papers === true : t.papers, phones = t.id === "custom" ? raw.phones === true : t.phones;
  if (t.id === "custom" && Object.keys(can).length < 2) throw new Error("Please choose at least one page.");
  const pool = await db(), was = (await pool.query("SELECT * FROM admin_access WHERE phone = $1", [phone])).rows[0], boss = (await pool.query("SELECT u.id FROM users u JOIN role_assignments r ON r.user_id = u.id AND r.role = 'platform_super_admin' WHERE u.phone = $1", [phone])).rows[0];
  if (boss) throw new Error(boss.id === by.actor.id ? "This is your own number. You already have everything." : "This person is already a super admin.");
  if ((t.id === "full" || was?.template === "full") && !by.main) throw new Error("Only the main owner can add or change a super admin.");
  if (was && (await pool.query("SELECT 1 FROM users WHERE id = $1 AND phone = $2", [by.actor.id, phone])).rowCount) throw new Error("You cannot change your own access.");
  if (!was && (await pool.query("SELECT COUNT(*)::int AS n FROM admin_access")).rows[0].n >= 100) throw new Error("100 people are the most.");
  const id = was?.id ?? `ax_${crypto.randomUUID().slice(0, 12)}`, until = days ? new Date(Date.now() + days * 864e5).toISOString() : raw.keepUntil === true && was ? was.until_at : null;
  await pool.query(`INSERT INTO admin_access (id, phone, name, template, grants_json, papers, phones, until_at, created_by) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)
    ON CONFLICT (phone) DO UPDATE SET name = $3, template = $4, grants_json = $5::jsonb, papers = $6, phones = $7, until_at = $8, off = FALSE, updated_at = NOW()`, [id, phone, name, t.id, JSON.stringify(can), papers, phones, until, by.actor.id]);
  await recordAuditLog({ actorUserId: by.actor.id, actorEmail: by.actor.email, actorRole: by.actor.role, action: was ? "ACCESS_CHANGED" : "ACCESS_GIVEN", targetType: "person", targetId: name, afterJson: { phoneEnd: phone.slice(-4), template: t.id, can, papers, phones, until } });
  return id;
}
/** Closes, opens or removes somebody's access. Works on the next tap of that person. */
export async function setPerson(id: string, what: string, by: { actor: Actor; main: boolean }): Promise<void> {
  if (!["off", "on", "remove"].includes(what)) throw new Error("Unknown action.");
  const pool = await db(), r = (await pool.query("SELECT a.*, u.id AS uid FROM admin_access a LEFT JOIN users u ON u.phone = a.phone WHERE a.id = $1", [id])).rows[0]; if (!r) throw new Error("This person is not in the list any more.");
  if (r.template === "full" && !by.main) throw new Error("Only the main owner can change a super admin."); if (r.uid === by.actor.id) throw new Error("You cannot change your own access.");
  if (what === "on" && r.until_at && new Date(r.until_at) < new Date()) throw new Error("The time of this access is over. Please open it and choose a new time.");
  if (what === "remove") await pool.query("DELETE FROM admin_access WHERE id = $1", [id]); else await pool.query("UPDATE admin_access SET off = $2, updated_at = NOW() WHERE id = $1", [id, what === "off"]);
  if (what !== "on" && r.uid) { await pool.query("DELETE FROM push_subs WHERE user_id = $1 AND kind = 'TEAM'", [r.uid]); }
  await recordAuditLog({ actorUserId: by.actor.id, actorEmail: by.actor.email, actorRole: by.actor.role, action: { off: "ACCESS_CLOSED", on: "ACCESS_OPENED", remove: "ACCESS_REMOVED" }[what]!, targetType: "person", targetId: String(r.name), afterJson: { phoneEnd: String(r.phone).slice(-4) } });
}

/** The owner's own number. Both phones must answer with a code, so neither a lost phone nor an open computer is enough to take the account away. */
export async function movePhone(userId: string, sessionHash: string, raw: Record<string, unknown>, actor: Actor): Promise<{ bot: boolean }> {
  const next = phoneOf(raw.phone), pool = await db(), me = (await pool.query("SELECT phone FROM users WHERE id = $1", [userId])).rows[0], now = String(me?.phone ?? "");
  if (!now) throw new Error("This account has no phone number."); await freeNumber(next, userId);
  const shop = requireShopBridge(), code = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  if (code(raw.oldCode).length !== 6 || code(raw.newCode).length !== 6) throw new Error("Please type both codes. Each has 6 digits.");
  if (!(await shop.redeemCode(now.replace(/\D/g, ""), code(raw.oldCode)))) throw new Error("The code of your present number is not right, or it is older than 10 minutes.");
  if (!(await shop.redeemCode(next.replace(/\D/g, ""), code(raw.newCode)))) throw new Error("The code of the new number is not right, or it is older than 10 minutes. Please ask for new codes.");
  await tx(async (c) => {
    for (const p of [now, next].sort()) await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["login:" + p]);
    const other = await freeNumber(next, userId, c);
    if (other) await c.query("UPDATE users SET phone = NULL, phone_verified_at = NULL, status = 'SUSPENDED', email = COALESCE(email, $2) WHERE id = $1", [other, `moved-${other}@guest.nightlifez.com`]);
    await c.query("DELETE FROM admin_access WHERE phone = $1", [next]);
    await c.query("UPDATE users SET phone = $2, phone_verified_at = NOW() WHERE id = $1", [userId, next]);
    await c.query("DELETE FROM sessions WHERE (user_id = $1 AND token_hash <> $2) OR user_id = $3", [userId, sessionHash, other ?? ""]);
  });
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "OWN_NUMBER_CHANGED", targetType: "user", targetId: userId, afterJson: { from: now.slice(-4), to: next.slice(-4) } });
  // the WhatsApp assistant knows the owner by his number too
  const bot = (await isMain(userId)) ? await callBot<boolean>("__asks", "setOwner", now.replace(/\D/g, ""), next.replace(/\D/g, "")).catch((e) => { console.error("[owner number]", e instanceof Error ? e.message : e); return false; }) : true;
  return { bot: bot === true };
}
/** Refuses a number that already works for an organiser or the team. Gives back the id of a plain guest account that has it. */
export async function freeNumber(phone: string, userId: string, c?: { query: (q: string, v: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }): Promise<string | null> {
  const q = c ?? (await db()), u = (await q.query("SELECT u.id, u.status, EXISTS (SELECT 1 FROM role_assignments r WHERE r.user_id = u.id AND r.role <> 'attendee') AS busy, EXISTS (SELECT 1 FROM organizations g WHERE g.created_by = u.id) AS org FROM users u WHERE u.phone = $1", [phone])).rows[0];
  if (u?.id === userId) throw new Error("This is already your number.");
  if (u?.status === "SUSPENDED") throw new Error("This number is blocked. Please use another one.");
  if (u && (u.busy || u.org)) throw new Error("This number belongs to an organiser or a team login. Please use another number.");
  if ((await q.query("SELECT 1 AS x FROM organiser_team WHERE phone = $1", [phone])).rows.length) throw new Error("This number is in an organiser's team. Please use another number.");
  return u ? String(u.id) : null;
}
export async function saveMail(userId: string, raw: unknown, actor: Actor): Promise<void> {
  const mail = String(raw ?? "").trim().toLowerCase(); if (!/^[^\s@<>"']{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(mail) || mail.length > 120) throw new Error("Please check the mail address.");
  const pool = await db(); if ((await pool.query("SELECT 1 FROM users WHERE LOWER(email) = $1 AND id <> $2", [mail, userId])).rowCount) throw new Error("Another account already uses this mail address.");
  await pool.query("UPDATE users SET email = $2 WHERE id = $1", [userId, mail]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "OWN_MAIL_CHANGED", targetType: "user", targetId: userId });
}
export const isAdminUser = async (id: string): Promise<boolean> => { if (!getPool()) return false; const p = await db(); return ((await p.query("SELECT 1 FROM role_assignments WHERE user_id = $1 AND role = 'platform_super_admin' UNION SELECT 1 FROM admin_access a JOIN users u ON u.phone = a.phone WHERE u.id = $1 AND a.template = 'full'", [id])).rowCount ?? 0) > 0; };
export const roleOwner = async (assignmentId: string): Promise<{ userId: string; role: string; stored: true } | null> => { if (!getPool()) return null; const r = (await (await db()).query("SELECT user_id, role FROM role_assignments WHERE id = $1", [assignmentId])).rows[0]; return r ? { userId: String(r.user_id), role: String(r.role), stored: true } : null; };
/** Has this phone number any access to the admin page? (After a login: where to send him.) */
export const hasAccess = async (phone: string): Promise<boolean> => ((await (await db()).query("SELECT 1 FROM admin_access WHERE phone = $1 AND NOT off AND (until_at IS NULL OR until_at > NOW())", [phone])).rowCount ?? 0) > 0;
