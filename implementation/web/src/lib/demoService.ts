import crypto from "node:crypto";
import {
  SEED_EVENTS,
  SEED_ORGANIZATIONS,
  SEED_VENUES,
  SYNTHETIC_QA_IDENTITIES,
  type AuthSessionView,
  type QaIdentitySpec
} from "@nightlifez/shared";
import { extractRolesFromAssignments, hashSessionToken } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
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

export function isDemoPersonaId(userId: string): boolean {
  return (DEMO_PERSONA_IDS as readonly string[]).includes(userId);
}

/**
 * Restore login access for the seven public demo personas.
 *
 * Root cause this repairs: the Production bootstrap branch suspends every
 * synthetic QA identity (status=SUSPENDED, phone=NULL, roles deleted). If that
 * branch ever ran against the demo database (any process classified as a
 * production runtime, e.g. NODE_ENV=production without NIGHTLIFEZ_DEMO_MODE),
 * the non-production bootstrap never undoes it: it is keyed once per database
 * and its upsert only restores phone. A practice super-admin suspending a
 * persona has the same lasting effect. The personas then show the DEMO banner
 * but every request fails with "This account has been suspended."
 *
 * Strictly demo-only: assertDemoEnvironmentAllowed() refuses production runtime
 * and proves the database is not the production database before any write.
 * Only DEMO_PERSONA_IDS are touched; platform/finance/support QA identities are
 * never re-activated here.
 */
export const DEMO_PERSONA_INACTIVE =
  "Demo persona is not active. A demo operator must run POST /api/demo/repair.";

/**
 * Explicit demo repair: re-activate the shared personas, un-hide the seed
 * catalogue and top up sample data. Demo-only (asserts isolation from the
 * production database), idempotent, and audited. Never called by readiness or
 * health probes; only by an authorized operator (POST /api/demo/repair) or a
 * full demo reset.
 */
export async function repairDemoEnvironment(actor: {
  userId: string | null;
  email: string | null;
  role: string;
}): Promise<{ restored: string[]; seeded: boolean }> {
  assertDemoEnvironmentAllowed();
  const pool = getPool();
  if (pool) await ensureSchemaBootstrapped(pool);
  const { restored } = await restoreDemoPersonaAccess();
  const seeded = await seedRealisticDemoData();
  await recordAuditLog({
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "DEMO_ENVIRONMENT_REPAIRED",
    targetType: "demo_environment",
    targetId: "demo",
    afterJson: { restoredPersonas: restored, seeded: seeded.seeded }
  });
  return { restored, seeded: seeded.seeded };
}

export async function restoreDemoPersonaAccess(): Promise<{ restored: string[] }> {
  assertDemoEnvironmentAllowed();
  const personas = listDemoPersonas();
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const restored: string[] = [];
    for (const persona of personas) {
      const user = store.users.find((u) => u.id === persona.id);
      if (user && user.status !== "ACTIVE") {
        user.status = "ACTIVE";
        restored.push(persona.id);
      }
    }
    return { restored };
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const restoredRes = await client.query(
      `UPDATE users SET status = 'ACTIVE'
       WHERE id = ANY($1::text[]) AND status <> 'ACTIVE'
       RETURNING id`,
      [personas.map((p) => p.id)]
    );
    for (const persona of personas) {
      // Re-attach the persona phone only if no other account has claimed it.
      await client.query(
        `UPDATE users SET phone = $2, phone_verified_at = COALESCE(phone_verified_at, NOW())
         WHERE id = $1 AND phone IS NULL
           AND NOT EXISTS (SELECT 1 FROM users other WHERE other.phone = $2 AND other.id <> $1)`,
        [persona.id, persona.phone]
      );
      for (const r of persona.roles) {
        await client.query(
          `INSERT INTO role_assignments (id, user_id, role, organization_id, venue_slug, event_id, granted_by)
           VALUES ($1,$2,$3,$4,$5,$6,'usr-super-admin') ON CONFLICT (id) DO NOTHING`,
          [r.id, persona.id, r.role, r.organizationId, r.venueSlug, r.eventId]
        );
      }
    }
    // Same incident hides the demo catalogue: the production bootstrap branch
    // sets seed events to DRAFT/PRIVATE and seed organisations/venues to PENDING.
    // Restore only rows sitting in exactly that suppressed state.
    await client.query(
      `UPDATE events SET lifecycle_status = 'PUBLISHED', visibility = 'PUBLIC'
       WHERE id = ANY($1::text[]) AND lifecycle_status = 'DRAFT' AND visibility = 'PRIVATE'`,
      [SEED_EVENTS.map((e) => e.id)]
    );
    await client.query(
      `UPDATE organizations SET approval_status = 'APPROVED'
       WHERE id = ANY($1::text[]) AND approval_status = 'PENDING'`,
      [SEED_ORGANIZATIONS.filter((o) => o.approvalStatus === "APPROVED").map((o) => o.id)]
    );
    await client.query(
      `UPDATE venues SET approval_status = 'APPROVED'
       WHERE slug = ANY($1::text[]) AND approval_status = 'PENDING'`,
      [SEED_VENUES.map((v) => v.slug)]
    );
    await client.query("COMMIT");
    return { restored: restoredRes.rows.map((row) => String(row.id)) };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function verifyDemoEnvironmentReadiness(): Promise<{
  ready: boolean;
  demoMode: boolean;
  isolated: boolean;
  database: "postgres-connected" | "memory-fallback" | "error";
  personasCount: number;
  canFullReset: boolean;
  error?: string;
}> {
  const demo = isDemoMode();
  const personasCount = demo ? listDemoPersonas().length : 0;
  const canFullReset = demo && (process.env.NIGHTLIFEZ_DEMO_RESET_SECRET?.trim().length ?? 0) >= 16;

  if (!demo || isProductionRuntime()) {
    const pool = getPool();
    return {
      ready: !isProductionRuntime() ? Boolean(pool) : true,
      demoMode: false,
      isolated: false,
      database: pool ? "postgres-connected" : "memory-fallback",
      personasCount: 0,
      canFullReset: false
    };
  }

  try {
    assertDemoDatabaseIsolation();
  } catch (err) {
    return {
      ready: false,
      demoMode: true,
      isolated: false,
      database: "error",
      personasCount,
      canFullReset,
      error: err instanceof Error ? err.message : "Demo isolation check failed"
    };
  }

  const pool = getPool();
  if (!pool) {
    return {
      ready: true,
      demoMode: true,
      isolated: true,
      database: "memory-fallback",
      personasCount,
      canFullReset
    };
  }

  try {
    // Strictly read-only: readiness probes (Vercel, uptime monitors, /api/ready,
    // /api/demo/status) must never migrate, seed or repair. Repair is the explicit,
    // operator-authorized repairDemoEnvironment().
    const schema = await pool.query("SELECT to_regclass('public.users') IS NOT NULL AS ok");
    if (!schema.rows[0]?.ok) {
      return {
        ready: false,
        demoMode: true,
        isolated: true,
        database: "postgres-connected",
        personasCount,
        canFullReset,
        error: "Demo schema is not initialised yet. An operator must run POST /api/demo/repair."
      };
    }
    const blocked = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM users WHERE id = ANY($1::text[]) AND status <> 'ACTIVE'",
      [listDemoPersonas().map((p) => p.id)]
    );
    const blockedPersonas = Number(blocked.rows[0]?.cnt ?? 0);
    if (blockedPersonas > 0) {
      return {
        ready: false,
        demoMode: true,
        isolated: true,
        database: "postgres-connected",
        personasCount,
        canFullReset,
        error: `${blockedPersonas} demo persona(s) cannot sign in (account not ACTIVE). An operator must run POST /api/demo/repair.`
      };
    }
    const catalogue = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM events WHERE lifecycle_status = 'PUBLISHED' AND visibility = 'PUBLIC'"
    );
    if (Number(catalogue.rows[0]?.cnt ?? 0) === 0) {
      return {
        ready: false,
        demoMode: true,
        isolated: true,
        database: "postgres-connected",
        personasCount,
        canFullReset,
        error: "Demo catalogue has no public events. An operator must run POST /api/demo/repair."
      };
    }
    return {
      ready: personasCount === 7,
      demoMode: true,
      isolated: true,
      database: "postgres-connected",
      personasCount,
      canFullReset
    };
  } catch (err) {
    return {
      ready: false,
      demoMode: true,
      isolated: true,
      database: "error",
      personasCount,
      canFullReset,
      error: err instanceof Error ? err.message : "Demo database check failed"
    };
  }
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

  // Never hand out a session for an account the server will then reject.

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const user = store.users.find((u) => u.id === persona.id);
    if (!user) throw new Error("Demo user missing from store.");
    if (user.status !== "ACTIVE") throw new Error(DEMO_PERSONA_INACTIVE);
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
  if (String(uRes.rows[0].status) !== "ACTIVE") throw new Error("Demo persona is not active.");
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
        status: String(r.status) === "ACTIVE" ? "ACTIVE" : "SUSPENDED",
        createdAt: new Date(String(r.created_at)).toISOString()
      },
      assignments,
      roles: extractRolesFromAssignments(assignments),
      workspaces,
      defaultWorkspacePath
    }
  };
}

let inFlightDemoSeed: Promise<{ seeded: boolean; summary: Record<string, number> }> | null = null;

export async function seedRealisticDemoData(): Promise<{ seeded: boolean; summary: Record<string, number> }> {
  if (inFlightDemoSeed) {
    return inFlightDemoSeed;
  }
  inFlightDemoSeed = runSeedRealisticDemoData().finally(() => {
    inFlightDemoSeed = null;
  });
  return inFlightDemoSeed;
}

async function runSeedRealisticDemoData(): Promise<{ seeded: boolean; summary: Record<string, number> }> {
  assertDemoEnvironmentAllowed();
  const pool = getPool();

  let lockClient: import("pg").PoolClient | null = null;
  if (pool) {
    await ensureSchemaBootstrapped(pool);
    lockClient = await pool.connect();
    await lockClient.query("SELECT pg_advisory_lock(8837461902)");
  }

  try {
    if (pool) {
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

    // 3. Seed realistic Promoters / Creators, Campaign & Referral Links idempotently
    let promoterId: string | null = null;
    if (pool) {
      const existingProm = await pool.query("SELECT id FROM promoters WHERE referral_code = 'KARAN10' LIMIT 1");
      if ((existingProm.rowCount ?? 0) > 0) promoterId = String(existingProm.rows[0].id);
    } else {
      promoterId = getMemoryStore().promoters.find((p) => p.referralCode === "KARAN10")?.id ?? null;
    }
    if (!promoterId) {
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
      promoterId = promoter.id;
    }

    let campaignId: string | null = null;
    if (pool) {
      const existingCamp = await pool.query(
        "SELECT id FROM marketing_campaigns WHERE name = 'December Solstice Creator Wave' LIMIT 1"
      );
      if ((existingCamp.rowCount ?? 0) > 0) campaignId = String(existingCamp.rows[0].id);
    } else {
      campaignId =
        getMemoryStore().campaigns.find((c) => c.name === "December Solstice Creator Wave")?.id ?? null;
    }
    if (!campaignId) {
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
      campaignId = campaign.id;
    }

    const linkExists = pool
      ? ((await pool.query("SELECT id FROM referral_links WHERE vanity_slug = 'karan-solstice' LIMIT 1")).rowCount ?? 0) > 0
      : getMemoryStore().referralLinks.some((l) => l.vanitySlug === "karan-solstice");
    if (!linkExists) {
      await createReferralLink(
        {
          organizationId: "org-nightlifez-originals",
          campaignId,
          promoterId,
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
    }

    // 4. Seed realistic Bookings (attributed) and Free RSVPs (confirmed + waitlisted) idempotently
    const bookingExists = pool
      ? ((
          await pool.query(
            "SELECT id FROM bookings WHERE user_id = 'usr-attendee-demo' AND event_slug = 'solstice-soundwave-bengaluru-2026' LIMIT 1"
          )
        ).rowCount ?? 0) > 0
      : getMemoryStore().bookings.some(
          (b) => b.userId === "usr-attendee-demo" && b.eventSlug === "solstice-soundwave-bengaluru-2026"
        );
    if (!bookingExists) {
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
    }

    const rsvpExists = pool
      ? ((
          await pool.query(
            "SELECT id FROM event_rsvps WHERE event_id = 'evt-solstice-2026' AND phone = '+919876500001' LIMIT 1"
          )
        ).rowCount ?? 0) > 0
      : getMemoryStore().eventRsvps.some(
          (r) => r.eventId === "evt-solstice-2026" && r.phone === "+919876500001"
        );
    if (!rsvpExists) {
      await createEventRsvp(
        { eventSlug: "solstice-soundwave-bengaluru-2026", guestCount: 1, guestName: "Asha Rao" },
        { userId: "usr-attendee-demo", phone: "+919876500001", fullName: "Asha Rao" }
      );
    }

    return {
      seeded: true,
      summary: { plans: 2, memberships: 1, promoters: 1, campaigns: 1, bookings: 1, rsvps: 1 }
    };
  } finally {
    if (lockClient) {
      await lockClient.query("SELECT pg_advisory_unlock(8837461902)").catch(() => {});
      lockClient.release();
    }
  }
}

export async function resetDemoUserPracticeData(userId: string): Promise<{
  ok: true;
  scope: "self";
  deleted: {
    bookings: number;
    rsvps: number;
    memberships: number;
    creatorApplications: number;
    savedItems: number;
  };
}> {
  assertDemoEnvironmentAllowed();
  const cleanUserId = userId.trim();
  if (!cleanUserId) {
    throw new Error("Authenticated user identity is required to reset personal practice data.");
  }

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const userBookings = store.bookings.filter((b) => b.userId === cleanUserId);
    const bookingIds = new Set(userBookings.map((b) => b.id));
    const userMemberships = store.memberships.filter((m) => m.userId === cleanUserId);
    const membershipIds = new Set(userMemberships.map((m) => m.id));
    const userRsvps = store.eventRsvps.filter((r) => r.userId === cleanUserId);
    const userCreatorApps = store.creatorApplications.filter((a) => a.userId === cleanUserId);
    const userSaved = store.savedItems.filter((s) => s.userId === cleanUserId);

    store.bookings = store.bookings.filter((b) => b.userId !== cleanUserId);
    store.bookingAttendees = store.bookingAttendees.filter((a) => !bookingIds.has(a.bookingId));
    const userTicketIds = new Set(store.tickets.filter((t) => bookingIds.has(t.bookingId)).map((t) => t.id));
    store.scanLogs = store.scanLogs.filter((s) => !s.ticketId || !userTicketIds.has(s.ticketId));
    store.tickets = store.tickets.filter((t) => !bookingIds.has(t.bookingId));
    store.refunds = store.refunds.filter((r) => !bookingIds.has(r.bookingId));
    store.promoterCommissions = store.promoterCommissions.filter((c) => !bookingIds.has(c.bookingId));
    store.referralAttributions = store.referralAttributions.filter((a) => !bookingIds.has(a.bookingId));
    store.ledger = store.ledger.filter((l) => !l.bookingId || !bookingIds.has(l.bookingId));
    store.paymentOrders = store.paymentOrders.filter(
      (po) => (!po.bookingId || !bookingIds.has(po.bookingId)) && (!po.membershipId || !membershipIds.has(po.membershipId))
    );
    store.memberships = store.memberships.filter((m) => m.userId !== cleanUserId);
    store.eventRsvps = store.eventRsvps.filter((r) => r.userId !== cleanUserId);
    store.creatorApplications = store.creatorApplications.filter((a) => a.userId !== cleanUserId);
    store.savedItems = store.savedItems.filter((s) => s.userId !== cleanUserId);
    store.notifications = store.notifications.filter((n) => n.userId !== cleanUserId);

    return {
      ok: true,
      scope: "self",
      deleted: {
        bookings: userBookings.length,
        rsvps: userRsvps.length,
        memberships: userMemberships.length,
        creatorApplications: userCreatorApps.length,
        savedItems: userSaved.length
      }
    };
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const bkRows = await client.query("SELECT id FROM bookings WHERE user_id = $1", [cleanUserId]);
    const bookingIds = bkRows.rows.map((r) => String(r.id));
    const memRows = await client.query("SELECT id FROM memberships WHERE user_id = $1", [cleanUserId]);
    const membershipIds = memRows.rows.map((r) => String(r.id));

    if (bookingIds.length > 0) {
      await client.query("DELETE FROM payment_orders WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query("DELETE FROM promoter_commissions WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query("DELETE FROM referral_attributions WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query("DELETE FROM refund_requests WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query(
        "DELETE FROM ticket_scan_logs WHERE ticket_id IN (SELECT id FROM tickets WHERE booking_id = ANY($1::text[]))",
        [bookingIds]
      );
      await client.query("DELETE FROM tickets WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query("DELETE FROM payment_records WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query("DELETE FROM booking_items WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query("DELETE FROM booking_attendees WHERE booking_id = ANY($1::text[])", [bookingIds]);
      await client.query("DELETE FROM ledger_entries WHERE booking_id = ANY($1::text[])", [bookingIds]);
    }
    const delBk = await client.query("DELETE FROM bookings WHERE user_id = $1", [cleanUserId]);

    if (membershipIds.length > 0) {
      await client.query("DELETE FROM payment_orders WHERE membership_id = ANY($1::text[])", [membershipIds]);
    }
    const delMem = await client.query("DELETE FROM memberships WHERE user_id = $1", [cleanUserId]);
    const delRsvp = await client.query("DELETE FROM event_rsvps WHERE user_id = $1", [cleanUserId]);
    const delCreator = await client.query("DELETE FROM creator_applications WHERE user_id = $1", [cleanUserId]);
    const delSaved = await client.query("DELETE FROM saved_items WHERE user_id = $1", [cleanUserId]);
    await client.query("DELETE FROM notifications WHERE user_id = $1", [cleanUserId]);

    await client.query("COMMIT");
    return {
      ok: true,
      scope: "self",
      deleted: {
        bookings: delBk.rowCount ?? 0,
        rsvps: delRsvp.rowCount ?? 0,
        memberships: delMem.rowCount ?? 0,
        creatorApplications: delCreator.rowCount ?? 0,
        savedItems: delSaved.rowCount ?? 0
      }
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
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
  await restoreDemoPersonaAccess();
  return { ok: true, seededSummary: seeded.summary };
}
