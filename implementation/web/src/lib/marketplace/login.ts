import crypto from "node:crypto";
import { normalizePhoneNumber } from "@nightlifez/shared";
import { hashSessionToken } from "../auth.ts";
import { reconcileInitialPlatformAdmin } from "../otpService.ts";
import { requireShopBridge } from "./bridge.ts";
import { tx } from "./organisers.ts";

/**
 * Login with WhatsApp: the person sends "LOGIN" to the brand number, the assistant answers with a link that works
 * once and for 10 minutes. WhatsApp has already proven the phone number, so no password and no paid OTP is needed.
 */
export async function loginWithWhatsAppToken(loginToken: string): Promise<{ token: string; admin: boolean }> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(loginToken)) throw new Error("This login link is not valid.");
  const wa = await requireShopBridge().redeemLogin(loginToken);
  if (!wa) throw new Error("This login link is used or older than 10 minutes. Please send LOGIN again.");
  return openSession(wa);
}
/** The same on a computer: the phone number and the 6 digits from the WhatsApp chat. */
export async function loginWithWhatsAppCode(rawPhone: string, code: string): Promise<{ token: string; admin: boolean }> {
  let phone: string; try { phone = normalizePhoneNumber(rawPhone); } catch { throw new Error("Please type the 10-digit number you use on WhatsApp."); }
  const wa = await requireShopBridge().redeemCode(phone.replace(/\D/g, ""), code.replace(/\D/g, ""));
  if (!wa) throw new Error("This code is not right, or it is older than 10 minutes. Send LOGIN ORGANISER again for a new one.");
  return openSession(wa);
}
async function openSession(wa: string): Promise<{ token: string; admin: boolean }> {
  const phone = normalizePhoneNumber("+" + wa.replace(/^\+/, ""));
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["login:" + phone]);
    let u = (await c.query("SELECT * FROM users WHERE phone = $1", [phone])).rows[0];
    if (!u) {
      u = (await c.query("INSERT INTO users (id, full_name, phone, phone_verified_at, status) VALUES ($1,'NIGHTLIFEZ Member',$2,NOW(),'ACTIVE') RETURNING *", [`usr_${crypto.randomUUID().slice(0, 12)}`, phone])).rows[0];
      await c.query("INSERT INTO role_assignments (id, user_id, role) VALUES ($1,$2,'attendee')", [`ra_${crypto.randomUUID().slice(0, 10)}`, u.id]);
    } else {
      if (u.status === "SUSPENDED") throw new Error("This account is suspended.");
      await c.query("UPDATE users SET phone_verified_at = NOW() WHERE id = $1", [u.id]);
    }
    await reconcileInitialPlatformAdmin(c, { id: String(u.id), email: u.email ?? null, fullName: String(u.full_name), phone, phoneVerifiedAt: new Date().toISOString(), preferredCitySlug: "bengaluru", favoriteCategories: [], status: "ACTIVE", createdAt: new Date(u.created_at).toISOString() } as Parameters<typeof reconcileInitialPlatformAdmin>[1]);
    const token = `ses_${crypto.randomBytes(32).toString("hex")}`;
    await c.query("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,NOW() + INTERVAL '7 days')", [`s_${crypto.randomUUID()}`, u.id, hashSessionToken(token)]);
    const admin = (await c.query("SELECT 1 FROM role_assignments WHERE user_id = $1 AND role LIKE 'platform_%' LIMIT 1", [u.id])).rowCount! > 0;
    return { token, admin };
  });
}
