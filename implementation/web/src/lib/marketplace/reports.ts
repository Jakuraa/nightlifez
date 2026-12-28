import crypto from "node:crypto";
import { normalizePhoneNumber, type AuthSessionView } from "@nightlifez/shared";
import { recordAuditLog } from "../authStore.ts";
import { mainOwner } from "../admin/people.ts";
import { callBot, getOwnerNotes } from "./bridge.ts";
import { checkText, refusal, textsIn, TOPIC, type GuardResult } from "./guard.ts";
import { db, type Actor } from "./organisers.ts";
import { pushTo } from "./push.ts";
import { pickSeat, seatsOf } from "./team.ts";

/** Everything people tell us, and everything the system notices by itself, in one list. */
export const KINDS = { problem: "Something does not work", confused: "I am stuck or confused", spam: "Spam, fraud or a bad listing", idea: "Idea or feedback" } as const;
export type Kind = keyof typeof KINDS | "guard" | "crash";
export type Status = "NEW" | "WORKING" | "DONE";
export interface Report { id: string; kind: Kind; level: "low" | "normal" | "high"; who: string; name: string; phone: string; orgId: string; org: string; event: string; page: string; stage: string; device: string; body: string; detail: Record<string, unknown>; shot: boolean; status: Status; times: number; unread: boolean; at: string; lastAt: string; notes: Note[] }
export interface Note { id: string; team: boolean; name: string; text: string; inside: boolean; at: string }

const cut = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, n);
/** Codes, login links and keys never belong into a report, also when somebody copies a whole address. */
export const scrub = (s: string) => s.replace(/([?&#](?:t|token|key|code|secret|otp|k|c)=)[^&#\s]+/gi, "$1…").replace(/\b(?:ses_)?[a-f0-9]{32,}\b/gi, "…").replace(/\/share\/[a-z0-9]+/gi, "/share/…");
function sniff(b: Buffer): boolean { return (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP"); }
export const shotType = (b: Buffer) => (b[0] === 0xff ? "image/jpeg" : b[0] === 0x89 ? "image/png" : "image/webp");

/** The people who work on reports: super admins and everybody with the reports page. */
async function team(): Promise<string[]> {
  const r = await (await db()).query("SELECT user_id AS id FROM role_assignments WHERE role = 'platform_super_admin' UNION SELECT u.id FROM admin_access a JOIN users u ON u.phone = a.phone AND u.phone_verified_at IS NOT NULL WHERE NOT a.off AND (a.until_at IS NULL OR a.until_at > NOW()) AND (a.template = 'full' OR a.grants_json ? 'reports')");
  return r.rows.map((x) => String(x.id));
}
/** Knocks on the team's phones, and writes to the owner on WhatsApp when his 24 hours are open. */
async function tell(text: string): Promise<void> {
  await pushTo("TEAM", await team());
  try { const id = await mainOwner(), phone = id ? (await (await db()).query("SELECT phone FROM users WHERE id = $1", [id])).rows[0]?.phone : null; if (phone) await Promise.race([callBot(String(phone).replace(/\D/g, ""), "notice", text.slice(0, 600), { label: "Open reports", url: "https://admin.nightlifez.com/admin#reports" }), new Promise((ok) => setTimeout(ok, 4000))]); }
  catch (e) { console.warn("[report notice]", e instanceof Error ? e.message : e); }
}
const newId = () => `rp_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

export interface NewReport { kind: unknown; text: unknown; page?: unknown; stage?: unknown; device?: unknown; event?: unknown; name?: unknown; phone?: unknown; org?: unknown; side?: unknown; trail?: unknown }
/** Somebody tells us something. No login needed; with a login we know who it is by ourselves. */
export async function addReport(s: AuthSessionView, x: NewReport, shot: Buffer | null): Promise<{ id: string; secret: string }> {
  const kind = String(x.kind ?? "") as keyof typeof KINDS, body = scrub(cut(x.text, 2000)); if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) throw new Error("Please choose what it is about.");
  if (body.replace(/\s/g, "").length < 4) throw new Error("Please write what happened, in a few words.");
  if (shot && (shot.length > 3 * 1024 * 1024 || !sniff(shot))) throw new Error("Please use a photo below 3 MB (JPG, PNG or WebP).");
  let phone = s.user?.phoneVerifiedAt ? s.user.phone ?? "" : ""; const typed = cut(x.phone, 20); if (!phone && typed) try { phone = normalizePhoneNumber(typed); } catch { throw new Error("Please check your phone number, or leave it empty."); }
  const pool = await db(), event = cut(x.event, 120).toLowerCase(), slug = /^[a-z0-9-]{3,120}$/.test(event) ? event : "", seat = x.side === "organiser" && s.user ? pickSeat(await seatsOf(s), cut(x.org, 60) || null) : null;
  const guest = seat ? null : s.user ? (await pool.query("SELECT COALESCE(p.name, u.full_name) AS n FROM users u LEFT JOIN guest_profiles p ON p.user_id = u.id WHERE u.id = $1", [s.user.id])).rows[0]?.n : null;
  const id = newId(), secret = crypto.randomBytes(16).toString("hex"), trail = (Array.isArray(x.trail) ? x.trail : []).slice(-6).map((t) => scrub(cut(t, 200)));
  const same = (await pool.query("SELECT 1 FROM reports WHERE body = $1 AND kind = $2 AND created_at > NOW() - INTERVAL '10 minutes' AND (user_id = $3 OR ($3::text IS NULL AND phone = $4 AND page = $5)) LIMIT 1", [body, kind, s.user?.id ?? null, phone, scrub(cut(x.page, 200))])).rowCount; if (same) throw new Error("We have this already. Thank you! We will look at it.");
  await pool.query(`INSERT INTO reports (id, kind, level, who, user_id, organization_id, event_slug, name, phone, page, stage, device, body, detail_json, shot, secret) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16)`,
    [id, kind, kind === "spam" ? "high" : kind === "idea" ? "low" : "normal", seat ? "organiser" : s.user ? "guest" : "visitor", s.user?.id ?? null, seat?.orgId ?? null, slug, cut(guest && guest !== "NIGHTLIFEZ Member" ? guest : cut(x.name, 60) || (seat?.name ?? ""), 60), phone, scrub(cut(x.page, 200)), scrub(cut(x.stage, 160)), cut(x.device, 160), body, JSON.stringify(trail.length ? { trail } : {}), shot, secret]);
  await tell(`🛟 New report: ${KINDS[kind]}\n${seat ? `Organiser ${seat.name}` : s.user ? "Guest" : "Visitor"}${slug ? `, ${slug}` : ""}\n“${body.slice(0, 200)}”`);
  return { id, secret };
}
const NOISE = /ResizeObserver|Script error|extension:\/\/|Load failed|Failed to fetch|NetworkError|AbortError|cancell?ed|Loading chunk|ChunkLoadError|dynamically imported|Java object is gone|webkit\.messageHandlers|instantSearchSDKJSBridge|_AutofillCallbackHandler|__gCrWeb|ibFindAllVideos|zaloJSV2/i;
/** A page broke on somebody's phone. The same fault is one line with a counter, not a thousand lines. */
export async function addCrash(x: { text?: unknown; page?: unknown; device?: unknown; where?: unknown; api?: unknown }): Promise<void> {
  const body = scrub(cut(x.text, 400)); if (!body || NOISE.test(body)) return;
  const page = scrub(cut(x.page, 160)), api = x.api === true, key = `crash:${crypto.createHash("sha256").update(`${body.replace(/\d+/g, "#")}|${page.replace(/\/(events|c|o)\/[^/?#]+/, "/$1/*").replace(/[?#].*/, "")}`).digest("hex").slice(0, 24)}`, pool = await db();
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM reports WHERE kind = 'crash' AND status <> 'DONE'")).rows[0].n >= 200) return;
  const r = (await pool.query(`INSERT INTO reports (id, kind, level, who, page, stage, device, body, detail_json, group_key) VALUES ($1,'crash','low','system',$2,$3,$4,$5,$6::jsonb,$7)
    ON CONFLICT (group_key) WHERE group_key IS NOT NULL AND status <> 'DONE' DO UPDATE SET times = reports.times + 1, last_at = NOW(), device = $4, level = CASE WHEN reports.times >= 4 THEN 'high' ELSE reports.level END RETURNING times`, [newId(), page, api ? "Server answer" : "Page error", cut(x.device, 160), body, JSON.stringify({ where: scrub(cut(x.where, 300)) }), key])).rows[0];
  if (r.times === 5) await tell(`⚠️ The same error came 5 times on ${page || "the website"}:\n${body.slice(0, 160)}`);
}

/** Problems people told the WhatsApp assistant. It keeps them as notes for the owner; here they join the same list. */
export async function importNotes(): Promise<number> {
  const pool = await db(), seen = Number((await pool.query("SELECT value FROM market_settings WHERE key = 'notes_seen'")).rows[0]?.value ?? 0), fresh = (await getOwnerNotes()).filter((n) => n.t > seen && /^⚠️/.test(n.x)).sort((a, b) => a.t - b.t); if (!fresh.length) return 0; let made = 0;
  for (const n of fresh.slice(0, 40)) made += (await pool.query("INSERT INTO reports (id, kind, level, who, stage, body, group_key, created_at, last_at) VALUES ($1,'problem','normal','guest','Told the WhatsApp assistant',$2,$3,$4,$4) ON CONFLICT (group_key) WHERE group_key IS NOT NULL AND status <> 'DONE' DO NOTHING", [newId(), scrub(cut(n.x.replace(/^⚠️\s*/, ""), 700)), `wa:${n.t}`, new Date(n.t)])).rowCount ?? 0;
  await pool.query("INSERT INTO market_settings (key, value) VALUES ('notes_seen', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [String(fresh.slice(0, 40).at(-1)!.t)]);
  if (made) await pushTo("TEAM", await team()); return made;
}

/** Checks what an organiser is about to save. A direct offer of something forbidden is refused; every try reaches the team. */
export async function guardSave(o: { orgId: string | null; org: string; userId: string; phone: string | null; what: string; title?: string; data: unknown }): Promise<void> {
  const r = checkText(...textsIn(o.data)); if (r.level) await reportGuard(o, r); if (r.level === "block") throw new Error(refusal(r.hits));
}
async function reportGuard(o: { orgId: string | null; org: string; userId: string; phone: string | null; what: string; title?: string; data?: unknown; slug?: string }, r: GuardResult): Promise<void> {
  const pool = await db(), block = r.level === "block", words = r.hits.filter((h) => block === (h.level === "block")), list = words.map((h) => `“${h.word}”`).join(", "), topics = [...new Set(words.map((h) => TOPIC[h.topic] ?? h.topic))].join(", "), title = cut(o.title, 120);
  const key = `guard:${block ? "no" : "see"}:${o.orgId ?? o.userId}:${block ? new Date().toISOString().slice(0, 10) : crypto.createHash("sha256").update(`${title}|${words.map((h) => h.word).sort().join()}`).digest("hex").slice(0, 16)}`;
  // a harmless word was looked at already: do not ask the team twice
  if (!block && (await pool.query("SELECT 1 FROM reports WHERE group_key = $1", [key])).rowCount) return;
  const now = { at: new Date().toISOString(), what: o.what, title, words: words.map((h) => h.word), topics };
  const x = (await pool.query(`INSERT INTO reports (id, kind, level, who, user_id, organization_id, event_slug, name, phone, page, stage, body, detail_json, group_key) VALUES ($1,'guard',$2,'organiser',$3,$4,$5,$6,$7,'/organiser/sell',$8,$9,$10::jsonb,$11)
    ON CONFLICT (group_key) WHERE group_key IS NOT NULL AND status <> 'DONE' DO UPDATE SET times = reports.times + 1, last_at = NOW(), status = 'NEW', body = $9, detail_json = jsonb_set(reports.detail_json, '{tries}', (CASE WHEN jsonb_array_length(COALESCE(reports.detail_json->'tries','[]')) >= 30 THEN (reports.detail_json->'tries') - 0 ELSE COALESCE(reports.detail_json->'tries','[]') END) || ($10::jsonb->'tries')) RETURNING times`,
    [newId(), block ? "high" : "normal", o.userId || null, o.orgId, o.slug ?? "", cut(o.org, 60), o.phone ?? "", o.what, block ? `Refused: ${topics}. Words: ${list}${title ? `. Listing: ${title}` : ""}` : `Allowed, please have a look: ${list}${title ? `. Listing: ${title}` : ""}`, JSON.stringify({ tries: [now], blocked: block }), key])).rows[0];
  console.warn("[listing guard]", block ? "blocked" : "watch", o.orgId, topics);
  if (block) await recordAuditLog({ actorUserId: o.userId, actorEmail: null, actorRole: "organiser_owner", action: "LISTING_REFUSED", targetType: "organization", targetId: o.orgId ?? o.userId, afterJson: { what: o.what, topics, times: x.times } }).catch(() => null);
  if (block ? x.times === 1 || x.times % 5 === 0 : true) await tell(block ? `🚫 ${o.org || "An organiser"} tried to list ${topics}. Refused.${x.times > 1 ? ` ${x.times} tries today.` : ""}\nWords: ${list}` : `👀 ${o.org || "An organiser"} uses the words ${list}${title ? ` in “${title}”` : ""}. It is allowed. Please have a look.`);
}
/** Reads every event that is on sale now, every organiser name and every "about". For the button in the reports page. */
export async function scanAll(): Promise<{ read: number; bad: { slug: string; title: string; org: string; level: string; words: string }[] }> {
  const pool = await db(), ev = (await pool.query("SELECT e.slug, e.title, e.summary, e.lineup_json, e.extra_json, e.venue_name, g.id AS gid, g.name AS org, (SELECT json_agg(t.name) FROM ticket_tiers t WHERE t.event_id = e.id) AS types FROM events e JOIN organizations g ON g.id = e.organization_id WHERE e.lifecycle_status = 'PUBLISHED' AND e.ends_at > NOW() LIMIT 2000")).rows, orgs = (await pool.query("SELECT id, name, bio_intro FROM organizations WHERE created_by IS NOT NULL LIMIT 2000")).rows, bad: { slug: string; title: string; org: string; level: string; words: string }[] = [];
  for (const e of ev) { const r = checkText(e.title, e.summary, e.venue_name, ...textsIn(e.lineup_json), ...textsIn(e.extra_json), ...textsIn(e.types)); if (r.level) { bad.push({ slug: e.slug, title: e.title, org: e.org, level: r.level, words: r.hits.map((h) => h.word).join(", ") }); if (r.level === "block") await reportGuard({ orgId: e.gid, org: e.org, userId: "", phone: null, what: "Found by the check of all listings", title: e.title, slug: e.slug }, r); } }
  for (const g of orgs) { const r = checkText(g.name, g.bio_intro); if (r.level === "block") { bad.push({ slug: "", title: g.name, org: g.name, level: "block", words: r.hits.map((h) => h.word).join(", ") }); await reportGuard({ orgId: g.id, org: g.name, userId: "", phone: null, what: "Found by the check of all listings", title: g.name }, r); } }
  return { read: ev.length + orgs.length, bad };
}

const COLS = "r.id, r.kind, r.level, r.who, r.name, r.phone, r.organization_id, g.name AS org, r.event_slug, r.page, r.stage, r.device, r.body, r.detail_json, (r.shot IS NOT NULL) AS shot, r.status, r.times, r.unread, r.created_at, r.last_at";
const iso = (v: unknown) => new Date(v as string).toISOString();
function row(r: Record<string, unknown>, notes: Record<string, unknown>[], team: boolean): Report {
  return { id: String(r.id), kind: r.kind as Kind, level: r.level as Report["level"], who: String(r.who), name: String(r.name), phone: String(r.phone), orgId: team ? String(r.organization_id ?? "") : "", org: String(r.org ?? ""), event: String(r.event_slug), page: String(r.page), stage: String(r.stage), device: String(r.device), body: String(r.body), detail: team ? (r.detail_json as Record<string, unknown>) : {}, shot: Boolean(r.shot), status: r.status as Status, times: Number(r.times), unread: Boolean(r.unread), at: iso(r.created_at), lastAt: iso(r.last_at),
    notes: notes.filter((n) => n.report_id === r.id && (team || !n.inside)).map((n) => ({ id: String(n.id), team: Boolean(n.by_team), name: n.by_team && !team ? "NIGHTLIFEZ" : String(n.name), text: String(n.body), inside: Boolean(n.inside), at: iso(n.created_at) })) };
}
const notesOf = async (ids: string[]) => (ids.length ? (await (await db()).query("SELECT * FROM report_notes WHERE report_id = ANY($1::text[]) ORDER BY created_at", [ids])).rows : []);
export async function listReports(): Promise<{ reports: Report[]; open: number; high: number; phones: number }> {
  await importNotes().catch((e) => console.error("[notes]", e instanceof Error ? e.message : e));
  const pool = await db(), [r, n, p] = await Promise.all([pool.query(`SELECT ${COLS} FROM reports r LEFT JOIN organizations g ON g.id = r.organization_id ORDER BY (r.status <> 'DONE') DESC, r.last_at DESC LIMIT 400`), countOpen(), pool.query("SELECT COUNT(*)::int AS n FROM push_subs WHERE kind = 'TEAM'")]), notes = await notesOf(r.rows.map((x) => String(x.id)));
  return { reports: r.rows.map((x) => row(x, notes, true)), ...n, phones: p.rows[0].n };
}
export async function countOpen(): Promise<{ open: number; high: number }> { const r = (await (await db()).query("SELECT COUNT(*) FILTER (WHERE kind <> 'crash' OR level = 'high')::int AS open, COUNT(*) FILTER (WHERE level = 'high')::int AS high FROM reports WHERE status = 'NEW'")).rows[0]; return { open: r.open, high: r.high }; }
export async function shotOf(id: string): Promise<Buffer | null> { const r = (await (await db()).query("SELECT shot FROM reports WHERE id = $1", [id])).rows[0]; return r?.shot ?? null; }
/** The team answers. The person sees it in the app, on the phone, and on WhatsApp when the 24 hours are open. */
export async function answer(id: string, b: { text?: unknown; status?: unknown; inside?: unknown }, actor: Actor, name: string): Promise<{ whatsapp: boolean }> {
  const pool = await db(), r = (await pool.query("SELECT * FROM reports WHERE id = $1", [id])).rows[0]; if (!r) throw new Error("This report is not here any more.");
  const text = cut(b.text, 1000), status = b.status === undefined ? null : (String(b.status) as Status); if (status && !["NEW", "WORKING", "DONE"].includes(status)) throw new Error("Unknown state."); if (!text && !status) throw new Error("Please write something."); const inside = b.inside === true || r.kind === "crash" || r.kind === "guard" && !r.user_id;
  if (status === "NEW" && r.status === "DONE" && r.group_key && (await pool.query("SELECT 1 FROM reports WHERE group_key = $1 AND status <> 'DONE'", [r.group_key])).rowCount) throw new Error("The same thing came again already and is open in the list.");
  if (text) await pool.query("INSERT INTO report_notes (id, report_id, by_team, name, body, inside) VALUES ($1,$2,TRUE,$3,$4,$5)", [`rn_${crypto.randomUUID().slice(0, 12)}`, id, cut(name, 60), text, inside]);
  await pool.query("UPDATE reports SET status = COALESCE($2, CASE WHEN status = 'NEW' THEN 'WORKING' ELSE status END), unread = unread OR $3, done_at = CASE WHEN $2 = 'DONE' THEN NOW() ELSE done_at END WHERE id = $1", [id, status, Boolean(text) && !inside]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: status === "DONE" ? "REPORT_SOLVED" : text ? (inside ? "REPORT_NOTE" : "REPORT_ANSWERED") : "REPORT_STATE", targetType: "report", targetId: id });
  if (!text || inside) return { whatsapp: false };
  if (r.user_id) await pushTo("USER", [String(r.user_id)]);
  const proven = r.user_id ? (await pool.query("SELECT phone FROM users WHERE id = $1 AND phone_verified_at IS NOT NULL", [r.user_id])).rows[0]?.phone : null; if (!proven) return { whatsapp: false };
  return { whatsapp: await callBot<boolean>(String(proven).replace(/\D/g, ""), "notice", `💬 NIGHTLIFEZ answers your report:\n${text}`, { label: "Open my reports", url: "https://nightlifez.com/report" }).then((x) => x === true).catch(() => false) };
}
/** What this person told us before, with our answers. Without a login only with the secret his browser kept. */
export async function myReports(userId: string | null, keys: { id: string; secret: string }[]): Promise<Report[]> {
  const ok = keys.filter((k) => /^rp_[a-f0-9]{14}$/.test(k?.id) && /^[a-f0-9]{32}$/.test(k?.secret)).slice(0, 20), pool = await db();
  const r = await pool.query(`SELECT ${COLS} FROM reports r LEFT JOIN organizations g ON g.id = r.organization_id WHERE r.kind NOT IN ('guard','crash') AND (r.user_id = $1 OR EXISTS (SELECT 1 FROM unnest($2::text[], $3::text[]) AS k(i, s) WHERE k.i = r.id AND k.s = r.secret)) ORDER BY r.last_at DESC LIMIT 30`, [userId, ok.map((k) => k.id), ok.map((k) => k.secret)]);
  if (r.rows.some((x) => x.unread)) await pool.query("UPDATE reports SET unread = FALSE WHERE id = ANY($1::text[])", [r.rows.map((x) => x.id)]);
  return r.rows.length ? r.rows.map((x) => x).map(((notes) => (x: Record<string, unknown>) => row(x, notes, false))(await notesOf(r.rows.map((x) => String(x.id))))) : [];
}
export async function writeBack(userId: string | null, id: string, secret: string, raw: unknown): Promise<void> {
  const text = scrub(cut(raw, 1000)); if (text.length < 2) throw new Error("Please write something."); const pool = await db();
  const r = (await pool.query("SELECT * FROM reports WHERE id = $1 AND kind NOT IN ('guard','crash') AND ((user_id IS NOT NULL AND user_id = $2) OR (length($3) = 32 AND secret = $3))", [id, userId, secret])).rows[0]; if (!r) throw new Error("This report is not here any more.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM report_notes WHERE report_id = $1 AND NOT by_team", [id])).rows[0].n >= 30) throw new Error("Please send a new report.");
  await pool.query("INSERT INTO report_notes (id, report_id, by_team, name, body) VALUES ($1,$2,FALSE,$3,$4)", [`rn_${crypto.randomUUID().slice(0, 12)}`, id, r.name, text]);
  await pool.query("UPDATE reports SET status = 'NEW', last_at = NOW() WHERE id = $1", [id]); await tell(`🛟 ${r.name || "Somebody"} wrote back:\n“${text.slice(0, 200)}”`);
}
/** What the phone shows after a knock. */
export async function news(userId: string, forTeam: boolean): Promise<{ title: string; body: string; url: string; tag: string } | null> {
  const pool = await db();
  if (forTeam) { const r = (await pool.query("SELECT r.*, g.name AS org FROM reports r LEFT JOIN organizations g ON g.id = r.organization_id WHERE r.status = 'NEW' AND (r.kind <> 'crash' OR r.level = 'high') AND r.last_at > NOW() - INTERVAL '1 day' ORDER BY r.last_at DESC LIMIT 1")).rows[0]; if (r) return { title: r.kind === "guard" ? (r.level === "high" ? "Bad listing refused" : "Please check a listing") : r.kind === "crash" ? "An error comes again and again" : KINDS[r.kind as keyof typeof KINDS] ?? "New report", body: `${r.org || r.name || "Somebody"}: ${String(r.body).slice(0, 140)}`, url: "/admin#reports", tag: String(r.id) }; }
  const n = (await pool.query("SELECT n.body, r.id, r.who FROM reports r JOIN report_notes n ON n.report_id = r.id AND n.by_team AND NOT n.inside WHERE r.user_id = $1 AND r.unread ORDER BY n.created_at DESC LIMIT 1", [userId])).rows[0];
  return n ? { title: "NIGHTLIFEZ answered you", body: String(n.body).slice(0, 160), url: "/report", tag: String(n.id) } : null;
}
export async function unreadCount(userId: string): Promise<number> { return (await (await db()).query("SELECT COUNT(*)::int AS n FROM reports WHERE user_id = $1 AND unread", [userId])).rows[0].n; }
