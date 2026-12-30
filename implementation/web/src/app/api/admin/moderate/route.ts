import { NextResponse } from "next/server";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";
import { gate, type Need } from "@/lib/admin/access";
import { isAdminUser, isMain } from "@/lib/admin/people";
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

    const need: Record<string, Need> = {
      organization: { on: "organisers", level: "w", or: "platform:orgs:approve" },
      venue: { on: "events", level: "w", or: "platform:venues:approve" },
      user: { boss: true, or: "platform:users:manage" },
      event: { on: "events", level: "w", or: "platform:events:moderate" }
    };
    const g = await gate(request, need[targetType]!);
    if ("response" in g) return g.response;
    // the main owner stays; only he may block another super admin
    if (targetType === "user") {
      const target = String(body?.targetId ?? "");
      if (body?.decision === "SUSPEND" && !(await isMain(g.actor.id)) && (await isAdminUser(target))) {
        return NextResponse.json({ error: "Only the main owner can block a super admin." }, { status: 403 });
      }
    }

    // Shared demo personas must stay usable for every visitor of the demo.
    if (isDemoMode() && targetType === "user" && body?.decision === "SUSPEND" && isDemoPersonaId(String(body?.targetId ?? ""))) {
      return NextResponse.json(
        { error: "Demo personas are shared practice accounts and cannot be suspended." },
        { status: 400 }
      );
    }

    const result = await moderateTarget(body, g.actor);
    invalidatePublicCatalog();
    return NextResponse.json({ result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Moderation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
