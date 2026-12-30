import type { Pool } from "pg";
import { db } from "../marketplace/organisers.ts";

/**
 * The database at Neon: how full it is, how long it is awake, what takes the room, and the nightly cleaning.
 * Everything is measured inside the database. No Neon key is kept here: every key of Neon could also delete the data.
 */
export const FREE = { hours: 100, gb: 5, cu: 0.25 }, PAID = { cuHour: 0.106, gbMonth: 0.35 }; // neon.com/pricing, read 30 December 2026
/** Neon goes to sleep after 5 quiet minutes, so every time awake is that much longer than the last use. */
const SLEEP = "INTERVAL '5 minutes'", CLEANED = "db_clean";
const NAMES: Record<string, string> = { media_files: "Photos and ID photos", events: "Events", cities: "Cities", mate_people: "Mates profiles", mate_lines: "Mates chats", rate_limits: "Counters against misuse", audit_logs: "Security log", market_orders: "Orders", market_reservations: "Reservations", organiser_activity: "Organiser activity", bi_moves: "Intelligence steps", bi_days: "Intelligence, one line a day", wa_contacts: "WhatsApp contacts", reports: "Problem reports", users: "People", sessions: "Logins", notices: "Notifications", organizations: "Organisers", market_settings: "Settings" };

export interface NeonTable { table: string; name: string; bytes: number; index: number; rows: number | null }
export interface Neon {
  at: string; bytes: number; /** what the database itself says is the most, or null */ limit: number | null; share: number | null;
  tables: NeonTable[]; others: { n: number; bytes: number };
  awake: { since: string | null; now: string; days: { day: string; hours: number }[]; month: number; /** at the smallest size, so at least this much */ cuHours: number; counted: number; pace: number | null };
  growth: { day: string; mb: number }[]; fullIn: number | null; clean: Cleaned | null; say: { bad: boolean; text: string }[]; paid: number | null;
}
export interface Cleaned { at: string; rows: number; what: { name: string; rows: number }[]; before: number; after: number }

const day = "to_char(d, 'YYYY-MM-DD')";
export async function getNeon(): Promise<Neon> {
  const pool = await db(), one = async <T,>(sql: string, or: T): Promise<T[]> => pool.query(sql).then((r) => r.rows as T[]).catch((e) => { console.error("[neon]", e instanceof Error ? e.message : e); return or === null ? [] : [or]; });
  const [[a], tables, awake, days, growth, [kept]] = await Promise.all([
    one<{ size: string; most: string | null; up: Date }>("SELECT (SELECT SUM(pg_database_size(datname)) FROM pg_database WHERE has_database_privilege(datname, 'CONNECT'))::bigint AS size, NULLIF(current_setting('neon.max_cluster_size', true), '') AS most, pg_postmaster_start_time() AS up", null as never),
    one<{ table: string; bytes: string; index: string; full: string }>("SELECT relname AS table, format('%I.%I', schemaname, relname) AS full, pg_total_relation_size(relid)::bigint AS bytes, pg_indexes_size(relid)::bigint AS index FROM pg_stat_user_tables ORDER BY 3 DESC", null as never),
    one<{ since: Date | null; month: number | null }>(`SELECT MIN(start) AS since, (SUM(EXTRACT(EPOCH FROM LEAST(seen + ${SLEEP}, NOW()) - GREATEST(start, m))) FILTER (WHERE seen >= m) / 3600)::float AS month FROM db_awake, (SELECT date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS m) x`, { since: null, month: null }),
    one<{ day: string; hours: number }>(`SELECT ${day} AS day, COALESCE(SUM(EXTRACT(EPOCH FROM LEAST(seen + ${SLEEP}, NOW(), (d + 1) AT TIME ZONE 'Asia/Kolkata') - GREATEST(start, d AT TIME ZONE 'Asia/Kolkata'))) FILTER (WHERE start IS NOT NULL), 0)::float / 3600 AS hours FROM generate_series((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 29, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, '1 day') g, LATERAL (SELECT g::date AS d) y LEFT JOIN db_awake ON start < (d + 1) AT TIME ZONE 'Asia/Kolkata' AND seen + ${SLEEP} > d AT TIME ZONE 'Asia/Kolkata' GROUP BY d ORDER BY d`, null as never),
    one<{ day: string; mb: number }>("SELECT to_char(day,'YYYY-MM-DD') AS day, (data->>'mb')::float AS mb FROM bi_days WHERE org = 'tech' AND day > CURRENT_DATE - 31 ORDER BY day", null as never),
    one<{ value: string }>(`SELECT value FROM market_settings WHERE key = '${CLEANED}'`, null as never)
  ]);
  if (!a) throw new Error("The database does not answer.");
  const bytes = Number(a.size), limit = roomOf(a.most), list = tables.map((t) => ({ table: t.table, name: NAMES[t.table] ?? cap(t.table.replace(/_/g, " ")), bytes: Number(t.bytes), index: Number(t.index), rows: null as number | null })), rest = list.slice(12);
  // counted, because the number that PostgreSQL keeps by itself is lost when it sleeps
  await Promise.all(list.slice(0, 12).map(async (t, i) => { t.rows = await pool.query(`SELECT COUNT(*)::bigint AS n FROM ${tables[i]!.full}`).then((c) => Number(c.rows[0].n)).catch(() => null); }));
  const since = awake[0]?.since ? new Date(awake[0].since) : null, now = new Date(), start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1), month = Math.max(0, awake[0]?.month ?? 0);
  const from = Math.max(start, since?.getTime() ?? now.getTime()), counted = (now.getTime() - from) / 36e5, pace = counted >= 24 ? (month / counted) * ((end - start) / 36e5) * FREE.cu : null;
  const g0 = growth[0], g1 = growth.at(-1), gap = g0 && g1 ? (Date.parse(g1.day) - Date.parse(g0.day)) / 864e5 : 0, grow = gap >= 5 ? (g1!.mb - g0!.mb) / gap : 0, fullIn = limit && grow > 0.05 ? Math.max(0, Math.round((limit / 1048576 - g1!.mb) / grow)) : null, share = limit ? bytes / limit : null;
  const hours = month * FREE.cu, say: Neon["say"] = [];
  if (share !== null && share > 0.8) say.push({ bad: true, text: `The storage is ${Math.round(share * 100)}% full. Tap Clean now, then look at the biggest table.` });
  if (fullIn !== null && fullIn < 60) say.push({ bad: true, text: `At this pace the storage is full in ${fullIn} days.` });
  if (hours > FREE.hours * 0.8) say.push({ bad: true, text: `At least ${Math.round(hours)} of the ${FREE.hours} free hours of this month are used. At ${FREE.hours} Neon stops the database until next month, so change to the paid plan before that.` });
  else if (pace !== null && pace > FREE.hours * 0.9) say.push({ bad: true, text: `At this pace the month needs about ${Math.round(pace)} hours, and ${FREE.hours} are free. Neon stops the database at the limit. The paid plan would cost about $${(pace * PAID.cuHour + (bytes / 1e9) * PAID.gbMonth).toFixed(0)} a month.` });
  return { at: now.toISOString(), bytes, limit, share, tables: list.slice(0, 12), others: { n: rest.length, bytes: rest.reduce((x, t) => x + t.bytes, 0) }, awake: { since: since?.toISOString() ?? null, now: new Date(a.up).toISOString(), days: days.map((d) => ({ day: d.day, hours: Math.round(Math.max(0, d.hours) * 10) / 10 })), month, cuHours: hours, counted, pace }, growth, fullIn, clean: kept ? (JSON.parse(kept.value) as Cleaned) : null, say, paid: pace === null ? null : pace * PAID.cuHour + (bytes / 1e9) * PAID.gbMonth };
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "1GB", "512MB" or a plain number of megabytes, as Neon writes it. */
export function roomOf(v: string | null): number | null { const m = /^(-?[\d.]+)\s*(kB|MB|GB|TB)?$/i.exec(String(v ?? "").trim()); if (!m || Number(m[1]) <= 0) return null; return Number(m[1]) * ({ kb: 1024, mb: 1048576, gb: 1073741824, tb: 1099511627776 }[(m[2] ?? "mb").toLowerCase()] ?? 1048576); }

/** Only things that nobody needs any more. Orders, money, tickets, people, tax and the security log are never touched. */
const OLD: [string, string][] = [
  ["Counters against misuse", "DELETE FROM rate_limits WHERE reset_at < NOW() - INTERVAL '1 day'"],
  ["Old logins", "DELETE FROM sessions WHERE expires_at < NOW()"],
  ["Used login codes", "DELETE FROM auth_otp_challenges WHERE expires_at < NOW() - INTERVAL '7 days'"],
  ["Used wallet codes", "DELETE FROM wallet_recovery_challenges WHERE expires_at < NOW() - INTERVAL '7 days'"],
  ["Pictures in finished reports", "UPDATE reports SET shot = NULL WHERE shot IS NOT NULL AND status = 'DONE' AND done_at < NOW() - INTERVAL '30 days'"],
  ["Technical notes", "DELETE FROM ops_events WHERE created_at < NOW() - INTERVAL '90 days'"],
  ["Intelligence steps", "DELETE FROM bi_moves WHERE state = 'SOLVED' AND at < NOW() - INTERVAL '180 days'"],
  ["Times awake", "DELETE FROM db_awake WHERE seen < NOW() - INTERVAL '70 days'"]
];
const sizeNow = async (p: Pool) => Number((await p.query("SELECT pg_database_size(current_database())::bigint AS n")).rows[0].n);
export async function cleanDb(): Promise<Cleaned> {
  const pool = await db(), before = await sizeNow(pool), what: Cleaned["what"] = [];
  for (const [name, sql] of OLD) { const rows = await pool.query(sql).then((r) => r.rowCount ?? 0).catch((e) => { console.error("[neon] clean", name, e instanceof Error ? e.message : e); return 0; }); if (rows) what.push({ name, rows }); }
  // gives the room of deleted rows back for new ones; it does not lock anybody out
  const loose = (await pool.query("SELECT format('%I.%I', schemaname, relname) AS t FROM pg_stat_user_tables WHERE n_dead_tup > 100 AND n_dead_tup > n_live_tup * 0.1 ORDER BY n_dead_tup DESC LIMIT 12")).rows;
  for (const { t } of loose) await pool.query(`VACUUM (ANALYZE) ${t}`).catch((e) => console.error("[neon] vacuum", e instanceof Error ? e.message : e));
  const out = { at: new Date().toISOString(), rows: what.reduce((a, x) => a + x.rows, 0), what, before, after: await sizeNow(pool) };
  await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [CLEANED, JSON.stringify(out)]); return out;
}
/** Once a day, at the first full hour after 4 in the morning in India. */
export async function cleanSweep(now = new Date()): Promise<Cleaned | null> {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now)), last = (await (await db()).query("SELECT value FROM market_settings WHERE key = $1", [CLEANED])).rows[0], ago = last ? (now.getTime() - Date.parse((JSON.parse(last.value) as Cleaned).at)) / 36e5 : Infinity;
  return (h >= 4 && h < 8 && ago > 12) || ago > 30 ? cleanDb() : null;
}
