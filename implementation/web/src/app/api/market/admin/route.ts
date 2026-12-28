import { NextResponse } from "next/server";
import { gate, type Need } from "@/lib/admin/access";
import { publishOrganiserEvents, cancelOrganiserEvent } from "@/lib/marketplace/events";
import { AUTO_KEY, editAd, listAds, runAds, saveSetting, setting, stopAd } from "@/lib/marketplace/adrun";
import { callBot } from "@/lib/marketplace/bridge";
import { asRange, getAccounts, getOwnerAccounts, getSettlement, removeEntry, saveEntry } from "@/lib/marketplace/accounts";
import { HOUSE_ORG_ID } from "@/lib/marketplace/config";
import { freshLeads, leadStory, listLeads, organiserBehaviour, saveLead, saveSheet, sendToSheet, sheetState } from "@/lib/marketplace/leads";
import { asPeriod } from "@/lib/insights/service";
import { listContacts, syncContacts } from "@/lib/marketplace/contacts";
import { confirmMoney, getAdminMoney, importBankStatement, markNotReceived, markPayoutPaid, markRefundDue, markRefundPaid, preparePayouts, settleRequests, skippedOrders, syncPaidOrders } from "@/lib/marketplace/orders";
import { db, decideOrganiser, openVerification } from "@/lib/marketplace/organisers";
import { recordAuditLog } from "@/lib/authStore";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "no-store" };
const fail = (e: unknown, status = 400) => NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status, headers: no });

const VIEW: Record<string, Need> = { accounts: { on: "accounts" }, settlement: { on: ["money", "accounts"] }, contacts: { on: "customers" }, leads: { on: "organisers" }, lead: { on: "organisers" }, organiserBehaviour: { on: "organisers" } };
const w = (on: Need["on"]): Need => ({ on, level: "w" }), M = w("money"), O = w("organisers"), ADS = w("ads"), ACC = w("accounts");
/** Every change and the page it belongs to. An action that is not in this list does not exist. */
const ACT: Record<string, Need> = { decide: O, pause: O, lead: O, sheet: O, /* starts an organiser's ad, which spends money */ adStart: { boss: true }, adStop: ADS, adEdit: ADS, autoAds: { boss: true }, bank: M, money: M, payouts: M, paid: { ...M, papers: true }, refund: M, notReceived: M, payPart: M, refunded: M, draw: ACC, drawOff: ACC, cancelEvent: w("events") };
const noMoney = { totals: { sold: 0, passes: 0, toCome: 0, paidOut: 0, owes: 0 }, fees: { total: 0, gst: 0, net: 0 }, collected: 0, own: 0, adBudget: 0, asks: [], orders: [], payouts: [], names: {}, unknownCredits: [], bank: {} };

export async function GET(request: Request) {
  const url = new URL(request.url), one = url.searchParams.get("organiser"), view = url.searchParams.get("view");
  if (view && !Object.prototype.hasOwnProperty.call(VIEW, view)) return fail("Unknown page.", 404);
  const o = await gate(request, one ? { on: "organisers", papers: true } : view ? VIEW[view]! : { on: ["money", "organisers", "ads", "events"] });
  if ("response" in o) return o.response;
  const can = o.access.can, json = (v: unknown) => NextResponse.json(o.show(v), { headers: no });
  try {
    if (one) return json({ details: await openVerification(one, o.actor) });
    const org = url.searchParams.get("org"), r = asRange(url.searchParams.get("from"), url.searchParams.get("to"));
    if (view === "accounts") return json(org ? await getAccounts(org, r.from, r.to) : await getOwnerAccounts(r.from, r.to));
    if (view === "settlement") { const p = await getSettlement(null, url.searchParams.get("id") ?? ""); return p ? json(p) : fail("Settlement not found.", 404); }
    if (view === "contacts") { await syncContacts().catch((e) => console.error("[contacts]", e instanceof Error ? e.message : e)); return json({ contacts: await listContacts() }); }
    if (view === "leads") { const [leads, sheet] = await Promise.all([freshLeads(), sheetState()]); return json({ leads, sheet }); }
    if (view === "lead") return json({ story: await leadStory(url.searchParams.get("phone") ?? "") });
    if (view === "organiserBehaviour") return json(await organiserBehaviour(asPeriod(url.searchParams.get("period")), await listLeads()));
    let syncError: string | null = null;
    await syncPaidOrders().catch((e) => { syncError = e instanceof Error ? e.message : String(e); });
    if (!syncError && skippedOrders().length) syncError = skippedOrders().join(" ").slice(0, 400);
    const pool = await db();
    const [orgs, events, money, ads, autoAds, meta] = await Promise.all([
      !can.organisers && !can.money ? { rows: [] } : pool.query(`SELECT g.id, g.name, g.approval_status AS status, g.created_at, u.phone, v.contact_name, v.submitted_at, v.review_note, v.status AS details_status, COALESCE(v.payouts_paused,FALSE) AS paused, (v.organization_id IS NOT NULL) AS has_details
        FROM organizations g LEFT JOIN organiser_verifications v ON v.organization_id = g.id LEFT JOIN users u ON u.id = g.created_by WHERE g.created_by IS NOT NULL ORDER BY (v.status = 'SUBMITTED' AND g.approval_status <> 'SUSPENDED') DESC NULLS LAST, g.created_at DESC LIMIT 200`),
      !can.organisers && !can.events ? { rows: [] } : pool.query(`SELECT e.id, e.title, e.date_label, e.venue_name, e.lifecycle_status AS status, e.organization_id, (SELECT MIN(t.price_inr) FROM ticket_tiers t WHERE t.event_id = e.id) AS price_inr, (SELECT SUM(t.total_quota)::int FROM ticket_tiers t WHERE t.event_id = e.id) AS total_quota FROM events e JOIN organiser_verifications v ON v.organization_id = e.organization_id
        WHERE e.starts_at > NOW() - INTERVAL '7 days' AND e.lifecycle_status <> 'DRAFT' ORDER BY e.starts_at LIMIT 200`),
      can.money ? getAdminMoney(o.actor, o.access.papers) : noMoney,
      can.ads ? listAds(null) : [], setting(AUTO_KEY, "off"), callBot<{ connected: boolean; manage: boolean; active?: boolean; money?: number | null; error?: string }>("__ads", "adReady").catch(() => null)
    ]);
    return json({ organisers: orgs.rows, events: events.rows, ads, autoAds: autoAds === "on", meta: can.ads ? meta : null, money, syncError });
  } catch (e) { return fail(e, 500); }
}

export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as Record<string, string>, need = Object.prototype.hasOwnProperty.call(ACT, String(b?.action)) ? ACT[b.action!]! : null;
  const o = await gate(request, need ?? { boss: true });
  if ("response" in o) return o.response;
  const { actor } = o;
  try {
    switch (b.action) {
      case "decide": {
        const r = await decideOrganiser(b.id ?? "", b.decision as "APPROVE" | "REJECT" | "SUSPEND", b.note ?? "", actor);
        await publishOrganiserEvents(); invalidatePublicCatalog(); // a suspended organiser's events stop selling at once
        return NextResponse.json(r, { headers: no });
      }
      case "pause": {
        const on = b.on === "yes";
        await (await db()).query("UPDATE organiser_verifications SET payouts_paused = $2 WHERE organization_id = $1", [b.id, on]);
        await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: on ? "PAYOUTS_PAUSED" : "PAYOUTS_RESUMED", targetType: "organization", targetId: b.id ?? "" });
        return NextResponse.json({ ok: true }, { headers: no });
      }
      case "adStart": return NextResponse.json({ started: await runAds(b.id ?? "") }, { headers: no });
      case "adStop": await stopAd(null, b.id ?? "", actor); return NextResponse.json({ ok: true }, { headers: no });
      case "adEdit": await editAd(b.id ?? "", b as Record<string, unknown>, actor); return NextResponse.json({ ok: true }, { headers: no });
      case "autoAds": await saveSetting(AUTO_KEY, b.on === "yes" ? "on" : "off", actor); return NextResponse.json({ ok: true }, { headers: no });
      // money that the bank confirmed moves on by itself: open requests become settlements, paid ads start
      case "bank": { const r = await importBankStatement(b.csv ?? "", actor); await settleRequests(actor); await runAds().catch((e) => console.error("[ads]", e)); return NextResponse.json(r, { headers: no }); }
      case "money": await confirmMoney(b.code ?? "", b.reference ?? "", actor); await settleRequests(actor); await runAds().catch((e) => console.error("[ads]", e)); return NextResponse.json({ ok: true }, { headers: no });
      case "payouts": return NextResponse.json(await preparePayouts(actor), { headers: no });
      case "paid": await markPayoutPaid(b.id ?? "", b.reference ?? "", actor, b.via === "UPI" ? "UPI" : "BANK"); return NextResponse.json({ ok: true }, { headers: no });
      case "lead": await saveLead(b, actor); return NextResponse.json({ sheet: await sendToSheet() }, { headers: no });
      case "sheet": { await saveSheet(b.url ?? "", actor); const r = await sendToSheet(); if (r === "error") return fail((await sheetState()).error); return NextResponse.json({ ok: true }, { headers: no }); }
      case "refund": { const r = await markRefundDue([b.code ?? ""], b.reason ?? "", actor, b.only === "ticket"); await settleRequests(actor); return NextResponse.json(r, { headers: no }); }
      case "notReceived": await markNotReceived(b.code ?? "", actor); await settleRequests(actor); return NextResponse.json({ ok: true }, { headers: no });
      // pays the part the bank has shown; the rest comes with the next request
      case "payPart": { const r = await preparePayouts(actor, new Date(), b.org ?? "-"); if (!r.made.length) return fail("Nothing of this organiser is matched with the bank yet."); return NextResponse.json(r, { headers: no }); }
      case "draw": await saveEntry(HOUSE_ORG_ID, { ...b, kind: "DRAW", amount: Number(b.amount) }, actor); return NextResponse.json({ ok: true }, { headers: no });
      case "drawOff": await removeEntry(HOUSE_ORG_ID, b.id ?? "", actor); return NextResponse.json({ ok: true }, { headers: no });
      case "refunded": await markRefundPaid(b.code ?? "", b.reference ?? "", actor); return NextResponse.json({ ok: true }, { headers: no });
      case "cancelEvent": { const r = await cancelOrganiserEvent(b.org ?? "", b.id ?? "", b.reason ?? "", actor); invalidatePublicCatalog(); return NextResponse.json(r, { headers: no }); }
      default: return fail("Unknown action.");
    }
  } catch (e) { return fail(e); }
}
