import { NextResponse } from "next/server";
import { gate } from "@/lib/admin/access";
import { isMain, roleOwner } from "@/lib/admin/people";
import { assignRoleToUser, revokeRoleFromUser } from "@/lib/authStore";

/** Roles of the older parts of the site. New people get their access under Team. Super admins: only the main owner adds or removes them, and nobody removes him. */
const BIG = /^platform_super_admin$/;
const refuse = (error: string) => NextResponse.json({ error }, { status: 403 });

export async function POST(request: Request) {
  const g = await gate(request, { boss: true });
  if ("response" in g) return g.response;

  try {
    const body = await request.json();
    if (BIG.test(String((body as { role?: string })?.role ?? "")) && !g.access.main) return refuse("Only the main owner can add a super admin.");
    const assignment = await assignRoleToUser(body, g.session.user!);
    return NextResponse.json({ assignment }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not assign role";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const g = await gate(request, { boss: true });
  if ("response" in g) return g.response;

  try {
    const { searchParams } = new URL(request.url);
    let assignmentId = searchParams.get("assignmentId") ?? "";
    if (!assignmentId) {
      const body = (await request.json().catch(() => null)) as { assignmentId?: string } | null;
      assignmentId = body?.assignmentId ?? "";
    }
    const had = await roleOwner(assignmentId);
    if (had && BIG.test(had.role)) {
      if (!g.access.main) return refuse("Only the main owner can remove a super admin.");
      if (had.userId === g.actor.id && (await isMain(g.actor.id)) && had.stored) return refuse("The main owner cannot be removed.");
    }
    const revoked = await revokeRoleFromUser(assignmentId, g.session.user!);
    return NextResponse.json({ revoked });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not revoke role";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
