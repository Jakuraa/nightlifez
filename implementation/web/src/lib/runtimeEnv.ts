/**
 * Centralized runtime environment classification.
 * Fails closed as Production whenever VERCEL_ENV="production", NIGHTLIFEZ_ENV="production",
 * or NODE_ENV="production" without an explicit non-production override (VERCEL_ENV="preview"/"development",
 * NIGHTLIFEZ_ENV="preview"/"development"/"test", or NIGHTLIFEZ_ALLOW_NONPROD_MODE="true").
 */
export function isProductionRuntime(): boolean {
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
