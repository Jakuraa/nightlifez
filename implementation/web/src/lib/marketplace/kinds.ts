/** What can be listed, and in which category. Used on the server and in the browser: no database here. */
export type Kind = "event" | "class" | "call" | "member" | "guide";
export interface KindInfo { id: Kind; name: string; about: string; /** word for one booking */ unit: string; /** happens at a place by default */ place: boolean; /** ready ticket names: name, people, days it is valid */ ideas: [string, number, number | null][]; title: string; when: string; example: string }
export const KINDS: KindInfo[] = [
  { id: "event", name: "Event or party", about: "A night, a show, a trip or a meetup with tickets.", unit: "pass", place: true, ideas: [], title: "Event name", when: "Starts", example: "What happens, who plays, what is included." },
  { id: "class", name: "Class or workshop", about: "One session, or a batch over some days or weeks.", unit: "place", place: true, ideas: [["One session", 1, null], ["Full batch", 1, null], ["Trial class", 1, null]], title: "Class name", when: "First class", example: "What people learn, who teaches, what to bring." },
  { id: "call", name: "1-to-1 or group call", about: "People book a time with you and pay first. Online or in person.", unit: "slot", place: false, ideas: [["Mon 6 PM", 1, null], ["Tue 6 PM", 1, null], ["Wed 6 PM", 1, null], ["Sat 11 AM", 1, null]], title: "Name of the call", when: "First possible day", example: "What you talk about, how long it takes, who it is for." },
  { id: "member", name: "Membership", about: "A pass for a month or more: club, gym, dance floor, community.", unit: "membership", place: true, ideas: [["1 month", 1, 30], ["3 months", 1, 90], ["6 months", 1, 180], ["1 year", 1, 365]], title: "Name of the membership", when: "Open from", example: "What members get, how often they can come." },
  { id: "guide", name: "Guide or recording", about: "A file or video link. Buyers get the link on WhatsApp right after they pay.", unit: "copy", place: false, ideas: [["Full guide", 1, null], ["Guide and call", 1, null]], title: "Name of the guide", when: "On sale from", example: "What is inside, how long it is, who it helps." }
];
export const kindOf = (id: string | undefined): KindInfo => KINDS.find((k) => k.id === id) ?? KINDS[0]!;

/** base = the word the WhatsApp assistant knows; page = the category of the public list. The old eight ids stay valid. */
export interface Category { id: string; label: string; group: string; base: "club" | "party" | "meet" | "music" | "comedy" | "games" | "trips" | "fun"; page: string; kinds?: Kind[] }
const c = (group: string, base: Category["base"], page: string, l: [string, string][]): Category[] => l.map(([id, label]) => ({ id, label, group, base, page }));
export const CATEGORIES: Category[] = [
  ...c("Parties and nights out", "club", "nightlife", [["club", "Club night"], ["dj", "DJ night"], ["bollywood", "Bollywood or retro night"]]),
  ...c("Parties and nights out", "party", "parties", [["party", "Party"], ["pool", "Pool party"], ["house", "House party"], ["newyear", "New Year party"], ["garba", "Garba and Dandiya"], ["festival", "Festival"]]),
  ...c("Music and shows", "music", "concerts", [["music", "Live music"], ["jam", "Jamming or sing-along"], ["karaoke", "Karaoke"]]),
  ...c("Music and shows", "comedy", "comedy", [["comedy", "Comedy night"], ["openmic", "Open mic"], ["poetry", "Poetry or Kavi sammelan"]]),
  ...c("Meet people", "meet", "meetups", [["meet", "Meetup"], ["singles", "Singles mixer or speed dating"], ["community", "Community or social club"], ["runclub", "Run club"], ["bookclub", "Book club"], ["alumni", "College or alumni meet"], ["satsang", "Satsang or bhajan"]]),
  ...c("Meet people", "games", "meetups", [["games", "Games night"], ["sports", "Sports"]]),
  ...c("Trips", "trips", "experiences", [["trips", "Trip or getaway"], ["trek", "Trek or camping"], ["yatra", "Bus tour or yatra"]]),
  ...c("Learn and grow", "fun", "workshops", [["fun", "Workshop"], ["art", "Art, pottery or baking"], ["dance", "Dance class or social"], ["fitness", "Yoga or fitness"], ["coaching", "Coaching batch"], ["talk", "Talk or business event"], ["consult", "Consulting or guidance"]])
];
export const categoryOf = (id: string | null | undefined): Category | undefined => CATEGORIES.find((x) => x.id === id);
export const GROUPS = [...new Set(CATEGORIES.map((x) => x.group))];
/** First guess for each kind of listing, so nobody scrolls through a long list. */
export const FIRST: Record<Kind, string> = { event: "party", class: "fun", call: "consult", member: "community", guide: "coaching" };

/** The least part of the price that is paid online when the rest is paid at the door. */
export const ADVANCE_MIN = 0.3;
export const advanceOk = (online: number, rest: number): boolean => rest === 0 || online >= Math.ceil((online + rest) * ADVANCE_MIN);
