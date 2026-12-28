import { NextResponse } from "next/server";
import { getSessionCookieName } from "@/lib/auth";
import { targetHostForSurface } from "@/lib/hostRouting";
import { loginWithWhatsAppCode, loginWithWhatsAppToken, sendLoginCode } from "@/lib/marketplace/login";
import { saveContact } from "@/lib/marketplace/contacts";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";
import { shouldUseSecureCookie } from "@/lib/runtimeEnv";
import { setSignedInHint } from "@/lib/signedInHint";

export const dynamic = "force-dynamic";
const page = (title: string, body: string, status = 200) =>
  new NextResponse(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><body style="margin:0;font:500 16px/1.5 Inter,system-ui,sans-serif;background:#f6f7fb;color:#111319"><main style="max-width:380px;margin:18vh auto 0;padding:28px 22px;background:#fff;border:1px solid #e4e6f0;border-radius:24px;text-align:center"><h1 style="font-size:24px;margin:0 0 8px">${title}</h1>${body}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "same-origin" } });

/** The link opens this page. Only the button logs in, so WhatsApp's link preview can never use the link up. */
export function GET(request: Request) {
  const t = new URL(request.url).searchParams.get("t") ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return page("Link not valid", "<p>Please send LOGIN again on WhatsApp.</p>", 400);
  return page("Welcome to NIGHTLIFEZ", `<p>Tap to open your account.</p><form method="post"><input type="hidden" name="t" value="${t}"><button style="width:100%;min-height:52px;border:0;border-radius:99px;background:#1f4fe0;color:#fff;font:700 17px Inter,system-ui,sans-serif">Continue</button></form>`);
}
export async function POST(request: Request) {
  if (!(await checkSharedRateLimit(`market-login:${getTrustedClientIp(request)}`, 40, 60_000))) return page("Please wait", "<p>Too many tries. Please try again in a minute.</p>", 429);
  const partner = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").startsWith("partner.");
  // the number goes into the contact book, organisers and guests apart. A fault here never stops a login
  const keep = (k: { phone: string; admin: boolean }) => k.admin ? Promise.resolve() : saveContact(k.phone, partner ? "ORGANISER" : "GUEST", "", "Login").catch((e) => console.error("[contacts]", e instanceof Error ? e.message : e));
  const cookie = (res: NextResponse, token: string, admin: boolean) => {
    const secure = shouldUseSecureCookie(request);
    res.cookies.set(getSessionCookieName(), token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 60 * 60 * 24 * (admin ? 7 : 30) });
    setSignedInHint(res, secure);
    res.headers.set("cache-control", "no-store");
    return res;
  };
  if (request.headers.get("content-type")?.startsWith("application/json")) { // a computer: phone number and 6 digits
    try {
      const b = (await request.json()) as { phone?: string; code?: string; send?: boolean };
      if (b.send) {
        // each code can cost money, so one address gets few of them
        if (!(await checkSharedRateLimit(`market-otp:${getTrustedClientIp(request)}`, 10, 10 * 60_000))) throw new Error("Too many codes from here. Please use the green WhatsApp button.");
        await sendLoginCode(String(b.phone ?? "")); return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
      }
      const k = await loginWithWhatsAppCode(String(b.phone ?? ""), String(b.code ?? ""));
      await keep(k);
      return cookie(NextResponse.json({ ok: true }), k.token, k.admin);
    } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Login failed." }, { status: 400, headers: { "cache-control": "no-store" } }); }
  }
  try {
    const k = await loginWithWhatsAppToken(String((await request.formData()).get("t") ?? "")), { token, admin } = k; await keep(k);
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "", proto = new URL(request.url).protocol;
    // on the organisers' address everybody opens the organiser page, also the owner of NIGHTLIFEZ
    // on nightlifez.com a guest opens his tickets; there he can switch to his events
    if (!admin && /^(www\.)?nightlifez\.com$/.test(host.split(":")[0]!)) return cookie(NextResponse.redirect(new URL("/bookings", `${proto}//${host}`), 303), token, admin);
    const surface = admin && !host.startsWith("partner.") ? "admin" : "partner", target = targetHostForSurface(surface, host);
    // The cookie belongs to this host. The assistant sends the owner to admin. and organisers to partner., so they already match.
    const res = NextResponse.redirect(target === host ? `${proto}//${target}/` : new URL(surface === "admin" ? "/admin" : "/organiser/sell", `${proto}//${host}`), 303);
    return cookie(res, token, admin);
  } catch (e) {
    return page("Please log in again", `<p>${(e instanceof Error ? e.message : "Login failed.").replace(/[<>&"]/g, "")}</p>`, 400);
  }
}
