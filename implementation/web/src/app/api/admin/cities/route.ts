import { NextResponse } from "next/server";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";
import { z } from "zod";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest, recordAuditLog } from "@/lib/authStore";
import { ensureSchemaBootstrapped } from "@/lib/bootstrapDb";
import { getPool } from "@/lib/db";
import { getMemoryStore } from "@/lib/memoryStore";
import { listLocationDirectory } from "@/lib/repository";

const citySchema = z.object({
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(80),
  district: z.string().trim().max(80).optional().nullable(),
  localName: z.string().trim().max(120).optional().nullable(),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  countryCode: z.string().trim().length(2).default("IN"),
  parentSlug: z.string().trim().max(80).optional().nullable(),
  locationType: z.enum(["CITY", "TOWN", "LOCALITY"]).default("CITY"),
  locality: z.string().trim().max(120).optional(),
  isPopular: z.boolean().default(false)
});

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "platform:kpi:read");
  if (!auth.ok) return auth.response;
  const { searchParams } = new URL(request.url);
  const directory = await listLocationDirectory({
    q: searchParams.get("q") ?? undefined,
    letter: searchParams.get("letter") ?? undefined,
    limit: Number(searchParams.get("limit") ?? 150)
  });
  return NextResponse.json(directory);
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "platform:masterdata:manage");
  if (!auth.ok) return auth.response;

  try {
    const city = citySchema.parse(await request.json());
    const pool = getPool();
    const record = {
      id: `loc_manual_${city.slug}`,
      slug: city.slug,
      name: city.name,
      localName: city.localName ?? null,
      aliases: city.aliases ?? [],
      countryCode: city.countryCode.toUpperCase(),
      state: city.state,
      district: city.district ?? null,
      parentSlug: city.parentSlug ?? null,
      locationType: city.locationType,
      locality: city.locality ?? city.state,
      isActive: true,
      isPopular: city.isPopular,
      source: "ADMIN_MANUAL",
      importedAt: new Date().toISOString()
    };

    if (!pool) {
      const store = getMemoryStore();
      const idx = store.cities.findIndex((c) => c.slug === record.slug);
      if (idx >= 0) store.cities[idx] = { ...store.cities[idx], ...record };
      else store.cities.push(record);
    } else {
      await ensureSchemaBootstrapped(pool);
      await pool.query(
        `INSERT INTO cities (
           id, slug, name, local_name, aliases_json, country_code, state, district,
           parent_slug, location_type, locality, is_active, is_popular, source, imported_at
         ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,TRUE,$12,'ADMIN_MANUAL',NOW())
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name,
           local_name = COALESCE(EXCLUDED.local_name, cities.local_name),
           aliases_json = EXCLUDED.aliases_json,
           country_code = EXCLUDED.country_code,
           state = EXCLUDED.state,
           district = COALESCE(EXCLUDED.district, cities.district),
           parent_slug = COALESCE(EXCLUDED.parent_slug, cities.parent_slug),
           location_type = EXCLUDED.location_type,
           locality = EXCLUDED.locality,
           is_popular = EXCLUDED.is_popular,
           is_active = TRUE,
           imported_at = NOW()`,
        [
          record.id,
          record.slug,
          record.name,
          record.localName,
          JSON.stringify(record.aliases),
          record.countryCode,
          record.state,
          record.district,
          record.parentSlug,
          record.locationType,
          record.locality,
          record.isPopular
        ]
      );
    }

    await recordAuditLog({
      actorUserId: session.user!.id,
      actorEmail: session.user!.email,
      actorRole: session.roles[0] ?? "platform_operations",
      action: "MASTER_CITY_UPSERT",
      targetType: "city",
      targetId: record.slug,
      afterJson: record
    });
    invalidatePublicCatalog();
    return NextResponse.json({ city: record }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not save city";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
