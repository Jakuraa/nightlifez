import crypto from "node:crypto";
import {
  isOrganiserRole,
  isPlatformRole,
  isPromoterRole,
  isStaffRole,
  isVenueRole,
  type AppRole,
  type AuthSessionView
} from "@nightlifez/shared";
import { hashSessionToken } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { classifyHost, sanitizeRelativePath, targetHostForSurface } from "./hostRouting.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { getClaimTokenSecret } from "./organiserPaymentService.ts";
import { isDemoMode } from "./runtimeEnv.ts";

const usedHandoffJtis = new Set<string>();

export class HostHandoffError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function signHandoffPayload(payloadB64: string): string {
  return crypto.createHmac("sha256", getClaimTokenSecret()).update(`host-handoff:${payloadB64}`).digest("base64url");
}

async function consumeSingleUseNonce(jti: string, expiresAtIso: string): Promise<boolean> {
  const pool = getPool();
  if (!pool) {
    if (usedHandoffJtis.has(jti)) return false;
    usedHandoffJtis.add(jti);
    return true;
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 1, $2)
     ON CONFLICT (key) DO NOTHING`,
    [`handoff_jti:${jti}`, expiresAtIso]
  );
  return (res.rowCount ?? 0) === 1;
}

export function createHostHandoffRedirect(params: {
  session: AuthSessionView;
  targetSurface: "public" | "admin" | "partner";
  targetPath?: string;
  requestHostHeader: string | null;
  protocol: string;
}): { redirectUrl: string; targetHost: string; expiresInSeconds: number } {
  if (isDemoMode()) {
    throw new HostHandoffError("Demo sessions are strictly isolated from production/partner hosts.", 403);
  }
  const { session, targetSurface, targetPath, requestHostHeader, protocol } = params;
  if (!session.user) {
    throw new HostHandoffError("Authentication required.", 401);
  }
  if (session.user.status === "SUSPENDED") {
    throw new HostHandoffError("This account has been suspended.", 403);
  }
  if (targetSurface === "admin" && !session.roles.some((r) => isPlatformRole(r))) {
    throw new HostHandoffError("Forbidden: platform administration role required.", 403);
  }
  const hasPartnerRole = session.roles.some(
    (r) => isOrganiserRole(r) || isVenueRole(r) || isStaffRole(r) || isPromoterRole(r) || isPlatformRole(r)
  );
  if (targetSurface === "partner" && !hasPartnerRole) {
    throw new HostHandoffError("Forbidden: organizer, venue, staff, or promoter role required.", 403);
  }

  const defaultPath = targetSurface === "admin" ? "/admin" : targetSurface === "partner" ? "/organiser" : "/";
  const safePath = sanitizeRelativePath(targetPath, defaultPath);
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    u: session.user.id,
    s: targetSurface,
    p: safePath,
    jti: crypto.randomBytes(16).toString("hex"),
    iat: nowSec,
    exp: nowSec + 60
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signHandoffPayload(payloadB64);
  const token = `${payloadB64}.${sig}`;
  const targetHost = targetHostForSurface(targetSurface, requestHostHeader);
  const cleanProto = protocol.endsWith(":") ? protocol : `${protocol}:`;
  const redirectUrl = `${cleanProto}//${targetHost}/api/auth/host-handoff?token=${encodeURIComponent(token)}`;
  return { redirectUrl, targetHost, expiresInSeconds: 60 };
}

export async function redeemHostHandoffToken(params: {
  token: string;
  requestHostHeader: string | null;
}): Promise<{ sessionToken: string; destinationPath: string }> {
  const [payloadB64, sig] = params.token.split(".");
  if (!payloadB64 || !sig) {
    throw new HostHandoffError("Invalid handoff token.", 400);
  }

  const expectedSig = signHandoffPayload(payloadB64);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HostHandoffError("Invalid handoff signature.", 401);
  }

  let parsed: { u: string; s: "public" | "admin" | "partner"; p: string; jti: string; exp: number };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    throw new HostHandoffError("Malformed handoff token.", 400);
  }

  if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
    throw new HostHandoffError("Handoff token expired.", 401);
  }

  const hostSurface = classifyHost(params.requestHostHeader);
  if (hostSurface !== "preview" && hostSurface !== parsed.s) {
    throw new HostHandoffError("Host surface mismatch for handoff token.", 403);
  }

  const singleUseOk = await consumeSingleUseNonce(
    parsed.jti,
    new Date(parsed.exp * 1000).toISOString()
  );
  if (!singleUseOk) {
    throw new HostHandoffError("Handoff token already used.", 401);
  }

  const sessionToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(sessionToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const pool = getPool();
  const hasRoleForSurface = (roles: readonly AppRole[], surface: "public" | "admin" | "partner") => {
    if (surface === "public") return true;
    if (surface === "admin") return roles.some((r) => isPlatformRole(r));
    return roles.some(
      (r) => isOrganiserRole(r) || isVenueRole(r) || isStaffRole(r) || isPromoterRole(r) || isPlatformRole(r)
    );
  };

  if (!pool) {
    const store = getMemoryStore();
    const user = store.users.find((u) => u.id === parsed.u && u.status === "ACTIVE");
    if (!user) throw new HostHandoffError("Account unavailable.", 403);
    const roles = store.roleAssignments.filter((r) => r.userId === user.id).map((r) => r.role);
    if (!hasRoleForSurface(roles, parsed.s)) {
      throw new HostHandoffError("Workspace permission revoked or unavailable.", 403);
    }
    store.sessions.push({
      id: `ses_${crypto.randomUUID().slice(0, 12)}`,
      userId: user.id,
      tokenHash,
      createdAt: new Date().toISOString(),
      expiresAt
    });
  } else {
    await ensureSchemaBootstrapped(pool);
    const uRes = await pool.query("SELECT id, email, status FROM users WHERE id = $1 LIMIT 1", [parsed.u]);
    if (uRes.rowCount === 0 || String(uRes.rows[0].status) !== "ACTIVE") {
      throw new HostHandoffError("Account unavailable.", 403);
    }
    const raRes = await pool.query("SELECT role FROM role_assignments WHERE user_id = $1", [parsed.u]);
    const roles = raRes.rows.map((r) => String(r.role) as AppRole);
    if (!hasRoleForSurface(roles, parsed.s)) {
      throw new HostHandoffError("Workspace permission revoked or unavailable.", 403);
    }
    await pool.query(
      "INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)",
      [`ses_${crypto.randomUUID().slice(0, 12)}`, parsed.u, tokenHash, expiresAt]
    );
    await recordAuditLog({
      actorUserId: parsed.u,
      actorEmail: uRes.rows[0].email ? String(uRes.rows[0].email) : null,
      actorRole: parsed.s,
      action: "CROSS_HOST_SESSION_HANDOFF",
      targetType: "session",
      targetId: parsed.s
    });
  }

  return {
    sessionToken,
    destinationPath: sanitizeRelativePath(parsed.p, "/")
  };
}
