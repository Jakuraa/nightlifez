import { NextResponse } from "next/server";
import { getSessionCookieName } from "@/lib/auth";
import { targetHostForSurface } from "@/lib/hostRouting";
import { loginWithWhatsAppToken } from "@/lib/marketplace/login";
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
  return page("Welcome to NIGHTLIFEZ", `<p>Tap to open your account.</p><form method="post"><input type="hidden" name="t" value="${t}"><button style="width:100%;min-height:52px;border:0;border-radius:99px;background:#5b3df5;color:#fff;font:700 17px Inter,system-ui,sans-serif">Continue</button></form>`);
}
export async function POST(request: Request) {
  if (!(await checkSharedRateLimit(`market-login:${getTrustedClientIp(request)}`, 10, 60_000))) return page("Please wait", "<p>Too many tries. Please try again in a minute.</p>", 429);
  try {
    const { token, admin } = await loginWithWhatsAppToken(String((await request.formData()).get("t") ?? ""));
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "", proto = new URL(request.url).protocol;
    const surface = admin ? "admin" : "partner", target = targetHostForSurface(surface, host);
    // The cookie belongs to this host. The assistant sends the owner to admin. and organisers to partner., so they already match.
    const res = NextResponse.redirect(target === host ? `${proto}//${target}/` : new URL(admin ? "/admin/market" : "/organiser/sell", `${proto}//${host}`), 303);
    const secure = shouldUseSecureCookie(request);
    res.cookies.set(getSessionCookieName(), token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 60 * 60 * 24 * 7 });
    setSignedInHint(res, secure);
    res.headers.set("cache-control", "no-store");
    return res;
  } catch (e) {
    return page("Please log in again", `<p>${(e instanceof Error ? e.message : "Login failed.").replace(/[<>&"]/g, "")}</p>`, 400);
  }
}
