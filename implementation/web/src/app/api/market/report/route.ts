import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { addCrash, addReport, myReports, writeBack } from "@/lib/marketplace/reports";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
const no = { "Cache-Control": "private, no-store" }, json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: no }), fail = (e: unknown) => { if (e instanceof Error && !(e as { code?: string }).code) return json({ error: e.message }, 400); console.error("[report]", e); return json({ error: "Please try again in a minute." }, 503); };
/** Everybody can tell us when something is wrong, with or without a login. */
export async function POST(request: Request) {
  const ip = getTrustedClientIp(request);
  if (Number(request.headers.get("content-length") ?? 0) > 3.5 * 1024 * 1024) return json({ error: "This photo is too big. Please use one below 3 MB." }, 413);
  try {
    if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      if (!(await checkSharedRateLimit(`report:${ip}`, 6, 10 * 60_000))) return json({ error: "Thank you, we have your reports. Please wait a few minutes before the next one." }, 429);
      const f = await request.formData(), file = f.get("file"); let x: Record<string, unknown>; try { x = JSON.parse(String(f.get("report") ?? "{}")) as Record<string, unknown>; } catch { return json({ error: "Please try again." }, 400); }
      return json(await addReport(await getSessionFromRequest(request), x as never, file instanceof File && file.size ? Buffer.from(await file.arrayBuffer()) : null));
    }
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (b.action === "crash") { if (await checkSharedRateLimit(`crash:${ip}`, 8, 10 * 60_000)) await addCrash(b); return json({ ok: true }); }
    if (!(await checkSharedRateLimit(`report-read:${ip}`, 60, 60_000))) return json({ error: "Please wait a minute." }, 429);
    const s = await getSessionFromRequest(request), me = s.user && s.user.status !== "SUSPENDED" ? s.user.id : null;
    if (b.action === "mine") return json({ reports: await myReports(me, Array.isArray(b.keys) ? (b.keys as { id: string; secret: string }[]) : []), login: Boolean(me) });
    if (b.action === "write") { if (!(await checkSharedRateLimit(`report:${ip}`, 6, 10 * 60_000))) return json({ error: "Please wait a few minutes." }, 429); await writeBack(me, String(b.id ?? ""), String(b.secret ?? ""), b.text); return json({ ok: true }); }
    return json({ error: "Unknown action." }, 400);
  } catch (e) { return fail(e); }
}
