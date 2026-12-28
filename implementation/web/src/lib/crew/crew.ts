import crypto from "node:crypto";
import type { PoolClient } from "pg";
import type { AuthSessionView } from "@nightlifez/shared";
import { recordAuditLog } from "../authStore.ts";
import { callBot } from "../marketplace/bridge.ts";
import { HOUSE_ORG_ID } from "../marketplace/config.ts";
import { buyerPrice } from "../marketplace/fee.ts";
import { readExtras } from "../marketplace/events.ts";
import { checkText } from "../marketplace/guard.ts";
import { syncSoon } from "../marketplace/orders.ts";
import { db, tx, type Actor } from "../marketplace/organisers.ts";
import { pushTo } from "../marketplace/push.ts";
import { addReport, shotType, sniffPhoto } from "../marketplace/reports.ts";
import { ageGroup, chatProblem, cleanQuiz, COLOURS, dailyOf, dayNo, HOLD_H, match, type Quiz, SIZE, typeOf, WORDS } from "./play.ts";

/**
 * Crew: four people who do not know each other go to one event together.
 * A seat is free to take and shows only a mask (night type, age group, answers). Names, photos and the chat open between people who both have a ticket.
 * A phone number is never shown to anybody. "No" is never told to anybody.
 */
export type Who = "MIX" | "WOMEN" | "MEN";
export interface Person { id: string; type: string; quiz: Quiz; name: string; gender: string; age: number; insta: string; photo: boolean; paused: boolean }
export interface Mask { type: string; age: string; gender: string; ticket: boolean; match: number | null }
export interface CrewCard { id: string; slug: string; title: string; when: string; place: string; city: string; photo: string; starts: string; who: Who; seats: Mask[]; free: number; match: number | null; fits: boolean }
export interface RoomSeat extends Mask { sid: string; me: boolean; name: string; photo: boolean; topics: string[]; hidden: boolean; answer: number | null; vote: boolean | null; mate: boolean }
export interface Room { id: string; slug: string; title: string; when: string; place: string; city: string; photo: string; starts: string; ends: string; who: Who; phase: "before" | "today" | "after" | "closed"; mine: boolean; ticket: boolean; hold: string; seats: RoomSeat[]; free: number; fits: string; daily: { q: string; a: string[]; mine: number | null } | null; lines: { id: number; sid: string; text: string; at: string }[]; word: string; colour: string }
export interface Mate { sid: string; name: string; type: string; photo: boolean; insta: string; met: string; next: { id: string; title: string; when: string; free: number }[] }
export interface MyCrew { off: boolean; me: Person | null; /** what we know from his bookings, to fill in the form */ know: { name: string; gender: string; age: number | null }; crews: { id: string; title: string; when: string; photo: string; taken: number; ticket: boolean; hold: string; phase: Room["phase"] }[]; mates: Mate[]; news: { title: string; body: string; url: string; at: string }[] }

const OFF_KEY = "crew", say = (e: string) => new Error(e), hex = (n: number) => crypto.randomBytes(n).toString("hex");
export async function crewOff(): Promise<boolean> { return (await (await db()).query("SELECT value FROM market_settings WHERE key = $1", [OFF_KEY])).rows[0]?.value === "off"; }
const digits = (p: string) => p.replace(/\D/g, "");
const userOf = (s: AuthSessionView) => { const u = s.user; if (!u?.phone || !u.phoneVerifiedAt) throw say("Please log in with your WhatsApp number."); return { id: u.id, phone: u.phone, wa: digits(u.phone) }; };
/** Has the person u a valid ticket (or a confirmed reservation) for the night of crew c? Read fresh each time, so a refund closes the door again. */
const TICKET = (u = "u", c = "c") => `(EXISTS (SELECT 1 FROM market_orders o WHERE o.phone IN (${u}.phone, ltrim(${u}.phone,'+')) AND o.kind = 'TICKET' AND NOT o.is_test AND o.refund_state = 'NONE' AND (o.event_id = ${c}.event_id OR (${c}.house AND o.organization_id = '${HOUSE_ORG_ID}' AND o.event_name = ${c}.title AND (o.event_date IS NULL OR o.event_date = (${c}.starts_at AT TIME ZONE 'Asia/Kolkata')::date) AND (${c}.sole OR strpos(lower(o.place), lower(${c}.place)) > 0 OR strpos(lower(${c}.place), lower(o.place)) > 0))))
  OR EXISTS (SELECT 1 FROM market_reservations r WHERE r.event_id = ${c}.event_id AND r.status = 'YES' AND r.phone = right(${u}.phone, 10)))`;
/** A seat without a ticket is kept for one day. After that somebody else may have it. */
const SITS = (s = "s", u = "u", c = "c") => `(${s}.left_at IS NULL AND (${s}.hold_until > NOW() OR ${TICKET(u, c)}))`;
const NO_BLOCK = (a: string, b: string) => `NOT EXISTS (SELECT 1 FROM crew_blocks k WHERE (k.user_id = ${a} AND k.other_id = ${b}) OR (k.user_id = ${b} AND k.other_id = ${a}))`;
interface SeatRow { crew_id: string; user_id: string; sid: string; hold_until: Date; joined_at: Date; type: string; quiz_json: Quiz; name: string; gender: string; born_year: number; has_photo: boolean; state: string; ticket: boolean; phone: string }
const SEATS = (where: string) => `SELECT s.crew_id, s.user_id, s.sid, s.hold_until, s.joined_at, p.type, p.quiz_json, p.name, p.gender, p.born_year, (p.photo IS NOT NULL) AS has_photo, p.state, u.phone, ${TICKET()} AS ticket FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id JOIN crew_people p ON p.user_id = s.user_id WHERE ${SITS()} AND p.state = 'OK' AND u.status <> 'SUSPENDED' AND ${where} ORDER BY s.joined_at, s.sid`;
const ageOf = (born: number) => new Date().getFullYear() - born;
const mask = (r: SeatRow, me: Quiz | null): Mask => ({ type: r.type, age: ageGroup(ageOf(r.born_year)), gender: r.gender, ticket: r.ticket, match: me ? match(me, r.quiz_json) : null });
/** May this person take a place here? Empty = yes. In a mixed crew there are never more than two men, so a woman never sits alone with three. */
export function fitProblem(who: Who, gender: string, seated: string[]): string {
  if (who === "WOMEN" && gender !== "Woman") return "This crew is only for women."; if (who === "MEN" && gender !== "Man") return "This crew is only for men.";
  if (seated.length >= SIZE) return "All four seats are taken."; if (who === "MIX" && gender === "Man" && seated.filter((g) => g === "Man").length >= 2) return "The two seats for men are taken here. Two are kept for women."; return "";
}

/* ---- the person ---- */
const personRow = async (id: string) => (await (await db()).query("SELECT p.*, (p.photo IS NOT NULL) AS has_photo FROM crew_people p WHERE p.user_id = $1", [id])).rows[0];
const toPerson = (r: Record<string, unknown>): Person => ({ id: String(r.user_id), type: String(r.type), quiz: r.quiz_json as Quiz, name: String(r.name), gender: String(r.gender), age: ageOf(r.born_year as number), insta: String(r.insta), photo: Boolean(r.has_photo), paused: r.state === "PAUSED" });
async function person(s: AuthSessionView): Promise<Person> { if (await crewOff()) throw say("Crew is closed for the moment."); const u = userOf(s), r = await personRow(u.id); if (!r || r.state === "GONE") throw say("Please answer the questions first."); if (r.state === "PAUSED") throw say("Your place in Crew is on hold while our team looks at a report. Please write to us on WhatsApp."); return toPerson(r); }
/** Saves the answers and who somebody is. Man or woman is fixed after the first time, because women-only crews depend on it. */
export async function savePerson(s: AuthSessionView, raw: Record<string, unknown>): Promise<void> {
  if (await crewOff()) throw say("Crew is closed for the moment."); const u = userOf(s), quiz = cleanQuiz(raw.quiz), pool = await db(), old = await personRow(u.id); if (!quiz) throw say("Please answer all questions.");
  if (old?.state === "PAUSED") throw say("Your place in Crew is on hold while our team looks at a report. Please write to us on WhatsApp.");
  const name = (String(raw.name ?? "").trim().split(/\s+/)[0] ?? "").replace(/[^\p{L}\p{M}'’-]/gu, "").slice(0, 20), age = Number(raw.age), gender = old ? String(old.gender) : String(raw.gender ?? "");
  if (name.length < 2 || checkText(name).level === "block") throw say("Please type your first name."); if (!Number.isInteger(age) || age < 21 || age > 99) throw say("Crew is for people from 21 up."); if (!["Man", "Woman", "Other"].includes(gender)) throw say("Please choose Man, Woman or Other."); if (!old && raw.rules !== true) throw say("Please say yes to the crew rules.");
  if (!old) { const seen = (await pool.query("SELECT DISTINCT gender FROM market_orders WHERE phone IN ($1,$2) AND NOT is_test AND gender IN ('Man','Woman','Other')", [u.wa, `+${u.wa}`])).rows.map((r) => String(r.gender)); if (seen.length && !seen.includes(gender)) throw say(`Your tickets say “${seen[0]}”. If that is wrong, please write to us on WhatsApp.`); }
  await pool.query("INSERT INTO crew_people (user_id, type, quiz_json, name, gender, born_year) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id) DO UPDATE SET type = $2, quiz_json = $3, name = $4, born_year = $6, state = CASE WHEN crew_people.state = 'GONE' THEN 'OK' ELSE crew_people.state END, seen_at = NOW()", [u.id, typeOf(quiz.a).id, JSON.stringify(quiz), name, gender, new Date().getFullYear() - age]);
  await pool.query("INSERT INTO guest_profiles (user_id, name, gender, born_year, city) SELECT $1,$2,$3,$4, COALESCE(preferred_city_slug,'bengaluru') FROM users WHERE id = $1 ON CONFLICT (user_id) DO NOTHING", [u.id, name, gender, new Date().getFullYear() - age]);
}
/** The Instagram name (only mates see it) and the photo (only people with a ticket in the same crew, and mates). */
export async function saveLook(s: AuthSessionView, raw: Record<string, unknown>, photo: Buffer | null): Promise<void> {
  const p = await person(s), pool = await db();
  if (raw.insta !== undefined) { const i = String(raw.insta ?? "").trim().replace(/^.*instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, ""); if (!/^([A-Za-z0-9._]{2,30})?$/.test(i)) throw say("This Instagram name does not look right."); await pool.query("UPDATE crew_people SET insta = $2 WHERE user_id = $1", [p.id, i]); }
  if (raw.nophoto === true || raw.nophoto === "1") await pool.query("UPDATE crew_people SET photo = NULL WHERE user_id = $1", [p.id]);
  if (photo) { if (photo.length > 90_000 || !sniffPhoto(photo)) throw say("Please try another photo."); await pool.query("UPDATE crew_people SET photo = $2 WHERE user_id = $1", [p.id, photo]); }
}
/** Everything about the person goes. Only "on hold" stays, so nobody gets rid of a report this way. */
export async function forgetMe(s: AuthSessionView): Promise<void> {
  const u = userOf(s); await tx(async (c) => {
    for (const t of ["crew_seats", "crew_lines", "crew_answers", "crew_votes", "crew_news"]) await c.query(`DELETE FROM ${t} WHERE user_id = $1`, [u.id]); await c.query("DELETE FROM crew_votes WHERE other_id = $1", [u.id]); await c.query("DELETE FROM crew_mates WHERE a = $1 OR b = $1", [u.id]);
    await c.query("DELETE FROM crew_people WHERE user_id = $1 AND state <> 'PAUSED'", [u.id]); await c.query("UPDATE crew_people SET photo = NULL, insta = '', name = 'Guest' WHERE user_id = $1", [u.id]); });
}

/* ---- news ---- */
/** To the bell of the page, to the phone, and into the WhatsApp chat when that is open. Never throws. */
export async function tell(ids: string[], title: string, body: string, url: string, chat = true, button = "Open my crew"): Promise<void> {
  if (!ids.length) return;
  try {
    const pool = await db(); await pool.query("INSERT INTO crew_news (user_id, title, body, url) SELECT x, $2, $3, $4 FROM unnest($1::text[]) x", [ids, title, body, url]); const jobs: Promise<unknown>[] = [pushTo("USER", ids)];
    if (chat) for (const r of (await pool.query("SELECT phone FROM users WHERE id = ANY($1::text[]) AND phone IS NOT NULL", [ids])).rows) jobs.push(callBot(digits(String(r.phone)), "notice", `${title}\n${body}`.slice(0, 600), { label: button, url: `https://nightlifez.com${url}` }).catch(() => null));
    await Promise.all(jobs);
  } catch (e) { console.error("[crew] tell", e instanceof Error ? e.message : e); }
}
/** The text for a phone that was just knocked on. */
export async function crewNews(userId: string, minutes: number): Promise<{ title: string; body: string; url: string; tag: string } | null> { const r = (await (await db()).query("SELECT * FROM crew_news WHERE user_id = $1 AND at > NOW() - make_interval(mins => $2::int) ORDER BY id DESC LIMIT 1", [userId, minutes])).rows[0]; return r ? { title: String(r.title), body: String(r.body), url: String(r.url), tag: `crew-${r.url}` } : null; }

/* ---- events that a crew can go to ---- */
const NOT_HERE = /^(speed-meets|speed-strangers-affair|meet-and-mingle|secret-relation|flirt-and-connect)(-|$)|-pass$|^party-entry$|^bring-a-friend$/;
export interface CrewEvent { id: string; slug: string; title: string; when: string; place: string; city: string; photo: string; starts: string; ends: string; price: number; house: boolean }
const EVENTS = `SELECT e.id, e.slug, e.title, e.date_label, e.venue_name, e.city_slug, e.artwork_url, e.starts_at, e.ends_at, e.extra_json, e.organization_id, (SELECT MIN(t.price_inr) FROM ticket_tiers t WHERE t.event_id = e.id) AS price FROM events e JOIN organizations g ON g.id = e.organization_id
  WHERE e.lifecycle_status = 'PUBLISHED' AND e.visibility = 'PUBLIC' AND g.approval_status = 'APPROVED' AND e.starts_at > NOW() AND e.starts_at < NOW() + INTERVAL '75 days' AND e.ends_at < e.starts_at + INTERVAL '4 days'`;
/** Not for our own meeting nights (they find you people anyway), online events, memberships and passes without one date. */
const good = (r: Record<string, unknown>) => { const x = readExtras(r.extra_json), house = r.organization_id === HOUSE_ORG_ID; return x.crew && !x.online && !x.approve && (x.kind === "event" || x.kind === "class") && !(house && (NOT_HERE.test(String(r.slug)) || /^Place confirmed|\+ \d+ more$/.test(String(r.venue_name)))); };
const toEvent = (r: Record<string, unknown>): CrewEvent => ({ id: String(r.id), slug: String(r.slug), title: String(r.title), when: String(r.date_label), place: String(r.venue_name), city: String(r.city_slug), photo: String(r.artwork_url ?? ""), starts: new Date(r.starts_at as string).toISOString(), ends: new Date(r.ends_at as string).toISOString(), price: Number(r.price ?? 0), house: r.organization_id === HOUSE_ORG_ID });
export async function crewEvents(): Promise<CrewEvent[]> { return (await (await db()).query(`${EVENTS} ORDER BY e.starts_at, e.slug LIMIT 500`)).rows.filter(good).map(toEvent); }

/** What the page needs to choose a night. Our own prices are final, on an organiser's price comes the booking fee. */
export async function crewPicks(): Promise<{ slug: string; title: string; when: string; place: string; city: string; photo: string; price: number }[]> { return (await crewEvents()).map((e) => ({ slug: e.slug, title: e.title, when: e.when, place: e.place, city: e.city, photo: e.photo, price: e.house ? e.price : e.price && buyerPrice(e.price) })); }

/* ---- crews ---- */
const CREW_OPEN = "c.state = 'OPEN' AND c.starts_at > NOW()";
const cardOf = (c: Record<string, unknown>, seats: SeatRow[], me: { quiz: Quiz | null; gender: string } | null): CrewCard => {
  const m = me?.quiz ? seats.map((s) => match(me.quiz!, s.quiz_json)) : []; return { id: String(c.id), slug: String(c.slug), title: String(c.title), when: String(c.label), place: String(c.place), city: String(c.city), photo: String(c.photo), starts: new Date(c.starts_at as string).toISOString(), who: c.who as Who, seats: seats.map((s) => mask(s, me?.quiz ?? null)), free: Math.max(0, SIZE - seats.length), match: m.length ? Math.round(m.reduce((a, b) => a + b, 0) / m.length) : null, fits: !me?.gender || !fitProblem(c.who as Who, me.gender, seats.map((s) => s.gender)) };
};
/** Crews with a free seat. Without a login only masks are shown, and the match is worked out from the answers the phone sends along. */
export async function openCrews(s: AuthSessionView | null, o: { slug?: string; quiz?: Quiz | null }): Promise<CrewCard[]> {
  if (await crewOff()) return []; const pool = await db(), id = s?.user?.id ?? null, mine = id ? await personRow(id) : null, me = mine && mine.state === "OK" ? { quiz: mine.quiz_json as Quiz, gender: String(mine.gender) } : { quiz: o.quiz ?? null, gender: "" };
  const crews = (await pool.query(`SELECT c.* FROM crews c WHERE ${CREW_OPEN} AND ($1::text IS NULL OR c.slug = $1) AND ($2::text IS NULL OR (NOT EXISTS (SELECT 1 FROM crew_seats s WHERE s.crew_id = c.id AND s.user_id = $2 AND s.left_at IS NULL AND s.hold_until > NOW()) AND NOT EXISTS (SELECT 1 FROM crew_seats s WHERE s.crew_id = c.id AND s.left_at IS NULL AND NOT ${NO_BLOCK("s.user_id", "$2")}))) ORDER BY c.starts_at, c.created_at LIMIT 120`, [o.slug ?? null, id])).rows;
  if (!crews.length) return []; const seats = (await pool.query(SEATS("s.crew_id = ANY($1::text[])"), [crews.map((c) => c.id)])).rows as SeatRow[];
  return crews.map((c) => cardOf(c, seats.filter((x) => x.crew_id === c.id), me)).filter((c) => c.free > 0 && c.seats.length > 0 && c.fits).sort((a, b) => (b.match ?? 0) - (a.match ?? 0) || b.seats.length - a.seats.length || a.starts.localeCompare(b.starts)).slice(0, 40);
}
async function mayTakeSeat(c: PoolClient, p: Person, eventId: string, crewId: string | null): Promise<void> {
  const l = (await c.query(`SELECT s.crew_id, c.event_id, ${TICKET()} AS ticket FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id WHERE s.user_id = $1 AND c.state = 'OPEN' AND c.ends_at > NOW() AND ${SITS()}`, [p.id])).rows;
  if (l.some((x) => x.event_id === eventId && x.crew_id !== crewId)) throw say("You sit in another crew for this night already. Leave it first."); if (l.filter((x) => !x.ticket && x.crew_id !== crewId).length >= 3) throw say("You hold 3 seats without a ticket. Get a ticket for one, or give one back.");
}
const HOLD = `LEAST(NOW() + INTERVAL '${HOLD_H} hours', $4::timestamptz)`;
export async function startCrew(s: AuthSessionView, slug: string, who: unknown): Promise<string> {
  const p = await person(s), w = String(who) as Who; if (!["MIX", "WOMEN", "MEN"].includes(w)) throw say("Please choose who can sit with you."); const no = fitProblem(w, p.gender, []); if (no) throw say(no);
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`crew:${p.id}`]); const r = (await c.query(`${EVENTS} AND e.slug = $1`, [slug])).rows[0]; if (!r || !good(r)) throw say("A crew cannot go to this event."); const e = toEvent(r); await mayTakeSeat(c, p, e.id, null);
    if ((await c.query("SELECT COUNT(*)::int AS n FROM crews WHERE made_by = $1 AND created_at > NOW() - INTERVAL '1 day'", [p.id])).rows[0].n >= 6) throw say("You started many crews today. Please sit down in one of them, or come back tomorrow.");
    const id = `cw_${hex(6)}`, sole = (await c.query("SELECT COUNT(*)::int AS n FROM events WHERE title = $1 AND (starts_at AT TIME ZONE 'Asia/Kolkata')::date = ($2::timestamptz AT TIME ZONE 'Asia/Kolkata')::date AND lifecycle_status = 'PUBLISHED'", [e.title, e.starts])).rows[0].n <= 1;
    await c.query("INSERT INTO crews (id, event_id, house, sole, slug, title, label, place, city, photo, starts_at, ends_at, who, word, colour, made_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)", [id, e.id, e.house, sole, e.slug, e.title, e.when, e.place, e.city, e.photo, e.starts, e.ends, w, WORDS[crypto.randomInt(WORDS.length)], COLOURS[crypto.randomInt(COLOURS.length)]![0], p.id]);
    await c.query(`INSERT INTO crew_seats (crew_id, user_id, sid, hold_until) VALUES ($1,$2,$3,${HOLD})`, [id, p.id, `st_${hex(8)}`, e.starts]); return id;
  });
}
export async function sit(s: AuthSessionView, crewId: string): Promise<void> {
  const p = await person(s);
  const out = await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`crew:${p.id}`]); const crew = (await c.query(`SELECT c.* FROM crews c WHERE c.id = $1 AND ${CREW_OPEN} FOR UPDATE`, [crewId])).rows[0]; if (!crew) throw say("This crew is closed. Please choose another one.");
    const seats = (await c.query(SEATS("s.crew_id = $1"), [crewId])).rows as SeatRow[]; if (seats.some((x) => x.user_id === p.id)) return null;
    if (seats.length && !(await c.query(`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM unnest($2::text[]) x WHERE NOT ${NO_BLOCK("x", "$1::text")})`, [p.id, seats.map((x) => x.user_id)])).rowCount) throw say("This crew is closed. Please choose another one."); // never says why
    const no = fitProblem(crew.who, p.gender, seats.map((x) => x.gender)); if (no) throw say(no); await mayTakeSeat(c, p, String(crew.event_id), crewId);
    // a seat that ran out may be taken again, but not kept for free day after day
    const was = (await c.query("SELECT joined_at FROM crew_seats WHERE crew_id = $1 AND user_id = $2", [crewId, p.id])).rows[0]; if (was && Date.now() - new Date(was.joined_at).getTime() > 72 * 36e5 && !(await c.query(`SELECT 1 FROM crews c, users u WHERE c.id = $1 AND u.id = $2 AND ${TICKET()}`, [crewId, p.id])).rowCount) throw say("You held this seat for three days. Get your ticket first, then sit down again.");
    await c.query(`INSERT INTO crew_seats (crew_id, user_id, sid, hold_until) VALUES ($1,$2,$3,${HOLD}) ON CONFLICT (crew_id, user_id) DO UPDATE SET left_at = NULL, hold_until = EXCLUDED.hold_until`, [crewId, p.id, `st_${hex(8)}`, crew.starts_at]); return { crew, seats };
  }); if (!out) return;
  const n = out.seats.length + 1; await tell(out.seats.map((x) => x.user_id), n >= SIZE ? "🎉 Your crew is full: 4 of 4" : `👀 Somebody new sat down: ${n} of 4`, n >= SIZE ? `${out.crew.title}, ${out.crew.label}. Get your ticket and see who they are.` : `${out.crew.title}. See how well you fit together.`, `/crew?c=${crewId}`);
}
export async function leave(s: AuthSessionView, crewId: string): Promise<void> { const u = userOf(s); await (await db()).query("UPDATE crew_seats SET left_at = NOW() WHERE crew_id = $1 AND user_id = $2 AND left_at IS NULL", [crewId, u.id]); }

const phaseOf = (c: Record<string, unknown>, now = Date.now()): Room["phase"] => { const a = new Date(c.starts_at as string).getTime(), b = new Date(c.ends_at as string).getTime(); return c.state === "CLOSED" ? "closed" : now > b ? "after" : now > a - 14 * 36e5 ? "today" : "before"; };
/** One crew as this person may see it. */
export async function room(s: AuthSessionView | null, crewId: string, quiz: Quiz | null = null): Promise<Room | null> {
  if (await crewOff()) return null; const pool = await db(), id = s?.user?.phoneVerifiedAt ? s.user.id : null, crew = (await pool.query("SELECT * FROM crews WHERE id = $1 AND ends_at > NOW() - INTERVAL '8 days'", [crewId])).rows[0]; if (!crew) return null;
  if (id) await syncSoon().catch(() => 0); // a ticket bought a minute ago opens the names at once
  const all = (await pool.query(SEATS("s.crew_id = $1"), [crewId])).rows as SeatRow[], mine = id ? all.find((x) => x.user_id === id) : undefined, me = id ? await personRow(id) : null, q = (me?.quiz_json as Quiz | undefined) ?? quiz, phase = phaseOf(crew);
  if (!mine && phase !== "before" && phase !== "today") return null;
  const hiddenIds = new Set(id ? (await pool.query("SELECT CASE WHEN user_id = $1 THEN other_id ELSE user_id END AS x FROM crew_blocks WHERE user_id = $1 OR other_id = $1", [id])).rows.map((r) => String(r.x)) : []); if (!mine && all.some((x) => hiddenIds.has(x.user_id))) return null;
  const open = Boolean(mine?.ticket), day = dayNo(), [ans, votes, mates, lines] = mine ? await Promise.all([pool.query("SELECT user_id, choice FROM crew_answers WHERE crew_id = $1 AND day = $2", [crewId, day]), pool.query("SELECT other_id, yes FROM crew_votes WHERE crew_id = $1 AND user_id = $2", [crewId, id]), pool.query("SELECT CASE WHEN a = $1 THEN b ELSE a END AS x FROM crew_mates WHERE a = $1 OR b = $1", [id]), open && phase !== "closed" ? pool.query("SELECT l.id, l.user_id, l.body, l.at FROM crew_lines l WHERE l.crew_id = $1 ORDER BY l.id DESC LIMIT 100", [crewId]) : { rows: [] }]) : [{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }];
  const answered = ans.rows.find((r) => r.user_id === id)?.choice as number | undefined, mateIds = new Set(mates.rows.map((r) => String(r.x)));
  const seats = all.map((x): RoomSeat => { const hidden = hiddenIds.has(x.user_id), self = x.user_id === id, see = self || (open && x.ticket && !hidden); return { ...mask(x, self ? null : q ?? null), sid: mine ? x.sid : "", me: self, name: see ? x.name : "", photo: see && x.has_photo, topics: x.quiz_json.topics, hidden, answer: answered !== undefined && !hidden ? (ans.rows.find((r) => r.user_id === x.user_id)?.choice ?? null) : null, vote: votes.rows.find((r) => r.other_id === x.user_id)?.yes ?? null, mate: mateIds.has(x.user_id) }; });
  const sidOf = new Map(all.map((x) => [x.user_id, x.sid])); if (mine) await pool.query("UPDATE crew_people SET seen_at = NOW() WHERE user_id = $1 AND seen_at < NOW() - INTERVAL '10 minutes'", [id]);
  return { id: crewId, slug: String(crew.slug), title: String(crew.title), when: String(crew.label), place: String(crew.place), city: String(crew.city), photo: String(crew.photo), starts: new Date(crew.starts_at).toISOString(), ends: new Date(crew.ends_at).toISOString(), who: crew.who, phase, mine: Boolean(mine), ticket: open, hold: mine && !open ? new Date(mine.hold_until).toISOString() : "", seats, free: Math.max(0, SIZE - all.length), fits: mine ? "" : fitProblem(crew.who, me ? String(me.gender) : crew.who === "MEN" ? "Man" : "Woman", all.map((x) => x.gender)),
    daily: mine && (phase === "before" || phase === "today") ? { ...dailyOf(crewId, day), mine: answered ?? null } : null, lines: lines.rows.filter((l) => sidOf.has(String(l.user_id)) && !hiddenIds.has(String(l.user_id))).reverse().map((l) => ({ id: Number(l.id), sid: sidOf.get(String(l.user_id))!, text: String(l.body), at: new Date(l.at).toISOString() })), word: open ? String(crew.word) : "", colour: open ? String(crew.colour) : "" };
}
/** The seat of this person in this crew, or an error. */
async function mySeat(s: AuthSessionView, crewId: string): Promise<{ p: Person; crew: Record<string, unknown>; seats: SeatRow[]; me: SeatRow }> {
  const p = await person(s), pool = await db(), crew = (await pool.query("SELECT * FROM crews WHERE id = $1 AND state = 'OPEN' AND ends_at > NOW() - INTERVAL '8 days'", [crewId])).rows[0], seats = crew ? ((await pool.query(SEATS("s.crew_id = $1"), [crewId])).rows as SeatRow[]) : [], me = seats.find((x) => x.user_id === p.id); if (!crew || !me) throw say("You have no seat in this crew."); return { p, crew, seats, me };
}
export async function answerDaily(s: AuthSessionView, crewId: string, choice: unknown): Promise<void> {
  const { p, crew } = await mySeat(s, crewId), day = dayNo(), n = Number(choice); if (phaseOf(crew) === "after") throw say("This night is over."); if (!Number.isInteger(n) || n < 0 || n >= dailyOf(crewId, day).a.length) throw say("Please choose one answer.");
  await (await db()).query("INSERT INTO crew_answers (crew_id, user_id, day, choice) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [crewId, p.id, day, n]);
}
export async function write(s: AuthSessionView, crewId: string, raw: unknown): Promise<void> {
  const { p, crew, seats, me } = await mySeat(s, crewId), text = String(raw ?? "").replace(/[\u0000-\u0009\u000b-\u001f\u200b-\u200f\u202a-\u202e]/g, "").trim().slice(0, 300); if (!me.ticket) throw say("The chat opens with your ticket."); if (!text) throw say("Please write something."); if (Date.now() > new Date(crew.ends_at as string).getTime() + 2 * 864e5) throw say("This chat is closed.");
  const no = chatProblem(text); if (no) throw say(no); if (checkText(text).level === "block") throw say("This cannot be sent here. Please keep it friendly.");
  const pool = await db(), quiet = !(await pool.query("SELECT 1 FROM crew_lines WHERE crew_id = $1 AND at > NOW() - INTERVAL '15 minutes' LIMIT 1", [crewId])).rowCount; await pool.query("INSERT INTO crew_lines (crew_id, user_id, body) VALUES ($1,$2,$3)", [crewId, p.id, text]); await pool.query("DELETE FROM crew_lines WHERE crew_id = $1 AND id <= (SELECT id FROM crew_lines WHERE crew_id = $1 ORDER BY id DESC OFFSET 300 LIMIT 1)", [crewId]);
  if (quiet) { const others = seats.filter((x) => x.user_id !== p.id && x.ticket).map((x) => x.user_id), ok = others.length ? (await pool.query(`SELECT x FROM unnest($2::text[]) x WHERE ${NO_BLOCK("x", "$1::text")}`, [p.id, others])).rows.map((r) => String(r.x)) : []; await tell(ok, `💬 ${p.name} wrote in your crew`, String(crew.title), `/crew?c=${crewId}`, false); }
}
/** "Go again?" after the night. Two times yes makes mates. Any other result is told to nobody. */
export async function vote(s: AuthSessionView, crewId: string, sid: unknown, yes: unknown): Promise<{ mate: boolean }> {
  const { p, crew, seats, me } = await mySeat(s, crewId), o = seats.find((x) => x.sid === String(sid)); if (phaseOf(crew) !== "after") throw say("This opens after the night."); if (!me.ticket || !o?.ticket || o.user_id === p.id || typeof yes !== "boolean") throw say("Please choose somebody from your crew.");
  const made = await tx(async (c) => { const [a, b] = [p.id, o.user_id].sort() as [string, string]; await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`mates:${a}:${b}`]); await c.query("INSERT INTO crew_votes (crew_id, user_id, other_id, yes) VALUES ($1,$2,$3,$4) ON CONFLICT (crew_id, user_id, other_id) DO UPDATE SET yes = $4", [crewId, p.id, o.user_id, yes]);
    if (!yes || !(await c.query("SELECT 1 FROM crew_votes WHERE crew_id = $1 AND user_id = $2 AND other_id = $3 AND yes", [crewId, o.user_id, p.id])).rowCount || !(await c.query(`SELECT 1 WHERE ${NO_BLOCK("$1::text", "$2::text")}`, [a, b])).rowCount) return false; return Boolean((await c.query("INSERT INTO crew_mates (a, b, crew_id, met) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [a, b, crewId, String(crew.title)])).rowCount); });
  if (made) { await tell([p.id], `🤝 You and ${o.name} are mates now`, "You both said yes. See where the other one goes next.", "/crew?mates=1", false); await tell([o.user_id], `🤝 You and ${p.name} are mates now`, "You both said yes. See where the other one goes next.", "/crew?mates=1"); } return { mate: made };
}
/** Block, with or without a report. Two different people who report somebody put him on hold until our team has looked. */
export async function block(s: AuthSessionView, crewId: string, sid: unknown, report: unknown): Promise<void> {
  const u = userOf(s), pool = await db(), o = (await pool.query("SELECT o.user_id, c.slug, c.title FROM crew_seats o JOIN crew_seats m ON m.crew_id = o.crew_id AND m.user_id = $1 JOIN crews c ON c.id = o.crew_id WHERE ($2 = '' OR o.crew_id = $2) AND o.sid = $3 AND o.user_id <> $1", [u.id, crewId, String(sid)])).rows[0]; if (!o) throw say("This person is not in your crew."); const text = String(report ?? "").trim().slice(0, 600);
  await pool.query("INSERT INTO crew_blocks (user_id, other_id, reported, crew_id) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, other_id) DO UPDATE SET reported = crew_blocks.reported OR $3", [u.id, o.user_id, Boolean(text), crewId || null]); await pool.query("DELETE FROM crew_mates WHERE (a = $1 AND b = $2) OR (a = $2 AND b = $1)", [u.id, o.user_id]);
  if (!text) return; const n = (await pool.query("SELECT COUNT(*)::int AS n FROM crew_blocks WHERE other_id = $1 AND reported AND at > NOW() - INTERVAL '90 days'", [o.user_id])).rows[0].n as number;
  if (n >= 2) await pool.query("UPDATE crew_people SET state = 'PAUSED' WHERE user_id = $1 AND state = 'OK'", [o.user_id]);
  await addReport(s, { kind: "spam", text, page: `/crew?c=${crewId}`, stage: `Crew ${crewId}: a guest reports another guest${n >= 2 ? " (on hold now)" : ""}`, event: o.slug }, null).catch((e) => { if (!/have this already/.test(String(e))) throw e; });
}
/** The small photo of somebody: himself, a mate, or two people with a ticket in the same crew. */
export async function photoOf(s: AuthSessionView, sid: string): Promise<{ bytes: Buffer; type: string } | null> {
  const u = userOf(s), pool = await db(), r = (await pool.query(`SELECT s.user_id, s.crew_id, p.photo, p.state, ${TICKET()} AS ticket, EXISTS (SELECT 1 FROM crew_mates m WHERE (m.a = $2 AND m.b = s.user_id) OR (m.b = $2 AND m.a = s.user_id)) AS mate, ${NO_BLOCK("s.user_id", "$2")} AS free FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id JOIN crew_people p ON p.user_id = s.user_id WHERE s.sid = $1`, [sid, u.id])).rows[0]; if (!r?.photo) return null;
  if (r.user_id !== u.id) { if (!r.free || r.state !== "OK") return null; if (!r.mate && !(r.ticket && (await pool.query(`SELECT 1 FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id JOIN crew_people p ON p.user_id = s.user_id WHERE s.crew_id = $1 AND s.user_id = $2 AND s.left_at IS NULL AND p.state = 'OK' AND ${TICKET()}`, [r.crew_id, u.id])).rowCount)) return null; } return { bytes: r.photo, type: shotType(r.photo) };
}
export async function myCrew(s: AuthSessionView): Promise<MyCrew> {
  const u = userOf(s), pool = await db(), off = await crewOff(), me = await personRow(u.id), alive = me && me.state !== "GONE"; await syncSoon().catch(() => 0);
  const [known, seats, mates, news] = await Promise.all([
    alive ? null : pool.query("SELECT COALESCE(p.name, o.buyer) AS name, COALESCE(p.gender, o.gender) AS gender, COALESCE(EXTRACT(YEAR FROM NOW())::int - p.born_year, o.age) AS age FROM (SELECT 1) x LEFT JOIN guest_profiles p ON p.user_id = $1 LEFT JOIN LATERAL (SELECT buyer, gender, age FROM market_orders WHERE phone IN ($2,$3) AND NOT is_test ORDER BY paid_at DESC LIMIT 1) o ON TRUE", [u.id, u.wa, `+${u.wa}`]),
    pool.query(`SELECT c.*, s.hold_until, ${TICKET()} AS ticket, (SELECT COUNT(*)::int FROM crew_seats s2 JOIN users u2 ON u2.id = s2.user_id JOIN crew_people p2 ON p2.user_id = s2.user_id WHERE s2.crew_id = c.id AND p2.state = 'OK' AND ${SITS("s2", "u2", "c")}) AS taken FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id WHERE s.user_id = $1 AND c.state = 'OPEN' AND c.ends_at > NOW() - INTERVAL '7 days' AND ${SITS()} ORDER BY c.starts_at LIMIT 20`, [u.id]),
    alive ? pool.query("SELECT m.met, m.at, p.user_id, p.name, p.type, p.insta, (p.photo IS NOT NULL) AS has_photo, (SELECT s.sid FROM crew_seats s WHERE s.crew_id = m.crew_id AND s.user_id = p.user_id) AS sid FROM crew_mates m JOIN crew_people p ON p.user_id = CASE WHEN m.a = $1 THEN m.b ELSE m.a END WHERE (m.a = $1 OR m.b = $1) AND p.state = 'OK' ORDER BY m.at DESC LIMIT 100", [u.id]) : { rows: [] },
    pool.query("SELECT title, body, url, at FROM crew_news WHERE user_id = $1 AND at > NOW() - INTERVAL '14 days' ORDER BY id DESC LIMIT 12", [u.id])]);
  const next = mates.rows.length ? (await pool.query(`SELECT s.user_id, c.id, c.title, c.label, ${SIZE} - (SELECT COUNT(*)::int FROM crew_seats s2 JOIN users u2 ON u2.id = s2.user_id WHERE s2.crew_id = c.id AND ${SITS("s2", "u2", "c")}) AS free FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id WHERE s.user_id = ANY($1::text[]) AND ${CREW_OPEN} AND ${SITS()} ORDER BY c.starts_at LIMIT 100`, [mates.rows.map((m) => m.user_id)])).rows : [], k = known?.rows[0];
  return { off, me: alive ? toPerson(me) : null, know: { name: String(k?.name ?? "").split(" ")[0] ?? "", gender: ["Man", "Woman", "Other"].includes(k?.gender) ? k.gender : "", age: k?.age ?? null }, crews: seats.rows.map((c) => ({ id: String(c.id), title: String(c.title), when: String(c.label), photo: String(c.photo), taken: c.taken, ticket: c.ticket, hold: c.ticket ? "" : new Date(c.hold_until).toISOString(), phase: phaseOf(c) })),
    mates: mates.rows.map((m) => ({ sid: String(m.sid ?? ""), name: String(m.name), type: String(m.type), photo: m.has_photo && Boolean(m.sid), insta: String(m.insta), met: String(m.met), next: next.filter((n) => n.user_id === m.user_id && n.free > 0).slice(0, 3).map((n) => ({ id: String(n.id), title: String(n.title), when: String(n.label), free: n.free })) })), news: news.rows.map((n) => ({ title: String(n.title), body: String(n.body), url: String(n.url), at: new Date(n.at).toISOString() })) };
}

/* ---- by itself ---- */
/** Right after a sale: the others hear that one more is really coming. */
export async function crewSold(phones: string[]): Promise<number> {
  const l = [...new Set(phones.map(digits).filter((x) => x.length >= 10))]; if (!l.length || (await crewOff())) return 0; const pool = await db();
  const rows = (await pool.query(`SELECT c.id, c.title, s.user_id FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id JOIN crew_people p ON p.user_id = s.user_id WHERE u.phone = ANY($1::text[]) AND p.state = 'OK' AND s.left_at IS NULL AND ${CREW_OPEN} AND ${TICKET()} AND NOT EXISTS (SELECT 1 FROM crew_news n WHERE n.user_id = s.user_id AND n.url = '/crew?c=' || c.id AND n.title LIKE '🔓%')`, [l.map((x) => `+${x}`)])).rows;
  for (const r of rows.slice(0, 20)) { const others = ((await pool.query(SEATS("s.crew_id = $1"), [r.id])).rows as SeatRow[]).filter((x) => x.user_id !== r.user_id); await tell([String(r.user_id)], "🔓 Your crew is open", `${r.title}. See the names and say hi.`, `/crew?c=${r.id}`); await tell(others.filter((x) => x.ticket).map((x) => x.user_id), "🎟️ One more has the ticket", `${r.title}. You can see the name now.`, `/crew?c=${r.id}`); await tell(others.filter((x) => !x.ticket).map((x) => x.user_id), "🎟️ Somebody from your crew has the ticket", `${r.title}. Get yours and see who it is.`, `/crew?c=${r.id}`); }
  return rows.length;
}
/** Once an hour: the word on the day, "go again?" the morning after, and everything private goes two days after the night. */
export async function crewSweep(now = new Date()): Promise<{ today: number; after: number; closed: number; lines: number }> {
  const pool = await db(), h = Number(new Date(now.getTime() + 330 * 6e4).toISOString().slice(11, 13)), seated = async (id: string) => ((await pool.query(SEATS("s.crew_id = $1"), [id])).rows as SeatRow[]), out = { today: 0, after: 0, closed: 0, lines: 0 };
  // the event moved, stopped or was cancelled
  await pool.query("UPDATE crews c SET starts_at = e.starts_at, ends_at = e.ends_at, label = e.date_label, place = e.venue_name FROM events e WHERE e.id = c.event_id AND c.state = 'OPEN' AND c.starts_at > NOW() AND (c.starts_at, c.ends_at, c.label, c.place) IS DISTINCT FROM (e.starts_at, e.ends_at, e.date_label, e.venue_name)");
  for (const c of (await pool.query("UPDATE crews c SET state = 'CLOSED' FROM events e WHERE e.id = c.event_id AND c.state = 'OPEN' AND c.starts_at > NOW() AND e.lifecycle_status = 'CANCELLED' RETURNING c.id, c.title")).rows) { out.closed++; await tell((await pool.query("SELECT user_id FROM crew_seats WHERE crew_id = $1 AND left_at IS NULL", [c.id])).rows.map((r) => String(r.user_id)), "This event was cancelled", `${c.title}. Tickets are paid back. Choose another night with your crew.`, "/crew"); }
  if (h >= 11 && h < 22) for (const c of (await pool.query("UPDATE crews SET told = 1 WHERE state = 'OPEN' AND told = 0 AND starts_at > NOW() AND starts_at < NOW() + INTERVAL '14 hours' RETURNING id, title")).rows) { const l = (await seated(String(c.id))).filter((x) => x.ticket); if (l.length < 2) continue; out.today++; await tell(l.map((x) => x.user_id), "✨ Tonight is the night", `${c.title}. Your secret word is ready. Choose where you meet.`, `/crew?c=${c.id}`); }
  if (h >= 10 && h < 22) for (const c of (await pool.query("UPDATE crews SET told = 2 WHERE state = 'OPEN' AND told < 2 AND ends_at < NOW() - INTERVAL '5 hours' AND ends_at > NOW() - INTERVAL '6 days' RETURNING id, title")).rows) { const l = (await seated(String(c.id))).filter((x) => x.ticket); if (l.length < 2) continue; out.after++; await tell(l.map((x) => x.user_id), "Who would you go out with again?", `${c.title}. Only a yes from both sides counts, a no stays secret.`, `/crew?c=${c.id}`); }
  out.lines = (await pool.query("DELETE FROM crew_lines l USING crews c WHERE c.id = l.crew_id AND c.ends_at < NOW() - INTERVAL '2 days' AND NOT EXISTS (SELECT 1 FROM crew_blocks b WHERE b.crew_id = c.id AND b.reported AND b.at > NOW() - INTERVAL '14 days')")).rowCount ?? 0;
  await pool.query("DELETE FROM crew_answers a USING crews c WHERE c.id = a.crew_id AND c.ends_at < NOW() - INTERVAL '2 days'"); await pool.query("DELETE FROM crew_news WHERE at < NOW() - INTERVAL '30 days'"); await pool.query("UPDATE crew_people SET photo = NULL WHERE photo IS NOT NULL AND seen_at < NOW() - INTERVAL '90 days'"); return out;
}
/* ---- for the super admin ---- */
export interface Desk { off: boolean; people: number; women: number; men: number; crews: number; full: number; seated: number; tickets: number; money: number; mates: number; list: { id: string; title: string; when: string; who: Who; taken: number; tickets: number; closed: boolean; reported: boolean }[]; held: { id: string; name: string; gender: string; reports: number; photo: boolean }[] }
export async function desk(): Promise<Desk> {
  const pool = await db(), [off, p, l, sold, m, held] = await Promise.all([crewOff(), pool.query("SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE gender = 'Woman')::int AS w, COUNT(*) FILTER (WHERE gender = 'Man')::int AS m FROM crew_people WHERE state = 'OK'"),
    pool.query(`SELECT c.id, c.title, c.label, c.who, c.state, x.n, x.t, EXISTS (SELECT 1 FROM crew_blocks b WHERE b.crew_id = c.id AND b.reported) AS rep FROM crews c LEFT JOIN LATERAL (SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE ${TICKET()})::int AS t FROM crew_seats s JOIN users u ON u.id = s.user_id WHERE s.crew_id = c.id AND ${SITS()}) x ON TRUE WHERE c.ends_at > NOW() - INTERVAL '7 days' ORDER BY rep DESC, c.starts_at LIMIT 200`),
    // tickets that people bought after they had sat down
    pool.query(`SELECT COUNT(DISTINCT o.code)::int AS n, COALESCE(SUM(o.total_inr),0)::int AS inr FROM (SELECT DISTINCT o.code, o.total_inr FROM crew_seats s JOIN crews c ON c.id = s.crew_id JOIN users u ON u.id = s.user_id JOIN market_orders o ON o.phone IN (u.phone, ltrim(u.phone,'+')) AND o.kind = 'TICKET' AND NOT o.is_test AND o.refund_state = 'NONE' AND o.paid_at > s.joined_at AND (o.event_id = c.event_id OR (c.house AND o.event_name = c.title AND (o.event_date IS NULL OR o.event_date = (c.starts_at AT TIME ZONE 'Asia/Kolkata')::date)))) o`),
    pool.query("SELECT COUNT(*)::int AS n FROM crew_mates"), pool.query("SELECT p.user_id, p.name, p.gender, (p.photo IS NOT NULL) AS ph, (SELECT COUNT(*)::int FROM crew_blocks b WHERE b.other_id = p.user_id AND b.reported) AS r FROM crew_people p WHERE p.state = 'PAUSED' OR EXISTS (SELECT 1 FROM crew_blocks b WHERE b.other_id = p.user_id AND b.reported AND b.at > NOW() - INTERVAL '30 days') ORDER BY (p.state = 'PAUSED') DESC LIMIT 50")]);
  const paused = new Set((await pool.query("SELECT user_id FROM crew_people WHERE state = 'PAUSED'")).rows.map((r) => String(r.user_id))), live = l.rows.filter((c) => c.state === "OPEN" && c.n > 0);
  return { off, people: p.rows[0].n, women: p.rows[0].w, men: p.rows[0].m, crews: live.length, full: live.filter((c) => c.n >= SIZE).length, seated: live.reduce((a, c) => a + c.n, 0), tickets: sold.rows[0].n, money: sold.rows[0].inr, mates: m.rows[0].n, list: l.rows.filter((c) => c.n > 0 || c.rep).map((c) => ({ id: String(c.id), title: String(c.title), when: String(c.label), who: c.who, taken: c.n, tickets: c.t, closed: c.state === "CLOSED", reported: c.rep })), held: held.rows.map((h) => ({ id: String(h.user_id), name: `${h.name}${paused.has(String(h.user_id)) ? " (on hold)" : ""}`, gender: String(h.gender), reports: h.r, photo: h.ph })) };
}
/** The chat of a crew is opened only when somebody reported it, and every look is written down. */
export async function reportedChat(crewId: string, actor: Actor): Promise<{ name: string; text: string; at: string }[]> {
  const pool = await db(); if (!(await pool.query("SELECT 1 FROM crew_blocks WHERE crew_id = $1 AND reported", [crewId])).rowCount) throw say("Only a crew with a report can be read."); await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "CREW_CHAT_READ", targetType: "crew", targetId: crewId });
  return (await pool.query("SELECT l.body, l.at, COALESCE(p.name,'Guest') AS name FROM crew_lines l LEFT JOIN crew_people p ON p.user_id = l.user_id WHERE l.crew_id = $1 ORDER BY l.id LIMIT 300", [crewId])).rows.map((r) => ({ name: String(r.name), text: String(r.body), at: new Date(r.at).toISOString() }));
}
export async function manage(b: Record<string, unknown>, actor: Actor): Promise<void> {
  const pool = await db(), id = String(b.id ?? ""), log = (action: string) => recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action, targetType: "crew", targetId: id || "all" });
  switch (b.action) {
    case "crewSwitch": await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [OFF_KEY, b.on === "yes" ? "on" : "off"]); await log(b.on === "yes" ? "CREW_ON" : "CREW_OFF"); return;
    case "crewHold": if (!(await pool.query("UPDATE crew_people SET state = 'PAUSED' WHERE user_id = $1", [id])).rowCount) throw say("This person is gone."); await log("CREW_PERSON_HELD"); return;
    case "crewAllow": await pool.query("UPDATE crew_people SET state = 'OK' WHERE user_id = $1 AND state = 'PAUSED'", [id]); await pool.query("UPDATE crew_blocks SET reported = FALSE WHERE other_id = $1", [id]); await log("CREW_PERSON_ALLOWED"); return;
    case "crewPhoto": await pool.query("UPDATE crew_people SET photo = NULL WHERE user_id = $1", [id]); await log("CREW_PHOTO_REMOVED"); return;
    case "crewClose": await pool.query("UPDATE crews SET state = 'CLOSED' WHERE id = $1", [id]); await log("CREW_CLOSED"); return;
    default: throw say("Unknown action.");
  }
}
