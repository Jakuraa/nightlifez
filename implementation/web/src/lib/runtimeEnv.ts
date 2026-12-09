/**
 * Centralized runtime environment classification & strict Demo isolation.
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

export function isHostedDeployment(): boolean {
  return (
    process.env.VERCEL === "1" ||
    Boolean(process.env.VERCEL_ENV?.trim()) ||
    process.env.NETLIFY === "true" ||
    process.env.RENDER === "true" ||
    Boolean(process.env.RAILWAY_ENVIRONMENT?.trim()) ||
    Boolean(process.env.CF_PAGES?.trim()) ||
    process.env.NIGHTLIFEZ_REQUIRE_PERSISTENT_DEMO_DB?.trim().toLowerCase() === "true"
  );
}

export function isProductionRuntime(): boolean {
  if (isDemoMode()) return false;

  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv === "production") return true;
  if (vercelEnv === "preview" || vercelEnv === "development") return false;

  const nlzEnv = process.env.NIGHTLIFEZ_ENV?.trim().toLowerCase();
  if (nlzEnv === "production") return true;
  if (nlzEnv === "preview" || nlzEnv === "development" || nlzEnv === "test") return false;

  if (process.env.NETLIFY === "true") {
    const netlifyContext = process.env.CONTEXT?.trim().toLowerCase();
    if (netlifyContext === "production") return true;
    if (netlifyContext === "deploy-preview" || netlifyContext === "branch-deploy" || netlifyContext === "dev") {
      return false;
    }
  }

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

export function normalizePostgresTarget(connectionString: string): {
  host: string;
  port: string;
  database: string;
  neonEndpointRoot: string;
} | null {
  try {
    const parsed = new URL(connectionString.trim());
    if (!parsed.protocol.startsWith("postgres")) return null;
    const host = parsed.hostname.toLowerCase();
    const port = parsed.port || "5432";
    const database = parsed.pathname.replace(/^\/+/, "").toLowerCase() || "postgres";
    // Treat Neon direct endpoint (ep-xxx) and pooler endpoint (ep-xxx-pooler) on the same host prefix as the same endpoint root
    const hostPrefix = host.split(".")[0] ?? host;
    const neonEndpointRoot = hostPrefix.replace(/-pooler$/i, "");
    return { host, port, database, neonEndpointRoot };
  } catch {
    return null;
  }
}

export function assertDemoDatabaseIsolation(): void {
  if (!isDemoMode()) return;

  const hosted = isHostedDeployment();
  const demoUrl = process.env.DATABASE_URL?.trim() || "";
  const prodUrl = process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL?.trim() || "";
  const prodProjectId = process.env.NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID?.trim() || "";
  const currentProjectId = process.env.NEON_PROJECT_ID?.trim() || "";

  if (hosted && !demoUrl) {
    throw new Error(
      "SECURITY VIOLATION: Hosted DEMO environment prohibits memory fallback; persistent demo DATABASE_URL is required."
    );
  }

  if (hosted || demoUrl) {
    if (!demoUrl) {
      throw new Error("SECURITY VIOLATION: Demo DATABASE_URL must be configured when persistent DB is required.");
    }
    const demoParsed = normalizePostgresTarget(demoUrl);
    if (!demoParsed) {
      throw new Error("SECURITY VIOLATION: Demo DATABASE_URL must be a valid PostgreSQL connection string.");
    }

    if (!prodUrl && !prodProjectId) {
      throw new Error(
        "SECURITY VIOLATION: Explicit production identity (NIGHTLIFEZ_PRODUCTION_DATABASE_URL or NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID) is required to isolate DEMO mode."
      );
    }

    if (prodUrl) {
      if (demoUrl === prodUrl) {
        throw new Error("SECURITY VIOLATION: Demo DATABASE_URL must never match NIGHTLIFEZ_PRODUCTION_DATABASE_URL.");
      }
      const prodParsed = normalizePostgresTarget(prodUrl);
      if (prodParsed) {
        const sameHostAndDb =
          demoParsed.host === prodParsed.host &&
          demoParsed.port === prodParsed.port &&
          demoParsed.database === prodParsed.database;
        const sameNeonEndpointAndDb =
          demoParsed.neonEndpointRoot === prodParsed.neonEndpointRoot &&
          demoParsed.database === prodParsed.database &&
          demoParsed.host.includes("neon") &&
          prodParsed.host.includes("neon");
        if (sameHostAndDb || sameNeonEndpointAndDb) {
          throw new Error(
            "SECURITY VIOLATION: Demo DATABASE_URL resolves to the same PostgreSQL host/database as production."
          );
        }
      }
    }
  }

  if (prodProjectId && currentProjectId && prodProjectId === currentProjectId) {
    throw new Error("SECURITY VIOLATION: Demo environment must not point to the production Neon project.");
  }

  // Enforce separate session & auth secrets in Demo mode when hosted or when prod secrets are present
  const demoSessionSecret = (
    process.env.NIGHTLIFEZ_DEMO_SESSION_SECRET ||
    process.env.NIGHTLIFEZ_SESSION_SECRET ||
    ""
  ).trim();
  const demoAuthSecret = (
    process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET ||
    process.env.NIGHTLIFEZ_AUTH_SECRET ||
    ""
  ).trim();
  const prodSessionSecret = process.env.NIGHTLIFEZ_PRODUCTION_SESSION_SECRET?.trim() || "";
  const prodAuthSecret = process.env.NIGHTLIFEZ_PRODUCTION_AUTH_SECRET?.trim() || "";

  if (hosted) {
    if (demoSessionSecret.length < 16) {
      throw new Error(
        "SECURITY VIOLATION: Hosted DEMO environment requires a dedicated NIGHTLIFEZ_DEMO_SESSION_SECRET or NIGHTLIFEZ_SESSION_SECRET (>= 16 chars)."
      );
    }
    if (demoAuthSecret.length < 32) {
      throw new Error(
        "SECURITY VIOLATION: Hosted DEMO environment requires a dedicated NIGHTLIFEZ_DEMO_AUTH_SECRET or NIGHTLIFEZ_AUTH_SECRET (>= 32 bytes)."
      );
    }
  }
  if (prodSessionSecret && demoSessionSecret && prodSessionSecret === demoSessionSecret) {
    throw new Error("SECURITY VIOLATION: Demo session secret must never equal production session secret.");
  }
  if (prodAuthSecret && demoAuthSecret && prodAuthSecret === demoAuthSecret) {
    throw new Error("SECURITY VIOLATION: Demo auth secret must never equal production auth secret.");
  }
}

export function getDemoSessionSecret(): string {
  const secret = (
    process.env.NIGHTLIFEZ_DEMO_SESSION_SECRET ||
    process.env.NIGHTLIFEZ_SESSION_SECRET ||
    ""
  ).trim();
  if (isHostedDeployment() && secret.length < 16) {
    throw new Error("NIGHTLIFEZ_DEMO_SESSION_SECRET or NIGHTLIFEZ_SESSION_SECRET is required in hosted DEMO mode.");
  }
  const base = secret || "nightlifez-local-demo-signing-key";
  return `${base}:demo-isolated`;
}

export function getDemoAuthSecret(): string {
  const secret = (
    process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET ||
    process.env.NIGHTLIFEZ_AUTH_SECRET ||
    ""
  ).trim();
  if (isHostedDeployment() && Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("NIGHTLIFEZ_DEMO_AUTH_SECRET or NIGHTLIFEZ_AUTH_SECRET (>= 32 bytes) is required in hosted DEMO mode.");
  }
  return secret;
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
