import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { matchesDemoOperatorSecret } from "@/lib/demoOperatorAuth";
import { repairDemoEnvironment } from "@/lib/demoService";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

/**
 * Explicit demo repair (re-activate shared personas, restore the seed catalogue).
 * Separate from readiness/health probes, which are strictly read-only.
 * Demo-only; requires the demo operator secret or a platform super-admin session.
 */
export async function POST(request: Request) {
  if (isProductionRuntime() || !isDemoMode()) {
    return NextResponse.json(
      { error: "Forbidden: demo repair is disabled outside the isolated DEMO environment." },
      { status: 403 }
    );
  }
  const hasOperatorSecret = matchesDemoOperatorSecret(request);
  const session = await getSessionFromRequest(request);
  const isPlatformAdmin = Boolean(session.user && session.roles.includes("platform_super_admin"));
  if (!hasOperatorSecret && !isPlatformAdmin) {
    return NextResponse.json(
      { error: session.user ? "Forbidden: demo repair requires operator credentials." : "Unauthorized." },
      { status: session.user ? 403 : 401 }
    );
  }
  try {
    const result = await repairDemoEnvironment(
      isPlatformAdmin && session.user
        ? { userId: session.user.id, email: session.user.email ?? null, role: "platform_super_admin" }
        : { userId: null, email: "demo-operator", role: "system:demo-operator" }
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Demo repair failed" }, { status: 500 });
  }
}
