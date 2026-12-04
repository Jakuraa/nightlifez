import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  createMembershipRequest,
  listActiveMembershipPlans,
  lookupMembershipAccess,
  submitMembershipUpiClaim
} from "@/lib/communityModulesService";

const SECURITY_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const referenceCode = searchParams.get("referenceCode");
  const email = searchParams.get("email");
  if (referenceCode && email) {
    const session = await getSessionFromRequest(request);
    if (!session.user) {
      return NextResponse.json(
        { error: "Authentication required to view membership entitlement details." },
        { status: 401, headers: SECURITY_HEADERS }
      );
    }
    const membership = await lookupMembershipAccess(referenceCode, email);
    if (
      membership &&
      membership.userId !== session.user.id &&
      membership.memberPhone !== session.user.phone
    ) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: SECURITY_HEADERS });
    }
    return NextResponse.json({ membership }, { headers: SECURITY_HEADERS });
  }
  const plans = await listActiveMembershipPlans();
  return NextResponse.json({ plans }, { headers: SECURITY_HEADERS });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user || !session.user.phone || !session.user.phoneVerifiedAt) {
    return NextResponse.json(
      { error: "Verify your mobile number via WhatsApp OTP to join Exclusive Access.", code: "PHONE_VERIFICATION_REQUIRED" },
      { status: 401, headers: SECURITY_HEADERS }
    );
  }
  try {
    const body = await request.json();
    const result = await createMembershipRequest({
      planId: String(body?.planId ?? ""),
      userId: session.user.id,
      memberName: typeof body?.memberName === "string" && body.memberName.trim() ? body.memberName : session.user.fullName,
      memberEmail: typeof body?.memberEmail === "string" ? body.memberEmail : session.user.email ?? "",
      memberPhone: session.user.phone
    });
    return NextResponse.json(result, { status: 201, headers: SECURITY_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not request membership" },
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
