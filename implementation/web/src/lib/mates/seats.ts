import type { AuthSessionView } from "@nightlifez/shared";
import { db } from "../marketplace/organisers.ts";
import { member, ordersOf, placeFor, tell, TICKET, tixOf } from "./mates.ts";
import { buyUrl, forAll, single, toBuy } from "./pair.ts";

/** The tickets of a chat. Nobody has to agree on anything here: who wants to treat somebody books, and sends the spare tickets to whom he likes. */
const say = (e: string) => new Error(e);
export interface Seats { /** I have a ticket for this night */ have: boolean; /** somebody sent me mine */ gift: { code: string; from: string } | null; /** tickets I can still send */ spare: number; people: { pid: string; name: string; has: boolean }[]; /** the first one is the main button */ buys: { label: string; url: string; total: number }[]; /** what was said before about paying */ say: string }
interface Row { user_id: string; pid: string; name: string; gender: string; ticket: boolean; st: string }
const spareOf = (l: { people: number; gone: number }[], gift: boolean) => Math.max(0, l.reduce((a, o) => a + Math.max(0, o.people - o.gone), 0) - (gift ? 0 : 1));
export async function seatsOf(z: Record<string, unknown>, me: Row, others: Row[]): Promise<Seats> {
  const pool = await db(), ev = String(z.event_id), slug = String(z.slug), l = others.filter((o) => o.st === "IN"), [tix, mine, got] = await Promise.all([tixOf(ev), ordersOf(me.user_id, ev), pool.query("SELECT g.code, p.name FROM mate_gifts g JOIN market_orders o ON o.code = g.code AND o.refund_state = 'NONE' LEFT JOIN mate_people p ON p.user_id = g.from_id WHERE g.event_id = $1 AND g.to_id = $2 ORDER BY g.at DESC LIMIT 1", [ev, me.user_id])]), g = got.rows[0], have = me.ticket, open = l.filter((o) => !o.ticket), spare = have ? spareOf(mine, Boolean(g)) : 0, buys: Seats["buys"] = [], own = have ? null : single(tix, me.gender), free = tix.length > 0 && tix.every((t) => !t.price);
  if (open.length > spare) {
    if (l.length === 1) { const o = open[0]!, b = toBuy(tix, me.gender, o.gender, have); b.forEach((x, i) => buys.push({ label: b.length > 1 ? (i ? `Ticket for ${o.name}` : "My ticket") : have ? `Book for ${o.name}` : free ? "Free passes for both" : "Book for both", url: buyUrl(slug, x), total: x.total })); }
    else { const n = open.length - spare + (have ? 0 : 1), x = forAll(tix, n); if (x) buys.push({ label: have ? (n > 1 ? `Book ${n} more` : `Book for ${open.at(-1)!.name}`) : free ? `Free passes for all ${n}` : `Book for all ${n}`, url: buyUrl(slug, x), total: x.total }); }
  }
  if (own && !buys.some((b) => b.label === "My ticket")) buys.push({ label: buys.length ? "Only mine" : "Get my ticket", url: buyUrl(slug, own), total: own.total });
  if (!have && !buys.length) buys.push({ label: "See the tickets", url: `/events/${slug}#book`, total: 0 });
  const by = String(z.pay_by ?? ""), payer = l.find((o) => o.user_id === by);
  return { have, gift: g ? { code: String(g.code), from: String(g.name ?? "a mate") } : null, spare, people: l.map((o) => ({ pid: o.pid, name: o.name, has: o.ticket })), buys, say: free || z.is_group || have ? "" : payer ? (z.pay_state === "ASK" || z.pay_from === me.user_id && !z.plan_id ? `You asked ${payer.name} to pay for both` : `${payer.name} wants to pay for both`) : by === me.user_id && z.pay_from !== me.user_id && z.pay_state === "ASK" ? `${l[0]?.name ?? "Your mate"} asks if you pay for both` : "" };
}
/** Sends one spare ticket to one person of the chat. The place stays with that person, whatever happens in the chat later. */
export async function sendSeat(s: AuthSessionView, chatId: string, pid: string): Promise<void> {
  const { p, pool } = await member(s, chatId), z = (await pool.query("SELECT z.event_id, z.title FROM mate_chats z WHERE z.id = $1 AND z.ends_at > NOW()", [chatId])).rows[0]; if (!z?.event_id) throw say("Choose an event first.");
  const o = (await pool.query(`SELECT q.user_id, q.name, q.gender, ${TICKET("u", "e")} AS ticket FROM mate_members m JOIN mate_people q ON q.user_id = m.user_id JOIN users u ON u.id = m.user_id JOIN events e ON e.id = $3 WHERE m.chat_id = $1 AND m.state = 'IN' AND q.pid = $2 AND q.user_id <> $4`, [chatId, pid, z.event_id, p.user_id])).rows[0]; if (!o) throw say("This person is not in the chat."); if (o.ticket) throw say(`${o.name} has a ticket already.`);
  const code = placeFor(await ordersOf(p.user_id, String(z.event_id)), o.gender, Boolean((await pool.query("SELECT 1 FROM mate_gifts WHERE event_id = $1 AND to_id = $2", [z.event_id, p.user_id])).rowCount)); if (!code) throw say("You have no spare ticket. Book one first.");
  if (!(await pool.query("INSERT INTO mate_gifts (code, event_id, from_id, to_id) SELECT $1,$2,$3,$4 WHERE (SELECT COUNT(*) FROM mate_gifts g WHERE g.code = $1) < (SELECT qty * admits FROM market_orders WHERE code = $1) ON CONFLICT (event_id, from_id, to_id) DO UPDATE SET code = $1, at = NOW()", [code, z.event_id, p.user_id, o.user_id])).rowCount) throw say("This ticket is gone already.");
  await pool.query("INSERT INTO mate_lines (chat_id, user_id, body, sys) VALUES ($1,$2,$3,TRUE)", [chatId, p.user_id, `sent ${o.name} a ticket 🎟️`]); await tell([String(o.user_id)], `🎟️ ${p.name} sent you a ticket`, `${z.title}. It is yours. You find it under My tickets.`, `/mates?c=${chatId}`);
}
/** Right after a payment: who has spare tickets hears that he can send them. */
export async function spareCall(phones: string[]): Promise<number> {
  const pool = await db(), l = (await pool.query(`SELECT DISTINCT ON (m.user_id, z.event_id) m.user_id, z.id, z.event_id, z.title, p.name FROM mate_members m JOIN users u ON u.id = m.user_id JOIN mate_chats z ON z.id = m.chat_id AND z.event_id IS NOT NULL AND z.ends_at > NOW() JOIN mate_members o ON o.chat_id = z.id AND o.user_id <> m.user_id AND o.state = 'IN' JOIN mate_people p ON p.user_id = o.user_id AND p.state = 'OK' JOIN users ou ON ou.id = o.user_id JOIN events e ON e.id = z.event_id WHERE u.phone = ANY($1::text[]) AND m.state = 'IN' AND NOT ${TICKET("ou", "e")} ORDER BY m.user_id, z.event_id, (z.pay_by = m.user_id) DESC NULLS LAST LIMIT 30`, [phones])).rows; let n = 0;
  for (const r of l) { if (!spareOf(await ordersOf(String(r.user_id), String(r.event_id)), false)) continue; n++; await tell([String(r.user_id)], `🎟️ Send ${r.name} the ticket`, `You have a spare one for ${r.title}. One tap in the chat.`, `/mates?c=${r.id}`); } return n;
}
