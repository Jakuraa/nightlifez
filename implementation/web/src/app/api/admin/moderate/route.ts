import { NextResponse } from "next/server";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { isDemoPersonaId } from "@/lib/demoService";
import { moderateTarget } from "@/lib/operationsStore";
import { isDemoMode } from "@/lib/runtimeEnv";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const targetType = String(body?.targetType ?? "");

    if (!["event", "organization", "venue", "user"].includes(targetType)) {
      return NextResponse.json({ error: "Invalid moderation targetType." }, { status: 400 });
    }

    const perm =
      targetType === "organization"
        ? "platform:orgs:approve"
        : targetType === "venue"
        ? "platform:venues:approve"
        : targetType === "user"
        ? "platform:users:manage"
        : "platform:events:moderate";

    const auth = assertAuthorized(session, perm);
    if (!auth.ok) return auth.response;

    // Shared demo personas must stay usable for every visitor of the demo.
    if (isDemoMode() && targetType === "user" && body?.decision === "SUSPEND" && isDemoPersonaId(String(body?.targetId ?? ""))) {
      return NextResponse.json(
        { error: "Demo personas are shared practice accounts and cannot be suspended." },
        { status: 400 }
      );
    }

    const result = await moderateTarget(body, {
      id: session.user!.id,
      email: session.user!.email,
      role: auth.role
    });
    invalidatePublicCatalog();
    return NextResponse.json({ result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Moderation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
