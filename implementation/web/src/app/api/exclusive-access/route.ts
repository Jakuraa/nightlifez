import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  createMembershipRequest,
  listActiveMembershipPlans,
  listUserMemberships,
  submitMembershipUpiClaim
} from "@/lib/communityModulesService";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

const SECURITY_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category") ?? undefined;
  const colourTag = searchParams.get("colourTag") ?? undefined;
  const scope = searchParams.get("scope");

  const session = await getSessionFromRequest(request);
  if (scope === "wallet") {
    if (!session.user) {
      return NextResponse.json(
        { error: "Verify your mobile number to view your Exclusive Access passes." },
        { status: 401, headers: SECURITY_HEADERS }
      );
    }
    const [memberships, plans] = await Promise.all([
      listUserMemberships({
        userId: session.user.id,
        phone: session.user.phone
      }),
      listActiveMembershipPlans()
    ]);
    const activePlanIds = plans.map((p) => p.id);
    return NextResponse.json({ memberships, activePlanIds }, { headers: SECURITY_HEADERS });
  }

  const plans = await listActiveMembershipPlans({ category, colourTag });
  const myMemberships = session.user
    ? await listUserMemberships({ userId: session.user.id, phone: session.user.phone })
    : [];

  return NextResponse.json(
    { plans, myMemberships, demoMode: isDemoMode(), productionMode: isProductionRuntime() },
    { headers: SECURITY_HEADERS }
  );
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user || !session.user.phone || !session.user.phoneVerifiedAt) {
    return NextResponse.json(
      { error: "Verify your mobile number via OTP to join Exclusive Access.", code: "PHONE_VERIFICATION_REQUIRED" },
      { status: 401, headers: SECURITY_HEADERS }
    );
  }

  try {
    const body = await request.json();
    const simulateDemoSuccess = Boolean(body?.simulateDemoSuccess);
    if (simulateDemoSuccess && (isProductionRuntime() || !isDemoMode())) {
      return NextResponse.json(
        { error: "Forbidden: demo membership simulation is disabled outside isolated DEMO mode." },
        { status: 403, headers: SECURITY_HEADERS }
      );
    }
    const result = await createMembershipRequest({
      planId: String(body?.planId ?? ""),
      userId: session.user.id,
      memberName: typeof body?.memberName === "string" && body.memberName.trim() ? body.memberName : session.user.fullName === "NIGHTLIFEZ Member" ? "Verified Member" : session.user.fullName,
      memberEmail: typeof body?.memberEmail === "string" ? body.memberEmail : session.user.email ?? "",
      memberPhone: session.user.phone,
      simulateDemoSuccess
    });
    return NextResponse.json(result, { status: 201, headers: SECURITY_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not initiate Exclusive Access checkout." },
      { status: 400, headers: SECURITY_HEADERS }
    );
  }
}

export async function PATCH(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: SECURITY_HEADERS });
  }
  try {
    const body = await request.json();
    const membership = await submitMembershipUpiClaim(
      String(body?.referenceCode ?? ""),
      String(body?.upiTxRef ?? ""),
      { userId: session.user.id, phone: session.user.phone }
    );
    return NextResponse.json({ membership }, { headers: SECURITY_HEADERS });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not submit UPI claim";
    return NextResponse.json(
      { error: msg },
      { status: msg.startsWith("Forbidden:") ? 403 : 400, headers: SECURITY_HEADERS }
    );
  }
}
