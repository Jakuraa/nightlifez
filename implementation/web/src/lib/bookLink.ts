/**
 * Attribution parameters a visitor may arrive with on an event page. They are carried to the
 * book page so TicketPicker can send them with the booking (explicit ?ref= is precedence 2 in
 * resolveAndRecordBookingAttributionTx). The event page is cached (ISR), so this runs in the
 * browser from window.location.search, never on the server.
 */
export const BOOK_PASS_THROUGH_PARAMS = [
  "ref",
  "campaignId",
  "placementId",
  "utm_source",
  "utm_medium",
  "utm_campaign"
] as const;

export function buildBookHref(eventSlug: string, search: string | URLSearchParams = ""): string {
  const sp = typeof search === "string" ? new URLSearchParams(search) : search;
  const out = new URLSearchParams();
  for (const key of BOOK_PASS_THROUGH_PARAMS) {
    const val = sp.get(key)?.trim();
    if (val) out.set(key, val);
  }
  const qs = out.toString();
  const base = `/events/${encodeURIComponent(eventSlug)}/book`;
  return qs ? `${base}?${qs}` : base;
}
