import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { listSocialDirectory, toggleUserFollow, updateUserBio } from "@/lib/socialStore";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const members = await listSocialDirectory(session.user?.id ?? null);
  return NextResponse.json(
    {
      viewerId: session.user?.id ?? null,
      members
    },
    { headers: NO_STORE }
  );
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Sign in to connect with members." }, { status: 401, headers: NO_STORE });
  }
  try {
    const body = (await request.json()) as {
      action?: "follow" | "bio";
      targetUserId?: string;
      desired?: boolean;
      bio?: string;
    };
    if (body.action === "bio") {
      const bio = await updateUserBio(session.user.id, String(body.bio ?? ""));
      return NextResponse.json({ bio }, { headers: NO_STORE });
    }
    const targetUserId = String(body.targetUserId ?? "").trim();
    if (!targetUserId) {
      return NextResponse.json({ error: "targetUserId is required." }, { status: 400, headers: NO_STORE });
    }
    const res = await toggleUserFollow(session.user.id, targetUserId, body.desired);
    return NextResponse.json(res, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update connection." },
      { status: 400, headers: NO_STORE }
    );
  }
}
