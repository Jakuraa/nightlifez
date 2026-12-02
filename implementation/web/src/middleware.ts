import { NextResponse, type NextRequest } from "next/server";
import { classifyHost, isTrustedMutationOrigin, targetHostForSurface } from "@/lib/hostRouting";

const ADMIN_ALLOWED_PREFIXES = [
  "/admin",
  "/account",
  "/api/admin",
  "/api/auth",
  "/api/locations",
  "/api/notifications",
  "/api/refunds",
  "/api/support",
  "/api/health"
];
const PARTNER_ALLOWED_PREFIXES = [
  "/organiser",
  "/promoter",
  "/venue-portal",
  "/staff",
  "/account",
  "/api/organiser",
  "/api/promoter",
  "/api/venue-portal",
  "/api/staff",
  "/api/auth",
  "/api/locations",
  "/api/notifications",
  "/api/refunds",
  "/api/events",
  "/api/venues",
  "/api/health"
];
const PUBLIC_ONLY_PREFIXES = ["/events", "/trips", "/memberships", "/dining", "/movies", "/play", "/bookings", "/search", "/venues", "/artists", "/o"];

function startsWithAny(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Skip static assets and internal Next.js routes
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/art") ||
    pathname.startsWith("/.well-known") ||
    pathname === "/favicon.ico"
  ) {
    return NextResponse.next();
  }

  const hostHeader = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const surface = classifyHost(hostHeader);

  // Protect state-changing API mutations against untrusted cross-origin CORS/CSRF (Meta webhook uses HMAC sig)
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

  // Enforce strict surface routing when on dedicated admin or partner hostnames
  if (surface === "admin") {
    if (pathname === "/" || pathname === "") {
      const url = request.nextUrl.clone();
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
      const destSurface =
        pathname.startsWith("/organiser") || pathname.startsWith("/promoter") || pathname.startsWith("/venue-portal") || pathname.startsWith("/staff")
          ? "partner"
          : "public";
      const targetHost = targetHostForSurface(destSurface, hostHeader);
      return NextResponse.redirect(`${targetProto}//${targetHost}${pathname}${search}`, { status: 307 });
    }
  }

  if (surface === "partner") {
    if (pathname === "/" || pathname === "") {
      const url = request.nextUrl.clone();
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
      const adminHost = targetHostForSurface("admin", hostHeader);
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
  res.headers.set("x-nlz-surface", surface);
  if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin")) {
    res.headers.set("Cache-Control", "no-store");
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"]
};
