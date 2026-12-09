/**
 * Device-lab pages (/lab/*) exist only for Preview testing on real phones.
 *
 * Stricter than isProductionRuntime(): VERCEL_ENV=production always closes the lab, even in
 * demo mode. No imports, so tests can load this file directly.
 */
export function isDeviceLabEnabled(env: Record<string, string | undefined>): boolean {
  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  const nlzEnv = env.NIGHTLIFEZ_ENV?.trim().toLowerCase();
  if (vercelEnv === "production" || nlzEnv === "production") return false;
  if (vercelEnv === "preview" || vercelEnv === "development") return true;
  if (nlzEnv === "preview" || nlzEnv === "development" || nlzEnv === "test") return true;
  if (env.NETLIFY === "true") {
    const netlifyContext = env.CONTEXT?.trim().toLowerCase();
    if (netlifyContext === "production") return false;
    if (netlifyContext === "deploy-preview" || netlifyContext === "branch-deploy" || netlifyContext === "dev") {
      return true;
    }
  }
  // A bare `next start` (NODE_ENV=production) with no non-prod marker counts as production.
  return env.NODE_ENV !== "production" || env.NIGHTLIFEZ_ALLOW_NONPROD_MODE === "true";
}
