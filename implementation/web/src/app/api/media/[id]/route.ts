import { readFile } from "@/lib/marketplace/organisers";

export const dynamic = "force-dynamic";
/** Event photos only. ID photos are never served here (see /api/market/id-photo). */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params, f = id.startsWith("ev_") ? await readFile(id) : null;
  if (!f || f.kind !== "EVENT") return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(f.bytes), { headers: { "Content-Type": f.type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "public, max-age=31536000, immutable" } });
}
