/**
 * Release "wallet" of the WhatsApp assistant (nightlifez-wa-ai): the pass message and the "where is my pass" answer
 * lead to the buyer's ticket page. Exact replacements on the live module, like bot-ads-v27.mjs. Release after the website.
 */
export const REPLACE = [
  { from: "Food and drinks are paid at the venue.\n\nName wrong? Reply  NAME: your name`", to: "Food and drinks are paid at the venue.\n\nAll your tickets: nightlifez.com/bookings\nName wrong? Reply  NAME: your name`" },
  { from: "🕗 ${s.pending?.when ?? \"\"}\n\nName wrong? Reply  NAME: your name`", to: "🕗 ${s.pending?.when ?? \"\"}\n\nAll your tickets: nightlifez.com/bookings\nName wrong? Reply  NAME: your name`" },
  { from: "Your pass comes in this chat right after the payment. Paid already?", to: "Your pass comes in this chat right after the payment. All your tickets are also at nightlifez.com/bookings, log in with this number. Paid already?" }
];
export function patch(source) {
  let s = source;
  for (const { from, to } of REPLACE) { const n = s.split(from).length - 1; if (n !== 1) throw new Error(`Found ${n} times, expected once: ${from.slice(0, 60)}`); s = s.replace(from, () => to); }
  return s;
}
