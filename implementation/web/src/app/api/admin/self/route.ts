import { NextResponse } from "next/server";
import { extractSessionTokenFromRequest, hashSessionToken } from "@/lib/auth";
import { failed, gate, noStore } from "@/lib/admin/access";
import { freeNumber, movePhone, saveMail } from "@/lib/admin/people";
import { sendLoginCode } from "@/lib/marketplace/login";
import { db } from "@/lib/marketplace/organisers";
import { checkSharedRateLimit } from "@/lib/rateLimit";
import { normalizePhoneNumber } from "@nightlifez/shared";

export const dynamic = "force-dynamic";
/** The super admin's own login: number, mail address, and the devices that are logged in. */
export async function GET(request: Request) {
  const g = await gate(request, { boss: true }); if ("response" in g) return g.response;
  const token = hashSessionToken(extractSessionTokenFromRequest(request) ?? ""), pool = await db();
  const s = await pool.query("SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE token_hash = $2)::int AS here FROM sessions WHERE user_id = $1 AND expires_at > NOW()", [g.actor.id, token]);
  return NextResponse.json({ name: g.session.user!.fullName, phone: g.session.user!.phone, email: g.session.user!.email, main: g.access.main, others: s.rows[0].n - s.rows[0].here }, { headers: noStore });
}
export async function POST(request: Request) {
  const g = await gate(request, { boss: true }); if ("response" in g) return g.response;
  if (!(await checkSharedRateLimit(`self:${g.actor.id}`, 12, 10 * 60_000))) return failed("Too many tries. Please wait 10 minutes.", 429);
  const token = hashSessionToken(extractSessionTokenFromRequest(request) ?? "");
  try {
    const b = (await request.json()) as Record<string, unknown>;
    switch (b.action) {
      case "codes": {
        let next: string; try { next = normalizePhoneNumber(String(b.phone ?? "")); } catch { throw new Error("Please type the 10-digit WhatsApp number."); }
        if (!g.session.user!.phone) throw new Error("This account has no phone number."); await freeNumber(next, g.actor.id);
        await sendLoginCode(next); await sendLoginCode(g.session.user!.phone); return NextResponse.json({ ok: true }, { headers: noStore });
      }
      case "phone": return NextResponse.json({ ok: true, ...(await movePhone(g.actor.id, token, b, g.actor)) }, { headers: noStore });
      case "email": await saveMail(g.actor.id, b.email, g.actor); return NextResponse.json({ ok: true }, { headers: noStore });
      case "others": await (await db()).query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [g.actor.id, token]); return NextResponse.json({ ok: true }, { headers: noStore });
      default: return failed("Unknown action.");
    }
  } catch (e) { return failed(e); }
}
