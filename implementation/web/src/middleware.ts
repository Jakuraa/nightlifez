import { NextResponse, type NextRequest } from "next/server";
import { adRedirect } from "@/lib/insights/ads";
import { CITY_COOKIE, CITY_COOKIE_MAX_AGE_S } from "@/lib/cityRoutes";
import { decideCityRouting } from "@/lib/cityRouting";
import { classifyHost, isTrustedMutationOrigin, targetHostForSurface } from "@/lib/hostRouting";
import { isMarketplaceMode } from "@/lib/marketplace/config";
import { isDemoMode, isProductionRuntime } from "@/lib/runtimeEnv";
import { setSignedInHint, SIGNED_IN_HINT_COOKIE } from "@/lib/signedInHint";

// Same names as SESSION_COOKIE_NAME / DEMO_SESSION_COOKIE_NAME in lib/auth.ts (which imports
// node:crypto and so cannot load at the edge); tests/session-hint.test.ts keeps them equal.
const SESSION_COOKIE_NAME = "nlz_session";
const DEMO_SESSION_COOKIE_NAME = "nlz_demo_session";

const LEGAL_PAGE_PREFIXES = ["/privacy", "/terms", "/organiser-terms", "/how-it-works", "/data-deletion"];

const ADMIN_ALLOWED_PREFIXES = [
  "/admin",
  "/account",
  "/policies",
  "/report",
  ...LEGAL_PAGE_PREFIXES,
  "/api/admin",
  "/api/hit",
  "/api/market",
  "/api/media",
  "/api/auth",
  "/api/demo/status",
  "/api/locations",
  "/api/notifications",
  "/api/refunds",
  "/api/support",
  "/api/health",
  "/api/ready"
];
const PARTNER_ALLOWED_PREFIXES = [
  "/organiser",
  "/promoter",
  "/venue-portal",
  "/staff",
  "/account",
  "/policies",
  "/report",
  ...LEGAL_PAGE_PREFIXES,
  "/api/organiser",
  "/api/hit",
  "/api/market",
  "/api/media",
  "/api/promoter",
  "/api/venue-portal",
  "/api/staff",
  "/api/auth",
  "/api/demo/status",
  "/api/locations",
  "/api/notifications",
  "/api/refunds",
  "/api/events",
  "/api/venues",
  "/api/health",
  "/api/ready"
];
const PUBLIC_ONLY_PREFIXES = [
  "/events",
  "/trips",
  "/exclusive-access",
  "/memberships",
  "/dining",
  "/movies",
  "/play",
  "/bookings",
  "/checkout",
  "/search",
  "/venues",
  "/artists",
  "/o"
];

const PARTNER_ONLY_PREFIXES = ["/organiser", "/promoter", "/venue-portal", "/staff"];

function startsWithAny(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Bare / and /events on the consumer hosts: see decideCityRouting (no database, no fetch). */
function cityRouting(request: NextRequest): NextResponse | null {
  const decision = decideCityRouting(request.nextUrl.pathname, request.nextUrl.search, request.cookies.get(CITY_COOKIE)?.value);
  if (!decision) return null;
  const url = request.nextUrl.clone();
  url.pathname = decision.pathname;
  url.search = decision.search;
  if (decision.kind === "rewrite") return NextResponse.rewrite(url);
  const res = NextResponse.redirect(url, decision.status);
  if (decision.setCityCookieAll) {
    res.headers.set("Cache-Control", "no-store");
    res.cookies.set(CITY_COOKIE, "all", { path: "/", maxAge: CITY_COOKIE_MAX_AGE_S, sameSite: "lax" });
  }
  return res;
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Skip static assets and internal Next.js routes
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/art") ||
    pathname.startsWith("/brand") ||
    pathname.startsWith("/icons") ||
    pathname.startsWith("/.well-known") ||
    pathname === "/favicon.ico" ||
    pathname === "/apple-touch-icon.png" ||
    pathname === "/og-nightlifez.png" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/organiser.webmanifest" ||
    pathname === "/sw.js" ||
    pathname === "/offline"
  ) {
    return NextResponse.next();
  }

  const hostHeader = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const surface = classifyHost(hostHeader);
  const demoEnvActive = isDemoMode();
  const prodRuntime = isProductionRuntime();

  // Fail closed against cross-environment host/database mismatch. Runs on every path of the
  // admin/partner/demo hosts, and on the consumer host for every API, checkout, booking,
  // account and portal path (see config.matcher): a misconfigured deployment cannot take a
  // booking or payment. Cached catalogue pages on the consumer host are served from the CDN
  // without middleware.
  if (surface === "demo" && prodRuntime) {
    return NextResponse.json(
      { error: "Forbidden: demo host cannot serve production runtime." },
      { status: 403 }
    );
  }
  if (demoEnvActive && (surface === "public" || surface === "partner" || surface === "admin")) {
    return NextResponse.json(
      { error: "Forbidden: production/partner host cannot run in DEMO mode." },
      { status: 403 }
    );
  }

  // Protect state-changing API mutations against untrusted cross-origin CORS/CSRF (webhooks use HMAC sig)
  if (
    pathname.startsWith("/api/") &&
    !pathname.startsWith("/api/webhooks/") &&
    ["POST", "PUT", "PATCH", "DELETE"].includes(request.method.toUpperCase())
  ) {
    if (!isTrustedMutationOrigin(request)) {
      return NextResponse.json(
        { error: "Forbidden: cross-origin state modification rejected by origin policy." },
        { status: 403 }
      );
    }
  }

  // Admin, partner and demo hosts are never crawled (public/robots.txt is for the consumer host).
  if (pathname === "/robots.txt" && (surface === "admin" || surface === "partner" || surface === "demo")) {
    return new NextResponse("User-agent: *\nDisallow: /\n", {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Robots-Tag": "noindex, nofollow" }
    });
  }

  // Marketplace mode sells one list of events: the older trips and membership shops are closed.
  if (isMarketplaceMode() && (startsWithAny(pathname, ["/trips", "/exclusive-access", "/memberships"]))) {
    const url = request.nextUrl.clone();
    url.pathname = "/events";
    url.search = pathname.startsWith("/trips") ? "?category=experiences" : "";
    return NextResponse.redirect(url, 307);
  }

  // One organiser tool. The older organiser, promoter, venue, creator and staff pages collect money another way and are closed.
  if (isMarketplaceMode() && startsWithAny(pathname, ["/organiser", "/promoter", "/venue-portal", "/creator", "/staff"]) && !startsWithAny(pathname, ["/organiser/sell"])) {
    const url = request.nextUrl.clone();
    url.pathname = "/organiser/sell"; url.search = "";
    if (pathname.startsWith("/staff")) url.hash = "door";
    return NextResponse.redirect(url, 307);
  }

  // Canonicalize legacy /memberships path to /exclusive-access
  if (pathname === "/memberships") {
    const url = request.nextUrl.clone();
    url.pathname = "/exclusive-access";
    return NextResponse.redirect(url, { status: 308 });
  }

  // Public consumer domain (nightlifez.com): strictly consumer experience. In marketplace mode one address serves
  // buyers, organisers and the owner; every page and API there checks the login itself.
  if (surface === "public" && !isMarketplaceMode()) {
    if (startsWithAny(pathname, PARTNER_ONLY_PREFIXES)) {
      const targetProto = request.nextUrl.protocol || "https:";
      const partnerHost = targetHostForSurface("partner", hostHeader);
      return NextResponse.redirect(`${targetProto}//${partnerHost}${pathname}${search}`, { status: 307 });
    }
    if (pathname === "/admin" || pathname.startsWith("/admin/")) {
      const targetProto = request.nextUrl.protocol || "https:";
      const adminHost = targetHostForSurface("admin", hostHeader);
      return NextResponse.redirect(`${targetProto}//${adminHost}${pathname}${search}`, { status: 307 });
    }
  }

  // Instagram ads: /go, or any page opened with an ad's own number, leads to that ad's own event page.
  if (surface !== "admin" && surface !== "partner") {
    const ad = adRedirect(pathname, request.nextUrl.searchParams);
    if (ad) {
      const url = request.nextUrl.clone(), old = request.nextUrl.searchParams, q = new URLSearchParams({ utm_source: "instagram", utm_medium: "paid", utm_content: ad.source });
      for (const k of ["fbclid", "me"]) if (old.get(k)) q.set(k, old.get(k)!.slice(0, 400));
      url.pathname = ad.pathname; url.search = q.toString();
      const res = NextResponse.redirect(url, 302);
      res.headers.set("Cache-Control", "no-store");
      return res;
    }
  }

  // Consumer hosts: city cookie rewrite / old ?city= links (see cityRouting).
  if (surface !== "admin" && surface !== "partner") {
    const cityRes = cityRouting(request);
    if (cityRes) return cityRes;
  }

  // Enforce strict surface routing when on dedicated admin or partner hostnames
  if (surface === "admin") {
    if (pathname === "/" || pathname === "") {
      const url = request.nextUrl.clone();
      if (isMarketplaceMode()) {
        url.pathname = "/admin";
        return NextResponse.redirect(url, 307);
      }
      url.pathname = "/admin";
      const res = NextResponse.rewrite(url);
      res.headers.set("x-nlz-surface", "admin");
      res.headers.set("Cache-Control", "no-store");
      return res;
    }
    if (pathname === "/login") {
      const url = request.nextUrl.clone();
      url.pathname = "/account";
      return NextResponse.rewrite(url);
    }
    if (pathname.startsWith("/api/organiser") || pathname.startsWith("/api/promoter") || pathname.startsWith("/api/venue-portal")) {
      return NextResponse.json({ error: "Partner API is unavailable on the Admin host." }, { status: 403 });
    }
    if (!startsWithAny(pathname, ADMIN_ALLOWED_PREFIXES)) {
      const targetProto = request.nextUrl.protocol || "https:";
      const destSurface = startsWithAny(pathname, PARTNER_ONLY_PREFIXES) ? "partner" : "public";
      const targetHost = targetHostForSurface(destSurface, hostHeader);
      return NextResponse.redirect(`${targetProto}//${targetHost}${pathname}${search}`, { status: 307 });
    }
  }

  if (surface === "partner") {
    if (pathname === "/" || pathname === "") {
      const url = request.nextUrl.clone();
      if (isMarketplaceMode()) {
        url.pathname = "/organiser/sell";
        return NextResponse.redirect(url, 307);
      }
      url.pathname = "/organiser";
      const res = NextResponse.rewrite(url);
      res.headers.set("x-nlz-surface", "partner");
      return res;
    }
    if (pathname === "/venue") {
      const url = request.nextUrl.clone();
      url.pathname = "/venue-portal";
      return NextResponse.rewrite(url);
    }
    if (pathname === "/login") {
      const url = request.nextUrl.clone();
      url.pathname = "/account";
      return NextResponse.rewrite(url);
    }
    if (pathname.startsWith("/api/admin")) {
      return NextResponse.json({ error: "Admin API is forbidden on the Partner host." }, { status: 403 });
    }
    if (pathname.startsWith("/admin")) {
      const targetProto = request.nextUrl.protocol || "https:";
      const adminHost = targetHostForSurface(isMarketplaceMode() ? "public" : "admin", hostHeader);
      return NextResponse.redirect(`${targetProto}//${adminHost}${pathname}${search}`, { status: 307 });
    }
    if (startsWithAny(pathname, PUBLIC_ONLY_PREFIXES)) {
      const targetProto = request.nextUrl.protocol || "https:";
      const publicHost = targetHostForSurface("public", hostHeader);
      return NextResponse.redirect(`${targetProto}//${publicHost}${pathname}${search}`, { status: 307 });
    }
    if (!startsWithAny(pathname, PARTNER_ALLOWED_PREFIXES)) {
      const url = request.nextUrl.clone();
      url.pathname = "/organiser";
      return NextResponse.redirect(url, { status: 307 });
    }
  }

  const res = NextResponse.next();
  // A browser signed in before the nlz_si hint existed (or that lost it) gets it back here, from
  // the session cookie's presence alone (no lookup). Without it the browser would skip its own
  // session lookup. The hint authorises nothing.
  if (
    (request.cookies.has(SESSION_COOKIE_NAME) || request.cookies.has(DEMO_SESSION_COOKIE_NAME)) &&
    !request.cookies.has(SIGNED_IN_HINT_COOKIE)
  ) {
    setSignedInHint(res, request.nextUrl.protocol === "https:");
  }
  res.headers.set("x-nlz-surface", surface);
  if (demoEnvActive || surface === "demo" || surface === "admin" || surface === "partner") {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  if (demoEnvActive || surface === "demo") {
    res.headers.set("x-nlz-demo-mode", "true");
  }
  if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin") || pathname.startsWith("/api/demo")) {
    res.headers.set("Cache-Control", "no-store");
  }
  return res;
}

// Middleware runs only where it has work to do: every middleware run is a billed invocation, and
// it runs before the CDN cache. Entries are OR'd. tests/middleware-scope.test.ts pins this list.
//  1. admin./partner./demo. hosts: every path except static files and cron (surface routing,
//     host/runtime fail-closed guards, noindex).
//  2. "/" and "/events" on any host: the city-cookie rewrite and old ?city= redirects.
//  3. Protected, personal and transactional pages: public-host -> partner/admin redirects,
//     /memberships redirect, and the nlz_si hint restore for people already signed in. This
//     includes the R2.5 creator portal (/creator) and creator links (/r/<handle>/...), which
//     set the attribution cookie and redirect: they keep the host/runtime fail-closed guards.
//  4. /api/* except /api/cron/* and the CDN-cached public catalogue GETs (/api/events,
//     /api/events/<slug>, /api/locations): the cross-origin mutation check stays on every write.
// NOT matched on consumer hosts: static files, images, the cached catalogue pages (/c/*,
// /events/<slug>, /venues/*, /artists/*, /o/*, policies), /api/cron and the cached APIs.
export const config = {
  matcher: [
    {
      source:
        "/((?!_next/static|_next/image|art/|brand/|icons/|\\.well-known/|favicon\\.ico|apple-touch-icon\\.png|og-nightlifez\\.png|manifest\\.webmanifest|organiser\\.webmanifest|sw\\.js|api/cron/).*)",
      has: [{ type: "host", value: "(?:admin|partner|demo)\\..*" }]
    },
    "/",
    "/events",
    "/go",
    { source: "/events/:slug", has: [{ type: "query", key: "utm_content" }] },
    { source: "/c/:path*", has: [{ type: "query", key: "utm_content" }] },
    "/admin/:path*",
    "/organiser/:path*",
    "/promoter/:path*",
    "/creator/:path*",
    "/r/:path*",
    "/venue-portal/:path*",
    "/staff/:path*",
    "/memberships",
    "/account/:path*",
    "/bookings/:path*",
    "/checkout/:path*",
    "/events/:slug/book",
    "/exclusive-access/:path*",
    "/trips/:path*",
    "/api/((?!cron/|events$|events/[^/]+$|locations$).*)"
  ]
};
