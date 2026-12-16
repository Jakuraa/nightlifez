/**
 * Switches and recipient policy for the WhatsApp Catalog checkout. Environment only, no I/O.
 *
 * WHATSAPP_COMMERCE_AUTOMATION_ENABLED   "true" turns the automated checkout on (default off).
 * WHATSAPP_COMMERCE_TEST_ALLOWLIST       Comma-separated E.164 numbers and/or BSUIDs. When set,
 *                                        only these customers are processed or messaged. Outside
 *                                        production an EMPTY allowlist means nobody: preview and
 *                                        local runs can never message real customers.
 * WHATSAPP_COMMERCE_CATALOG_URL          Catalog link shared with people who message without a cart.
 * WHATSAPP_COMMERCE_DEFAULT_ORG_ID       Organisation that owns replies sent before a cart maps to an
 *                                        event (defaults to the platform's own organisation).
 */
import { normalizePhoneNumber } from "@nightlifez/shared";
import { isProductionRuntime } from "../runtimeEnv.ts";

export function isCommerceAutomationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED?.trim().toLowerCase() === "true";
}

function normaliseEntry(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^\+?\d[\d\s-]{6,}$/.test(v)) {
    try {
      return normalizePhoneNumber(v.startsWith("+") ? v : `+${v}`);
    } catch {
      return null;
    }
  }
  return v; // BSUID, e.g. "IN.1234..." (case-sensitive)
}

export function commerceAllowlist(env: Record<string, string | undefined> = process.env): Set<string> {
  const out = new Set<string>();
  for (const part of String(env.WHATSAPP_COMMERCE_TEST_ALLOWLIST ?? "").split(",")) {
    const v = normaliseEntry(part);
    if (v) out.add(v);
  }
  return out;
}

/**
 * May the automated checkout process and message this customer?
 * Allowlist set: only listed numbers/BSUIDs. Allowlist empty: production only.
 */
export function isCommerceContactAllowed(
  contact: { userId?: string | null; phone?: string | null },
  env: Record<string, string | undefined> = process.env
): boolean {
  const list = commerceAllowlist(env);
  if (list.size === 0) return isProductionRuntime();
  const phone = contact.phone ? normaliseEntry(contact.phone) : null;
  return Boolean((contact.userId && list.has(contact.userId)) || (phone && list.has(phone)));
}

export function commerceCatalogUrl(env: Record<string, string | undefined> = process.env): string | null {
  const url = env.WHATSAPP_COMMERCE_CATALOG_URL?.trim();
  return url && /^https:\/\//.test(url) ? url : null;
}

export function commerceDefaultOrganizationId(env: Record<string, string | undefined> = process.env): string {
  return env.WHATSAPP_COMMERCE_DEFAULT_ORG_ID?.trim() || "org-nightlifez-originals";
}

/** Key used for a customer in consents and in the inbox: phone when known, else BSUID. */
export function consentKeyFor(contact: { userId?: string | null; phone?: string | null }): string | null {
  return contact.phone || contact.userId || null;
}
