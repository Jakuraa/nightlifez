import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { inviteStaffMember } from "@/lib/operationsStore";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const orgId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!orgId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:staff:invite", {
      organizationId: orgId
    });
    if (!auth.ok) return auth.response;

    const invitation = await inviteStaffMember(body, {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "organiser_owner"
    });
    return NextResponse.json({ invitation }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not invite staff";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
