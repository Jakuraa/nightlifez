/**
 * Centralized runtime environment classification.
 *
 * - Demo mode (`NIGHTLIFEZ_DEMO_MODE === "true"`): isolated practice environment.
 *   Never treated as production runtime even if hosted on a Vercel production branch.
 * - Production runtime: fails closed whenever `VERCEL_ENV="production"`,
 *   `NIGHTLIFEZ_ENV="production"`, or `NODE_ENV="production"` without an explicit
 *   non-production override.
 */
export function isDemoMode(): boolean {
  return process.env.NIGHTLIFEZ_DEMO_MODE?.trim().toLowerCase() === "true";
}

export function isProductionRuntime(): boolean {
  if (isDemoMode()) return false;

  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv === "production") return true;
  if (vercelEnv === "preview" || vercelEnv === "development") return false;

  const nlzEnv = process.env.NIGHTLIFEZ_ENV?.trim().toLowerCase();
  if (nlzEnv === "production") return true;
  if (nlzEnv === "preview" || nlzEnv === "development" || nlzEnv === "test") return false;

  if (process.env.NODE_ENV === "production" && process.env.NIGHTLIFEZ_ALLOW_NONPROD_MODE !== "true") {
    return true;
  }

  return false;
}

export function isNonProductionEnvironment(): boolean {
  return !isProductionRuntime();
}

export function getRuntimeEnvironmentLabel(): "demo" | "production" | "preview" {
  if (isDemoMode()) return "demo";
  if (isProductionRuntime()) return "production";
  return "preview";
}

export function assertDemoDatabaseIsolation(): void {
  if (!isDemoMode()) return;
  const demoUrl = process.env.DATABASE_URL?.trim();
  const prodUrl = process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL?.trim();
  if (demoUrl && prodUrl && demoUrl === prodUrl) {
    throw new Error("SECURITY VIOLATION: Demo DATABASE_URL must never match NIGHTLIFEZ_PRODUCTION_DATABASE_URL.");
  }
  const prodProjectId = process.env.NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID?.trim();
  const currentProjectId = process.env.NEON_PROJECT_ID?.trim();
  if (prodProjectId && currentProjectId && prodProjectId === currentProjectId) {
    throw new Error("SECURITY VIOLATION: Demo environment must not point to the production Neon project.");
  }
}

export function shouldUseSecureCookie(request?: Request): boolean {
  if (isProductionRuntime()) return true;
  if (request) {
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (proto === "https") return true;
    if (request.url.startsWith("https://")) return true;
    return false;
  }
  return process.env.NODE_ENV === "production";
}
