import { NextResponse } from "next/server";
import { gate } from "@/lib/admin/access";
import { broadcastNotification } from "@/lib/operationsStore";

export async function POST(request: Request) {
  const g = await gate(request, { on: "settings", level: "w", or: "platform:notifications:broadcast" });
  if ("response" in g) return g.response;

  try {
    const body = await request.json();
    const notification = await broadcastNotification(body, g.actor);
    return NextResponse.json({ notification }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not broadcast notification";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
