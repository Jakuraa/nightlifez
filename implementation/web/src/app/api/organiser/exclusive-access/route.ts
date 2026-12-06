import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  createMembershipPlan,
  listOrganiserMemberships,
  manageMembershipAccessLink,
  updateMembershipByOrganiser,
  updateMembershipPlanLifecycle
} from "@/lib/communityModulesService";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:read", { organizationId });
  if (!auth.ok) return auth.response;

  const data = await listOrganiserMemberships(organizationId);
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const auth = assertAuthorized(session, "org:events:write", { organizationId });
    if (!auth.ok) return auth.response;

    const actor = {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "organiser_owner"
    };

    if (body?.linkAction) {
      const links = await manageMembershipAccessLink({
        planId: String(body.planId ?? ""),
        organizationId,
        action: body.linkAction,
        linkId: body.linkId,
        linkInput: body.linkInput,
        actor
      });
      return NextResponse.json({ links });
    }

    const plan = await createMembershipPlan(body, actor);
    return NextResponse.json({ plan }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save Exclusive Access plan" },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const actor = {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "organiser_owner"
    };

    if (body?.planId && body?.planAction) {
      const auth = assertAuthorized(session, "org:events:write", { organizationId });
      if (!auth.ok) return auth.response;
      const result = await updateMembershipPlanLifecycle({
        planId: String(body.planId),
        organizationId,
        action: body.planAction,
        actor
      });
      return NextResponse.json(result);
    }

    const perm =
      body?.action === "ACTIVATE" || body?.action === "REJECT" || body?.action === "REVOKE"
        ? "org:payments:manage"
        : "org:events:write";
    const auth = assertAuthorized(session, perm, { organizationId });
    if (!auth.ok) return auth.response;

    // Only the organiser's bank-credit confirmation can activate a paid pass (the UTR is optional).
    if (body?.action === "ACTIVATE" && body?.bankCreditConfirmed !== true) {
      return NextResponse.json(
        { error: "Confirm that the money reached your bank account before approving." },
        { status: 400 }
      );
    }
    const membership = await updateMembershipByOrganiser(body, actor);
    return NextResponse.json({ membership });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update Exclusive Access" },
      { status: 400 }
    );
  }
}
