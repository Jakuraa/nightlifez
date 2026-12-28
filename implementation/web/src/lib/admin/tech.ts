import { db } from "../marketplace/organisers.ts";
import { openJson, sealJson } from "../marketplace/seal.ts";
import { recordAuditLog } from "../authStore.ts";
import type { Actor } from "../marketplace/organisers.ts";

/** What the servers do, what they use of the plan, and what they cost. Live numbers come from our own watcher; with a read-only Cloudflare key also everything else. */
interface Raw { now: number; start: number; buckets: number[]; size: number; hours: { hour: number; script: string; n: number; err: number; off: number; cpu: number; wall: number; top: number }[]; all: { d: number; script: string; n: number; err: number; cpu: number }[]; old: { acc: string; day: string; script: string; n: number; err: number; cpu: number }[]; hist: { script: string; k: "c" | "w"; b: number; n: number }[]; pages: { script: string; page: string; n: number; err: number; cpu: number; wall: number; top: number }[]; errs: { script: string; page: string; said: string; n: number; first: number; last: number }[]; mins: { m: number; n: number; err: number; cpu: number; wall: number }[] }
interface Watch { read(days: number): Promise<Raw> }
let fake: Watch | null = null; export function setWatchForTests(w: Watch | null): void { fake = w; }
function watch(): Watch | null { if (fake) return fake; const s = (globalThis as unknown as Record<symbol, { env?: { WATCH?: Watch } } | undefined>)[Symbol.for("__cloudflare-context__")]; if (s?.env?.WATCH) return s.env.WATCH;
  const dev = process.env.NIGHTLIFEZ_SHOP_DEV_URL?.trim(); return dev && /^http:\/\/(127\.0\.0\.1|localhost):/.test(dev) ? { read: async (d) => { const r = await fetch(`${dev}/object`, { method: "POST", body: JSON.stringify({ name: "__watch", m: "watch", a: [d] }) }); if (!r.ok) throw new Error("not here"); return r.json() as Promise<Raw>; } } : null; }

export const PROGRAM: Record<string, string> = { "nightlifez-portal": "Website, organisers and admin", "nightlifez-wa-ai": "WhatsApp assistant", "nightlifez-door": "Front door (sends visitors to the right part)", "nightlifez-pass": "Passes", "nightlifez-feed": "Instagram feed", "nightlifez-web": "Old website", "nightlifez-bridge": "nightlifez.com address", "nightlifez-wa-relay": "WhatsApp relay" };
/** Workers Paid, checked on 28 December 2026 at developers.cloudflare.com/workers/platform/pricing. */
export const PLAN = { base: 5, runs: 10_000_000, runMore: 0.3, cpu: 30_000_000, cpuMore: 0.02, kvRead: 10_000_000, kvReadMore: 0.5, kvWrite: 1_000_000, kvWriteMore: 5, ai: 10_000, aiMore: 0.011 };
export interface Bills { day: number; planUsd: number; taxPct: number; rate: number; list: { day: string; usd: number; what: string }[] }
const BILLS: Bills = { day: 25, planUsd: 5, taxPct: 18, rate: 0, list: [{ day: "2026-12-25", usd: 5.9, what: "Workers Paid plan, first month ($5 and 18% tax)" }, { day: "2026-12-27", usd: 13.18, what: "Invoice IN-97236004 (probably the address loopixer.com)" }] };
export async function getBills(): Promise<Bills> { const v = (await (await db()).query("SELECT value FROM market_settings WHERE key = 'tech_bills'")).rows[0]?.value; try { return v ? { ...BILLS, ...(JSON.parse(v) as Bills) } : BILLS; } catch { return BILLS; } }
export async function saveBill(raw: Record<string, unknown>, actor: Actor): Promise<void> {
  const b = await getBills(), num = (v: unknown, lo: number, hi: number, say: string) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(say); return Math.round(n * 100) / 100; };
  if (raw.action === "bill") { const day = String(raw.day ?? ""), what = String(raw.what ?? "").replace(/\s+/g, " ").trim().slice(0, 80); if (!/^20\d\d-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day))) throw new Error("Please choose the day."); if (!what) throw new Error("Please write what it was for."); b.list = [{ day, usd: num(raw.usd, 0.01, 1e5, "Please type the amount in dollars."), what }, ...b.list].sort((x, y) => y.day.localeCompare(x.day)).slice(0, 60); }
  else if (raw.action === "billOff") b.list = b.list.filter((x) => `${x.day}|${x.usd}|${x.what}` !== String(raw.id));
  else { b.day = Math.round(num(raw.billDay, 1, 28, "The bill day is a day from 1 to 28.")); b.planUsd = num(raw.planUsd, 0, 1e4, "Please type the price of the plan."); b.taxPct = num(raw.taxPct, 0, 50, "Please type the tax in percent."); b.rate = num(raw.rate || 0, 0, 1000, "Please type how many rupees one dollar costs."); }
  await (await db()).query("INSERT INTO market_settings (key, value) VALUES ('tech_bills', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [JSON.stringify(b)]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "SERVER_BILL_CHANGED", targetType: "server", targetId: "bills" });
}

const IST = 330 * 6e4, dayOf = (t: number) => new Date(t + IST).toISOString().slice(0, 10);
/** The month that Cloudflare bills: from the bill day to the day before the next one. */
export function billMonth(day: number, now = Date.now()): { from: string; next: string; done: number; left: number } {
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth(), start = d.getUTCDate() >= day ? Date.UTC(y, m, day) : Date.UTC(y, m - 1, day), s = new Date(start), end = Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, day);
  return { from: s.toISOString().slice(0, 10), next: new Date(end).toISOString().slice(0, 10), done: Math.max(1 / 24, (now - start) / 864e5), left: Math.ceil((end - now) / 864e5) };
}
function percentile(h: { b: number; n: number }[], buckets: number[], p: number): number { const all = h.reduce((a, x) => a + x.n, 0); let sum = 0; for (const x of [...h].sort((a, b) => a.b - b.b)) { sum += x.n; if (sum >= all * p) return buckets[Math.min(x.b, buckets.length - 2)]!; } return 0; }

export interface DbHealth { ok: boolean; ms: number; mb: number; busy: number; open: number; max: number; hit: number | null; version: string; tables: { name: string; mb: number; rows: number }[] }
async function dbHealth(): Promise<DbHealth> {
  try {
    const pool = await db(); await pool.query("SELECT 1"); const t = Date.now(); await pool.query("SELECT 1"); const ms = Date.now() - t;
    const [a, tables] = await Promise.all([pool.query("SELECT pg_database_size(current_database())::bigint AS size, (SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database())::int AS open, (SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active')::int AS busy, current_setting('max_connections')::int AS max, current_setting('server_version') AS v, (SELECT ROUND(100.0 * blks_hit / NULLIF(blks_hit + blks_read, 0), 1) FROM pg_stat_database WHERE datname = current_database())::float AS hit"), pool.query("SELECT relname AS name, pg_total_relation_size(relid)::bigint AS size, n_live_tup::bigint AS rows FROM pg_stat_user_tables ORDER BY 2 DESC LIMIT 8")]), r = a.rows[0], mb = (v: unknown) => Math.round(Number(v) / 104857.6) / 10;
    return { ok: true, ms, mb: mb(r.size), busy: r.busy, open: r.open, max: r.max, hit: r.hit, version: String(r.v).split(" ")[0]!, tables: tables.rows.map((x) => ({ name: String(x.name), mb: mb(x.size), rows: Number(x.rows) })) };
  } catch (e) { console.error("[tech db]", e instanceof Error ? e.message : e); return { ok: false, ms: 0, mb: 0, busy: 0, open: 0, max: 0, hit: null, version: "", tables: [] }; }
}

export async function getTech(days: number) {
  const [raw, base, bills, cloud] = await Promise.all([watch()?.read(days).catch((e) => { console.error("[watch]", e instanceof Error ? e.message : e); return null; }) ?? null, dbHealth(), getBills(), getCloud().catch((e): Cloud => ({ connected: true, error: e instanceof Error ? e.message : String(e), accounts: [] }))]), month = billMonth(bills.day);
  const programs = raw ? [...new Set(raw.hours.map((h) => h.script))].map((script) => {
    const l = raw.hours.filter((h) => h.script === script), sum = (f: (h: Raw["hours"][number]) => number) => l.reduce((a, h) => a + f(h), 0), n = sum((h) => h.n), c = raw.hist.filter((h) => h.script === script);
    return { script, name: PROGRAM[script] ?? script, n, err: sum((h) => h.err), off: sum((h) => h.off), cpu: sum((h) => h.cpu), avg: n ? Math.round(sum((h) => h.cpu) / n) : 0, p50: percentile(c.filter((x) => x.k === "w"), raw.buckets, 0.5), p95: percentile(c.filter((x) => x.k === "w"), raw.buckets, 0.95), cpu95: percentile(c.filter((x) => x.k === "c"), raw.buckets, 0.95), top: Math.max(0, ...l.map((h) => h.top)) };
  }).sort((a, b) => b.cpu - a.cpu) : [];
  // day by day: Cloudflare's own sums before the watcher, our own count since then
  const line = new Map<string, { day: string; n: number; err: number; cpu: number }>(), put = (day: string, n: number, err: number, cpu: number) => { const x = line.get(day) ?? { day, n: 0, err: 0, cpu: 0 }; x.n += n; x.err += err; x.cpu += cpu; line.set(day, x); };
  if (raw) { for (const o of raw.old) if (o.acc === "main") put(o.day, o.n, o.err, o.cpu); for (const a of raw.all) put(new Date(a.d * 864e5).toISOString().slice(0, 10), a.n, a.err, a.cpu); }
  const list = [...line.values()].sort((a, b) => a.day.localeCompare(b.day)), used = list.filter((d) => d.day >= month.from).reduce((a, d) => ({ n: a.n + d.n, cpu: a.cpu + d.cpu }), { n: 0, cpu: 0 });
  const full = Math.max(1, month.done + month.left), more = (v: number, free: number, price: number, unit = 1e6) => Math.max(0, v - free) / unit * price, end = (v: number) => (v / month.done) * full;
  const extraNow = more(used.n, PLAN.runs, PLAN.runMore) + more(used.cpu, PLAN.cpu, PLAN.cpuMore), extraEnd = more(end(used.n), PLAN.runs, PLAN.runMore) + more(end(used.cpu), PLAN.cpu, PLAN.cpuMore), tax = 1 + bills.taxPct / 100, usd = (v: number) => Math.round(v * 100) / 100;
  const last = raw?.mins ?? [], five = last.filter((m) => m.m > Math.floor((raw?.now ?? 0) / 6e4) - 6), sum5 = five.reduce((a, m) => ({ n: a.n + m.n, err: a.err + m.err, cpu: a.cpu + m.cpu, wall: a.wall + m.wall }), { n: 0, err: 0, cpu: 0, wall: 0 });
  return {
    at: new Date().toISOString(), days, watching: Boolean(raw), since: raw ? new Date(raw.start).toISOString() : null, build: (process.env.NLZ_BUILD ?? "").slice(0, 8),
    now: { perMinute: Math.round(sum5.n / 5), err: sum5.err, cpuShare: Math.round(sum5.cpu / 3000 * 10) / 10, avg: sum5.n ? Math.round(sum5.wall / sum5.n) : 0, mins: last.map((m) => ({ m: m.m * 6e4, n: m.n, err: m.err })) },
    programs, line: list.slice(-Math.max(days, 7)), pages: (raw?.pages ?? []).map((p) => ({ ...p, name: PROGRAM[p.script] ?? p.script, avg: Math.round(p.cpu / Math.max(1, p.n)), wait: Math.round(p.wall / Math.max(1, p.n)) })), errors: (raw?.errs ?? []).map((e) => ({ ...e, name: PROGRAM[e.script] ?? e.script, first: new Date(e.first).toISOString(), last: new Date(e.last).toISOString() })),
    db: base, plan: PLAN, bills, month: { ...month, runs: used.n, cpu: used.cpu, runsEnd: Math.round(end(used.n)), cpuEnd: Math.round(end(used.cpu)), usdNow: usd((bills.planUsd + extraNow) * tax), usdEnd: usd((bills.planUsd + extraEnd) * tax), extraEnd: usd(extraEnd) }, today: dayOf(Date.now()), cloud
  };
}
export type Tech = Awaited<ReturnType<typeof getTech>>;

/* ---- Cloudflare's own data, with a read-only key that the main owner pastes on the page. It is stored sealed and never shown again. ---- */
export interface CloudAccount { id: string; name: string; plan: string; price: number | null; periodEnd: string | null; bills: { day: string; usd: number; what: string; status: string }[] | null; unpaid: number | null; days: { day: string; runs: number; err: number; cpu: number; kvRead: number; kvWrite: number; ai: number; objects: number }[]; free: boolean | null }
export interface Cloud { connected: boolean; at?: string; error?: string; accounts: CloudAccount[] }
const TOKEN = "cloudflare_key", KEPT = "cloudflare_data"; let api: typeof fetch = (...a) => fetch(...a); export function setCloudFetchForTests(f: typeof fetch | null): void { api = f ?? ((...a) => fetch(...a)); }
async function cf<T>(key: string, path: string, body?: unknown): Promise<T> {
  const r = await api(`https://api.cloudflare.com/client/v4${path}`, { method: body ? "POST" : "GET", redirect: "error", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(12_000) }), j = (await r.json().catch(() => ({}))) as { success?: boolean; result?: T; data?: T; errors?: { message?: string }[] | null };
  if (!r.ok || j.errors?.length) throw new Error(r.status === 401 || r.status === 403 ? "This key has no right for that part." : (j.errors?.[0]?.message ?? `Cloudflare answered ${r.status}`).slice(0, 160)); return (j.result ?? j.data) as T;
}
const USE = `query($a:String!,$s:Date!,$e:Date!,$t:Time!,$u:Time!){viewer{accounts(filter:{accountTag:$a}){w:workersInvocationsAdaptive(limit:5000,filter:{datetime_geq:$t,datetime_leq:$u}){dimensions{date}sum{requests errors cpuTimeUs}} k:kvOperationsAdaptiveGroups(limit:1000,filter:{date_geq:$s,date_leq:$e}){dimensions{date actionType}sum{requests}} n:aiInferenceAdaptiveGroups(limit:1000,filter:{date_geq:$s,date_leq:$e}){dimensions{date}sum{totalNeurons}} o:durableObjectsInvocationsAdaptiveGroups(limit:1000,filter:{date_geq:$s,date_leq:$e}){dimensions{date}sum{requests}}}}}`;
type Rows = { dimensions: { date: string; actionType?: string }; sum: Record<string, number> }[];
async function readAccount(key: string, id: string, name: string): Promise<CloudAccount> {
  const now = new Date(), from = new Date(now.getTime() - 29 * 864e5), day = (d: Date) => d.toISOString().slice(0, 10), soft = <T>(p: Promise<T>) => p.catch(() => null);
  const [use, subs, hist, unpaid] = await Promise.all([soft(cf<{ viewer: { accounts: Record<"w" | "k" | "n" | "o", Rows>[] } }>(key, "/graphql", { query: USE, variables: { a: id, s: day(from), e: day(now), t: from.toISOString(), u: now.toISOString() } })), soft(cf<{ price?: number; frequency?: string; state?: string; current_period_end?: string; rate_plan?: { id?: string; public_name?: string } }[]>(key, `/accounts/${id}/subscriptions`)), soft(cf<{ occurred_at?: string; amount?: number; description?: string; type?: string; status?: string; action?: string }[]>(key, `/accounts/${id}/billing/history?per_page=20`)), soft(cf<{ invoices?: { amount_to_pay?: number }[] }>(key, `/accounts/${id}/billing/unpaid-invoice`))]);
  const days = new Map<string, CloudAccount["days"][number]>(), at = (d: string) => { let x = days.get(d); if (!x) days.set(d, (x = { day: d, runs: 0, err: 0, cpu: 0, kvRead: 0, kvWrite: 0, ai: 0, objects: 0 })); return x; }, v = use?.viewer?.accounts?.[0];
  for (const r of v?.w ?? []) { const x = at(r.dimensions.date); x.runs += r.sum.requests ?? 0; x.err += r.sum.errors ?? 0; x.cpu += Math.round((r.sum.cpuTimeUs ?? 0) / 1000); }
  for (const r of v?.k ?? []) { const x = at(r.dimensions.date); if (r.dimensions.actionType === "read") x.kvRead += r.sum.requests ?? 0; else x.kvWrite += r.sum.requests ?? 0; }
  for (const r of v?.n ?? []) at(r.dimensions.date).ai += Math.round(r.sum.totalNeurons ?? 0); for (const r of v?.o ?? []) at(r.dimensions.date).objects += r.sum.requests ?? 0;
  const live = (subs ?? []).filter((s) => !/cancel|expired|failed/i.test(s.state ?? "")), work = live.find((s) => /workers/i.test(`${s.rate_plan?.id} ${s.rate_plan?.public_name}`)), ends = live.map((s) => s.current_period_end).filter((x): x is string => Boolean(x)).sort();
  return { id, name, plan: live.map((s) => s.rate_plan?.public_name ?? s.rate_plan?.id ?? "Plan").join(", ") || (subs ? "Free" : "Not readable with this key"), price: subs ? live.reduce((a, s) => a + (s.price ?? 0), 0) : null, periodEnd: work?.current_period_end ?? ends[0] ?? null, free: subs ? !work : null, unpaid: unpaid ? (unpaid.invoices ?? []).reduce((a, i) => a + (i.amount_to_pay ?? 0), 0) : null, bills: hist ? hist.map((h) => ({ day: String(h.occurred_at ?? "").slice(0, 10), usd: Number(h.amount ?? 0), what: String(h.description || h.action || h.type || "Bill").slice(0, 90), status: String(h.status ?? "") })) : null, days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)) };
}
/** A key for statistics only cannot always list the accounts, so ours are known by their numbers. */
const OURS = [{ id: "73157c419e2ed380bc38cb3bed6607d8", name: "Main account (website and WhatsApp)" }, { id: "56bbee1ae042d8a991d6d8b5eddad865", name: "Second account (the address nightlifez.com)" }];
async function accountsOf(key: string): Promise<{ id: string; name: string }[]> { const l = await cf<{ id: string; name: string }[]>(key, "/accounts?per_page=20").catch(() => []), t = new Date().toISOString().slice(0, 10), ok = await Promise.all([...OURS, ...(l ?? []).filter((a) => !OURS.some((o) => o.id === a.id))].slice(0, 5).map((a) => cf(key, "/graphql", { query: "query($a:String!,$d:Date!){viewer{accounts(filter:{accountTag:$a}){k:kvOperationsAdaptiveGroups(limit:1,filter:{date_geq:$d}){sum{requests}}}}}", variables: { a: a.id, d: t } }).then((r) => ((r as { viewer?: { accounts?: unknown[] } })?.viewer?.accounts?.length ? a : null)).catch(() => null))); return ok.filter((x): x is { id: string; name: string } => Boolean(x)); }
/** Asks Cloudflare at most every 15 minutes, however many people have the page open. */
export async function getCloud(fresh = false): Promise<Cloud> {
  const pool = await db(), r = (await pool.query("SELECT key, value FROM market_settings WHERE key = ANY($1::text[])", [[TOKEN, KEPT]])).rows, key = r.find((x) => x.key === TOKEN)?.value as string | undefined, was = r.find((x) => x.key === KEPT)?.value as string | undefined; if (!key) return { connected: false, accounts: [] };
  const old = was ? (JSON.parse(was) as Cloud) : null; if (old && !fresh && Date.now() - Date.parse(old.at ?? "") < 15 * 6e4) return old;
  let out: Cloud; try { const token = openJson<string>(key, TOKEN), acc = await accountsOf(token); out = { connected: true, at: new Date().toISOString(), accounts: await Promise.all(acc.slice(0, 4).map((a) => readAccount(token, a.id, a.name))) }; } catch (e) { out = { connected: true, at: new Date().toISOString(), error: e instanceof Error ? e.message : String(e), accounts: old?.accounts ?? [] }; }
  await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [KEPT, JSON.stringify(out)]); return out;
}
export async function saveKey(raw: unknown, actor: Actor): Promise<void> {
  const key = String(raw ?? "").trim(), pool = await db(), log = (action: string) => recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action, targetType: "server", targetId: "cloudflare" });
  if (!key) { await pool.query("DELETE FROM market_settings WHERE key = ANY($1::text[])", [[TOKEN, KEPT]]); return void (await log("CLOUDFLARE_KEY_REMOVED")); }
  if (!/^[A-Za-z0-9_-]{30,120}$/.test(key)) throw new Error("This does not look like a Cloudflare key. Please copy it again.");
  const acc = await accountsOf(key); if (!acc.length) throw new Error("Cloudflare does not accept this key, or it cannot see an account.");
  // the page needs to look only: a key that can change things is refused
  const can = await cf<unknown>(key, `/accounts/${acc[0]!.id}/workers/scripts`).then(() => true).catch(() => false); if (can) throw new Error("This key can open more than the statistics. Please make one with only “Account Analytics: Read” and “Billing: Read”.");
  await pool.query("INSERT INTO market_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = $2", [TOKEN, sealJson(key, TOKEN)]); await log("CLOUDFLARE_KEY_ADDED"); await getCloud(true);
}
