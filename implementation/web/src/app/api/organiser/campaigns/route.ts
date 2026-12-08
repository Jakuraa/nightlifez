import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { syncCreatorCampaignOffers } from "@/lib/creatorProgramService";
import { getPool } from "@/lib/db";
import {
  createCampaignAsset,
  createReferralLink,
  listOrganiserPromoters,
  upsertCampaign
} from "@/lib/growthEngineService";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  const eventId = searchParams.get("eventId")?.trim() || undefined;
  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:campaigns:read", { organizationId, eventId });
  if (!auth.ok) return auth.response;

  const data = await listOrganiserPromoters(organizationId, eventId);
  return NextResponse.json({
    campaigns: data.campaigns,
    links: data.links,
    assets: data.assets
  });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:campaigns:write", { organizationId });
    if (!auth.ok) return auth.response;

    const action = typeof body?.action === "string" ? body.action : "UPSERT_CAMPAIGN";
    const actor = {
      id: session.user.id,
      email: session.user.email,
      role: session.roles[0] ?? "organiser_owner"
    };

    if (action === "CREATE_LINK") {
      const link = await createReferralLink(body, actor);
      return NextResponse.json({ link }, { status: 201 });
    }
    if (action === "CREATE_ASSET") {
      const asset = await createCampaignAsset(body, actor);
      return NextResponse.json({ asset }, { status: 201 });
    }

    const campaign = await upsertCampaign(body, actor);
    // R2.5: keep every creator's code in step with the campaign's discount, dates and status.
    if (getPool()) await syncCreatorCampaignOffers(organizationId, campaign.id);
    return NextResponse.json({ campaign }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not process campaign action" },
      { status: 400 }
    );
  }
}
