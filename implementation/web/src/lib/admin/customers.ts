import { callBot, getShopBridge, type AnyOrder } from "../marketplace/bridge.ts";

interface Lead { wa: string; first: number; lastAt: number; stage: string; name?: string; last?: string; n?: number; ad?: string; area?: string; note?: string }
type Full = AnyOrder & { tel?: string; when?: string; place?: string; ask?: boolean; pass?: string };
export type Stage = "Paid" | "Payment sent" | "Filled the form" | "Chatting" | "Quiet";
export interface Customer { id: string; phone: string; name: string; stage: Stage; city: string; from: string; last: string; lastAt: string; firstAt: string; messages: number; orders: number; paid: number; spent: number; note: string; chat: boolean }
export interface OrderRow { code: string; event: string; slug: string; when: string; place: string; qty: number; total: number; status: string; buyer: string; age: number | null; gender: string; phone: string; at: string; paidAt: string | null; from: string; pass: string; test: boolean }

export const phoneShown = (w: string) => (w.length === 12 && w.startsWith("91") ? `+91 ${w.slice(2, 7)} ${w.slice(7)}` : w ? `+${w}` : "");
const DAY = 864e5;
/** Everyone who wrote to us or filled the booking form, once per phone number. */
export async function getCustomers(now = Date.now()): Promise<{ customers: Customer[]; orders: OrderRow[] }> {
  const [leads, all] = await Promise.all([callBot<Lead[]>("__leads", "leads"), getShopBridge()?.orders() ?? []]);
  const orders = all as Full[], by = new Map<string, Full[]>(), known = new Map(leads.map((l) => [l.wa, l]));
  for (const o of orders) { const w = o.wa ?? o.tel; if (w && !o.test) by.set(w, [...(by.get(w) ?? []), o]); }
  const customers = [...new Set([...known.keys(), ...by.keys()])].map((wa): Customer => {
    const l = known.get(wa), os = by.get(wa) ?? [], paid = os.filter((o) => o.status === "paid"), last = Math.max((l?.lastAt ?? 0) * 1000, ...os.map((o) => o.at)), chat = Boolean(l && !/^Filled the website form, not in WhatsApp/.test(l.note ?? "")) || os.some((o) => o.wa);
    const stage: Stage = paid.length || l?.stage === "Paid" ? "Paid" : os.some((o) => o.status === "payment sent") || /payment/i.test(l?.stage ?? "") ? "Payment sent" : os.length ? "Filled the form" : now - last < 2 * DAY ? "Chatting" : "Quiet";
    return { id: wa, phone: phoneShown(wa), name: l?.name || os[0]?.buyer || "No name yet", stage, city: l?.area ?? "", from: l?.ad || os.find((o) => o.src)?.src || "", last: l?.last ?? "", lastAt: new Date(last).toISOString(), firstAt: new Date(Math.min(...[l ? l.first * 1000 : Infinity, ...os.map((o) => o.at)])).toISOString(), messages: l?.n ?? 0, orders: os.length, paid: paid.length, spent: paid.reduce((a, o) => a + o.total, 0), note: l?.note ?? "", chat };
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return { customers, orders: orders.map((o) => ({ code: o.code, event: o.name, slug: o.slug, when: o.when ?? "", place: o.place ?? "", qty: o.qty, total: o.total, status: o.status, buyer: o.buyer, age: o.age ?? null, gender: o.gender ?? "", phone: phoneShown(o.wa ?? o.tel ?? ""), at: new Date(o.at).toISOString(), paidAt: o.paidAt ? new Date(o.paidAt).toISOString() : null, from: o.src ?? "", pass: o.pass ?? "", test: Boolean(o.test) })) };
}
