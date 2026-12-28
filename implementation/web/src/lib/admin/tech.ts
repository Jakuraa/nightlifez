import { db } from "../marketplace/organisers.ts";
import { openJson, sealJson } from "../marketplace/seal.ts";
import { recordAuditLog } from "../authStore.ts";
import type { Actor } from "../marketplace/organisers.ts";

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
    const [a, tables] = await Promise.all([pool.query("SELECT pg_database_size(current_database())::bigint AS size, (SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database())::int AS open, (SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active')::int AS busy, current_setting('max_connections')::int AS max, current_setting('server_version') AS v, (SELECT ROUND(100.0 * blks_hit / NULLIF(blks_hit + blks_read, 0), 1) FROM pg_stat_database WHERE datname = current_database())::float AS hit"), pool.query("SELECT relname AS name, format('%I.%I', schemaname, relname) AS full, pg_total_relation_size(relid)::bigint AS size FROM pg_stat_user_tables ORDER BY 2 DESC LIMIT 8")]), r = a.rows[0], mb = (v: unknown) => Math.round(Number(v) / 104857.6) / 10;
    // counted, because the number that PostgreSQL keeps by itself is only an estimate
    const rows = await Promise.all(tables.rows.map((x) => pool.query(`SELECT COUNT(*)::bigint AS n FROM ${x.full}`).then((c) => Number(c.rows[0].n)).catch(() => null)));
    return { ok: true, ms, mb: mb(r.size), busy: r.busy, open: r.open, max: r.max, hit: r.hit, version: String(r.v).split(" ")[0]!, tables: tables.rows.map((x, i) => ({ name: String(x.name), mb: mb(x.size), rows: rows[i] ?? null })) };
  } catch (e) { console.error("[tech db]", e instanceof Error ? e.message : e); return { ok: false, ms: 0, mb: 0, busy: 0, open: 0, max: 0, hit: null, version: "", tables: [] }; }
}

export async function getTech(days: number) {
  const [raw, base, cloud] = await Promise.all([watch()?.read(days).catch((e) => { console.error("[watch]", e instanceof Error ? e.message : e); return null; }) ?? null, dbHealth(), getCloud().catch((e): Cloud => ({ connected: true, error: e instanceof Error ? e.message : String(e), accounts: [] }))]);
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
    db: base, cloud
  };
}
export type Tech = Awaited<ReturnType<typeof getTech>>;

/* ---- Cloudflare's own data, with a read-only key that the main owner pastes on the page. It is stored sealed and never shown again. ---- */
export interface CloudAccount { id: string; name: string; plan: string; price: number | null; periodStart: string | null; periodEnd: string | null; bills: { day: string; usd: number; what: string; status: string }[] | null; unpaid: number | null; usage: { name: string; unit: string; qty: number; usd: number }[] | null; usageTo: string | null }
export interface Cloud { connected: boolean; at?: string; error?: string; accounts: CloudAccount[] }
const TOKEN = "cloudflare_key", KEPT = "cloudflare_bills"; let api: typeof fetch = (...a) => fetch(...a); export function setCloudFetchForTests(f: typeof fetch | null): void { api = f ?? ((...a) => fetch(...a)); }
async function cf<T>(key: string, path: string, body?: unknown): Promise<T> {
  const r = await api(`https://api.cloudflare.com/client/v4${path}`, { method: body ? "POST" : "GET", redirect: "error", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(12_000) }), j = (await r.json().catch(() => ({}))) as { success?: boolean; result?: T; data?: T; errors?: { message?: string }[] | null };
  if (!r.ok || j.errors?.length) throw new Error(r.status === 401 || r.status === 403 ? "This key has no right for that part." : (j.errors?.[0]?.message ?? `Cloudflare answered ${r.status}`).slice(0, 160)); return (j.result ?? j.data) as T;
}
interface Metered { ServiceName?: string; ServiceFamilyName?: string; ConsumedQuantity?: number; ConsumedUnit?: string; PricingUnit?: string; ContractedCost?: number; ChargePeriodEnd?: string; BillingPeriodStart?: string }
async function readAccount(key: string, id: string, name: string): Promise<CloudAccount> {
  const soft = <T>(p: Promise<T>) => p.catch((e) => { console.error("[cloudflare]", e instanceof Error ? e.message : e); return null; });
  const [subs, hist, unpaid, metered] = await Promise.all([soft(cf<{ price?: number; state?: string; current_period_start?: string; current_period_end?: string; rate_plan?: { id?: string; public_name?: string } }[]>(key, `/accounts/${id}/subscriptions`)), soft(cf<{ occurred_at?: string; amount?: number; description?: string; type?: string; status?: string; action?: string }[]>(key, `/accounts/${id}/billing/history?per_page=20`)), soft(cf<{ invoices?: { amount_to_pay?: number }[] }>(key, `/accounts/${id}/billing/unpaid-invoice`)), soft(cf<Metered[]>(key, `/accounts/${id}/billable-usage`))]);
  // what Cloudflare meters for the bill, from the first day of this bill month
  const sums = new Map<string, NonNullable<CloudAccount["usage"]>[number]>(); let to = "";
  for (const m of Array.isArray(metered) ? metered : []) { const service = m.ServiceName || m.ServiceFamilyName || "Other", unit = m.ConsumedUnit || (m.PricingUnit === "Count" ? "" : m.PricingUnit) || "", k = `${service}|${unit}`, x = sums.get(k) ?? { name: service, unit, qty: 0, usd: 0 }; x.qty += Number(m.ConsumedQuantity ?? 0); x.usd += Number(m.ContractedCost ?? 0); sums.set(k, x); if ((m.ChargePeriodEnd ?? "") > to) to = m.ChargePeriodEnd!; }
  const live = (subs ?? []).filter((s) => !/cancel|expired|failed/i.test(s.state ?? "")), work = live.find((s) => /workers/i.test(`${s.rate_plan?.id} ${s.rate_plan?.public_name}`)) ?? live.find((s) => s.current_period_end);
  return { id, name, plan: live.map((s) => s.rate_plan?.public_name ?? s.rate_plan?.id ?? "Plan").join(", ") || (subs ? "Free" : ""), price: subs ? live.reduce((a, s) => a + (s.price ?? 0), 0) : null, periodStart: work?.current_period_start ?? null, periodEnd: work?.current_period_end ?? null, unpaid: unpaid ? (unpaid.invoices ?? []).reduce((a, i) => a + (i.amount_to_pay ?? 0), 0) : null, bills: hist ? hist.map((h) => ({ day: String(h.occurred_at ?? "").slice(0, 10), usd: Number(h.amount ?? 0), what: String(h.description || h.action || h.type || "Bill").slice(0, 90), status: String(h.status ?? "") })) : null, usage: Array.isArray(metered) ? [...sums.values()].sort((a, b) => b.usd - a.usd || a.name.localeCompare(b.name)) : null, usageTo: to || null };
}
/** Everything of NIGHTLIFEZ is in this one account. */
const OURS = [{ id: "73157c419e2ed380bc38cb3bed6607d8", name: "satelinknetwork" }];
async function accountsOf(key: string): Promise<{ id: string; name: string }[]> { const ok = await Promise.all(OURS.map((a) => cf(key, `/accounts/${a.id}/subscriptions`).then(() => a).catch(() => null))); return ok.filter((x): x is { id: string; name: string } => Boolean(x)); }
/** Asks Cloudflare at most every 15 minutes, however many people have the page open. */
export async function getCloud(fresh = false): Promise<Cloud> {
  const pool = await db(), r = (await pool.query("SELECT key, value FROM market_settings WHERE key = ANY($1::text[])", [[TOKEN, KEPT]])).rows, key = r.find((x) => x.key === TOKEN)?.value as string | undefined, was = r.find((x) => x.key === KEPT)?.value as string | undefined; if (!key) return { connected: false, accounts: [] };
  const old = was ? (JSON.parse(was) as Cloud) : null; if (old && !fresh && Date.now() - Date.parse(old.at ?? "") < 15 * 6e4) return old;
  let out: Cloud; try { const token = openJson<string>(key, TOKEN), acc = await accountsOf(token); if (!acc.length) throw new Error("Cloudflare does not accept the key any more. Please make a new one."); out = { connected: true, at: new Date().toISOString(), accounts: await Promise.all(acc.slice(0, 4).map((a) => readAccount(token, a.id, a.name))) }; } catch (e) { out = { connected: true, at: new Date().toISOString(), error: e instanceof Error ? e.message : String(e), accounts: old?.accounts ?? [] }; }
  await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [KEPT, JSON.stringify(out)]); return out;
}
export async function saveKey(raw: unknown, actor: Actor): Promise<void> {
  const key = String(raw ?? "").trim(), pool = await db(), log = (action: string) => recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action, targetType: "server", targetId: "cloudflare" });
  if (!key) { await pool.query("DELETE FROM market_settings WHERE key = ANY($1::text[])", [[TOKEN, KEPT]]); return void (await log("CLOUDFLARE_KEY_REMOVED")); }
  if (!/^[A-Za-z0-9_-]{30,120}$/.test(key)) throw new Error("This does not look like a Cloudflare key. Please copy it again.");
  const acc = await accountsOf(key); if (!acc.length) throw new Error("Cloudflare does not accept this key, or it cannot read the bills of the main account.");
  // the page needs to look only: a key that can change things is refused
  const can = await cf<unknown>(key, `/accounts/${acc[0]!.id}/workers/scripts`).then(() => true).catch(() => false); if (can) throw new Error("This key can open more than the statistics. Please make one with only “Account Analytics: Read” and “Billing: Read”.");
  await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [TOKEN, sealJson(key, TOKEN)]); await log("CLOUDFLARE_KEY_ADDED"); await getCloud(true);
}
