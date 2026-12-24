/**
 * Marketplace mode: every buyer pays NIGHTLIFEZ on WhatsApp, organisers are settled the day after the sale.
 * While it is on, organisers cannot collect on their own UPI ID and cannot send from the brand's WhatsApp number.
 */
export function isMarketplaceMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.NIGHTLIFEZ_MARKETPLACE_MODE?.trim().toLowerCase() === "true";
}
export const HOUSE_ORG_ID = "org-nightlifez-originals";
export const TERMS_VERSION = "2026-12-25";
/** Start of today in India. A sale is due for settlement once its day is over. */
export function istDayStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
}
