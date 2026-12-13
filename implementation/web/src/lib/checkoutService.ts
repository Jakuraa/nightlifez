import {
  CHECKOUT_HOLD_MS,
  checkoutPaidClaimSchema,
  eventCheckoutState,
  isLapsedUnpaidPassRequest,
  parseCheckoutPayVariant,
  passCheckoutState,
  type CheckoutKind,
  type CheckoutPayVariant,
  type CheckoutView
} from "@nightlifez/shared";
import { expireStalePassRequests, listUserMemberships, submitMembershipUpiClaim } from "./communityModulesService.ts";
import { presentLapsedHold } from "./holdExpiry.ts";
import { listOrganizations } from "./operationsStore.ts";
import { buildOrgDirectUpiInstructions, expireStaleUpiBookings, submitAttendeeUpiClaim } from "./organiserPaymentService.ts";
import { getEventDetail, listBookings } from "./repository.ts";
import { APP_LAUNCH_METHODS_FOR_CHECKOUT, type AppLaunchMethod } from "./upiLaunch.ts";
import { evaluateOrgP2mIntentCheckout } from "./upiP2mIntentService.ts";

/**
 * Buyer-facing reads and the "I've paid" claim for the linear checkout.
 *
 * Nothing here marks anything paid. "I've paid" only records the buyer's claim
 * (payer name, optional UTR) and moves the record to the organiser's inbox. Tickets
 * and passes are issued by the organiser's Confirm alone (paymentInboxService).
 */

export function parseCheckoutKind(raw: string): CheckoutKind | null {
  return raw === "ticket" || raw === "pass" ? raw : null;
}

export interface CheckoutViewer {
  userId: string;
  phone: string | null;
}

/**
 * Pay-screen experiment for an organisation. There is no free-form settings column, so
 * it comes from the environment: CHECKOUT_PAY_VARIANT (default "yano") and an optional
 * per-organisation override list CHECKOUT_PAY_VARIANT_ORGS="org-a=applaunch,org-b=yano".
 */
export function getCheckoutPayVariant(organizationId: string | null | undefined, env: Record<string, string | undefined> = process.env): CheckoutPayVariant {
  const overrides = String(env.CHECKOUT_PAY_VARIANT_ORGS ?? "");
  for (const pair of overrides.split(",")) {
    const [org, variant] = pair.split("=").map((x) => x?.trim());
    if (org && variant && org === organizationId) return parseCheckoutPayVariant(variant);
  }
  return parseCheckoutPayVariant(env.CHECKOUT_PAY_VARIANT);
}

/**
 * Which launch URL the "applaunch" variant uses, picked from the device lab results.
 * Only methods that can carry S.browser_fallback_url are allowed (L4 bare schemes cannot).
 */
export function getAppLaunchMethod(env: Record<string, string | undefined> = process.env): AppLaunchMethod {
  const v = String(env.CHECKOUT_APPLAUNCH_METHOD ?? "").trim().toUpperCase();
  return (APP_LAUNCH_METHODS_FOR_CHECKOUT as readonly string[]).includes(v) ? (v as AppLaunchMethod) : "L1";
}

async function payee(organizationId: string | null | undefined, amountInr: number, referenceCode: string) {
  if (!organizationId) return null;
  const i = await buildOrgDirectUpiInstructions(organizationId, amountInr, referenceCode);
  return i ? { upiId: i.upiId, payeeName: i.payeeName, qrPayload: i.qrPayload } : null;
}

export interface CheckoutViewContext {
  userAgent?: string | null;
  env?: Record<string, string | undefined>;
}

async function ticketView(
  id: string,
  viewer: CheckoutViewer,
  context?: CheckoutViewContext
): Promise<{ view: CheckoutView; organizationId: string | null } | null> {
  // Read-only: no expiry sweep on this 10–30s poll (cron + reservations sweep). A lapsed
  // hold is presented as expired here so the buyer sees it at once.
  const [found] = await listBookings({ id });
  if (!found) return null;
  const b = presentLapsedHold(found);
  // Checkout always runs signed in (phone OTP), so a booking belongs to its user id.
  if (!b.userId || b.userId !== viewer.userId) return null;
  const state = eventCheckoutState(b);
  const fee = b.convenienceFeeInr + b.gstInr;
  const [eventDetail, orgs] = await Promise.all([
    getEventDetail(b.eventSlug).catch(() => null),
    b.organizationId ? listOrganizations([b.organizationId]).catch(() => []) : Promise.resolve([])
  ]);
  const org = orgs[0] ?? null;
  const event = eventDetail?.event ?? null;
  const venue = eventDetail?.venue ?? null;
  const totalQuantity = b.items.reduce((sum, it) => sum + it.quantity, 0);
  const attendeeCount = b.attendees?.length || totalQuantity;
  const holdExpiresAt = state === "PAY" ? b.paymentExpiresAt ?? null : null;
  const [payeeInfo, p2mIntent] = await Promise.all([
    state === "PAY" || state === "WAITING" ? payee(b.organizationId, b.totalInr, b.referenceCode) : Promise.resolve(null),
    evaluateOrgP2mIntentCheckout({
      organizationId: b.organizationId,
      amountInr: b.totalInr,
      referenceCode: b.referenceCode,
      payable: state === "PAY",
      bookingCategory: "EVENT_TICKET",
      holdExpiresAt,
      userAgent: context?.userAgent,
      viewerUserId: viewer.userId,
      env: context?.env
    })
  ]);
  const view: CheckoutView = {
    kind: "ticket",
    id: b.id,
    referenceCode: b.referenceCode,
    title: b.eventTitle,
    subtitle: [b.dateLabel, b.venueName].filter(Boolean).join(" · "),
    lines: [
      ...b.items.map((it) => ({ label: `${it.quantity} × ${it.tierName}`, amountInr: it.quantity * it.unitPriceInr })),
      ...(b.discountInr > 0 ? [{ label: `Offer ${b.offerCode ?? ""}`.trim(), amountInr: -b.discountInr }] : []),
      ...(fee > 0 ? [{ label: "Booking fee incl. GST", amountInr: fee }] : [])
    ],
    amountInr: b.totalInr,
    state,
    holdExpiresAt,
    payee: payeeInfo,
    p2mIntent,
    rejectionReason: state === "REJECTED" ? b.paymentRejectionReason ?? null : null,
    tickets:
      state === "CONFIRMED"
        ? (b.tickets ?? []).map((t) => ({
            code: t.ticketCode,
            label: t.seatLabel ? `${t.tierName} · Seat ${t.seatLabel}` : t.tierName,
            qrToken: t.qrToken,
            status: t.status
          }))
        : [],
    accessLinks: [],
    retryHref: `/events/${encodeURIComponent(b.eventSlug)}/book`,
    details: {
      artworkUrl: event?.artworkUrl ?? null,
      category: event?.category ?? null,
      organiser: org
        ? {
            name: org.name,
            slug: org.slug,
            logoUrl: org.coverArtworkUrl ?? null,
            contactEmail: org.publicContactEmail ?? org.contactEmail ?? null,
            contactPhone: org.publicContactPhone ?? null
          }
        : event?.organizerName
        ? { name: event.organizerName, slug: null, logoUrl: null, contactEmail: null, contactPhone: null }
        : null,
      venue: {
        name: venue?.name ?? b.venueName,
        address: venue?.address ?? null,
        slug: venue?.slug ?? event?.venueSlug ?? null
      },
      dateLabel: event?.dateLabel ?? b.dateLabel,
      startsAt: event?.startsAt ?? null,
      endsAt: event?.endsAt ?? null,
      durationLabel: event?.durationLabel ?? null,
      eventHref: `/events/${encodeURIComponent(b.eventSlug)}`,
      quantity: totalQuantity,
      attendeeCount,
      paymentStatusLabel:
        b.paymentMode === "DEMO_NO_CHARGE"
          ? "Demo booking (no charge)"
          : b.status === "CONFIRMED"
          ? "Payment verified"
          : b.paymentStatus ?? b.status,
      paymentVerifiedAt: b.paymentVerifiedAt ?? null,
      policies: event?.policies ?? []
    }
  };
  return { view, organizationId: b.organizationId ?? null };
}

async function passView(
  id: string,
  viewer: CheckoutViewer,
  context?: CheckoutViewContext
): Promise<{ view: CheckoutView; organizationId: string | null } | null> {
  // listUserMemberships is owner-scoped (user id or verified phone). Read-only, as above.
  const owned = (await listUserMemberships({ userId: viewer.userId, phone: viewer.phone })).find((x) => x.id === id);
  if (!owned) return null;
  const m = isLapsedUnpaidPassRequest(owned) ? { ...owned, status: "EXPIRED" as const } : owned;
  const state = passCheckoutState(m);
  const amountInr = m.amountInr ?? 0;
  const orgs = m.organizationId ? await listOrganizations([m.organizationId]).catch(() => []) : [];
  const org = orgs[0] ?? null;
  const holdExpiresAt = state === "PAY" ? new Date(Date.parse(m.createdAt) + CHECKOUT_HOLD_MS).toISOString() : null;
  const [payeeInfo, p2mIntent] = await Promise.all([
    state === "PAY" || state === "WAITING" ? payee(m.organizationId, amountInr, m.referenceCode) : Promise.resolve(null),
    evaluateOrgP2mIntentCheckout({
      organizationId: m.organizationId,
      amountInr,
      referenceCode: m.referenceCode,
      payable: state === "PAY",
      bookingCategory: "EXCLUSIVE_ACCESS",
      holdExpiresAt,
      userAgent: context?.userAgent,
      viewerUserId: viewer.userId,
      env: context?.env
    })
  ]);
  const view: CheckoutView = {
    kind: "pass",
    id: m.id,
    referenceCode: m.referenceCode,
    title: m.planName ?? "Exclusive Access pass",
    subtitle: m.planCategory ?? "Exclusive Access",
    lines: [{ label: `1 × ${m.planName ?? "Pass"}`, amountInr }],
    amountInr,
    state,
    holdExpiresAt,
    payee: payeeInfo,
    p2mIntent,
    rejectionReason: state === "REJECTED" ? m.paymentRejectionReason ?? m.revokedReason ?? null : null,
    tickets:
      state === "CONFIRMED" && m.passCode
        ? [{ code: m.passCode, label: m.planName ?? "Exclusive Access", qrToken: m.passCode, status: "ACTIVE" }]
        : [],
    accessLinks: state === "CONFIRMED" ? (m.accessLinks ?? []).map((l) => ({ label: l.label, url: l.inviteUrl })) : [],
    retryHref: `/exclusive-access/join/${encodeURIComponent(m.planId)}`,
    details: {
      category: m.planCategory ?? "Exclusive Access",
      organiser: org
        ? {
            name: org.name,
            slug: org.slug,
            logoUrl: org.coverArtworkUrl ?? null,
            contactEmail: org.publicContactEmail ?? org.contactEmail ?? null,
            contactPhone: org.publicContactPhone ?? null
          }
        : m.organizationName
        ? { name: m.organizationName, slug: m.organizationSlug ?? null, logoUrl: m.organizationLogoUrl ?? null, contactEmail: null, contactPhone: null }
        : null,
      quantity: 1,
      attendeeCount: 1,
      paymentStatusLabel: m.status === "ACTIVE" ? "Membership active" : m.status,
      paymentVerifiedAt: m.paymentVerifiedAt ?? null,
      durationDays: m.planDurationDays ?? null,
      expiresAt: m.expiresAt ?? null,
      perks: m.planPerks ?? []
    }
  };
  return { view, organizationId: m.organizationId };
}

/** The buyer's own checkout, or null when it does not exist or is not theirs. */
export async function getCheckoutView(
  kind: CheckoutKind,
  id: string,
  viewer: CheckoutViewer,
  context?: CheckoutViewContext
): Promise<{ view: CheckoutView; organizationId: string | null } | null> {
  return kind === "ticket" ? ticketView(id, viewer, context) : passView(id, viewer, context);
}

/**
 * "I've paid": records the payer name and optional UTR, then the record waits for the
 * organiser. Returns the refreshed view (state WAITING). Never confirms anything.
 */
export async function submitCheckoutPaid(
  kind: CheckoutKind,
  id: string,
  rawInput: unknown,
  viewer: CheckoutViewer
): Promise<CheckoutView> {
  const input = checkoutPaidClaimSchema.parse(rawInput);
  // A write (once per checkout, not polled): release lapsed holds first, so a stale tab's
  // late "I've paid" fails closed AND its stock goes back on sale straight away.
  if (kind === "ticket") await expireStaleUpiBookings();
  else await expireStalePassRequests();
  const current = await getCheckoutView(kind, id, viewer);
  if (!current) throw new Error("Not found.");
  if (current.view.state === "WAITING") return current.view;
  if (current.view.state !== "PAY") {
    throw new Error(`This ${kind === "ticket" ? "booking" : "pass request"} can no longer be paid (${current.view.state.toLowerCase()}).`);
  }
  if (current.view.holdExpiresAt && Date.parse(current.view.holdExpiresAt) <= Date.now()) {
    throw new Error(`This ${kind === "ticket" ? "booking" : "pass request"} hold expired. Please start checkout again.`);
  }
  const utr = input.utr?.trim() || null;
  if (kind === "ticket") {
    await submitAttendeeUpiClaim(id, { claimedPaid: true, transactionRef: utr, payerName: input.payerName }, viewer.userId);
  } else {
    await submitMembershipUpiClaim(current.view.referenceCode, utr, { userId: viewer.userId, phone: viewer.phone }, { payerName: input.payerName });
  }
  const after = await getCheckoutView(kind, id, viewer);
  if (!after) throw new Error("Not found.");
  return after.view;
}
