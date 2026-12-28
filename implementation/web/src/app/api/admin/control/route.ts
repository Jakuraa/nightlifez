import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { phoneShown } from "@/lib/admin/customers";
import { recordAuditLog } from "@/lib/authStore";
import { callBot, getShopBridge, type AnyOrder } from "@/lib/marketplace/bridge";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";

export const dynamic = "force-dynamic";
interface Requests { wants: Record<string, { wa: string; code: string }>; asks: Record<string, { key: string; area: string; date: string; qty: number }> }
interface Setting { ai: boolean; off: string[]; portalHost: string }

/** The WhatsApp assistant: is it on, what waits for the owner, how many messages, what went wrong. */
export async function GET(request: Request) {
  const a = await gate(request, { on: ["whatsapp", "events"] }); if ("response" in a) return a.response;
  try {
    const [setting, health, req, days, log, orders, items] = await Promise.all([callBot<Setting>("__asks", "setting"), callBot<{ name?: string; quality?: string }>("__ads", "waHealth").catch(() => null), callBot<Requests>("__asks", "requests"), callBot<Record<string, Record<string, number>>>("__log", "ticks"), callBot<{ t: string; kind: string; data: unknown }[]>("__log", "readLog"), getShopBridge()?.orders() ?? [], getShopBridge()?.list() ?? []]);
    const by = new Map((orders as (AnyOrder & { when?: string; place?: string; ask?: boolean; age?: number | null })[]).map((o) => [o.code, o]));
    const bookings = Object.entries(req.wants).map(([last4, w]) => { const o = by.get(w.code); return o && o.ask ? { last4, code: o.code, event: o.name, when: o.when ?? "", place: o.place ?? "", qty: o.qty, total: o.total, buyer: o.buyer, age: o.age ?? null, gender: o.gender ?? "", phone: phoneShown(w.wa), at: new Date(o.at).toISOString() } : null; }).filter(Boolean);
    const areas = Object.values(Object.values(req.asks).reduce<Record<string, { key: string; area: string; date: string; people: number }>>((m, x) => { const k = `${x.key}|${x.date}`; (m[k] ??= { key: x.key, area: x.area, date: x.date, people: 0 }).people += x.qty; return m; }, {}));
    const all = { setting, health: health?.quality ? { name: health.name ?? "", quality: health.quality } : null, bookings, areas, days: Object.entries(days).map(([day, n]) => ({ day, got: n.in ?? 0, sent: n.out ?? 0, followUps: n.follow_up ?? 0, failed: Object.entries(n).filter(([k]) => /error|failed|not_reached/i.test(k)).reduce((s, [, v]) => s + v, 0) })), problems: log.filter((l) => /error|failed|not_reached|no_token/i.test(l.kind)).slice(-20).reverse().map((l) => ({ at: l.t, kind: l.kind.replace(/_/g, " "), detail: JSON.stringify(l.data ?? "").replace(/\d{6,}/g, "…").slice(0, 160) })), events: items.filter((x) => !x.test).map((x) => ({ slug: x.slug, name: x.name, city: x.city ?? x.town ?? "Bengaluru", price: x.price, org: x.org ?? "" })) }, wa = Boolean(a.access.can.whatsapp);
    return NextResponse.json(a.show(wa ? all : { ...all, health: null, bookings: [], areas: [], days: [], problems: [] }), { headers: noStore });
  } catch (e) { console.error("[control]", e); return failed("WhatsApp could not be read. Please try again.", 503); }
}

export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as Record<string, string>, act = b?.action;
  const a = await gate(request, act === "sell" ? { on: "events", level: "w" } : act === "say" || act === "quiet" ? { on: ["customers", "whatsapp"], level: "w", phones: true } : { on: "whatsapp", level: "w" }); if ("response" in a) return a.response;
  const note = (action: string, targetType: string, targetId: string, afterJson?: Record<string, unknown>) => recordAuditLog({ actorUserId: a.actor.id, actorEmail: a.actor.email, actorRole: a.actor.role, action, targetType, targetId, ...(afterJson ? { afterJson } : {}) });
  try {
    const last = (s: string) => s.slice(-4);
    switch (b.action) {
      case "ai": { const r = await callBot<Setting>("__asks", "setting", "ai", b.on === "yes"); await note(b.on === "yes" ? "AI_ON" : "AI_OFF", "whatsapp", "assistant"); return NextResponse.json(r, { headers: noStore }); }
      case "sell": {
        if (!/^[a-z0-9-]{3,90}$/.test(b.slug ?? "")) return failed("Unknown event.");
        const r = await callBot<Setting>("__asks", "setting", "sell", { slug: b.slug, on: b.on === "yes" }); await note(b.on === "yes" ? "EVENT_ON" : "EVENT_OFF", "event", b.slug!); invalidatePublicCatalog(); return NextResponse.json(r, { headers: noStore });
      }
      case "quiet": { if (!/^\d{8,15}$/.test(b.wa ?? "")) return failed("Unknown customer."); if (!(await callBot<boolean>(b.wa!, "quiet", b.on === "yes"))) return failed("This customer has no chat yet."); await note(b.on === "yes" ? "CHAT_AI_OFF" : "CHAT_AI_ON", "customer", last(b.wa!)); return NextResponse.json({ ok: true }, { headers: noStore }); }
      case "say": { if (!/^\d{8,15}$/.test(b.wa ?? "")) return failed("Unknown customer."); const r = await callBot<{ ok?: boolean; error?: string }>(b.wa!, "ownerSay", b.text ?? ""); if (r.error) return failed(r.error); await note("CHAT_REPLY", "customer", last(b.wa!)); return NextResponse.json(r, { headers: noStore }); }
      case "booking": {
        if (!/^\d{4}$/.test(b.last4 ?? "") || !["ok", "no", "open"].includes(b.answer ?? "")) return failed("Unknown request.");
        const text = await callBot<string>("__asks", "fulfil", b.answer, b.last4, `${b.answer === "open" ? `${Number(b.cap) || 0} ` : ""}${b.place ?? ""}`.trim()); await note(`BOOKING_${b.answer!.toUpperCase()}`, "customer", b.last4!); return NextResponse.json({ text }, { headers: noStore });
      }
      case "area": { const d = Number((b.date ?? "").slice(8)); if (!d || !/^[A-Z]{2,8}$/.test(b.key ?? "")) return failed("Unknown request."); const text = await callBot<string>("__asks", "decide", b.answer === "yes", b.key, d, b.place?.trim() || undefined); await note(`AREA_${b.answer === "yes" ? "YES" : "NO"}`, "area", `${b.key} ${b.date}`); return NextResponse.json({ text }, { headers: noStore }); }
      default: return failed("Unknown action.");
    }
  } catch (e) { return failed(e); }
}
