import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { getUserCreatorApplication, submitCreatorApplication } from "@/lib/creatorService";

const SECURITY_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ application: null }, { headers: SECURITY_HEADERS });
  }
  const application = await getUserCreatorApplication(session.user.id);
  return NextResponse.json({ application }, { headers: SECURITY_HEADERS });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user || !session.user.phone || !session.user.phoneVerifiedAt) {
    return NextResponse.json(
      { error: "Verify your mobile number via OTP before submitting your creator application.", code: "PHONE_VERIFICATION_REQUIRED" },
      { status: 401, headers: SECURITY_HEADERS }
    );
  }

  try {
    const body = await request.json();
    const application = await submitCreatorApplication(body, {
      userId: session.user.id,
      phone: session.user.phone,
      email: session.user.email
    });
    return NextResponse.json({ application }, { status: 201, headers: SECURITY_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not submit creator application" },
      { status: 400, headers: SECURITY_HEADERS }
    );
  }
}
