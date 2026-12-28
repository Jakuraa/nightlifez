import { accessOf } from "../admin/people.ts";
import type { AuthSessionView } from "@nightlifez/shared";
import { HOUSE_ORG_ID } from "./config.ts";
import { type BellView, cleanSettings, kindsOf, mayRing, type NotifySettings, type Side } from "./bellTypes.ts";
import { db } from "./organisers.ts";
import { pushTo } from "./push.ts";
import { POWERS, type Power, seatsOf, type TeamRole } from "./team.ts";

/** One list of news for each organiser and one for NIGHTLIFEZ. The phone gets a knock; page and phone read the words from here. */
const settingsOf = async (ids: string[], side: Side): Promise<Map<string, NotifySettings>> => { const r = ids.length ? (await (await db()).query("SELECT user_id, settings_json FROM notify_settings WHERE side = $1 AND user_id = ANY($2::text[])", [side, ids])).rows : [], m = new Map(r.map((x) => [String(x.user_id), x.settings_json])); return new Map(ids.map((id) => [id, cleanSettings(side, m.get(id))])); };
/** Who hears this kind: the owner, and those of the team who may see that page. */
async function hearers(org: string, kind: string): Promise<string[]> {
  const pool = await db(), side: Side = org === HOUSE_ORG_ID ? "TEAM" : "ORG", need = kindsOf(side).find((k) => k.id === kind)?.power ?? "";
  if (side === "TEAM") return (await pool.query("SELECT user_id AS id FROM role_assignments WHERE role = 'platform_super_admin' UNION SELECT u.id FROM admin_access a JOIN users u ON u.phone = a.phone AND u.phone_verified_at IS NOT NULL WHERE NOT a.off AND (a.until_at IS NULL OR a.until_at > NOW()) AND (a.template = 'full' OR a.grants_json ? $1)", [need])).rows.map((r) => String(r.id));
  const r = await pool.query("SELECT g.created_by AS id, 'OWNER' AS role FROM organizations g WHERE g.id = $1 AND g.created_by IS NOT NULL UNION SELECT u.id, t.role FROM organiser_team t JOIN users u ON u.phone = t.phone AND u.phone_verified_at IS NOT NULL WHERE t.organization_id = $1", [org]);
  return [...new Set(r.rows.filter((x) => (POWERS[x.role as TeamRole] ?? []).includes(need as Power)).map((x) => String(x.id)))];
}
async function knock(org: string, kind: string): Promise<number> { const side: Side = org === HOUSE_ORG_ID ? "TEAM" : "ORG", ids = await hearers(org, kind), set = await settingsOf(ids, side); return pushTo(side === "TEAM" ? "TEAM" : "USER", ids.filter((id) => mayRing(set.get(id)!, kind))); }
/** Writes a line and knocks on the phones. The same ref never comes twice. A fault here never stops a sale. */
export async function ring(org: string, kind: string, title: string, body = "", url = "", ref: string | null = null): Promise<boolean> {
  try {
    const r = await (await db()).query("INSERT INTO notices (org, kind, title, body, url, ref) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (ref) DO NOTHING", [org, kind, title.slice(0, 140), body.slice(0, 300), url.slice(0, 200), ref]); if (!r.rowCount) return false;
    await knock(org, kind); return true;
  } catch (e) { console.error("[bell]", e instanceof Error ? e.message : e); return false; }
}
/** A reservation waits: the phone rings again, at most every 2 minutes and 15 times. */
export async function ringAgain(id: string): Promise<void> {
  try { const r = (await (await db()).query("UPDATE market_reservations SET rings = rings + 1, rung_at = NOW() WHERE id = $1 AND status = 'WAITING' AND rings < 15 AND rung_at < NOW() - INTERVAL '2 minutes' RETURNING organization_id", [id])).rows[0]; if (r) await knock(String(r.organization_id), "reserve"); } catch (e) { console.error("[bell]", e instanceof Error ? e.message : e); }
}
const row = (n: Record<string, unknown>) => ({ id: Number(n.id), kind: String(n.kind), title: String(n.title), body: String(n.body), url: String(n.url), at: new Date(n.at as string).toISOString() });
/** The news one person may read, with everything that still waits for an answer. */
export async function getBell(user: string, side: Side, org: string, may: (power: string) => boolean): Promise<BellView> {
  const pool = await db(), kinds = kindsOf(side).filter((k) => !k.power || may(k.power)).map((k) => k.id), [s, n, w] = await Promise.all([
    pool.query("SELECT seen, settings_json FROM notify_settings WHERE user_id = $1 AND side = $2", [user, side]), pool.query("SELECT * FROM notices WHERE org = $1 AND kind = ANY($2::text[]) ORDER BY id DESC LIMIT 40", [org, kinds]),
    side === "ORG" && may("events") ? pool.query("SELECT r.id, r.name, r.phone, r.people, r.arrive, r.note, r.created_at, e.title, e.date_label FROM market_reservations r JOIN events e ON e.id = r.event_id WHERE r.organization_id = $1 AND r.status = 'WAITING' AND e.ends_at > NOW() ORDER BY r.created_at LIMIT 50", [org]) : null]);
  return { settings: cleanSettings(side, s.rows[0]?.settings_json), seen: Number(s.rows[0]?.seen ?? 0), items: n.rows.map(row), waiting: (w?.rows ?? []).map((r) => ({ id: String(r.id), event: String(r.title), when: String(r.date_label), name: String(r.name), phone: String(r.phone), people: r.people, arrive: String(r.arrive), note: String(r.note), at: new Date(r.created_at).toISOString() })) };
}
export async function saveBell(user: string, side: Side, raw: unknown): Promise<NotifySettings> { const s = cleanSettings(side, raw); await (await db()).query("INSERT INTO notify_settings (user_id, side, settings_json) VALUES ($1,$2,$3) ON CONFLICT (user_id, side) DO UPDATE SET settings_json = $3", [user, side, JSON.stringify(s)]); return s; }
export async function seenBell(user: string, side: Side, id: unknown): Promise<void> { const n = Number(id); if (!Number.isSafeInteger(n) || n < 0) return; await (await db()).query("INSERT INTO notify_settings (user_id, side, seen) VALUES ($1,$2,$3) ON CONFLICT (user_id, side) DO UPDATE SET seen = GREATEST(notify_settings.seen, $3)", [user, side, n]); }
/** The words for a phone that was just knocked on: the newest line of the last half hour that this person wants to hear. */
export async function latest(s: AuthSessionView): Promise<{ title: string; body: string; url: string; tag: string; kind: string; hold: boolean; vibrate: boolean; /** yes and no right in the notification */ answer?: { org: string; id: string } } | null> {
  const id = s.user!.id, pool = await db(), [seats, a] = await Promise.all([seatsOf(s), accessOf(s)]), sides: [Side, string, (p: string) => boolean][] = [...seats.map((x) => ["ORG", x.orgId, (p: string) => x.powers.includes(p as Power)] as [Side, string, (p: string) => boolean]), ...(a ? [["TEAM", HOUSE_ORG_ID, (p: string) => a.boss || Boolean((a.can as Record<string, unknown>)[p])] as [Side, string, (p: string) => boolean]] : [])]; if (!sides.length) return null;
  const [mine, team] = await Promise.all([settingsOf([id], "ORG"), settingsOf([id], "TEAM")]), l = (await pool.query("SELECT * FROM notices WHERE org = ANY($1::text[]) AND at > NOW() - INTERVAL '30 minutes' ORDER BY id DESC LIMIT 60", [sides.map((x) => x[1])])).rows, fits = (n: Record<string, unknown>) => { const x = sides.find((y) => y[1] === n.org)!, k = kindsOf(x[0]).find((y) => y.id === n.kind); return Boolean(k && (!k.power || x[2](k.power)) && (x[0] === "TEAM" ? team : mine).get(id)!.on[String(n.kind)]); };
  const w = (await pool.query("SELECT r.id, r.organization_id, r.name, r.people, e.title FROM market_reservations r JOIN events e ON e.id = r.event_id WHERE r.organization_id = ANY($1::text[]) AND r.status = 'WAITING' AND e.ends_at > NOW() ORDER BY r.rung_at DESC LIMIT 1", [seats.filter((x) => x.powers.includes("events")).map((x) => x.orgId)])).rows[0], n = l.find(fits), vibrate = mine.get(id)!.vibrate;
  // somebody who waits for an answer goes before everything else
  if (w && mine.get(id)!.on.reserve && (!n || n.kind === "reserve" || Date.now() - new Date(n.at).getTime() > 6e4)) return { title: `🔔 ${w.name} wants to reserve for ${w.people}`, body: `${w.title}. Tap to say yes or no.`, url: "/organiser/sell#events", tag: `rv-${w.id}`, kind: "reserve", hold: true, vibrate, answer: { org: String(w.organization_id), id: String(w.id) } };
  return n ? { title: String(n.title), body: String(n.body), url: String(n.url) || (n.org === HOUSE_ORG_ID ? "/admin" : "/organiser/sell"), tag: `n-${n.id}`, kind: String(n.kind), hold: false, vibrate } : null;
}
