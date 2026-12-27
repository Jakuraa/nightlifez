/**
 * Organiser answers added to the WhatsApp assistant (nightlifez-wa-ai) with the UPI ID release.
 * The assistant's source is not in this repository, so the change is kept as exact replacements on the live module.
 * Each `from` must be found exactly once; otherwise stop and look. Release only after the website that asks for the UPI ID is live.
 */
export const NEW_QA = [
  [/\b(my|our) (upi|gpay|google pay|phone ?pe|paytm)\b|\b(upi|gpay|google pay|phone ?pe|paytm)\b.{0,25}\b(settle\w*|payout|receive|instead|my money|to me)\b|\b(settle\w*|payout|send|give|get|receive)\b.{0,30}\b(to|on|in|by|through|via) (my |our )?(upi|gpay|google pay|phone ?pe|paytm)\b/i, "Yes 😊 In your account you give your bank account and your UPI ID, both in the same name. We send your settlement to one of them, and you see the reference number.\n\nPlease type them only in your account, never in this chat 🔒", null],
  [/\b(edit|change|modify|correct)\b.{0,30}\b(event|price|date|time|venue|place|photo|poster|tickets?)\b/i, "Yes, in Events you can edit it any time 😊 Price, photo, text and ticket count can change even after you publish.\n\nOnce tickets are sold, the date and place stay fixed, so buyers are safe. If the event moves, cancel it and make a new one.", null],
  [/\b(pause|stop|hold|close)\b.{0,20}\b(sales?|selling|booking|tickets?)\b/i, "Open Events and tap “Pause sale”. Tickets already sold stay valid, and “Start sale again” opens it back ✅", null],
  [/\b(provide|give|arrange|have|need|find|get)\b.{0,20}\b(venue|place|location|hall)\b.{0,20}(\?|$)/i, "You bring the place and its permissions, we bring the event page, tickets, payments and door scan 🎟️", null],
  [/\b(minimum|lowest|least|min)\b.{0,20}\b(price|ticket|amount)\b/i, "The lowest paid ticket is ₹50. Free tickets are fine too, and they have no fee 😊", null]
];
const entry = ([r, t, l]) => `  [${r}, ${JSON.stringify(t)}, ${JSON.stringify(l)}],\n`;
const FIRST = "  [/\\b(log ?in|sign ?in|otp|code|password|";
export const REPLACE = [
  { from: FIRST, to: NEW_QA.map(entry).join("") + FIRST },
  { from: "one ID photo, PAN and your bank account. We check it", to: "one ID photo, PAN, your bank account and your UPI ID. We check it" },
  { from: "Send your ID and bank details once", to: "Send your ID, bank details and UPI ID once" },
  { from: "- Approval: name, address, ID, PAN, bank account, entered in the account only. Usually checked the same day. Events can be prepared before.", to: "- Approval: name, address, ID, PAN, bank account and UPI ID (or tick \"I have no UPI ID\"), entered in the account only. Settlements go to the bank account or the UPI ID. Usually checked the same day. Events can be prepared before.\n- Events can be edited after publishing; once tickets are sold the date and place stay fixed. Sales can be paused and started again. The organiser brings the place and permissions." },
  { from: "Never ask for bank, ID or card details in the chat.", to: "Never ask for bank, UPI, ID or card details in the chat." }
];
export function patch(source) {
  let s = source;
  for (const { from, to } of REPLACE) { const n = s.split(from).length - 1; if (n !== 1) throw new Error(`Found ${n} times, expected once: ${from.slice(0, 60)}`); s = s.replace(from, () => to); }
  return s;
}
