import crypto from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { recordAuditLog } from "../authStore.ts";
import { ensureSchemaBootstrapped } from "../bootstrapDb.ts";
import { getPool } from "../db.ts";
import { HOUSE_ORG_ID, TERMS_VERSION } from "./config.ts";
import { openBytes, openJson, sealBytes, sealJson } from "./seal.ts";

export interface Actor { id: string; email: string | null; role: string }
export async function db(): Promise<Pool> {
  const pool = getPool();
  if (!pool) throw new Error("The database is not connected.");
  await ensureSchemaBootstrapped(pool);
  return pool;
}
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await (await db()).connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const verificationSchema = z.object({
  contactName: z.string().trim().min(3, "Please type your full name.").max(80),
  contactPhone: z.string().trim().transform((s) => s.replace(/[\s-]/g, "").replace(/^(\+?91|0)(?=\d{10}$)/, "")).pipe(z.string().regex(/^[6-9]\d{9}$/, "Please type a 10-digit mobile number.")),
  address: z.string().trim().min(15, "Please type the full address with pincode.").max(300),
  socialLink: z.string().trim().max(200).optional().default(""),
  gstin: z.string().trim().toUpperCase().regex(/^(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "This GST number does not look right.").optional().default(""),
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}\d{4}[A-Z]$/, "This PAN does not look right."),
  bankHolder: z.string().trim().min(3, "Please type the account holder name.").max(100),
  bankAccount: z.string().trim().transform((s) => s.replace(/\s/g, "")).pipe(z.string().regex(/^\d{9,18}$/, "Please check the bank account number.")),
  bankAccountAgain: z.string().trim().transform((s) => s.replace(/\s/g, "")),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "This IFSC does not look right."),
  upiId: z.string().trim().transform((s) => s.replace(/\s/g, "").toLowerCase()).pipe(z.string().regex(/^([a-z0-9._-]{2,64}@[a-z][a-z0-9]{1,31})?$/, "This UPI ID does not look right. It looks like name@bank.")).optional().default(""),
  noUpi: z.boolean().optional().default(false),
  idDocumentId: z.string().trim().min(5, "Please add a photo of your ID."),
  agree: z.literal(true, { message: "Please accept the organiser terms." })
}).refine((v) => v.bankAccount === v.bankAccountAgain, { message: "The two account numbers are not the same.", path: ["bankAccountAgain"] })
  .refine((v) => v.upiId || v.noUpi, { message: "Please type your UPI ID, or tick that you have none.", path: ["upiId"] })
  .refine((v) => !v.gstin || v.gstin.slice(2, 12) === v.pan, { message: "The GST number and the PAN do not match.", path: ["gstin"] });

interface Sealed { pan: string; bankHolder: string; bankAccount: string; ifsc: string; /** missing in details sent before 27 Dec 2026 */ upiId?: string }
/** Enough to recognise the UPI ID, not enough to use it. */
export const upiShown = (u: string) => (u ? `${u.slice(0, 2)}•••${u.slice(u.indexOf("@"))}` : null);

export async function submitVerification(orgId: string, raw: unknown, actor: Actor) {
  const parsed = verificationSchema.safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
  const v = parsed.data;
  return tx(async (c) => {
    const org = (await c.query("SELECT approval_status FROM organizations WHERE id = $1 FOR UPDATE", [orgId])).rows[0];
    if (!org) throw new Error("Organiser not found.");
    if (org.approval_status === "SUSPENDED") throw new Error("This organiser account is suspended.");
    const doc = await c.query("SELECT 1 FROM media_files WHERE id = $1 AND organization_id = $2 AND kind = 'ID'", [v.idDocumentId, orgId]);
    if (!doc.rowCount) throw new Error("Please add a photo of your ID.");
    const secret: Sealed = { pan: v.pan, bankHolder: v.bankHolder, bankAccount: v.bankAccount, ifsc: v.ifsc, upiId: v.upiId };
    await c.query(
      `INSERT INTO organiser_verifications (organization_id, status, contact_name, contact_phone, address, social_link, gstin, sealed_json, pan_last4, account_last4, id_document_id, agreed_terms_version, agreed_at, upi_shown)
       VALUES ($1,'SUBMITTED',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),$12)
       ON CONFLICT (organization_id) DO UPDATE SET status='SUBMITTED', contact_name=$2, contact_phone=$3, address=$4, social_link=$5, gstin=$6, sealed_json=$7,
         pan_last4=$8, account_last4=$9, id_document_id=$10, agreed_terms_version=$11, agreed_at=NOW(), upi_shown=$12, submitted_at=NOW(), reviewed_at=NULL, reviewed_by=NULL, review_note=NULL`,
      [orgId, v.contactName, v.contactPhone, v.address, v.socialLink || null, v.gstin || null, sealJson(secret, orgId), v.pan.slice(-4), v.bankAccount.slice(-4), v.idDocumentId, TERMS_VERSION, upiShown(v.upiId)]
    );
    // New bank details always need a new check: a stolen login must not redirect payouts. An approved organiser keeps selling
    // meanwhile; only his settlements wait (they need an approved verification).
    if (org.approval_status !== "APPROVED") await c.query("UPDATE organizations SET approval_status = 'PENDING' WHERE id = $1", [orgId]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_VERIFICATION_SUBMITTED", targetType: "organization", targetId: orgId, afterJson: { accountLast4: v.bankAccount.slice(-4) } }, c);
    return { status: "SUBMITTED" };
  });
}

/** Adds, changes or removes only the UPI ID. Money goes there, so it needs a new check like a new bank account. */
export async function saveUpi(orgId: string, raw: unknown, actor: Actor) {
  const p = verificationSchema.shape.upiId.safeParse(raw); if (!p.success) throw new Error(p.error.issues[0]!.message);
  await tx(async (c) => {
    const r = (await c.query("SELECT status, sealed_json FROM organiser_verifications WHERE organization_id = $1 FOR UPDATE", [orgId])).rows[0];
    if (!r) throw new Error("Please send your details first.");
    if (!["APPROVED", "SUBMITTED"].includes(String(r.status))) throw new Error("Please correct your details first.");
    const old = openJson<Sealed>(String(r.sealed_json), orgId); if ((old.upiId ?? "") === p.data) return;
    await c.query("UPDATE organiser_verifications SET sealed_json = $2, upi_shown = $3, status = 'SUBMITTED', submitted_at = NOW(), reviewed_at = NULL, reviewed_by = NULL, review_note = NULL WHERE organization_id = $1", [orgId, sealJson({ ...old, upiId: p.data }, orgId), upiShown(p.data)]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_UPI_CHANGED", targetType: "organization", targetId: orgId, afterJson: { upi: upiShown(p.data) } }, c);
  });
}

/** Phone, address and link can change without a new check. Name, PAN, ID and bank cannot. */
export async function saveContact(orgId: string, raw: Record<string, unknown>, actor: Actor) {
  const v = z.object({ contactPhone: verificationSchema.shape.contactPhone, address: verificationSchema.shape.address, socialLink: verificationSchema.shape.socialLink }).safeParse(raw);
  if (!v.success) throw new Error(v.error.issues[0]!.message);
  const r = await (await db()).query("UPDATE organiser_verifications SET contact_phone = $2, address = $3, social_link = $4 WHERE organization_id = $1", [orgId, v.data.contactPhone, v.data.address, v.data.socialLink || null]);
  if (!r.rowCount) throw new Error("Please send your details first.");
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_CONTACT_CHANGED", targetType: "organization", targetId: orgId });
}
/** A brand name must not look like ours or belong to another approved organiser. */
export async function checkBrandName(name: string): Promise<void> {
  const key = (s: string) => s.toLowerCase().replace(/1|!/g, "i").replace(/0/g, "o").replace(/3/g, "e").replace(/5/g, "s").replace(/[^a-z]/g, "");
  if (/n[iy]g?h?t+l+[iy]f+e*[zs]/.test(key(name))) throw new Error("NIGHTLIFEZ is our own name. Please type the name of your brand.");
  if ((await (await db()).query("SELECT 1 FROM organizations WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) AND approval_status = 'APPROVED' LIMIT 1", [name])).rowCount) throw new Error("Another organiser already uses this name. Please add your city or a word to it.");
}

export async function decideOrganiser(orgId: string, decision: "APPROVE" | "REJECT" | "SUSPEND", note: string, actor: Actor) {
  if (orgId === HOUSE_ORG_ID) throw new Error("This is your own organiser account.");
  const out = await tx(async (c) => {
    const org = (await c.query("SELECT approval_status FROM organizations WHERE id = $1 FOR UPDATE", [orgId])).rows[0];
    if (!org) throw new Error("Organiser not found.");
    const v = (await c.query("SELECT status FROM organiser_verifications WHERE organization_id = $1 FOR UPDATE", [orgId])).rows[0];
    if (decision === "APPROVE" && !v) throw new Error("This organiser has not sent the ID and bank details yet.");
    if (decision !== "APPROVE" && note.trim().length < 5) throw new Error("Please write the reason. The organiser will see it.");
    const status = { APPROVE: "APPROVED", REJECT: "REJECTED", SUSPEND: "SUSPENDED" }[decision];
    await c.query("UPDATE organizations SET approval_status = $2 WHERE id = $1", [orgId, status]);
    await c.query("UPDATE organiser_verifications SET status = $2, reviewed_at = NOW(), reviewed_by = $3, review_note = $4 WHERE organization_id = $1", [orgId, status, actor.id, note.trim() || null]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: `ORGANISER_${decision}`, targetType: "organization", targetId: orgId, beforeJson: { status: org.approval_status }, afterJson: { status, note } }, c);
    return { status };
  });
  const { ring } = await import("./bell.ts"); await ring(orgId, "money", decision === "APPROVE" ? "✅ You are approved" : decision === "REJECT" ? "Please correct your details" : "Your account is on hold", decision === "APPROVE" ? "Publish your event now and share its link." : note.trim(), decision === "APPROVE" ? "/organiser/sell#events" : "/organiser/sell#account");
  const { tellOrganiser } = await import("./orders.ts");
  await tellOrganiser(orgId, decision === "APPROVE" ? "✅ You are approved!\n\nPublish your event now and share its link with your people. From the day after a sale you can ask for your money in your account." : decision === "REJECT" ? `One small thing to correct in your details:\n\n${note.trim()}` : `Your organiser account is on hold:\n\n${note.trim()}`);
  return out;
}

export async function assertOrganiserApproved(orgId: string): Promise<void> {
  const r = await (await db()).query("SELECT approval_status FROM organizations WHERE id = $1", [orgId]);
  if (r.rows[0]?.approval_status !== "APPROVED") throw new Error("Your organiser account is waiting for approval. You can save drafts, but not publish yet.");
}

/** Full details, for the owner's check and for the bank transfer only. Every look is logged. */
export async function openVerification(orgId: string, actor: Actor) {
  const pool = await db();
  const r = (await pool.query("SELECT * FROM organiser_verifications WHERE organization_id = $1", [orgId])).rows[0];
  if (!r) return null;
  await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_DETAILS_VIEWED", targetType: "organization", targetId: orgId });
  return { ...openJson<Sealed>(String(r.sealed_json), orgId), contactName: String(r.contact_name), contactPhone: String(r.contact_phone), address: String(r.address), socialLink: r.social_link as string | null, gstin: r.gstin as string | null, idDocumentId: r.id_document_id as string | null };
}

const MAX_BYTES = 3 * 1024 * 1024;
function sniff(b: Buffer): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}
export async function saveFile(orgId: string, kind: "ID" | "EVENT", bytes: Buffer, actor: Actor): Promise<string> {
  if (bytes.length > MAX_BYTES) throw new Error("This photo is too big. Please use one below 3 MB.");
  const type = sniff(bytes);
  if (!type) throw new Error("Please use a JPG, PNG or WebP photo.");
  const pool = await db();
  const n = (await pool.query("SELECT COUNT(*)::int AS n FROM media_files WHERE organization_id = $1 AND created_at > NOW() - INTERVAL '1 day'", [orgId])).rows[0].n;
  if (n >= 60) throw new Error("Too many photos today. Please try again tomorrow.");
  const id = `${kind === "ID" ? "id" : "ev"}_${crypto.randomBytes(16).toString("hex")}`;
  await pool.query("INSERT INTO media_files (id, organization_id, kind, content_type, bytes, created_by) VALUES ($1,$2,$3,$4,$5,$6)", [id, orgId, kind, type, kind === "ID" ? sealBytes(bytes, id) : bytes, actor.id]);
  return id;
}
export async function readFile(id: string): Promise<{ kind: string; type: string; bytes: Buffer; organizationId: string } | null> {
  if (!/^(id|ev)_[0-9a-f]{32}$/.test(id)) return null;
  const r = (await (await db()).query("SELECT * FROM media_files WHERE id = $1", [id])).rows[0];
  if (!r) return null;
  return { kind: String(r.kind), type: String(r.content_type), organizationId: String(r.organization_id), bytes: r.kind === "ID" ? openBytes(r.bytes as Buffer, id) : (r.bytes as Buffer) };
}
