import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest, listUsersWithRoles } from "@/lib/authStore";
import { moderateTarget } from "@/lib/operationsStore";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const targetType = String(body?.targetType ?? "");
    const targetId = String(body?.targetId ?? "");
    const decision = String(body?.decision ?? "");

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

    if (targetType === "user" && decision === "SUSPEND") {
      if (targetId === session.user!.id) {
        return NextResponse.json({ error: "Cannot suspend your own account." }, { status: 400 });
      }
      const { users } = await listUsersWithRoles();
      const targetUser = users.find((u) => u.id === targetId);
      const targetIsSuperAdmin = targetUser?.assignments.some((a) => a.role === "platform_super_admin");
      if (targetIsSuperAdmin) {
        const remainingActiveAdmins = users.filter(
          (u) =>
            u.id !== targetId &&
            u.status !== "SUSPENDED" &&
            u.assignments.some((a) => a.role === "platform_super_admin")
        );
        if (remainingActiveAdmins.length === 0) {
          return NextResponse.json(
            { error: "Cannot suspend the last active platform_super_admin." },
            { status: 400 }
          );
        }
      }
    }

    const result = await moderateTarget(body, {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "platform_operations"
    });
    return NextResponse.json({ result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Moderation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
