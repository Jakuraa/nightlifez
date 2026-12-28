/**
 * nightlifez-watch: sees every run of our Cloudflare programs (Tail Worker) and keeps the sums: runs, CPU, waiting time, errors.
 * It has no public address and no key. It never keeps who somebody is: no phone numbers, names, codes or addresses with an id.
 */
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

/** Day sums from before the watcher existed, read once from Cloudflare's own statistics on 28 December 2026. [account, day, program, runs, errors, CPU ms] */
const BEFORE = [["main", "2026-12-28", "loopixer", 3402, 0, 61007], ["main", "2026-12-28", "nightlifez-pass", 2, 0, 2], ["main", "2026-12-28", "loopixer-intake", 2, 0, 7], ["main", "2026-12-28", "nightlifez-door", 3395, 0, 1847], ["main", "2026-12-28", "nightlifez-wa-ai", 371, 0, 313], ["main", "2026-12-28", "nightlifez-web", 14, 0, 17], ["main", "2026-12-28", "nightlifez-portal", 2801, 0, 205004], ["main", "2026-12-25", "nightlifez-web", 2100, 0, 2644], ["main", "2026-12-25", "nightlifez-door", 16710, 0, 9268], ["main", "2026-12-25", "nightlifez-portal", 8230, 0, 186433], ["main", "2026-12-25", "nightlifez-pass", 20, 0, 32], ["main", "2026-12-25", "nightlifez-wa-ai", 2590, 0, 2599], ["main", "2026-12-26", "nightlifez-pass", 10, 0, 7], ["main", "2026-12-26", "nightlifez-wa-ai", 3370, 0, 5712], ["main", "2026-12-26", "nightlifez-door", 14630, 10, 8850], ["main", "2026-12-26", "nightlifez-web", 150, 0, 130], ["main", "2026-12-26", "nightlifez-portal", 12350, 0, 693242], ["main", "2026-12-27", "nightlifez-door", 10000, 0, 5709], ["main", "2026-12-27", "nightlifez-wa-ai", 1750, 0, 2748], ["main", "2026-12-27", "loopixer", 18480, 0, 281889], ["main", "2026-12-27", "nightlifez-pass", 20, 0, 11], ["main", "2026-12-27", "nightlifez-feed", 20, 0, 3313], ["main", "2026-12-27", "nightlifez-portal", 7910, 0, 600875], ["main", "2026-12-27", "nightlifez-web", 160, 0, 72], ["main", "2026-12-27", "loopixer-intake", 20, 0, 58], ["second", "2026-12-20", "nightlifez-pass", 490, 0, 362], ["second", "2026-12-21", "nightlifez-pass", 1680, 0, 486], ["second", "2026-12-22", "nightlifez-wa-relay", 1460, 0, 2525], ["second", "2026-12-22", "nightlifez-pass", 110, 0, 72], ["second", "2026-12-23", "nightlifez-pass", 100, 0, 36], ["second", "2026-12-23", "nightlifez-wa-ai", 320, 0, 260], ["second", "2026-12-23", "nightlifez-wa-relay", 400, 0, 737], ["second", "2026-12-24", "jakuraa-web", 2480, 0, 1453], ["second", "2026-12-24", "nightlifez-wa-ai", 4390, 0, 4486], ["second", "2026-12-24", "nightlifez-pass", 260, 0, 91], ["second", "2026-12-24", "nightlifez-wa-relay", 830, 0, 1512], ["second", "2026-12-24", "nightlifez-web", 3700, 0, 4736], ["second", "2026-12-25", "jakuraa-web", 3860, 0, 1513], ["second", "2026-12-25", "nightlifez-portal", 1060, 0, 111139], ["second", "2026-12-25", "nightlifez-web", 15590, 0, 15408], ["second", "2026-12-25", "nightlifez-wa-ai", 1560, 0, 1980], ["second", "2026-12-25", "nightlifez-pass", 60, 0, 21], ["second", "2026-12-25", "nightlifez-bridge", 20320, 0, 17313], ["second", "2026-12-25", "nightlifez-wa-relay", 480, 0, 714], ["second", "2026-12-26", "nightlifez-wa-relay", 820, 0, 1253], ["second", "2026-12-26", "jakuraa-web", 2200, 0, 1088], ["second", "2026-12-26", "nightlifez-bridge", 23020, 0, 26376], ["second", "2026-12-26", "nightlifez-wa-ai", 1530, 0, 1563], ["second", "2026-12-27", "nightlifez-bridge", 14590, 0, 14427], ["second", "2026-12-27", "nightlifez-wa-ai", 700, 0, 634], ["second", "2026-12-27", "jakuraa-web", 1270, 0, 823], ["second", "2026-12-27", "nightlifez-wa-relay", 480, 0, 627], ["second", "2026-12-28", "nightlifez-bridge", 4030, 0, 4372], ["second", "2026-12-28", "nightlifez-wa-relay", 40, 0, 57], ["second", "2026-12-28", "nightlifez-wa-ai", 10, 0, 6], ["second", "2026-12-28", "jakuraa-web", 790, 0, 365]];
export const BUCKETS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 30000, 1e9];
const FIXED = new Set(["api", "admin", "market", "events", "c", "o", "organiser", "sell", "bookings", "account", "report", "policies", "share", "stats", "login", "order", "ask", "me", "media", "push", "id-photo", "insights", "ads", "results", "customers", "control", "people", "self", "reports", "tech", "roles", "overview", "ops", "visitor", "instagram", "hit", "auth", "cron", "expire-holds", "health", "ready", "locations", "sitemap.xml", "robots.txt", "manifest.webmanifest", "privacy", "terms", "organiser-terms", "how-it-works", "data-deletion", "search", "checkout", "webhooks", "whatsapp", "webhook", "feed", "pass", "p", "t", "sim", "notifications", "signout", "host-handoff", "refunds", "support", "contact", "about", "r", "g", "go", "art", "brand", "icons", "_next", "static", "image"]);
/** /events/techno-night-ab12 becomes /events/*: a page, not a person or a single event. */
export function pageOf(url, method = "GET") {
  let p; try { p = new URL(url).pathname; } catch { return "other"; }
  const s = p.split("/").filter(Boolean).slice(0, 5); if (s[0] === "_next") return "/_next";
  const out = "/" + s.map((x) => (FIXED.has(x) ? x : "*")).join("/").replace(/(\/\*)+$/, "/*");
  return (method !== "GET" && method !== "HEAD" ? method + " " : "") + out;
}
export const clean = (s) => String(s ?? "").replace(/https?:\/\/[^\s"')]+/g, (u) => { try { const x = new URL(u); return x.origin + pageOf(u); } catch { return "…"; } }).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "…").replace(/\b[a-z]{2,4}_[a-z0-9-]{8,}/gi, "…").replace(/\b[a-f0-9]{16,}\b/gi, "…").replace(/[A-Za-z0-9_-]{32,}/g, "…").replace(/\+?\d[\d\s-]{6,}\d/g, "…").slice(0, 300);
const BAD = new Set(["exception", "exceededCpu", "exceededMemory", "scriptNotFound", "loadShed"]);
export function rowOf(e) {
  const q = e.event?.request, rpc = e.event?.rpcMethod, what = q ? pageOf(q.url, q.method) : rpc ? `call ${String(rpc).slice(0, 40)}` : e.event?.cron ? "timer" : e.event?.scheduledTime ? "alarm" : e.entrypoint ? `object ${String(e.entrypoint).slice(0, 30)}` : "other";
  const x = e.exceptions?.[0], status = e.event?.response?.status ?? 0, bad = BAD.has(e.outcome), err = bad || status >= 500;
  const said = x ? `${x.name}: ${x.message}` : bad ? e.outcome : e.logs?.find((l) => l.level === "error") ? (e.logs.find((l) => l.level === "error").message ?? []).map((m) => (typeof m === "string" ? m : m?.message ?? "")).join(" ") : status >= 500 ? `Answer ${status}` : "";
  return { s: String(e.scriptName ?? "?").slice(0, 60), t: Number(e.eventTimestamp) || Date.now(), cpu: Math.max(0, Math.round(e.cpuTime ?? 0)), wall: Math.max(0, Math.round(e.wallTime ?? 0)), err: err ? 1 : 0, off: e.outcome === "canceled" ? 1 : 0, p: what, said: clean(said) };
}
export default class Watch extends WorkerEntrypoint {
  async tail(events) { const rows = events.filter((e) => e.scriptName !== "nightlifez-watch").map(rowOf); if (rows.length) await this.box().add(rows); }
  box() { return this.env.BOX.get(this.env.BOX.idFromName("one")); }
  async read(days) { return this.box().read(days); }
  async fetch() { return new Response("Not found", { status: 404 }); }
}
export class Box extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS h (hour INTEGER, script TEXT, n INTEGER, err INTEGER, off INTEGER, cpu INTEGER, wall INTEGER, top INTEGER, PRIMARY KEY (hour, script)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS hist (day INTEGER, script TEXT, k TEXT, b INTEGER, n INTEGER, PRIMARY KEY (day, script, k, b)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS pages (day INTEGER, script TEXT, page TEXT, n INTEGER, err INTEGER, cpu INTEGER, wall INTEGER, top INTEGER, PRIMARY KEY (day, script, page)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS errs (script TEXT, page TEXT, said TEXT, n INTEGER, first INTEGER, last INTEGER, PRIMARY KEY (script, page, said)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS mins (m INTEGER PRIMARY KEY, n INTEGER, err INTEGER, cpu INTEGER, wall INTEGER);
        CREATE TABLE IF NOT EXISTS old (acc TEXT, day TEXT, script TEXT, n INTEGER, err INTEGER, cpu INTEGER, PRIMARY KEY (acc, day, script)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS info (k TEXT PRIMARY KEY, v TEXT)`);
      if (!this.sql.exec("SELECT 1 FROM info WHERE k = 'start'").toArray().length) { for (const r of BEFORE) this.sql.exec("INSERT OR IGNORE INTO old VALUES (?,?,?,?,?,?)", ...r); this.sql.exec("INSERT INTO info VALUES ('start', ?)", String(Date.now())); }
      if ((await ctx.storage.getAlarm()) == null) await ctx.storage.setAlarm(Date.now() + 6 * 36e5);
    });
  }
  add(rows) {
    const b = (v) => BUCKETS.findIndex((x) => v <= x), now = Date.now();
    this.ctx.storage.transactionSync(() => {
      for (const r of rows) {
        const t = Math.abs(r.t - now) < 36e5 ? r.t : now, hour = Math.floor(t / 36e5), day = Math.floor((t + 330 * 6e4) / 864e5), m = Math.floor(t / 6e4);
        this.sql.exec("INSERT INTO h VALUES (?,?,1,?,?,?,?,?) ON CONFLICT DO UPDATE SET n=n+1, err=err+excluded.err, off=off+excluded.off, cpu=cpu+excluded.cpu, wall=wall+excluded.wall, top=max(top,excluded.top)", hour, r.s, r.err, r.off, r.cpu, r.wall, r.cpu);
        for (const [k, v] of [["c", r.cpu], ["w", r.wall]]) this.sql.exec("INSERT INTO hist VALUES (?,?,?,?,1) ON CONFLICT DO UPDATE SET n=n+1", day, r.s, k, b(v));
        const known = this.sql.exec("SELECT 1 FROM pages WHERE day=? AND script=? AND page=?", day, r.s, r.p).toArray().length, full = !known && this.sql.exec("SELECT COUNT(*) AS n FROM pages WHERE day=?", day).one().n >= 400;
        this.sql.exec("INSERT INTO pages VALUES (?,?,?,1,?,?,?,?) ON CONFLICT DO UPDATE SET n=n+1, err=err+excluded.err, cpu=cpu+excluded.cpu, wall=wall+excluded.wall, top=max(top,excluded.top)", day, r.s, full ? "other" : r.p, r.err, r.cpu, r.wall, r.cpu);
        this.sql.exec("INSERT INTO mins VALUES (?,1,?,?,?) ON CONFLICT DO UPDATE SET n=n+1, err=err+excluded.err, cpu=cpu+excluded.cpu, wall=wall+excluded.wall", m, r.err, r.cpu, r.wall);
        if (r.said && (this.sql.exec("SELECT COUNT(*) AS n FROM errs").one().n < 400 || this.sql.exec("SELECT 1 FROM errs WHERE script=? AND page=? AND said=?", r.s, r.p, r.said).toArray().length)) this.sql.exec("INSERT INTO errs VALUES (?,?,?,1,?,?) ON CONFLICT DO UPDATE SET n=n+1, last=excluded.last", r.s, r.p, r.said, t, t);
      }
    });
  }
  async alarm() { await this.tidy(); }
  async tidy() {
    const now = Date.now(), day = Math.floor((now + 330 * 6e4) / 864e5);
    this.sql.exec("DELETE FROM mins WHERE m < ?", Math.floor(now / 6e4) - 2880); this.sql.exec("DELETE FROM pages WHERE day < ?", day - 31); this.sql.exec("DELETE FROM hist WHERE day < ?", day - 31); this.sql.exec("DELETE FROM h WHERE hour < ?", Math.floor(now / 36e5) - 24 * 100); this.sql.exec("DELETE FROM errs WHERE last < ?", now - 14 * 864e5);
    await this.ctx.storage.setAlarm(now + 6 * 36e5);
  }
  read(days = 7) {
    const now = Date.now(), d = Math.min(31, Math.max(1, Number(days) || 7)), day = Math.floor((now + 330 * 6e4) / 864e5), rows = (q, ...a) => this.sql.exec(q, ...a).toArray(), from = Math.floor(((day - d + 1) * 864e5 - 330 * 6e4) / 36e5);
    return {
      now, start: Number(rows("SELECT v FROM info WHERE k='start'")[0].v), buckets: BUCKETS, size: this.sql.databaseSize,
      hours: rows("SELECT * FROM h WHERE hour >= ? ORDER BY hour", from), all: rows("SELECT hour/24 AS d, script, SUM(n) AS n, SUM(err) AS err, SUM(cpu) AS cpu FROM h GROUP BY 1,2 ORDER BY 1"), old: rows("SELECT * FROM old ORDER BY day"),
      hist: rows("SELECT script, k, b, SUM(n) AS n FROM hist WHERE day > ? GROUP BY 1,2,3", day - d), pages: rows("SELECT script, page, SUM(n) AS n, SUM(err) AS err, SUM(cpu) AS cpu, SUM(wall) AS wall, MAX(top) AS top FROM pages WHERE day > ? GROUP BY 1,2 ORDER BY cpu DESC LIMIT 120", day - d),
      errs: rows("SELECT * FROM errs WHERE last > ? ORDER BY last DESC LIMIT 60", now - d * 864e5), mins: rows("SELECT * FROM mins WHERE m > ? ORDER BY m", Math.floor(now / 6e4) - 60)
    };
  }
}
