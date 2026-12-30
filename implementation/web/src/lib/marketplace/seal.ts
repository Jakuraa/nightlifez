import crypto from "node:crypto";
import { isProductionRuntime } from "../runtimeEnv.ts";

/** PAN, bank account and ID files are stored encrypted (AES-256-GCM). The key is a Worker secret, never in the database. */
function key(): Buffer {
  const raw = process.env.NIGHTLIFEZ_KYC_KEY?.trim() ?? "";
  if (raw.length < 32) {
    if (isProductionRuntime()) { console.error("NIGHTLIFEZ_KYC_KEY (32+ characters) is required to store organiser details."); throw new Error("We cannot save papers right now. Please try again in an hour, or write to us on WhatsApp."); }
    return crypto.createHash("sha256").update("local-development-only").digest();
  }
  return crypto.createHash("sha256").update(raw).digest();
}
export function sealBytes(plain: Uint8Array, context: string): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function openBytes(sealed: Uint8Array, context: string): Buffer {
  const b = Buffer.from(sealed);
  const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
export const sealJson = (v: unknown, context: string): string => sealBytes(Buffer.from(JSON.stringify(v)), context).toString("base64");
export const openJson = <T>(v: string, context: string): T => JSON.parse(openBytes(Buffer.from(v, "base64"), context).toString("utf8")) as T;
