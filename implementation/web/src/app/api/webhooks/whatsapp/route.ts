import { after, NextResponse } from "next/server";
import {
  getWhatsAppMessagingConfig,
  processWhatsAppWebhookPayload,
  verifyMetaWebhookSignature
} from "@/lib/crmCommsService";
import { ingestCommerceWebhook, processInboundForContacts } from "@/lib/waCommerce/service";

/**
 * Run work after the response is sent (Next.js after(): waitUntil on Vercel and Cloudflare).
 * Outside a Next request scope (tests, scripts) after() throws, so the work runs inline instead.
 */
async function runAfterResponse(task: () => Promise<unknown>): Promise<void> {
  try {
    after(() => task().then(() => undefined));
  } catch {
    await task();
  }
}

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

  // Signature over the exact raw bytes, before anything is parsed or stored.
  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let json: Parameters<typeof processWhatsAppWebhookPayload>[0];
  let result: Awaited<ReturnType<typeof processWhatsAppWebhookPayload>>;
  try {
    json = JSON.parse(rawBody);
    result = await processWhatsAppWebhookPayload(json);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid webhook payload" },
      { status: 400 }
    );
  }

  // WhatsApp Catalog checkout (WHATSAPP_COMMERCE_AUTOMATION_ENABLED). Customer messages are stored
  // first (deduplicated by WhatsApp message ID); a storage failure returns 503 so Meta redelivers.
  // Replies are produced after the response, so Meta gets its acknowledgement quickly.
  let commerce: Awaited<ReturnType<typeof ingestCommerceWebhook>>;
  try {
    commerce = await ingestCommerceWebhook(json);
  } catch (err) {
    console.error("[wa-checkout] inbound storage failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Temporarily unavailable." }, { status: 503 });
  }
  if (commerce.contactKeys.length > 0) {
    const keys = commerce.contactKeys;
    // The cron sweep picks these up if this background step does not finish.
    await runAfterResponse(() => processInboundForContacts(keys));
  }

  return NextResponse.json({
    ok: true,
    ...result,
    inbound: { accepted: commerce.accepted, duplicates: commerce.duplicates, skipped: commerce.skipped }
  });
}
