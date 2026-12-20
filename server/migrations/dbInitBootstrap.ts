/**
 * NEXORA ERP — Unified PostgreSQL Database Initialization Bootstrap
 *
 * Used by `npm run db:init` (`scripts/db-init.ts`) and integration tests.
 * Guarantees 100% schema parity with `npm run db:update`:
 * 1. Runs all pending versioned migrations (`runPendingMigrations`) idempotently.
 * 2. Seeds ONLY essential system RBAC roles, permissions, role_permissions, and
 *    default system settings without inserting any dummy/demo business records.
 * 3. Implements strict One-Time Super Admin Bootstrap:
 *    - Disabled by default (`SUPER_ADMIN_ENABLED=false`).
 *    - Zero hardcoded fallback email or password.
 *    - Enforces strong email + password policy and rolls back transactionally on error.
 *    - Checks both `system_bootstrap_state` and `users` so an existing Super Admin
 *      or completed bootstrap is never reset or overwritten.
 */

import { authService } from '../authService';
import { store } from '../store';
import {
  runPendingMigrations,
  type MigrationPoolLike,
  type MigrationRunSummary,
} from './migrationRunner';
import {
  DbInitializationError,
  inferRequiredActionFromDbError,
  sanitizeDatabaseErrorMessage,
} from './dbSafety';
import { executeLoggedMigrationQuery, logMigrationEvent } from './migrationSqlLogger';

export interface DbInitLogger {
  info: (msg: string) => void;
  error: (msg: string) => void;
}

export interface DbInitSummary {
  migrations: MigrationRunSummary;
  rolesEnsured: number;
  permissionsEnsured: number;
  rolePermissionsSeeded: number;
  settingsEnsured: number;
  superAdminStatus: 'created' | 'preserved' | 'already_completed' | 'disabled';
  superAdminEmail?: string;
}

const BOOTSTRAP_KEY_SUPER_ADMIN = 'super_admin_bootstrap';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function resolveSuperAdminEnv() {
  let firstName = (process.env.SUPER_ADMIN_FIRST_NAME || '').trim();
  let lastName = (process.env.SUPER_ADMIN_LAST_NAME || '').trim();
  const fullName = (process.env.SUPER_ADMIN_NAME || '').trim();
  if ((!firstName || !lastName) && fullName) {
    const parts = fullName.split(/\s+/);
    firstName = firstName || parts[0] || '';
    lastName = lastName || parts.slice(1).join(' ') || '';
  }

  const email = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const username = (process.env.SUPER_ADMIN_USERNAME || '').trim().toLowerCase() || (email ? email.split('@')[0] : 'superadmin');
  const password = process.env.SUPER_ADMIN_PASSWORD || '';
  const enabledRaw = (process.env.SUPER_ADMIN_ENABLED ?? 'false').trim().toLowerCase();
  const enabled = ['true', '1', 'yes', 'on'].includes(enabledRaw);

  return {
    enabled,
    firstName: firstName || 'System',
    lastName: lastName || 'Administrator',
    email,
    username,
    password,
  };
}

const INIT_BOOTSTRAP_LOCK_KEY = 88421008;

export async function runDbInitBootstrap(
  pool: MigrationPoolLike,
  logger: DbInitLogger = {
    info: (m) => console.log(m),
    error: (m) => console.error(m),
  }
): Promise<DbInitSummary> {
  let lockClient: Awaited<ReturnType<MigrationPoolLike['connect']>> | null = null;
  let bootstrapLockAcquired = false;
  try {
    lockClient = await pool.connect();
    await lockClient.query('SELECT pg_advisory_lock($1)', [INIT_BOOTSTRAP_LOCK_KEY]);
    bootstrapLockAcquired = true;
  } catch {
    // Lightweight unit-test mocks may not implement pg_advisory_lock
  }

  try {
    const migrations = await runPendingMigrations(pool, undefined, logger);
    if (!migrations.success) {
      const failedVer = migrations.failed?.version || 'schema_migration';
      const rawCause = migrations.failed?.error || 'Unknown migration error';
      throw new DbInitializationError({
        step: 'Schema Migrations & Drift Reconciliation',
        table: failedVer,
        operation: 'MIGRATE',
        rolledBack: true,
        requiredAction: inferRequiredActionFromDbError({ message: rawCause }, failedVer),
        cause: rawCause,
      });
    }

  let rolesEnsured = 0;
  let permissionsEnsured = 0;
  let rolePermissionsSeeded = 0;
  let settingsEnsured = 0;
  let superAdminStatus: DbInitSummary['superAdminStatus'] = 'disabled';
  let resolvedAdminEmail: string | undefined;
  const envAdmin = resolveSuperAdminEnv();

  let currentStep = 'Transaction Setup';
  let currentTable = 'connection';
  let currentOperation = 'BEGIN';

  const client = await pool.connect();
  try {
    logMigrationEvent(logger, 'info', 'MIGRATION STARTED: rbac_and_bootstrap — RBAC Roles, Permissions, Settings & Super Admin Bootstrap');
    await executeLoggedMigrationQuery(client, 'BEGIN', undefined, logger);

    // 1. Essential System Roles (strictly non-overwriting: preserves existing role names/descriptions/active flags)
    currentStep = 'RBAC Roles Initialization';
    currentTable = 'roles';
    currentOperation = 'INSERT IF NOT EXISTS';
    const systemRoles = store.getRoles();
    const roleIdByCode = new Map<string, number>();
    let missingRoleLookupNeeded = false;
    for (const r of systemRoles) {
      const code = String(r.code || '').trim();
      if (!code) continue;
      const res = await executeLoggedMigrationQuery(
        client,
        `INSERT INTO roles (name, code, description, is_system, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
         ON CONFLICT (code) DO NOTHING
         RETURNING id, code`,
        [r.name, code, r.description || '', Boolean(r.is_system), Boolean(r.is_active)],
        logger,
        { maskParams: true }
      );
      if (res.rows?.[0]?.id != null && Number.isFinite(Number(res.rows[0].id))) {
        roleIdByCode.set(code, Number(res.rows[0].id));
      } else {
        missingRoleLookupNeeded = true;
      }
      rolesEnsured++;
    }
    if (missingRoleLookupNeeded) {
      currentOperation = 'SELECT EXISTING ROLES';
      const existingRolesRes = await client.query(`SELECT id, code FROM roles`);
      for (const row of existingRolesRes.rows || []) {
        if (row.code && row.id != null && Number.isFinite(Number(row.id)) && !roleIdByCode.has(String(row.code))) {
          roleIdByCode.set(String(row.code), Number(row.id));
        }
      }
    }

    // 2. Essential Permissions Catalog (strictly non-overwriting + duplicate-safe)
    currentStep = 'Permissions Catalog Initialization';
    currentTable = 'permissions';
    currentOperation = 'INSERT IF NOT EXISTS';
    const catalogPermissions = store.getPermissions();
    const permIdByCode = new Map<string, number>();
    const seenPermCodes = new Set<string>();
    let missingPermLookupNeeded = false;
    for (const p of catalogPermissions) {
      const code = String(p.code || '').trim();
      const normCode = code.toLowerCase();
      if (!code || seenPermCodes.has(normCode)) continue;
      seenPermCodes.add(normCode);

      const category = String(p.category || 'action').trim() || 'action';
      const description = `${category}: ${p.name}`;
      const res = await executeLoggedMigrationQuery(
        client,
        `INSERT INTO permissions (code, name, module, category, description)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (code) DO NOTHING
         RETURNING id, code`,
        [code, p.name, p.module, category, description],
        logger,
        { maskParams: true }
      );
      if (res.rows?.[0]?.id != null && Number.isFinite(Number(res.rows[0].id))) {
        permIdByCode.set(code, Number(res.rows[0].id));
      } else {
        missingPermLookupNeeded = true;
      }
      permissionsEnsured++;
    }
    if (missingPermLookupNeeded) {
      currentOperation = 'SELECT EXISTING PERMISSIONS';
      const existingPermsRes = await client.query(`SELECT id, code FROM permissions`);
      for (const row of existingPermsRes.rows || []) {
        if (row.code && row.id != null && Number.isFinite(Number(row.id)) && !permIdByCode.has(String(row.code))) {
          permIdByCode.set(String(row.code), Number(row.id));
        }
      }
    }

    // 3. Default Role -> Permission mappings (non-destructive: skips roles that already have configured mappings so custom revocations are preserved)
    currentStep = 'Role-Permission Matrix Initialization';
    currentTable = 'role_permissions';
    currentOperation = 'CHECK EXISTING ROLE CONFIGURATIONS';
    const configuredRoleIds = new Set<number>();
    const configuredRoleCodes = new Set<string>();
    const existingMappingsRes = await client.query(
      `SELECT DISTINCT role_id, LOWER(TRIM(COALESCE(role_code, ''))) AS role_code FROM role_permissions`
    );
    for (const row of existingMappingsRes.rows || []) {
      if (row.role_id != null) configuredRoleIds.add(Number(row.role_id));
      if (row.role_code) configuredRoleCodes.add(String(row.role_code).trim().toLowerCase());
    }

    currentOperation = 'INSERT DEFAULT ROLE PERMISSIONS';
    for (const r of systemRoles) {
      const roleId = roleIdByCode.get(r.code);
      if (!roleId) continue;
      if (configuredRoleIds.has(roleId) || configuredRoleCodes.has(String(r.code).toLowerCase())) {
        // Existing role-permission configuration already present: never silently overwrite or re-grant revoked permissions
        continue;
      }
      const codes = store.getRolePermissions(r.code);
      for (const code of codes) {
        const permId = permIdByCode.get(code);
        if (!permId) continue;
        await executeLoggedMigrationQuery(
          client,
          `INSERT INTO role_permissions (role_id, permission_id, role_code, permission_code)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT DO NOTHING`,
          [roleId, permId, r.code, code],
          logger,
          { maskParams: true }
        );
        rolePermissionsSeeded++;
      }
    }

    // 3b. Sync RBAC Menu Hierarchy Catalog (non-destructive catalog upsert; zero automatic role_menus grants)
    currentStep = 'RBAC Menu Catalog Initialization';
    currentTable = 'rbac_menus';
    currentOperation = 'UPSERT MENU CATALOG';
    const { getAllMenuCatalogEntries } = await import('../../shared/rbacNavigation');
    const menuCatalog = getAllMenuCatalogEntries();
    for (const m of menuCatalog) {
      await executeLoggedMigrationQuery(
        client,
        `INSERT INTO rbac_menus (
           menu_key, parent_key, section_key, level, label, route, icon, display_order, is_active, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
         ON CONFLICT (menu_key) DO UPDATE SET
           parent_key = EXCLUDED.parent_key,
           section_key = EXCLUDED.section_key,
           level = EXCLUDED.level,
           label = EXCLUDED.label,
           route = EXCLUDED.route,
           icon = EXCLUDED.icon,
           display_order = EXCLUDED.display_order,
           updated_at = NOW()`,
        [
          m.menu_key,
          m.parent_key,
          m.section_key,
          m.level,
          m.label,
          m.route,
          m.icon,
          m.display_order,
          Boolean(m.is_active),
        ],
        logger,
        { maskParams: true }
      ).catch(() => {});
    }

    // 4. Essential System Settings defaults (DO NOTHING on existing keys so user overrides persist; skip masked secrets)
    currentStep = 'System Settings Initialization';
    currentTable = 'system_settings';
    currentOperation = 'INSERT DEFAULT SETTINGS';
    const settingDefs = store.getSettingDefinitions();
    for (const s of settingDefs) {
      if (s.isSensitive) continue;
      const defaultVal = s.envKey && process.env[s.envKey] ? process.env[s.envKey]! : s.defaultValue;
      await executeLoggedMigrationQuery(
        client,
        `INSERT INTO system_settings (setting_key, setting_value, category, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (setting_key) DO NOTHING`,
        [s.key, String(defaultVal ?? ''), s.category || 'general'],
        logger,
        { maskParams: true }
      );
      settingsEnsured++;
    }

    // 5. One-Time Super Admin Bootstrap (Authoritative DB completion check + env verification)
    currentStep = 'Super Admin Bootstrap Check';
    currentTable = 'system_bootstrap_state';
    currentOperation = 'SELECT BOOTSTRAP STATE';
    let bootstrapCompletedRecord: { status?: string; super_admin_email?: string; super_admin_user_id?: number } | null = null;
    try {
      const stateRes = await client.query(
        `SELECT bootstrap_key, status, super_admin_user_id, super_admin_email
         FROM system_bootstrap_state
         WHERE bootstrap_key = $1
         LIMIT 1`,
        [BOOTSTRAP_KEY_SUPER_ADMIN]
      );
      if (stateRes.rows?.[0]?.status === 'completed') {
        bootstrapCompletedRecord = stateRes.rows[0];
      }
    } catch {
      // Lightweight unit-test pools might not track system_bootstrap_state rows
    }

    currentTable = 'users';
    currentOperation = 'LOOKUP EXISTING SUPER ADMIN';
    const existingSuperRes = await client.query(
      `SELECT id, email, role
       FROM users
       WHERE LOWER(TRIM(role)) = 'super_admin'
          OR ($1 <> '' AND LOWER(TRIM(email)) = LOWER(TRIM($1)))
          OR ($2 <> '' AND LOWER(TRIM(COALESCE(username, ''))) = LOWER(TRIM($2)))
       ORDER BY CASE WHEN LOWER(TRIM(role)) = 'super_admin' THEN 0 ELSE 1 END, id ASC
       LIMIT 1`,
      [envAdmin.email, envAdmin.username]
    );
    const existingSuper = existingSuperRes.rows?.[0] || null;

    if (bootstrapCompletedRecord || existingSuper) {
      if (existingSuper) {
        const existingId = Number(existingSuper.id);
        resolvedAdminEmail = String(existingSuper.email || envAdmin.email || '');
        currentTable = 'user_roles';
        currentOperation = 'ENSURE SUPER ADMIN ROLE';
        await executeLoggedMigrationQuery(
          client,
          `INSERT INTO user_roles (user_id, role_code, created_at)
           VALUES ($1, 'super_admin', NOW())
           ON CONFLICT (user_id, role_code) DO NOTHING`,
          [existingId],
          logger,
          { maskParams: true }
        );
        if (!bootstrapCompletedRecord) {
          currentTable = 'system_bootstrap_state';
          currentOperation = 'RECORD PRESERVED SUPER ADMIN';
          await executeLoggedMigrationQuery(
            client,
            `INSERT INTO system_bootstrap_state (
               bootstrap_key, status, super_admin_user_id, super_admin_email, completed_at, updated_at, notes
             ) VALUES ($1, 'completed', $2, $3, NOW(), NOW(), $4)
             ON CONFLICT (bootstrap_key) DO NOTHING`,
            [
              BOOTSTRAP_KEY_SUPER_ADMIN,
              existingId,
              resolvedAdminEmail,
              'Existing Super Admin detected and preserved without modifying credentials.',
            ],
            logger,
            { maskParams: true }
          );
        }
        superAdminStatus = bootstrapCompletedRecord ? 'already_completed' : 'preserved';
        logger.info(`[db:init] Existing Super Admin preserved (${resolvedAdminEmail}); password untouched.`);
      } else {
        resolvedAdminEmail = bootstrapCompletedRecord?.super_admin_email || undefined;
        superAdminStatus = 'already_completed';
        logger.info('[db:init] Super Admin one-time bootstrap already completed in system_bootstrap_state.');
      }
    } else if (!envAdmin.enabled) {
      superAdminStatus = 'disabled';
      logger.info('[SKIP] Super Admin bootstrap is disabled (SUPER_ADMIN_ENABLED=false).');
    } else {
      // Strictly validate email & password policy before creating Super Admin (zero hardcoded fallbacks)
      currentStep = 'Super Admin Credential Validation';
      currentTable = 'users';
      currentOperation = 'VALIDATE SUPER ADMIN POLICY';
      if (!envAdmin.email || !EMAIL_REGEX.test(envAdmin.email)) {
        throw new Error(
          'Super Admin bootstrap is enabled (SUPER_ADMIN_ENABLED=true), but SUPER_ADMIN_EMAIL is missing or invalid.'
        );
      }
      if (!envAdmin.password) {
        throw new Error(
          'Super Admin bootstrap is enabled (SUPER_ADMIN_ENABLED=true), but SUPER_ADMIN_PASSWORD is empty.'
        );
      }
      const policy = authService.validatePasswordPolicy(envAdmin.password);
      if (!policy.valid) {
        throw new Error(
          `SUPER_ADMIN_PASSWORD rejected by password policy: ${policy.message || policy.errors.join(' ')}`
        );
      }

      currentStep = 'Super Admin Account Creation';
      currentOperation = 'INSERT SUPER ADMIN';
      try {
        await client.query('SAVEPOINT sp_sync_users_seq');
        await client.query(
          `SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1), (SELECT COUNT(*) > 0 FROM users))`
        );
        await client.query('RELEASE SAVEPOINT sp_sync_users_seq');
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT sp_sync_users_seq').catch(() => {});
        await client.query('RELEASE SAVEPOINT sp_sync_users_seq').catch(() => {});
      }

      const passwordHash = await authService.hashPassword(envAdmin.password);
      const fullName = `${envAdmin.firstName} ${envAdmin.lastName}`.trim();
      const insUser = await executeLoggedMigrationQuery(
        client,
        `INSERT INTO users (
           first_name, last_name, name, email, username, department,
           password_hash, password_history, role,
           is_active, is_verified, is_locked, locked_until,
           failed_login_count, failed_login_attempts,
           password_changed_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, 'System Architecture',
           $6, $7::jsonb, 'super_admin',
           TRUE, TRUE, FALSE, NULL,
           0, 0,
           NOW(), NOW(), NOW()
         )
         ON CONFLICT DO NOTHING
         RETURNING id, email`,
        [
          envAdmin.firstName,
          envAdmin.lastName,
          fullName,
          envAdmin.email,
          envAdmin.username,
          passwordHash,
          JSON.stringify([passwordHash]),
        ],
        logger,
        { maskParams: true }
      );

      if (!insUser.rows || insUser.rows.length === 0) {
        const conflictLookup = await client.query(
          `SELECT id, email FROM users
           WHERE LOWER(TRIM(role)) = 'super_admin'
              OR LOWER(TRIM(email)) = LOWER(TRIM($1))
              OR LOWER(TRIM(COALESCE(username, ''))) = LOWER(TRIM($2))
           ORDER BY id ASC
           LIMIT 1`,
          [envAdmin.email, envAdmin.username]
        );
        const preservedId = Number(conflictLookup.rows?.[0]?.id || 0);
        resolvedAdminEmail = String(conflictLookup.rows?.[0]?.email || envAdmin.email);
        if (preservedId > 0) {
          await executeLoggedMigrationQuery(
            client,
            `INSERT INTO user_roles (user_id, role_code, created_at)
             VALUES ($1, 'super_admin', NOW())
             ON CONFLICT (user_id, role_code) DO NOTHING`,
            [preservedId],
            logger,
            { maskParams: true }
          );
          await executeLoggedMigrationQuery(
            client,
            `INSERT INTO system_bootstrap_state (
               bootstrap_key, status, super_admin_user_id, super_admin_email, completed_at, updated_at, notes
             ) VALUES ($1, 'completed', $2, $3, NOW(), NOW(), $4)
             ON CONFLICT (bootstrap_key) DO NOTHING`,
            [
              BOOTSTRAP_KEY_SUPER_ADMIN,
              preservedId,
              resolvedAdminEmail,
              'Concurrent or existing Super Admin detected and preserved without modifying credentials.',
            ],
            logger,
            { maskParams: true }
          );
        }
        superAdminStatus = 'preserved';
        logger.info(`[db:init] Existing Super Admin preserved (${resolvedAdminEmail}); password untouched.`);
      } else {
        const newId = Number(insUser.rows?.[0]?.id || 0);
        resolvedAdminEmail = String(insUser.rows?.[0]?.email || envAdmin.email);
        if (newId > 0) {
          currentTable = 'user_roles';
          currentOperation = 'ASSIGN SUPER ADMIN ROLE';
          await executeLoggedMigrationQuery(
            client,
            `INSERT INTO user_roles (user_id, role_code, created_at)
             VALUES ($1, 'super_admin', NOW())
             ON CONFLICT (user_id, role_code) DO NOTHING`,
            [newId],
            logger,
            { maskParams: true }
          );
        }

        currentTable = 'system_bootstrap_state';
        currentOperation = 'RECORD BOOTSTRAP COMPLETION';
        await executeLoggedMigrationQuery(
          client,
          `INSERT INTO system_bootstrap_state (
             bootstrap_key, status, super_admin_user_id, super_admin_email, completed_at, updated_at, notes
           ) VALUES ($1, 'completed', $2, $3, NOW(), NOW(), $4)
           ON CONFLICT (bootstrap_key) DO UPDATE SET
             status = 'completed',
             super_admin_user_id = EXCLUDED.super_admin_user_id,
             super_admin_email = EXCLUDED.super_admin_email,
             completed_at = COALESCE(system_bootstrap_state.completed_at, NOW()),
             updated_at = NOW(),
             notes = EXCLUDED.notes`,
          [
            BOOTSTRAP_KEY_SUPER_ADMIN,
            newId > 0 ? newId : null,
            resolvedAdminEmail,
            'Initial Super Admin bootstrapped once via npm run db:init.',
          ],
          logger,
          { maskParams: true }
        );

        currentTable = 'audit_trail';
        currentOperation = 'RECORD AUDIT TRAIL';
        await executeLoggedMigrationQuery(
          client,
          `INSERT INTO audit_trail (actor_user_id, actor_email, action, module, details, ip_address, created_at)
           VALUES ($1, $2, 'SUPER_ADMIN_BOOTSTRAPPED', 'Authentication', $3, '127.0.0.1', NOW())`,
          [
            newId > 0 ? newId : null,
            resolvedAdminEmail,
            `One-time Super Admin bootstrap completed for ${resolvedAdminEmail} via db:init.`,
          ],
          logger,
          { maskParams: true }
        );

        superAdminStatus = 'created';
        logger.info(`[db:init] Initial Super Admin bootstrapped (${resolvedAdminEmail}). Set SUPER_ADMIN_ENABLED=false in .env.`);
      }
    }

    currentStep = 'Transaction Commit';
    currentTable = 'transaction';
    currentOperation = 'COMMIT';
    await executeLoggedMigrationQuery(client, 'COMMIT', undefined, logger);
    logMigrationEvent(logger, 'success', 'MIGRATION COMPLETED SUCCESSFULLY: rbac_and_bootstrap');
  } catch (err: any) {
    let rolledBack = false;
    try {
      await executeLoggedMigrationQuery(client, 'ROLLBACK', undefined, logger);
      rolledBack = true;
    } catch {
      rolledBack = false;
    }
    logMigrationEvent(logger, 'error', `MIGRATION FAILED (ROLLED BACK): rbac_and_bootstrap — ${sanitizeDatabaseErrorMessage(err)}`);
    if (err instanceof DbInitializationError) {
      throw err;
    }
    const safeCause = sanitizeDatabaseErrorMessage(err);
    throw new DbInitializationError({
      step: currentStep,
      table: currentTable,
      operation: currentOperation,
      rolledBack,
      requiredAction: inferRequiredActionFromDbError(err, currentTable),
      cause: safeCause,
    });
  } finally {
    client.release?.();
  }

  return {
    migrations,
    rolesEnsured,
    permissionsEnsured,
    rolePermissionsSeeded,
    settingsEnsured,
    superAdminStatus,
    superAdminEmail: resolvedAdminEmail,
  };
  } finally {
    if (bootstrapLockAcquired && lockClient) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [INIT_BOOTSTRAP_LOCK_KEY]).catch(() => {});
    }
    lockClient?.release?.();
  }
}
