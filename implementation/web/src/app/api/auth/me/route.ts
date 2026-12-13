import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { updateUserProfile } from "@/lib/authStore";
import { derivePromoterPortalAccess } from "@/lib/creatorService";
import { isNonProductionEnvironment } from "@/lib/smsProvider";
import { shouldUseSecureCookie } from "@/lib/runtimeEnv";
import { clearSignedInHint, cookieStringHasHint, setSignedInHint } from "@/lib/signedInHint";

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
  const res = NextResponse.json(
    {
      ...session,
      qaDirectoryAvailable: isNonProductionEnvironment()
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
  // Keep the browser's "signed in" hint in step with the real session (it only lets anonymous
  // browsers skip this call; it never authorises anything).
  const hinted = cookieStringHasHint(request.headers.get("cookie"));
  if (session.user && !hinted) setSignedInHint(res, shouldUseSecureCookie(request));
  if (!session.user && hinted) clearSignedInHint(res, shouldUseSecureCookie(request));
  return res;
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
