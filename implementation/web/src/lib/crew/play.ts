/** Crew, the part without a database: the questions, the night types, the match, and what may be written in a chat. Used by the page and by the server, so both always say the same. */
export const SIZE = 4, HOLD_H = 24;
/** 0 or 1 for each. Two questions for each side of a person; the first one decides when they differ. */
export const QUESTIONS: { q: string; a: [string, string]; e: [string, string]; axis: "loud" | "first" | "wild" }[] = [
  { q: "It is 10 PM. Where are you?", a: ["On the dance floor", "At a table, talking"], e: ["💃", "🗣️"], axis: "loud" },
  { q: "A stranger sits down next to you.", a: ["I say hi first", "I wait for the hi"], e: ["👋", "😊"], axis: "first" },
  { q: "The plan changes at the last minute.", a: ["Great, surprise me", "Tell me what comes next"], e: ["🎲", "🗺️"], axis: "wild" },
  { q: "The music tonight?", a: ["Loud, I want to feel it", "Low, I want to hear you"], e: ["🔊", "🎷"], axis: "loud" },
  { q: "Group photo! You are…", a: ["In the middle", "Holding the camera"], e: ["🌟", "📸"], axis: "first" },
  { q: "When do you go home?", a: ["When the lights go on", "While it is still good"], e: ["🌅", "🌙"], axis: "wild" }
];
export const TOPICS: [string, string][] = [["music", "🎵 Music"], ["food", "🍜 Food"], ["travel", "✈️ Travel"], ["films", "🎬 Films and series"], ["sports", "🏏 Sports"], ["startups", "🚀 Startups"], ["tech", "💻 Tech"], ["books", "📚 Books"], ["games", "🎮 Games"], ["fitness", "🏋️ Fitness"], ["art", "🎨 Art and photos"], ["pets", "🐶 Pets"]];
export const AIMS: [string, string, string][] = [["friends", "New friends", "People I meet again"], ["night", "One great night", "Good company, no plans"], ["work", "Good contacts", "People who build things"]];
export interface Quiz { a: number[]; topics: string[]; aim: string }
export interface NightType { id: string; name: string; e: string; from: string; to: string; line: string; best: string }
/** loud, first, wild */
const T: Record<string, NightType> = {
  "000": { id: "spark", name: "The Spark", e: "⚡", from: "#ff5a3c", to: "#ffb03a", line: "The night starts when you walk in.", best: "anchor" },
  "001": { id: "captain", name: "The Captain", e: "🧭", from: "#2b6bff", to: "#28c7c0", line: "You bring the energy, and you know where to go next.", best: "wave" },
  "010": { id: "wave", name: "The Wave", e: "🌊", from: "#0f8fd6", to: "#5be0c6", line: "Give you good music, and you go all the way.", best: "captain" },
  "011": { id: "groove", name: "The Groove", e: "🎧", from: "#6b4bf0", to: "#c46bff", line: "You look calm. Then your song comes.", best: "spark" },
  "100": { id: "firefly", name: "The Firefly", e: "✨", from: "#d99a00", to: "#ffe066", line: "You talk to everybody, and every talk ends in a surprise.", best: "owl" },
  "101": { id: "host", name: "The Host", e: "🕯️", from: "#c2410c", to: "#ff9d6b", line: "With you at the table nobody feels alone.", best: "groove" },
  "110": { id: "owl", name: "The Night Owl", e: "🦉", from: "#3a2f78", to: "#8a7bff", line: "Your best stories come after midnight.", best: "firefly" },
  "111": { id: "anchor", name: "The Anchor", e: "⚓", from: "#0a6b5b", to: "#3fcf9a", line: "Quiet at first. At the end everybody wants your number.", best: "spark" }
};
export const TYPES = Object.values(T), typeById = (id: string): NightType => TYPES.find((t) => t.id === id) ?? TYPES[0]!;
const side = (a: number[], axis: string) => QUESTIONS.map((q, i) => (q.axis === axis ? a[i]! : -1)).filter((x) => x >= 0);
export const typeOf = (a: number[]): NightType => T[["loud", "first", "wild"].map((x) => side(a, x)[0]).join("")] ?? TYPES[0]!;
export function cleanQuiz(raw: unknown): Quiz | null {
  const r = (raw ?? {}) as Partial<Quiz>, a = Array.isArray(r.a) ? r.a.map(Number) : [], topics = [...new Set(Array.isArray(r.topics) ? r.topics.map(String) : [])].filter((t) => TOPICS.some((x) => x[0] === t)).slice(0, 3), aim = String(r.aim ?? "");
  return a.length === QUESTIONS.length && a.every((x) => x === 0 || x === 1) && topics.length && AIMS.some((x) => x[0] === aim) ? { a, topics, aim } : null;
}
/** How many of the answers fit together, in percent. Same energy and same plan count; for "who says hi first" it is best when one of the two does. */
export function match(x: Quiz, y: Quiz): number {
  let got = 0, all = 0; const add = (w: number, ok: boolean | number) => { all += w; got += w * Number(ok); };
  QUESTIONS.forEach((q, i) => (q.axis === "first" ? add(1, x.a[i] === 0 || y.a[i] === 0) : add(2, x.a[i] === y.a[i])));
  const most = Math.max(1, Math.min(x.topics.length, y.topics.length)); add(4, x.topics.filter((t) => y.topics.includes(t)).length / most); add(2, x.aim === y.aim);
  return Math.round((got / all) * 100);
}
export const ageGroup = (age: number) => (age <= 25 ? "21 to 25" : age <= 30 ? "26 to 30" : age <= 35 ? "31 to 35" : age <= 45 ? "36 to 45" : "Over 45");
/** One small question a day. Nobody sees the other answers before giving his own. */
export const DAILY: [string, string[]][] = [
  ["First thing you do when you arrive?", ["Look for the food", "Look for the music", "Look for the people"]], ["Which song gets you on the floor?", ["An old Bollywood one", "Something from the South", "House or techno", "I need two songs first"]],
  ["Your crew is hungry at 1 AM.", ["Biryani", "Shawarma", "Ice cream", "Hot dosa"]], ["You find ₹500 on the floor.", ["Food for the crew", "I ask who lost it", "It is a sign: we stay longer"]], ["What do people notice first about you?", ["My laugh", "My shoes", "My stories", "That I listen"]],
  ["Choose a job for tonight.", ["I take the photos", "I choose the songs", "I find the table", "I tell the stories"]], ["The best seat in a car?", ["Front, with the music", "At the window", "In the middle of the talk"]], ["Which one is true for you?", ["I am always early", "I am 10 minutes late", "I am “on the way”"]],
  ["A free ticket to anywhere, tomorrow.", ["Mountains", "Beach", "A big city", "Home"]], ["You get the microphone.", ["I sing", "I make a joke", "I give it to a friend"]], ["Tea or coffee at 6 in the morning?", ["Tea", "Coffee", "Sleep"]], ["What is a perfect ending?", ["Sunrise together", "Food at a small place", "One more song", "My bed"]],
  ["Which one can you talk about for an hour?", ["My city", "My work", "My family", "My last trip"]], ["Your phone has 3% left.", ["I switch it off, great", "I ask for a charger", "One last photo"]], ["Pick a superpower for one night.", ["Never tired", "I read minds", "I know every dance"]], ["How do you say goodbye?", ["A hug", "A long goodbye", "I just disappear"]]
];
export const dayNo = (now = Date.now()) => Math.floor((now + 330 * 6e4) / 864e5);
export function dailyOf(crew: string, day: number): { q: string; a: string[] } { let h = 0; for (const c of crew) h = (h * 31 + c.charCodeAt(0)) >>> 0; const [q, a] = DAILY[(h + day) % DAILY.length]!; return { q, a }; }
export const WORDS = ["Mango", "Comet", "Tiger", "Jasmine", "Rocket", "Coconut", "Peacock", "Thunder", "Lantern", "Saffron", "Monsoon", "Pepper", "Falcon", "Guava", "Velvet", "Marigold", "Dolphin", "Cardamom", "Kite", "Galaxy"];
export const COLOURS: [string, string][] = [["Red", "#e5203a"], ["Green", "#00a84a"], ["Blue", "#2160ff"], ["Orange", "#f26a00"], ["Purple", "#8b2be2"], ["Pink", "#e6007a"], ["Teal", "#008f8c"], ["Yellow", "#e0a800"]];
/** Numbers, links and payments stay out of a chat with people one has not met yet. */
export function chatProblem(raw: string): string | null {
  const t = raw.normalize("NFKC"), tight = t.replace(/[\s.\-_()/,+*|]/g, ""), W: Record<string, string> = { zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", oh: "0" }, spoken = t.toLowerCase().replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|oh)\b/g, (x) => W[x]!).replace(/\D/g, " ").split(/\s{3,}/).map((x) => x.replace(/\s/g, ""));
  if (/\p{Nd}{8,}/u.test(tight) || spoken.some((x) => x.length >= 8)) return "Phone numbers stay private here. You can swap them when you meet.";
  if (/https?:|www\.|\b[\w-]+\.(com|in|me|ly|io|co|net|org|app|gg|link)\b|t\.me|wa\.me/i.test(t)) return "Links cannot be sent in a crew chat.";
  if (/(^|\s)@[\w.]{3,}|\b(insta(gram)?|snap(chat)?|telegram)\s*(id|is|:|-|@)/i.test(t)) return "Names of other apps stay private until you have met. After the night your mates can see your Instagram, if you want.";
  if (/@(ok\w+|ybl|ibl|axl|paytm|upi|apl)\b|\b(gpay|google ?pay|phone ?pe|paytm|upi)\b/i.test(t)) return "Never send money to people in a crew. Tickets are paid only on NIGHTLIFEZ.";
  return null;
}
