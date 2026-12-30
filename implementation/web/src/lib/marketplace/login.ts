import crypto from "node:crypto";
import { normalizePhoneNumber } from "@nightlifez/shared";
import { hashSessionToken } from "../auth.ts";
import { reconcileInitialPlatformAdmin } from "../otpService.ts";
import { callBot, requireShopBridge } from "./bridge.ts";
import { tx } from "./organisers.ts";

/**
 * Login with WhatsApp: the person sends "LOGIN" to the brand number, the assistant answers with a link that works
 * once and for 10 minutes. WhatsApp has already proven the phone number, so no password and no paid OTP is needed.
 */
export async function loginWithWhatsAppToken(loginToken: string): Promise<{ token: string; admin: boolean; phone: string }> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(loginToken)) throw new Error("This login link is not valid.");
  const wa = await requireShopBridge().redeemLogin(loginToken);
  if (!wa) throw new Error("This login link is used or older than 10 minutes. Please send LOGIN again.");
  return openSession(wa);
}
const WHY: Record<string, string> = { number: "Please type a 10-digit Indian mobile number that has WhatsApp.", many: "You asked for many codes today. Please use the green WhatsApp button.", wait: "We sent you a code already. Please use the newest one, or wait 10 minutes.", busy: "We cannot send codes right now. Please use the green WhatsApp button.", send: "We could not reach this number on WhatsApp. Please use the green WhatsApp button." };
/** Sends a 6-digit login code to a WhatsApp number. */
export async function sendLoginCode(rawPhone: string): Promise<void> {
  let phone: string; try { phone = normalizePhoneNumber(rawPhone); } catch { throw new Error(WHY.number); }
  const r = await callBot<{ ok?: boolean; error?: string }>("__shop", "otp", phone.replace(/\D/g, ""));
  if (!r?.ok) throw new Error(WHY[r?.error ?? "send"] ?? WHY.send);
}
/** The same on a computer: the phone number and the 6 digits from the WhatsApp chat. */
export async function loginWithWhatsAppCode(rawPhone: string, code: string): Promise<{ token: string; admin: boolean; phone: string }> {
  let phone: string; try { phone = normalizePhoneNumber(rawPhone); } catch { throw new Error("Please type the 10-digit number you use on WhatsApp."); }
  const wa = await requireShopBridge().redeemCode(phone.replace(/\D/g, ""), code.replace(/\D/g, ""));
  if (!wa) throw new Error("This code is not right, or it is older than 10 minutes. Please ask for a new one.");
  return openSession(wa);
}
async function openSession(wa: string): Promise<{ token: string; admin: boolean; phone: string }> {
  const phone = normalizePhoneNumber("+" + wa.replace(/^\+/, ""));
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["login:" + phone]);
    let u = (await c.query("SELECT * FROM users WHERE phone = $1", [phone])).rows[0];
    // somebody typed this number into his own account and never proved it. The real owner of the number must not land in that stranger's account
    if (u && !u.phone_verified_at && !(await c.query("SELECT 1 FROM role_assignments WHERE user_id = $1 AND role = 'platform_super_admin'", [u.id])).rowCount && (u.password_hash || u.email || (await c.query("SELECT 1 FROM sessions WHERE user_id = $1 LIMIT 1", [u.id])).rowCount)) { await c.query("UPDATE users SET phone = NULL WHERE id = $1", [u.id]); u = undefined; }
    if (!u) {
      u = (await c.query("INSERT INTO users (id, full_name, phone, phone_verified_at, status) VALUES ($1,'NIGHTLIFEZ Member',$2,NOW(),'ACTIVE') RETURNING *", [`usr_${crypto.randomUUID().slice(0, 12)}`, phone])).rows[0];
      await c.query("INSERT INTO role_assignments (id, user_id, role) VALUES ($1,$2,'attendee')", [`ra_${crypto.randomUUID().slice(0, 10)}`, u.id]);
    } else {
      if (u.status === "SUSPENDED") throw new Error("This account is suspended.");
      await c.query("UPDATE users SET phone_verified_at = NOW() WHERE id = $1", [u.id]);
    }
    await reconcileInitialPlatformAdmin(c, { id: String(u.id), email: u.email ?? null, fullName: String(u.full_name), phone, phoneVerifiedAt: new Date().toISOString(), preferredCitySlug: "bengaluru", favoriteCategories: [], status: "ACTIVE", createdAt: new Date(u.created_at).toISOString() } as Parameters<typeof reconcileInitialPlatformAdmin>[1]);
    const admin = (await c.query("SELECT 1 FROM role_assignments WHERE user_id = $1 AND (role LIKE 'platform_%' OR role IN ('support_agent','finance_ops')) UNION SELECT 1 FROM admin_access WHERE phone = $2 AND NOT off AND (until_at IS NULL OR until_at > NOW()) LIMIT 1", [u.id, phone])).rowCount! > 0;
    const token = `ses_${crypto.randomBytes(32).toString("hex")}`;
    await c.query("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,NOW() + $4::int * INTERVAL '1 day')", [`s_${crypto.randomUUID()}`, u.id, hashSessionToken(token), admin ? 7 : 30]);
    return { token, admin, phone };
  });
}
