/**
 * Organiser-managed mapping from WhatsApp Catalog products to NIGHTLIFEZ ticket tiers.
 * A catalog product is sellable on WhatsApp only once it is mapped here; unmapped products are
 * rejected at checkout with the exact catalog and product_retailer_id that is missing.
 * Prices are never stored here: the tier price is the selling price.
 */
import { ensureSchemaBootstrapped } from "../bootstrapDb.ts";
import { getPool } from "../db.ts";

export interface CatalogMapping {
  catalogId: string;
  productRetailerId: string;
  organizationId: string;
  eventId: string;
  tierId: string;
  active: boolean;
  updatedAt: string;
}

const ID = /^[A-Za-z0-9._:-]{1,100}$/;
const META_ID = /^[^\p{C}]{1,100}$/u;

function toMapping(r: Record<string, unknown>): CatalogMapping {
  return {
    catalogId: String(r.catalog_id),
    productRetailerId: String(r.product_retailer_id),
    organizationId: String(r.organization_id),
    eventId: String(r.event_id),
    tierId: String(r.tier_id),
    active: Boolean(r.active),
    updatedAt: new Date(String(r.updated_at)).toISOString()
  };
}

export async function listCatalogMappings(organizationId: string): Promise<CatalogMapping[]> {
  const pool = getPool();
  if (!pool) return [];
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    "SELECT * FROM whatsapp_catalog_products WHERE organization_id = $1 ORDER BY catalog_id, product_retailer_id",
    [organizationId]
  );
  return res.rows.map(toMapping);
}

export async function upsertCatalogMapping(
  raw: unknown,
  actorUserId: string | null
): Promise<CatalogMapping> {
  const pool = getPool();
  if (!pool) throw new Error("WhatsApp catalog mapping needs the database (DATABASE_URL).");
  await ensureSchemaBootstrapped(pool);
  const b = (raw ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");
  const input = {
    organizationId: s("organizationId"),
    catalogId: s("catalogId"),
    productRetailerId: s("productRetailerId"),
    eventId: s("eventId"),
    tierId: s("tierId"),
    active: b.active === undefined ? true : b.active === true
  };
  // Catalog and retailer IDs come from Meta Commerce Manager (content IDs may contain spaces and
  // punctuation); they are matched exactly as Meta sends them. Event and tier IDs are our own.
  for (const k of ["catalogId", "productRetailerId"] as const) {
    if (!META_ID.test(input[k])) throw new Error(`${k} is required (up to 100 visible characters, exactly as in Commerce Manager).`);
  }
  for (const k of ["eventId", "tierId"] as const) {
    if (!ID.test(input[k])) throw new Error(`${k} is required (letters, digits, . _ : - only).`);
  }
  const event = (await pool.query("SELECT id, organization_id FROM events WHERE id = $1", [input.eventId])).rows[0];
  if (!event || String(event.organization_id) !== input.organizationId) {
    throw new Error("Event not found for this organisation.");
  }
  const tier = await pool.query("SELECT 1 FROM ticket_tiers WHERE id = $1 AND event_id = $2", [input.tierId, input.eventId]);
  if ((tier.rowCount ?? 0) === 0) throw new Error("Ticket tier not found on this event.");

  const existing = (
    await pool.query("SELECT organization_id FROM whatsapp_catalog_products WHERE catalog_id = $1 AND product_retailer_id = $2", [
      input.catalogId,
      input.productRetailerId
    ])
  ).rows[0];
  if (existing && String(existing.organization_id) !== input.organizationId) {
    throw new Error("This catalog product is already mapped by another organisation.");
  }
  const res = await pool.query(
    `INSERT INTO whatsapp_catalog_products (catalog_id, product_retailer_id, organization_id, event_id, tier_id, active, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (catalog_id, product_retailer_id) DO UPDATE
       SET event_id = EXCLUDED.event_id, tier_id = EXCLUDED.tier_id, active = EXCLUDED.active, updated_at = NOW()
     WHERE whatsapp_catalog_products.organization_id = EXCLUDED.organization_id
     RETURNING *`,
    [input.catalogId, input.productRetailerId, input.organizationId, input.eventId, input.tierId, input.active, actorUserId]
  );
  if (!res.rows[0]) throw new Error("This catalog product is already mapped by another organisation.");
  return toMapping(res.rows[0]);
}
