/**
 * HTTP handlers for the R2.5 creator programme. Route files are thin wrappers so these handlers can
 * be tested directly against PostgreSQL (same pattern as crmWorkspaceHttp.ts).
 *
 *   GET  /r/<code|vanity|handle>[/<campaign>]   handleCreatorRedirect
 *   GET  /api/creator/portal                    handleCreatorPortalGet   (own data only)
 *   POST /api/creator/portal                    handleCreatorPortalPost  (dismiss first run)
 *   GET  /api/organiser/creator-program         handleOrganiserCreatorsGet (JSON or CSV)
 *   POST /api/organiser/creator-program         handleOrganiserCreatorsPost
 *   GET  /api/admin/creators                    handleAdminCreatorsGet  (super admin, read-only)
 */
import crypto from "node:crypto";
import { CREATOR_ATTRIBUTION_WINDOW_DAYS } from "@nightlifez/shared";
import { assertAuthorized } from "./auth.ts";
import { getSessionFromRequest } from "./authStore.ts";
import {
  clearCreatorFlag,
  creatorFinancialYearPaid,
  CreatorProgramError,
  exportOrganiserCreatorsCsv,
  getCreatorPortalView,
  inviteCreator,
  listAllCreatorsForAdmin,
  listOrganiserCreators,
  markCreatorOnboarded,
  releaseBeforePayout,
  resolveCreatorHandleLink,
  setCreatorStatus,
  syncCreatorCampaignOffers,
  upsertCampaignCreator
} from "./creatorProgramService.ts";
import { derivePromoterPortalAccess } from "./creatorService.ts";
import {
  isLinkPreviewOrBot,
  recordPromoterPayout,
  recordReferralTouchpoint,
  resolveReferralDestination
} from "./growthEngineService.ts";
import { getTrustedClientIp } from "./rateLimit.ts";
import { shouldUseSecureCookie } from "./runtimeEnv.ts";

const NO_STORE = { "Cache-Control": "no-store" };
const json = (status: number, body: unknown): Response => Response.json(body, { status, headers: NO_STORE });

function readCookie(request: Request, name: string): string | undefined {
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function errorResponse(err: unknown, fallback: string): Response {
  if (err instanceof CreatorProgramError) return json(err.status, { error: err.message });
  const message = err instanceof Error ? err.message : fallback;
  if ((err as { name?: string })?.name === "ZodError") return json(400, { error: "Invalid input." });
  const status = /forbidden|another organi[sz]ation/i.test(message) ? 403 : 400;
  return json(status, { error: message });
}

// ---------------------------------------------------------------------------------------------
// /r/...
// ---------------------------------------------------------------------------------------------

export const ATTRIBUTION_COOKIE_MAX_AGE = 60 * 60 * 24 * CREATOR_ATTRIBUTION_WINDOW_DAYS;

/**
 * The origin the caller is using (custom domain, Preview, proxy), for the creator links shown back to
 * them. request.url can name the server's bind host instead (e.g. localhost behind a proxy).
 */
function publicOriginOf(request: Request): string {
  const url = new URL(request.url);
  const first = (v: string | null) => v?.split(",")[0]?.trim() || null;
  const host = first(request.headers.get("x-forwarded-host")) ?? first(request.headers.get("host")) ?? url.host;
  const proto = first(request.headers.get("x-forwarded-proto")) ?? url.protocol.replace(/:$/, "");
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) || !/^https?$/.test(proto)) return url.origin;
  return `${proto}://${host}`;
}

function cookieHeader(name: string, value: string, opts: { httpOnly: boolean; secure: boolean }): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${ATTRIBUTION_COOKIE_MAX_AGE}`,
    "SameSite=Lax",
    ...(opts.httpOnly ? ["HttpOnly"] : []),
    ...(opts.secure ? ["Secure"] : [])
  ].join("; ");
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

/**
 * /r/<code-or-vanity> (legacy links, unchanged), /r/<handle> and /r/<handle>/<campaign> (R2.5).
 * Always a 302. A human click is stored server-side as a CLICK touchpoint keyed to a first-party
 * visitor cookie; attribution is last click within 30 days.
 */
export async function handleCreatorRedirect(request: Request, path: string[]): Promise<Response> {
  // A relative Location keeps the host the link was opened on (custom domain, Preview, proxy),
  // so the first-party cookie set here is the one the event page and checkout read.
  const baseUrl = "";
  const parts = (path ?? []).map((p) => decodeURIComponent(p).trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return redirect(`${baseUrl}/events`);

  let destinationPath: string | null = null;
  let touchCode: string | null = null;
  let touchEventId: string | null = null;
  let touchCampaignId: string | null = null;
  let referralCode: string | null = null;
  let legacyLink: Awaited<ReturnType<typeof resolveReferralDestination>>["link"] = null;

  if (parts.length === 1) {
    const legacy = await resolveReferralDestination(parts[0]!);
    if (legacy.destinationUrl && legacy.promoter) {
      destinationPath = legacy.destinationUrl;
      touchCode = parts[0]!;
      touchEventId = legacy.link?.eventId ?? legacy.promoter.eventId ?? null;
      referralCode = legacy.promoter.referralCode;
      legacyLink = legacy.link;
    }
  }
  if (!destinationPath) {
    const creator = await resolveCreatorHandleLink(parts[0]!, parts[1] ?? null);
    if (creator) {
      destinationPath = creator.destinationPath;
      touchCode = creator.referralCode;
      touchEventId = creator.eventId;
      touchCampaignId = creator.campaignId;
      referralCode = creator.referralCode;
    }
  }
  if (!destinationPath || !touchCode || !referralCode) return redirect(`${baseUrl}/events`);

  // Link-preview crawlers (WhatsApp, Instagram, Facebook, X, Slack, Telegram, search bots) fetch
  // every shared link; they must not count as creator clicks.
  if (isLinkPreviewOrBot(request.headers.get("user-agent"))) return redirect(`${baseUrl}${destinationPath}`);

  const existingVisitor = readCookie(request, "nlz_ref_visitor");
  const visitorToken = existingVisitor || crypto.randomBytes(16).toString("hex");
  await recordReferralTouchpoint(
    {
      code: touchCode,
      eventId: touchEventId,
      touchType: "CLICK",
      placementId: legacyLink?.placementId ?? null,
      utmSource: legacyLink?.utmSource ?? null,
      utmCampaign: legacyLink?.utmCampaign ?? null
    },
    { visitorToken, clientIp: getTrustedClientIp(request), campaignId: touchCampaignId }
  );
  const secure = shouldUseSecureCookie(request);
  const cookies = [cookieHeader("nlz_ref_code", referralCode, { httpOnly: false, secure })];
  if (!existingVisitor) cookies.unshift(cookieHeader("nlz_ref_visitor", visitorToken, { httpOnly: true, secure }));
  return redirect(`${baseUrl}${destinationPath}`, cookies);
}

// ---------------------------------------------------------------------------------------------
// Creator portal (the signed-in creator's own data only)
// ---------------------------------------------------------------------------------------------

export async function handleCreatorPortalGet(request: Request): Promise<Response> {
  const session = await getSessionFromRequest(request);
  const user = session.user;
  if (!user) return json(401, { error: "Sign in with WhatsApp to open your creator portal." });
  if (user.status !== "ACTIVE") return json(403, { error: "Your account is suspended." });
  try {
    await derivePromoterPortalAccess(user);
    const view = await getCreatorPortalView(user, publicOriginOf(request));
    if ("suspended" in view) {
      return json(403, { error: "Your creator access is suspended. Contact the organiser.", creatorStatus: "suspended" });
    }
    return json(200, view);
  } catch (err) {
    return errorResponse(err, "Could not load your portal");
  }
}

export async function handleCreatorPortalPost(request: Request): Promise<Response> {
  const session = await getSessionFromRequest(request);
  const user = session.user;
  if (!user) return json(401, { error: "Authentication required." });
  if (user.status !== "ACTIVE") return json(403, { error: "Your account is suspended." });
  const body = await request.json().catch(() => ({}));
  if (body?.action !== "ONBOARDED") return json(400, { error: "Unknown action." });
  try {
    return json(200, { ok: true, updated: await markCreatorOnboarded(user) });
  } catch (err) {
    return errorResponse(err, "Could not save");
  }
}

// ---------------------------------------------------------------------------------------------
// Organiser
// ---------------------------------------------------------------------------------------------

type Session = Awaited<ReturnType<typeof getSessionFromRequest>>;
const actorOf = (session: Session) => ({
  id: session.user!.id,
  email: session.user!.email,
  role: session.roles[0] ?? "organiser_owner"
});

export async function handleOrganiserCreatorsGet(request: Request): Promise<Response> {
  const session = await getSessionFromRequest(request);
  if (!session.user) return json(401, { error: "Authentication required." });
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  if (!organizationId) return json(400, { error: "organizationId is required." });
  const csv = searchParams.get("format") === "csv";
  const auth = assertAuthorized(session, csv ? "org:promoters:write" : "org:promoters:read", { organizationId });
  if (!auth.ok) return auth.response;
  try {
    if (csv) {
      const out = await exportOrganiserCreatorsCsv(organizationId, actorOf(session));
      return new Response(out.csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="creators-${organizationId.replace(/[^A-Za-z0-9_-]/g, "")}.csv"`,
          ...NO_STORE
        }
      });
    }
    return json(200, await listOrganiserCreators(organizationId));
  } catch (err) {
    return errorResponse(err, "Could not load creators");
  }
}

/**
 * POST { organizationId, action, ... }
 *   INVITE        org:promoters:write    invite by WhatsApp number into a campaign
 *   SET_TERMS     org:promoters:write    add to campaign / handle / per-creator override / remove
 *   SET_STATUS    org:promoters:write    suspend or reactivate (PR #18's suspension guarantees)
 *   SYNC_OFFERS   org:campaigns:write    re-sync creator codes after editing a campaign
 *   CLEAR_FLAG    org:commissions:approve
 *   RECORD_PAYOUT org:commissions:pay    amount, UPI ID, UTR, date; returns the FY total and TDS warning
 */
export async function handleOrganiserCreatorsPost(request: Request): Promise<Response> {
  const session = await getSessionFromRequest(request);
  if (!session.user) return json(401, { error: "Authentication required." });
  const body = await request.json().catch(() => null);
  const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
  const action = typeof body?.action === "string" ? body.action : "";
  if (!organizationId || !action) return json(400, { error: "organizationId and action are required." });
  const permission =
    action === "CLEAR_FLAG"
      ? "org:commissions:approve"
      : action === "RECORD_PAYOUT"
      ? "org:commissions:pay"
      : action === "SYNC_OFFERS"
      ? "org:campaigns:write"
      : "org:promoters:write";
  const auth = assertAuthorized(session, permission, { organizationId });
  if (!auth.ok) return auth.response;
  const actor = actorOf(session);
  try {
    switch (action) {
      case "INVITE":
        return json(201, await inviteCreator({ ...body, organizationId }, actor, publicOriginOf(request)));
      case "SET_TERMS":
        return json(200, await upsertCampaignCreator({ ...body, organizationId }, actor, publicOriginOf(request)));
      case "SET_STATUS": {
        const status = body.status === "SUSPENDED" ? "SUSPENDED" : body.status === "ACTIVE" ? "ACTIVE" : null;
        if (!status || typeof body.promoterId !== "string") {
          return json(400, { error: "promoterId and status (ACTIVE or SUSPENDED) are required." });
        }
        return json(200, await setCreatorStatus(organizationId, body.promoterId, status, actor));
      }
      case "SYNC_OFFERS":
        if (typeof body.campaignId !== "string") return json(400, { error: "campaignId is required." });
        return json(200, { written: await syncCreatorCampaignOffers(organizationId, body.campaignId) });
      case "CLEAR_FLAG":
        if (typeof body.flagId !== "string") return json(400, { error: "flagId is required." });
        return json(200, await clearCreatorFlag(organizationId, body.flagId, typeof body.note === "string" ? body.note : "", actor));
      case "RECORD_PAYOUT": {
        if (typeof body.promoterId !== "string") return json(400, { error: "promoterId is required." });
        await releaseBeforePayout(organizationId, body.promoterId);
        const payout = await recordPromoterPayout(
          {
            organizationId,
            promoterId: body.promoterId,
            amountInr: body.amountInr,
            paymentRef: body.utr,
            upiId: body.upiId || null,
            paidOn: body.paidOn || null,
            note: body.note || null,
            idempotencyKey: body.idempotencyKey || null
          },
          actor
        );
        return json(201, { payout, ...(await creatorFinancialYearPaid(organizationId, body.promoterId)) });
      }
      default:
        return json(400, { error: "Unknown action." });
    }
  } catch (err) {
    return errorResponse(err, "Could not save");
  }
}

// ---------------------------------------------------------------------------------------------
// Super admin
// ---------------------------------------------------------------------------------------------

export async function handleAdminCreatorsGet(request: Request): Promise<Response> {
  const session = await getSessionFromRequest(request);
  if (!session.user) return json(401, { error: "Authentication required." });
  const auth = assertAuthorized(session, "platform:kpi:read");
  if (!auth.ok) return auth.response;
  if (!session.roles.includes("platform_super_admin")) return json(403, { error: "Super admin only." });
  try {
    return json(200, await listAllCreatorsForAdmin({ id: session.user.id, email: session.user.email, role: "platform_super_admin" }));
  } catch (err) {
    return errorResponse(err, "Could not load creators");
  }
}
