/** True when buyers book on WhatsApp and NIGHTLIFEZ collects the money. Safe in browser code (set at build). */
export const MARKET = process.env.NEXT_PUBLIC_NLZ_MARKET === "1";
const TOWNS = ["bengaluru", "chennai", "hyderabad", "coimbatore", "kochi"], NAMES = ["speed-meets", "speed-strangers-affair", "meet-and-mingle", "secret-relation", "flirt-and-connect"];
export const cityOrder = (slug: string) => (TOWNS.indexOf(slug) + 1 || 99);
/** Our own nights: main city first, then in the order of the ads. */
export const ownOrder = (e: { slug: string; citySlug: string }) => cityOrder(e.citySlug) * 10 + NAMES.findIndex((n) => e.slug.startsWith(n));
