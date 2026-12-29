/** Mates, the part without a database. Used by the page and by the server, so both always say the same. */
export interface Pick { slug: string; title: string; when: string; place: string; city: string; photo: string; price: number; /** "2026-12-31" */ day: string; vibe: Vibe; /** how much we want to show it: many free places, soon, or it needs more women (w) or men (m) */ w: number; m: number; /** our own meeting night: people come alone on purpose */ own?: true }
export type Vibe = "sky" | "water" | "dress" | "dine" | "live" | "small" | "club";
export const VIBES: Record<Vibe, { e: string; name: string }> = { sky: { e: "🌃", name: "Rooftop and open air" }, water: { e: "🌊", name: "Pool, beach and trips" }, dress: { e: "🎭", name: "Masks and themes" }, dine: { e: "🥂", name: "Dinner and hotels" }, live: { e: "🎤", name: "Live music" }, small: { e: "🎲", name: "Games and small groups" }, club: { e: "🪩", name: "Club and DJ" } };
const RULES: [Vibe, RegExp][] = [["small", /botc|werewol|\bgames?\b|workshop|comedy|stand.?up|book club|meet ?up|mixer|karaoke|class/i], ["dress", /masquerade|\bmask|gatsby|carnival|venetian|vegas|glow|neon|\btheme|retro|rio\b|paris/i], ["water", /pool|beach|resort|camp|lake|\btrip|trek|waterfront|by the sea|retreat|getaway|nature/i], ["sky", /roof ?top|terrace|open.?(air|sky)|\bsky|under the stars|skyline/i], ["dine", /\bgala\b|dinner|buffet|brunch|\bdin(e|ing)|marriott|leela|taj\b|hotel|biryani|feast/i], ["live", /\bband\b|\blive\b|concert|bollywood|kannada|tamil|telugu|punjabi|malayalam|kollywood|sufi|acoustic/i]];
export const vibeOf = (text: string, category = ""): Vibe => RULES.find(([, r]) => r.test(text))?.[0] ?? (category === "concerts" ? "live" : category === "comedy" || category === "workshops" || category === "meetups" ? "small" : category === "experiences" ? "water" : "club");
export const GROUP = 4;
export const ageGroup = (age: number) => (age <= 25 ? "21 to 25" : age <= 30 ? "26 to 30" : age <= 35 ? "31 to 35" : age <= 45 ? "36 to 45" : "Over 45");
/** One tap in the lounge, the same question for everybody at the same time. Who taps the same can say hi. */
export const ROUNDS: [string, string[]][] = [
  ["Your first song on the dance floor?", ["Bollywood", "Techno or house", "Hip-hop", "A song from home"]], ["When do you arrive?", ["At the opening", "Around 10", "When it is full"]], ["Rooftop or underground club?", ["Rooftop", "Underground club"]], ["Going out alone?", ["Done it, loved it", "I want to try", "Never without friends"]],
  ["Best food after a party?", ["Biryani", "Shawarma", "Dosa", "Ice cream"]], ["Dress up or come as you are?", ["Dress up", "As I am"]], ["Where are you at midnight?", ["In front of the DJ", "At the table with people", "Outside, talking"]], ["Couple night or big group?", ["Two is enough", "The more, the better"]],
  ["What makes you leave early?", ["Bad music", "Too crowded", "No nice people", "Nothing"]], ["Live band or DJ?", ["Live band", "DJ"]], ["What do you want from tonight?", ["New friends", "A great dance", "A good talk", "Work contacts"]], ["How do you start a talk?", ["With a joke", "With a question", "I wait for you"]],
  ["Friday or Saturday?", ["Friday", "Saturday", "Any day"]], ["Sunrise or bed at one?", ["Sunrise", "Bed at one"]], ["New place or the old favourite?", ["New place", "Old favourite"]], ["A trip with strangers?", ["Yes, tomorrow", "Only after one party", "No way"]]
];
/** A new question every 30 minutes; from 9 to 10 in the evening (Mates Hour) every 10 minutes. */
export function roundOf(now = Date.now()): { id: string; q: string; a: string[]; ends: number; hour: boolean } {
  const ist = now + 330 * 6e4, h = Math.floor(ist / 36e5) % 24, hour = h === 21, len = hour ? 6e5 : 18e5, n = Math.floor(ist / len), [q, a] = ROUNDS[(hour ? n * 5 + 3 : n) % ROUNDS.length]!; return { id: `${hour ? "h" : "r"}${n}`, q, a, ends: (n + 1) * len - 330 * 6e4, hour };
}
export const OPENERS = ["Hi! You are going too?", "Good choice 😄 First time there?", "Hey, who are you going with?"];
/** Numbers, links and payments stay out of a chat with people one has not met yet. */
export function chatProblem(raw: string): string | null {
  const t = raw.normalize("NFKC"), tight = t.replace(/[\s.\-_()/,+*|]/g, ""), W: Record<string, string> = { zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", oh: "0" }, spoken = t.toLowerCase().replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|oh)\b/g, (x) => W[x]!).replace(/\D/g, " ").split(/\s{3,}/).map((x) => x.replace(/\s/g, ""));
  if (/\p{Nd}{8,}/u.test(tight) || spoken.some((x) => x.length >= 8)) return "Phone numbers stay private here. You can swap them when you meet.";
  if (/https?:|www\.|\b[\w-]+\.(com|in|me|ly|io|co|net|org|app|gg|link)\b|t\.me|wa\.me/i.test(t)) return "Links cannot be sent in this chat.";
  if (/(^|\s)@[\w.]{3,}|\b(insta(gram)?|snap(chat)?|telegram)\s*(id|is|:|-|@)/i.test(t)) return "Names of other apps stay private until you have met. Your mates can see your Instagram on your card, if you want.";
  if (/@(ok\w+|ybl|ibl|axl|paytm|upi|apl)\b|\b(gpay|google ?pay|phone ?pe|paytm|upi)\b/i.test(t)) return "Never send money to people you meet here. Tickets are paid only on NIGHTLIFEZ.";
  return null;
}
