import { NextResponse } from "next/server";
import type { AuthSessionView } from "@nightlifez/shared";
import { getSessionFromRequest } from "@/lib/authStore";
import { getEventViews } from "@/lib/insights/service";
import { cancelOrganiserEvent, EVENT_CATEGORIES, EVENT_CITIES, listOrganiserEvents, saveOrganiserEvent } from "@/lib/marketplace/events";
import { getStatement, syncPaidOrders } from "@/lib/marketplace/orders";
import { db, saveFile, submitVerification, type Actor } from "@/lib/marketplace/organisers";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";
import { checkSharedRateLimit } from "@/lib/rateLimit";
import { createOrganization } from "@/lib/operationsStore";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "no-store" };
const fail = (e: unknown, status = 400) => NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status, headers: no });
const ownOrg = (s: AuthSessionView): string | null => s.assignments.find((a) => ["organiser_owner", "organiser_admin"].includes(a.role) && a.organizationId && !a.eventId)?.organizationId ?? null;

export async function GET(request: Request) {
  const s = await getSessionFromRequest(request);
  if (!s.user || s.user.status === "SUSPENDED") return fail("Please log in.", 401);
  try {
    const orgId = ownOrg(s), base = { phone: s.user.phone ?? null, categories: EVENT_CATEGORIES, cities: EVENT_CITIES };
    if (!orgId) return NextResponse.json({ ...base, organiser: null }, { headers: no });
    await syncPaidOrders().catch((e) => console.error("[market] sync", e instanceof Error ? e.message : e)); // never blocks the page
    const pool = await db();
    const [org, v, events, money] = await Promise.all([
      pool.query("SELECT id, name, approval_status FROM organizations WHERE id = $1", [orgId]),
      pool.query("SELECT status, contact_name, contact_phone, address, social_link, gstin, pan_last4, account_last4, review_note, payouts_paused FROM organiser_verifications WHERE organization_id = $1", [orgId]),
      listOrganiserEvents(orgId), getStatement(orgId)
    ]);
    const views = await getEventViews(events.map((e) => e.slug), request.headers.get("x-forwarded-host") || request.headers.get("host")).catch(() => ({} as Awaited<ReturnType<typeof getEventViews>>));
    // The organiser sees his own ticket money. Our fee is between the buyer and us, and buyers' phone numbers stay with us.
    return NextResponse.json({ ...base, organiser: { id: orgId, name: org.rows[0].name, status: org.rows[0].approval_status, details: v.rows[0] ?? null }, events: events.map((e) => ({ ...e, views: views[e.slug] ?? { views: 0, visitors: 0, form: 0 } })), money }, { headers: no });
  } catch (e) { return fail(e, 500); }
}

export async function POST(request: Request) {
  const s = await getSessionFromRequest(request);
  if (!s.user || s.user.status === "SUSPENDED") return fail("Please log in.", 401);
  if (!(await checkSharedRateLimit(`market-org:${s.user.id}`, 40, 60_000))) return fail("Too many tries. Please wait a minute.", 429);
  const actor: Actor = { id: s.user.id, email: s.user.email, role: s.roles[0] ?? "organiser_owner" };
  try {
    const type = request.headers.get("content-type") ?? "", orgId = ownOrg(s);
    if (type.startsWith("multipart/form-data")) {
      if (!orgId) return fail("Please type your brand name first.", 403);
      const f = await request.formData(), file = f.get("file");
      if (!(file instanceof File)) return fail("Please choose a photo.");
      if (file.size > 3 * 1024 * 1024) return fail("This photo is too big. Please use one below 3 MB.");
      return NextResponse.json({ id: await saveFile(orgId, f.get("kind") === "ID" ? "ID" : "EVENT", Buffer.from(await file.arrayBuffer()), actor) }, { headers: no });
    }
    const b = (await request.json()) as Record<string, unknown>;
    if (b.action === "start") {
      if (orgId) return fail("You already have an organiser account.");
      const name = String(b.name ?? "").trim();
      if (name.length < 3) return fail("Please type your brand name.");
      const org = await createOrganization({ name, legalName: name, contactEmail: s.user.email ?? `${s.user.id}@organiser.nightlifez.com`, citySlug: "bengaluru" }, actor);
      return NextResponse.json({ ok: true, id: org.id }, { headers: no });
    }
    if (!orgId) return fail("Please create your organiser account first.", 403);
    if (b.action === "verify") return NextResponse.json(await submitVerification(orgId, b.details, actor), { headers: no });
    if (b.action === "event") { const r = await saveOrganiserEvent(orgId, b.event, actor); invalidatePublicCatalog(); return NextResponse.json(r, { headers: no }); }
    if (b.action === "cancel") { const r = await cancelOrganiserEvent(orgId, String(b.id ?? ""), String(b.reason ?? ""), actor); invalidatePublicCatalog(); return NextResponse.json(r, { headers: no }); }
    return fail("Unknown action.");
  } catch (e) { return fail(e); }
}
