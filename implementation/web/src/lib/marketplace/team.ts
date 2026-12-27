import crypto from "node:crypto";
import type { AuthSessionView } from "@nightlifez/shared";
import { normalizePhoneNumber } from "@nightlifez/shared";
import { recordAuditLog } from "../authStore.ts";
import { HOUSE_ORG_ID } from "./config.ts";
import { db, type Actor } from "./organisers.ts";

/** What somebody may do for one organiser. The owner can do everything; bank details, team and settlements stay with him. */
export type Power = "events" | "door" | "insights" | "ads" | "money" | "owner";
export type TeamRole = "OWNER" | "MANAGER" | "DOOR" | "MARKETING" | "ACCOUNTS";
export const POWERS: Record<TeamRole, Power[]> = {
  OWNER: ["events", "door", "insights", "ads", "money", "owner"],
  MANAGER: ["events", "door", "insights", "ads"],
  DOOR: ["door"],
  MARKETING: ["insights", "ads"],
  ACCOUNTS: ["money"]
};
export interface Seat { orgId: string; name: string; status: string; role: TeamRole; powers: Power[] }

/** Every organiser this login works for: his own first, then those where the owner added his phone number. */
export async function seatsOf(s: AuthSessionView): Promise<Seat[]> {
  if (!s.user) return [];
  const pool = await db(), own = s.assignments.filter((a) => ["organiser_owner", "organiser_admin"].includes(a.role) && a.organizationId && !a.eventId && a.organizationId !== HOUSE_ORG_ID).map((a) => a.organizationId!);
  const [mine, team] = await Promise.all([
    own.length ? pool.query("SELECT id, name, approval_status FROM organizations WHERE id = ANY($1::text[]) ORDER BY created_at", [own]) : null,
    // only a phone number WhatsApp has proven opens a team seat
    pool.query("SELECT t.role, g.id, g.name, g.approval_status FROM users u JOIN organiser_team t ON t.phone = u.phone JOIN organizations g ON g.id = t.organization_id WHERE u.id = $1 AND u.phone_verified_at IS NOT NULL ORDER BY t.created_at", [s.user.id])
  ]);
  const out: Seat[] = (mine?.rows ?? []).map((g) => ({ orgId: String(g.id), name: String(g.name), status: String(g.approval_status), role: "OWNER", powers: POWERS.OWNER }));
  for (const t of team.rows) if (!out.some((x) => x.orgId === t.id)) out.push({ orgId: String(t.id), name: String(t.name), status: String(t.approval_status), role: t.role as TeamRole, powers: POWERS[t.role as TeamRole] ?? [] });
  return out;
}
export const pickSeat = (seats: Seat[], wanted: string | null): Seat | null => (wanted ? seats.find((x) => x.orgId === wanted) ?? null : seats[0] ?? null);

export interface TeamMember { id: string; name: string; phone: string; role: TeamRole; addedAt: string; lastSeen: string | null }
export async function listTeam(orgId: string): Promise<TeamMember[]> {
  const r = await (await db()).query("SELECT * FROM organiser_team WHERE organization_id = $1 ORDER BY created_at", [orgId]);
  return r.rows.map((t) => ({ id: String(t.id), name: String(t.name), phone: String(t.phone), role: t.role as TeamRole, addedAt: new Date(t.created_at).toISOString(), lastSeen: t.last_seen_at ? new Date(t.last_seen_at).toISOString() : null }));
}
export async function saveMember(orgId: string, raw: Record<string, unknown>, actor: Actor): Promise<void> {
  const name = String(raw.name ?? "").trim().slice(0, 60), role = String(raw.role ?? "") as TeamRole; let phone: string;
  if (name.length < 2) throw new Error("Please type the name.");
  if (role === "OWNER" || !(role in POWERS)) throw new Error("Please choose what this person does.");
  try { phone = normalizePhoneNumber(String(raw.phone ?? "")); } catch { throw new Error("Please type the 10-digit WhatsApp number."); }
  const pool = await db(), owner = (await pool.query("SELECT u.phone FROM organizations g JOIN users u ON u.id = g.created_by WHERE g.id = $1", [orgId])).rows[0];
  if (owner?.phone === phone) throw new Error("This is your own number. You already have all powers.");
  if ((await pool.query("SELECT COUNT(*)::int AS n FROM organiser_team WHERE organization_id = $1 AND phone <> $2", [orgId, phone])).rows[0].n >= 50) throw new Error("50 people are the most for one team.");
  await pool.query("INSERT INTO organiser_team (id, organization_id, phone, name, role, created_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (organization_id, phone) DO UPDATE SET name = $4, role = $5", [`tm_${crypto.randomUUID().slice(0, 12)}`, orgId, phone, name, role, actor.id]);
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_TEAM_SAVED", targetType: "organization", targetId: orgId, afterJson: { phoneEnd: phone.slice(-4), role } });
}
export async function removeMember(orgId: string, id: string, actor: Actor): Promise<void> {
  const r = await (await db()).query("DELETE FROM organiser_team WHERE id = $1 AND organization_id = $2 RETURNING phone", [id, orgId]);
  if (!r.rowCount) throw new Error("This person is not in your team.");
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_TEAM_REMOVED", targetType: "organization", targetId: orgId, afterJson: { phoneEnd: String(r.rows[0].phone).slice(-4) } });
}
export async function markSeen(orgId: string, userId: string): Promise<void> {
  await (await db()).query("UPDATE organiser_team t SET last_seen_at = NOW() FROM users u WHERE u.id = $2 AND t.phone = u.phone AND t.organization_id = $1 AND (t.last_seen_at IS NULL OR t.last_seen_at < NOW() - INTERVAL '10 minutes')", [orgId, userId]);
}
/** Who did what for this organiser: the newest changes, in plain words. */
export async function teamHistory(orgId: string) {
  const r = await (await db()).query(
    `SELECT a.action, a.created_at, a.after_json, u.full_name, u.phone, (SELECT name FROM organiser_team t WHERE t.organization_id = $1 AND t.phone = u.phone) AS member, e.title
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id LEFT JOIN events e ON a.target_type = 'event' AND e.id = a.target_id
     WHERE (a.target_type = 'organization' AND a.target_id = $1 AND a.action NOT IN ('ORGANISER_DETAILS_VIEWED')) OR (a.target_type = 'event' AND e.organization_id = $1)
     ORDER BY a.created_at DESC LIMIT 60`, [orgId]);
  const WORD: Record<string, string> = { EVENT_CREATED: "made the event", EVENT_UPDATED: "changed the event", EVENT_CANCELLED: "cancelled the event", EVENT_PAUSED: "paused the sale of", EVENT_RESUMED: "started the sale again of", ORGANISER_VERIFICATION_SUBMITTED: "sent the details for approval", ORGANISER_APPROVE: "approved this account", ORGANISER_REJECT: "asked for a correction", ORGANISER_SUSPEND: "put this account on hold", ORGANISER_TEAM_SAVED: "added or changed a team member", ORGANISER_TEAM_REMOVED: "removed a team member", PAYOUTS_PAUSED: "put settlements on hold", PAYOUTS_RESUMED: "started settlements again", ORGANISER_TRACKING_SAVED: "changed the ad tags" };
  return r.rows.filter((a) => WORD[String(a.action)]).map((a) => ({ at: new Date(a.created_at).toISOString(), who: /^ORGANISER_(APPROVE|REJECT|SUSPEND)$|^PAYOUTS_/.test(String(a.action)) ? "NIGHTLIFEZ" : String(a.member ?? "Owner"), what: `${WORD[String(a.action)]}${a.title ? ` “${a.title}”` : ""}` }));
}
