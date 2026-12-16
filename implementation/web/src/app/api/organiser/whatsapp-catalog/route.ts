import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { listCatalogMappings, upsertCatalogMapping } from "@/lib/waCommerce/catalogMapping";

/** GET /api/organiser/whatsapp-catalog?organizationId=… — WhatsApp Catalog product -> ticket tier mappings. */
export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const organizationId = new URL(request.url).searchParams.get("organizationId") ?? "";
  const auth = assertAuthorized(session, "org:events:write", { organizationId });
  if (!auth.ok) return auth.response;
  return NextResponse.json({ mappings: await listCatalogMappings(organizationId) });
}

/** POST { organizationId, catalogId, productRetailerId, eventId, tierId, active? } — create or update one mapping. */
export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId : "";
    const auth = assertAuthorized(session, "org:events:write", { organizationId });
    if (!auth.ok) return auth.response;
    const mapping = await upsertCatalogMapping(body, session.user?.id ?? null);
    return NextResponse.json({ mapping });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save the catalog mapping" },
      { status: 400 }
    );
  }
}
