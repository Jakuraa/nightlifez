import { NextResponse } from "next/server";
import { resetDemoDatabase } from "@/lib/demoService";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";

export async function POST() {
  if (isProductionRuntime() || !isDemoMode()) {
    return NextResponse.json(
      { error: "Forbidden: demo database reset is disabled outside DEMO mode." },
      { status: 403 }
    );
  }
  try {
    const result = await resetDemoDatabase();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Demo reset failed" },
      { status: 500 }
    );
  }
}
