import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { resetDemoDatabase, resetDemoUserPracticeData } from "@/lib/demoService";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

function matchesDemoResetSecret(request: Request): boolean {
  const configured = process.env.NIGHTLIFEZ_DEMO_RESET_SECRET?.trim() || "";
  if (configured.length < 16) return false;

  const headerSecret = request.headers.get("x-demo-reset-secret")?.trim() || "";
  const authHeader = request.headers.get("authorization")?.trim() || "";
  const bearerSecret = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const candidate = headerSecret || bearerSecret;
  if (!candidate) return false;

  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(configured, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (isProductionRuntime() || !isDemoMode()) {
    return NextResponse.json(
      { error: "Forbidden: demo database reset is disabled outside DEMO mode." },
      { status: 403 }
    );
  }

  let requestedScope: "self" | "all" | undefined;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const parsed = JSON.parse(raw) as { scope?: string };
      if (parsed.scope === "all") requestedScope = "all";
      else if (parsed.scope === "self") requestedScope = "self";
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const hasOperatorSecret = matchesDemoResetSecret(request);
  const session = await getSessionFromRequest(request);
  const isPlatformAdmin = Boolean(session.user && session.roles.includes("platform_super_admin"));

  try {
    if (requestedScope === "all") {
      if (!hasOperatorSecret && !isPlatformAdmin) {
        return NextResponse.json(
          {
            error: session.user
              ? "Forbidden: full demo database reset requires operator credentials. Use scope: 'self' to clear only your own practice data."
              : "Unauthorized: full demo database reset is protected from unrestricted public execution."
          },
          { status: session.user ? 403 : 401 }
        );
      }
      const result = await resetDemoDatabase();
      return NextResponse.json({ ...result, scope: "all" });
    }

    if (hasOperatorSecret && !requestedScope && !session.user) {
      const result = await resetDemoDatabase();
      return NextResponse.json({ ...result, scope: "all" });
    }

    if (!session.user) {
      return NextResponse.json(
        {
          error:
            "Unauthorized: sign in as a demo persona to reset your own practice data, or provide operator reset authorization."
        },
        { status: 401 }
      );
    }

    const result = await resetDemoUserPracticeData(session.user.id);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Demo reset failed" },
      { status: 500 }
    );
  }
}
