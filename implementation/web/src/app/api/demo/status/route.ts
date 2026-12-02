import { NextResponse } from "next/server";
import { listDemoPersonas, seedRealisticDemoData } from "@/lib/demoService";
import { getRuntimeEnvironmentLabel, isDemoMode } from "@/lib/runtimeEnv";

export async function GET() {
  const demo = isDemoMode();
  if (demo) {
    await seedRealisticDemoData().catch(() => {});
  }
  return NextResponse.json({
    demoMode: demo,
    environment: getRuntimeEnvironmentLabel(),
    personas: demo ? listDemoPersonas().map((p) => ({ id: p.id, fullName: p.fullName, phone: p.phone, workspaceHint: p.workspaceHint, role: p.roles[0]?.role ?? "attendee" })) : []
  });
}
