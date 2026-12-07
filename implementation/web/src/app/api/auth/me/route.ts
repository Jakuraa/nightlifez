import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { updateUserProfile } from "@/lib/authStore";
import { derivePromoterPortalAccess } from "@/lib/creatorService";
import { isNonProductionEnvironment } from "@/lib/smsProvider";

export async function GET(request: Request) {
  let session = await getSessionFromRequest(request);
  if (session.user && session.user.status === "ACTIVE" && session.user.phoneVerifiedAt) {
    const derivedOrgIds = await derivePromoterPortalAccess(session.user);
    const hasAllPromoterOrgs = derivedOrgIds.every((orgId) =>
      session.assignments.some((a) => a.role === "promoter_partner" && a.organizationId === orgId)
    );
    if (derivedOrgIds.length > 0 && !hasAllPromoterOrgs) {
      session = await getSessionFromRequest(request);
    }
  }
  return NextResponse.json({
    ...session,
    qaDirectoryAvailable: isNonProductionEnvironment()
  });
}

export async function PATCH(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const updated = await updateUserProfile(session.user.id, body);
    return NextResponse.json({ user: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Profile update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
