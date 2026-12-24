import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { readFile } from "@/lib/marketplace/organisers";

export const dynamic = "force-dynamic";
/** An organiser's ID photo, for the owner's check only. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!assertAuthorized(await getSessionFromRequest(request), "platform:orgs:approve").ok) return new Response("Not found", { status: 404 });
  const f = await readFile((await context.params).id);
  if (!f || f.kind !== "ID") return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(f.bytes), { headers: { "Content-Type": f.type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store" } });
}
