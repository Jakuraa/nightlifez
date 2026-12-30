import { db } from "../marketplace/organisers.ts";
import { openJson, sealJson } from "../marketplace/seal.ts";
import { recordAuditLog } from "../authStore.ts";
import type { Actor } from "../marketplace/organisers.ts";
import { checkKey, CloudError, readCloud, type CloudData, type Fetcher } from "./cloudRead.ts";

/** What the servers do and what they cost. Only measured numbers: our own watcher counts every run, the database is asked directly, and money comes from Cloudflare's bills. Nothing here is estimated or projected. */
interface Raw { now: number; start: number; buckets: number[]; size: number; hours: { hour: number; script: string; n: number; err: number; off: number; cpu: number; wall: number; top: number }[]; all: { d: number; script: string; n: number; err: number; cpu: number }[]; old: { acc: string; day: string; script: string; n: number; err: number; cpu: number }[]; hist: { script: string; k: "c" | "w"; b: number; n: number }[]; pages: { script: string; page: string; n: number; err: number; cpu: number; wall: number; top: number }[]; errs: { script: string; page: string; said: string; n: number; first: number; last: number }[]; mins: { m: number; n: number; err: number; cpu: number; wall: number }[] }
interface Watch { read(days: number): Promise<Raw> }
let fake: Watch | null = null; export function setWatchForTests(w: Watch | null): void { fake = w; }
function watch(): Watch | null { if (fake) return fake; const s = (globalThis as unknown as Record<symbol, { env?: { WATCH?: Watch } } | undefined>)[Symbol.for("__cloudflare-context__")]; if (s?.env?.WATCH) return s.env.WATCH;
  const dev = process.env.NIGHTLIFEZ_SHOP_DEV_URL?.trim(); return dev && /^http:\/\/(127\.0\.0\.1|localhost):/.test(dev) ? { read: async (d) => { const r = await fetch(`${dev}/object`, { method: "POST", body: JSON.stringify({ name: "__watch", m: "watch", a: [d] }) }); if (!r.ok) throw new Error("not here"); return r.json() as Promise<Raw>; } } : null; }

export const PROGRAM: Record<string, string> = { "nightlifez-portal": "Website, organisers and admin", "nightlifez-wa-ai": "WhatsApp assistant", "nightlifez-front": "Front door (nightlifez.com)", "nightlifez-door": "Old front door", "nightlifez-pass": "Passes", "nightlifez-feed": "Instagram feed", "nightlifez-web": "Old website", "nightlifez-wa-relay": "WhatsApp relay" };
/** The watcher sorts every run into a step (1, 2, 5, 10 … ms). So this is a true statement: this share of the runs needed at most `ms`, or, with `over`, some needed longer. */
export interface Within { ms: number; over: boolean }
function within(h: { b: number; n: number }[], buckets: number[], p: number): Within | null { const all = h.reduce((a, x) => a + x.n, 0); let sum = 0; for (const x of [...h].sort((a, b) => a.b - b.b)) { sum += x.n; if (sum >= all * p) return x.b >= buckets.length - 1 ? { ms: buckets[buckets.length - 2]!, over: true } : { ms: buckets[x.b]!, over: false }; } return null; }

export interface DbHealth { ok: boolean; ms: number; mb: number; busy: number; open: number; max: number; hit: number | null; version: string; tables: { name: string; mb: number; rows: number | null }[] }
async function dbHealth(): Promise<DbHealth> {
  try {
    const pool = await db(); await pool.query("SELECT 1"); const t = Date.now(); await pool.query("SELECT 1"); const ms = Date.now() - t;
    const [a, tables] = await Promise.all([pool.query("SELECT pg_database_size(current_database())::bigint AS size, (SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database())::int AS open, (SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active')::int AS busy, current_setting('max_connections')::int AS max, current_setting('server_version') AS v, (SELECT ROUND(100.0 * blks_hit / NULLIF(blks_hit + blks_read, 0), 1) FROM pg_stat_database WHERE datname = current_database())::float AS hit"), pool.query("SELECT relname AS name, format('%I.%I', schemaname, relname) AS full, pg_total_relation_size(relid)::bigint AS size FROM pg_stat_user_tables ORDER BY 3 DESC LIMIT 8")]), r = a.rows[0], mb = (v: unknown) => Math.round(Number(v) / 104857.6) / 10;
    // counted, because the number that PostgreSQL keeps by itself is only an estimate
    const rows = await Promise.all(tables.rows.map((x) => pool.query(`SELECT COUNT(*)::bigint AS n FROM ${x.full}`).then((c) => Number(c.rows[0].n)).catch(() => null)));
    return { ok: true, ms, mb: mb(r.size), busy: r.busy, open: r.open, max: r.max, hit: r.hit, version: String(r.v).split(" ")[0]!, tables: tables.rows.map((x, i) => ({ name: String(x.name), mb: mb(x.size), rows: rows[i] ?? null })) };
  } catch (e) { console.error("[tech db]", e instanceof Error ? e.message : e); return { ok: false, ms: 0, mb: 0, busy: 0, open: 0, max: 0, hit: null, version: "", tables: [] }; }
}

export async function getTech(days: number) {
  const [raw, base] = await Promise.all([watch()?.read(days).catch((e) => { console.error("[watch]", e instanceof Error ? e.message : e); return null; }) ?? null, dbHealth()]);
  const programs = raw ? [...new Set(raw.hours.map((h) => h.script))].map((script) => {
    const l = raw.hours.filter((h) => h.script === script), sum = (f: (h: Raw["hours"][number]) => number) => l.reduce((a, h) => a + f(h), 0), n = sum((h) => h.n), c = raw.hist.filter((h) => h.script === script);
    return { script, name: PROGRAM[script] ?? script, n, err: sum((h) => h.err), off: sum((h) => h.off), cpu: sum((h) => h.cpu), avg: n ? Math.round(sum((h) => h.cpu) / n) : 0, p50: within(c.filter((x) => x.k === "w"), raw.buckets, 0.5), p95: within(c.filter((x) => x.k === "w"), raw.buckets, 0.95), cpu95: within(c.filter((x) => x.k === "c"), raw.buckets, 0.95), top: Math.max(0, ...l.map((h) => h.top)) };
  }).sort((a, b) => b.cpu - a.cpu) : [];
  const line = new Map<string, { day: string; n: number; err: number; cpu: number }>();
  for (const a of raw?.all ?? []) { const day = new Date(a.d * 864e5).toISOString().slice(0, 10), x = line.get(day) ?? { day, n: 0, err: 0, cpu: 0 }; x.n += a.n; x.err += a.err; x.cpu += a.cpu; line.set(day, x); }
  const list = [...line.values()].sort((a, b) => a.day.localeCompare(b.day));
  const last = raw?.mins ?? [], five = last.filter((m) => m.m > Math.floor((raw?.now ?? 0) / 6e4) - 6), sum5 = five.reduce((a, m) => ({ n: a.n + m.n, err: a.err + m.err, cpu: a.cpu + m.cpu, wall: a.wall + m.wall }), { n: 0, err: 0, cpu: 0, wall: 0 });
  return {
    at: new Date().toISOString(), days, watching: Boolean(raw), since: raw ? new Date(raw.start).toISOString() : null, build: (process.env.NLZ_BUILD ?? "").slice(0, 8),
    now: { five: sum5.n, err: sum5.err, cpuShare: Math.round(sum5.cpu / 3000 * 10) / 10, avg: sum5.n ? Math.round(sum5.wall / sum5.n) : 0, mins: last.map((m) => ({ m: m.m * 6e4, n: m.n, err: m.err })) },
    programs, line: list.slice(-Math.max(days, 7)), pages: (raw?.pages ?? []).map((p) => ({ ...p, name: PROGRAM[p.script] ?? p.script, avg: Math.round(p.cpu / Math.max(1, p.n)), wait: Math.round(p.wall / Math.max(1, p.n)) })), errors: (raw?.errs ?? []).map((e) => ({ ...e, name: PROGRAM[e.script] ?? e.script, first: new Date(e.first).toISOString(), last: new Date(e.last).toISOString() })),
    db: base, /** runs in the busiest hour */ peakHour: Math.max(0, ...[...(raw?.hours ?? []).reduce((m, h) => m.set(h.hour, (m.get(h.hour) ?? 0) + h.n), new Map<number, number>()).values()])
  };
}
export type Tech = Awaited<ReturnType<typeof getTech>>;

/* ---- Cloudflare itself, with a read-only key that the main owner pastes on the page. It is stored sealed and never shown again. ---- */
export interface Cloud { connected: boolean; at?: string; error?: string; /** Cloudflare confirmed that the key can only look */ onlyLooks?: boolean; data?: CloudData }
const TOKEN = "cloudflare_key", KEPT = "cloudflare_all", OLD_KEPT = ["cloudflare_data", "cloudflare_bills"]; let api: Fetcher = (u, i) => fetch(u, i); export function setCloudFetchForTests(f: Fetcher | null): void { api = f ?? ((u, i) => fetch(u, i)); }
/** Asks Cloudflare at most every 15 minutes, however many people have the page open. "Read again now" asks at once, but not more than once a minute. */
export async function getCloud(fresh = false): Promise<Cloud> {
  const pool = await db(), r = (await pool.query("SELECT key, value FROM market_settings WHERE key = ANY($1::text[])", [[TOKEN, KEPT]])).rows, key = r.find((x) => x.key === TOKEN)?.value as string | undefined, was = r.find((x) => x.key === KEPT)?.value as string | undefined; if (!key) return { connected: false };
  const old = was ? (JSON.parse(was) as Cloud) : null; if (old && Date.now() - Date.parse(old.at ?? "") < (fresh ? 1 : 15) * 6e4) return old;
  const at = new Date().toISOString(); let out: Cloud; try { out = { connected: true, at, onlyLooks: old?.onlyLooks, data: await readCloud(api, openJson<string>(key, TOKEN)) }; if (!out.data!.programs.length && !out.data!.zones.length && out.data!.cost.price === null) throw new Error("Cloudflare gives nothing to this key any more. Please make a new one."); } catch (e) { out = { connected: true, at, onlyLooks: old?.onlyLooks, error: e instanceof Error ? e.message : String(e), data: old?.data }; }
  await keep(out); return out;
}
async function keep(c: Cloud): Promise<void> { await (await db()).query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [KEPT, JSON.stringify(c)]); }
export async function saveKey(raw: unknown, actor: Actor): Promise<void> {
  const key = String(raw ?? "").trim(), pool = await db(), log = (action: string) => recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action, targetType: "server", targetId: "cloudflare" });
  if (!key) { await pool.query("DELETE FROM market_settings WHERE key = ANY($1::text[])", [[TOKEN, KEPT, ...OLD_KEPT]]); return void (await log("CLOUDFLARE_KEY_REMOVED")); }
  if (!/^[A-Za-z0-9_-]{30,200}$/.test(key)) throw new Error("This does not look like a Cloudflare key. Please copy it again.");
  const ok = await checkKey(api, key).catch((e) => { console.error("[cloudflare] key", e instanceof Error ? e.message : e); throw new Error(e instanceof CloudError ? `Cloudflare refused the key: ${e.message}.` : "Cloudflare could not be reached. Your key may be fine, please try again in a minute."); });
  // the page needs to look only: a key that can change things is refused
  if (ok.change?.length) throw new Error(`This key can change things (${ok.change.slice(0, 3).join(", ")}). Please make one with read rights only.`);
  const data = await readCloud(api, key); if (!data.programs.length && !data.zones.length && data.cost.price === null) throw new Error("The key works, but it cannot see the satelinknetwork account. Please choose that account in the form.");
  await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [TOKEN, sealJson(key, TOKEN)]); await keep({ connected: true, at: new Date().toISOString(), onlyLooks: ok.change !== null, data }); await log("CLOUDFLARE_KEY_ADDED");
}
