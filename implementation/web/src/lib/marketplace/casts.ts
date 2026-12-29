import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { matesOff } from "../mates/mates.ts";
import { callBot, kvGet, kvPut } from "./bridge.ts";
import { checkText } from "./guard.ts";
import { db, type Actor } from "./organisers.ts";
import { knockAll } from "./push.ts";

/** Messages from us to the phones: written once, sent at a set time, once or again and again. Only phones that said yes to notifications are in the list. */
const say = (e: string) => new Error(e), KEY = "castnext", IST = 330 * 6e4;
export type Who = "ALL" | "MATES" | "NEW" | "WOMEN" | "MEN" | "QUIET";
export type Every = "ONCE" | "DAY" | "WEEK";
export interface Cast { id: string; title: string; body: string; url: string; who: Who; every: Every; next: string | null; state: "WAIT" | "OFF" | "DONE"; sent: number; runs: number; last: string | null }
export const WHO: Record<Who, string> = { ALL: "Everybody with notifications", MATES: "People in Mates", NEW: "Logged in, but not in Mates", WOMEN: "Women in Mates", MEN: "Men in Mates", QUIET: "Not here for 3 days" };
const FILTER: Record<Who, string> = { ALL: "TRUE", MATES: "p.state = 'OK'", NEW: "s.user_id IS NOT NULL AND p.user_id IS NULL", WOMEN: "p.state = 'OK' AND p.gender = 'Woman'", MEN: "p.state = 'OK' AND p.gender = 'Man'", QUIET: "p.state = 'OK' AND p.seen_at < NOW() - INTERVAL '3 days'" };
const FROM = "push_subs s LEFT JOIN mate_people p ON p.user_id = s.user_id WHERE s.kind = 'USER'";
export async function castDesk(): Promise<{ list: Cast[]; reach: Record<Who, number>; guests: number }> {
  const pool = await db(), [l, n] = await Promise.all([pool.query("SELECT * FROM push_casts ORDER BY (state = 'WAIT') DESC, next_at NULLS LAST, created_at DESC LIMIT 60"), pool.query(`SELECT ${(Object.keys(FILTER) as Who[]).map((k) => `COUNT(*) FILTER (WHERE ${FILTER[k]})::int AS "${k}"`).join(", ")}, COUNT(*) FILTER (WHERE s.user_id IS NULL)::int AS guests FROM ${FROM}`)]);
  const { guests, ...reach } = n.rows[0]; return { guests, reach, list: l.rows.map((r) => ({ id: String(r.id), title: String(r.title), body: String(r.body), url: String(r.url), who: r.who, every: r.every, next: r.next_at ? new Date(r.next_at).toISOString() : null, state: r.state, sent: r.sent, runs: r.runs, last: r.last_at ? new Date(r.last_at).toISOString() : null })) };
}
/** The clock asks every five minutes, but only this one small note. The database is woken up only when something is due. */
async function setClock(): Promise<void> { const r = (await (await db()).query("SELECT MIN(next_at) AS n FROM push_casts WHERE state = 'WAIT'")).rows[0]; await kvPut(KEY, r?.n ? String(new Date(r.n).getTime()) : "").catch((e) => console.error("[casts] clock", e instanceof Error ? e.message : e)); }
export const castDue = async (now = Date.now()): Promise<boolean> => { const v = Number(await kvGet(KEY).catch(() => "")); return v > 0 && v <= now; };
export async function saveCast(raw: Record<string, unknown>, actor: Actor, now = Date.now()): Promise<string> {
  const t = String(raw.title ?? "").replace(/\s+/g, " ").trim().slice(0, 60), b = String(raw.body ?? "").trim().slice(0, 160), url = String(raw.url ?? "/mates").trim(), who = String(raw.who) as Who, every = String(raw.every ?? "ONCE") as Every; if (t.length < 3 || b.length < 3) throw say("Please write a title and a text."); if (!/^\/(?!\/)[\w\-/?=&#.%:]{0,150}$/.test(url)) throw say("The link must be a page of nightlifez.com, like /mates."); if (!(who in WHO) || !["ONCE", "DAY", "WEEK"].includes(every)) throw say("Please choose who gets it."); if (checkText(`${t} ${b}`).level === "block") throw say("This text cannot be sent.");
  const at = raw.now === true ? now : /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(String(raw.at)) ? Date.parse(`${String(raw.at)}:00Z`) - IST : NaN; if (!Number.isFinite(at)) throw say("Please choose day and time."); if (at < now - 6e4) throw say("This time is over."); if (at > now + 90 * 864e5) throw say("90 days ahead are the most."); const h = new Date(at + IST).getUTCHours(); if (h < 9 || h >= 22) throw say("Between 10 at night and 9 in the morning people sleep. Please choose another time.");
  const pool = await db(); if ((await pool.query("SELECT COUNT(*)::int AS n FROM push_casts WHERE state = 'WAIT'")).rows[0].n >= 20) throw say("20 planned messages are the most."); const id = `pc_${crypto.randomBytes(6).toString("hex")}`;
  await pool.query("INSERT INTO push_casts (id, title, body, url, who, every, next_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [id, t, b, url, who, every, new Date(at), actor.id]); await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "PUSH_PLANNED", targetType: "push", targetId: id, afterJson: { title: t, who, every } }); await setClock(); if (raw.now === true) await runCasts(now + 1000); return id;
}
export async function stopCast(id: string, actor: Actor): Promise<void> { await (await db()).query("UPDATE push_casts SET state = 'OFF', next_at = NULL WHERE id = $1 AND state = 'WAIT'", [id]); await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "PUSH_STOPPED", targetType: "push", targetId: id }); await setClock(); }
/** Sends what is due. The next time is set before the first phone rings, so a second run at the same moment sends nothing twice. */
export async function runCasts(now = Date.now()): Promise<number> {
  const pool = await db(), due = (await pool.query(`UPDATE push_casts c SET next_at = CASE c.every WHEN 'ONCE' THEN NULL ELSE c.next_at + (CEIL(GREATEST(1, EXTRACT(EPOCH FROM ($1::timestamptz - c.next_at)) / CASE c.every WHEN 'DAY' THEN 86400 ELSE 604800 END + 0.000001)) * CASE c.every WHEN 'DAY' THEN INTERVAL '1 day' ELSE INTERVAL '7 days' END) END, state = CASE c.every WHEN 'ONCE' THEN 'DONE' ELSE 'WAIT' END, runs = runs + 1, last_at = NOW() WHERE c.state = 'WAIT' AND c.next_at <= $1 RETURNING *`, [new Date(now)])).rows; let all = 0;
  for (const c of due) { if (c.url.startsWith("/mates") && (await matesOff())) continue; const subs = (await pool.query(`UPDATE push_subs SET last_cast = $1 WHERE id IN (SELECT s.id FROM ${FROM} AND ${FILTER[c.who as Who]} ORDER BY s.created_at DESC LIMIT 3000) RETURNING id, endpoint`, [c.id])).rows as { id: string; endpoint: string }[]; const n = await knockAll(subs); await pool.query("UPDATE push_casts SET sent = sent + $2 WHERE id = $1", [c.id, n]); all += n; }
  await setClock(); return all;
}
/** What a phone shows after a knock: the newest message that was sent to exactly this phone, once. */
export async function castFor(endpoint: string): Promise<{ title: string; body: string; url: string; tag: string } | null> { if (!endpoint) return null; const r = (await (await db()).query("WITH s AS (SELECT id, last_cast FROM push_subs WHERE endpoint = $1 AND last_cast IS NOT NULL FOR UPDATE), u AS (UPDATE push_subs SET last_cast = NULL WHERE id IN (SELECT id FROM s)) SELECT c.* FROM push_casts c JOIN s ON s.last_cast = c.id WHERE c.last_at > NOW() - INTERVAL '26 hours'", [endpoint])).rows[0]; return r ? { title: String(r.title), body: String(r.body), url: String(r.url), tag: `cast-${r.id}` } : null; }

/* ---- the invitation in WhatsApp ---- */
// On unless somebody switches it off: the owner asked for the invitation to go out (29 Dec 2026).
const SWITCH = "wa_invite";
export const INVITE = "🎉 Going out this week? Don't go alone!\n\nMates is new on NIGHTLIFEZ. *Find your companion* for the party: a girl 👩, a boy 👨 or a whole group 👯\n\n💬 Chat first\n🎟️ Pick your night\n🎁 One treats the other, or each pays their own\n\nFree to join, 21+. Your number stays private.\n\nReply STOP if you don't want messages.";
type Lead = { wa: string; lastAt: number; org?: number };
/** Only people who wrote to us in the last day, and not in the last two hours: WhatsApp allows an answer for 24 hours. Everybody gets it once, and never after a STOP. */
async function invitees(now = Date.now()): Promise<string[]> { const l = (await callBot<Lead[]>("__leads", "leads").catch(() => [])).filter((x) => /^\d{10,15}$/.test(x.wa) && !x.org && now - x.lastAt * 1000 < 23 * 36e5 && now - x.lastAt * 1000 > 2 * 36e5).map((x) => x.wa); if (!l.length) return []; return (await (await db()).query("SELECT x FROM unnest($1::text[]) x WHERE NOT EXISTS (SELECT 1 FROM wa_invites i WHERE i.phone = x) AND NOT EXISTS (SELECT 1 FROM users u JOIN mate_people p ON p.user_id = u.id WHERE u.phone = '+' || x) AND NOT EXISTS (SELECT 1 FROM wa_contacts c WHERE c.phone = x AND c.category <> 'GUEST')", [l])).rows.map((r) => String(r.x)); }
export async function inviteDesk(): Promise<{ on: boolean; ready: number; sent: number; text: string }> { const pool = await db(), [s, n, l] = await Promise.all([pool.query("SELECT value FROM market_settings WHERE key = $1", [SWITCH]), pool.query("SELECT COUNT(*) FILTER (WHERE state = 'SENT')::int AS n FROM wa_invites"), invitees()]); return { on: (s.rows[0]?.value ?? "on") === "on", ready: l.length, sent: n.rows[0].n, text: `${INVITE}\n\nnightlifez.com/mates` }; }
export async function inviteSwitch(on: boolean, actor: Actor): Promise<number> { await (await db()).query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [SWITCH, on ? "on" : "off"]); await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: on ? "WA_INVITE_ON" : "WA_INVITE_OFF", targetType: "whatsapp", targetId: "invite" }); return on ? inviteSweep() : 0; }
export async function inviteSweep(now = Date.now()): Promise<number> {
  const pool = await db(), h = new Date(now + IST).getUTCHours(); if (h < 10 || h >= 21 || (await matesOff()) || (await pool.query("SELECT value FROM market_settings WHERE key = $1", [SWITCH])).rows[0]?.value === "off") return 0; let n = 0;
  for (const wa of (await invitees(now)).slice(0, 60)) { if (!(await pool.query("INSERT INTO wa_invites (phone, state) VALUES ($1,'TRY') ON CONFLICT DO NOTHING", [wa])).rowCount) continue; const ok = await callBot<boolean>(wa, "notice", INVITE, { label: "Open Mates", url: "https://nightlifez.com/mates?utm_source=whatsapp&utm_content=invite" }).catch(() => false); await pool.query("UPDATE wa_invites SET state = $2 WHERE phone = $1", [wa, ok ? "SENT" : "NO"]); if (ok) n++; } return n;
}
