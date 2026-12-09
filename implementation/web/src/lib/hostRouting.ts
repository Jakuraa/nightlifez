export type HostSurface = "public" | "admin" | "partner" | "demo" | "preview";

const PRODUCTION_PUBLIC_HOSTS = new Set(["nightlifez.com", "www.nightlifez.com"]);
const PRODUCTION_ADMIN_HOSTS = new Set(["admin.nightlifez.com"]);
const PRODUCTION_PARTNER_HOSTS = new Set(["partner.nightlifez.com"]);
const PRODUCTION_DEMO_HOSTS = new Set(["demo.nightlifez.com"]);

export function stripPort(hostHeader: string | null | undefined): string {
  if (!hostHeader) return "";
  const first = hostHeader.split(",")[0]?.trim().toLowerCase() ?? "";
  return first.replace(/:\d+$/, "");
}

export function isAllowedHost(hostHeader: string | null | undefined): boolean {
  const host = stripPort(hostHeader);
  if (!host) return false;
  if (
    PRODUCTION_PUBLIC_HOSTS.has(host) ||
    PRODUCTION_ADMIN_HOSTS.has(host) ||
    PRODUCTION_PARTNER_HOSTS.has(host) ||
    PRODUCTION_DEMO_HOSTS.has(host)
  ) {
    return true;
  }
  if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost")) {
    return true;
  }
  if (
    /^[a-z0-9-]+\.(?:vercel\.app|netlify\.app|onrender\.com|up\.railway\.app)$/.test(host) ||
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)?\.workers\.dev$/.test(host)
  ) {
    return true;
  }
  return false;
}

export function classifyHost(hostHeader: string | null | undefined): HostSurface {
  const host = stripPort(hostHeader);
  if (!host) return "preview";
  if (PRODUCTION_ADMIN_HOSTS.has(host) || host.startsWith("admin.")) {
    return "admin";
  }
  if (PRODUCTION_PARTNER_HOSTS.has(host) || host.startsWith("partner.")) {
    return "partner";
  }
  if (PRODUCTION_DEMO_HOSTS.has(host) || host.startsWith("demo.")) {
    return "demo";
  }
  if (PRODUCTION_PUBLIC_HOSTS.has(host)) {
    return "public";
  }
  // Bare localhost / 127.0.0.1 / *.vercel.app remain backward-compatible preview hosts
  return "preview";
}

export function targetHostForSurface(
  surface: Exclude<HostSurface, "preview">,
  currentHostHeader?: string | null
): string {
  const raw = (currentHostHeader ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  const portMatch = raw.match(/:(\d+)$/);
  const portSuffix = portMatch ? `:${portMatch[1]}` : "";
  const hostNoPort = stripPort(raw);

  if (hostNoPort === "localhost" || hostNoPort.endsWith(".localhost")) {
    if (surface === "admin") return `admin.localhost${portSuffix}`;
    if (surface === "partner") return `partner.localhost${portSuffix}`;
    if (surface === "demo") return `demo.localhost${portSuffix}`;
    return `localhost${portSuffix}`;
  }
  if (surface === "admin") return "admin.nightlifez.com";
  if (surface === "partner") return "partner.nightlifez.com";
  if (surface === "demo") return "demo.nightlifez.com";
  return "nightlifez.com";
}

export function sanitizeRelativePath(pathInput: string | null | undefined, fallback = "/"): string {
  if (!pathInput) return fallback;
  const trimmed = pathInput.trim();
  // Block protocol-relative URLs (//evil.com), backslashes, or non-leading-slash paths
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  return trimmed;
}

export function isTrustedMutationOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser server/mobile client or same-origin navigation without Origin header
  try {
    const parsedOrigin = new URL(origin);
    const originHost = stripPort(parsedOrigin.host);
    const reqHost = stripPort(request.headers.get("x-forwarded-host") || request.headers.get("host"));
    if (originHost === reqHost) return true;
    // Never allow demo origin to mutate production or partner hosts
    if (PRODUCTION_DEMO_HOSTS.has(originHost) || originHost.startsWith("demo.")) {
      return false;
    }
    return (
      isAllowedHost(originHost) &&
      reqHost !== "" &&
      PRODUCTION_PUBLIC_HOSTS.has(reqHost) &&
      (PRODUCTION_ADMIN_HOSTS.has(originHost) || PRODUCTION_PARTNER_HOSTS.has(originHost))
    );
  } catch {
    return false;
  }
}
