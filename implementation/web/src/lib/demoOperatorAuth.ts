import crypto from "node:crypto";

/**
 * Operator credential for privileged demo operations (full reset, repair):
 * NIGHTLIFEZ_DEMO_RESET_SECRET (>= 16 chars) via x-demo-reset-secret or a Bearer
 * token, compared in constant time. Unset or short secret => never matches.
 */
export function matchesDemoOperatorSecret(request: Request): boolean {
  const configured = process.env.NIGHTLIFEZ_DEMO_RESET_SECRET?.trim() || "";
  if (configured.length < 16) return false;

  const headerSecret = request.headers.get("x-demo-reset-secret")?.trim() || "";
  const authHeader = request.headers.get("authorization")?.trim() || "";
  const bearerSecret = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const candidate = headerSecret || bearerSecret;
  if (!candidate) return false;

  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(configured, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
