import type { AuthSessionView } from "@nightlifez/shared";
import { tell } from "../mates/mates.ts";
import { getShopBridge } from "./bridge.ts";
import { publishOrganiserEvents } from "./events.ts";
import { markRefundDue } from "./orders.ts";
import { db } from "./organisers.ts";
import { ring } from "./bell.ts";

/** RSVP: a guest who cannot come gives his free place back, and people who wait for a place hear it at once. */
const who = (s: AuthSessionView) => { if (!s.user?.phone || !s.user.phoneVerifiedAt) throw new Error("Please log in with your WhatsApp number."); return { id: s.user.id, wa: s.user.phone.replace(/\D/g, "") }; };
export async function joinWait(s: AuthSessionView, slug: string, on: boolean): Promise<boolean> {
  const u = who(s), pool = await db(), e = (await pool.query("SELECT id, slug, title FROM events WHERE slug = $1 AND lifecycle_status = 'PUBLISHED' AND COALESCE(sales_end, starts_at) > NOW()", [slug])).rows[0]; if (!e) throw new Error("Booking for this event is closed.");
  if (!on) { await pool.query("DELETE FROM event_waits WHERE event_id = $1 AND user_id = $2", [e.id, u.id]); return false; }
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM event_waits WHERE user_id = $1 AND at > NOW() - INTERVAL '30 days'", [u.id])).rows[0].n >= 25) throw new Error("You wait for many events already.");
  await pool.query("INSERT INTO event_waits (event_id, user_id, slug, title) VALUES ($1,$2,$3,$4) ON CONFLICT (event_id, user_id) DO UPDATE SET told_at = NULL, at = NOW() WHERE event_waits.told_at IS NOT NULL", [e.id, u.id, e.slug, e.title]); return true;
}
export async function waits(s: AuthSessionView, slug: string): Promise<boolean> { return Boolean((await (await db()).query("SELECT 1 FROM event_waits WHERE slug = $1 AND user_id = $2 AND told_at IS NULL", [slug, who(s).id])).rowCount); }
/** Tells the people who waited longest, three for each free place, so nobody waits for one who does not come. */
export async function tellWaiting(): Promise<number> {
  const pool = await db(), open = (await pool.query("SELECT DISTINCT w.event_id, w.slug, w.title FROM event_waits w JOIN events e ON e.id = w.event_id WHERE w.told_at IS NULL AND e.lifecycle_status = 'PUBLISHED' AND COALESCE(e.sales_end, e.starts_at) > NOW()")).rows; await pool.query("DELETE FROM event_waits WHERE at < NOW() - INTERVAL '90 days'");
  const shop = open.length ? getShopBridge() : null; if (!shop) return 0; const list = await shop.list(); let n = 0;
  for (const e of open) {
    const x = list.find((i) => i.slug === e.slug), left = x ? (x.types?.length ? x.types.reduce((a, t) => a + (t.hid || (t.st && t.st !== "on") ? 0 : t.left), 0) : x.nights?.length ? x.nights.reduce((a, t) => a + t.left, 0) : x.left ?? 0) : 0; if (left < 1) continue;
    const ids = (await pool.query("UPDATE event_waits SET told_at = NOW() WHERE event_id = $1 AND told_at IS NULL AND user_id IN (SELECT user_id FROM event_waits WHERE event_id = $1 AND told_at IS NULL ORDER BY at LIMIT $2) RETURNING user_id", [e.event_id, Math.min(60, left * 3)])).rows.map((r) => String(r.user_id));
    await tell(ids, "🎟️ A place is free", `${e.title}. Be quick, others hear it too.`, `/events/${e.slug}`, true, "Book now"); n += ids.length;
  }
  return n;
}
/** "I can't come": only for a free pass that was not used, before the start. */
export async function freePlace(s: AuthSessionView, code: string): Promise<void> {
  const u = who(s), pool = await db(), o = (await pool.query("SELECT o.code, o.qty, o.buyer, o.total_inr, o.checked_in, o.refund_state, o.organization_id, e.title, e.starts_at FROM market_orders o JOIN events e ON e.id = o.event_id WHERE o.code = $1 AND o.phone IN ($2,$3) AND o.kind = 'TICKET' AND NOT o.is_test", [code, u.wa, `+${u.wa}`])).rows[0];
  if (!o || o.refund_state !== "NONE") throw new Error("This pass is not open any more."); if (o.total_inr > 0) throw new Error("For a paid ticket please write to us on WhatsApp."); if (o.checked_in || new Date(o.starts_at).getTime() < Date.now()) throw new Error("This pass cannot be given back now.");
  await markRefundDue([code], "The guest gave the free place back", { id: u.id, email: null, role: "consumer" }); await publishOrganiserEvents();
  await ring(String(o.organization_id), "reserve", `${o.buyer} can't come`, `${o.title}. ${o.qty === 1 ? "One place is" : `${o.qty} places are`} free again.`, "/organiser/sell#events", `free:${code}`); await tellWaiting().catch((e) => console.error("[waits]", e instanceof Error ? e.message : e));
}
