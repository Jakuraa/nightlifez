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
/** What people like. q = the word we look up at Meta; the ad still runs if Meta does not know it. */
export const INTERESTS: { id: string; label: string; q: string }[] = [["nightlife", "Clubs and nightlife", "Nightclubs"], ["dj", "DJs and electronic music", "Electronic dance music"], ["live", "Concerts and live music", "Concerts"], ["bollywood", "Bollywood", "Bollywood"], ["comedy", "Comedy", "Stand-up comedy"], ["food", "Food and restaurants", "Restaurants"], ["travel", "Travel", "Travel"], ["outdoor", "Trekking and outdoors", "Hiking"], ["fitness", "Fitness and yoga", "Physical fitness"], ["dance", "Dance", "Dance"], ["art", "Art and craft", "Handicraft"], ["games", "Games", "Board games"], ["books", "Books", "Books"], ["business", "Business and startups", "Entrepreneurship"]].map(([id, label, q]) => ({ id: id!, label: label!, q: q! }));
export const GOALS = [["tickets", "Sell more tickets", "Shown to people who are likely to open your page."], ["fill", "Fill the last places", "A short push in the last days."], ["known", "Make a new event known", "For a first event or a new city."]] as const;
/** A first guess from the event's category. */
export const interestsFor = (category: string): string[] => ({ club: ["nightlife", "dj"], dj: ["nightlife", "dj"], bollywood: ["bollywood", "nightlife"], party: ["nightlife"], pool: ["nightlife", "dj"], house: ["nightlife"], newyear: ["nightlife"], garba: ["dance", "bollywood"], festival: ["live"], music: ["live"], jam: ["live"], karaoke: ["live"], comedy: ["comedy"], openmic: ["comedy", "live"], poetry: ["books"], games: ["games"], trips: ["travel"], trek: ["outdoor", "travel"], yatra: ["travel"], art: ["art"], dance: ["dance"], fitness: ["fitness"], bookclub: ["books"], runclub: ["fitness"], sports: ["fitness"], talk: ["business"], consult: ["business"], coaching: ["business"] } as Record<string, string[]>)[category] ?? [];
export const AD_LANGS = ["English", "Hindi", "Tamil", "Kannada", "Telugu", "Malayalam", "Marathi", "Bengali", "Gujarati"];
/** Everything the organiser tells us before we spend his money. */
export interface AdBrief { goal: string; from: string; cities: { id: string; km: number }[]; interests: string[]; headline: string; picture: string; offer: string; notes: string; language: string; instagram: string; collab: boolean; collabDone?: boolean }
