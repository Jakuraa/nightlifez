import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REPLACE, patch } from "../scripts/wa-brain/apply.mjs";

const brain = readFileSync(new URL("../scripts/wa-brain/brain.mjs", import.meta.url), "utf8");
// the few helpers of the assistant that these parts use
const HELP = `var DAYS=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
var ist=(d=new Date())=>new Date(d.getTime()+330*6e4).toISOString().slice(0,16);var dayOf=(d)=>{const x=new Date(d.slice(0,10)+"T00:00:00Z");return DAYS[x.getUTCDay()]+" "+x.getUTCDate()+" "+MON[x.getUTCMonth()]};
var cap=(s)=>s.charAt(0).toUpperCase()+s.slice(1),rs=(n)=>"₹"+Number(n).toLocaleString("en-IN"),link=(p="",label="")=>({url:"https://nightlifez.com"+p,label});
var CITY=[["Chennai",/chennai|madras/i],["Hyderabad",/hyderabad/i]],WISH=/(?!)/,OTHER=/\\b(pune|mumbai)\\b/i,WORDS=new Set(),AREA_RX={INDI:/indira? ?nagar[a-z]*/i},LABEL={INDI:"Indiranagar"},townOf=(e)=>e.town?cap(e.town):"Bengaluru",ORG_AD=/organi[sz]er/i;`;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const B = new Function(`${HELP}\n${brain}\nreturn { bWhen, canPay, overAt, tidy, roleOf, dayAsk, choose, listing, grounded, langOf, named, townAsk, plain, broken };`)() as Record<string, Any>;
const at = (x: string) => Date.parse(x + ":00+05:30");

test("WhatsApp: an unpaid booking of yesterday is forgotten, a paid one ends the next morning", () => {
  const p = () => ({ kind: undefined, name: "Speed Meets", when: "Sat 26 Dec, 6 PM to 1 AM", night: "2026-12-26", amount: 699, code: "NZAAAAA", at: at("2026-12-26T14:00") });
  assert.equal(B.canPay(p(), at("2026-12-26T16:59")), true); assert.equal(B.canPay(p(), at("2026-12-26T17:00")), false);
  const s: Any = { pending: { ...p(), done: false }, due: "follow", history: [{ role: "user", content: "x" }], lastIn: at("2026-12-26T14:00"), isAd: true };
  assert.equal(B.tidy(s, at("2026-12-27T12:00")), true); assert.equal(s.pending, null); assert.equal(s.due, null); assert.deepEqual(s.history, []); assert.equal(s.gone.code, "NZAAAAA");
  const old = { name: "Comedy", when: "Tue 29 Dec, 7:30 PM", at: at("2026-12-28T10:00") }; assert.equal(B.canPay(old, at("2026-12-29T19:29")), true); assert.equal(B.canPay(old, at("2026-12-29T19:31")), false);
  const paid: Any = { pass: "NLZ-1", pending: { ...old, done: true }, history: [], lastIn: at("2026-12-29T20:00"), isAd: true };
  B.tidy(paid, at("2026-12-30T01:00")); assert.equal(paid.pass, "NLZ-1"); B.tidy(paid, at("2026-12-30T07:00")); assert.equal(paid.pass, null); assert.equal(paid.last.name, "Comedy"); assert.equal(paid.had, true);
  assert.deepEqual(B.bWhen("Fri 1 Jan, 12 PM", at("2026-12-28T10:00")), { iso: "2027-01-01", start: "2027-01-01T12:00" });
  const mine: Any = { history: [{ role: "assistant", content: "owner typed" }], lastIn: at("2026-12-01T10:00") }; B.tidy(mine, at("2026-12-28T10:00")); assert.equal(mine.mine, true, "private chats of the owner stay private");
});
test("WhatsApp: guests and organisers are told apart", async () => {
  const role = (t: string, x = {}) => B.roleOf({ t, history: [], ad: "", role: null, ai: async () => "GUEST", ...x });
  for (const t of ["I want to list my event", "organiser", "naan event organizer", "my club, we host parties, how to sell my tickets"]) assert.equal(await role(t), "org", t);
  for (const t of ["can i have event details", "enga event irukku", "i want to book tickets", "any events today", "who is the organiser of the trek"]) assert.equal(await role(t), "guest", t);
  assert.equal(await role("when do i get my payout", { ai: async () => "ORGANISER" }), "org"); assert.equal(await role("ok thanks", { role: "org" }), "org"); assert.equal(await role("any events tomorrow", { role: "org" }), "guest");
});
test("WhatsApp: days in many words, only open events, and nothing invented", () => {
  const now = "2026-12-28T13:00", d = (t: string) => { const x = B.dayAsk(t, now); return x ? `${x.from}..${x.to}` : null; };
  assert.equal(d("events today"), "2026-12-28..2026-12-28"); assert.equal(d("naalaiku enna"), "2026-12-29..2026-12-29"); assert.equal(d("நாளைக்கு என்ன"), "2026-12-29..2026-12-29"); assert.equal(d("this weekend"), "2027-01-01..2027-01-03"); assert.equal(d("31st night"), "2026-12-31..2026-12-31"); assert.equal(d("2nd jan"), "2027-01-02..2027-01-02"); assert.equal(d("trek in january"), "2027-01-01..2027-01-31"); assert.equal(d("how are you"), null);
  const e = (o: Any) => ({ slug: o.name, key: "1", place: "Loft, Indiranagar", what: "x", cat: "comedy", price: 200, left: 5, date: "x", ...o }), list = [e({ name: "Laugh", iso: "2026-12-29", date: "Tue 29 Dec · 7 PM" }), e({ name: "Full", iso: "2026-12-29", left: 0 }), e({ name: "Later", iso: "2027-01-09", cat: "trips", price: 2000 })];
  const day = B.dayAsk("tomorrow", now); assert.deepEqual(B.choose(list, { town: "Bengaluru", day }).map((x: Any) => x.name), ["Laugh"]); assert.match(B.listing(list, { town: "Bengaluru", day }).text, /1 event in Bengaluru tomorrow/); assert.match(B.listing(list, { town: "Bengaluru", day, kind: "trip" }).text, /I have no trips[\s\S]*Later/); assert.match(B.listing(list, { town: "Chennai", day }).text, /nothing open in Chennai/);
  const facts = "Price: ₹2,199. Sat 9 Jan, 5 AM"; assert.deepEqual(B.grounded("It is ₹2,199 on Sat 9 Jan at 5 AM, ₹4,398 for two", facts), []); for (const t of ["It is ₹1,999", "On 10 Jan", "At 7 PM", "I have booked your seat", "Hurry, last seats"]) assert.ok(B.grounded(t, facts).length, t);
  assert.equal(B.langOf("how much do you charge"), "English"); assert.match(B.langOf("commission evlo"), /Tamil/); assert.match(B.langOf("paise kab milenge"), /Hindi/); assert.deepEqual(B.townAsk("pune events", list), { town: null, none: "Pune" });
});
test("WhatsApp patch: every replacement must be found once", () => {
  assert.throws(() => patch("nothing here", brain), /cut/); assert.ok((REPLACE as string[][]).every(([a, b]) => a!.length > 15 && a !== b)); assert.ok(!/till 31 Dec|year-end price/.test(brain));
});

test("WhatsApp: a broken page or a fraud goes to the team, a normal question does not", () => {
  for (const t of ["the website is not opening", "app not working", "login link not working", "the page shows an error", "otp not coming", "QR code scanner is not working", "website open aagala", "error in your website", "I got scammed", "I want to report this event"]) assert.ok(B.broken(t)?.tell, t);
  for (const t of ["is this event real or fake?", "send me the link", "book 2 tickets", "is the page free for organisers", "what time does the door open", "I am not coming", "how to login", "is the app free", "can you help me", "the event is not free?"]) assert.equal(B.broken(t), null, t);
});
