import { z } from "zod";
import { recordAuditLog } from "../authStore.ts";
import { extrasSchema } from "./events.ts";
import { db, tx, type Actor } from "./organisers.ts";

/** The organiser's own page, and what every new event starts with. */
export const settingsSchema = z.object({
  about: z.string().trim().max(400, "The text can have 400 letters.").default(""),
  instagram: z.string().trim().transform((s) => s.replace(/^.*instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "")).pipe(z.string().regex(/^([A-Za-z0-9._]{2,30})?$/, "This Instagram name does not look right.")).default(""),
  coverId: z.string().regex(/^(ev_[0-9a-f]{32})?$/).default(""),
  phone: extrasSchema.shape.phone,
  city: z.string().max(40).default("bengaluru"),
  refund: extrasSchema.shape.refund, closes: extrasSchema.shape.closes, showCount: extrasSchema.shape.showCount, noindex: extrasSchema.shape.noindex,
  /** the organiser owns a place: it is shown on his page and fills new events. Its photos stay, also when events are over */
  venue: z.object({ on: z.boolean().default(false), name: z.string().trim().max(80).default(""), address: z.string().trim().max(200).default(""), kind: z.string().max(40).default(""), about: z.string().trim().max(600, "The text about your place can have 600 letters.").default(""), people: z.number().int().min(0).max(100_000).default(0), hours: z.string().trim().max(120).default(""), has: z.array(z.string().trim().min(1).max(40)).max(16).default([]), map: extrasSchema.shape.map, photos: z.array(z.string().regex(/^ev_[0-9a-f]{32}$/)).max(8, "8 photos are the most.").default([]) }).default(() => ({ on: false, name: "", address: "", kind: "", about: "", people: 0, hours: "", has: [], map: "", photos: [] })),
  /** WhatsApp messages about sales */
  tellSales: z.boolean().default(true)
});
export type Settings = z.infer<typeof settingsSchema>;
export async function getSettings(orgId: string): Promise<Settings & { slug: string }> {
  const r = (await (await db()).query("SELECT g.slug, g.bio_intro, g.instagram_handle, g.cover_artwork_url, g.public_contact_phone, s.settings_json FROM organizations g LEFT JOIN organiser_settings s ON s.organization_id = g.id WHERE g.id = $1", [orgId])).rows[0];
  const p = settingsSchema.safeParse({ ...(r?.settings_json ?? {}), about: r?.bio_intro ?? "", instagram: r?.instagram_handle ?? "", phone: r?.public_contact_phone ?? "", coverId: /ev_[0-9a-f]{32}$/.exec(String(r?.cover_artwork_url ?? ""))?.[0] ?? "" });
  return { ...(p.success ? p.data : settingsSchema.parse({})), slug: String(r?.slug ?? "") };
}
export async function saveSettings(orgId: string, raw: unknown, actor: Actor, everywhere: boolean): Promise<void> {
  const p = settingsSchema.safeParse(raw); if (!p.success) throw new Error(p.error.issues[0]!.message);
  const { about, instagram, coverId, phone, ...rest } = p.data;
  const v = rest.venue; if (v.on) { if (v.name.length < 3) throw new Error("Please type the name of your place."); if (v.address.length < 10) throw new Error("Please type the full address of your place."); if (!v.photos.length) throw new Error("Please add at least one photo of your place."); }
  await tx(async (c) => {
    if (v.photos.length && (await c.query("SELECT 1 FROM media_files WHERE id = ANY($1::text[]) AND organization_id = $2 AND kind = 'EVENT'", [v.photos, orgId])).rowCount !== new Set(v.photos).size) throw new Error("Please add the photos of your place again.");
    if (coverId && !(await c.query("SELECT 1 FROM media_files WHERE id = $1 AND organization_id = $2 AND kind = 'EVENT'", [coverId, orgId])).rowCount) throw new Error("Please add the cover photo again.");
    await c.query("UPDATE organizations SET bio_intro = $2, instagram_handle = $3, cover_artwork_url = $4, public_contact_phone = $5 WHERE id = $1", [orgId, about || null, instagram || null, coverId ? `/api/media/${coverId}` : null, phone || null]);
    await c.query("INSERT INTO organiser_settings (organization_id, settings_json) VALUES ($1,$2) ON CONFLICT (organization_id) DO UPDATE SET settings_json = $2, updated_at = NOW()", [orgId, JSON.stringify(rest)]);
    if (everywhere && phone) await c.query("UPDATE events SET extra_json = jsonb_set(extra_json, '{phone}', to_jsonb($2::text)), updated_at = NOW() WHERE organization_id = $1 AND lifecycle_status <> 'CANCELLED' AND ends_at > NOW()", [orgId, phone]);
    await recordAuditLog({ actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: "ORGANISER_SETTINGS_CHANGED", targetType: "organization", targetId: orgId, afterJson: { everywhere, phone: Boolean(phone) } }, c);
  });
}
