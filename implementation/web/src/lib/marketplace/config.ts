/**
 * Marketplace mode: every buyer pays NIGHTLIFEZ on WhatsApp, organisers are settled the day after the sale.
 * While it is on, organisers cannot collect on their own UPI ID and cannot send from the brand's WhatsApp number.
 */
export function isMarketplaceMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.NIGHTLIFEZ_MARKETPLACE_MODE?.trim().toLowerCase() === "true";
}
export const HOUSE_ORG_ID = "org-nightlifez-originals";
export const TERMS_VERSION = "2026-12-27";
/** Shown on every legal page, in the footer and on the contact page. */
export const COMPANY = {
  brand: "NIGHTLIFEZ",
  email: "contact@nightlifez.com",
  office: "Prestige Atlanta, 80 Feet Road, Koramangala 1A Block, Bengaluru, Karnataka 560034",
  whatsapp: "+91 93604 03302",
  whatsappUrl: "https://wa.me/919360403302"
} as const;
/** Start of today in India. A sale is due for settlement once its day is over. */
export function istDayStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
}
