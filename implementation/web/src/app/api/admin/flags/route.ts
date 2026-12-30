import { NextResponse } from "next/server";
import { gate } from "@/lib/admin/access";
import { upsertFeatureFlag } from "@/lib/operationsStore";

export async function POST(request: Request) {
  const g = await gate(request, { on: "settings", level: "w", or: "platform:flags:manage" });
  if ("response" in g) return g.response;

  try {
    const body = await request.json();
    const flag = await upsertFeatureFlag(body, g.actor);
    return NextResponse.json({ flag });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not update feature flag";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
