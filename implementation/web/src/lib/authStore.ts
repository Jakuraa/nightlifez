import crypto from "node:crypto";
import {
  assignRoleSchema,
  normalizePhoneNumber,
  profileUpdateSchema,
  signInSchema,
  signUpSchema,
  type AuditLogEntry,
  type AuthSessionView,
  type RoleAssignmentRecord,
  type UserAccount
} from "@nightlifez/shared";
import { isMarketplaceMode } from "./marketplace/config.ts";
import {
  extractRolesFromAssignments,
  extractSessionTokenFromRequest,
  hashPassword,
  hashSessionToken,
  verifyPassword
} from "./auth.ts";
import type { PoolClient } from "pg";
import { acquireSuperAdminMutationLock, getPool } from "./db.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getMemoryStore } from "./memoryStore.ts";
import {
  matchesInitialAdminPhone,
  reconcileInitialPlatformAdmin,
  resolveWorkspaces
} from "./otpService.ts";

function mapUserRow(row: Record<string, unknown>): UserAccount {
  return {
    id: String(row.id),
    email: row.email ? String(row.email) : null,
    fullName: String(row.full_name),
    phone: row.phone ? String(row.phone) : null,
    phoneVerifiedAt: row.phone_verified_at ? new Date(String(row.phone_verified_at)).toISOString() : null,
    preferredCitySlug: String(row.preferred_city_slug ?? "bengaluru"),
    favoriteCategories: (row.favorite_categories_json as string[]) ?? [],
    status: (row.status as UserAccount["status"]) ?? "ACTIVE",
    createdAt: new Date(String(row.created_at)).toISOString()
  };
}

function mapRoleRow(row: Record<string, unknown>): RoleAssignmentRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    role: row.role as RoleAssignmentRecord["role"],
    organizationId: row.organization_id ? String(row.organization_id) : null,
    venueSlug: row.venue_slug ? String(row.venue_slug) : null,
    eventId: row.event_id ? String(row.event_id) : null,
    grantedBy: row.granted_by ? String(row.granted_by) : null,
    createdAt: new Date(String(row.created_at)).toISOString()
  };
}

export async function recordAuditLog(
  params: {
    actorUserId: string | null;
    actorEmail: string | null;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string;
    beforeJson?: unknown;
    afterJson?: unknown;
  },
  client?: PoolClient
): Promise<AuditLogEntry> {
  const safeActorEmail = params.actorEmail ?? "phone-user";
  const entry: AuditLogEntry = {
    id: `aud_${crypto.randomUUID().slice(0, 12)}`,
    actorUserId: params.actorUserId,
    actorEmail: safeActorEmail,
    actorRole: params.actorRole,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    beforeJson: params.beforeJson ?? null,
    afterJson: params.afterJson ?? null,
    createdAt: new Date().toISOString()
  };

  if (!client) {
    const pool = getPool();
    if (!pool) {
      getMemoryStore().auditLogs.unshift(entry);
      return entry;
    }
    await pool.query(
      `INSERT INTO audit_logs (id, actor_user_id, actor_email, actor_role, action, target_type, target_id, before_json, after_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
      [
        entry.id,
        entry.actorUserId,
        entry.actorEmail,
        entry.actorRole,
        entry.action,
        entry.targetType,
        entry.targetId,
        JSON.stringify(entry.beforeJson),
        JSON.stringify(entry.afterJson),
        entry.createdAt
      ]
    );
    return entry;
  }

  await client.query(
    `INSERT INTO audit_logs (id, actor_user_id, actor_email, actor_role, action, target_type, target_id, before_json, after_json, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
    [
      entry.id,
      entry.actorUserId,
      entry.actorEmail,
      entry.actorRole,
      entry.action,
      entry.targetType,
      entry.targetId,
      JSON.stringify(entry.beforeJson),
      JSON.stringify(entry.afterJson),
      entry.createdAt
    ]
  );
  return entry;
}

export async function listAuditLogs(limit: number = 100): Promise<AuditLogEntry[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().auditLogs.slice(0, limit);
  }
  const res = await pool.query("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1", [limit]);
  return res.rows.map((r) => ({
    id: String(r.id),
    actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
    actorEmail: String(r.actor_email),
    actorRole: String(r.actor_role),
    action: String(r.action),
    targetType: String(r.target_type),
    targetId: String(r.target_id),
    beforeJson: r.before_json ?? null,
    afterJson: r.after_json ?? null,
    createdAt: new Date(String(r.created_at)).toISOString()
  }));
}

export async function signUpUser(rawInput: unknown): Promise<AuthSessionView & { token: string }> {
  const input = signUpSchema.parse(rawInput);
  const emailLower = input.email.toLowerCase();
  const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const passwordHash = hashPassword(input.password);
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const sessionId = `ses_${crypto.randomUUID().slice(0, 12)}`;
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (store.users.some((u) => u.email?.toLowerCase() === emailLower)) {
      throw new Error("An account with this email already exists.");
    }
    const user: UserAccount = {
      id: userId,
      email: emailLower,
      fullName: input.fullName,
      phone: input.phone ?? null,
      preferredCitySlug: input.preferredCitySlug ?? "bengaluru",
      favoriteCategories: input.favoriteCategories ?? [],
      status: "ACTIVE",
      createdAt: now
    };
    store.users.push({ ...user, passwordHash });
    const assignment: RoleAssignmentRecord = {
      id: `ra_${crypto.randomUUID().slice(0, 10)}`,
      userId,
      role: "attendee",
      organizationId: null,
      venueSlug: null,
      eventId: null,
      grantedBy: null,
      createdAt: now
    };
    store.roleAssignments.push(assignment);
    store.sessions.push({ id: sessionId, userId, tokenHash, expiresAt, createdAt: now });
    return { user, assignments: [assignment], roles: ["attendee"], token };
  }

  const client = await pool.connect();
  try {
    await ensureSchemaBootstrapped(pool);
    await client.query("BEGIN");
    const existing = await client.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [emailLower]);
    if ((existing.rowCount ?? 0) > 0) {
      throw new Error("An account with this email already exists.");
    }
    const uRes = await client.query(
      `INSERT INTO users (id, email, password_hash, full_name, phone, preferred_city_slug, favorite_categories_json, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'ACTIVE') RETURNING *`,
      [
        userId,
        emailLower,
        passwordHash,
        input.fullName,
        input.phone ?? null,
        input.preferredCitySlug ?? "bengaluru",
        JSON.stringify(input.favoriteCategories ?? [])
      ]
    );
    const raId = `ra_${crypto.randomUUID().slice(0, 10)}`;
    const raRes = await client.query(
      `INSERT INTO role_assignments (id, user_id, role) VALUES ($1, $2, 'attendee') RETURNING *`,
      [raId, userId]
    );
    await client.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
      [sessionId, userId, tokenHash, expiresAt]
    );
    await client.query("COMMIT");

    const user = mapUserRow(uRes.rows[0]);
    const assignments = raRes.rows.map(mapRoleRow);
    return { user, assignments, roles: extractRolesFromAssignments(assignments), token };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function signInUser(rawInput: unknown): Promise<AuthSessionView & { token: string }> {
  const input = signInSchema.parse(rawInput);
  const emailLower = input.email.toLowerCase();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const sessionId = `ses_${crypto.randomUUID().slice(0, 12)}`;
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const found = store.users.find((u) => u.email?.toLowerCase() === emailLower);
    if (!found || !found.passwordHash || !verifyPassword(input.password, found.passwordHash)) {
      throw new Error("Invalid email or password.");
    }
    if (found.status === "SUSPENDED") {
      throw new Error("This account has been suspended.");
    }
    store.sessions.push({
      id: sessionId,
      userId: found.id,
      tokenHash,
      expiresAt,
      createdAt: new Date().toISOString()
    });
    const assignments = store.roleAssignments.filter((r) => r.userId === found.id);
    const { passwordHash: _ignored, ...user } = found;
    return { user, assignments, roles: extractRolesFromAssignments(assignments), token };
  }
  await ensureSchemaBootstrapped(pool);

  const uRes = await pool.query("SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [emailLower]);
  if (uRes.rowCount === 0) {
    throw new Error("Invalid email or password.");
  }
  const row = uRes.rows[0];
  if (!row.password_hash || !verifyPassword(input.password, String(row.password_hash))) {
    throw new Error("Invalid email or password.");
  }
  if (String(row.status) === "SUSPENDED") {
    throw new Error("This account has been suspended.");
  }
  const user = mapUserRow(row);
  await pool.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
    [sessionId, user.id, tokenHash, expiresAt]
  );
  const raRes = await pool.query("SELECT * FROM role_assignments WHERE user_id = $1", [user.id]);
  const assignments = raRes.rows.map(mapRoleRow);
  return { user, assignments, roles: extractRolesFromAssignments(assignments), token };
}

export async function signOutToken(token: string | null): Promise<void> {
  if (!token) return;
  const tokenHash = hashSessionToken(token);
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    store.sessions = store.sessions.filter((s) => s.tokenHash !== tokenHash);
    return;
  }
  await pool.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
}

export async function signOutAllUserSessions(userId: string): Promise<number> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const before = store.sessions.length;
    store.sessions = store.sessions.filter((s) => s.userId !== userId);
    return before - store.sessions.length;
  }
  const res = await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
  return res.rowCount ?? 0;
}

export async function cleanupExpiredSessions(): Promise<number> {
  const nowMs = Date.now();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const before = store.sessions.length;
    store.sessions = store.sessions.filter((s) => new Date(s.expiresAt).getTime() > nowMs);
    return before - store.sessions.length;
  }
  const res = await pool.query("DELETE FROM sessions WHERE expires_at <= NOW()");
  return res.rowCount ?? 0;
}

export async function getSessionByToken(token: string | null): Promise<AuthSessionView> {
  if (!token) return { user: null, assignments: [], roles: [] };
  const tokenHash = hashSessionToken(token);
  const nowMs = Date.now();

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const ses = store.sessions.find(
      (s) => s.tokenHash === tokenHash && new Date(s.expiresAt).getTime() > nowMs
    );
    if (!ses) return { user: null, assignments: [], roles: [] };
    const found = store.users.find((u) => u.id === ses.userId);
    if (!found) return { user: null, assignments: [], roles: [] };
    const { passwordHash: _ignored, ...user } = found;
    // A suspended account keeps its identity (so the UI can explain the
    // suspension) but carries no role assignments: routes that call
    // hasPermission() directly must fail closed, not only assertAuthorized().
    const assignments =
      user.status === "SUSPENDED" ? [] : store.roleAssignments.filter((r) => r.userId === user.id);
    const orgMap = new Map(store.organizations.map((o) => [o.id, o.name]));
    const { workspaces, defaultWorkspacePath } = resolveWorkspaces(assignments, orgMap);
    return { user, assignments, roles: extractRolesFromAssignments(assignments), workspaces, defaultWorkspacePath };
  }
  await ensureSchemaBootstrapped(pool);

  // One round trip: session → user → the user's role assignments with their org names.
  // (Every authenticated request pays this; the function→DB hop is ~220 ms in production.)
  const res = await pool.query(
    `SELECT u.*,
            COALESCE(
              (SELECT json_agg(json_build_object('ra', to_jsonb(ra), 'org_name', o.name))
                 FROM role_assignments ra
                 LEFT JOIN organizations o ON o.id = ra.organization_id
                WHERE ra.user_id = u.id),
              '[]'::json
            ) AS nlz_role_assignments
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > NOW()
      LIMIT 1`,
    [tokenHash]
  );
  if (res.rowCount === 0) return { user: null, assignments: [], roles: [] };
  const { nlz_role_assignments: raJson, ...userRow } = res.rows[0] as Record<string, unknown>;
  const user = mapUserRow(userRow);
  const raRows = (Array.isArray(raJson) ? raJson : []) as { ra: Record<string, unknown>; org_name: string | null }[];
  const orgMap = new Map<string, string>();
  for (const r of raRows) {
    if (r.ra.organization_id && r.org_name != null) orgMap.set(String(r.ra.organization_id), String(r.org_name));
  }

  // Suspended: identity only, no privileges (see memory branch above).
  let assignments = user.status === "SUSPENDED" ? [] : raRows.map((r) => mapRoleRow(r.ra));
  if (
    user.phoneVerifiedAt &&
    user.status !== "SUSPENDED" &&
    matchesInitialAdminPhone(user.phone) &&
    !assignments.some((a) => a.role === "platform_super_admin")
  ) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await reconcileInitialPlatformAdmin(client, user);
      await client.query("COMMIT");
      const raRes = await pool.query("SELECT * FROM role_assignments WHERE user_id = $1", [user.id]);
      assignments = raRes.rows.map(mapRoleRow);
    } catch {
      await client.query("ROLLBACK").catch(() => {});
    } finally {
      client.release();
    }
  }

  const { workspaces, defaultWorkspacePath } = resolveWorkspaces(assignments, orgMap);
  return { user, assignments, roles: extractRolesFromAssignments(assignments), workspaces, defaultWorkspacePath };
}

export async function getSessionFromRequest(request: Request): Promise<AuthSessionView> {
  const token = extractSessionTokenFromRequest(request);
  return getSessionByToken(token);
}

export async function updateUserProfile(userId: string, rawInput: unknown): Promise<UserAccount> {
  const input = profileUpdateSchema.parse(rawInput);
  const normalizedPhone =
    input.phone !== undefined
      ? input.phone
        ? normalizePhoneNumber(input.phone)
        : null
      : undefined;
  const normalizedEmail =
    input.email !== undefined
      ? input.email
        ? input.email.toLowerCase()
        : null
      : undefined;

  const pool = getPool();
  // On the marketplace the phone number IS the login: it changes only with a code from WhatsApp, never by typing it into a profile.
  if (isMarketplaceMode() && pool && normalizedPhone !== undefined) {
    const now = (await pool.query("SELECT phone FROM users WHERE id = $1", [userId])).rows[0];
    if (now && (now.phone ?? null) !== normalizedPhone) throw new Error("To use another number, please log in with that number on WhatsApp.");
  }
  if (!pool) {
    const store = getMemoryStore();
    const found = store.users.find((u) => u.id === userId);
    if (!found) throw new Error("User not found.");
    if (normalizedPhone) {
      const dupPhone = store.users.find((u) => u.id !== userId && u.phone === normalizedPhone);
      if (dupPhone) throw new Error("This phone number is already linked to another account.");
    }
    if (normalizedEmail) {
      const dupEmail = store.users.find((u) => u.id !== userId && u.email?.toLowerCase() === normalizedEmail);
      if (dupEmail) throw new Error("This email address is already linked to another account.");
    }
    if (input.fullName !== undefined) found.fullName = input.fullName;
    if (normalizedEmail !== undefined) found.email = normalizedEmail;
    if (normalizedPhone !== undefined) {
      if (normalizedPhone !== found.phone) {
        found.phoneVerifiedAt = null;
      }
      found.phone = normalizedPhone;
    }
    if (input.preferredCitySlug !== undefined) found.preferredCitySlug = input.preferredCitySlug;
    if (input.favoriteCategories !== undefined) found.favoriteCategories = input.favoriteCategories;
    const { passwordHash: _ignored, ...user } = found;
    return user;
  }

  const currentRes = await pool.query("SELECT * FROM users WHERE id = $1 LIMIT 1", [userId]);
  if (currentRes.rowCount === 0) throw new Error("User not found.");
  const current = mapUserRow(currentRes.rows[0]);

  if (normalizedPhone) {
    const dupPhone = await pool.query("SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1", [
      normalizedPhone,
      userId
    ]);
    if ((dupPhone.rowCount ?? 0) > 0) {
      throw new Error("This phone number is already linked to another account.");
    }
  }
  if (normalizedEmail) {
    const dupEmail = await pool.query(
      "SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1",
      [normalizedEmail, userId]
    );
    if ((dupEmail.rowCount ?? 0) > 0) {
      throw new Error("This email address is already linked to another account.");
    }
  }

  const nextPhone = normalizedPhone !== undefined ? normalizedPhone : current.phone;
  const phoneChanged = normalizedPhone !== undefined && normalizedPhone !== current.phone;
  const res = await pool.query(
    `UPDATE users SET
       full_name = $2,
       email = $3,
       phone = $4,
       phone_verified_at = CASE WHEN $7::boolean THEN NULL ELSE phone_verified_at END,
       preferred_city_slug = $5,
       favorite_categories_json = $6::jsonb
     WHERE id = $1 RETURNING *`,
    [
      userId,
      input.fullName ?? current.fullName,
      normalizedEmail !== undefined ? normalizedEmail : current.email,
      nextPhone,
      input.preferredCitySlug ?? current.preferredCitySlug,
      JSON.stringify(input.favoriteCategories ?? current.favoriteCategories),
      phoneChanged
    ]
  );
  return mapUserRow(res.rows[0]);
}

export async function listUsersWithRoles(): Promise<{
  users: (UserAccount & { assignments: RoleAssignmentRecord[] })[];
}> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return {
      users: store.users.map(({ passwordHash: _p, ...u }) => ({
        ...u,
        assignments: store.roleAssignments.filter((r) => r.userId === u.id)
      }))
    };
  }

  const [uRes, raRes] = await Promise.all([
    pool.query("SELECT * FROM users ORDER BY created_at DESC"),
    pool.query("SELECT * FROM role_assignments ORDER BY created_at DESC")
  ]);
  const raByUser = new Map<string, RoleAssignmentRecord[]>();
  for (const row of raRes.rows) {
    const mapped = mapRoleRow(row);
    const arr = raByUser.get(mapped.userId) ?? [];
    arr.push(mapped);
    raByUser.set(mapped.userId, arr);
  }
  return {
    users: uRes.rows.map((r) => {
      const u = mapUserRow(r);
      return { ...u, assignments: raByUser.get(u.id) ?? [] };
    })
  };
}

export async function assignRoleToUser(
  rawInput: unknown,
  actor: UserAccount
): Promise<RoleAssignmentRecord> {
  const input = assignRoleSchema.parse(rawInput);
  const record: RoleAssignmentRecord = {
    id: `ra_${crypto.randomUUID().slice(0, 12)}`,
    userId: input.userId,
    role: input.role,
    organizationId: input.organizationId ?? null,
    venueSlug: input.venueSlug ?? null,
    eventId: input.eventId ?? null,
    grantedBy: actor.id,
    createdAt: new Date().toISOString()
  };

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (!store.users.some((u) => u.id === input.userId)) {
      throw new Error("Target user not found.");
    }
    const existing = store.roleAssignments.find(
      (r) =>
        r.userId === record.userId &&
        r.role === record.role &&
        r.organizationId === record.organizationId &&
        r.venueSlug === record.venueSlug &&
        r.eventId === record.eventId
    );
    if (existing) return existing;
    store.roleAssignments.push(record);
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: "platform_super_admin",
      action: "ASSIGN_ROLE",
      targetType: "user",
      targetId: input.userId,
      afterJson: record
    });
    return record;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (record.role === "platform_super_admin") {
      await acquireSuperAdminMutationLock(client);
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`assign-role:${input.userId}`]);
    const userRes = await client.query("SELECT id FROM users WHERE id = $1 LIMIT 1", [input.userId]);
    if (userRes.rowCount === 0) {
      throw new Error("Target user not found.");
    }
    const dupRes = await client.query(
      `SELECT * FROM role_assignments
       WHERE user_id = $1 AND role = $2
         AND organization_id IS NOT DISTINCT FROM $3
         AND venue_slug IS NOT DISTINCT FROM $4
         AND event_id IS NOT DISTINCT FROM $5
       LIMIT 1`,
      [record.userId, record.role, record.organizationId, record.venueSlug, record.eventId]
    );
    if ((dupRes.rowCount ?? 0) > 0) {
      await client.query("COMMIT");
      return mapRoleRow(dupRes.rows[0]);
    }

    await client.query(
      `INSERT INTO role_assignments (id, user_id, role, organization_id, venue_slug, event_id, granted_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        record.id,
        record.userId,
        record.role,
        record.organizationId,
        record.venueSlug,
        record.eventId,
        record.grantedBy,
        record.createdAt
      ]
    );
    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: "platform_super_admin",
        action: "ASSIGN_ROLE",
        targetType: "user",
        targetId: input.userId,
        afterJson: record
      },
      client
    );
    await client.query("COMMIT");
    return record;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function revokeRoleFromUser(
  assignmentId: string,
  actor: UserAccount
): Promise<RoleAssignmentRecord> {
  if (!assignmentId.trim()) {
    throw new Error("Assignment id is required.");
  }
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const idx = store.roleAssignments.findIndex((r) => r.id === assignmentId);
    if (idx < 0) throw new Error("Role assignment not found.");
    const target = store.roleAssignments[idx]!;
    if (target.role === "platform_super_admin") {
      const remainingAdmins = store.roleAssignments.filter((r) => {
        if (r.id === assignmentId || r.role !== "platform_super_admin") return false;
        const u = store.users.find((x) => x.id === r.userId);
        return u && u.status !== "SUSPENDED";
      });
      if (remainingAdmins.length === 0) {
        throw new Error("Cannot revoke the last active platform_super_admin role.");
      }
    }
    store.roleAssignments.splice(idx, 1);
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: "platform_super_admin",
      action: "REVOKE_ROLE",
      targetType: "user",
      targetId: target.userId,
      beforeJson: target,
      afterJson: null
    });
    return target;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireSuperAdminMutationLock(client);

    const res = await client.query("SELECT * FROM role_assignments WHERE id = $1 FOR UPDATE", [assignmentId]);
    if (res.rowCount === 0) throw new Error("Role assignment not found.");
    const target = mapRoleRow(res.rows[0]);

    if (target.role === "platform_super_admin") {
      const rem = await client.query(
        `SELECT COUNT(DISTINCT ra.user_id)::int AS cnt
         FROM role_assignments ra
         JOIN users u ON u.id = ra.user_id
         WHERE ra.role = 'platform_super_admin'
           AND ra.id <> $1
           AND u.status <> 'SUSPENDED'`,
        [assignmentId]
      );
      if (Number(rem.rows[0]?.cnt ?? 0) < 1) {
        throw new Error("Cannot revoke the last active platform_super_admin role.");
      }
    }

    await client.query("DELETE FROM role_assignments WHERE id = $1", [assignmentId]);
    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: "platform_super_admin",
        action: "REVOKE_ROLE",
        targetType: "user",
        targetId: target.userId,
        beforeJson: target,
        afterJson: null
      },
      client
    );
    await client.query("COMMIT");
    return target;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
