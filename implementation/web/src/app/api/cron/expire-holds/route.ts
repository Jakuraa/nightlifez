import { NextResponse } from "next/server";
import { ensureSchemaBootstrapped } from "@/lib/bootstrapDb";
import { getPool } from "@/lib/db";
import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { runHoldExpirySweep } from "@/lib/holdExpiry";
import { runCommerceSweep } from "@/lib/waCommerce/service";
import { isMarketplaceMode } from "@/lib/marketplace/config";
import { runPassDeliverySweep } from "@/lib/passDeliveryService";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/cron/expire-holds — Vercel Cron, every 5 minutes (vercel.json).
 * Releases unpaid holds whose time ran out and returns their stock. This used to run on
 * every checkout/quote/bookings poll; those reads are now write-free. Reservations still
 * sweep first, so stock is correct even if this job is late or not running.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  }
  const started = performance.now();
  const pool = getPool();
  if (pool) await ensureSchemaBootstrapped(pool); // the very first request may be this one
  const released = await runHoldExpirySweep();
  // WhatsApp checkout safety net (no-op while WHATSAPP_COMMERCE_AUTOMATION_ENABLED is off).
  const whatsappCheckout = await runCommerceSweep().catch((err) => {
    console.error("[wa-checkout] sweep failed", err instanceof Error ? err.message : err);
    return null;
  });
  // Abandoned WhatsApp sends are settled and due PDF passes retried, so none waits forever.
  const passDelivery = await runPassDeliverySweep().catch((err) => {
    console.error("[pass-delivery] sweep failed", err instanceof Error ? err.message : err);
    return null;
  });
  const market = isMarketplaceMode()
    ? await (async () => {
        const [{ syncPaidOrders }, { publishOrganiserEvents }, { syncHouseCatalogue, tidyPastEvents }, { invalidateCounts, invalidatePublicCatalog, warmPublicCatalog }] = await Promise.all([
          import("@/lib/marketplace/orders"), import("@/lib/marketplace/events"), import("@/lib/marketplace/house"), import("@/lib/publicCatalog")]);
        const { readAds, runAds } = await import("@/lib/marketplace/adrun");
        const ads = await (async () => ({ started: await runAds(), read: await readAds() }))().catch((e) => { console.error("[ads] sweep", e instanceof Error ? e.message : e); return null; });
        const r = { ads, orders: await syncPaidOrders(), organiserEvents: await publishOrganiserEvents(), own: await syncHouseCatalogue(), contacts: await (await import("@/lib/marketplace/contacts")).syncContacts().catch((e) => { console.error("[contacts]", e instanceof Error ? e.message : e); return null; }), tidy: await tidyPastEvents().catch((e) => { console.error("[tidy]", e instanceof Error ? e.message : e); return null; }) };
        const goals = await (await import("@/lib/marketplace/events")).checkGoals((await import("@/lib/marketplace/orders")).tellOrganiser).catch((e) => { console.error("[goals]", e instanceof Error ? e.message : e); return null; });
        if (goals) console.info(JSON.stringify({ event: "cron.goals", goals }));
        const leads = await (await import("@/lib/marketplace/leads")).leadSweep().catch((e) => { console.error("[leads]", e instanceof Error ? e.message : e); return null; }); // after the contacts, so new numbers go along
        console.info(JSON.stringify({ event: "cron.organiser_leads", leads }));
        await (await import("@/lib/marketplace/reports")).importNotes().catch((e) => console.error("[notes]", e instanceof Error ? e.message : e));
        const intel = await (await import("@/lib/intel/engine")).intelSweep().catch((e) => { console.error("[intel]", e instanceof Error ? e.message : e); return null; }); if (intel) console.info(JSON.stringify({ event: "cron.intel", ...intel }));
        const advisor = intel?.owner ? await (await import("@/lib/intel/advisor")).advisorSweep().catch((e) => { console.error("[advisor]", e instanceof Error ? e.message : e); return null; }) : null, google = await (await import("@/lib/admin/google")).tellSales().catch((e) => { console.error("[google]", e instanceof Error ? e.message : e); return 0; }); if (advisor || google) console.info(JSON.stringify({ event: "cron.advisor", advisor, google }));
        const clean = await (await import("@/lib/admin/neon")).cleanSweep().catch((e) => { console.error("[neon]", e instanceof Error ? e.message : e); return null; }); if (clean) console.info(JSON.stringify({ event: "cron.clean", ...clean }));
        const casts = await (async () => { const c = await import("@/lib/marketplace/casts"); return { invites: await c.inviteSweep(), sent: await c.runCasts() }; })().catch((e) => { console.error("[casts]", e instanceof Error ? e.message : e); return null; }); console.info(JSON.stringify({ event: "cron.casts", casts }));
        const mates = await (await import("@/lib/mates/mates")).mateSweep().catch((e) => { console.error("[mates]", e instanceof Error ? e.message : e); return null; }), waits = await (await import("@/lib/marketplace/waits")).tellWaiting().catch((e) => { console.error("[waits]", e instanceof Error ? e.message : e); return null; }); console.info(JSON.stringify({ event: "cron.mates", mates, waits }));
        if (r.orders) invalidateCounts();
        if (!r.own.changed && !r.orders) return { ...r, pages: 0 };
        invalidatePublicCatalog();
        return { ...r, pages: await warmPublicCatalog().catch(() => -1) };
      })().catch((err) => {
        console.error("[market] sweep failed", err instanceof Error ? err.message : err);
        return null;
      })
    : undefined;
  const ms = Math.round(performance.now() - started);
  console.info(JSON.stringify({ event: "cron.expire_holds", ...released, passDelivery, whatsappCheckout, market, ms }));
  return NextResponse.json({ ok: true, released, passDelivery, whatsappCheckout, market, ms }, { headers: { ...NO_STORE, "Server-Timing": `sweep;dur=${ms}` } });
}
