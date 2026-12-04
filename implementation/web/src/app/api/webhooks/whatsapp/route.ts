import { NextResponse } from "next/server";
import {
  getWhatsAppMessagingConfig,
  processWhatsAppWebhookPayload,
  verifyMetaWebhookSignature
} from "@/lib/crmCommsService";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");
  const cfg = getWhatsAppMessagingConfig();

  if (mode === "subscribe" && cfg.verifyToken && token === cfg.verifyToken && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ error: "Webhook verification failed." }, { status: 403 });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  try {
    const json = JSON.parse(rawBody);
    const result = await processWhatsAppWebhookPayload(json);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid webhook payload" },
      { status: 400 }
    );
  }
}
