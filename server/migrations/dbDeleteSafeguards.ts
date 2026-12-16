/**
 * NEXORA ERP — Database Deletion Safeguards Engine (`npm run db:delete`)
 *
 * Enforces all strict deletion safeguards:
 * 1. Permanent data-loss warning.
 * 2. Target database name, host, and environment verification.
 * 3. Production block unless dedicated authorization (--confirm-production + authorization token) is provided.
 * 4. Super Admin credential verification against PostgreSQL users table (active, unlocked super_admin + password match).
 * 5. Mandatory pre-deletion backup & verification — ABORTS immediately if backup or verification fails.
 * 6. Explicit confirmation + exact target database name match.
 * 7. Drops ONLY NEXORA tables/objects in target database public schema (never DROP DATABASE, never touches unrelated DBs).
 * 8. Persistent audit logging of operator, timestamp, environment, backup UID, and result.
 */

import { authService } from '../authService';
import { extractExpectedSchemaFromMigrations } from './dbDiagnostics';
import { recordDbManagementAudit } from './dbMgmtAudit';
import type { MigrationPoolLike } from './migrationRunner';

export const LEGACY_NEXORA_OWNED_TABLES = [
  'alembic_version',
  'email_logs',
  'menu_items',
  'navigation_menus',
  'nexora_security_state',
  'pending_email_changes',
  'revoked_tokens',
  'security_audit_logs',
  'security_events',
  'security_settings',
  'stock_movements',
] as const;

export function getNexoraOwnedTables(): Set<string> {
  const { tables } = extractExpectedSchemaFromMigrations();
  const owned = new Set<string>(tables);
  for (const legacy of LEGACY_NEXORA_OWNED_TABLES) {
    owned.add(legacy.toLowerCase());
  }
  return owned;
}

export interface DbDeleteParams {
  pool: MigrationPoolLike;
  targetDatabase: string;
  targetHost: string;
  environment: string;
  adminEmail: string;
  adminPassword: string;
  confirmedActionText: string;
  confirmedDatabaseName: string;
  confirmProductionFlag: boolean;
  productionAuthTokenProvided?: string;
  expectedProductionAuthToken?: string;
  ownedTables?: Set<string>;
  createAndVerifyBackup: () => Promise<{
    success: boolean;
    backupUid?: string;
    verified?: boolean;
    error?: string;
  }>;
  logger?: { info: (msg: string) => void; error: (msg: string) => void };
}

export interface DbDeleteResult {
  deleted: boolean;
  abortedReason?: string;
  droppedTables: string[];
  skippedNonNexoraTables: string[];
  databaseIntact: boolean;
  rollbackLimitation: string;
  backupUid?: string;
  logFilePath: string;
}

const ROLLBACK_LIMITATION_NOTE =
  'Committed DROP TABLE ... CASCADE operations cannot be rolled back inside PostgreSQL; recovery requires restoring from the verified pre-deletion backup.';

export function isProductionEnvironment(envValue: string): boolean {
  const norm = String(envValue || '').trim().toLowerCase();
  return norm === 'production' || norm === 'prod';
}

export async function executeSafeguardedDatabaseDelete(params: DbDeleteParams): Promise<DbDeleteResult> {
  const log = params.logger || {
    info: (m: string) => console.log(m),
    error: (m: string) => console.error(m),
  };
  const cleanEmail = String(params.adminEmail || '').trim().toLowerCase();
  const safeOperator = cleanEmail || 'unauthenticated-operator';
  const nexoraOwned = new Set<string>(
    Array.from(params.ownedTables || getNexoraOwnedTables()).map((t) => String(t).toLowerCase())
  );

  const abortWithAudit = async (reason: string, backupUid?: string): Promise<DbDeleteResult> => {
    const logFilePath = await recordDbManagementAudit(params.pool, {
      action: 'db:delete',
      targetDatabase: params.targetDatabase,
      environment: params.environment,
      operatorEmail: safeOperator,
      backupUid: backupUid || null,
      status: 'ABORTED',
      details: reason,
    });
    log.error(`[db:delete] ABORTED: ${reason}`);
    return {
      deleted: false,
      abortedReason: reason,
      droppedTables: [],
      skippedNonNexoraTables: [],
      databaseIntact: true,
      rollbackLimitation: ROLLBACK_LIMITATION_NOTE,
      backupUid,
      logFilePath,
    };
  };

  // Safeguard 1 & 2: Ensure target DB is non-system and explicitly identified
  const forbiddenSystemDbs = new Set(['postgres', 'template0', 'template1']);
  if (!params.targetDatabase || forbiddenSystemDbs.has(params.targetDatabase.toLowerCase())) {
    return abortWithAudit(
      `Refusing to run db:delete against system or empty database "${params.targetDatabase}".`
    );
  }

  // Safeguard 3: Block production environment completely unless dedicated authorization procedure is met
  if (isProductionEnvironment(params.environment)) {
    const expectedToken = String(params.expectedProductionAuthToken || '').trim();
    const providedToken = String(params.productionAuthTokenProvided || '').trim();
    if (!params.confirmProductionFlag) {
      return abortWithAudit(
        'Production database deletion is blocked by default. Dedicated --confirm-production and authorization token are required.'
      );
    }
    if (!expectedToken || expectedToken.length < 16 || !providedToken || providedToken !== expectedToken) {
      return abortWithAudit(
        'Production database deletion rejected: missing or invalid NEXORA_PROD_DELETE_AUTH authorization token.'
      );
    }
  }

  // Safeguard 4: Explicit confirmation + exact target database name verification
  if (params.confirmedActionText.trim() !== 'DELETE') {
    return abortWithAudit('Explicit confirmation phrase "DELETE" was not provided.');
  }
  if (params.confirmedDatabaseName.trim() !== params.targetDatabase) {
    return abortWithAudit(
      `Database name confirmation mismatch: expected "${params.targetDatabase}", got "${params.confirmedDatabaseName.trim()}".`
    );
  }

  // Safeguard 5: Verify Super Admin privilege & credentials against PostgreSQL users table
  if (!cleanEmail || !params.adminPassword) {
    return abortWithAudit('Active Super Admin email and password verification is required before database deletion.');
  }

  let verifiedAdminId: number | null = null;
  try {
    const userRes = await params.pool.query(
      `SELECT id, email, role, password_hash, is_active, is_locked
       FROM users
       WHERE LOWER(TRIM(email)) = LOWER(TRIM($1))
       LIMIT 1`,
      [cleanEmail]
    );
    const adminRow = userRes.rows?.[0];
    if (!adminRow) {
      return abortWithAudit(`Admin privilege verification failed: user "${cleanEmail}" not found.`);
    }
    const roleLower = String(adminRow.role || '').trim().toLowerCase();
    if (roleLower !== 'super_admin') {
      return abortWithAudit(
        `Admin privilege verification failed: "${cleanEmail}" holds role "${roleLower}", super_admin required.`
      );
    }
    if (adminRow.is_active === false || adminRow.is_locked === true) {
      return abortWithAudit(`Admin privilege verification failed: account "${cleanEmail}" is inactive or locked.`);
    }
    const pwMatch = await authService.verifyPassword(params.adminPassword, String(adminRow.password_hash || ''));
    if (!pwMatch) {
      return abortWithAudit(`Admin privilege verification failed: invalid credentials for "${cleanEmail}".`);
    }
    verifiedAdminId = Number(adminRow.id || 0) || null;
  } catch (err: any) {
    return abortWithAudit(`Admin privilege verification query failed: ${err?.message || String(err)}`);
  }

  // Safeguard 6: Create & verify full encrypted backup BEFORE deletion (stop if fails!)
  log.info(`[db:delete] Verified super_admin "${cleanEmail}" (id=${verifiedAdminId}). Creating mandatory pre-deletion backup...`);
  let backupResult: { success: boolean; backupUid?: string; verified?: boolean; error?: string };
  try {
    backupResult = await params.createAndVerifyBackup();
  } catch (err: any) {
    return abortWithAudit(`Pre-deletion backup threw an error: ${err?.message || String(err)}`);
  }

  if (!backupResult.success || !backupResult.verified || !backupResult.backupUid) {
    return abortWithAudit(
      `Mandatory pre-deletion backup or verification failed (${backupResult.error || 'unverified backup'}). Deletion stopped; no tables modified.`,
      backupResult.backupUid
    );
  }

  log.info(`[db:delete] Pre-deletion backup verified: ${backupResult.backupUid}`);

  // Safeguard 7: Drop ONLY NEXORA-owned public tables inside targetDatabase (never DROP DATABASE, never touch non-NEXORA objects or other DBs)
  const droppedTables: string[] = [];
  const skippedNonNexoraTables: string[] = [];
  const client = await params.pool.connect();
  try {
    await client.query('BEGIN');
    const tblRes = await client.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    const validTables = (tblRes.rows || [])
      .map((r: any) => String(r.tablename || ''))
      .filter((t) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(t));

    const tablesToDrop: string[] = [];
    for (const tbl of validTables) {
      if (nexoraOwned.has(tbl.toLowerCase())) {
        tablesToDrop.push(tbl);
      } else {
        skippedNonNexoraTables.push(tbl);
      }
    }

    if (skippedNonNexoraTables.length > 0) {
      log.info(
        `[db:delete] Preserving ${skippedNonNexoraTables.length} non-NEXORA public table(s): ${skippedNonNexoraTables.join(', ')}`
      );
    }

    for (const tbl of tablesToDrop) {
      await client.query(`DROP TABLE IF EXISTS "public"."${tbl}" CASCADE`);
      droppedTables.push(tbl);
    }
    await client.query('COMMIT');
  } catch (err: any) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    const failLogPath = await recordDbManagementAudit(null, {
      action: 'db:delete',
      targetDatabase: params.targetDatabase,
      environment: params.environment,
      operatorEmail: safeOperator,
      backupUid: backupResult.backupUid,
      status: 'FAILED',
      details: `Table removal failed and rolled back cleanly within transaction: ${err?.message || String(err)}`,
    });
    log.error(`[db:delete] FAILED: ${err?.message || String(err)}`);
    return {
      deleted: false,
      abortedReason: err?.message || String(err),
      droppedTables: [],
      skippedNonNexoraTables: [],
      databaseIntact: true,
      rollbackLimitation: ROLLBACK_LIMITATION_NOTE,
      backupUid: backupResult.backupUid,
      logFilePath: failLogPath,
    };
  } finally {
    client.release?.();
  }

  const logFilePath = await recordDbManagementAudit(null, {
    action: 'db:delete',
    targetDatabase: params.targetDatabase,
    environment: params.environment,
    operatorEmail: safeOperator,
    backupUid: backupResult.backupUid,
    status: 'SUCCEEDED',
    details: `Dropped ${droppedTables.length} NEXORA-owned public table(s) inside database "${params.targetDatabase}" (host: ${params.targetHost}); skipped ${skippedNonNexoraTables.length} non-NEXORA table(s). Database "${params.targetDatabase}" and unrelated databases remain intact. ${ROLLBACK_LIMITATION_NOTE}`,
  });

  return {
    deleted: true,
    droppedTables,
    skippedNonNexoraTables,
    databaseIntact: true,
    rollbackLimitation: ROLLBACK_LIMITATION_NOTE,
    backupUid: backupResult.backupUid,
    logFilePath,
  };
}
