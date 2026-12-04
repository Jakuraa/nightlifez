import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  getWhatsAppMessagingConfig,
  listCommunicationConsents,
  listCommunicationOutbox,
  listCommunicationTemplates,
  processDueCommsOutbox,
  queueOrScheduleComms,
  upsertCommunicationTemplate
} from "@/lib/crmCommsService";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:comms:read", { organizationId });
  if (!auth.ok) return auth.response;

  const [templates, consents, outbox] = await Promise.all([
    listCommunicationTemplates(organizationId),
    listCommunicationConsents(organizationId),
    listCommunicationOutbox(organizationId)
  ]);
  const cfg = getWhatsAppMessagingConfig();
  return NextResponse.json({
    providerStatus: {
      enabled: cfg.enabled,
      configured: cfg.configured,
      apiVersion: cfg.apiVersion
    },
    templates,
    consents,
    outbox
  });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:comms:send", { organizationId });
    if (!auth.ok) return auth.response;

    const actor = {
      id: session.user.id,
      email: session.user.email,
      role: session.roles[0] ?? "organiser_owner"
    };

    if (body?.action === "CREATE_TEMPLATE") {
      const template = await upsertCommunicationTemplate(body, actor);
      return NextResponse.json({ template }, { status: 201 });
    }

    const result = await queueOrScheduleComms(body, actor);
    const dispatch = body?.dispatchNow ? await processDueCommsOutbox(organizationId) : null;
    return NextResponse.json({ ...result, dispatch }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not queue communication" },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:comms:send", { organizationId });
    if (!auth.ok) return auth.response;

    const dispatch = await processDueCommsOutbox(organizationId, {
      retryFailed: Boolean(body?.retryFailed)
    });
    return NextResponse.json({ dispatch });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not process outbox" },
      { status: 400 }
    );
  }
}
