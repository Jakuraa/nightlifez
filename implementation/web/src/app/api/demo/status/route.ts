import { NextResponse } from "next/server";
import { listDemoPersonas, verifyDemoEnvironmentReadiness } from "@/lib/demoService";
import { getRuntimeEnvironmentLabel, isDemoMode } from "@/lib/runtimeEnv";

export async function GET() {
  const demo = isDemoMode();
  const readiness = await verifyDemoEnvironmentReadiness();
  return NextResponse.json(
    {
      demoMode: demo,
      environment: getRuntimeEnvironmentLabel(),
      database: readiness.database,
      isolated: readiness.isolated,
      ready: readiness.ready,
      canFullReset: readiness.canFullReset,
      personasCount: readiness.personasCount,
      ...(readiness.error ? { error: readiness.error } : {}),
      personas: demo
        ? listDemoPersonas().map((p) => ({
            id: p.id,
            fullName: p.fullName,
            phone: p.phone,
            workspaceHint: p.workspaceHint,
            role: p.roles[0]?.role ?? "attendee"
          }))
        : []
    },
    { status: demo && !readiness.ready ? 503 : 200 }
  );
}
