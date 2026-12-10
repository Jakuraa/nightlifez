import crypto from "node:crypto";
import {
  calculatePriceBreakdown,
  canTransitionBookingStatus,
  canTransitionRefundStatus,
  CHECKOUT_HOLD_MS,
  createBookingSchema,
  createHoldSchema,
  createRefundRequestSchema,
  decideRefundSchema,
  findNearestLocation,
  getMinTierPrice,
  INDIA_LOCATIONS_CATALOG,
  queryLocationDirectory,
  resolveLocationMarketSlug,
  SEED_ACTIVITIES,
  SEED_ARTISTS,
  SEED_CITIES,
  SEED_COLLECTIONS,
  SEED_EVENTS,
  SEED_MOVIES,
  SEED_RESTAURANTS,
  SEED_VENUES,
  validateAttendeeQuestionAnswers,
  type Activity,
  type Artist,
  type BookingAttendeeRecord,
  type BookingRecord,
  type City,
  type CreateBookingInput,
  type EditorialCollection,
  type EventQueryInput,
  type InventoryHold,
  type LocationDirectoryResponse,
  type LocationType,
  type Movie,
  type Offer,
  type PulseEvent,
  type RefundRequest,
  type Restaurant,
  type SavedItem,
  type TicketPass,
  type TicketTier,
  type Venue
} from "@nightlifez/shared";
import { signQrPayload } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
import { getPool } from "./db.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { executeDemoPaymentAdapter, getOrganiserPaymentAdapter } from "./paymentAdapter.ts";
import { expireStaleUpiBookings, getPublicOrganiserPaymentInfo } from "./organiserPaymentService.ts";
import { isProductionRuntime } from "./runtimeEnv.ts";
import {
  evaluateCommissionForBookingTx,
  resolveAndRecordBookingAttributionTx,
  reverseCommissionForBookingTx
} from "./growthEngineService.ts";
import { listBookingAttendees, listEventQuestions } from "./sellerGuestService.ts";

const seedEventMap = new Map(SEED_EVENTS.map((e) => [e.slug, e]));
const seedVenueMap = new Map(SEED_VENUES.map((v) => [v.slug, v]));
const seedCityMap = new Map(SEED_CITIES.map((c) => [c.slug, c]));

function mapRowToEvent(
  row: Record<string, unknown>,
  tiers: TicketTier[],
  offers: Offer[]
): PulseEvent {
  const slug = String(row.slug);
  const seedFallback = seedEventMap.get(slug);
  return {
    id: String(row.id),
    slug,
    title: String(row.title),
    category: row.category as PulseEvent["category"],
    citySlug: String(row.city_slug),
    venueSlug: String(row.venue_slug),
    venueName: String(row.venue_name),
    organizationId: row.organization_id ? String(row.organization_id) : "org-nightlifez-originals",
    lifecycleStatus: (row.lifecycle_status as PulseEvent["lifecycleStatus"]) ?? "PUBLISHED",
    publishAt: row.publish_at ? new Date(String(row.publish_at)).toISOString() : null,
    visibility: (row.visibility as PulseEvent["visibility"]) ?? "PUBLIC",
    approvalRequired: Boolean(row.approval_required),
    clonedFromEventId: row.cloned_from_event_id ? String(row.cloned_from_event_id) : null,
    moderationNotes: row.moderation_notes ? String(row.moderation_notes) : null,
    startsAt: new Date(String(row.starts_at)).toISOString(),
    endsAt: new Date(String(row.ends_at)).toISOString(),
    dateLabel: String(row.date_label),
    artworkUrl: row.artwork_url ? String(row.artwork_url) : seedFallback?.artworkUrl,
    ageLimit: row.age_limit ? String(row.age_limit) : seedFallback?.ageLimit,
    language: row.language ? String(row.language) : seedFallback?.language,
    durationLabel: row.duration_label ? String(row.duration_label) : seedFallback?.durationLabel,
    distanceKm:
      row.distance_km !== null && row.distance_km !== undefined
        ? Number(row.distance_km)
        : seedFallback?.distanceKm,
    sessions: seedFallback?.sessions,
    organizerName: String(row.organizer_name),
    organizerRating: Number(row.organizer_rating),
    organizerTenure: String(row.organizer_tenure),
    summary: String(row.summary),
    highlights: (row.highlights_json as PulseEvent["highlights"]) ?? [],
    facilities: (row.facilities_json as string[]) ?? [],
    policies: (row.policies_json as string[]) ?? [],
    lineup: ((row.lineup_json as PulseEvent["lineup"]) ?? []).map((l, idx) => ({
      ...l,
      slug: l.slug ?? seedFallback?.lineup[idx]?.slug,
      artworkUrl: l.artworkUrl ?? seedFallback?.lineup[idx]?.artworkUrl
    })),
    salesTimeline: (row.sales_timeline_json as PulseEvent["salesTimeline"]) ?? [],
    activePhase: row.active_phase as PulseEvent["activePhase"],
    goalTickets:
      row.goal_tickets !== null && row.goal_tickets !== undefined ? Number(row.goal_tickets) : undefined,
    goalRevenueInr:
      row.goal_revenue_inr !== null && row.goal_revenue_inr !== undefined ? Number(row.goal_revenue_inr) : undefined,
    maxCapacity:
      row.max_capacity !== null && row.max_capacity !== undefined ? Number(row.max_capacity) : undefined,
    rsvpEnabled: Boolean(row.rsvp_enabled),
    rsvpCapacity:
      row.rsvp_capacity !== null && row.rsvp_capacity !== undefined ? Number(row.rsvp_capacity) : null,
    rsvpMaxGuests:
      row.rsvp_max_guests !== null && row.rsvp_max_guests !== undefined ? Number(row.rsvp_max_guests) : 2,
    partialReservePercent:
      row.partial_reserve_percent === null || row.partial_reserve_percent === undefined
        ? null
        : Number(row.partial_reserve_percent),
    isFeatured: Boolean(row.is_featured),
    accentColor: String(row.accent_color),
    tiers,
    offers
  };
}

function mapTierRow(row: Record<string, unknown>): TicketTier {
  return {
    id: String(row.id),
    sectionId: String(row.section_id),
    name: String(row.name),
    description: String(row.description),
    priceInr: Number(row.price_inr),
    totalQuota: Number(row.total_quota),
    remainingQuota: Number(row.remaining_quota),
    maxPerOrder: Number(row.max_per_order),
    salesPhase: row.sales_phase as TicketTier["salesPhase"],
    isActive: row.is_active === undefined ? true : Boolean(row.is_active)
  };
}

function mapOfferRow(row: Record<string, unknown>): Offer {
  return {
    id: String(row.id),
    eventId: row.event_id ? String(row.event_id) : undefined,
    organizationId: row.organization_id ? String(row.organization_id) : null,
    campaignId: row.campaign_id ? String(row.campaign_id) : null,
    promoterId: row.promoter_id ? String(row.promoter_id) : null,
    tierIds: (row.tier_ids_json as string[]) ?? [],
    maxRedemptions:
      row.max_redemptions !== null && row.max_redemptions !== undefined ? Number(row.max_redemptions) : null,
    perUserLimit: row.per_user_limit !== undefined ? Number(row.per_user_limit) : 1,
    usedCount: Number(row.used_count ?? 0),
    code: String(row.code),
    title: String(row.title),
    description: String(row.description),
    kind: row.kind as Offer["kind"],
    discountValue: Number(row.discount_value),
    maxDiscountInr:
      row.max_discount_inr === null || row.max_discount_inr === undefined
        ? null
        : Number(row.max_discount_inr),
    minOrderInr: Number(row.min_order_inr),
    minQty: Number(row.min_qty),
    expiresAt: new Date(String(row.expires_at)).toISOString(),
    isActive: Boolean(row.is_active)
  };
}

function mapTicketRow(row: Record<string, unknown>): TicketPass {
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    eventId: String(row.event_id),
    tierId: String(row.tier_id),
    tierName: String(row.tier_name),
    holderName: String(row.holder_name),
    holderEmail: String(row.holder_email),
    ticketCode: String(row.ticket_code),
    qrToken: String(row.qr_token),
    seatLabel: row.seat_label ? String(row.seat_label) : null,
    status: row.status as TicketPass["status"],
    checkedInAt: row.checked_in_at ? new Date(String(row.checked_in_at)).toISOString() : null,
    checkedInBy: row.checked_in_by ? String(row.checked_in_by) : null
  };
}

function mapCityRow(r: Record<string, unknown>): City {
  const slug = String(r.slug);
  const aliasesRaw = r.aliases_json;
  const aliases = Array.isArray(aliasesRaw)
    ? aliasesRaw.map((a) => String(a))
    : typeof aliasesRaw === "string"
    ? (JSON.parse(aliasesRaw) as string[])
    : [];
  return {
    id: r.id ? String(r.id) : slug,
    slug,
    name: String(r.name),
    localName: r.local_name ? String(r.local_name) : null,
    aliases,
    countryCode: r.country_code ? String(r.country_code) : "IN",
    state: String(r.state),
    district: r.district ? String(r.district) : null,
    parentSlug: r.parent_slug ? String(r.parent_slug) : null,
    locationType: (r.location_type as LocationType) ?? "CITY",
    lgdCode: r.lgd_code ? String(r.lgd_code) : null,
    censusCode: r.census_code ? String(r.census_code) : null,
    latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
    longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
    locality: r.locality ? String(r.locality) : seedCityMap.get(slug)?.locality,
    isActive: r.is_active === undefined ? true : Boolean(r.is_active),
    isPopular: Boolean(r.is_popular),
    source: r.source ? String(r.source) : "LGD_2026_12_01",
    importedAt: r.imported_at ? new Date(String(r.imported_at)).toISOString() : null
  };
}

export async function listAllLocations(): Promise<City[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().cities;
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT * FROM cities WHERE is_active = TRUE ORDER BY is_popular DESC, name ASC`
  );
  return res.rows.map((r) => mapCityRow(r as Record<string, unknown>));
}

export async function listLocationDirectory(params: {
  q?: string;
  letter?: string;
  type?: LocationType | "ALL";
  countryCode?: string;
  popularOnly?: boolean;
  lat?: number | null;
  lng?: number | null;
  limit?: number;
  offset?: number;
  /** Pre-loaded catalogue (e.g. the per-instance cache); read from the DB when omitted. */
  catalog?: City[];
} = {}): Promise<LocationDirectoryResponse> {
  const catalog = params.catalog ?? (await listAllLocations());
  const base = queryLocationDirectory(catalog, {
    q: params.q,
    letter: params.letter,
    type: params.type,
    countryCode: params.countryCode ?? "IN",
    popularOnly: params.popularOnly,
    limit: params.limit,
    offset: params.offset
  });
  let resolvedMarket: City | null = null;
  if (typeof params.lat === "number" && typeof params.lng === "number") {
    const nearest = findNearestLocation(params.lat, params.lng, catalog);
    if (nearest) {
      const targetSlug = nearest.location.parentSlug ?? nearest.location.slug;
      resolvedMarket = catalog.find((c) => c.slug === targetSlug) ?? nearest.location;
    }
  }
  return { ...base, resolvedMarket };
}

function getHeaderCities(allCities: readonly City[], selectedSlug?: string): City[] {
  const selected = selectedSlug && selectedSlug !== "all" ? selectedSlug.toLowerCase() : null;
  return allCities.filter(
    (c) =>
      c.isActive !== false &&
      (c.isPopular ||
        c.slug === selected ||
        c.source === "ADMIN_MANUAL" ||
        c.slug === "bengaluru" ||
        c.slug === "mumbai" ||
        c.slug === "coimbatore" ||
        c.slug === "goa" ||
        c.slug === "chennai" ||
        c.slug === "hyderabad")
  );
}

function filterAndSortEvents(
  events: PulseEvent[],
  query: EventQueryInput,
  includeNonPublished = false,
  catalog: readonly City[] = []
): PulseEvent[] {
  const nowMs = Date.now();
  let result = events.filter(
    (e) =>
      includeNonPublished ||
      ((e.lifecycleStatus ?? "PUBLISHED") === "PUBLISHED" &&
        (e.visibility ?? "PUBLIC") === "PUBLIC" &&
        (!e.publishAt || new Date(e.publishAt).getTime() <= nowMs))
  );
  if (query.city && query.city !== "all") {
    const marketSlug = resolveLocationMarketSlug(query.city, catalog);
    result = result.filter((e) => e.citySlug === marketSlug || e.citySlug === query.city);
  }
  if (query.category && query.category !== "all") {
    result = result.filter((e) => e.category === query.category);
  }
  if (query.q && query.q.trim().length > 0) {
    const needle = query.q.trim().toLowerCase();
    result = result.filter(
      (e) =>
        e.title.toLowerCase().includes(needle) ||
        e.venueName.toLowerCase().includes(needle) ||
        e.summary.toLowerCase().includes(needle) ||
        e.category.toLowerCase().includes(needle) ||
        e.lineup.some((a) => a.name.toLowerCase().includes(needle))
    );
  }
  if (query.dateWindow === "weekend") {
    result = result.filter((e) => {
      const day = new Date(e.startsAt).getUTCDay();
      return day === 0 || day === 6 || day === 5;
    });
  } else if (query.dateWindow === "today") {
    result = result.slice(0, 2);
  } else if (query.dateWindow === "tomorrow") {
    result = result.slice(1, 4);
  }

  if (query.maxPriceInr) {
    result = result.filter((e) => getMinTierPrice(e.tiers) <= query.maxPriceInr!);
  }
  if (query.maxDistanceKm) {
    result = result.filter((e) => (e.distanceKm ?? 5) <= query.maxDistanceKm!);
  }

  if (query.sort === "price_asc") {
    result.sort((a, b) => getMinTierPrice(a.tiers) - getMinTierPrice(b.tiers));
  } else if (query.sort === "price_desc") {
    result.sort((a, b) => getMinTierPrice(b.tiers) - getMinTierPrice(a.tiers));
  } else if (query.sort === "date_asc") {
    result.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
  } else {
    result.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
  }
  return result;
}

function mapVenueRow(r: Record<string, unknown>): Venue {
  const slug = String(r.slug);
  const seedVenue = seedVenueMap.get(slug);
  return {
    slug,
    name: String(r.name),
    citySlug: String(r.city_slug),
    address: String(r.address),
    headline: String(r.headline),
    summary: String(r.summary),
    openStatusLabel: String(r.open_status_label),
    artworkUrl: r.artwork_url ? String(r.artwork_url) : seedVenue?.artworkUrl,
    distanceKm:
      r.distance_km !== null && r.distance_km !== undefined
        ? Number(r.distance_km)
        : seedVenue?.distanceKm,
    organizationId: r.organization_id ? String(r.organization_id) : null,
    approvalStatus: (r.approval_status as Venue["approvalStatus"]) ?? "APPROVED",
    policies: (r.policies_json as string[]) ?? [],
    capacityTotal: r.capacity_total ? Number(r.capacity_total) : 500,
    timings: (r.timings_json as Venue["timings"]) ?? [],
    facilities: (r.facilities_json as string[]) ?? [],
    sections: (r.sections_json as Venue["sections"]) ?? []
  };
}

function isEventPubliclyVisible(e: PulseEvent, includeNonPublished = false, nowMs = Date.now()): boolean {
  if (includeNonPublished) return true;
  return (
    (e.lifecycleStatus ?? "PUBLISHED") === "PUBLISHED" &&
    (e.visibility ?? "PUBLIC") === "PUBLIC" &&
    (!e.publishAt || new Date(e.publishAt).getTime() <= nowMs)
  );
}

/** Upper bound on one public catalogue read (featured first, then soonest). */
export const PUBLIC_EVENT_LIST_LIMIT = 500;
const PUBLIC_EVENTS_SQL = `SELECT * FROM events
  WHERE lifecycle_status = 'PUBLISHED' AND visibility = 'PUBLIC' AND (publish_at IS NULL OR publish_at <= NOW())
  ORDER BY is_featured DESC, starts_at ASC
  LIMIT $1`;

export async function listCitiesAndEvents(
  query: EventQueryInput = {},
  options: { includeNonPublished?: boolean } = {}
): Promise<{ cities: City[]; events: PulseEvent[] }> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return {
      cities: getHeaderCities(store.cities, query.city),
      events: filterAndSortEvents(store.events, query, options.includeNonPublished, store.cities)
    };
  }
  await ensureSchemaBootstrapped(pool);

  const selectedCity = query.city && query.city !== "all" ? query.city.toLowerCase() : null;
  const [cityRes, evtRes, tierRes, offerRes] = await Promise.all([
    pool.query(
      `SELECT * FROM cities
       WHERE is_active = TRUE
         AND (
           is_popular = TRUE
           OR source = 'ADMIN_MANUAL'
           OR slug IN ('bengaluru', 'mumbai', 'coimbatore', 'goa', 'chennai', 'hyderabad')
           OR ($1::text IS NOT NULL AND (slug = $1 OR parent_slug = $1))
         )
       ORDER BY is_popular DESC, name ASC`,
      [selectedCity]
    ),
    ...(options.includeNonPublished
      ? [
          // Organiser/admin callers: unchanged (they filter by org in JS; see R1 §5).
          pool.query("SELECT * FROM events ORDER BY is_featured DESC, starts_at ASC"),
          pool.query("SELECT * FROM ticket_tiers ORDER BY price_inr ASC"),
          pool.query("SELECT * FROM offers ORDER BY min_order_inr ASC")
        ]
      : [
          // Public catalogue: visibility filter in SQL and bounded, and tiers/offers only for
          // those events (was: three full-table reads on every public page). Still one round.
          pool.query(`${PUBLIC_EVENTS_SQL}`, [PUBLIC_EVENT_LIST_LIMIT]),
          pool.query(`SELECT * FROM ticket_tiers WHERE event_id IN (SELECT id FROM (${PUBLIC_EVENTS_SQL}) pe) ORDER BY price_inr ASC`, [
            PUBLIC_EVENT_LIST_LIMIT
          ]),
          pool.query(`SELECT * FROM offers WHERE event_id IN (SELECT id FROM (${PUBLIC_EVENTS_SQL}) pe) ORDER BY min_order_inr ASC`, [
            PUBLIC_EVENT_LIST_LIMIT
          ])
        ])
  ]);

  const tiersByEvt = new Map<string, TicketTier[]>();
  for (const row of tierRes.rows) {
    const eid = String(row.event_id);
    const arr = tiersByEvt.get(eid) ?? [];
    arr.push(mapTierRow(row));
    tiersByEvt.set(eid, arr);
  }

  const offersByEvt = new Map<string, Offer[]>();
  for (const row of offerRes.rows) {
    const eid = String(row.event_id);
    const arr = offersByEvt.get(eid) ?? [];
    arr.push(mapOfferRow(row));
    offersByEvt.set(eid, arr);
  }

  const headerCities: City[] = cityRes.rows.map((r) => mapCityRow(r as Record<string, unknown>));
  const resolutionCatalog = headerCities.length > 0 ? [...headerCities, ...INDIA_LOCATIONS_CATALOG] : INDIA_LOCATIONS_CATALOG;

  const events = evtRes.rows.map((r) =>
    mapRowToEvent(r, tiersByEvt.get(String(r.id)) ?? [], offersByEvt.get(String(r.id)) ?? [])
  );

  return {
    cities: getHeaderCities(headerCities, query.city),
    events: filterAndSortEvents(events, query, options.includeNonPublished, resolutionCatalog)
  };
}

export async function getEventDetail(
  slug: string,
  options?: { includeNonPublished?: boolean }
): Promise<{ event: PulseEvent; venue: Venue | null } | null> {
  const includeNonPublished = options?.includeNonPublished ?? !isProductionRuntime();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const found = store.events.find((e) => (e.slug === slug || e.id === slug) && isEventPubliclyVisible(e, includeNonPublished));
    if (!found) return null;
    const venue = store.venues.find((v) => v.slug === found.venueSlug) ?? null;
    return { event: found, venue };
  }

  await ensureSchemaBootstrapped(pool);
  // One round trip: the event and its tiers, offers and venue are read in parallel; each
  // dependent query resolves the event itself (same deterministic pick: a slug match wins).
  const pick = "SELECT id FROM events WHERE slug = $1 OR id = $1 ORDER BY (slug = $1) DESC, id LIMIT 1";
  const [evtRes, tierRes, offerRes, venueRes] = await Promise.all([
    pool.query("SELECT * FROM events WHERE slug = $1 OR id = $1 ORDER BY (slug = $1) DESC, id LIMIT 1", [slug]),
    pool.query(`SELECT * FROM ticket_tiers WHERE event_id = (${pick}) ORDER BY price_inr ASC`, [slug]),
    pool.query(`SELECT * FROM offers WHERE event_id = (${pick}) ORDER BY min_order_inr ASC`, [slug]),
    pool.query(
      `SELECT * FROM venues WHERE slug = (SELECT venue_slug FROM events WHERE slug = $1 OR id = $1 ORDER BY (slug = $1) DESC, id LIMIT 1) LIMIT 1`,
      [slug]
    )
  ]);
  if ((evtRes.rowCount ?? 0) === 0) return null;
  const evtRow = evtRes.rows[0];

  const event = mapRowToEvent(
    evtRow,
    tierRes.rows.map((r) => mapTierRow(r)),
    offerRes.rows.map((r) => mapOfferRow(r))
  );
  if (!isEventPubliclyVisible(event, includeNonPublished)) return null;

  let venue: Venue | null = null;
  if ((venueRes.rowCount ?? 0) > 0) {
    const mapped = mapVenueRow(venueRes.rows[0] as Record<string, unknown>);
    if (!isProductionRuntime() || mapped.approvalStatus === "APPROVED") {
      venue = mapped;
    }
  }
  return { event, venue };
}

export async function listVenues(citySlug?: string): Promise<Venue[]> {
  const resolvedMarket = citySlug && citySlug !== "all" ? resolveLocationMarketSlug(citySlug) : undefined;
  const pool = getPool();
  if (!pool) {
    const venues = getMemoryStore().venues;
    if (!resolvedMarket) return venues;
    return venues.filter((v) => v.citySlug === resolvedMarket || v.citySlug === citySlug);
  }
  await ensureSchemaBootstrapped(pool);

  const res =
    !resolvedMarket
      ? await pool.query(
          isProductionRuntime()
            ? "SELECT * FROM venues WHERE approval_status = 'APPROVED' ORDER BY name ASC"
            : "SELECT * FROM venues ORDER BY name ASC"
        )
      : await pool.query(
          isProductionRuntime()
            ? "SELECT * FROM venues WHERE (city_slug = $1 OR city_slug = $2) AND approval_status = 'APPROVED' ORDER BY name ASC"
            : "SELECT * FROM venues WHERE (city_slug = $1 OR city_slug = $2) ORDER BY name ASC",
          [resolvedMarket, citySlug]
        );

  return res.rows.map((r) => mapVenueRow(r as Record<string, unknown>));
}

export async function getVenueDetail(
  slug: string
): Promise<{ venue: Venue; upcomingEvents: PulseEvent[] } | null> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const venue = store.venues.find((v) => v.slug === slug);
    if (!venue) return null;
    return {
      venue,
      upcomingEvents: store.events.filter((e) => e.venueSlug === slug && isEventPubliclyVisible(e, false))
    };
  }

  await ensureSchemaBootstrapped(pool);
  const venueRes = await pool.query(
    isProductionRuntime()
      ? "SELECT * FROM venues WHERE slug = $1 AND approval_status = 'APPROVED' LIMIT 1"
      : "SELECT * FROM venues WHERE slug = $1 LIMIT 1",
    [slug]
  );
  if ((venueRes.rowCount ?? 0) === 0) return null;
  const venue = mapVenueRow(venueRes.rows[0] as Record<string, unknown>);

  const evtRes = await pool.query(
    "SELECT * FROM events WHERE venue_slug = $1 ORDER BY is_featured DESC, starts_at ASC",
    [slug]
  );
  const evtIds = evtRes.rows.map((r) => String(r.id));
  let tierRows: Record<string, unknown>[] = [];
  let offerRows: Record<string, unknown>[] = [];
  if (evtIds.length > 0) {
    const [tRes, oRes] = await Promise.all([
      pool.query("SELECT * FROM ticket_tiers WHERE event_id = ANY($1::text[]) ORDER BY price_inr ASC", [evtIds]),
      pool.query("SELECT * FROM offers WHERE event_id = ANY($1::text[]) ORDER BY min_order_inr ASC", [evtIds])
    ]);
    tierRows = tRes.rows;
    offerRows = oRes.rows;
  }

  const tiersByEvt = new Map<string, TicketTier[]>();
  for (const row of tierRows) {
    const eid = String(row.event_id);
    const arr = tiersByEvt.get(eid) ?? [];
    arr.push(mapTierRow(row));
    tiersByEvt.set(eid, arr);
  }
  const offersByEvt = new Map<string, Offer[]>();
  for (const row of offerRows) {
    const eid = String(row.event_id);
    const arr = offersByEvt.get(eid) ?? [];
    arr.push(mapOfferRow(row));
    offersByEvt.set(eid, arr);
  }

  const upcomingEvents = evtRes.rows
    .map((r) => mapRowToEvent(r, tiersByEvt.get(String(r.id)) ?? [], offersByEvt.get(String(r.id)) ?? []))
    .filter((e) => isEventPubliclyVisible(e, false));

  return { venue, upcomingEvents };
}

export async function listArtists(city?: string): Promise<Artist[]> {
  if (isProductionRuntime()) return [];
  if (!city || city === "all") return SEED_ARTISTS;
  const resolved = resolveLocationMarketSlug(city);
  return SEED_ARTISTS.filter((a) => a.citySlug === resolved || a.citySlug === city);
}

export async function getArtistDetail(
  slug: string
): Promise<{ artist: Artist; events: PulseEvent[] } | null> {
  const artist = SEED_ARTISTS.find((a) => a.slug === slug);
  if (!artist) return null;
  const { events } = await listCitiesAndEvents();
  const matching = events.filter(
    (e) =>
      artist.upcomingEventSlugs.includes(e.slug) ||
      e.lineup.some((l) => l.name.toLowerCase() === artist.name.toLowerCase())
  );
  return { artist, events: matching };
}

export async function listMovies(filters?: {
  city?: string;
  language?: string;
  genre?: string;
  q?: string;
}): Promise<Movie[]> {
  let result = SEED_MOVIES.slice();
  if (filters?.language && filters.language !== "all") {
    result = result.filter((m) => m.language.toLowerCase() === filters.language!.toLowerCase());
  }
  if (filters?.genre && filters.genre !== "all") {
    result = result.filter((m) =>
      m.genres.some((g) => g.toLowerCase() === filters.genre!.toLowerCase())
    );
  }
  if (filters?.city && filters.city !== "all") {
    result = result.filter((m) => m.showtimes.some((s) => s.citySlug === filters.city));
  }
  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    result = result.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.language.toLowerCase().includes(q) ||
        m.genres.some((g) => g.toLowerCase().includes(q))
    );
  }
  return result;
}

export async function getMovieDetail(slug: string): Promise<Movie | null> {
  return SEED_MOVIES.find((m) => m.slug === slug) ?? null;
}

export async function listRestaurants(filters?: {
  city?: string;
  cuisine?: string;
  maxBudget?: number;
  q?: string;
}): Promise<Restaurant[]> {
  let result = SEED_RESTAURANTS.slice();
  if (filters?.city && filters.city !== "all") {
    result = result.filter((r) => r.citySlug === filters.city);
  }
  if (filters?.cuisine && filters.cuisine !== "all") {
    result = result.filter((r) =>
      r.cuisines.some((c) => c.toLowerCase().includes(filters.cuisine!.toLowerCase()))
    );
  }
  if (filters?.maxBudget) {
    result = result.filter((r) => r.budgetForTwoInr <= filters.maxBudget!);
  }
  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    result = result.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.locality.toLowerCase().includes(q) ||
        r.cuisines.some((c) => c.toLowerCase().includes(q))
    );
  }
  return result;
}

export async function getRestaurantDetail(slug: string): Promise<Restaurant | null> {
  return SEED_RESTAURANTS.find((r) => r.slug === slug) ?? null;
}

export async function listActivities(filters?: {
  city?: string;
  category?: string;
  q?: string;
}): Promise<Activity[]> {
  let result = SEED_ACTIVITIES.slice();
  if (filters?.city && filters.city !== "all") {
    result = result.filter((a) => a.citySlug === filters.city);
  }
  if (filters?.category && filters.category !== "all") {
    result = result.filter((a) => a.category === filters.category);
  }
  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    result = result.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.venueName.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q)
    );
  }
  return result;
}

export async function getActivityDetail(slug: string): Promise<Activity | null> {
  return SEED_ACTIVITIES.find((a) => a.slug === slug) ?? null;
}

export async function listCollections(): Promise<EditorialCollection[]> {
  return isProductionRuntime() ? [] : SEED_COLLECTIONS;
}

export async function expireStaleHolds(): Promise<number> {
  const nowMs = Date.now();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    let count = 0;
    for (const hold of store.holds) {
      if (hold.status === "ACTIVE" && new Date(hold.expiresAt).getTime() <= nowMs) {
        hold.status = "EXPIRED";
        const evt = store.events.find((e) => e.id === hold.eventId);
        const tier = evt?.tiers.find((t) => t.id === hold.tierId);
        if (tier) tier.remainingQuota += hold.quantity;
        count++;
      }
    }
    return count;
  }

  // One atomic statement: expire the holds and return their stock per tier (no N+1).
  const res = await pool.query(
    `WITH expired AS (
       UPDATE inventory_holds SET status = 'EXPIRED'
        WHERE status = 'ACTIVE' AND expires_at <= NOW()
       RETURNING tier_id, quantity
     ),
     released AS (
       SELECT tier_id, SUM(quantity)::int AS qty FROM expired GROUP BY tier_id
     ),
     restocked AS (
       UPDATE ticket_tiers t SET remaining_quota = t.remaining_quota + r.qty
         FROM released r WHERE t.id = r.tier_id
       RETURNING t.id
     )
     SELECT (SELECT COUNT(*) FROM expired)::int AS expired, (SELECT COUNT(*) FROM restocked)::int AS restocked`
  );
  return Number(res.rows[0]?.expired ?? 0);
}

export async function createInventoryHold(
  rawInput: unknown,
  userId: string | null = null
): Promise<InventoryHold> {
  await expireStaleHolds();
  const input = createHoldSchema.parse(rawInput);
  const detail = await getEventDetail(input.eventSlug);
  if (!detail) throw new Error("Event not found.");
  const { event } = detail;

  const holdId = `hld_${crypto.randomUUID().slice(0, 12)}`;
  const holdToken = crypto.randomBytes(16).toString("hex");
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const seatLabels = input.seatLabels ?? [];

  const pool = getPool();
  if (!pool) {
    const tier = event.tiers.find((t) => t.id === input.tierId);
    if (!tier) throw new Error("Ticket tier not found.");
    if (input.quantity > tier.maxPerOrder) {
      throw new Error(`Maximum ${tier.maxPerOrder} tickets allowed per order for ${tier.name}.`);
    }
    if (tier.remainingQuota < input.quantity) {
      throw new Error(`Insufficient quota remaining for ${tier.name}.`);
    }
    tier.remainingQuota -= input.quantity;
    const hold: InventoryHold = {
      id: holdId,
      holdToken,
      userId,
      eventId: event.id,
      tierId: tier.id,
      quantity: input.quantity,
      seatLabels,
      status: "ACTIVE",
      expiresAt,
      createdAt
    };
    getMemoryStore().holds.unshift(hold);
    return hold;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const tRes = await client.query(
      "SELECT id, name, remaining_quota, max_per_order FROM ticket_tiers WHERE id = $1 AND event_id = $2 FOR UPDATE",
      [input.tierId, event.id]
    );
    if (tRes.rowCount === 0) throw new Error("Ticket tier not found.");
    const row = tRes.rows[0];
    if (input.quantity > Number(row.max_per_order)) {
      throw new Error(`Maximum ${Number(row.max_per_order)} tickets allowed per order for ${String(row.name)}.`);
    }
    if (Number(row.remaining_quota) < input.quantity) {
      throw new Error(`Insufficient quota remaining for ${String(row.name)}.`);
    }
    await client.query(
      "UPDATE ticket_tiers SET remaining_quota = remaining_quota - $1 WHERE id = $2",
      [input.quantity, input.tierId]
    );
    await client.query(
      `INSERT INTO inventory_holds (id, hold_token, user_id, event_id, tier_id, quantity, seat_labels_json, status, expires_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'ACTIVE',$8,$9)`,
      [holdId, holdToken, userId, event.id, input.tierId, input.quantity, JSON.stringify(seatLabels), expiresAt, createdAt]
    );
    await client.query("COMMIT");
    return {
      id: holdId,
      holdToken,
      userId,
      eventId: event.id,
      tierId: input.tierId,
      quantity: input.quantity,
      seatLabels,
      status: "ACTIVE",
      expiresAt,
      createdAt
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listBookings(filters?: {
  id?: string;
  email?: string;
  userId?: string;
  organizationId?: string;
  organizationIds?: string[];
  eventId?: string;
  limit?: number;
}): Promise<BookingRecord[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    let list = store.bookings.slice();
    if (filters?.id) {
      list = list.filter((b) => b.id === filters.id);
    }
    if (filters?.email) {
      list = list.filter((b) => b.attendeeEmail.toLowerCase() === filters.email!.toLowerCase());
    }
    if (filters?.userId) {
      list = list.filter((b) => b.userId === filters.userId);
    }
    if (filters?.organizationId) {
      list = list.filter((b) => b.organizationId === filters.organizationId);
    }
    if (filters?.organizationIds && filters.organizationIds.length > 0) {
      const set = new Set(filters.organizationIds);
      list = list.filter((b) => b.organizationId && set.has(b.organizationId));
    }
    if (filters?.eventId) {
      list = list.filter((b) => b.eventId === filters.eventId);
    }
    return list.map((b) => ({
      ...b,
      attendees: store.bookingAttendees.filter((a) => a.bookingId === b.id),
      tickets: store.tickets.filter((t) => t.bookingId === b.id)
    }));
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters?.id) {
    params.push(filters.id);
    clauses.push(`id = $${params.length}`);
  }
  if (filters?.email) {
    params.push(filters.email);
    clauses.push(`LOWER(attendee_email) = LOWER($${params.length})`);
  }
  if (filters?.userId) {
    params.push(filters.userId);
    clauses.push(`user_id = $${params.length}`);
  }
  if (filters?.organizationId) {
    params.push(filters.organizationId);
    clauses.push(`organization_id = $${params.length}`);
  }
  if (filters?.organizationIds && filters.organizationIds.length > 0) {
    params.push(filters.organizationIds);
    clauses.push(`organization_id = ANY($${params.length}::text[])`);
  }
  if (filters?.eventId) {
    params.push(filters.eventId);
    clauses.push(`event_id = $${params.length}`);
  }

  const limit = filters?.limit ?? (filters?.organizationId || filters?.organizationIds ? 1000 : 100);
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const bRes = await pool.query(
    `SELECT * FROM bookings ${where} ORDER BY created_at DESC LIMIT ${Math.min(2000, Math.max(1, limit))}`,
    params
  );
  if (bRes.rows.length === 0) return [];

  const ids = bRes.rows.map((r) => String(r.id));
  const [itemRes, ticketRes, attendeesByBooking] = await Promise.all([
    pool.query("SELECT * FROM booking_items WHERE booking_id = ANY($1::text[])", [ids]),
    pool.query("SELECT * FROM tickets WHERE booking_id = ANY($1::text[])", [ids]),
    listBookingAttendees(ids)
  ]);

  const itemsByBooking = new Map<string, BookingRecord["items"]>();
  for (const row of itemRes.rows) {
    const bid = String(row.booking_id);
    const arr = itemsByBooking.get(bid) ?? [];
    arr.push({
      tierId: String(row.tier_id),
      tierName: String(row.tier_name),
      quantity: Number(row.quantity),
      unitPriceInr: Number(row.unit_price_inr),
      seatLabels: (row.seat_labels_json as string[]) ?? []
    });
    itemsByBooking.set(bid, arr);
  }

  const ticketsByBooking = new Map<string, TicketPass[]>();
  for (const row of ticketRes.rows) {
    const t = mapTicketRow(row);
    const arr = ticketsByBooking.get(t.bookingId) ?? [];
    arr.push(t);
    ticketsByBooking.set(t.bookingId, arr);
  }

  return bRes.rows.map((r) => ({
    id: String(r.id),
    referenceCode: String(r.reference_code),
    userId: r.user_id ? String(r.user_id) : null,
    organizationId: r.organization_id ? String(r.organization_id) : null,
    attendeeEmail: String(r.attendee_email),
    attendeeName: String(r.attendee_name),
    attendeePhone: r.attendee_phone ? String(r.attendee_phone) : null,
    eventId: String(r.event_id),
    eventSlug: String(r.event_slug),
    eventTitle: String(r.event_title),
    venueName: String(r.venue_name),
    dateLabel: String(r.date_label),
    offerCode: r.offer_code ? String(r.offer_code) : null,
    subtotalInr: Number(r.subtotal_inr),
    discountInr: Number(r.discount_inr),
    convenienceFeeInr: Number(r.convenience_fee_inr),
    gstInr: Number(r.gst_inr),
    totalInr: Number(r.total_inr),
    status: r.status as BookingRecord["status"],
    paymentMode:
      (r.payment_mode as BookingRecord["paymentMode"]) ??
      (r.payment_channel === "ORGANISER_UPI"
        ? "DIRECT_ORGANISER_UPI"
        : r.payment_channel === "ORGANISER_CASH"
        ? "ORGANISER_CASH"
        : "DEMO_NO_CHARGE"),
    paymentStatus: (r.payment_status as BookingRecord["paymentStatus"]) ?? "CONFIRMED",
    paymentRef: r.payment_ref ? String(r.payment_ref) : null,
    paymentChannel: (r.payment_channel as BookingRecord["paymentChannel"]) ?? "DEMO_SANDBOX",
    paymentSubmittedAt: r.payment_submitted_at ? new Date(String(r.payment_submitted_at)).toISOString() : null,
    paymentSubmittedRef: r.payment_submitted_ref ? String(r.payment_submitted_ref) : null,
    paymentVerifiedAt: r.payment_verified_at ? new Date(String(r.payment_verified_at)).toISOString() : null,
    paymentVerifiedBy: r.payment_verified_by ? String(r.payment_verified_by) : null,
    paymentRejectionReason: r.payment_rejection_reason ? String(r.payment_rejection_reason) : null,
    paymentExpiresAt: r.payment_expires_at ? new Date(String(r.payment_expires_at)).toISOString() : null,
    referralCode: r.referral_code ? String(r.referral_code) : null,
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    promoterId: r.promoter_id ? String(r.promoter_id) : null,
    attributionId: r.attribution_id ? String(r.attribution_id) : null,
    utmSource: r.utm_source ? String(r.utm_source) : null,
    utmMedium: r.utm_medium ? String(r.utm_medium) : null,
    utmCampaign: r.utm_campaign ? String(r.utm_campaign) : null,
    placementId: r.placement_id ? String(r.placement_id) : null,
    bookingSource: (r.booking_source as BookingRecord["bookingSource"]) ?? "ONLINE",
    approvalStatus: (r.approval_status as BookingRecord["approvalStatus"]) ?? "NOT_REQUIRED",
    approvalToken: r.approval_token ? String(r.approval_token) : null,
    approvalExpiresAt: r.approval_expires_at ? new Date(String(r.approval_expires_at)).toISOString() : null,
    approvedAt: r.approved_at ? new Date(String(r.approved_at)).toISOString() : null,
    rejectedAt: r.rejected_at ? new Date(String(r.rejected_at)).toISOString() : null,
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
    cancellationReason: r.cancellation_reason ? String(r.cancellation_reason) : null,
    cancelledAt: r.cancelled_at ? new Date(String(r.cancelled_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    items: itemsByBooking.get(String(r.id)) ?? [],
    attendees: attendeesByBooking.get(String(r.id)) ?? [],
    tickets: ticketsByBooking.get(String(r.id)) ?? []
  }));
}

export async function listTickets(filters?: {
  organizationId?: string;
  eventId?: string;
}): Promise<TicketPass[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const orgEventIds = filters?.organizationId
      ? new Set(store.events.filter((e) => e.organizationId === filters.organizationId).map((e) => e.id))
      : null;
    return store.tickets.filter(
      (t) =>
        (!filters?.eventId || t.eventId === filters.eventId) &&
        (!orgEventIds || orgEventIds.has(t.eventId))
    );
  }
  await ensureSchemaBootstrapped(pool);
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters?.eventId) {
    params.push(filters.eventId);
    clauses.push(`t.event_id = $${params.length}`);
  }
  if (filters?.organizationId) {
    params.push(filters.organizationId);
    clauses.push(`e.organization_id = $${params.length}`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const res = await pool.query(
    `SELECT t.* FROM tickets t
     JOIN events e ON e.id = t.event_id
     ${where}
     ORDER BY t.id DESC
     LIMIT 1000`,
    params
  );
  return res.rows.map(mapTicketRow);
}

export async function createDemoBooking(
  rawInput: CreateBookingInput,
  options: { userId?: string | null; visitorToken?: string | null; clientIp?: string | null } = {}
): Promise<BookingRecord> {
  await expireStaleHolds();
  await expireStaleUpiBookings();
  const input = createBookingSchema.parse(rawInput);
  const detail = await getEventDetail(input.eventSlug);
  if (!detail) {
    throw new Error("Event not found.");
  }
  const { event } = detail;
  if ((event.lifecycleStatus ?? "PUBLISHED") !== "PUBLISHED") {
    throw new Error("Event is not currently open for ticket bookings.");
  }

  const breakdown = calculatePriceBreakdown({
    tiers: event.tiers,
    selections: input.items,
    offers: event.offers,
    offerCode: input.offerCode
  });

  if (breakdown.totalQuantity <= 0 || breakdown.totalQuantity > 10) {
    throw new Error("Total ticket quantity must be between 1 and 10 per order.");
  }
  if (input.offerCode && breakdown.offerRejectionReason) {
    throw new Error(breakdown.offerRejectionReason);
  }

  const safeName = input.attendeeName?.trim() || "Verified Guest";
  const safeEmail = input.attendeeEmail?.trim() || "";
  const safePhone = input.attendeePhone?.trim() || null;

  const questions = await listEventQuestions(event.id);
  const rawAttendees = input.attendees && input.attendees.length > 0
    ? input.attendees
    : input.items.flatMap((item) =>
        Array.from({ length: item.quantity }, () => ({
          tierId: item.tierId,
          fullName: safeName,
          email: safeEmail,
          phone: safePhone,
          answers: {}
        }))
      );

  if (rawAttendees.length !== breakdown.totalQuantity) {
    throw new Error(`Expected ${breakdown.totalQuantity} attendee record(s), received ${rawAttendees.length}.`);
  }

  const validatedAttendees: Omit<BookingAttendeeRecord, "id" | "bookingId" | "ticketId" | "createdAt">[] = [];
  for (let idx = 0; idx < rawAttendees.length; idx++) {
    const att = rawAttendees[idx]!;
    const attName = att.fullName?.trim() || safeName;
    const attEmail = (att.email?.trim() || safeEmail).toLowerCase();
    const qValidation = validateAttendeeQuestionAnswers(questions, att.answers, `Attendee ${idx + 1} (${attName})`);
    if (!qValidation.valid) {
      throw new Error(qValidation.errors.join(" "));
    }
    validatedAttendees.push({
      eventId: event.id,
      tierId: att.tierId,
      attendeeIndex: idx,
      fullName: attName,
      email: attEmail,
      phone: att.phone ?? safePhone,
      answers: qValidation.sanitized
    });
  }

  const requiresApproval = Boolean(event.approvalRequired);
  const isDirectUpi = !requiresApproval && input.paymentChannel === "ORGANISER_UPI";
  const deferTickets = requiresApproval || isDirectUpi;
  const orgId = event.organizationId ?? "org-nightlifez-originals";
  const bookingId = `bkg_${crypto.randomUUID().slice(0, 12)}`;
  const refCode = `NLZ-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const paymentExpiresAtIso =
    isDirectUpi ? new Date(Date.now() + CHECKOUT_HOLD_MS).toISOString() : null;

  let paymentAttempt: { state: "PENDING" | "CONFIRMED" | "FAILED"; transactionRef: string | null; message: string };
  if (requiresApproval) {
    paymentAttempt = { state: "PENDING", transactionRef: null, message: "Awaiting organiser approval before payment." };
  } else if (isDirectUpi) {
    const upiInfo = await getPublicOrganiserPaymentInfo(orgId);
    if (!upiInfo.upiEnabled || !upiInfo.upiId || !upiInfo.payeeDisplayName) {
      throw new Error("Direct UPI is not enabled for this organiser.");
    }
    const adapter = getOrganiserPaymentAdapter("ORGANISER_UPI");
    const initRes = await adapter.initiatePayment({
      amountInr: breakdown.totalInr,
      referenceCode: refCode,
      upiId: upiInfo.upiId,
      payeeDisplayName: upiInfo.payeeDisplayName
    });
    paymentAttempt = { state: initRes.state as "PENDING", transactionRef: initRes.transactionRef, message: initRes.message };
  } else {
    if (isProductionRuntime()) {
      throw new Error("Organiser Direct UPI collection is required in production.");
    }
    const demoRes = await executeDemoPaymentAdapter({
      amountInr: breakdown.totalInr,
      simulateOutcome: input.simulatePaymentOutcome
    });
    paymentAttempt = { state: demoRes.state as "CONFIRMED" | "FAILED", transactionRef: demoRes.transactionRef, message: demoRes.message };
    if (paymentAttempt.state === "FAILED") {
      throw new Error(paymentAttempt.message);
    }
  }

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (input.idempotencyKey) {
      const existingId = store.idempotencyIndex.get(input.idempotencyKey);
      if (existingId) {
        const existing = store.bookings.find((b) => b.id === existingId);
        if (existing) {
          return { ...existing, tickets: store.tickets.filter((t) => t.bookingId === existing.id) };
        }
      }
    }

    let activeHold: InventoryHold | undefined;
    if (input.holdId) {
      activeHold = store.holds.find(
        (h) => h.id === input.holdId && h.status === "ACTIVE" && new Date(h.expiresAt).getTime() > Date.now()
      );
      if (!activeHold) {
        throw new Error("Ticket hold has expired or is invalid.");
      }
    }

    const items: BookingRecord["items"] = [];
    for (const sel of input.items) {
      const tier = event.tiers.find((t) => t.id === sel.tierId);
      if (!tier) throw new Error(`Unknown ticket tier: ${sel.tierId}`);
      if (sel.quantity > tier.maxPerOrder) {
        throw new Error(`Maximum ${tier.maxPerOrder} tickets allowed for ${tier.name}.`);
      }
      const coveredByHold =
        !requiresApproval && activeHold && activeHold.tierId === tier.id
          ? Math.min(sel.quantity, activeHold.quantity)
          : 0;
      const netDelta = sel.quantity - coveredByHold;
      if (tier.remainingQuota < netDelta) {
        throw new Error(`Insufficient quota remaining for ${tier.name}.`);
      }
      if (!requiresApproval) {
        tier.remainingQuota -= netDelta;
      }
      items.push({
        tierId: tier.id,
        tierName: tier.name,
        quantity: sel.quantity,
        unitPriceInr: tier.priceInr,
        seatLabels: sel.seatLabels ?? []
      });
    }

    if (activeHold && !requiresApproval) {
      activeHold.status = "CONVERTED";
    }

    const tickets: TicketPass[] = [];
    const attendeeRecords: BookingAttendeeRecord[] = [];
    let attCursor = 0;

    if (!deferTickets) {
      for (const item of items) {
        for (let i = 0; i < item.quantity; i++) {
          const vAtt = validatedAttendees[attCursor++];
          const ticketId = `tkt_${crypto.randomUUID().slice(0, 12)}`;
          const ticketCode = `NLZ-TKT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          const seatLabel = item.seatLabels?.[i] ?? null;
          tickets.push({
            id: ticketId,
            bookingId,
            eventId: event.id,
            eventTitle: event.title,
            tierId: item.tierId,
            tierName: item.tierName,
            holderName: vAtt?.fullName ?? safeName,
            holderEmail: vAtt?.email ?? safeEmail,
            ticketCode,
            qrToken: signQrPayload(ticketId, event.id, ticketCode),
            seatLabel,
            status: "VALID",
            checkedInAt: null,
            checkedInBy: null
          });
          if (vAtt) {
            attendeeRecords.push({
              id: `att_${crypto.randomUUID().slice(0, 10)}`,
              bookingId,
              ...vAtt,
              ticketId,
              createdAt: nowIso
            });
          }
        }
      }
    } else {
      for (const vAtt of validatedAttendees) {
        attendeeRecords.push({
          id: `att_${crypto.randomUUID().slice(0, 10)}`,
          bookingId,
          ...vAtt,
          ticketId: null,
          createdAt: nowIso
        });
      }
    }

    const record: BookingRecord = {
      id: bookingId,
      referenceCode: refCode,
      userId: options.userId ?? null,
      organizationId: orgId,
      attendeeEmail: safeEmail,
      attendeeName: safeName,
      attendeePhone: safePhone,
      eventId: event.id,
      eventSlug: event.slug,
      eventTitle: event.title,
      venueName: event.venueName,
      dateLabel: event.dateLabel,
      offerCode: breakdown.appliedOfferCode,
      subtotalInr: breakdown.subtotalInr,
      discountInr: breakdown.discountInr,
      convenienceFeeInr: breakdown.convenienceFeeInr,
      gstInr: breakdown.gstInr,
      totalInr: breakdown.totalInr,
      status: requiresApproval
        ? "PENDING_APPROVAL"
        : isDirectUpi
        ? "AWAITING_PAYMENT_VERIFICATION"
        : "CONFIRMED_DEMO",
      paymentMode: isDirectUpi ? "DIRECT_ORGANISER_UPI" : "DEMO_NO_CHARGE",
      paymentStatus: deferTickets ? "PENDING" : "CONFIRMED",
      paymentRef: paymentAttempt.transactionRef,
      paymentChannel: isDirectUpi ? "ORGANISER_UPI" : "DEMO_SANDBOX",
      paymentExpiresAt: paymentExpiresAtIso,
      referralCode: input.referralCode?.trim().toUpperCase() || null,
      bookingSource: "ONLINE",
      approvalStatus: requiresApproval ? "PENDING_APPROVAL" : "NOT_REQUIRED",
      createdAt: nowIso,
      items,
      attendees: attendeeRecords,
      tickets
    };
    store.bookings.unshift(record);
    store.bookingAttendees.push(...attendeeRecords);
    store.tickets.push(...tickets);
    if (breakdown.appliedOfferCode) {
      const matchedOff = event.offers.find((o) => o.code === breakdown.appliedOfferCode);
      if (matchedOff) {
        if ((matchedOff.perUserLimit ?? 1) > 0) {
          const priorUses = store.bookings.filter(
            (b) =>
              b.id !== record.id &&
              b.eventId === event.id &&
              b.offerCode === matchedOff.code &&
              b.attendeeEmail.toLowerCase() === input.attendeeEmail.toLowerCase() &&
              !["REJECTED", "EXPIRED", "CANCELLED", "REFUNDED"].includes(b.status)
          ).length;
          if (priorUses >= (matchedOff.perUserLimit ?? 1)) {
            throw new Error(`Offer "${matchedOff.code}" per-attendee limit (${matchedOff.perUserLimit ?? 1}) reached.`);
          }
        }
        if (
          matchedOff.maxRedemptions !== undefined &&
          matchedOff.maxRedemptions !== null &&
          (matchedOff.usedCount ?? 0) >= matchedOff.maxRedemptions
        ) {
          throw new Error(`Offer "${matchedOff.code}" redemption limit reached.`);
        }
        matchedOff.usedCount = (matchedOff.usedCount ?? 0) + 1;
      }
    }
    const attr = await resolveAndRecordBookingAttributionTx({
      booking: record,
      event,
      explicitReferralCode: input.referralCode,
      appliedOfferCode: breakdown.appliedOfferCode,
      visitorToken: input.visitorToken ?? options.visitorToken,
      campaignIdHint: input.campaignId,
      placementId: input.placementId,
      utmSource: input.utmSource,
      utmMedium: input.utmMedium,
      utmCampaign: input.utmCampaign,
      clientIp: options.clientIp
    });
    if (attr && !deferTickets) {
      await evaluateCommissionForBookingTx(record);
    }
    if (input.idempotencyKey) {
      store.idempotencyIndex.set(input.idempotencyKey, bookingId);
    }

    if (requiresApproval) {
      store.notifications.unshift({
        id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
        userId: null,
        audience: "ORGANISER",
        organizationId: event.organizationId ?? null,
        title: `Approval request: ${event.title}`,
        body: `${input.attendeeName} (${refCode}) requested ${breakdown.totalQuantity} pass(es).`,
        kind: "BOOKING",
        isRead: false,
        createdAt: nowIso
      });
    } else if (!isDirectUpi) {
      store.ledger.unshift(
      {
        id: `led_${crypto.randomUUID().slice(0, 10)}`,
        organizationId: record.organizationId ?? null,
        bookingId,
        refundId: null,
        settlementId: null,
        entryType: "TICKET_SALE",
        amountInr: Math.max(0, breakdown.subtotalInr - breakdown.discountInr),
        currency: "INR",
        mode: "DEMO_LEDGER",
        note: `Demo ticket sale ${refCode}`,
        createdAt: nowIso
      },
      {
        id: `led_${crypto.randomUUID().slice(0, 10)}`,
        organizationId: record.organizationId ?? null,
        bookingId,
        refundId: null,
        settlementId: null,
        entryType: "PLATFORM_FEE",
        amountInr: breakdown.convenienceFeeInr,
        currency: "INR",
        mode: "DEMO_LEDGER",
        note: `Platform convenience fee ${refCode}`,
        createdAt: nowIso
      },
      {
        id: `led_${crypto.randomUUID().slice(0, 10)}`,
        organizationId: record.organizationId ?? null,
        bookingId,
        refundId: null,
        settlementId: null,
        entryType: "GST",
        amountInr: breakdown.gstInr,
        currency: "INR",
        mode: "DEMO_LEDGER",
        note: `GST on platform fee ${refCode}`,
        createdAt: nowIso
      }
    );
    }

    return record;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (input.idempotencyKey) {
      const existing = await client.query(
        "SELECT id FROM bookings WHERE idempotency_key = $1 LIMIT 1",
        [input.idempotencyKey]
      );
      if ((existing.rowCount ?? 0) > 0) {
        await client.query("ROLLBACK");
        const existingId = String(existing.rows[0].id);
        const all = await listBookings();
        const found = all.find((b) => b.id === existingId);
        if (found) return found;
      }
    }

    let holdRow: Record<string, unknown> | null = null;
    if (input.holdId) {
      const hRes = await client.query(
        "SELECT * FROM inventory_holds WHERE id = $1 FOR UPDATE",
        [input.holdId]
      );
      if (hRes.rowCount === 0) throw new Error("Ticket hold not found.");
      const h = hRes.rows[0];
      if (String(h.status) !== "ACTIVE" || new Date(String(h.expires_at)).getTime() <= Date.now()) {
        throw new Error("Ticket hold has expired.");
      }
      holdRow = h;
    }

    const items: BookingRecord["items"] = [];
    for (const sel of input.items) {
      const tRes = await client.query(
        "SELECT id, name, price_inr, remaining_quota, max_per_order FROM ticket_tiers WHERE id = $1 AND event_id = $2 FOR UPDATE",
        [sel.tierId, event.id]
      );
      if (tRes.rowCount === 0) throw new Error(`Unknown ticket tier: ${sel.tierId}`);
      const row = tRes.rows[0];
      if (sel.quantity > Number(row.max_per_order)) {
        throw new Error(`Maximum ${Number(row.max_per_order)} tickets allowed for ${String(row.name)}.`);
      }
      const coveredByHold =
        !requiresApproval && holdRow && String(holdRow.tier_id) === sel.tierId
          ? Math.min(sel.quantity, Number(holdRow.quantity))
          : 0;
      const netDelta = sel.quantity - coveredByHold;
      if (Number(row.remaining_quota) < netDelta) {
        throw new Error(`Insufficient quota remaining for ${String(row.name)}.`);
      }
      if (!requiresApproval && netDelta !== 0) {
        await client.query(
          "UPDATE ticket_tiers SET remaining_quota = remaining_quota - $1 WHERE id = $2",
          [netDelta, sel.tierId]
        );
      }
      items.push({
        tierId: String(row.id),
        tierName: String(row.name),
        quantity: sel.quantity,
        unitPriceInr: Number(row.price_inr),
        seatLabels: sel.seatLabels ?? []
      });
    }

    if (holdRow && !requiresApproval) {
      await client.query("UPDATE inventory_holds SET status = 'CONVERTED' WHERE id = $1", [
        String(holdRow.id)
      ]);
    }

    if (breakdown.appliedOfferCode) {
      const offRes = await client.query(
        "SELECT id, per_user_limit, max_redemptions, used_count FROM offers WHERE event_id = $1 AND LOWER(code) = LOWER($2) FOR UPDATE",
        [event.id, breakdown.appliedOfferCode]
      );
      if ((offRes.rowCount ?? 0) > 0) {
        const offRow = offRes.rows[0];
        const perUserLimit = Number(offRow.per_user_limit ?? 1);
        const maxRed = offRow.max_redemptions !== null && offRow.max_redemptions !== undefined ? Number(offRow.max_redemptions) : null;
        if (maxRed !== null && Number(offRow.used_count ?? 0) >= maxRed) {
          throw new Error(`Offer "${breakdown.appliedOfferCode}" redemption limit reached.`);
        }
        if (perUserLimit > 0) {
          const userUsesRes = await client.query(
            `SELECT COUNT(*)::int AS cnt FROM bookings
             WHERE event_id = $1 AND LOWER(offer_code) = LOWER($2) AND LOWER(attendee_email) = LOWER($3)
               AND status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED', 'REFUNDED')`,
            [event.id, breakdown.appliedOfferCode, input.attendeeEmail]
          );
          if (Number(userUsesRes.rows[0]?.cnt ?? 0) >= perUserLimit) {
            throw new Error(`Offer "${breakdown.appliedOfferCode}" per-attendee limit (${perUserLimit}) reached.`);
          }
        }
        await client.query("UPDATE offers SET used_count = used_count + 1 WHERE id = $1", [String(offRow.id)]);
      }
    }

    const insertRes = await client.query(
      `INSERT INTO bookings (
         id, reference_code, user_id, organization_id, idempotency_key, hold_id,
         attendee_email, attendee_name, attendee_phone, event_id, event_slug,
         event_title, venue_name, date_label, offer_code, subtotal_inr, discount_inr,
         convenience_fee_inr, gst_inr, total_inr, status, payment_mode, payment_status, payment_ref,
         approval_status, booking_source, payment_channel, payment_expires_at, referral_code
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,'ONLINE',$26,$27,$28)
       RETURNING created_at`,
      [
        bookingId,
        refCode,
        options.userId ?? null,
        orgId,
        input.idempotencyKey ?? null,
        input.holdId ?? null,
        safeEmail,
        safeName,
        safePhone,
        event.id,
        event.slug,
        event.title,
        event.venueName,
        event.dateLabel,
        breakdown.appliedOfferCode,
        breakdown.subtotalInr,
        breakdown.discountInr,
        breakdown.convenienceFeeInr,
        breakdown.gstInr,
        breakdown.totalInr,
        requiresApproval
          ? "PENDING_APPROVAL"
          : isDirectUpi
          ? "AWAITING_PAYMENT_VERIFICATION"
          : "CONFIRMED_DEMO",
        isDirectUpi ? "DIRECT_ORGANISER_UPI" : "DEMO_NO_CHARGE",
        deferTickets ? "PENDING" : "CONFIRMED",
        paymentAttempt.transactionRef,
        requiresApproval ? "PENDING_APPROVAL" : "NOT_REQUIRED",
        isDirectUpi ? "ORGANISER_UPI" : "DEMO_SANDBOX",
        paymentExpiresAtIso,
        input.referralCode?.trim().toUpperCase() || null
      ]
    );

    const tickets: TicketPass[] = [];
    const attendeeRecords: BookingAttendeeRecord[] = [];
    let attCursor = 0;
    for (const item of items) {
      await client.query(
        `INSERT INTO booking_items (booking_id, tier_id, tier_name, quantity, unit_price_inr, seat_labels_json)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [bookingId, item.tierId, item.tierName, item.quantity, item.unitPriceInr, JSON.stringify(item.seatLabels ?? [])]
      );

      for (let i = 0; i < item.quantity; i++) {
        const vAtt = validatedAttendees[attCursor++];
        let issuedTicketId: string | null = null;
        if (!deferTickets) {
          const ticketId = `tkt_${crypto.randomUUID().slice(0, 12)}`;
          const ticketCode = `NLZ-TKT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          const qrToken = signQrPayload(ticketId, event.id, ticketCode);
          const seatLabel = item.seatLabels?.[i] ?? null;
          await client.query(
            `INSERT INTO tickets (id, booking_id, event_id, tier_id, tier_name, holder_name, holder_email, ticket_code, qr_token, seat_label, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'VALID')`,
            [ticketId, bookingId, event.id, item.tierId, item.tierName, vAtt?.fullName ?? safeName, vAtt?.email ?? safeEmail, ticketCode, qrToken, seatLabel]
          );
          issuedTicketId = ticketId;
          tickets.push({
            id: ticketId,
            bookingId,
            eventId: event.id,
            eventTitle: event.title,
            tierId: item.tierId,
            tierName: item.tierName,
            holderName: vAtt?.fullName ?? safeName,
            holderEmail: vAtt?.email ?? safeEmail,
            ticketCode,
            qrToken,
            seatLabel,
            status: "VALID",
            checkedInAt: null,
            checkedInBy: null
          });
        }
        if (vAtt) {
          const attId = `att_${crypto.randomUUID().slice(0, 10)}`;
          await client.query(
            `INSERT INTO booking_attendees (id, booking_id, event_id, tier_id, attendee_index, full_name, email, phone, answers_json, ticket_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
            [attId, bookingId, event.id, item.tierId, vAtt.attendeeIndex, vAtt.fullName, vAtt.email, vAtt.phone, JSON.stringify(vAtt.answers), issuedTicketId]
          );
          attendeeRecords.push({
            id: attId,
            bookingId,
            ...vAtt,
            ticketId: issuedTicketId,
            createdAt: nowIso
          });
        }
      }
    }

    if (isDirectUpi) {
      await client.query(
        `INSERT INTO payment_records (id, booking_id, provider, mode, amount_inr, state, transaction_ref)
         VALUES ($1,$2,'DIRECT_UPI','DIRECT_ORGANISER_UPI',$3,'PENDING',$4)`,
        [`pay_${crypto.randomUUID().slice(0, 10)}`, bookingId, breakdown.totalInr, refCode]
      );
    } else if (!requiresApproval) {
      await client.query(
        `INSERT INTO payment_records (id, booking_id, provider, mode, amount_inr, state, transaction_ref)
         VALUES ($1,$2,'DEMO_SANDBOX','DEMO_NO_CHARGE',$3,'CONFIRMED',$4)`,
        [`pay_${crypto.randomUUID().slice(0, 10)}`, bookingId, breakdown.totalInr, paymentAttempt.transactionRef]
      );

      const netSale = Math.max(0, breakdown.subtotalInr - breakdown.discountInr);
      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, booking_id, entry_type, amount_inr, note)
         VALUES ($1,$2,$3,'TICKET_SALE',$4,$5), ($6,$2,$3,'PLATFORM_FEE',$7,$8), ($9,$2,$3,'GST',$10,$11)`,
        [
          `led_${crypto.randomUUID().slice(0, 10)}`,
          orgId,
          bookingId,
          netSale,
          `Demo ticket sale ${refCode}`,
          `led_${crypto.randomUUID().slice(0, 10)}`,
          breakdown.convenienceFeeInr,
          `Platform convenience fee ${refCode}`,
          `led_${crypto.randomUUID().slice(0, 10)}`,
          breakdown.gstInr,
          `GST on platform fee ${refCode}`
        ]
      );
    } else {
      await client.query(
        `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at, organization_id)
         VALUES ($1,NULL,'ORGANISER',$2,$3,'BOOKING',FALSE,$4,$5)`,
        [
          `ntf_${crypto.randomUUID().slice(0, 10)}`,
          `Approval request: ${event.title}`,
          `${safeName} (${refCode}) requested ${breakdown.totalQuantity} pass(es).`,
          nowIso,
          event.organizationId ?? null
        ]
      );
    }

    const builtRecord: BookingRecord = {
      id: bookingId,
      referenceCode: refCode,
      userId: options.userId ?? null,
      organizationId: orgId,
      attendeeEmail: safeEmail,
      attendeeName: safeName,
      attendeePhone: safePhone,
      eventId: event.id,
      eventSlug: event.slug,
      eventTitle: event.title,
      venueName: event.venueName,
      dateLabel: event.dateLabel,
      offerCode: breakdown.appliedOfferCode,
      subtotalInr: breakdown.subtotalInr,
      discountInr: breakdown.discountInr,
      convenienceFeeInr: breakdown.convenienceFeeInr,
      gstInr: breakdown.gstInr,
      totalInr: breakdown.totalInr,
      status: requiresApproval
        ? "PENDING_APPROVAL"
        : isDirectUpi
        ? "AWAITING_PAYMENT_VERIFICATION"
        : "CONFIRMED_DEMO",
      paymentMode: isDirectUpi ? "DIRECT_ORGANISER_UPI" : "DEMO_NO_CHARGE",
      paymentStatus: deferTickets ? "PENDING" : "CONFIRMED",
      paymentRef: paymentAttempt.transactionRef,
      paymentChannel: isDirectUpi ? "ORGANISER_UPI" : "DEMO_SANDBOX",
      paymentExpiresAt: paymentExpiresAtIso,
      referralCode: input.referralCode?.trim().toUpperCase() || null,
      bookingSource: "ONLINE",
      approvalStatus: requiresApproval ? "PENDING_APPROVAL" : "NOT_REQUIRED",
      createdAt: new Date(String(insertRes.rows[0].created_at)).toISOString(),
      items,
      attendees: attendeeRecords,
      tickets
    };

    const attr = await resolveAndRecordBookingAttributionTx(
      {
        booking: builtRecord,
        event,
        explicitReferralCode: input.referralCode,
        appliedOfferCode: breakdown.appliedOfferCode,
        visitorToken: input.visitorToken ?? options.visitorToken,
        campaignIdHint: input.campaignId,
        placementId: input.placementId,
        utmSource: input.utmSource,
        utmMedium: input.utmMedium,
        utmCampaign: input.utmCampaign,
        clientIp: options.clientIp
      },
      client
    );
    if (attr) {
      builtRecord.referralCode = input.referralCode?.trim().toUpperCase() || builtRecord.referralCode;
      builtRecord.campaignId = attr.campaignId;
      builtRecord.promoterId = attr.promoterId;
      builtRecord.attributionId = attr.id;
      if (!deferTickets) {
        await evaluateCommissionForBookingTx(builtRecord, client);
      }
    }

    await client.query("COMMIT");
    return builtRecord;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function cancelDemoBooking(id: string, reason?: string): Promise<BookingRecord> {
  const nowIso = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const existing = store.bookings.find((b) => b.id === id);
    if (!existing) throw new Error("Booking not found.");
    if (existing.status === "CANCELLED") return existing;
    if (!canTransitionBookingStatus(existing.status, "CANCELLED")) {
      throw new Error(`Cannot cancel booking in state ${existing.status}.`);
    }
    const prevStatus = existing.status;
    existing.status = "CANCELLED";
    existing.cancellationReason = reason ?? "Cancelled by attendee";
    existing.cancelledAt = nowIso;
    if (prevStatus === "CONFIRMED" || prevStatus === "CONFIRMED_DEMO" || prevStatus === "AWAITING_PAYMENT_VERIFICATION") {
      const evt = store.events.find((e) => e.id === existing.eventId);
      if (evt) {
        for (const item of existing.items) {
          const tier = evt.tiers.find((t) => t.id === item.tierId);
          if (tier) tier.remainingQuota += item.quantity;
        }
      }
    }
    for (const t of store.tickets) {
      if (t.bookingId === id && t.status === "VALID") {
        t.status = "CANCELLED";
      }
    }
    await reverseCommissionForBookingTx(id, reason ?? "Booking cancelled");
    return { ...existing, tickets: store.tickets.filter((t) => t.bookingId === id) };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const bRes = await client.query("SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [id]);
    if (bRes.rowCount === 0) throw new Error("Booking not found.");
    const row = bRes.rows[0];
    const currentStatus = String(row.status) as BookingRecord["status"];
    if (!canTransitionBookingStatus(currentStatus, "CANCELLED")) {
      throw new Error(`Cannot cancel booking in state ${currentStatus}.`);
    }
    const itemRes = await client.query("SELECT * FROM booking_items WHERE booking_id = $1", [id]);

    if (currentStatus !== "CANCELLED") {
      await client.query(
        "UPDATE bookings SET status = 'CANCELLED', cancellation_reason = $2, cancelled_at = $3 WHERE id = $1",
        [id, reason ?? "Cancelled by attendee", nowIso]
      );
      await client.query(
        "UPDATE tickets SET status = 'CANCELLED' WHERE booking_id = $1 AND status = 'VALID'",
        [id]
      );
      if (currentStatus === "CONFIRMED" || currentStatus === "CONFIRMED_DEMO" || currentStatus === "AWAITING_PAYMENT_VERIFICATION") {
        for (const item of itemRes.rows) {
          await client.query(
            "UPDATE ticket_tiers SET remaining_quota = remaining_quota + $1 WHERE id = $2",
            [Number(item.quantity), String(item.tier_id)]
          );
        }
      }
      await reverseCommissionForBookingTx(id, reason ?? "Booking cancelled", client);
    }

    const ticketRes = await client.query("SELECT * FROM tickets WHERE booking_id = $1", [id]);
    await client.query("COMMIT");
    return {
      id: String(row.id),
      referenceCode: String(row.reference_code),
      userId: row.user_id ? String(row.user_id) : null,
      organizationId: row.organization_id ? String(row.organization_id) : null,
      attendeeEmail: String(row.attendee_email),
      attendeeName: String(row.attendee_name),
      eventId: String(row.event_id),
      eventSlug: String(row.event_slug),
      eventTitle: String(row.event_title),
      venueName: String(row.venue_name),
      dateLabel: String(row.date_label),
      offerCode: row.offer_code ? String(row.offer_code) : null,
      subtotalInr: Number(row.subtotal_inr),
      discountInr: Number(row.discount_inr),
      convenienceFeeInr: Number(row.convenience_fee_inr),
      gstInr: Number(row.gst_inr),
      totalInr: Number(row.total_inr),
      status: "CANCELLED",
      paymentMode: (row.payment_mode as BookingRecord["paymentMode"]) ?? "DEMO_NO_CHARGE",
      paymentStatus: (row.payment_status as BookingRecord["paymentStatus"]) ?? "CANCELLED",
      cancellationReason: reason ?? "Cancelled by attendee",
      cancelledAt: nowIso,
      createdAt: new Date(String(row.created_at)).toISOString(),
      items: itemRes.rows.map((item) => ({
        tierId: String(item.tier_id),
        tierName: String(item.tier_name),
        quantity: Number(item.quantity),
        unitPriceInr: Number(item.unit_price_inr),
        seatLabels: (item.seat_labels_json as string[]) ?? []
      })),
      tickets: ticketRes.rows.map(mapTicketRow)
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function createRefundRequest(
  rawInput: unknown,
  userId: string | null,
  options?: { allowSupportOverride?: boolean }
): Promise<RefundRequest> {
  const input = createRefundRequestSchema.parse(rawInput);
  const bookings = await listBookings();
  const booking = bookings.find((b) => b.id === input.bookingId);
  if (!booking) throw new Error("Booking not found.");
  if (booking.userId && !options?.allowSupportOverride) {
    if (!userId || booking.userId !== userId) {
      throw new Error("You can only request a refund for your own booking.");
    }
  }
  if (!canTransitionBookingStatus(booking.status, "REFUND_PENDING")) {
    throw new Error(`Refund cannot be requested when booking is ${booking.status}.`);
  }

  const now = new Date().toISOString();
  const refund: RefundRequest = {
    id: `rfd_${crypto.randomUUID().slice(0, 12)}`,
    bookingId: booking.id,
    userId: userId ?? booking.userId ?? null,
    organizationId: booking.organizationId ?? null,
    amountInr: booking.totalInr,
    reason: input.reason,
    status: "REQUESTED",
    reviewedBy: null,
    resolutionNote: null,
    createdAt: now,
    updatedAt: now
  };

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const b = store.bookings.find((x) => x.id === booking.id);
    if (b) b.status = "REFUND_PENDING";
    store.refunds.unshift(refund);
    return refund;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE bookings SET status = 'REFUND_PENDING' WHERE id = $1", [booking.id]);
    await client.query(
      `INSERT INTO refund_requests (id, booking_id, user_id, organization_id, amount_inr, reason, status, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'REQUESTED',$7,$7)`,
      [refund.id, refund.bookingId, refund.userId, refund.organizationId, refund.amountInr, refund.reason, now]
    );
    await client.query("COMMIT");
    return refund;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listRefundRequests(filters?: {
  organizationId?: string;
  userId?: string;
}): Promise<RefundRequest[]> {
  const pool = getPool();
  if (!pool) {
    let list = getMemoryStore().refunds.slice();
    if (filters?.organizationId) list = list.filter((r) => r.organizationId === filters.organizationId);
    if (filters?.userId) list = list.filter((r) => r.userId === filters.userId);
    return list;
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters?.organizationId) {
    params.push(filters.organizationId);
    clauses.push(`organization_id = $${params.length}`);
  }
  if (filters?.userId) {
    params.push(filters.userId);
    clauses.push(`user_id = $${params.length}`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const res = await pool.query(`SELECT * FROM refund_requests ${where} ORDER BY created_at DESC`, params);
  return res.rows.map((r) => ({
    id: String(r.id),
    bookingId: String(r.booking_id),
    userId: r.user_id ? String(r.user_id) : null,
    organizationId: r.organization_id ? String(r.organization_id) : null,
    amountInr: Number(r.amount_inr),
    reason: String(r.reason),
    status: r.status as RefundRequest["status"],
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString()
  }));
}

export async function decideRefundRequest(
  refundId: string,
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<RefundRequest> {
  const input = decideRefundSchema.parse(rawInput);
  const now = new Date().toISOString();

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const refund = store.refunds.find((r) => r.id === refundId);
    if (!refund) throw new Error("Refund request not found.");
    if (!canTransitionRefundStatus(refund.status, input.status)) {
      throw new Error(`Invalid refund transition from ${refund.status} to ${input.status}.`);
    }
    const before = { ...refund };
    refund.status = input.status;
    refund.reviewedBy = actor.id;
    refund.resolutionNote = input.resolutionNote ?? null;
    refund.updatedAt = now;

    const booking = store.bookings.find((b) => b.id === refund.bookingId);
    if (booking) {
      if (input.status === "PROCESSED") {
        booking.status = "REFUNDED";
        booking.paymentStatus = "REFUNDED";
        for (const t of store.tickets) {
          if (t.bookingId === booking.id && t.status === "VALID") t.status = "CANCELLED";
        }
        const evt = store.events.find((e) => e.id === booking.eventId);
        if (evt) {
          for (const item of booking.items) {
            const tier = evt.tiers.find((t) => t.id === item.tierId);
            if (tier) tier.remainingQuota += item.quantity;
          }
        }
        store.ledger.unshift({
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: refund.organizationId,
          bookingId: refund.bookingId,
          refundId: refund.id,
          settlementId: null,
          entryType: "REFUND_DEBIT",
          amountInr: -refund.amountInr,
          currency: "INR",
          mode: "DEMO_LEDGER",
          note: `Demo refund processed for ${booking.referenceCode}`,
          createdAt: now
        });
        await reverseCommissionForBookingTx(booking.id, `Refund processed (${refund.id})`, undefined, {
          refundedInr: refund.amountInr,
          paidInr: booking.totalInr,
          refundKey: `refund:${refund.id}`
        });
      } else if (input.status === "REJECTED") {
        const isPaid =
          booking.paymentChannel === "ORGANISER_UPI" ||
          booking.paymentChannel === "ORGANISER_CASH" ||
          booking.paymentMode === "DIRECT_ORGANISER_UPI";
        booking.status = isPaid ? "CONFIRMED" : "CONFIRMED_DEMO";
      }
    }
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: `REFUND_${input.status}`,
      targetType: "refund_request",
      targetId: refund.id,
      beforeJson: before,
      afterJson: refund
    });
    return refund;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rRes = await client.query("SELECT * FROM refund_requests WHERE id = $1 FOR UPDATE", [refundId]);
    if (rRes.rowCount === 0) throw new Error("Refund request not found.");
    const row = rRes.rows[0];
    const currentStatus = String(row.status) as RefundRequest["status"];
    if (!canTransitionRefundStatus(currentStatus, input.status)) {
      throw new Error(`Invalid refund transition from ${currentStatus} to ${input.status}.`);
    }
    const upd = await client.query(
      `UPDATE refund_requests SET status = $2, reviewed_by = $3, resolution_note = $4, updated_at = $5
       WHERE id = $1 RETURNING *`,
      [refundId, input.status, actor.id, input.resolutionNote ?? null, now]
    );
    const bookingId = String(row.booking_id);
    if (input.status === "PROCESSED") {
      await client.query(
        "UPDATE bookings SET status = 'REFUNDED', payment_status = 'REFUNDED' WHERE id = $1",
        [bookingId]
      );
      await client.query(
        "UPDATE tickets SET status = 'CANCELLED' WHERE booking_id = $1 AND status = 'VALID'",
        [bookingId]
      );
      const itemRes = await client.query("SELECT tier_id, quantity FROM booking_items WHERE booking_id = $1", [bookingId]);
      for (const item of itemRes.rows) {
        await client.query(
          "UPDATE ticket_tiers SET remaining_quota = remaining_quota + $1 WHERE id = $2",
          [Number(item.quantity), String(item.tier_id)]
        );
      }
      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, booking_id, refund_id, entry_type, amount_inr, note)
         VALUES ($1,$2,$3,$4,'REFUND_DEBIT',$5,$6)`,
        [
          `led_${crypto.randomUUID().slice(0, 10)}`,
          row.organization_id ? String(row.organization_id) : null,
          bookingId,
          refundId,
          -Number(row.amount_inr),
          `Demo refund processed (${refundId})`
        ]
      );
      const paidRes = await client.query("SELECT total_inr FROM bookings WHERE id = $1", [bookingId]);
      await reverseCommissionForBookingTx(bookingId, `Refund processed (${refundId})`, client, {
        refundedInr: Number(row.amount_inr),
        paidInr: Number(paidRes.rows[0]?.total_inr ?? row.amount_inr),
        refundKey: `refund:${refundId}`
      });
    } else if (input.status === "REJECTED") {
      await client.query(
        `UPDATE bookings
         SET status = CASE
           WHEN payment_channel IN ('ORGANISER_UPI', 'ORGANISER_CASH') OR payment_mode = 'DIRECT_ORGANISER_UPI'
             THEN 'CONFIRMED'
           ELSE 'CONFIRMED_DEMO'
         END
         WHERE id = $1`,
        [bookingId]
      );
    }
    await client.query("COMMIT");

    const updated = upd.rows[0];
    const result: RefundRequest = {
      id: String(updated.id),
      bookingId: String(updated.booking_id),
      userId: updated.user_id ? String(updated.user_id) : null,
      organizationId: updated.organization_id ? String(updated.organization_id) : null,
      amountInr: Number(updated.amount_inr),
      reason: String(updated.reason),
      status: updated.status as RefundRequest["status"],
      reviewedBy: updated.reviewed_by ? String(updated.reviewed_by) : null,
      resolutionNote: updated.resolution_note ? String(updated.resolution_note) : null,
      createdAt: new Date(String(updated.created_at)).toISOString(),
      updatedAt: new Date(String(updated.updated_at)).toISOString()
    };
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: `REFUND_${input.status}`,
      targetType: "refund_request",
      targetId: refundId,
      beforeJson: { status: currentStatus },
      afterJson: result
    });
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listSavedItems(userId: string): Promise<SavedItem[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().savedItems.filter((s) => s.userId === userId);
  }
  const res = await pool.query("SELECT * FROM saved_items WHERE user_id = $1 ORDER BY created_at DESC", [userId]);
  return res.rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    itemType: r.item_type as SavedItem["itemType"],
    itemSlug: String(r.item_slug),
    createdAt: new Date(String(r.created_at)).toISOString()
  }));
}

export async function toggleSavedItem(
  userId: string,
  itemType: SavedItem["itemType"],
  itemSlug: string
): Promise<{ saved: boolean; items: SavedItem[] }> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const idx = store.savedItems.findIndex(
      (s) => s.userId === userId && s.itemType === itemType && s.itemSlug === itemSlug
    );
    if (idx >= 0) {
      store.savedItems.splice(idx, 1);
      return { saved: false, items: await listSavedItems(userId) };
    }
    store.savedItems.unshift({
      id: `sav_${crypto.randomUUID().slice(0, 10)}`,
      userId,
      itemType,
      itemSlug,
      createdAt: new Date().toISOString()
    });
    return { saved: true, items: await listSavedItems(userId) };
  }

  const existing = await pool.query(
    "SELECT id FROM saved_items WHERE user_id = $1 AND item_type = $2 AND item_slug = $3",
    [userId, itemType, itemSlug]
  );
  if ((existing.rowCount ?? 0) > 0) {
    await pool.query("DELETE FROM saved_items WHERE id = $1", [String(existing.rows[0].id)]);
    return { saved: false, items: await listSavedItems(userId) };
  }
  await pool.query(
    `INSERT INTO saved_items (id, user_id, item_type, item_slug) VALUES ($1,$2,$3,$4)`,
    [`sav_${crypto.randomUUID().slice(0, 10)}`, userId, itemType, itemSlug]
  );
  return { saved: true, items: await listSavedItems(userId) };
}
