import { stays } from "../insights/journey.ts";
import { getCounter } from "../marketplace/bridge.ts";
import { db } from "../marketplace/organisers.ts";

/** Seconds on each page, from the step lists of the newest visits of the last two days. Kept 5 minutes, because each visit is one question to the counter. */
let kept: { at: number; v: { visits: number; pages: { path: string; seconds: number; visits: number }[] } } | null = null; const MOST = 80;
export async function pageStays(host: string | null, now = Date.now()) {
  if (kept && now - kept.at < 5 * 6e4) return kept.v; const web = getCounter(host); if (!web) return { visits: 0, pages: [] };
  const day = (n: number) => new Date(now + 330 * 6e4 - n * 864e5).toISOString().slice(0, 10), l = (await web.visits([day(0), day(1)])).filter((v) => v.m).sort((a, b) => b.l - a.l).slice(0, MOST), out: (string | number)[][][] = [];
  for (let i = 0; i < l.length; i += 10) out.push(...(await Promise.all(l.slice(i, i + 10).map((v) => web.story(v.d, v.v).then((s) => s.steps, () => [])))));
  const v = { visits: out.length, pages: stays(out) }; kept = { at: now, v }; return v;
}
export interface OrgRow { id: string; name: string; status: string; last: string | null; days: number; opens: number; did: number; errors: number; live: number; sold: number; sales: number; stuck: string }
/** Every organiser: how often he comes, what he does, and where he stopped. 30 days. */
export async function orgWatch(): Promise<OrgRow[]> {
  const r = (await (await db()).query(`SELECT g.id, g.name, g.approval_status AS status, a.last, COALESCE(a.days,0)::int AS days, COALESCE(a.opens,0)::int AS opens, COALESCE(a.did,0)::int AS did, COALESCE(a.errors,0)::int AS errors,
    (SELECT COUNT(*) FROM events e WHERE e.organization_id = g.id)::int AS events, (SELECT COUNT(*) FROM events e WHERE e.organization_id = g.id AND e.lifecycle_status = 'PUBLISHED' AND e.starts_at > NOW())::int AS live,
    COALESCE(o.sold,0)::int AS sold, COALESCE(o.sales,0)::int AS sales, (SELECT v.status FROM organiser_verifications v WHERE v.organization_id = g.id LIMIT 1) AS papers
    FROM organizations g LEFT JOIN (SELECT organization_id, MAX(at) AS last, COUNT(DISTINCT (at AT TIME ZONE 'Asia/Kolkata')::date) AS days, COUNT(*) FILTER (WHERE kind = 'open') AS opens, COUNT(*) FILTER (WHERE kind = 'did') AS did, COUNT(*) FILTER (WHERE kind = 'error') AS errors FROM organiser_activity WHERE at > NOW() - INTERVAL '30 days' GROUP BY 1) a ON a.organization_id = g.id
    LEFT JOIN (SELECT organization_id, SUM(qty) AS sold, SUM(tickets_inr) AS sales FROM market_orders WHERE kind = 'TICKET' AND NOT is_test AND refund_state = 'NONE' AND paid_at > NOW() - INTERVAL '30 days' GROUP BY 1) o ON o.organization_id = g.id
    WHERE g.created_by IS NOT NULL ORDER BY a.last DESC NULLS LAST LIMIT 500`)).rows;
  return r.map((x) => ({ id: String(x.id), name: String(x.name), status: String(x.status), last: x.last ? new Date(x.last).toISOString() : null, days: x.days, opens: x.opens, did: x.did, errors: x.errors, live: x.live, sold: x.sold, sales: x.sales, stuck: !x.events ? "No event yet" : !x.papers ? "Papers not sent" : x.status !== "APPROVED" ? "Waits for approval" : !x.live ? "No event on sale" : !x.sold ? "On sale, nothing sold" : "Selling" }));
}
/** One organiser, step by step, with the time to the next step. */
export async function orgLife(id: string): Promise<{ name: string; steps: { at: string; kind: string; what: string; wait: number | null }[]; pages: { name: string; times: number }[] }> {
  const pool = await db(), [g, a, p] = await Promise.all([pool.query("SELECT name FROM organizations WHERE id = $1", [id]), pool.query("SELECT at, kind, what FROM organiser_activity WHERE organization_id = $1 ORDER BY at DESC LIMIT 200", [id]), pool.query("SELECT what, COUNT(*)::int AS n FROM organiser_activity WHERE organization_id = $1 AND kind = 'open' GROUP BY 1 ORDER BY 2 DESC LIMIT 12", [id])]);
  return { name: String(g.rows[0]?.name ?? "Organiser"), pages: p.rows.map((x) => ({ name: String(x.what), times: x.n })), steps: a.rows.map((x, i) => { const next = a.rows[i - 1]; return { at: new Date(x.at).toISOString(), kind: String(x.kind), what: String(x.what), wait: next ? Math.round((new Date(next.at).getTime() - new Date(x.at).getTime()) / 1000) : null }; }) };
}
