import crypto from "node:crypto";
import { recordAuditLog } from "../authStore.ts";
import { publishOrganiserEvents, readExtras } from "./events.ts";
import { ring } from "./bell.ts";
import { tellOrganiser } from "./orders.ts";
import { db, type Actor } from "./organisers.ts";

/**
 * "Approve who comes": a guest asks first, the organiser says yes or no, and only a yes opens the payment.
 * A yes is a private code that works once. The organiser never sees the phone number, only that there is one.
 */
export interface AskRow { id: string; eventId: string; event: string; name: string; age: number; gender: string; instagram: string; note: string; status: "WAITING" | "YES" | "NO"; at: string; used: boolean }
const PHONE = (raw: string) => raw.replace(/\D/g, "").replace(/^(0091|91|0)(?=\d{10}$)/, "");

export async function askToJoin(slug: string, raw: Record<string, unknown>): Promise<{ token: string } | { error: string }> {
  const name = String(raw.name ?? "").trim().slice(0, 40), phone = PHONE(String(raw.phone ?? "")), age = Number(raw.age), gender = String(raw.gender ?? ""), instagram = String(raw.instagram ?? "").trim().replace(/^.*instagram\.com\//i, "").replace(/[@/?].*$/, (m) => (m.startsWith("@") ? m.slice(1) : "")).slice(0, 30), note = String(raw.note ?? "").trim().slice(0, 200);
  if (name.replace(/[^\p{L}]/gu, "").length < 2) return { error: "Please type your name." };
  if (!/^[6-9]\d{9}$/.test(phone)) return { error: "Please type your 10-digit WhatsApp number." };
  if (!Number.isInteger(age) || age < 21 || age > 99) return { error: "You must be 21 or above." };
  if (!["Man", "Woman", "Other"].includes(gender)) return { error: "Please choose Man, Woman or Other." };
  if (instagram && !/^[A-Za-z0-9._]{2,30}$/.test(instagram)) return { error: "This Instagram name does not look right." };
  const pool = await db(), e = (await pool.query("SELECT id, title, organization_id, extra_json FROM events WHERE slug = $1 AND lifecycle_status = 'PUBLISHED' AND COALESCE(sales_end, starts_at) > NOW()", [slug])).rows[0];
  if (!e || !readExtras(e.extra_json).approve) return { error: "This event does not take requests now." };
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM join_requests WHERE event_id = $1", [e.id])).rows[0].n >= 3000) return { error: "The guest list is full." };
  const id = `jr_${crypto.randomBytes(6).toString("hex")}`, secret = crypto.randomBytes(12).toString("hex");
  // the same number asks again: the first request stays, so nobody can read another person's answer by typing his number
  const r = await pool.query("INSERT INTO join_requests (id, organization_id, event_id, secret, name, phone, age, gender, instagram, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (event_id, phone) DO NOTHING", [id, e.organization_id, e.id, secret, name, phone, age, gender, instagram, note]);
  if (!r.rowCount) return { error: "This number has asked already. Open this page on the same phone to see the answer." };
  await ring(String(e.organization_id), "ask", `🙋 ${name} asks to join`, String(e.title), "/organiser/sell#events", `ask:${id}`);
  // one message for the first request that waits, not one for each
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM join_requests WHERE event_id = $1 AND status = 'WAITING'", [e.id])).rows[0].n === 1) await tellOrganiser(String(e.organization_id), `🙋 ${name} asks to join ${e.title}.\n\nSay yes or no in your account, under Events. Only a yes can pay.`);
  return { token: `${id}.${secret}` };
}
/** What the guest sees when he opens the page again. */
export async function askState(token: string): Promise<{ status: "WAITING" | "YES" | "NO"; code?: string } | null> {
  const [id = "", secret = ""] = token.split("."); if (!/^jr_[0-9a-f]{12}$/.test(id) || !/^[0-9a-f]{24}$/.test(secret)) return null;
  const r = (await (await db()).query("SELECT status, code, secret FROM join_requests WHERE id = $1", [id])).rows[0];
  if (!r || !crypto.timingSafeEqual(Buffer.from(String(r.secret)), Buffer.from(secret))) return null;
  return { status: r.status, ...(r.status === "YES" && r.code ? { code: String(r.code) } : {}) };
}
export async function listAsks(orgId: string, eventId: string | null): Promise<AskRow[]> {
  return (await (await db()).query(`SELECT j.*, e.title, EXISTS (SELECT 1 FROM market_orders o WHERE o.event_id = j.event_id AND o.promo = j.code) AS used FROM join_requests j JOIN events e ON e.id = j.event_id
    WHERE j.organization_id = $1 AND ($2::text IS NULL OR j.event_id = $2) ORDER BY (j.status = 'WAITING') DESC, j.created_at DESC LIMIT 500`, [orgId, eventId])).rows.map((r) => ({ id: String(r.id), eventId: String(r.event_id), event: String(r.title), name: String(r.name), age: r.age, gender: String(r.gender), instagram: String(r.instagram), note: String(r.note), status: r.status, at: new Date(r.created_at).toISOString(), used: r.used }));
}
export async function decideAsks(orgId: string, ids: string[], yes: boolean, actor: Actor): Promise<number> {
  const pool = await db(); let n = 0;
  for (const id of ids.slice(0, 100)) {
    const code = `Y${crypto.randomBytes(7).toString("hex").toUpperCase()}`;
    const r = (await pool.query("UPDATE join_requests SET status = $3, code = $4, decided_at = NOW() WHERE id = $1 AND organization_id = $2 AND status = 'WAITING' RETURNING event_id, phone", [id, orgId, yes ? "YES" : "NO", yes ? code : null])).rows[0];
    if (!r) continue; n++;
    if (yes) await pool.query("INSERT INTO organiser_codes (id, organization_id, event_id, code, kind, value, max_uses) VALUES ($1,$2,$3,$4,'P',0,1)", [`cd_${crypto.randomUUID().slice(0, 12)}`, orgId, r.event_id, code]);
  }
  if (!n) throw new Error("These requests are answered already.");
  if (yes) await publishOrganiserEvents();
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: yes ? "GUESTS_APPROVED" : "GUESTS_REFUSED", targetType: "organization", targetId: orgId, afterJson: { n } });
  return n;
}
