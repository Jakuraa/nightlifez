/** Mates, the part without a database. Used by the page and by the server, so both always say the same. */
export interface Pick { slug: string; title: string; when: string; place: string; city: string; photo: string; price: number; /** "2026-12-31" */ day: string; vibe: Vibe; /** how much we want to show it: many free places, soon, or it needs more women (w) or men (m) */ w: number; m: number; /** our own meeting night: people come alone on purpose */ own?: true; /** only tickets for two */ two?: true }
export type Vibe = "sky" | "water" | "dress" | "dine" | "live" | "small" | "club";
export const VIBES: Record<Vibe, { e: string; name: string }> = { sky: { e: "🌃", name: "Rooftop and open air" }, water: { e: "🌊", name: "Pool, beach and trips" }, dress: { e: "🎭", name: "Masks and themes" }, dine: { e: "🥂", name: "Dinner and hotels" }, live: { e: "🎤", name: "Live music" }, small: { e: "🎲", name: "Games and small groups" }, club: { e: "🪩", name: "Club and DJ" } };
const RULES: [Vibe, RegExp][] = [["small", /botc|werewol|\bgames?\b|workshop|comedy|stand.?up|book club|meet ?up|mixer|karaoke|class/i], ["dress", /masquerade|\bmask|gatsby|carnival|venetian|vegas|glow|neon|\btheme|retro|rio\b|paris/i], ["water", /pool|beach|resort|camp|lake|\btrip|trek|waterfront|by the sea|retreat|getaway|nature/i], ["sky", /roof ?top|terrace|open.?(air|sky)|\bsky|under the stars|skyline/i], ["dine", /\bgala\b|dinner|buffet|brunch|\bdin(e|ing)|marriott|leela|taj\b|hotel|biryani|feast/i], ["live", /\bband\b|\blive\b|concert|bollywood|kannada|tamil|telugu|punjabi|malayalam|kollywood|sufi|acoustic/i]];
export const vibeOf = (text: string, category = ""): Vibe => RULES.find(([, r]) => r.test(text))?.[0] ?? (category === "concerts" ? "live" : category === "comedy" || category === "workshops" || category === "meetups" ? "small" : category === "experiences" ? "water" : "club");
export const GROUP = 8;
export const ageGroup = (age: number) => (age <= 25 ? "21 to 25" : age <= 30 ? "26 to 30" : age <= 35 ? "31 to 35" : age <= 45 ? "36 to 45" : "Over 45");
/** What people like. It fills the circles, decides who is shown first, and which nights fit. */
export const INTERESTS: { id: string; e: string; name: string; circle: string; vibe: Vibe }[] = [
  { id: "club", e: "🪩", name: "Club and DJ", circle: "Dance floor people", vibe: "club" }, { id: "live", e: "🎤", name: "Live music", circle: "Live music people", vibe: "live" }, { id: "sky", e: "🌃", name: "Rooftops", circle: "Rooftop people", vibe: "sky" },
  { id: "dine", e: "🥂", name: "Food and dinner", circle: "Food people", vibe: "dine" }, { id: "water", e: "🏕️", name: "Trips and beach", circle: "Trip people", vibe: "water" }, { id: "dress", e: "🎭", name: "Theme parties", circle: "Theme party people", vibe: "dress" },
  { id: "small", e: "🎲", name: "Games and comedy", circle: "Games and comedy people", vibe: "small" }, { id: "work", e: "🚀", name: "Startups and work", circle: "Startup people", vibe: "small" }, { id: "new", e: "🧳", name: "New in the city", circle: "New in the city", vibe: "small" } ];
export const interest = (id: string) => INTERESTS.find((i) => i.id === id);
export const cleanInterests = (raw: unknown): string[] => [...new Set(Array.isArray(raw) ? raw.map(String) : [])].filter((x) => interest(x)).slice(0, 6);
export const BUDGETS = [500, 1000, 2000, 5000];
/** How complete a profile is. It decides who is shown first, and says what to add next. */
export interface ScorePart { key: "photo" | "interests" | "about" | "budget" | "follow" | "insta"; points: number; ok: boolean; say: string }
export function profileScore(p: { photo: boolean; interests: number; about: boolean; budget: boolean; follows: number; insta: boolean }): { score: number; parts: ScorePart[]; next: ScorePart | null } {
  const parts: ScorePart[] = [{ key: "photo", points: 40, ok: p.photo, say: "Add a photo" }, { key: "interests", points: 20, ok: p.interests >= 3, say: "Choose 3 things you like" }, { key: "about", points: 15, ok: p.about, say: "Write one line about you" }, { key: "budget", points: 10, ok: p.budget, say: "Set your budget" }, { key: "follow", points: 10, ok: p.follows > 0, say: "Follow somebody" }, { key: "insta", points: 5, ok: p.insta, say: "Add your Instagram" }];
  return { score: parts.reduce((a, x) => a + (x.ok ? x.points : 0), 0), parts, next: parts.filter((x) => !x.ok).sort((a, b) => b.points - a.points)[0] ?? null };
}
/** From 9 to 10 in the evening everybody comes at the same time. */
export function matesHour(now = Date.now()): { on: boolean; mins: number } { const m = Math.floor((now + 330 * 6e4) / 6e4) % 1440; return m >= 1260 && m < 1320 ? { on: true, mins: 1320 - m } : { on: false, mins: (1260 - m + 1440) % 1440 }; }
/** "bengaluru:sky" (people who like the same in one city), "bengaluru:all" (everybody there), "night:some-event" (everybody who goes there). */
export const CIRCLE = /^(?:([a-z-]{2,30}):(all|club|live|sky|dine|water|dress|small|work|new)|night:([a-z0-9-]{3,120}))$/;
export const circleName = (id: string, city: string): { e: string; name: string } => { const k = id.split(":")[1] ?? "all", i = interest(k); return i ? { e: i.e, name: i.circle } : { e: "👋", name: `Everybody in ${city}` }; };
export const OPENERS = ["Hi! 👋", "Hey, what are you up to this week?", "We like the same things 😄"];
export const NIGHT_OPENERS = ["Hi! You are going too?", "First time there?", "Shall we go together?"];
/** Numbers, links and payments stay out of a chat with people one has not met yet. */
export function chatProblem(raw: string): string | null {
  const t = raw.normalize("NFKC"), tight = t.replace(/[\s.\-_()/,+*|]/g, ""), W: Record<string, string> = { zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", oh: "0" }, spoken = t.toLowerCase().replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|oh)\b/g, (x) => W[x]!).replace(/\D/g, " ").split(/\s{3,}/).map((x) => x.replace(/\s/g, ""));
  if (/\p{Nd}{8,}/u.test(tight) || spoken.some((x) => x.length >= 8)) return "Phone numbers stay private. Just chat here.";
  if (/https?:|www\.|\b[\w-]+\.(com|in|me|ly|io|co|net|org|app|gg|link)\b|t\.me|wa\.me/i.test(t)) return "Links cannot be sent in this chat.";
  if (/(^|\s)@[\w.]{3,}|\b(insta(gram)?|snap(chat)?|telegram)\s*(id|is|:|-|@)/i.test(t)) return "Names of other apps stay private until you have met. Your mates can see your Instagram on your card, if you want.";
  if (/@(ok\w+|ybl|ibl|axl|paytm|upi|apl)\b|\b(gpay|google ?pay|phone ?pe|paytm|upi)\b/i.test(t)) return "Never send money to people you meet here. Tickets are paid only on NIGHTLIFEZ.";
  return null;
}
