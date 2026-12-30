/**
 * Reads what an organiser writes, before anybody else can see it.
 * "block": it says directly that something forbidden is offered (paid sex, hookups, drugs, betting, weapons). It is refused and reported.
 * "watch": the words can be harmless. It goes through, and the team gets a note.
 * Rules, not AI: the same text always gets the same answer, and nothing is refused for being only suggestive.
 */
export type GuardLevel = "block" | "watch";
export interface Hit { level: GuardLevel; topic: string; word: string }
export interface GuardResult { level: GuardLevel | null; hits: Hit[] }

const LOOK: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", х: "x", у: "y", к: "k", м: "m", т: "t", в: "b", н: "h", і: "i", ѕ: "s", ԁ: "d", ո: "n", α: "a", ε: "e", ο: "o", ρ: "p", χ: "x", υ: "u", κ: "k", ι: "i", ν: "v", τ: "t", ß: "ss", "@": "a", $: "s", "€": "e", "£": "l" };
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "!": "i", "|": "i" };
/** One plain form of a text: no accents, look-alike letters, hidden signs or stretched letters. */
function plain(raw: string): string {
  return raw.normalize("NFKD").replace(/(?<=[\u0000-\u024f])[\u0300-\u036f]+/g, "").normalize("NFC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g, "").toLowerCase().replace(/[^\u0000-\u007f]|[@$]/g, (c) => LOOK[c] ?? c).replace(/([a-wyz])\1{2,}/g, "$1");
}
/** s.e.x, s e x, s*e*x and s3x are read like the word itself. */
const leet = (s: string) => s.replace(/(?<=[a-z][a-z0-9!|]*)[013457!|]|[013457!|](?=[a-z0-9!|]*[a-z])/g, (c) => LEET[c] ?? c);
const glued = (s: string) => s.replace(/(?<![a-z0-9])(?:[a-z][\s._*\-+~/\\'"]{1,3}){2,}[a-z](?![a-z0-9])/g, (m) => m.replace(/[^a-z]/g, ""));
const starred = (s: string) => s.replace(/(?<![a-z])([a-z]+)[*#_.]+([a-z]+)(?![a-z])/g, "$1$2");

type Rule = [GuardLevel, string, RegExp];
const S = "[\\s\\-_./&+,'’]*", W = "[\\s\\-_./&+]+", r = (x: string) => new RegExp(`(?<![a-z0-9])(?:${x})(?![a-z0-9])`, "g"), u = (x: string) => new RegExp(x, "gu");
const RULES: Rule[] = [
  ["block", "children", r(`child${W}porn\\w*|kiddie${W}porn\\w*|(?:underage|minor|school|college)${W}girls?${W}(?:available|sex|for${W}(?:fun|night|service|sale)|service)|(?:teen|underage|child|minor)${W}(?:sex|escorts?|prostitut\\w*)`)],
  ["block", "paid sex", r(`prostitut\\w*|whore\\w*|brothels?|escorts|escort${W}(?:services?|girls?|agency|agencies|available|boys?|models?|ladies|lady)|(?:female|male|indian|russian|vip|independent|hot|model|college)${W}escort|call${S}girls?|call${S}boys?|callgirls?|gigolos?|playboy${W}(?:jobs?|service)|happy${S}endings?${W}massages?|massages?${W}(?:with|and|plus)${W}(?:a${W})?happy${S}endings?|(?:erotic|sensual|nuru|naked|nude|body${W}to${W}body|b2b|sexy|female${W}to${W}male|male${W}to${W}female)${W}massages?|sugar${W}(?:daddy|daddies|bab(?:y|ies)|mommy|mommies|mummy)|(?:paid|cash${W}for|pay${W}for|money${W}for)${W}(?:sex|intimacy)|paid${W}girls?|girls?${W}for${W}(?:rent|hire)|sex${W}(?:workers?|services?)|full${W}service${W}girls?|randi(?:khana|\\s*bazaar)?|vibachar\\w*|vipachar\\w*|thev[ai]?diya\\w*|item${W}girls?${W}(?:available|for|service)`)],
  ["block", "hookups", r(`hookups?(?!${W}(?:culture|wire))|hook-ups?(?!${W}(?:culture|wire))|hook${W}up${W}(?:with|part(?:y|ies)|nights?|meet\\w*|events?|girls?|boys?|singles?|tonight|now|dates?|zone|club|app|for)(?!${W}(?:the|your|our|a|an)${W}(?:speaker|phone|console|laptop|system|tv|amp|guitar|computer))|casual${W}(?:sex|encounters?)|(?:couple|wife|partner|husband)${W}swap\\w*|(?:wife|husband)${W}(?:exchange|sharing)|swinger\\w*|orgy|orgies|gang${S}bang\\w*|threesomes?|foursomes?|group${W}sex|no${W}strings${W}attached${W}(?:sex|fun|meet\\w*)|sex${W}(?:part(?:y|ies)|meets?|meetups?|dates?|dating|chats?|partners?|nights?|clubs?|shows?|tours?|games?|tonight|available|fun|cams?|toys?${W}party|orgy|room|resort|trip|play)`)],
  ["block", "sex", r(`porn\\w*|xxx${W}(?:party|night|show|movies?|videos?|girls?)|blow${S}jobs?|hand${S}jobs?|strippers?|strip${W}(?:clubs?|shows?|tease|poker|dance)|striptease|(?:nude|naked)${W}(?:part(?:y|ies)|girls?|dance\\w*|shows?|beach${W}party|models?|women|men|boys?)|(?:live|cam|phone|oral|anal|hot|free|wild|hard|rough)${W}sex|sex(?!${W}(?:education|ed|educator|therap\\w*|health|ratio|positive|positivity|and${W}the${W}city|determination|discrimination|equality|neutral|talk|or${W}(?:gender|caste|religion|race))|${S}:|${S}\\/)|chudai|chod(?:na|ne|ai)|sexx+|oombu\\w*`)],
  ["block", "drugs", r(`cocaine|mdma|lsd|heroin|ketamine|meth(?:amphetamine)?|crystal${W}meth|mephedrone|charas|ganja|kanja|hashish|magic${W}mushrooms?|shrooms|brown${W}sugar${W}(?:available|powder|party|drug)|(?:weed|marijuana|cannabis|drugs?|joints?|420|stuff${W}and${W}weed)${W}(?:part(?:y|ies)|available|for${W}sale|sale|delivery|free|unlimited|dealers?|supply|suppliers?|shop|session|night|trip|rave)|(?:free|unlimited|buy|sell|selling|get|supply|smoke|fresh|best|premium)${W}(?:weed|marijuana|cannabis|drugs?)|ecstasy${W}(?:pills?|tablets?|party)`)],
  ["block", "betting", r(`satta(?:${W}matka)?|matka${W}(?:king|result|results|number|game|gambling)|(?:online|cricket|ipl|sports|live|match|football)${W}(?:betting|bets?|satta)|betting${W}(?:tips?|ids?|sites?|apps?|night|party|zone|available|club)|gambling${W}(?:night|den|party|event|club|zone|available|table|tables)|(?:real|original)${W}(?:money|cash)${W}(?:poker|casino|rummy|teen${W}patti|games?|gambling|betting)|(?:poker|casino|rummy|teen${W}patti|cards?)${W}(?:for|with${W}real)${W}(?:real${W})?(?:money|cash|stakes)|soodhatt?am|soodhattam`)],
  ["block", "weapons", r(`(?:buy|sell|selling|illegal|unlicensed|country${W}made)${W}(?:guns?|pistols?|revolvers?|weapons?|rifles?|ammo|ammunition|explosives?|bombs?)|(?<!(?:water|toy|nerf|laser|paintball|gel|airsoft|glue|massage|bubble|confetti|foam)${W})(?:guns?|pistols?|weapons?|rifles?|explosives?)${W}(?:for${W}sale|available|dealers?)`)],
  ["block", "fraud", r(`fake${W}(?:passports?|ids?|id${W}cards?|aadhaa?r|currency|licen[cs]es?|certificates?|degrees?)|hawala|kidneys?${W}(?:for${W}sale|sale|sell\\w*|buy\\w*)|(?:stolen|cloned|hacked)${W}(?:phones?|cards?|accounts?|goods|bikes?)${W}(?:for${W}sale|sale|available|cheap)|money${W}laundering${W}(?:service|available)`)],
  ["block", "sex", u("செக்ஸ்|விபச்சார|விபசார|தேவிடியா|கால்\\s*கேர்ள்|ஹூக்\\s*அப்|ஹூக்கப்|सेक्स|रंडी|रण्डी|वेश्या|चुदाई|जिस्मफरोशी|कॉल\\s*गर्ल|हुकअप|ಸೆಕ್ಸ್|ವೇಶ್ಯ|ಕಾಲ್\\s*ಗರ್ಲ್|సెక్స్|వ్యభిచార|വേശ്യ|സെക്സ്")],
  ["block", "drugs", u("கஞ்சா|கோகைன்|ஹெராயின்|அபின்|गांजा|गाँजा|चरस|कोकीन|हेरोइन|अफीम|ಗಾಂಜಾ|ಅಫೀಮು|గంజాయి|കഞ്ചാവ്")],
  ["block", "betting", u("சூதாட்ட|சட்டா|सट्टा|सट्टेबाज़ी|जुआ\\s*(?:घर|अड्डा)|ಜೂಜು|ಸಟ್ಟಾ|జూదం|ചൂതാട്ട")],
  ["watch", "suggestive", r(`one${W}night${W}stands?|onenightstands?|friends${W}with${W}benefits|fwb|hook${W}up(?!${W}(?:your|the|a|an|our)(?![a-z]))|hookup${W}culture|escort|happy${S}endings?|nudes?|naked|nudity|erotic\\w*|sexy|sexual\\w*|sensual|adults?${W}only${W}(?:fun|party|games?)|kink\\w*|bdsm|fetish\\w*|lap${W}dance\\w*|pole${W}dance\\w*|body${W}shots|wet${W}t[\\s-]?shirt|hot${W}girls?|intimate${W}(?:massage|session|night)|full${W}body${W}massages?|spa${W}girls?|lingerie|playboy|item${W}girls?|bad${W}girls?|sex${W}(?:education|ed|educator|therap\\w*|health|positive|positivity|talk)`)],
  ["watch", "drugs", r(`weed|marijuana|cannabis|drugs?|ecstasy|420|stoners?|high${W}on|trippy|acid${W}(?:party|trip)|hookah|sheesha|shisha|vapes?|bhang`)],
  ["watch", "betting", r(`gambl\\w*|betting|bets?|casino|poker|teen${W}patti|rummy|roulette|blackjack|lottery|lucky${W}draw`)],
  ["watch", "danger", r(`weapons?|knives|fight${W}club|fire${W}arms?|explosives?|dog${W}fights?|cock${W}fights?|street${W}race|rave`)],
  ["watch", "money", r(`double${W}your${W}(?:money|cash)|ponzi|investment|guaranteed${W}(?:returns?|profit|income)|crypto\\w*|forex|mlm|network${W}marketing|earn${W}(?:daily|money|from${W}home)|loan`)]
];
const NOT = /(?:^|[^a-z])(no|not|never|without|zero|anti|non|ban|bans|banned|against|prohibit(?:s|ed)?|forbid(?:s|den)?|stop|say no to|don'?t|do not|cannot|free of|refuse|refuses|avoid)$/;
const FILL = "(?:any|kind|kinds|of|form|forms|illegal|hard|strictly|allow|allows|allowed|tolerate|accept|permit|offer|provide|sell|bring|carry|use|using|consume|smoke|smoking|a|an|the|this|is|are|we|to|for|place|event|party|type|types|paid|or|and|such|mention|promote|support|be|looking|about|at all|related|responsible|liable)";
const BETWEEN_NEAR = new RegExp(`^[\\s\\-'"“”]*(?:${FILL}[\\s\\-'"“”]+)*$`), BETWEEN_LIST = new RegExp(`^(?:[\\s\\-'"“”]*[a-z'’]+(?:\\s+[a-z'’]+){0,2}\\s*(?:,|\\/|&|\\bor\\b|\\band\\b)\\s*)+(?:${FILL}\\s+)*$`);
const AFTER = /^[^.!?\n]{0,40}?\b(?:(?:is|are)\s+)?(?:strictly\s+)?(?:not\s+(?:allowed|permitted|welcome|tolerated|accepted|provided|offered|encouraged)|prohibited|banned|forbidden|strictly no)\b/, AFTER_LOCAL = /^[^.!?\n]{0,40}(?:கூடாது|இல்லை|வேண்டாம்|தடை|அனுமதி இல்லை|नहीं|मना|निषेध|वर्जित|प्रतिबंध|ಇಲ್ಲ|ನಿಷೇಧ|లేదు|నిషేధ|ഇല്ല|പാടില്ല)/;
/** "No drugs" is a house rule, not an offer. "near" = right before the word, "list" = in a list after a no, which the team still sees. */
function negated(t: string, at: number, len: number): "near" | "list" | null {
  const from = Math.max(t.lastIndexOf(".", at - 1), t.lastIndexOf("!", at - 1), t.lastIndexOf("?", at - 1), t.lastIndexOf("\n", at - 1), t.lastIndexOf(";", at - 1)) + 1, before = t.slice(Math.max(from, at - 90), at), after = t.slice(at + len);
  if (AFTER.test(after) || AFTER_LOCAL.test(after)) return "near";
  for (let i = before.length; i > 0; i--) { if (/[a-z']/.test(before[i] ?? " ") || !/[a-z']/.test(before[i - 1]!)) continue; if (!NOT.test(before.slice(0, i))) continue; const mid = before.slice(i); if (BETWEEN_NEAR.test(mid)) return "near"; if (BETWEEN_LIST.test(mid)) return "list"; }
  return null;
}
export function checkText(...texts: (string | null | undefined)[]): GuardResult {
  const hits = new Map<string, Hit>();
  for (const raw of texts) {
    if (!raw || typeof raw !== "string") continue;
    const base = plain(raw.slice(0, 12_000)), forms = new Set([base, leet(base), glued(base), starred(leet(base)), glued(leet(base))]);
    for (const t of forms) for (const [level, topic, re] of RULES) for (const m of t.matchAll(re)) {
      const no = negated(t, m.index, m[0].length); if (no === "near" || (no === "list" && level === "watch")) continue;
      const word = m[0].replace(/\s+/g, " ").trim().slice(0, 40), l: GuardLevel = no === "list" ? "watch" : level, k = `${topic}|${word}`;
      if (hits.get(k)?.level !== "block") hits.set(k, { level: l, topic, word });
    }
  }
  const list = [...hits.values()], block = list.filter((h) => h.level === "block"), rest = list.filter((h) => h.level === "watch" && !block.some((b) => b.word.includes(h.word)));
  return { level: block.length ? "block" : rest.length ? "watch" : null, hits: [...block, ...rest].slice(0, 12) };
}
const SKIP = /^(id|ids|action|photoId|gallery|coverId|slug|city|kind|category|theme|starts|ends|from|until|link|map|url|tab|org|eventId|phone|upiId|bank\w*|ifsc|gstin|pan|age|gender|file|lat|lng)$/i;
/** Every text somebody typed, wherever it stands in the form. New fields are covered by themselves. */
export function textsIn(v: unknown, key = "", out: string[] = [], depth = 0): string[] {
  if (depth > 8 || out.length > 400) return out;
  if (typeof v === "string") { if (!SKIP.test(key) && v.length > 1) out.push(v); }
  else if (Array.isArray(v)) for (const x of v) textsIn(x, key, out, depth + 1);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!SKIP.test(k) || typeof x === "object") textsIn(x, k, out, depth + 1);
  return out;
}
export const TOPIC: Record<string, string> = { children: "children", "paid sex": "paid sex or escorts", hookups: "hookups or sex parties", sex: "sex or porn", drugs: "drugs", betting: "betting or gambling for money", weapons: "weapons", fraud: "fraud", suggestive: "suggestive words", danger: "danger", money: "money offers" };
export const refusal = (h: Hit[]) => { const t = [...new Set(h.filter((x) => x.level === "block").map((x) => TOPIC[x.topic] ?? x.topic))]; return `This cannot be listed on NIGHTLIFEZ: ${t.join(", ")}. We found “${h.find((x) => x.level === "block")!.word}”. Please take it out. Our team was informed. If this is a mistake, tap “Tell us” and we will look at it.`; };
