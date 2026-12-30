import type { PulseEvent } from "@nightlifez/shared";

/** Facts about NIGHTLIFEZ and its events in the form that search engines and AI assistants read. Only what the page itself shows. */
export const SITE = "https://nightlifez.com";
export const ABOUT = "NIGHTLIFEZ is an Indian website to find events, meet people to go with, and book tickets over WhatsApp with UPI. It lists parties, club nights, singles and speed meet-ups, trips, workshops, comedy and live music in Bengaluru, Chennai, Hyderabad, Coimbatore, Kochi and other cities.";
export const FAQ: [string, string][] = [
  ["What is NIGHTLIFEZ?", ABOUT],
  ["How do I book a ticket on NIGHTLIFEZ?", "Open the event, tap Book now, and type your name, age and WhatsApp number. WhatsApp opens with your booking. You pay there by UPI, and your pass with a QR code comes in the same chat."],
  ["I have nobody to go with. Can I still go?", "Yes. In Mates you find a companion for a night: a woman, a man or a group. You chat first and decide together who pays. Your phone number is never shown. It is free and for people of 21 and above."],
  ["What does NIGHTLIFEZ cost?", "Looking, chatting and free events cost nothing. For a paid ticket the full price with the booking fee is on the event page before you book. There are no extra charges later."],
  ["What happens if an event is cancelled?", "You get the full amount back, with the booking fee. The refund rules are on the refunds page."],
  ["How can I sell tickets for my own event?", "Log in as an organiser on nightlifez.com/organiser/sell, add your event and send your details once. Listing is free. You keep your full ticket price, the buyer pays the booking fee, and you can ask for your money from the day after the sale."],
  ["Which cities does NIGHTLIFEZ cover?", "Most events are in Bengaluru, Chennai, Hyderabad, Coimbatore and Kochi. Other Indian cities have their own page as soon as events are listed there."]
];
/** Safe inside a script element, whatever an organiser typed. */
export const ld = (x: unknown) => JSON.stringify(x).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");
const org = { "@type": "Organization", "@id": `${SITE}/#org`, name: "NIGHTLIFEZ", url: SITE, logo: `${SITE}/icons/icon-192x192.png`, description: ABOUT, email: "contact@nightlifez.com", areaServed: "IN", contactPoint: { "@type": "ContactPoint", contactType: "customer support", telephone: "+91 93604 03302", email: "contact@nightlifez.com", availableLanguage: ["en", "ta", "hi"] } };
export const siteLd = () => ({ "@context": "https://schema.org", "@graph": [org, { "@type": "WebSite", "@id": `${SITE}/#site`, url: SITE, name: "NIGHTLIFEZ", inLanguage: "en-IN", publisher: { "@id": `${SITE}/#org` } }] });
export const faqLd = () => ({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) });
export function eventLd(e: PulseEvent, x: { address: string; city: string; price: number; soldOut?: boolean; online?: boolean }) {
  const ok = (s?: string) => Boolean(s && !Number.isNaN(Date.parse(s))), url = `${SITE}/events/${e.slug}`; if (!ok(e.startsAt)) return null;
  return { "@context": "https://schema.org", "@type": "Event", name: e.title, description: e.summary, url, startDate: e.startsAt, ...(ok(e.endsAt) && Date.parse(e.endsAt) > Date.parse(e.startsAt) ? { endDate: e.endsAt } : {}), eventStatus: "https://schema.org/EventScheduled", eventAttendanceMode: `https://schema.org/${x.online ? "Online" : "Offline"}EventAttendanceMode`,
    location: x.online ? { "@type": "VirtualLocation", url } : { "@type": "Place", name: e.venueName, address: { "@type": "PostalAddress", streetAddress: x.address, addressLocality: x.city, addressCountry: "IN" } }, ...(e.artworkUrl ? { image: [new URL(e.artworkUrl, SITE).href] } : {}), organizer: { "@type": "Organization", name: e.organizerName || "NIGHTLIFEZ", url: SITE },
    offers: { "@type": "Offer", url, price: String(x.price), priceCurrency: "INR", availability: `https://schema.org/${x.soldOut ? "SoldOut" : "InStock"}` } };
}
