/** Booking fee paid by the buyer on top of the organiser's ticket price. GST is inside the fee. */
export const BOOKING_FEE_PERCENT = 10;
export const FEE_GST_PERCENT = 18;

export function bookingFee(ticketInr: number): number {
  if (!Number.isInteger(ticketInr) || ticketInr < 0) throw new Error("Ticket price must be a whole number of rupees.");
  return Math.round((ticketInr * BOOKING_FEE_PERCENT) / 100);
}
/** What the buyer sees and pays for one ticket, from the first screen on. */
export const buyerPrice = (ticketInr: number): number => ticketInr + bookingFee(ticketInr);
/** Split of a fee into GST and what is left (in rupees, two decimals). */
export function feeSplit(feeInr: number): { gst: number; net: number } {
  const gst = Math.round((feeInr * FEE_GST_PERCENT * 100) / (100 + FEE_GST_PERCENT)) / 100;
  return { gst, net: Math.round((feeInr - gst) * 100) / 100 };
}
