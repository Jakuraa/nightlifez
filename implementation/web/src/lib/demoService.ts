import crypto from "node:crypto";
import {
  SYNTHETIC_QA_IDENTITIES,
  type AuthSessionView,
  type QaIdentitySpec
} from "@nightlifez/shared";
import { extractRolesFromAssignments, hashSessionToken } from "./auth.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { resolveWorkspaces } from "./otpService.ts";
import { assertDemoDatabaseIsolation, isDemoMode, isProductionRuntime } from "./runtimeEnv.ts";
import { listOrganizations } from "./operationsStore.ts";
import { createMembershipPlan, createMembershipRequest, updateMembershipByOrganiser } from "./communityModulesService.ts";
import { createEventRsvp } from "./rsvpService.ts";
import { createReferralLink, upsertCampaign, upsertPromoter } from "./growthEngineService.ts";
import { createDemoBooking } from "./repository.ts";

export const DEMO_PERSONA_IDS = [
  "usr-attendee-demo",
  "usr-organiser-owner",
  "usr-organiser-admin",
  "usr-venue-manager",
  "usr-promoter-partner",
  "usr-event-manager",
  "usr-checkin-staff"
] as const;

export function listDemoPersonas(): QaIdentitySpec[] {
  return SYNTHETIC_QA_IDENTITIES.filter((p) =>
    (DEMO_PERSONA_IDS as readonly string[]).includes(p.id)
  );
}

function assertDemoEnvironmentAllowed(): void {
  if (isProductionRuntime() || !isDemoMode()) {
    throw new Error("Forbidden: demo operations are strictly restricted to isolated DEMO mode.");
  }
  assertDemoDatabaseIsolation();
}

export async function switchDemoPersona(personaId: string): Promise<{
  token: string;
  session: AuthSessionView;
}> {
  assertDemoEnvironmentAllowed();
  const persona = listDemoPersonas().find((p) => p.id === personaId);
  if (!persona) {
    throw new Error("Invalid demo persona.");
  }

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const sessionId = `ses_demo_${crypto.randomUUID().slice(0, 10)}`;
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const orgs = await listOrganizations();
  const orgMap = new Map(orgs.map((o) => [o.id, o.name]));

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const user = store.users.find((u) => u.id === persona.id);
    if (!user) throw new Error("Demo user missing from store.");
    store.sessions.push({
      id: sessionId,
      userId: user.id,
      tokenHash,
      expiresAt,
      createdAt: new Date().toISOString()
    });
    const assignments = store.roleAssignments.filter((r) => r.userId === user.id);
    const { passwordHash: _ignored, ...safeUser } = user;
    const { workspaces, defaultWorkspacePath } = resolveWorkspaces(assignments, orgMap);
    return {
      token,
      session: {
        user: safeUser,
        assignments,
        roles: extractRolesFromAssignments(assignments),
        workspaces,
        defaultWorkspacePath
      }
    };
  }

  await ensureSchemaBootstrapped(pool);
  const uRes = await pool.query("SELECT * FROM users WHERE id = $1 LIMIT 1", [persona.id]);
  if (uRes.rowCount === 0) throw new Error("Demo persona user not seeded in database.");
  await pool.query(
    "INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)",
    [sessionId, persona.id, tokenHash, expiresAt]
  );
  const raRes = await pool.query("SELECT * FROM role_assignments WHERE user_id = $1", [persona.id]);
  const assignments = raRes.rows.map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    role: row.role as AuthSessionView["roles"][number],
    organizationId: row.organization_id ? String(row.organization_id) : null,
    venueSlug: row.venue_slug ? String(row.venue_slug) : null,
    eventId: row.event_id ? String(row.event_id) : null,
    grantedBy: row.granted_by ? String(row.granted_by) : null,
    createdAt: new Date(String(row.created_at)).toISOString()
  }));
  const r = uRes.rows[0];
  const { workspaces, defaultWorkspacePath } = resolveWorkspaces(assignments, orgMap);
  return {
    token,
    session: {
      user: {
        id: String(r.id),
        email: r.email ? String(r.email) : null,
        fullName: String(r.full_name),
        phone: r.phone ? String(r.phone) : null,
        phoneVerifiedAt: r.phone_verified_at ? new Date(String(r.phone_verified_at)).toISOString() : null,
        preferredCitySlug: String(r.preferred_city_slug ?? "bengaluru"),
        favoriteCategories: (r.favorite_categories_json as string[]) ?? [],
        status: "ACTIVE",
        createdAt: new Date(String(r.created_at)).toISOString()
      },
      assignments,
      roles: extractRolesFromAssignments(assignments),
      workspaces,
      defaultWorkspacePath
    }
  };
}

export async function seedRealisticDemoData(): Promise<{ seeded: boolean; summary: Record<string, number> }> {
  assertDemoEnvironmentAllowed();
  const pool = getPool();

  if (pool) {
    await ensureSchemaBootstrapped(pool);
    const existingPlans = await pool.query("SELECT COUNT(*)::int AS cnt FROM membership_plans");
    if (Number(existingPlans.rows[0]?.cnt ?? 0) > 0) {
      return { seeded: false, summary: { existingPlans: Number(existingPlans.rows[0]?.cnt ?? 0) } };
    }
  } else {
    const store = getMemoryStore();
    if (store.membershipPlans.length > 0) {
      return { seeded: false, summary: { existingPlans: store.membershipPlans.length } };
    }
  }

  const actor = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };

  // Enable RSVP on selected seed events in demo
  if (!pool) {
    const store = getMemoryStore();
    for (const evt of store.events) {
      evt.rsvpEnabled = true;
      evt.rsvpCapacity = evt.slug.includes("comedy") ? 2 : 120;
      evt.rsvpMaxGuests = 2;
    }
  } else {
    await pool.query(
      `UPDATE events SET rsvp_enabled = TRUE, rsvp_capacity = CASE WHEN category = 'comedy' THEN 2 ELSE 120 END, rsvp_max_guests = 2`
    );
  }

  // 1. Seed Exclusive Access Plans with multiple private community links
  const plan1 = await createMembershipPlan(
    {
      organizationId: "org-nightlifez-originals",
      name: "Skyline Inner Circle",
      description: "Priority rooftop entry, afterparty guestlist access, and secret pop-up drops across Bengaluru.",
      category: "VIP & Afterhours",
      colourTag: "#5B3DF5",
      capacity: 150,
      status: "PUBLISHED",
      priceInr: 1999,
      durationDays: 90,
      perks: ["Skip-the-line priority entry", "48h early ticket drops", "Member-only backstage lounge"],
      accessLinks: [
        {
          platform: "WHATSAPP_GROUP",
          label: "Bengaluru VIP Drops (WhatsApp)",
          inviteUrl: "https://chat.whatsapp.com/demo-skyline-vip-circle",
          isActive: true
        },
        {
          platform: "TELEGRAM_CHANNEL",
          label: "Secret Setlists & Lineup Alerts",
          inviteUrl: "https://t.me/+demo_skyline_alerts",
          isActive: true
        },
        {
          platform: "DISCORD_SERVER",
          label: "nightlifez Community Lounge",
          inviteUrl: "https://discord.gg/demo-nightlifez",
          isActive: true
        }
      ]
    },
    actor
  );

  await createMembershipPlan(
    {
      organizationId: "org-harbor-collective",
      name: "Harbor Comedy & Vinyl Pass",
      description: "Monthly pass for intimate Mumbai comedy tapings and vinyl listening rooms.",
      category: "Comedy & Culture",
      colourTag: "#EC4899",
      capacity: 80,
      status: "PUBLISHED",
      priceInr: 999,
      durationDays: 30,
      perks: ["2 complimentary comedy nights/month", "Reserved front-row seating", "Private Telegram announcements"],
      accessLinks: [
        {
          platform: "TELEGRAM_GROUP",
          label: "Mumbai Comedy Club Chat",
          inviteUrl: "https://t.me/+demo_harbor_comedy",
          isActive: true
        }
      ]
    },
    { id: "usr-organiser-admin", email: "orgadmin@nightlifez.test", role: "organiser_admin" }
  );

  // 2. Seed an active Exclusive Access membership for the demo attendee
  const memReq = await createMembershipRequest({
    planId: plan1.id,
    userId: "usr-attendee-demo",
    memberName: "Asha Rao",
    memberEmail: "asha@nightlifez.test",
    memberPhone: "+919876500001",
    simulateDemoSuccess: true
  });
  await updateMembershipByOrganiser(
    { membershipId: memReq.membership.id, organizationId: "org-nightlifez-originals", action: "ACTIVATE" },
    actor
  );

  // 3. Seed realistic Promoters / Creators, Campaign & Referral Links
  const promoter = await upsertPromoter(
    {
      organizationId: "org-nightlifez-originals",
      userId: "usr-promoter-partner",
      promoterType: "INFLUENCER",
      name: "Karan Malhotra (Creator)",
      email: "promoter@nightlifez.test",
      phone: "+919876500012",
      handle: "https://instagram.com/karan.nightlife",
      referralCode: "KARAN10",
      commissionMode: "HYBRID",
      commissionPercent: 10,
      commissionFlatInr: 50,
      holdDays: 0,
      status: "ACTIVE"
    },
    actor
  );

  const campaign = await upsertCampaign(
    {
      organizationId: "org-nightlifez-originals",
      name: "December Solstice Creator Wave",
      description: "Creator-driven launch push across Bengaluru & Coimbatore.",
      eventIds: ["evt-solstice-2026"],
      attributionModel: "LAST_CLICK",
      attributionWindowDays: 14,
      budgetInr: 45000,
      salesTargetInr: 250000,
      status: "ACTIVE",
      startsAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString()
    },
    actor
  );

  await createReferralLink(
    {
      organizationId: "org-nightlifez-originals",
      campaignId: campaign.id,
      promoterId: promoter.id,
      eventId: "evt-solstice-2026",
      vanitySlug: "karan-solstice",
      destinationPath: "/events/solstice-soundwave-bengaluru-2026",
      placementId: "ig-reel",
      utmSource: "instagram",
      utmMedium: "creator",
      utmCampaign: "solstice-wave"
    },
    actor
  );

  // 4. Seed realistic Bookings (attributed) and Free RSVPs (confirmed + waitlisted)
  await createDemoBooking(
    {
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "Asha Rao",
      attendeeEmail: "asha@nightlifez.test",
      attendeePhone: "+919876500001",
      referralCode: "KARAN10",
      simulatePaymentOutcome: "CONFIRMED",
      paymentChannel: "DEMO_SANDBOX",
      items: [{ tierId: "tier-solstice-ga", quantity: 2 }]
    },
    { userId: "usr-attendee-demo" }
  );

  await createEventRsvp(
    { eventSlug: "solstice-soundwave-bengaluru-2026", guestCount: 1, guestName: "Asha Rao" },
    { userId: "usr-attendee-demo", phone: "+919876500001", fullName: "Asha Rao" }
  );

  return {
    seeded: true,
    summary: { plans: 2, memberships: 1, promoters: 1, campaigns: 1, bookings: 1, rsvps: 1 }
  };
}

export async function resetDemoDatabase(): Promise<{ ok: true; seededSummary: Record<string, number> }> {
  assertDemoEnvironmentAllowed();
  const pool = getPool();

  if (!pool) {
    // Reset memoryStore cleanly
    globalThis.__nightlifezMemoryStore = undefined;
    getMemoryStore();
    const res = await seedRealisticDemoData();
    return { ok: true, seededSummary: res.summary };
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`
      TRUNCATE TABLE
        ops_events,
        webhook_events,
        payment_orders,
        event_rsvps,
        membership_access_links,
        memberships,
        membership_plans,
        promoter_event_assignments,
        creator_applications,
        promoter_commissions,
        promoter_payouts,
        referral_attributions,
        referral_touchpoints,
        referral_links,
        campaign_assets,
        marketing_campaigns,
        promoters,
        ticket_scan_logs,
        tickets,
        booking_attendees,
        booking_items,
        payment_records,
        refund_requests,
        ledger_entries,
        settlements,
        bookings,
        inventory_holds,
        wallet_recovery_challenges,
        sessions
      CASCADE
    `);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const seeded = await seedRealisticDemoData();
  return { ok: true, seededSummary: seeded.summary };
}
