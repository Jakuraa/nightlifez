/**
 * Release "brain" (v30) of the WhatsApp assistant (nightlifez-wa-ai). Puts brain.mjs into the live module and wires it in.
 * Exact replacements: each text must stand in the module once, or nothing is changed.
 * Use: patch(source, brain) or: node apply.mjs live.mjs out.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0 || s.indexOf(from, a + 1) >= 0) throw new Error("cut: " + from); return s.slice(0, a) + s.slice(b); };
export const REPLACE = [
  // old bookings are forgotten before a message is read
  ["name: (who.name || s.name || \"\").slice(0, 40) });\n", "name: (who.name || s.name || \"\").slice(0, 40) });\n    tidy(s);\n"],
  ["      s.org = Date.now();\n      await this.ctx.storage.put(\"s\", s);\n      const k = await", "      if (/organi|partner/i.test(t)) s.org = Date.now(), s.role = \"org\";\n      await this.ctx.storage.put(\"s\", s);\n      const k = await"],
  // a booking keeps its date, so it can end
  ["test: o.test, at: Date.now(), done: false };\n    if (o.ask) {", "test: o.test, iso: o.iso, start: o.start, door: o.door, at: Date.now(), done: false };\n    cur.role = \"guest\";\n    cur.topic = o.slug;\n    cur.gone = null;\n    if (o.ask) {"],
  ["      cur.want = o.code;\n", "      cur.want = o.code;\n      cur.wantO = { name: o.name, when: o.when, iso: o.iso, start: o.start, night: o.night, at: Date.now() };\n"],
  ["    s.pass = p.id;\n", "    s.pass = p.id;\n    s.passEnd = overAt(o);\n"],
  ["`${o.name}: the next nights are open for you 🎉 Pick yours here 👇`", "`Booking for ${o.name}, ${o.when.split(\",\")[0]}, is closed 🙏 These events are open now 👇`"],
  ["is full, that's how popular it is 🎉 The next nights are open for you 👇`", "is full 🙏 These are still open 👇`"],
  // reminders: never for a night that is over, and about the event they asked for
  ["  async followUp(s) {\n    s.due = null;\n", "  async followUp(s) {\n    s.due = null;\n    if (s.pending && !s.pending.done && !canPay(s.pending)) {\n      tidy(s);\n      return void await this.ctx.storage.put(\"s\", s);\n    }\n"],
  ["isOrganiser(\"\", s.history ?? [], s.ad) ? orgNudge(", "s.role === \"org\" ? orgNudge("],
  [" : nudge(n ? 1 : 0, s.name, ", " : topicNudge(n, s, await this.env.CHAT.get(this.env.CHAT.idFromName(\"__shop\")).list().catch(() => [])) ?? nudge(n ? 1 : 0, s.name, "],
  ["if (s.stopped || s.ended || s.pass || s.bcast === text", "if (s.stopped || s.ended || s.pass || s.had || s.bcast === text"],
  ["if (s.stopped || s.ended || s.pass || !s.pnid || s.bcast === tpl)", "if (s.stopped || s.ended || s.pass || s.had || !s.pnid || s.bcast === tpl)"],
  // STOP gets one answer. Who writes again later gets answers again, but no reminders
  ["    if (/^(stop|unsubscribe|don'?t message( me)?)[.! ]*$/i.test(t)) s.stopped = true;\n", "    if (/^(stop|unsubscribe|don'?t message( me)?)[.! ]*$/i.test(t)) {\n      const told = s.stopped;\n      Object.assign(s, { stopped: true, due: null, follows: 9 });\n      await this.ctx.storage.put(\"s\", s);\n      if (!told && (s.isAd || s.isLead || s.isTest || s.replies)) await this.sendText(\"Okay, no more messages from us 🙏 Write here any time you need something.\");\n      return;\n    }\n    s.stopped = false;\n"],
  // the answer
  ["{ max_tokens: 160, temperature: 0.4,", "{ max_tokens: 300, temperature: 0.2,"],
  ["last.find((x) => /[\\p{L}\\p{N}\\p{Extended_Pictographic}]/u.test(x) && !/^\\[customer sent/.test(x))", "joined(last)"],
  ["out = await answer({ said, list: await S.list(), o, vpa: this.env.UPI_VPA, paid: !!s.pass, history: s.history, prompt: await this.env.BOT.get(\"prompt\"), ai: (sys, h) => ask(this.env, sys, h), name: o?.buyer || s.name, ad: s.ad, asked: /nightlifez\\.com|👇/.test([...s.history].reverse().find((h) => h.role === \"assistant\")?.content ?? \"\") });", "out = await talk({ said, list: await S.list(), o, vpa: this.env.UPI_VPA, s, history: s.history, ai: (sys, h) => ask(this.env, sys, h), name: o?.buyer || s.name, ad: s.ad });"],
  ["out = o ? { text: \"Your order is ready 😊 Shall we finish the payment?\" } : { text: \"All our events and prices are here. Pick one, and the payment opens in this chat 👇\", link: { url: \"https://nightlifez.com/events\", label: \"See events 🎉\" } };", "out = { text: \"I could not answer that just now, so I passed it to the team 🙏 They reply here.\", tell: \"asks\" };"],
  ["    if (out.stop) cur.stopped = true;\n", "    if (out.stop) cur.stopped = true;\n    if (out.role) cur.role = out.role;\n    if (out.topic !== void 0) cur.topic = out.topic;\n    if (out.town) cur.town = out.town;\n    if (out.dropWant) cur.want = cur.wantO = null;\n    if (out.drop && cur.pending?.code) {\n      await S.drop(cur.pending.code);\n      cur.pending = null;\n    }\n"],
  ["`⚠️ Customer ${cur.from.slice(-4)} (pass ${cur.pass}) ${out.tell}: \"${said.slice(0, 200)}\"`", "`⚠️ ${cur.role === \"org\" ? \"Organiser\" : \"Customer\"} ${cur.name || \"\"} ${cur.from.slice(-4)}${cur.pass ? ` (pass ${cur.pass})` : \"\"} ${out.tell}: \"${said.slice(0, 200)}\"\nPlease answer in that chat.`"],
  // the two other places that used the old answer
  ["await answer({ ...b, list, vpa: env.UPI_VPA, history: b.history ?? [{ role: \"user\", content: b.said }], prompt: await env.BOT.get(\"prompt\"), ai: (sys, h) => ask(env, sys, h) })", "await talk({ said: String(b.said ?? \"\"), list, o: b.o ?? null, vpa: env.UPI_VPA, s: b.s ?? {}, history: b.history ?? [{ role: \"user\", content: b.said }], ai: (sys, h) => ask(env, sys, h), name: b.name, ad: b.ad })"],
  ["isOrganiser(String(o.text ?? \"\"), [], o.ad ?? \"\")", "(ORG_SURE.test(String(o.text ?? \"\")) || ORG_AD.test(o.ad ?? \"\") && !GUEST_SURE.test(String(o.text ?? \"\")))"],
  // the payment picture comes when they ask for it, not after every second question
  [" && (cur.qs = (cur.qs ?? 0) + 1) && (cur.qs === 2 || cur.qs === 5);", " && false;"]
];
const EXTRA = `var joined = (last) => {
  const l = last.filter((x) => /[\\p{L}\\p{N}\\p{Extended_Pictographic}]/u.test(x) && !/^\\[customer sent/.test(x)).slice(0, 4).reverse(), m = l.filter((x) => !GREET.test(x) || /event|ticket|detail/i.test(x));
  return (m.length ? m : l.slice(-1)).join(" ").trim() || void 0;
};
function topicNudge(n, s, list) {
  const e = s.topic ? list.find((x) => x.slug === s.topic) : null, hi = firstName(s.name);
  if (!e || !isOpen(e)) return null;
  return { text: n ? \`\${hi ? hi + ", " : ""}\${e.name.slice(0, 80)} is still open.\\n\\n\${card(e)}\\n\\nWould you like to come? Book here 👇\` : \`\${hi ? "Hi " + hi + ", d" : "D"}o you have any other question about \${e.name.slice(0, 80)}? 😊\\n\\nAsk me here, or book when you are ready 👇\`, link: link("/events/" + e.slug, "Open the event 🎉") };
}
`;
export function patch(source, brain) {
  let s = source;
  if (s.includes("// brain.mjs")) throw new Error("already patched");
  s = cut(s, "async function orgAnswer(", "var orgNudge = ");
  s = cut(s, "async function answer({", "var FEEL = ");
  s = cut(s, "function cityEvents(", "var FEEL = ");
  s = cut(s, "var RULES = `You are the NIGHTLIFEZ assistant", "var same = (h, x)");
  s = cut(s, "function isOrganiser(", "var START = ");
  for (const [from, to] of REPLACE) { const n = s.split(from).length - 1; if (n !== 1) throw new Error(`Found ${n} times, expected once: ${from.slice(0, 90)}`); s = s.replace(from, () => to); }
  const at = "\n// qrcode.mjs\n"; if (s.split(at).length !== 2) throw new Error("no place for the brain");
  if (/\b(isOrganiser|orgAnswer|cityEvents|RULES)\b(?!`)|await answer\(/.test(s)) throw new Error("old parts are still used");
  return s.replace(at, () => `\n${brain.trim()}\n${EXTRA}${at}`);
}
if (process.argv[2]) writeFileSync(process.argv[3], patch(readFileSync(process.argv[2], "utf8"), readFileSync(new URL("./brain.mjs", import.meta.url), "utf8")));
