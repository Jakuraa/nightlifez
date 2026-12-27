import { buyerPrice } from "./fee.ts";
/** Used on the server and in the browser: no database here. */
export const AD_GST = 18; // Meta adds 18% GST in India, so ₹1,000 paid buys ₹847 of ads
export const adsFor = (paid: number) => Math.floor((paid * 100) / (100 + AD_GST));
const rs = (n: number) => `₹${n.toLocaleString("en-IN")}`;
/** A first text for the ad, from the event itself. The organiser can change it. */
export function adText(e: { title: string; about: string; when: string; venueName: string; price: number }): string {
  const first = e.about.split(/(?<=[.!?])\s/)[0]!.slice(0, 160);
  return `${first}\n\n📅 ${e.when}\n📍 ${e.venueName}\n🎟️ ${e.price ? `From ${rs(buyerPrice(e.price))}` : "Free entry"}\n\nBook in 30 seconds. 21+ only.`;
}
