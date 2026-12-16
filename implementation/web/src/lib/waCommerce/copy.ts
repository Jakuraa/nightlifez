/**
 * Customer-facing WhatsApp text for the catalog checkout. Pure functions. Every fact in these
 * messages comes from server data passed in (event, tiers, booking, organiser UPI profile);
 * nothing is made up here. Free-form text is only ever sent inside the 24-hour customer
 * service window, in reply to the customer.
 */
import { GENDER_OPTIONS } from "./parse.ts";

export const CHECKOUT_NOTICE_VERSION = "WA-CHECKOUT-2026-12-v1";

export interface CartSummaryLine {
  tierName: string;
  quantity: number;
  unitPriceInr: number;
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function cartSummary(eventTitle: string, when: string, lines: CartSummaryLine[], totalInr: number): string {
  const items = lines.map((l) => `• ${l.quantity} × ${l.tierName} (${inr(l.unitPriceInr)} each)`).join("\n");
  return `*${eventTitle}*\n${when}\n${items}\nTotal: *${inr(totalInr)}* (incl. booking fees)`;
}

export function cartAccepted(summary: string): string {
  return [
    `Got your order ✅\n${summary}`,
    "To issue your pass we need 3 details: your *age* (to check the event's age limit), *gender* and *city* (for the organiser's guest list). They are used only for this booking, shared only with the event organiser, and never printed on the pass or in any link.",
    "Reply with your *age* in numbers to agree and continue, or reply CANCEL to stop."
  ].join("\n\n");
}

export function askAge(): string {
  return "Please reply with your *age* in numbers (for example 24).";
}

export function askGender(): string {
  return `Thanks. Your *gender*? Reply with a number:\n${GENDER_OPTIONS.map((g, i) => `${i + 1}. ${g.label}`).join("\n")}`;
}

export function askCity(): string {
  return "And which *city* are you coming from?";
}

export function underAge(minAge: number): string {
  return `Sorry, this event is ${minAge}+ only, so we can't issue a pass for this order. Your order is cancelled and you have not been charged.`;
}

export function paymentInstructions(p: {
  totalInr: number;
  payeeName: string;
  upiId: string;
  referenceCode: string;
  holdMinutes: number;
  organiserNote: string | null;
}): string {
  return [
    `All set. To pay *${inr(p.totalInr)}*:`,
    `1. Open any UPI app and pay *${inr(p.totalInr)}* to\n   UPI ID: *${p.upiId}*\n   Name: ${p.payeeName}`,
    `2. Add *${p.referenceCode}* in the payment note.`,
    "3. Reply here with the *12-digit UPI transaction ID (UTR)* from your UPI app.",
    `Your passes are held for ${p.holdMinutes} minutes. Your PDF pass is sent here as soon as the organiser confirms the payment.`,
    p.organiserNote ? `Organiser note: ${p.organiserNote}` : ""
  ]
    .filter(Boolean)
    .join("\n");
}

export function payReminder(totalInr: number, referenceCode: string): string {
  return `When you've paid ${inr(totalInr)} (note: ${referenceCode}), reply with the 12-digit UTR.`;
}

export function claimReceived(utrTail: string): string {
  return `Thanks! Your payment reference ending ${utrTail} has gone to the organiser to verify. Your PDF pass will arrive here once it's confirmed.`;
}

export function claimAlreadyReceived(): string {
  return "We already have your payment reference. The organiser is verifying it, and your pass will arrive here once it's confirmed.";
}

export function needUtrNotScreenshot(): string {
  return "We can't confirm payments from screenshots or messages. Please reply with the 12-digit UPI transaction ID (UTR) from your UPI app.";
}

export function needUtr(): string {
  return "Please reply with the 12-digit UPI transaction ID (UTR) from your UPI app so the organiser can verify your payment.";
}

export function holdRecreated(referenceCode: string): string {
  return `Your earlier hold had expired, so we re-reserved your passes as ${referenceCode}.`;
}

export function holdLostNeedsHuman(): string {
  return "Your hold expired and those passes are no longer available. A NIGHTLIFEZ team member will contact you here about your payment.";
}

export function claimProblemNeedsHuman(): string {
  return "We couldn't record that payment reference automatically. A NIGHTLIFEZ team member will check it and reply here.";
}

export function openOrderExists(summary: string): string {
  return `You already have an open order:\n${summary}\n\nReply NEW to replace it with the cart you just sent, or keep going to finish this one.`;
}

export function orderLockedAwaitingVerification(referenceCode: string): string {
  return `Your order ${referenceCode} is waiting for the organiser to verify your payment. You can send another cart once it's confirmed.`;
}

export function cancelled(): string {
  return "Your order is cancelled. You have not been charged. Send a new cart from the catalog any time.";
}

export function cannotCancelAfterClaim(): string {
  return "Your payment reference is already with the organiser, so this order can't be cancelled here. A team member will help if you need a change.";
}

export function noOpenOrder(catalogUrl: string | null): string {
  return catalogUrl
    ? `You don't have an open order. Browse passes here and send your cart: ${catalogUrl}`
    : "You don't have an open order. Open our catalog, add passes to your cart and send it here.";
}

export function catalogHint(catalogUrl: string | null): string {
  return catalogUrl
    ? `Hi! To book, open our catalog, add passes to your cart and send it here: ${catalogUrl}`
    : "Hi! To book, open our catalog from this chat, add passes to your cart and send it here.";
}

export function humanWillReply(): string {
  return "I'll ask a NIGHTLIFEZ team member to confirm that for you here.";
}

export function resumed(): string {
  return "You'll get order updates here again.";
}

export function cartRejected(reason: "MALFORMED" | "UNAVAILABLE" | "PRICE_CHANGED" | "MIXED_EVENTS" | "QUANTITY" | "SOLD_OUT" | "CURRENCY" | "PAYMENT_UNAVAILABLE", detail?: string): string {
  switch (reason) {
    case "PRICE_CHANGED":
      return "The price of an item in your cart has changed, so we can't book it as sent. A team member will update the catalog and reply here.";
    case "MIXED_EVENTS":
      return "Your cart has passes for more than one event. Please send one cart per event.";
    case "QUANTITY":
      return `That quantity isn't allowed for this pass${detail ? ` (${detail})` : ""}. Please send the cart again with fewer passes.`;
    case "SOLD_OUT":
      return `Sorry, not enough passes are left${detail ? ` for ${detail}` : ""}. Please send the cart again with a smaller quantity or another pass.`;
    case "MALFORMED":
      return "We couldn't read every item in this cart, so none of it was booked. Please send the cart again from the catalog; a team member has been told.";
    case "CURRENCY":
      return "This cart can't be booked as sent. A team member will check the catalog and reply here.";
    case "PAYMENT_UNAVAILABLE":
      return "Bookings for this event aren't open on WhatsApp right now. A team member will reply here.";
    default:
      return "An item in your cart isn't available for booking right now. A team member will check it and reply here.";
  }
}

export function statusLine(state: string, referenceCode: string | null): string {
  const ref = referenceCode ? ` ${referenceCode}` : "";
  switch (state) {
    case "COLLECTING_AGE":
    case "COLLECTING_GENDER":
    case "COLLECTING_CITY":
      return "Your order is open and needs a couple of details.";
    case "AWAITING_PAYMENT":
      return `Your order${ref} is waiting for payment.`;
    case "PAYMENT_VERIFIED":
    case "PASS_QUEUED":
      return `Payment for${ref} is verified. Your pass is on its way.`;
    case "PASS_SENT":
      return `Your pass for${ref} has been sent in this chat.`;
    case "DELIVERY_FAILED":
      return `Payment for${ref} is verified, but sending the pass failed. We're retrying, and a team member can help.`;
    default:
      return "You don't have an open order.";
  }
}
