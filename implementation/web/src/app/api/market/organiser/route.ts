import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { asPeriod, getEventViews, getInsights } from "@/lib/insights/service";
import { readCross, readFilter } from "@/lib/insights/dims";
import { buyersHost } from "@/lib/marketplace/bridge";
import { addGuest, checkIn, getDoor, importGuests, removeGuest, undoCheckIn } from "@/lib/marketplace/door";
import { getSales } from "@/lib/insights/sales";
import { listAds, orderAd, stopAd } from "@/lib/marketplace/adrun";
import { asRange, COSTS, getAccounts, getSettlement, INCOMES, removeEntry, saveEntry } from "@/lib/marketplace/accounts";
import { HOUSE_ORG_ID, TERMS_VERSION } from "@/lib/marketplace/config";
import { decideAsks, listAsks } from "@/lib/marketplace/requests";
import { decideReserve, listReservations } from "@/lib/marketplace/reserve";
import { ring } from "@/lib/marketplace/bell";
import { reachBase } from "@/lib/marketplace/reach";
import { getSettings, saveSettings } from "@/lib/marketplace/settings";
import { savePhotosLink, cancelOrganiserEvent, EVENT_CATEGORIES, EVENT_CITIES, listCodes, listOrganiserEvents, pauseOrganiserEvent, removeCode, saveCode, saveOrganiserEvent } from "@/lib/marketplace/events";
import { CHANNELS, customerSummary, getTags, linkNames, listSources, makeLink, paidPromoter, removeLink, saveTags, setSpend } from "@/lib/marketplace/links";
import { askForMoney, getStatement, organiserBalance, syncPaidOrders, syncSoon } from "@/lib/marketplace/orders";
import { checkBrandName, db, saveContact, saveFile, saveUpi, submitVerification, type Actor } from "@/lib/marketplace/organisers";
import { noteStep } from "@/lib/marketplace/leads";
import { guardSave, unreadCount } from "@/lib/marketplace/reports";
import { listTeam, markSeen, pickSeat, removeMember, saveMember, seatsOf, teamHistory, type Power, type Seat } from "@/lib/marketplace/team";
import { createOrganization } from "@/lib/operationsStore";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";
import { checkSharedRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "no-store" };
const ok = (x: unknown) => NextResponse.json(x, { headers: no });
class Closed extends Error {}
const fail = (e: unknown, status = 400) => {
  const text = e instanceof Error ? e.message : String(e);
  // a database or network fault is written to the log, never shown
  if (e instanceof Error && (e as { code?: string }).code && !(e instanceof Closed)) { console.error("[organiser]", e); return NextResponse.json({ error: "Something went wrong. Please try again in a minute." }, { status: 500, headers: no }); }
  return NextResponse.json({ error: text }, { status: e instanceof Closed ? 403 : status, headers: no });
};
const need = (seat: Seat | null, p: Power): Seat => { if (!seat) throw new Closed("Please create your organiser account first."); if (!seat.powers.includes(p)) throw new Closed("The organiser has not opened this for you."); return seat; };

const PAGES: Record<string, string> = { home: "Home", events: "Events", door: "Door", numbers: "Analytics", ads: "Ads and links", money: "Money", team: "Team", account: "Settings", help: "Help" };
/** The names the owner reads. The door scanner is left out: it would fill the list on every event night. */
/** What the listing guard reads: everything the public can see later. */
const GUARDED = new Set(["start", "event", "settings", "code", "ad", "link"]);
const DID: Record<string, string> = { start: "Create brand", verify: "Send details", contact: "Change contact", upi: "Change UPI ID", book: "Add own cost or income", event: "Save event", pause: "Pause or resume event", cancel: "Cancel event", talkOff: "Hide a comment", guest: "Add guest", link: "Make tracking link", tags: "Save ad pixels", code: "Make discount code", ad: "Order an ad", askMoney: "Request money", terms: "Accept terms", member: "Add team member", settings: "Save settings", guests: "Paste guest list", asks: "Answer guest requests", reserve: "Answer reservations", photos: "Send photos", promoterPaid: "Pay promoter" };

/** ?view=home (default) | door | insights | ads | money | team. Each view needs its own power. &org= for people who work for more than one organiser. */
export async function GET(request: Request) {
  const s = await getSessionFromRequest(request);
  if (!s.user || s.user.status === "SUSPENDED") return fail("Please log in.", 401);
  try {
    const q = new URL(request.url).searchParams, view = q.get("view") ?? "home", seats = await seatsOf(s), seat = pickSeat(seats, q.get("org")), host = buyersHost(request.headers.get("x-forwarded-host") || request.headers.get("host"));
    if (seat && seat.role !== "OWNER") await markSeen(seat.orgId, s.user.id);
    const sync = () => (q.get("fresh") === "1" ? syncPaidOrders() : syncSoon()).catch((e) => console.error("[market] sync", e instanceof Error ? e.message : e)); // never blocks the page
    if (view === "home") {
      const base = { phone: s.user.phone ?? null, categories: EVENT_CATEGORIES, cities: EVENT_CITIES, channels: CHANNELS, seats: seats.map(({ orgId, name, role }) => ({ orgId, name, role })) };
      if (!seat) return ok({ ...base, organiser: null });
      await sync();
      const pool = await db(), may = (p: Power) => seat.powers.includes(p);
      const [v, events, money, settings, answers, reach] = await Promise.all([
        pool.query("SELECT status, contact_name, contact_phone, address, social_link, gstin, pan_last4, account_last4, upi_shown, review_note, payouts_paused, COALESCE((SELECT t.version FROM organiser_terms t WHERE t.organization_id = organiser_verifications.organization_id), agreed_terms_version) AS terms FROM organiser_verifications WHERE organization_id = $1", [seat.orgId]),
        listOrganiserEvents(seat.orgId), may("money") ? getStatement(seat.orgId) : null, getSettings(seat.orgId), unreadCount(s.user.id), reachBase()
      ]);
      const views = may("insights") ? await getEventViews(events.map((e) => e.slug), host).catch(() => ({} as Awaited<ReturnType<typeof getEventViews>>)) : {};
      const d = v.rows[0] ?? null, details = !d ? null : may("owner") ? d : { status: d.status, payouts_paused: d.payouts_paused };
      // The organiser sees his own ticket money. Our fee is between the buyer and us, and buyers' phone numbers stay with us.
      return ok({ ...base, organiser: { id: seat.orgId, name: seat.name, status: seat.status, role: seat.role, powers: seat.powers, details, ...(d && may("owner") && d.terms !== TERMS_VERSION ? { newTerms: true } : {}) },
        events: events.map((e) => ({ ...e, money: may("money") || may("events") ? e.money : null, views: views[e.slug] ?? { views: 0, visitors: 0, form: 0 } })), ...(money ? { money } : {}), settings, answers, reach });
    }
    if (view === "door") { const x = need(seat, "door"); if (q.get("fresh") === "1") await sync(); return ok(await getDoor(x.orgId, q.get("event") ?? "")); }
    if (view === "insights") {
      const x = need(seat, "insights"), only = q.get("event"), all = await listOrganiserEvents(x.orgId), mine = only ? all.filter((e) => e.id === only) : all;
      const [d, customers] = await Promise.all([getInsights(asPeriod(q.get("period")), host, Date.now(), { oid: x.orgId, slugs: new Set(mine.map((e) => e.slug)), links: await linkNames(x.orgId) }, readFilter(q), readCross(q)), customerSummary(x.orgId)]);
      return ok({ ...d, visitors: d.visitors.slice(0, 60).map((r) => ({ ...r, id: "", name: "" })), notes: [], customers });
    }
    if (view === "intel") { const x = need(seat, "insights"); need(seat, "money"); await sync(); const { getView } = await import("@/lib/intel/engine"); return ok(await getView(x.orgId, q.get("fresh") === "1" && x.role === "OWNER")); }
    if (view === "advisor") {
      const x = need(seat, "insights"); need(seat, "money"); const { orgAdvisor } = await import("@/lib/intel/advisor"); return ok(await orgAdvisor(x.orgId, host, await linkNames(x.orgId)));
    }
    if (view === "sales") { const x = need(seat, "insights"), n = Number(q.get("days")); await sync(); return ok(await getSales(x.orgId, q.get("event") || null, [7, 30, 90].includes(n) ? n : 30)); }
    if (view === "accounts") { const x = need(seat, "money"), r = asRange(q.get("from"), q.get("to")); await sync(); return ok({ ...(await getAccounts(x.orgId, r.from, r.to)), costKinds: COSTS, incomeKinds: INCOMES }); }
    if (view === "settlement") { const x = need(seat, "money"), r = await getSettlement(x.orgId, q.get("id") ?? ""); return r ? ok(r) : fail("Settlement not found.", 404); }
    if (view === "asks") { const x = need(seat, "events"); return ok({ asks: await listAsks(x.orgId, q.get("event") || null) }); }
    if (view === "reserve") { const x = need(seat, "events"); return ok({ reservations: await listReservations(x.orgId, q.get("event") || null) }); }
    if (view === "talk") { const x = need(seat, "events"), { orgTalk } = await import("@/lib/mates/social"); return ok({ talk: (await orgTalk(x.orgId, q.get("event") ?? ""))[q.get("event") ?? ""] ?? null }); }
    if (view === "codes") { const x = need(seat, "events"); return ok({ codes: await listCodes(x.orgId, q.get("event") ?? "") }); }
    if (view === "ads") { const x = need(seat, "ads"); await sync(); const [sources, tags, ads, b] = await Promise.all([listSources(x.orgId, host), getTags(x.orgId), listAds(x.orgId), organiserBalance(x.orgId)]); return ok({ sources, tags, ads: ads.map(({ organiser: _o, ...a }) => { void _o; return a; }), fromSales: x.powers.includes("money") ? b.sure : 0 }); }
    if (view === "team") { const x = need(seat, "owner"); const [team, history] = await Promise.all([listTeam(x.orgId), teamHistory(x.orgId)]); return ok({ team, history }); }
    return fail("Unknown view.", 404);
  } catch (e) { return fail(e, 500); }
}

export async function POST(request: Request) {
  const s = await getSessionFromRequest(request);
  if (!s.user || s.user.status === "SUSPENDED") return fail("Please log in.", 401);
  // the door scans fast; everything else is slow work by hand
  if (!(await checkSharedRateLimit(`market-org:${s.user.id}`, 150, 60_000))) return fail("Too many tries. Please wait a minute.", 429);
  const actor: Actor = { id: s.user.id, email: s.user.email, role: s.roles[0] ?? "organiser_owner" };
  // what organisers do and where they get stuck, for the owner of NIGHTLIFEZ. His own steps are not counted
  const user = s.user.id, watch = !s.roles.includes("platform_super_admin"), step = { org: null as string | null, name: "" };
  const note = async (kind: "open" | "did" | "error", what: string) => { if (watch) await noteStep(step.org, user, kind, what); };
  const run = async (): Promise<Response> => {
    const type = request.headers.get("content-type") ?? "", seats = await seatsOf(s), org = new URL(request.url).searchParams.get("org"), seat = pickSeat(seats, org); step.org = seat?.orgId ?? null;
    if (type.startsWith("multipart/form-data")) {
      const f = await request.formData(), file = f.get("file"), kind = f.get("kind") === "ID" ? "ID" : "EVENT", x = need(seat, kind === "ID" ? "owner" : "events"); step.name = kind === "ID" ? "Add ID photo" : "Add event photo";
      if (!(file instanceof File)) return fail("Please choose a photo.");
      if (file.size > 3 * 1024 * 1024) return fail("This photo is too big. Please use one below 3 MB.");
      return ok({ id: await saveFile(x.orgId, kind, Buffer.from(await file.arrayBuffer()), actor) });
    }
    const b = (await request.json()) as Record<string, unknown>, event = String(b.eventId ?? "");
    if (b.action === "seen") { const t = PAGES[String(b.tab ?? "")]; if (t) await note("open", t); return ok({ ok: true }); }
    step.name = b.action === "event" && (b.event as { publish?: unknown } | undefined)?.publish ? "Publish event" : DID[String(b.action)] ?? "";
    // nothing an organiser writes is saved before it was read by the guard; a direct offer of something forbidden stops here
    if (GUARDED.has(String(b.action))) await guardSave({ orgId: seat?.orgId ?? null, org: seat?.name ?? String(b.name ?? "").slice(0, 60), userId: user, phone: s.user!.phone ?? null, what: DID[String(b.action)] ?? "New organiser", title: String((b.event as { title?: unknown } | undefined)?.title ?? b.name ?? ""), data: b });
    if (b.action === "start") {
      if (seats.some((x) => x.role === "OWNER")) return fail("You already have an organiser account.");
      const name = String(b.name ?? "").trim();
      if (name.length < 3 || name.length > 60) return fail("Please type your brand name.");
      await checkBrandName(name);
      const o = await createOrganization({ name, legalName: name, contactEmail: actor.email ?? `${actor.id}@organiser.nightlifez.com`, citySlug: "bengaluru" }, actor);
      step.org = o.id; await ring(HOUSE_ORG_ID, "organiser", `👋 New organiser: ${name}`, "Call them today. A call brings them on board fastest.", "/admin#organisers", `org:${o.id}`); return ok({ ok: true, id: o.id });
    }
    const who = async (x: Seat) => ({ ...actor, name: x.role === "OWNER" ? "Owner" : (await listTeam(x.orgId)).find((t) => t.phone === s.user!.phone)?.name ?? "Team" });
    switch (b.action) {
      case "verify": { const x = need(seat, "owner"), r = await submitVerification(x.orgId, b.details, actor); await ring(HOUSE_ORG_ID, "organiser", `📄 ${x.name} sent the papers`, "Please check them. They cannot sell before you approve them.", "/admin#organisers"); return ok(r); }
      case "contact": await saveContact(need(seat, "owner").orgId, (b.details ?? {}) as Record<string, unknown>, actor); return ok({ ok: true });
      case "upi": await saveUpi(need(seat, "owner").orgId, b.upiId, actor); return ok({ ok: true });
      case "book": await saveEntry(need(seat, "money").orgId, b, actor); return ok({ ok: true });
      case "bookOff": await removeEntry(need(seat, "money").orgId, String(b.id ?? ""), actor); return ok({ ok: true });
      case "settings": await saveSettings(need(seat, "owner").orgId, b.settings, actor, b.everywhere === true); invalidatePublicCatalog(); return ok({ ok: true });
      case "guests": return ok({ added: await importGuests(need(seat, "events").orgId, event, b.text, actor) });
      case "asks": return ok({ done: await decideAsks(need(seat, "events").orgId, (Array.isArray(b.ids) ? b.ids : []).map(String), b.yes === true, actor) });
      case "reserve": return ok(await decideReserve(need(seat, "events").orgId, String(b.id ?? ""), b.yes === true, String(b.reason ?? ""), actor));
      case "photos": await savePhotosLink(need(seat, "events").orgId, event, b.link); invalidatePublicCatalog(); return ok({ ok: true });
      case "promoterPaid": await paidPromoter(need(seat, "ads").orgId, String(b.code ?? ""), b.amount, actor); return ok({ ok: true });
      case "event": { const e = (b.event ?? {}) as { publish?: boolean; extras?: { phone?: string } }; if (e.publish && !e.extras?.phone) return fail("Please add a phone number buyers can call. New buyers trust an event more when somebody answers.");
        const r = await saveOrganiserEvent(need(seat, "events").orgId, b.event, actor); invalidatePublicCatalog(); return ok(r); }
      case "pause": { const r = await pauseOrganiserEvent(need(seat, "events").orgId, String(b.id ?? ""), b.on === true, actor); invalidatePublicCatalog(); return ok(r); }
      // a cancelled event costs money, so only the owner can do it
      case "cancel": { const r = await cancelOrganiserEvent(need(seat, "owner").orgId, String(b.id ?? ""), String(b.reason ?? ""), actor); invalidatePublicCatalog(); return ok(r); }
      case "checkin": { const x = need(seat, "door"); let r = await checkIn(x.orgId, event, String(b.code ?? ""), b.people == null ? null : Number(b.people), await who(x));
        if (!r.ok && r.reason === "unknown") { await syncPaidOrders().catch(() => 0); r = await checkIn(x.orgId, event, String(b.code ?? ""), b.people == null ? null : Number(b.people), await who(x)); } // paid a moment ago
        return ok(r); }
      case "undo": { const x = need(seat, "door"); await undoCheckIn(x.orgId, event, String(b.ref ?? ""), await who(x)); return ok({ ok: true }); }
      case "talkOff": { const { orgHideNote } = await import("@/lib/mates/social"); await orgHideNote(need(seat, "events").orgId, Number(b.id) || 0); return ok({ ok: true }); }
      case "guest": await addGuest(need(seat, "events").orgId, event, b, actor); return ok({ ok: true });
      case "guestOff": await removeGuest(need(seat, "events").orgId, event, String(b.id ?? "")); return ok({ ok: true });
      case "link": return ok(await makeLink(need(seat, "ads").orgId, b, actor));
      case "spend": await setSpend(need(seat, "ads").orgId, String(b.code ?? ""), b.spend); return ok({ ok: true });
      case "linkOff": await removeLink(need(seat, "ads").orgId, String(b.code ?? "")); return ok({ ok: true });
      case "tags": { const r = await saveTags(need(seat, "ads").orgId, b, actor); invalidatePublicCatalog(); return ok(r); }
      case "code": await saveCode(need(seat, "events").orgId, event, b, actor); invalidatePublicCatalog(); return ok({ ok: true });
      case "codeOff": await removeCode(need(seat, "events").orgId, String(b.id ?? "")); invalidatePublicCatalog(); return ok({ ok: true });
      // spending ticket money needs the owner; an ad paid by UPI is paid by whoever orders it
      case "ad": return ok(await orderAd(need(seat, b.payBy === "SALES" ? "owner" : "ads").orgId, b, actor));
      case "adStop": await stopAd(need(seat, "ads").orgId, String(b.id ?? ""), actor); return ok({ ok: true });
      // what it may do with his ads and his money is the owner's choice alone
      case "intelPlan": { const x = need(seat, "owner"), { savePlan, think } = await import("@/lib/intel/engine"); await savePlan(x.orgId, (b.plan ?? {}) as Record<string, unknown>, actor); await think(x.orgId); return ok({ ok: true }); }
      case "intelMove": { const x = need(seat, "owner"), { answerMove } = await import("@/lib/intel/engine"); await answerMove(x.orgId, String(b.id ?? ""), String(b.what ?? ""), actor); return ok({ ok: true }); }
      case "askMoney": await syncPaidOrders().catch(() => 0); return ok(await askForMoney(need(seat, "owner").orgId, actor));
      case "terms": await (await db()).query("INSERT INTO organiser_terms (organization_id, version, agreed_by) VALUES ($1,$2,$3) ON CONFLICT (organization_id) DO UPDATE SET version = $2, agreed_by = $3, agreed_at = NOW()", [need(seat, "owner").orgId, TERMS_VERSION, actor.id]); return ok({ ok: true });
      case "member": await saveMember(need(seat, "owner").orgId, b, actor); return ok({ ok: true });
      case "memberOff": await removeMember(need(seat, "owner").orgId, String(b.id ?? ""), actor); return ok({ ok: true });
      default: return fail("Unknown action.");
    }
  };
  try { const r = await run(); if (step.name) await (r.ok ? note("did", step.name) : note("error", `${step.name}: ${((await r.clone().json().catch(() => ({}))) as { error?: string }).error ?? "error"}`)); return r; }
  catch (e) { const r = fail(e); if (step.name) await note("error", `${step.name}: ${((await r.clone().json()) as { error: string }).error}`); return r; }
}
