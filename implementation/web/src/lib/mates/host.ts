import { type Pick, type Vibe, vibeOf } from "./words.ts";

/**
 * Maya and Kabir, the bots of NIGHTLIFEZ. Everything they say is written here and picked by simple rules, in the browser:
 * no cost for a chat, no daily limit, an answer at once. They are never a guest, never say they come to an event, and say what they are when asked.
 */
export type HostId = "maya" | "kabir";
export const HOSTS: Record<HostId, { name: string; from: string; to: string }> = { maya: { name: "Maya", from: "#ff5a8a", to: "#ffb03a" }, kabir: { name: "Kabir", from: "#2b6bff", to: "#28c7c0" } };
export const hostFor = (gender: string): HostId | null => (gender === "Man" ? "maya" : gender === "Woman" ? "kabir" : null);
export interface Taste { city: string; vibe: Vibe | ""; budget: number; /** alone, two, group */ who: "" | "alone" | "two" | "group"; gender: string; liked: string[]; seen: string[] }
export const noTaste = (): Taste => ({ city: "", vibe: "", budget: 0, who: "", gender: "", liked: [], seen: [] });
const one = <T,>(l: T[], n: number): T => l[Math.abs(n) % l.length]!;
export const HELLO = (h: HostId) => `Hi, I'm ${HOSTS[h].name}, the NIGHTLIFEZ bot. Write what you want, like “rooftop under 1000”, and I find the night.`;
export const ASK = ["What is on today?", "Rooftop under 1000", "This weekend"];
/** What fits this person. What sells slowly or needs balance only decides between nights that fit equally well. */
export function score(e: Pick, t: Taste): number { return (t.vibe && e.vibe === t.vibe ? 4 : 0) + (t.liked.includes(e.slug) ? 3 : 0) + (t.seen.includes(e.slug) ? -2 : 0) + (t.budget && e.price <= t.budget && e.price >= t.budget * 0.4 ? 1 : 0) + (e.own ? (t.who === "alone" ? 3 : -1) : 0) + (t.gender === "Woman" ? e.w : t.gender === "Man" ? e.m : Math.min(e.w, e.m)) * 0.5; }
export const suggest = (l: Pick[], t: Taste, n = 3): Pick[] => l.filter((e) => (!t.city || e.city === t.city) && (!t.budget || e.price <= t.budget)).sort((a, b) => score(b, t) - score(a, t) || a.day.localeCompare(b.day)).filter((e, i, a) => a.findIndex((x) => x.title === e.title) === i).slice(0, n); // a weekly night only once

export interface Answer { say: string; picks?: Pick[]; go?: "people" | "circles" | "nights"; set?: Partial<Taste> }
const has = (t: string, r: RegExp) => r.test(t), day = (now: number, plus = 0) => new Date(now + 330 * 6e4 + plus * 864e5).toISOString().slice(0, 10);
/** Free text. English, and the Tamil and Hindi words people really type. Always ends in something to tap, never in "I don't understand". */
export function reply(raw: string, l: Pick[], t: Taste, h: HostId, n: number, now = Date.now()): Answer {
  const x = ` ${raw.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}\p{M}₹ ]/gu, " ").replace(/\s+/g, " ")} `, me = HOSTS[h].name;
  if (has(x, / (suicide|kill myself|want to die|self harm|sagalam|saganum|marna chahta|marna chahti) /)) return { say: "That sounds really heavy, and I am only a bot. Please talk to a person now: Tele-MANAS, 14416, free and open day and night in India. In danger, call 112." };
  if (has(x, / (stalk\w*|harass\w*|followed|unsafe|danger|rape|drugged|police) /)) return { say: "If you are in danger, call 112 now. For somebody who bothers you here: open the chat, tap the name, then “Block or report”. A person from our team reads it." };
  if (has(x, / (real|human|bot|robot|ai|fake|machine|chatgpt|person nijama|asli|unmai\w*|nijam\w*) /) && has(x, / (are|r|you|u|ur|is|it|this|nee|neenga|tum|aap|bot|fake|real) /)) return { say: `I'm ${me}, the NIGHTLIFEZ bot. I know all the nights, I don't go to them. Everybody under People and in the circles is a real guest.` };
  if ((has(x, / (single|sexy|hot|beautiful|cute|handsome|boyfriend|girlfriend) /) && has(x, / (you|u|ur|your|nee|tum|aap|maya|kabir) /)) || has(x, / (love you|marry me|date me|kiss|your number|ur number|phone number|whatsapp number|meet you|come with me|are you coming|varuviya|varuvingala) /)) return { say: one([`Ha, smooth 😄 But I'm a bot, I stay home. Try that line on a real person.`, `I'm the bot here, no phone and no dancing shoes. The people who really go are one tap away.`], n), go: "people" };
  if (has(x, / (sex|nude|nudes|boobs|escort|call girl|hookup|drugs|weed|mdma|cocaine) /)) return { say: "Not here. I only do good nights out. Shall we look at one?", go: "nights" };
  if (has(x, / (refund|cancel|money back) /)) return { say: "If an event is cancelled, you get the full amount back. For anything else, write to us on WhatsApp, a person answers there." };
  if (has(x, / (pay|payment|upi|how to book|book panna|kaise book|gpay) /)) return { say: "Tap an event, then “Get ticket”. WhatsApp opens, you pay by UPI, and your pass comes in the same chat." };
  if (has(x, / (safe|safety|girls safe|women safe|secure) /)) return { say: "Nobody sees your number. You choose who sees you: everybody, only women, or only your mates. And one tap blocks anybody." };
  // facts for the search
  const set: Partial<Taste> = {}, rs = /(?:₹|rs|under|below|within|max|budget|less than)? ?(\d{3,5}) ?(?:rs|rupees|ku|ke|or less|below)?/.exec(x); if (rs && Number(rs[1]) >= 100 && Number(rs[1]) <= 50000 && !/20\d\d/.test(rs[1]!)) set.budget = Number(rs[1]); if (has(x, / (cheap|low budget|free|kammi|kam|sasta) /)) set.budget = has(x, / free /) ? 1 : 500;
  const CITY: [string, RegExp][] = [["bengaluru", /bangalore|bengaluru|blr/], ["chennai", /chennai|madras/], ["hyderabad", /hyderabad|hyd/], ["kochi", /kochi|cochin/], ["coimbatore", /coimbatore|kovai/], ["goa", / goa /], ["mumbai", /mumbai|bombay/], ["pune", / pune /]]; const c = CITY.find(([id, r]) => r.test(x) && l.some((e) => e.city === id)); if (c) set.city = c[0];
  const v = vibeOf(x); if (v !== "club" || has(x, / (club|clubs|clubbing|dj|techno|house|pub) /)) set.vibe = v; if (has(x, / (alone|solo|single|thaniya|akela|akeli|no friends|nobody) /)) set.who = "alone"; if (has(x, / (couple|two of us|2 people|with my (wife|husband|gf|bf|friend)) /)) set.who = "two"; if (has(x, / (group|friends|gang|team) /) && !set.who) set.who = "group";
  const when = has(x, / (today|tonight|innaiku|inniku|aaj) /) ? [day(now), day(now)] : has(x, / (tomorrow|naalaiku|nalaiku|kal) /) ? [day(now, 1), day(now, 1)] : has(x, / (new year|nye|31st|31) /) ? [`${day(now).slice(0, 4)}-12-31`, `${day(now).slice(0, 4)}-12-31`] : has(x, / (weekend|saturday|sunday|friday) /) ? weekend(now) : null;
  const words = x.trim().split(" ").filter((w) => w.length > 2 && !STOP.has(w)), T = { ...t, ...set }, base = l.filter((e) => (!when || (e.day >= when[0]! && e.day <= when[1]!)) && (!T.city || e.city === T.city) && (!T.budget || e.price <= T.budget)), named = words.length ? base.filter((e) => words.some((w) => `${e.title} ${e.place}`.toLowerCase().includes(w))) : [];
  if (named.length && (named.length < 25 || !Object.keys(set).length)) return { say: one(named.length > 1 ? ["Look what I found:", "These, for you:", "Here you go:"] : ["Found it:", "I know that one:", "Here it is:"], n), picks: suggest(named, { ...T, budget: 0, city: "" }), set };
  if (Object.keys(set).length || when) { const f = set.vibe ? base.filter((e) => e.vibe === set.vibe) : base, r = suggest(f.length ? f : base, T); if (r.length) return { say: f.length ? one(["These fit:", "That narrows it down 😄", "For you, I'd look at these:"], n) : "I have none of that kind there right now. But look at these:", picks: r, set }; return { say: when ? "Nothing on that day within your budget. Here is what is close:" : "Nothing for that budget right now. The nearest ones:", picks: suggest(l, { ...T, budget: 0 }), set: { ...set, budget: 0 } }; }
  if (has(x, / (hi|hii+|hello|hey|heyy+|vanakkam|namaste|good evening|gm|yo) /)) return { say: one(["Hey hey! Dance, talk or eat tonight?", "Hi! What kind of night do you need?"], n), go: "nights" };
  if (has(x, / (people|friend|mates?|meet|talk|chat|who|connect|network\w*|yaaru|kaun) /)) return { say: "Say hi under People, or join a circle: a group chat of people who like the same.", go: "people" };
  if (has(x, / (thanks|thank you|thx|nandri|shukriya|ok|okay|super|nice|great|cool|sari|seri|haan|yes|yeah) /)) return { say: one(["Good 😄 Some more for you:", "Perfect. Also nice:"], n), go: "nights" };
  if (has(x, / (no|nope|venam|vendam|nahi|boring|other|else|vera|different) /)) return { say: "Fair enough. What about these?", go: "nights" };
  return { say: one(["Tell me a budget, a day or a place, like “rooftop under 1000”. Till then, look at these:", "I'm better with nights than with words 😄 Like one of these?"], n), go: "nights" };
}
const STOP = new Set("this that with want need some show give have from what which where when there tell about like good best place event events party parties night please looking find near going going? under below within budget rupees today tonight tomorrow weekend people someone anyone friend friends alone hello thanks okay year club dance music the and for you can get any all are how why not but our out now new one two let see has was had who say sir bro hey plz pls bar pub nye dj fun day".split(" "));
function weekend(now: number): [string, string] { const d = new Date(now + 330 * 6e4).getUTCDay(), to = d === 0 ? 0 : 7 - d; return [day(now, Math.max(0, to - 2)), day(now, to)]; }
