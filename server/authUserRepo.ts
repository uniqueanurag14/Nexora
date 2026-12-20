/**
 * Authoritative Authentication & User Account Repository
 *
 * Unifies PostgreSQL relational auth storage (`users`, `user_roles`,
 * `password_reset_tokens`, `user_sessions`) with the in-memory/snapshot `store`
 * and `securityStore`, eliminating split-brain IDs, stale password hashes, and
 * non-transactional reset writes.
 */

import { getDb, hasTestDbProvider, isDbReady, DatabaseUnavailableError, type DbPoolHandle, type DbClientLike } from './db';
import { authService } from './authService';
import { store, deriveAccountStatus, type UserEntity, type PasswordResetTokenEntity, type AccountStatus } from './store';
import { securityConfig } from './security/config';
import { securityStore } from './security/securityStore';
import { securityMonitor } from './security/securityMonitor';
import { runtimeConfig } from './config/runtimeConfig';

const tokenResetMutexes = new Map<string, Promise<void>>();

async function withTokenMutex<T>(tokenHash: string, fn: () => Promise<T>): Promise<T> {
  const prev = tokenResetMutexes.get(tokenHash) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  tokenResetMutexes.set(tokenHash, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (tokenResetMutexes.get(tokenHash) === chained) {
      tokenResetMutexes.delete(tokenHash);
    }
  }
}

/**
 * Returns an active PostgreSQL pool handle (either real PG or injected testDbProvider).
 * Returns null only when PostgreSQL is explicitly bypassed/offline in non-production
 * or unit tests without a testDbProvider.
 */
export async function getActivePgPool(options: { requiredInProduction?: boolean } = {}): Promise<DbPoolHandle | null> {
  if (process.env.DISABLE_PG_FOR_TESTS === 'true') {
    if (hasTestDbProvider()) {
      return getDb({ silent: true });
    }
    return null;
  }
  if (!isDbReady()) {
    return null;
  }
  try {
    return await getDb({ silent: true });
  } catch (err) {
    if (err instanceof DatabaseUnavailableError && options.requiredInProduction && runtimeConfig.isProduction) {
      throw err;
    }
    return null;
  }
}

async function runTx<T>(db: DbPoolHandle, work: (client: DbClientLike) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

function parsePasswordHistory(raw: any, currentHash?: string): string[] {
  let list: string[] = [];
  if (Array.isArray(raw)) {
    list = raw.filter((v): v is string => typeof v === 'string' && v.length > 0);
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.filter((v): v is string => typeof v === 'string' && v.length > 0);
      }
    } catch {}
  }
  if (currentHash && !list.includes(currentHash)) {
    list = [currentHash, ...list].slice(0, 5);
  }
  return list;
}

function sanitizePgError(err: any): Record<string, string | undefined> {
  return {
    name: err?.name ? String(err.name) : undefined,
    code: err?.code ? String(err.code) : undefined,
    message: err?.message ? String(err.message) : String(err),
    detail: err?.detail ? String(err.detail) : undefined,
    constraint: err?.constraint ? String(err.constraint) : undefined,
    table: err?.table ? String(err.table) : undefined,
    column: err?.column ? String(err.column) : undefined,
  };
}

async function runSafeTxSubstep<T>(
  client: DbClientLike,
  savepointName: string,
  work: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    await client.query(`SAVEPOINT ${savepointName}`);
  } catch {
    // Lightweight mock clients without SAVEPOINT support
    try {
      return await work();
    } catch {
      return fallback;
    }
  }

  try {
    const result = await work();
    await client.query(`RELEASE SAVEPOINT ${savepointName}`).catch(() => {});
    return result;
  } catch (err: any) {
    await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`).catch(() => {});
    await client.query(`RELEASE SAVEPOINT ${savepointName}`).catch(() => {});
    console.warn(`[Auth Tx Optional Substep Warning] (${savepointName}):`, sanitizePgError(err));
    return fallback;
  }
}

async function fetchUserRoles(queryable: Pick<DbPoolHandle, 'query'>, userId: number, fallbackRole: string): Promise<string[]> {
  try {
    const res = await queryable.query<{ role_code: string }>(
      'SELECT role_code FROM user_roles WHERE user_id = $1 ORDER BY id ASC',
      [userId]
    );
    const roles = (res.rows || []).map(r => r.role_code).filter(Boolean);
    return roles;
  } catch {
    // Ignore if user_roles table not present yet
  }
  const cleanFallback = String(fallbackRole || '').trim();
  return cleanFallback ? [cleanFallback] : [];
}

/**
 * Ensures a store-only user (e.g., seeded Super Admin or offline-created record) exists in PostgreSQL
 * WITHOUT overwriting any existing PostgreSQL row's password_hash or identity.
 */
async function ensurePgUserExists(db: DbPoolHandle, storeUser: UserEntity): Promise<UserEntity> {
  const cleanEmail = (storeUser.email || '').trim().toLowerCase();
  const cleanUsername = (storeUser.username || '').trim().toLowerCase();

  // Check again in PG first
  const existing = await db.query<any>(
    `SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1`,
    [cleanEmail]
  );
  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    const roles = await fetchUserRoles(db, Number(row.id), row.role);
    return store.upsertUserFromPostgres(row, roles);
  }

  return runTx(db, async (client) => {
    const history = parsePasswordHistory(storeUser.password_history, storeUser.password_hash);
    const roles =
      storeUser.roles && storeUser.roles.length > 0
        ? storeUser.roles
        : storeUser.role
        ? [storeUser.role]
        : [];
    const ins = await client.query<any>(
      `INSERT INTO users (
         first_name, last_name, name, email, username, phone, department,
         password_hash, password_history, role, is_active, is_verified,
         is_locked, locked_until, failed_login_count, failed_login_attempts,
         profile_picture, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,NOW(),NOW())
       ON CONFLICT (email) DO NOTHING
       RETURNING *`,
      [
        storeUser.first_name || 'User',
        storeUser.last_name || '-',
        storeUser.name || `${storeUser.first_name || 'User'} ${storeUser.last_name || '-'}`.trim(),
        cleanEmail,
        cleanUsername || cleanEmail.split('@')[0],
        storeUser.phone || '',
        storeUser.department || '',
        storeUser.password_hash,
        JSON.stringify(history),
        storeUser.role || '',
        storeUser.is_active !== false,
        storeUser.is_verified !== false,
        Boolean(storeUser.is_locked),
        storeUser.locked_until || null,
        Number(storeUser.failed_login_count || 0),
        Number(storeUser.failed_login_attempts || 0),
        storeUser.profile_picture || '',
      ]
    );

    let pgRow = ins.rows?.[0];
    if (!pgRow) {
      const sel = await client.query<any>(
        `SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1`,
        [cleanEmail]
      );
      pgRow = sel.rows?.[0];
    }
    if (!pgRow) {
      return storeUser;
    }

    for (const rCode of roles) {
      await client.query(
        `INSERT INTO user_roles (user_id, role_code, created_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (user_id, role_code) DO NOTHING`,
        [Number(pgRow.id), rCode]
      ).catch(() => {});
    }

    const syncedRoles = await fetchUserRoles(client, Number(pgRow.id), pgRow.role);
    return store.upsertUserFromPostgres(pgRow, syncedRoles);
  });
}

export async function findAuthUserByIdentifier(identifier: string): Promise<{ user: UserEntity | undefined; db: DbPoolHandle | null }> {
  const clean = (identifier || '').trim();
  if (!clean) return { user: undefined, db: null };

  const db = await getActivePgPool();
  if (db) {
    const resDb = await db.query<any>(
      `SELECT * FROM users
       WHERE LOWER(TRIM(email)) = LOWER(TRIM($1))
          OR (username IS NOT NULL AND TRIM(username) <> '' AND LOWER(TRIM(username)) = LOWER(TRIM($1)))
       LIMIT 1`,
      [clean]
    );
    if (resDb.rows && resDb.rows.length > 0) {
      const row = resDb.rows[0];
      const roles = await fetchUserRoles(db, Number(row.id), row.role);
      const synced = store.upsertUserFromPostgres(row, roles);
      return { user: synced, db };
    }

    // Fallback: if account exists only in seed/store (not yet persisted to relational `users`), sync it into PG once
    const storeUser = store.findUserByUsernameOrEmail(clean);
    if (storeUser) {
      const synced = await ensurePgUserExists(db, storeUser);
      return { user: synced, db };
    }
    return { user: undefined, db };
  }

  return { user: store.findUserByUsernameOrEmail(clean), db: null };
}

export async function findAuthUserByEmail(email: string): Promise<{ user: UserEntity | undefined; db: DbPoolHandle | null }> {
  const clean = (email || '').trim().toLowerCase();
  if (!clean) return { user: undefined, db: null };

  const db = await getActivePgPool();
  if (db) {
    const resDb = await db.query<any>(
      `SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1`,
      [clean]
    );
    if (resDb.rows && resDb.rows.length > 0) {
      const row = resDb.rows[0];
      const roles = await fetchUserRoles(db, Number(row.id), row.role);
      return { user: store.upsertUserFromPostgres(row, roles), db };
    }

    const storeUser = store.findUserByEmail(clean);
    if (storeUser) {
      const synced = await ensurePgUserExists(db, storeUser);
      return { user: synced, db };
    }
    return { user: undefined, db };
  }

  return { user: store.findUserByEmail(clean), db: null };
}

export async function findAuthUserById(userId: number): Promise<{ user: UserEntity | undefined; db: DbPoolHandle | null }> {
  const db = await getActivePgPool();
  if (db) {
    const resDb = await db.query<any>('SELECT * FROM users WHERE id = $1 LIMIT 1', [userId]);
    if (resDb.rows && resDb.rows.length > 0) {
      const row = resDb.rows[0];
      const roles = await fetchUserRoles(db, Number(row.id), row.role);
      return { user: store.upsertUserFromPostgres(row, roles), db };
    }
  }
  return { user: store.findUserById(userId), db };
}

export async function isDbAccountLocked(
  user: UserEntity,
  db: DbPoolHandle | null
): Promise<{ locked: boolean; permanent: boolean; retryAfterSeconds: number; reason?: string }> {
  if (!user.is_locked) {
    return { locked: false, permanent: false, retryAfterSeconds: 0 };
  }

  const nowMs = Date.now();
  if (user.locked_until) {
    const lockUntilMs = new Date(user.locked_until).getTime();
    if (!Number.isNaN(lockUntilMs) && lockUntilMs <= nowMs) {
      // Lockout window expired -> clear lock automatically
      await clearUserLoginFailures(user, db);
      return { locked: false, permanent: false, retryAfterSeconds: 0 };
    }
    if (!Number.isNaN(lockUntilMs) && lockUntilMs > nowMs) {
      return {
        locked: true,
        permanent: false,
        retryAfterSeconds: Math.max(1, Math.ceil((lockUntilMs - nowMs) / 1000)),
        reason: 'Account temporarily locked due to repeated failed login attempts.',
      };
    }
  }

  return {
    locked: true,
    permanent: true,
    retryAfterSeconds: 0,
    reason: 'Account is locked by administrator. Please contact your system administrator to unlock it.',
  };
}

function isSchemaDriftPgError(err: any): boolean {
  const code = String(err?.code || '');
  if (code === '42703' || code === '42P01') return true;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('does not exist') && (msg.includes('column') || msg.includes('relation'));
}

let lastAuthSchemaDriftWarnAt = 0;
function logAuthSchemaDriftWarning(context: string, err: any): void {
  const now = Date.now();
  if (now - lastAuthSchemaDriftWarnAt > 60_000) {
    lastAuthSchemaDriftWarnAt = now;
    console.error(
      `[AuthUserRepo Schema Drift Warning] (${context}): ${err?.message || err}. Run "npm run db:update" to reconcile PostgreSQL schema.`
    );
  }
}

export async function recordDbFailedLogin(
  user: UserEntity,
  db: DbPoolHandle | null,
  lockedNowByMonitor: boolean
): Promise<{ isLocked: boolean; lockedUntil: string | null; failedCount: number }> {
  const nextCount = Number(user.failed_login_count ?? user.failed_login_attempts ?? 0) + 1;
  const shouldLock = lockedNowByMonitor || nextCount >= securityConfig.maxLoginAttempts;
  const lockedUntil = shouldLock
    ? new Date(Date.now() + securityConfig.loginLockoutMinutes * 60 * 1000).toISOString()
    : user.locked_until || null;
  const isLocked = Boolean(user.is_locked || shouldLock);

  if (db) {
    try {
      await db.query(
        `UPDATE users
         SET failed_login_count = $1,
             failed_login_attempts = $1,
             is_locked = $2,
             locked_until = $3,
             updated_at = NOW()
         WHERE id = $4`,
        [nextCount, isLocked, lockedUntil, user.id]
      );
    } catch (err: any) {
      if (!isSchemaDriftPgError(err)) {
        throw err;
      }
      logAuthSchemaDriftWarning('recordDbFailedLogin', err);
      // Best-effort backward-compatible update for legacy users schemas prior to `npm run db:update`
      try {
        await db.query(
          `UPDATE users
           SET failed_login_attempts = $1,
               is_locked = $2,
               updated_at = NOW()
           WHERE id = $3`,
          [nextCount, isLocked, user.id]
        );
      } catch {
        // Store state & securityMonitor still enforce lockout in-memory until db:update completes
      }
    }
  }

  store.updateUser(user.id, {
    failed_login_count: nextCount,
    failed_login_attempts: nextCount,
    is_locked: isLocked,
    locked_until: lockedUntil,
  });

  return { isLocked, lockedUntil, failedCount: nextCount };
}

export async function clearUserLoginFailures(user: UserEntity, db: DbPoolHandle | null, lastLoginAt?: string): Promise<void> {
  if (db) {
    try {
      if (lastLoginAt) {
        await db.query(
          `UPDATE users
           SET failed_login_count = 0,
               failed_login_attempts = 0,
               is_locked = FALSE,
               locked_until = NULL,
               last_login_at = $1,
               updated_at = NOW()
           WHERE id = $2`,
          [lastLoginAt, user.id]
        );
      } else {
        await db.query(
          `UPDATE users
           SET failed_login_count = 0,
               failed_login_attempts = 0,
               is_locked = FALSE,
               locked_until = NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [user.id]
        );
      }
    } catch (err: any) {
      if (!isSchemaDriftPgError(err)) {
        throw err;
      }
      logAuthSchemaDriftWarning('clearUserLoginFailures', err);
      if (lastLoginAt) {
        await db
          .query(`UPDATE users SET last_login_at = $1, updated_at = NOW() WHERE id = $2`, [lastLoginAt, user.id])
          .catch(() => {});
      }
    }
  }

  const patch: Partial<UserEntity> = {
    failed_login_count: 0,
    failed_login_attempts: 0,
    is_locked: false,
    locked_until: null,
  };
  if (lastLoginAt) {
    patch.last_login_at = lastLoginAt;
  }
  store.updateUser(user.id, patch);

  if (user.email) securityMonitor.clearFailedLoginAttempts(user.email);
  if (user.username) securityMonitor.clearFailedLoginAttempts(user.username);
}

/**
 * Generates and atomically persists a password reset / activation token in PostgreSQL
 * (and mirrors into store) inside a transaction. Throws if PG transaction fails.
 */
export async function issuePasswordResetTokenTx(
  user: UserEntity,
  tokenHash: string,
  expiresAt: Date,
  ttlSeconds?: number
): Promise<{ tokenRecord: PasswordResetTokenEntity; authoritativeUser: UserEntity }> {
  const db = await getActivePgPool({ requiredInProduction: true });
  let authoritativeUser = user;
  let effectiveCreatedAt = new Date();
  let effectiveExpiresAt = expiresAt;
  const computedTtlSeconds =
    typeof ttlSeconds === 'number' && Number.isFinite(ttlSeconds) && ttlSeconds > 0
      ? Math.round(ttlSeconds)
      : Math.max(60, Math.round((expiresAt.getTime() - Date.now()) / 1000));

  if (db) {
    // Make sure user exists in PG first (fixes ID mismatch / unseeded PG user)
    authoritativeUser = await ensurePgUserExists(db, user);

    await runTx(db, async (client) => {
      await client.query(
        `UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`,
        [authoritativeUser.id]
      );
      const inserted = await client.query<{ created_at: any; expires_at: any }>(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_at)
         VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 second'), NOW())
         RETURNING created_at, expires_at`,
        [authoritativeUser.id, tokenHash, computedTtlSeconds]
      );
      if (inserted.rows?.[0]) {
        effectiveCreatedAt = new Date(inserted.rows[0].created_at);
        effectiveExpiresAt = new Date(inserted.rows[0].expires_at);
      }
    });
  }

  const tokenRecord = store.createPasswordResetToken(
    authoritativeUser.id,
    tokenHash,
    effectiveExpiresAt,
    effectiveCreatedAt
  );
  return { tokenRecord, authoritativeUser };
}

export async function verifyPasswordResetTokenRecord(rawToken: string): Promise<{
  valid: boolean;
  statusCode?: number;
  message?: string;
  user?: UserEntity;
  createdAt?: string;
  expiresAt?: string;
  isActivation?: boolean;
}> {
  const cleanToken = (rawToken || '').trim();
  if (!cleanToken) {
    return { valid: false, statusCode: 400, message: 'Password reset token is required.' };
  }

  const tokenHash = authService.hashToken(cleanToken);
  const db = await getActivePgPool();

  if (db) {
    const resDb = await db.query<any>(
      `SELECT prt.id AS prt_id, prt.user_id AS prt_user_id, prt.token_hash AS prt_token_hash,
              prt.expires_at AS prt_expires_at, prt.used_at AS prt_used_at, prt.created_at AS prt_created_at,
              (prt.expires_at <= NOW()) AS prt_is_expired,
              u.*
       FROM password_reset_tokens prt
       JOIN users u ON u.id = prt.user_id
       WHERE prt.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );

    if (resDb.rows && resDb.rows.length > 0) {
      const row = resDb.rows[0];
      if (row.prt_used_at) {
        return {
          valid: false,
          statusCode: 400,
          message: 'This password reset link is invalid or has already been used.',
        };
      }
      const isExpired =
        typeof row.prt_is_expired === 'boolean'
          ? row.prt_is_expired
          : new Date(row.prt_expires_at).getTime() <= Date.now();
      if (isExpired) {
        return {
          valid: false,
          statusCode: 400,
          message: 'This password reset link has expired. Please request a new link.',
        };
      }
      const roles = await fetchUserRoles(db, Number(row.prt_user_id), row.role);
      const user = store.upsertUserFromPostgres({ ...row, id: row.prt_user_id }, roles);
      const acctStatus = deriveAccountStatus(user);
      const isActivation = acctStatus === 'pending_activation';
      if (!user.is_active && !isActivation) {
        return {
          valid: false,
          statusCode: 400,
          message: 'The associated user account is disabled or unavailable.',
        };
      }
      return {
        valid: true,
        user,
        createdAt: row.prt_created_at ? new Date(row.prt_created_at).toISOString() : undefined,
        expiresAt: new Date(row.prt_expires_at).toISOString(),
        isActivation,
      };
    }

    // PG is active and token was not found in PG
    return {
      valid: false,
      statusCode: 400,
      message: 'This password reset link is invalid or has already been used.',
    };
  }

  // Fallback for offline / in-memory tests without PG
  const tokenRecord = store.findPasswordResetToken(tokenHash);
  if (!tokenRecord) {
    return {
      valid: false,
      statusCode: 400,
      message: 'This password reset link is invalid or has already been used.',
    };
  }
  if (tokenRecord.used_at) {
    return {
      valid: false,
      statusCode: 400,
      message: 'This password reset link is invalid or has already been used.',
    };
  }
  if (new Date(tokenRecord.expires_at).getTime() <= Date.now()) {
    return {
      valid: false,
      statusCode: 400,
      message: 'This password reset link has expired. Please request a new link.',
    };
  }
  const user = store.findUserById(tokenRecord.user_id);
  if (!user) {
    return {
      valid: false,
      statusCode: 400,
      message: 'The associated user account is inactive or unavailable.',
    };
  }
  const acctStatus = deriveAccountStatus(user);
  const isActivation = acctStatus === 'pending_activation';
  if (!user.is_active && !isActivation) {
    return {
      valid: false,
      statusCode: 400,
      message: 'The associated user account is disabled or unavailable.',
    };
  }
  return {
    valid: true,
    user,
    createdAt: tokenRecord.created_at,
    expiresAt: tokenRecord.expires_at,
    isActivation,
  };
}

export async function executePasswordResetTx(params: {
  rawToken: string;
  newPassword: string;
}): Promise<{
  success: boolean;
  statusCode: number;
  message: string;
  user?: UserEntity;
  isActivation?: boolean;
}> {
  const cleanToken = (params.rawToken || '').trim();
  const tokenHash = authService.hashToken(cleanToken);

  return withTokenMutex(tokenHash, async () => {
    const db = await getActivePgPool({ requiredInProduction: true });

    if (db) {
      const txResult = await runTx(db, async (client) => {
        const tokRes = await client.query<any>(
          `SELECT *, (expires_at <= NOW()) AS is_expired
           FROM password_reset_tokens
           WHERE token_hash = $1
           FOR UPDATE`,
          [tokenHash]
        );
        if (!tokRes.rows || tokRes.rows.length === 0) {
          return {
            ok: false as const,
            statusCode: 400,
            message: 'This password reset link is invalid or has already been used.',
          };
        }

        const tokRow = tokRes.rows[0];
        if (tokRow.used_at) {
          return {
            ok: false as const,
            statusCode: 400,
            message: 'This password reset link is invalid or has already been used.',
          };
        }
        const isExpired =
          typeof tokRow.is_expired === 'boolean'
            ? tokRow.is_expired
            : new Date(tokRow.expires_at).getTime() <= Date.now();
        if (isExpired) {
          return {
            ok: false as const,
            statusCode: 400,
            message: 'This password reset link has expired. Please request a new link.',
          };
        }

        const userRes = await client.query<any>(
          `SELECT * FROM users WHERE id = $1 FOR UPDATE`,
          [Number(tokRow.user_id)]
        );
        if (!userRes.rows || userRes.rows.length === 0) {
          return {
            ok: false as const,
            statusCode: 400,
            message: 'The associated user account could not be found.',
          };
        }

        const pgUser = userRes.rows[0];
        const pgAcctStatus = deriveAccountStatus(pgUser);
        const isActivation = pgAcctStatus === 'pending_activation';
        if (!pgUser.is_active && !isActivation) {
          return {
            ok: false as const,
            statusCode: 400,
            message: 'Account is disabled or unavailable. Please contact your system administrator.',
          };
        }

        const existingHistory = isActivation
          ? []
          : parsePasswordHistory(pgUser.password_history, pgUser.password_hash);
        if (await authService.isPasswordReused(params.newPassword, pgUser.password_hash, existingHistory)) {
          return {
            ok: false as const,
            statusCode: 400,
            message: 'For enterprise security, you cannot reuse your current or previous 5 passwords.',
          };
        }

        // Single authoritative bcrypt hash (12 rounds)
        const newHash = await authService.hashPassword(params.newPassword);
        const updatedHistory = [newHash, ...existingHistory].slice(0, 5);

        // Atomic single-use token consumption (guards both used_at and expires_at on DB clock)
        const consumedRes = await client.query<{ id: number }>(
          `UPDATE password_reset_tokens
           SET used_at = NOW()
           WHERE id = $1 AND used_at IS NULL AND expires_at > NOW()
           RETURNING id`,
          [tokRow.id]
        );
        if (!consumedRes.rows || consumedRes.rows.length === 0) {
          return {
            ok: false as const,
            statusCode: 400,
            message: 'This password reset link is invalid, expired, or has already been used.',
          };
        }

        // Invalidate any other open tokens for this user
        await client.query(
          `UPDATE password_reset_tokens
           SET used_at = COALESCE(used_at, NOW())
           WHERE user_id = $1 AND id <> $2 AND used_at IS NULL`,
          [pgUser.id, tokRow.id]
        );

        const updatedUserRes = await client.query<any>(
          isActivation
            ? `UPDATE users
               SET password_hash = $1,
                   password_history = $2::jsonb,
                   is_active = TRUE,
                   is_verified = TRUE,
                   is_locked = FALSE,
                   locked_until = NULL,
                   failed_login_count = 0,
                   failed_login_attempts = 0,
                   password_changed_at = NOW(),
                   updated_at = NOW()
               WHERE id = $3
               RETURNING *`
            : `UPDATE users
               SET password_hash = $1,
                   password_history = $2::jsonb,
                   is_locked = FALSE,
                   locked_until = NULL,
                   failed_login_count = 0,
                   failed_login_attempts = 0,
                   password_changed_at = NOW(),
                   updated_at = NOW()
               WHERE id = $3
               RETURNING *`,
          [newHash, JSON.stringify(updatedHistory), pgUser.id]
        );
        if (!updatedUserRes.rows || updatedUserRes.rows.length === 0) {
          throw new Error('Failed to update user password record in PostgreSQL.');
        }

        // Only transition account_status -> active for initial account activation (never on password reset)
        if (isActivation) {
          await runSafeTxSubstep(
            client,
            'sp_reset_account_status',
            () =>
              client.query(
                `UPDATE users
                 SET account_status = 'active',
                     activated_at = COALESCE(activated_at, NOW())
                 WHERE id = $1`,
                [pgUser.id]
              ),
            null as any
          );
        }

        // Revoke all active refresh/access sessions in PostgreSQL inside a safe SAVEPOINT
        const pgRevokedJtis = await runSafeTxSubstep<string[]>(
          client,
          'sp_reset_revoke_sessions',
          async () => {
            const revRes = await client.query<{ access_jti: string }>(
              `UPDATE user_sessions
               SET status = 'revoked',
                   revoked_at = NOW(),
                   revoked_by = $1,
                   revoke_reason = 'Password reset forced logout'
               WHERE user_id = $1 AND status = 'active'
               RETURNING access_jti`,
              [pgUser.id]
            );
            return (revRes.rows || []).map(r => r.access_jti).filter(Boolean);
          },
          []
        );

        const fallbackRole = updatedUserRes.rows[0].role ? [updatedUserRes.rows[0].role] : [];
        const roles = await runSafeTxSubstep<string[]>(
          client,
          'sp_reset_fetch_roles',
          () => fetchUserRoles(client, Number(pgUser.id), updatedUserRes.rows[0].role),
          fallbackRole
        );

        return {
          ok: true as const,
          pgUser: isActivation
            ? {
                ...updatedUserRes.rows[0],
                is_active: true,
                is_verified: true,
                account_status: 'active',
                activated_at: updatedUserRes.rows[0].activated_at || new Date().toISOString(),
              }
            : {
                ...updatedUserRes.rows[0],
                is_active: pgUser.is_active,
                is_verified: pgUser.is_verified,
                account_status: pgAcctStatus,
                activated_at: pgUser.activated_at || updatedUserRes.rows[0].activated_at || null,
              },
          roles,
          pgRevokedJtis,
          isActivation,
        };
      });

      if (!txResult.ok) {
        return {
          success: false,
          statusCode: txResult.statusCode,
          message: txResult.message,
        };
      }

      // Sync committed PostgreSQL user to store and revoke all sessions (post-commit errors must never roll back UX)
      const syncedUser = store.upsertUserFromPostgres(txResult.pgUser, txResult.roles);
      try {
        store.consumePasswordResetTokensByHashOrUser(tokenHash, syncedUser.id);
        store.revokeAllUserSessions(syncedUser.id);
        for (const j of txResult.pgRevokedJtis) {
          store.revokeToken(j);
        }
        const secRevokedJtis = await securityStore.revokeAllUserSessions(
          syncedUser.id,
          syncedUser.id,
          'Password reset forced logout'
        );
        for (const j of secRevokedJtis) {
          store.revokeToken(j);
        }
        if (syncedUser.email) securityMonitor.clearFailedLoginAttempts(syncedUser.email);
        if (syncedUser.username) securityMonitor.clearFailedLoginAttempts(syncedUser.username);
      } catch (postCommitErr) {
        console.warn('[Auth Notice] Post-commit password reset session cleanup warning:', sanitizePgError(postCommitErr));
      }

      return {
        success: true,
        statusCode: 200,
        message: txResult.isActivation
          ? 'Your account has been activated successfully. You can now log in.'
          : 'Your password has been changed successfully.',
        user: syncedUser,
        isActivation: txResult.isActivation,
      };
    }

    // Fallback when PostgreSQL is disabled/offline (unit tests without PG mock)
    const tokenRecord = store.findPasswordResetToken(tokenHash);
    if (!tokenRecord) {
      return {
        success: false,
        statusCode: 400,
        message: 'This password reset link is invalid or has already been used.',
      };
    }
    if (tokenRecord.used_at) {
      return {
        success: false,
        statusCode: 400,
        message: 'This password reset link is invalid or has already been used.',
      };
    }
    if (new Date(tokenRecord.expires_at).getTime() <= Date.now()) {
      return {
        success: false,
        statusCode: 400,
        message: 'This password reset link has expired. Please request a new link.',
      };
    }

    const user = store.findUserById(tokenRecord.user_id);
    if (!user) {
      return {
        success: false,
        statusCode: 400,
        message: 'The associated user account could not be found.',
      };
    }
    const acctStatus = deriveAccountStatus(user);
    const isActivation = acctStatus === 'pending_activation';
    if (!user.is_active && !isActivation) {
      return {
        success: false,
        statusCode: 400,
        message: 'Account is disabled or unavailable. Please contact your system administrator.',
      };
    }

    const existingHistory = isActivation
      ? []
      : parsePasswordHistory(user.password_history, user.password_hash);
    if (await authService.isPasswordReused(params.newPassword, user.password_hash, existingHistory)) {
      return {
        success: false,
        statusCode: 400,
        message: 'For enterprise security, you cannot reuse your current or previous 5 passwords.',
      };
    }

    // Atomically mark used in-memory before updating user
    if (!store.consumePasswordResetTokenIfUnused(tokenRecord.id)) {
      return {
        success: false,
        statusCode: 400,
        message: 'This password reset link is invalid or has already been used.',
      };
    }

    const newHash = await authService.hashPassword(params.newPassword);
    const updatedHistory = [newHash, ...existingHistory].slice(0, 5);
    const nowIso = new Date().toISOString();
    const updatedUser = store.updateUser(user.id, {
      password_hash: newHash,
      password_history: updatedHistory,
      ...(isActivation
        ? {
            is_active: true,
            is_verified: true,
            account_status: 'active' as const,
            activated_at: user.activated_at || nowIso,
          }
        : {
            is_active: user.is_active,
            is_verified: user.is_verified,
            account_status: acctStatus,
            activated_at: user.activated_at,
          }),
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      password_changed_at: nowIso,
    })!;

    store.consumePasswordResetTokensByHashOrUser(tokenHash, user.id);
    store.revokeAllUserSessions(user.id);
    const secRevoked = await securityStore.revokeAllUserSessions(user.id, user.id, 'Password reset forced logout');
    for (const j of secRevoked) store.revokeToken(j);
    if (user.email) securityMonitor.clearFailedLoginAttempts(user.email);
    if (user.username) securityMonitor.clearFailedLoginAttempts(user.username);

    return {
      success: true,
      statusCode: 200,
      message: isActivation
        ? 'Your account has been activated successfully. You can now log in.'
        : 'Your password has been changed successfully.',
      user: updatedUser,
      isActivation,
    };
  });
}

export async function executeChangePasswordTx(params: {
  userId: number;
  currentPassword: string;
  newPassword: string;
  currentJti: string;
}): Promise<{
  success: boolean;
  statusCode: number;
  message: string;
  errors?: { field: string; message: string }[];
  user?: UserEntity;
  revokedCount?: number;
}> {
  const complexity = authService.validatePasswordPolicy(params.newPassword);
  if (!complexity.valid) {
    return {
      success: false,
      statusCode: 400,
      message: complexity.message || 'New password does not meet complexity requirements.',
      errors: complexity.errors.map(err => ({ field: 'new_password', message: err })),
    };
  }

  const db = await getActivePgPool({ requiredInProduction: true });

  if (db) {
    const txResult = await runTx(db, async (client) => {
      const uRes = await client.query<any>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [params.userId]);
      if (!uRes.rows || uRes.rows.length === 0) {
        return { ok: false as const, statusCode: 404, message: 'User not found.' };
      }
      const pgUser = uRes.rows[0];
      if (!pgUser.is_active) {
        return { ok: false as const, statusCode: 401, message: 'Account is disabled or unavailable.' };
      }

      const match = await authService.verifyPassword(params.currentPassword, pgUser.password_hash);
      if (!match) {
        return {
          ok: false as const,
          statusCode: 400,
          message: 'Current password does not match records.',
          errors: [{ field: 'current_password', message: 'Current password is incorrect.' }],
        };
      }

      const existingHistory = parsePasswordHistory(pgUser.password_history, pgUser.password_hash);
      if (await authService.isPasswordReused(params.newPassword, pgUser.password_hash, existingHistory)) {
        return {
          ok: false as const,
          statusCode: 400,
          message: 'For enterprise security, you cannot reuse your current or recent 5 passwords.',
          errors: [{ field: 'new_password', message: 'Cannot reuse current or recent 5 passwords.' }],
        };
      }

      const newHash = await authService.hashPassword(params.newPassword);
      const updatedHistory = [newHash, ...existingHistory].slice(0, 5);

      const updRes = await client.query<any>(
        `UPDATE users
         SET password_hash = $1,
             password_history = $2::jsonb,
             password_changed_at = NOW(),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [newHash, JSON.stringify(updatedHistory), params.userId]
      );

      const pgOtherJtis = await runSafeTxSubstep<string[]>(
        client,
        'sp_change_revoke_sessions',
        async () => {
          const revRes = await client.query<{ access_jti: string }>(
            `UPDATE user_sessions
             SET status = 'revoked',
                 revoked_at = NOW(),
                 revoked_by = $1,
                 revoke_reason = 'Password changed forced logout'
             WHERE user_id = $1 AND status = 'active' AND access_jti <> $2
             RETURNING access_jti`,
            [params.userId, params.currentJti]
          );
          return (revRes.rows || []).map(r => r.access_jti).filter(Boolean);
        },
        []
      );

      const fallbackRole = updRes.rows[0].role ? [updRes.rows[0].role] : [];
      const roles = await runSafeTxSubstep<string[]>(
        client,
        'sp_change_fetch_roles',
        () => fetchUserRoles(client, params.userId, updRes.rows[0].role),
        fallbackRole
      );
      return {
        ok: true as const,
        pgUser: updRes.rows[0],
        roles,
        pgOtherJtis,
      };
    });

    if (!txResult.ok) {
      return {
        success: false,
        statusCode: txResult.statusCode,
        message: txResult.message,
        errors: txResult.errors,
      };
    }

    const synced = store.upsertUserFromPostgres(txResult.pgUser, txResult.roles);
    for (const s of store.getUserSessions(params.userId)) {
      if (s.jti !== params.currentJti) store.revokeSession(s.id);
    }
    for (const j of txResult.pgOtherJtis) store.revokeToken(j);
    const otherJtis = await securityStore.revokeAllUserSessions(
      params.userId,
      params.userId,
      'Password changed forced logout',
      params.currentJti
    );
    for (const j of otherJtis) store.revokeToken(j);

    return {
      success: true,
      statusCode: 200,
      message: 'Password updated successfully. Other active sessions have been safely invalidated.',
      user: synced,
      revokedCount: Math.max(otherJtis.length, txResult.pgOtherJtis.length),
    };
  }

  // In-memory / non-PG fallback
  const user = store.findUserById(params.userId);
  if (!user) {
    return { success: false, statusCode: 404, message: 'User not found.' };
  }

  const match = await authService.verifyPassword(params.currentPassword, user.password_hash);
  if (!match) {
    return {
      success: false,
      statusCode: 400,
      message: 'Current password does not match records.',
      errors: [{ field: 'current_password', message: 'Current password is incorrect.' }],
    };
  }

  const existingHistory = parsePasswordHistory(user.password_history, user.password_hash);
  if (await authService.isPasswordReused(params.newPassword, user.password_hash, existingHistory)) {
    return {
      success: false,
      statusCode: 400,
      message: 'For enterprise security, you cannot reuse your current or recent 5 passwords.',
      errors: [{ field: 'new_password', message: 'Cannot reuse current or recent 5 passwords.' }],
    };
  }

  const newHash = await authService.hashPassword(params.newPassword);
  const updatedHistory = [newHash, ...existingHistory].slice(0, 5);
  const updated = store.updateUser(params.userId, {
    password_hash: newHash,
    password_history: updatedHistory,
    password_changed_at: new Date().toISOString(),
  })!;

  for (const s of store.getUserSessions(params.userId)) {
    if (s.jti !== params.currentJti) store.revokeSession(s.id);
  }
  const otherJtis = await securityStore.revokeAllUserSessions(
    params.userId,
    params.userId,
    'Password changed forced logout',
    params.currentJti
  );
  for (const j of otherJtis) store.revokeToken(j);

  return {
    success: true,
    statusCode: 200,
    message: 'Password updated successfully. Other active sessions have been safely invalidated.',
    user: updated,
    revokedCount: otherJtis.length,
  };
}

export async function createUserWithTokenTx(params: {
  first_name: string;
  last_name: string;
  email: string;
  username: string;
  phone: string;
  department: string;
  role_type?: string;
  reports_to_user_id?: number | null;
  password_hash: string;
  role: string;
  roles: string[];
  is_active: boolean;
  is_verified: boolean;
  account_status?: AccountStatus;
  profile_picture: string;
  setupTokenHash: string;
  expiresAt: Date;
  setupTokenTtlSeconds?: number;
}): Promise<UserEntity> {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanUsername = params.username.trim().toLowerCase();
  const fullName = `${params.first_name} ${params.last_name}`.trim();
  const history = [params.password_hash];
  const db = await getActivePgPool({ requiredInProduction: true });

  if (db) {
    const pgResult = await runTx(db, async (client) => {
      const conflict = await client.query<any>(
        `SELECT id FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1`,
        [cleanEmail]
      );
      if (conflict.rows && conflict.rows.length > 0) {
        const err: any = new Error('A user account with this email address already exists.');
        err.statusCode = 400;
        err.field = 'email';
        throw err;
      }

      // Ensure unique username if another user happens to have the same email local-part
      let candidateUsername = cleanUsername || cleanEmail.split('@')[0];
      const uConflict = await client.query<any>(
        `SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM($1)) LIMIT 1`,
        [candidateUsername]
      );
      if (uConflict.rows && uConflict.rows.length > 0) {
        candidateUsername = `${candidateUsername}_${Date.now().toString().slice(-4)}`;
      }

      // Sync sequence before insert so SERIAL id never collides
      await client
        .query(`SELECT setval(pg_get_serial_sequence('users', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM users), 1), 1), TRUE)`)
        .catch(() => {});

      const ins = await client.query<any>(
        `INSERT INTO users (
           first_name, last_name, name, email, username, phone, department,
           password_hash, password_history, role, is_active, is_verified,
           is_locked, locked_until, failed_login_count, failed_login_attempts,
           profile_picture, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,FALSE,NULL,0,0,$13,NOW(),NOW())
         RETURNING *`,
        [
          params.first_name,
          params.last_name,
          fullName,
          cleanEmail,
          candidateUsername,
          params.phone,
          params.department,
          params.password_hash,
          JSON.stringify(history),
          params.role,
          params.is_active,
          params.is_verified,
          params.profile_picture,
        ]
      );
      const pgUser = ins.rows[0];
      const desiredStatus: AccountStatus = params.account_status ?? (params.is_verified ? 'active' : 'pending_activation');
      await runSafeTxSubstep(
        client,
        'sp_create_user_account_status',
        () =>
          client.query(
            `UPDATE users SET account_status = $1, activated_at = $2 WHERE id = $3`,
            [desiredStatus, desiredStatus === 'active' ? new Date().toISOString() : null, pgUser.id]
          ),
        null as any
      );
      pgUser.account_status = desiredStatus;
      if (desiredStatus !== 'active') pgUser.activated_at = null;

      await runSafeTxSubstep(
        client,
        'sp_create_user_org_fields',
        () =>
          client.query(
            `UPDATE users SET role_type = $1, reports_to_user_id = $2 WHERE id = $3`,
            [params.role_type?.trim() || null, params.reports_to_user_id ?? null, pgUser.id]
          ),
        null as any
      );
      if (params.role_type !== undefined) pgUser.role_type = params.role_type.trim() || null;
      if (params.reports_to_user_id !== undefined) pgUser.reports_to_user_id = params.reports_to_user_id ?? null;

      for (const rCode of params.roles) {
        await client.query(
          `INSERT INTO user_roles (user_id, role_code, created_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (user_id, role_code) DO NOTHING`,
          [pgUser.id, rCode]
        );
      }

      const computedTtlSeconds =
        typeof params.setupTokenTtlSeconds === 'number' &&
        Number.isFinite(params.setupTokenTtlSeconds) &&
        params.setupTokenTtlSeconds > 0
          ? Math.round(params.setupTokenTtlSeconds)
          : Math.max(60, Math.round((params.expiresAt.getTime() - Date.now()) / 1000));
      const tokInserted = await client.query<{ created_at: any; expires_at: any }>(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_at)
         VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 second'), NOW())
         RETURNING created_at, expires_at`,
        [pgUser.id, params.setupTokenHash, computedTtlSeconds]
      );
      if (tokInserted.rows?.[0]) {
        pgUser.__token_created_at = new Date(tokInserted.rows[0].created_at);
        pgUser.__token_expires_at = new Date(tokInserted.rows[0].expires_at);
      }

      return pgUser;
    });

    const synced = store.upsertUserFromPostgres(pgResult, params.roles);
    const syncedCreatedAt = pgResult.__token_created_at instanceof Date ? pgResult.__token_created_at : new Date();
    const syncedExpiresAt = pgResult.__token_expires_at instanceof Date ? pgResult.__token_expires_at : params.expiresAt;
    store.createPasswordResetToken(synced.id, params.setupTokenHash, syncedExpiresAt, syncedCreatedAt);
    return synced;
  }

  const desiredStatus: AccountStatus = params.account_status ?? (params.is_verified ? 'active' : 'pending_activation');
  const created = store.createUser({
    first_name: params.first_name,
    last_name: params.last_name,
    name: fullName,
    email: cleanEmail,
    username: cleanUsername || cleanEmail.split('@')[0],
    phone: params.phone,
    department: params.department,
    role_type: params.role_type?.trim() || undefined,
    reports_to_user_id: params.reports_to_user_id ?? null,
    password_hash: params.password_hash,
    password_history: history,
    role: params.role,
    roles: params.roles,
    is_active: params.is_active,
    is_verified: params.is_verified,
    account_status: desiredStatus,
    activated_at: desiredStatus === 'active' ? new Date().toISOString() : null,
    profile_picture: params.profile_picture,
    last_login_at: null,
  });
  store.createPasswordResetToken(created.id, params.setupTokenHash, params.expiresAt);
  return created;
}

export async function updateUserDetailsTx(
  id: number,
  updatePayload: Partial<UserEntity>,
  newAssignedRoles?: string[]
): Promise<UserEntity | undefined> {
  const db = await getActivePgPool({ requiredInProduction: true });
  const updated = store.updateUser(id, updatePayload);
  if (!updated) return undefined;

  if (db) {
    await runTx(db, async (client) => {
      await client.query(
        `UPDATE users
         SET first_name = $1,
             last_name = $2,
             name = $3,
             email = $4,
             phone = $5,
             department = $6,
             role = $7,
             is_active = $8,
             profile_picture = $9,
             updated_at = NOW()
         WHERE id = $10`,
        [
          updated.first_name,
          updated.last_name,
          updated.name,
          updated.email,
          updated.phone || '',
          updated.department || '',
          updated.role || '',
          updated.is_active,
          updated.profile_picture || '',
          id,
        ]
      );
      if (updatePayload.role_type !== undefined || updatePayload.reports_to_user_id !== undefined) {
        await runSafeTxSubstep(
          client,
          'sp_update_user_org_fields',
          () =>
            client.query(
              `UPDATE users SET role_type = $1, reports_to_user_id = $2 WHERE id = $3`,
              [updated.role_type?.trim() || null, updated.reports_to_user_id ?? null, id]
            ),
          null as any
        );
      }
      if (newAssignedRoles !== undefined) {
        await client.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
        for (const rCode of newAssignedRoles) {
          if (!rCode) continue;
          await client.query(
            'INSERT INTO user_roles (user_id, role_code, created_at) VALUES ($1, $2, NOW()) ON CONFLICT (user_id, role_code) DO NOTHING',
            [id, rCode]
          );
        }
      }
      if (updatePayload.is_active === false) {
        await client
          .query(
            `UPDATE user_sessions SET status = 'revoked', revoked_at = NOW(), revoke_reason = 'Account disabled' WHERE user_id = $1 AND status = 'active'`,
            [id]
          )
          .catch(() => {});
      }
    });
  }

  if (updatePayload.is_active === false) {
    store.revokeAllUserSessions(id);
    const jtis = await securityStore.revokeAllUserSessions(id, null, 'Account disabled by administrator');
    for (const j of jtis) store.revokeToken(j);
  }

  return updated;
}

export async function setUserStatusAndSessionsTx(
  id: number,
  isActive: boolean,
  actorUserId: number | null
): Promise<UserEntity | undefined> {
  const existing = store.findUserById(id);
  const nextStatus: AccountStatus = isActive
    ? existing && !existing.is_verified
      ? 'pending_activation'
      : 'active'
    : 'disabled';
  const updated = store.updateUser(id, { is_active: isActive, account_status: nextStatus });
  if (!updated) return undefined;

  const db = await getActivePgPool({ requiredInProduction: true });
  if (db) {
    await runTx(db, async (client) => {
      await client.query('UPDATE users SET is_active = $1, updated_at = NOW() WHERE id = $2', [isActive, id]);
      await runSafeTxSubstep(
        client,
        'sp_status_account_status',
        () => client.query('UPDATE users SET account_status = $1 WHERE id = $2', [nextStatus, id]),
        null as any
      );
      if (!isActive) {
        await runSafeTxSubstep(
          client,
          'sp_status_revoke_sessions',
          () =>
            client.query(
              `UPDATE user_sessions
               SET status = 'revoked', revoked_at = NOW(), revoked_by = $2, revoke_reason = 'Account disabled by administrator'
               WHERE user_id = $1 AND status = 'active'`,
              [id, actorUserId]
            ),
          null as any
        );
      }
    });
  }

  if (!isActive) {
    store.revokeAllUserSessions(id);
    const revokedJtis = await securityStore.revokeAllUserSessions(id, actorUserId, 'Account disabled by administrator');
    for (const j of revokedJtis) store.revokeToken(j);
  }

  return updated;
}

export async function setUserLockStateTx(
  id: number,
  locked: boolean,
  actorUserId: number | null,
  lockedUntil: string | null = null
): Promise<UserEntity | undefined> {
  const { user } = await findAuthUserById(id);
  if (!user) return undefined;

  if (locked) {
    const isSuper = user.role === 'super_admin' || Boolean(user.roles?.includes('super_admin'));
    if (isSuper) {
      const otherActiveSupers = store
        .getAllUsers()
        .filter(u => u.id !== id && u.is_active && !u.is_locked && (u.role === 'super_admin' || u.roles?.includes('super_admin')));
      if (otherActiveSupers.length === 0) {
        throw new Error('Cannot lock the last active Super Administrator.');
      }
    }
  }

  const db = await getActivePgPool({ requiredInProduction: true });
  if (db) {
    await runTx(db, async (client) => {
      if (locked) {
        await client.query(
          `UPDATE users
           SET is_locked = TRUE, locked_until = $1, updated_at = NOW()
           WHERE id = $2`,
          [lockedUntil, id]
        );
        await runSafeTxSubstep(
          client,
          'sp_lock_account_status',
          () => client.query(`UPDATE users SET account_status = 'locked' WHERE id = $1`, [id]),
          null as any
        );
        await runSafeTxSubstep(
          client,
          'sp_lock_revoke_sessions',
          () =>
            client.query(
              `UPDATE user_sessions
               SET status = 'revoked', revoked_at = NOW(), revoked_by = $2, revoke_reason = 'Account locked by administrator'
               WHERE user_id = $1 AND status = 'active'`,
              [id, actorUserId]
            ),
          null as any
        );
      } else {
        await client.query(
          `UPDATE users
           SET is_locked = FALSE, locked_until = NULL, failed_login_count = 0, failed_login_attempts = 0, updated_at = NOW()
           WHERE id = $1`,
          [id]
        );
        await runSafeTxSubstep(
          client,
          'sp_unlock_account_status',
          () =>
            client.query(
              `UPDATE users
               SET account_status = CASE WHEN is_active THEN 'active' WHEN COALESCE(is_verified, FALSE) = FALSE THEN 'pending_activation' ELSE 'disabled' END
               WHERE id = $1`,
              [id]
            ),
          null as any
        );
      }
    });
  }

  const updated = store.updateUser(
    id,
    locked
      ? { is_locked: true, locked_until: lockedUntil }
      : { is_locked: false, locked_until: null, failed_login_count: 0, failed_login_attempts: 0 }
  );

  if (locked) {
    store.revokeAllUserSessions(id);
    const revokedJtis = await securityStore.revokeAllUserSessions(id, actorUserId, 'Account locked by administrator');
    for (const j of revokedJtis) store.revokeToken(j);
  } else if (updated) {
    if (updated.email) securityMonitor.clearFailedLoginAttempts(updated.email);
    if (updated.username) securityMonitor.clearFailedLoginAttempts(updated.username);
  }

  return updated;
}

export async function verifyPgRefreshSessionActive(accessJti: string): Promise<{ active: boolean; reason?: string }> {
  const db = await getActivePgPool();
  if (!db) return { active: true };
  try {
    const res = await db.query<{ status: string }>(
      `SELECT status FROM user_sessions WHERE access_jti = $1 LIMIT 1`,
      [accessJti]
    );
    if (res.rows && res.rows.length > 0 && res.rows[0].status !== 'active') {
      return { active: false, reason: `Session is ${res.rows[0].status}.` };
    }
  } catch {
    // Table may not exist in minimal unit-test mocks
  }
  return { active: true };
}
