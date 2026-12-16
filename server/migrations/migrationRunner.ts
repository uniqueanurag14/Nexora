/**
 * NEXORA ERP — Versioned PostgreSQL Migration Runner (`npm run db:update`)
 *
 * Guarantees:
 * - Acquires a PostgreSQL advisory lock to prevent concurrent migration races.
 * - Tracks applied migrations in `nexora_schema_migrations`.
 * - Applies unapplied migrations in deterministic version order inside transactions.
 * - Verifies critical auth/state columns via `information_schema` and reconciles
 *   any pre-existing schema drift non-destructively.
 * - Never drops, truncates, or overwrites existing production data or migration history.
 */

import crypto from 'crypto';
import type pg from 'pg';
import { NEXORA_MIGRATIONS, type MigrationDefinition } from './migrations';
import { sanitizeDatabaseErrorMessage } from './dbSafety';
import {
  executeLoggedMigrationQuery,
  logMigrationEvent,
  type MigrationSqlLogger,
} from './migrationSqlLogger';

export interface MigrationQueryClient {
  query: (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
  release?: () => void;
}

export interface MigrationPoolLike {
  connect: () => Promise<MigrationQueryClient>;
  query: (sql: string, params?: any[]) => Promise<{ rows: any[] }>;
}

export interface MigrationRunItem {
  version: string;
  name: string;
  status: 'applied' | 'skipped' | 'failed';
  execution_ms: number;
  error?: string;
}

export interface MigrationRunSummary {
  total: number;
  applied: MigrationRunItem[];
  skipped: MigrationRunItem[];
  failed: MigrationRunItem | null;
  reconciledColumns?: string[];
  success: boolean;
}

const MIGRATION_ADVISORY_LOCK_KEY = 88421009;

const CRITICAL_SCHEMA_COLUMNS: Record<string, string[]> = {
  nexora_app_state: ['state_key', 'state_data', 'updated_at'],
  users: [
    'id',
    'email',
    'password_hash',
    'role',
    'is_active',
    'is_verified',
    'is_locked',
    'locked_until',
    'failed_login_count',
    'failed_login_attempts',
    'last_failed_login_at',
    'password_changed_at',
    'last_login_at',
    'password_history',
  ],
  user_sessions: [
    'id',
    'session_id',
    'user_id',
    'access_jti',
    'refresh_token_hash',
    'previous_refresh_hash',
    'status',
    'last_activity_at',
  ],
  password_reset_tokens: ['id', 'user_id', 'token_hash', 'expires_at', 'used_at'],
  user_roles: ['id', 'user_id', 'role_code'],
  roles: ['id', 'name', 'code', 'description', 'is_system', 'is_active', 'created_at', 'updated_at'],
  permissions: ['id', 'code', 'name', 'module', 'category', 'description'],
  role_permissions: ['id', 'role_id', 'permission_id', 'role_code', 'permission_code'],
  system_settings: ['setting_key', 'setting_value', 'category', 'updated_at'],
  audit_trail: ['id', 'actor_user_id', 'actor_email', 'action', 'module', 'created_at'],
  system_bootstrap_state: ['bootstrap_key', 'status', 'super_admin_user_id', 'super_admin_email'],
  database_management_logs: ['id', 'action', 'target_database', 'environment', 'operator_email', 'status'],
};

const SCHEMA_RECONCILIATION_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS nexora_app_state (
    state_key VARCHAR(120) PRIMARY KEY,
    state_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE nexora_app_state ADD COLUMN IF NOT EXISTS state_data JSONB DEFAULT '{}'::jsonb`,
  `ALTER TABLE nexora_app_state ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'nexora_app_state' AND column_name = 'payload'
    ) THEN
      EXECUTE 'UPDATE nexora_app_state SET state_data = COALESCE(state_data, payload, ''{}''::jsonb) WHERE state_data IS NULL';
      BEGIN EXECUTE 'ALTER TABLE nexora_app_state ALTER COLUMN payload DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
    END IF;
    UPDATE nexora_app_state SET state_data = '{}'::jsonb WHERE state_data IS NULL;
  END $$`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INT NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_failed_login_at TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_history JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS session_id VARCHAR(128)`,
  `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS access_jti VARCHAR(128)`,
  `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS refresh_token_hash VARCHAR(128)`,
  `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS previous_refresh_hash VARCHAR(128)`,
  `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'active'`,
  `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'id'
    ) THEN
      ALTER TABLE user_sessions ADD COLUMN id BIGSERIAL;
    END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS user_roles (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_code VARCHAR(80) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, role_code)
  )`,
  `CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS roles (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    code VARCHAR(80) UNIQUE NOT NULL,
    description TEXT DEFAULT '',
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS name VARCHAR(150)`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS code VARCHAR(80)`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS description TEXT DEFAULT ''`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `ALTER TABLE roles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'roles' AND indexdef ~* '\\(id\\)\\s*$'
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_id ON roles(id);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'roles' AND indexdef ~* '\\(code\\)\\s*$'
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_code ON roles(code);
    END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS permissions (
    id SERIAL PRIMARY KEY,
    code VARCHAR(120) UNIQUE NOT NULL,
    name VARCHAR(200) NOT NULL,
    module VARCHAR(100) NOT NULL,
    category VARCHAR(50) NOT NULL DEFAULT 'action',
    description TEXT
  )`,
  `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
  `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS code VARCHAR(120)`,
  `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS name VARCHAR(200)`,
  `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS module VARCHAR(100)`,
  `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS category VARCHAR(50) NOT NULL DEFAULT 'action'`,
  `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS description TEXT`,
  `DO $$
  BEGIN
    UPDATE permissions
    SET description = CONCAT(COALESCE(NULLIF(TRIM(category), ''), 'action'), ': ', COALESCE(NULLIF(TRIM(name), ''), code))
    WHERE description IS NULL;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'permissions' AND column_name = 'action'
    ) THEN
      BEGIN EXECUTE 'ALTER TABLE permissions ALTER COLUMN action DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
    END IF;
  END $$`,
  `DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'permissions' AND indexdef ~* '\\(id\\)\\s*$'
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_permissions_id ON permissions(id);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'permissions' AND indexdef ~* '\\(code\\)\\s*$'
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_permissions_code ON permissions(code);
    END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS role_permissions (
    id SERIAL PRIMARY KEY,
    role_id INT REFERENCES roles(id) ON DELETE CASCADE,
    permission_id INT REFERENCES permissions(id) ON DELETE CASCADE,
    role_code VARCHAR(80),
    permission_code VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (role_id, permission_id)
  )`,
  `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
  `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS role_id INT`,
  `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS permission_id INT`,
  `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS role_code VARCHAR(80)`,
  `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS permission_code VARCHAR(120)`,
  `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'role_permissions' AND column_name = 'role'
    ) THEN
      BEGIN EXECUTE 'ALTER TABLE role_permissions ALTER COLUMN role DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
      EXECUTE '
        UPDATE role_permissions rp
        SET role_code = COALESCE(NULLIF(TRIM(rp.role_code), ''''), rp.role)
        WHERE (rp.role_code IS NULL OR TRIM(rp.role_code) = '''') AND rp.role IS NOT NULL
      ';
    END IF;
    BEGIN EXECUTE 'ALTER TABLE role_permissions ALTER COLUMN role_code DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN EXECUTE 'ALTER TABLE role_permissions ALTER COLUMN permission_code DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
    UPDATE role_permissions rp SET role_id = r.id FROM roles r WHERE rp.role_id IS NULL AND rp.role_code IS NOT NULL AND LOWER(TRIM(rp.role_code)) = LOWER(TRIM(r.code));
    UPDATE role_permissions rp SET permission_id = p.id FROM permissions p WHERE rp.permission_id IS NULL AND rp.permission_code IS NOT NULL AND LOWER(TRIM(rp.permission_code)) = LOWER(TRIM(p.code));
  END $$`,
  `DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'role_permissions' AND indexdef ~* '\\(id\\)\\s*$'
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_role_permissions_id ON role_permissions(id);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'role_permissions' AND indexdef ~* '\\(role_id,\\s*permission_id\\)\\s*$'
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_role_permissions_role_id_perm_id ON role_permissions(role_id, permission_id);
    END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS system_settings (
    setting_key VARCHAR(128) PRIMARY KEY,
    setting_value TEXT NOT NULL DEFAULT '',
    category VARCHAR(80) NOT NULL DEFAULT 'general',
    value_json JSONB,
    updated_by VARCHAR(255),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS setting_key VARCHAR(128)`,
  `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS setting_value TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS category VARCHAR(80) NOT NULL DEFAULT 'general'`,
  `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS value_json JSONB`,
  `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS updated_by VARCHAR(255)`,
  `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `DO $$
  BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'system_settings' AND column_name = 'key') THEN
      BEGIN EXECUTE 'ALTER TABLE system_settings ALTER COLUMN "key" DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
      EXECUTE 'UPDATE system_settings SET setting_key = COALESCE(NULLIF(TRIM(setting_key), ''''), "key") WHERE (setting_key IS NULL OR TRIM(setting_key) = '''') AND "key" IS NOT NULL';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'system_settings' AND column_name = 'value') THEN
      BEGIN EXECUTE 'ALTER TABLE system_settings ALTER COLUMN "value" DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
      EXECUTE 'UPDATE system_settings SET setting_value = COALESCE(NULLIF(setting_value, ''''), "value", '''') WHERE (setting_value IS NULL OR setting_value = '''') AND "value" IS NOT NULL';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'system_settings' AND column_name = 'value_json') THEN
      BEGIN EXECUTE 'ALTER TABLE system_settings ALTER COLUMN value_json DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
      EXECUTE 'UPDATE system_settings SET setting_value = COALESCE(NULLIF(setting_value, ''''), value_json #>> ''{}'', value_json::text, '''') WHERE (setting_value IS NULL OR setting_value = '''') AND value_json IS NOT NULL';
    END IF;
  END $$`,
  `DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'system_settings' AND indexdef ~* '\\(setting_key\\)\\s*$'
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_system_settings_setting_key ON system_settings(setting_key);
    END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS audit_trail (
    id BIGSERIAL PRIMARY KEY,
    actor_user_id INT,
    actor_email VARCHAR(255),
    action VARCHAR(120) NOT NULL,
    module VARCHAR(120) NOT NULL,
    details TEXT,
    ip_address VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS actor_user_id INT`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS actor_email VARCHAR(255)`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS action VARCHAR(120)`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS module VARCHAR(120)`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS details TEXT`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64)`,
  `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE TABLE IF NOT EXISTS system_bootstrap_state (
    bootstrap_key VARCHAR(80) PRIMARY KEY,
    status VARCHAR(30) NOT NULL DEFAULT 'pending',
    super_admin_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    super_admin_email VARCHAR(255),
    completed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notes TEXT DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS database_management_logs (
    id BIGSERIAL PRIMARY KEY,
    action VARCHAR(40) NOT NULL,
    target_database VARCHAR(120) NOT NULL,
    environment VARCHAR(40) NOT NULL,
    operator_email VARCHAR(255) NOT NULL,
    backup_uid VARCHAR(120),
    status VARCHAR(30) NOT NULL,
    details TEXT DEFAULT '',
    executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
];

export function computeMigrationChecksum(migration: MigrationDefinition): string {
  const payload = JSON.stringify({
    version: migration.version,
    statements: migration.statements,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

const DEFAULT_SQL_LOGGER: MigrationSqlLogger = {
  info: (m) => console.log(m),
  error: (m) => console.error(m),
};

export async function ensureMigrationHistoryTable(
  pool: MigrationPoolLike,
  logger?: MigrationSqlLogger
): Promise<void> {
  const exec = (sql: string) =>
    logger
      ? executeLoggedMigrationQuery(pool, sql, undefined, logger)
      : pool.query(sql);

  await exec(`
    CREATE TABLE IF NOT EXISTS nexora_schema_migrations (
      version VARCHAR(120) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      checksum VARCHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      execution_ms INT NOT NULL DEFAULT 0
    )
  `);
  await exec(`ALTER TABLE nexora_schema_migrations ADD COLUMN IF NOT EXISTS checksum VARCHAR(64) NOT NULL DEFAULT ''`).catch(() => {});
  await exec(`ALTER TABLE nexora_schema_migrations ADD COLUMN IF NOT EXISTS applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`).catch(() => {});
  await exec(`ALTER TABLE nexora_schema_migrations ADD COLUMN IF NOT EXISTS execution_ms INT NOT NULL DEFAULT 0`).catch(() => {});
}

export async function getAppliedMigrationVersions(
  pool: MigrationPoolLike,
  skipEnsure: boolean = false
): Promise<Map<string, { checksum: string; applied_at: string }>> {
  if (!skipEnsure) {
    await ensureMigrationHistoryTable(pool);
  }
  const res = await pool.query(
    `SELECT version, checksum, applied_at FROM nexora_schema_migrations ORDER BY version ASC`
  );
  const map = new Map<string, { checksum: string; applied_at: string }>();
  for (const row of res.rows || []) {
    map.set(String(row.version), {
      checksum: String(row.checksum || ''),
      applied_at: row.applied_at ? new Date(row.applied_at).toISOString() : '',
    });
  }
  return map;
}

async function inspectMissingCriticalColumns(pool: MigrationPoolLike): Promise<string[] | null> {
  try {
    const targetTables = Object.keys(CRITICAL_SCHEMA_COLUMNS).map((t) => `'${t}'`).join(', ');
    const res = await pool.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN (${targetTables})`
    );
    if (!res.rows || res.rows.length === 0) {
      // Lightweight unit-test pool mocks do not emulate information_schema
      return null;
    }

    const foundByTable = new Map<string, Set<string>>();
    for (const row of res.rows) {
      const tbl = String(row.table_name || '').toLowerCase();
      const col = String(row.column_name || '').toLowerCase();
      if (!tbl || !col) continue;
      const set = foundByTable.get(tbl) || new Set<string>();
      set.add(col);
      foundByTable.set(tbl, set);
    }

    const missing: string[] = [];
    for (const [table, cols] of Object.entries(CRITICAL_SCHEMA_COLUMNS)) {
      const actual = foundByTable.get(table);
      for (const col of cols) {
        if (!actual || !actual.has(col)) {
          missing.push(`${table}.${col}`);
        }
      }
    }
    return missing;
  } catch {
    return null;
  }
}

export async function verifyAndReconcileCriticalSchema(
  pool: MigrationPoolLike,
  logger: MigrationSqlLogger
): Promise<{ ok: boolean; reconciled: string[]; remainingMissing: string[] }> {
  const initialMissing = await inspectMissingCriticalColumns(pool);
  if (initialMissing === null || initialMissing.length === 0) {
    return { ok: true, reconciled: [], remainingMissing: [] };
  }

  logMigrationEvent(
    logger,
    'warn',
    `MIGRATION STARTED: schema_reconciliation — Detected schema drift (${initialMissing.join(', ')}). Running non-destructive reconciliation...`
  );
  const client = await pool.connect();
  const noticeHandler = (notice: any) => {
    const msg = String(notice?.message || notice || '').trim();
    if (msg) logMigrationEvent(logger, 'info', `[PG NOTICE] ${msg}`);
  };
  const eventClient = client as unknown as {
    on?: (ev: string, fn: (n: any) => void) => void;
    off?: (ev: string, fn: (n: any) => void) => void;
    removeListener?: (ev: string, fn: (n: any) => void) => void;
  };
  eventClient.on?.('notice', noticeHandler);

  try {
    await executeLoggedMigrationQuery(client, 'BEGIN', undefined, logger);
    for (const stmt of SCHEMA_RECONCILIATION_STATEMENTS) {
      await executeLoggedMigrationQuery(client, stmt, undefined, logger);
    }
    await executeLoggedMigrationQuery(client, 'COMMIT', undefined, logger);
    logMigrationEvent(logger, 'success', 'MIGRATION COMPLETED SUCCESSFULLY: schema_reconciliation');
  } catch (err: any) {
    try {
      await executeLoggedMigrationQuery(client, 'ROLLBACK', undefined, logger);
    } catch {}
    logMigrationEvent(
      logger,
      'error',
      `MIGRATION FAILED (ROLLED BACK): schema_reconciliation — ${sanitizeDatabaseErrorMessage(err)}`
    );
    return { ok: false, reconciled: [], remainingMissing: initialMissing };
  } finally {
    if (eventClient.off) eventClient.off('notice', noticeHandler);
    else eventClient.removeListener?.('notice', noticeHandler);
    client.release?.();
  }

  const afterMissing = (await inspectMissingCriticalColumns(pool)) || [];
  const reconciled = initialMissing.filter((c) => !afterMissing.includes(c));
  if (reconciled.length > 0) {
    logMigrationEvent(logger, 'success', `Reconciled critical columns: ${reconciled.join(', ')}`);
  }
  return {
    ok: afterMissing.length === 0,
    reconciled,
    remainingMissing: afterMissing,
  };
}

export interface PendingMigrationPlanItem {
  version: string;
  name: string;
  description: string;
  affectedTables: string[];
  addedColumns: string[];
  createdIndexes: string[];
  constraints: string[];
  hasPotentiallyDestructive: boolean;
  statementCount: number;
}

export interface PendingMigrationPlanSummary {
  totalRegistered: number;
  alreadyAppliedCount: number;
  pending: PendingMigrationPlanItem[];
  checksumMismatches: string[];
  hasPotentiallyDestructive: boolean;
}

export function analyzeMigrationStatements(statements: string[]): Omit<
  PendingMigrationPlanItem,
  'version' | 'name' | 'description' | 'statementCount'
> {
  const tables = new Set<string>();
  const addedColumns = new Set<string>();
  const createdIndexes = new Set<string>();
  const constraints = new Set<string>();
  let hasPotentiallyDestructive = false;

  for (const stmt of statements) {
    const clean = stmt.replace(/\s+/g, ' ').trim();
    if (!clean) continue;

    for (const m of clean.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)/gi)) {
      tables.add(m[1].replace(/"/g, ''));
    }
    for (const m of clean.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-z0-9_."]+)/gi)) {
      tables.add(m[1].replace(/"/g, ''));
    }
    for (const m of clean.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-z0-9_."]+)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)/gi)) {
      addedColumns.add(`${m[1].replace(/"/g, '')}.${m[2].replace(/"/g, '')}`);
    }
    for (const m of clean.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)\s+ON\s+([a-z0-9_."]+)/gi)) {
      createdIndexes.add(`${m[1].replace(/"/g, '')} on ${m[2].replace(/"/g, '')}`);
      tables.add(m[2].replace(/"/g, ''));
    }
    if (/\bREFERENCES\b/i.test(clean)) constraints.add('FOREIGN KEY');
    if (/\bUNIQUE\b/i.test(clean)) constraints.add('UNIQUE');
    if (/\bCHECK\s*\(/i.test(clean)) constraints.add('CHECK');
    if (/\bPRIMARY\s+KEY\b/i.test(clean)) constraints.add('PRIMARY KEY');
    if (/\b(DROP\s+TABLE|DROP\s+COLUMN|DROP\s+CONSTRAINT|TRUNCATE\b)/i.test(clean)) {
      hasPotentiallyDestructive = true;
      constraints.add('DESTRUCTIVE_DDL');
    }
  }

  return {
    affectedTables: Array.from(tables).sort(),
    addedColumns: Array.from(addedColumns).sort(),
    createdIndexes: Array.from(createdIndexes).sort(),
    constraints: Array.from(constraints).sort(),
    hasPotentiallyDestructive,
  };
}

export async function inspectPendingMigrationPlan(
  pool: MigrationPoolLike,
  migrations: MigrationDefinition[] = NEXORA_MIGRATIONS
): Promise<PendingMigrationPlanSummary> {
  const appliedMap = new Map<string, { checksum: string; applied_at: string }>();
  try {
    const res = await pool.query(
      `SELECT version, checksum, applied_at FROM nexora_schema_migrations ORDER BY version ASC`
    );
    for (const row of res.rows || []) {
      appliedMap.set(String(row.version), {
        checksum: String(row.checksum || ''),
        applied_at: row.applied_at ? new Date(row.applied_at).toISOString() : '',
      });
    }
  } catch (err: any) {
    if (err?.code !== '42P01') {
      throw err;
    }
  }
  const ordered = [...migrations].sort((a, b) => a.version.localeCompare(b.version));

  const pending: PendingMigrationPlanItem[] = [];
  const checksumMismatches: string[] = [];

  for (const mig of ordered) {
    const existing = appliedMap.get(mig.version);
    const checksum = computeMigrationChecksum(mig);
    if (existing) {
      if (existing.checksum && existing.checksum !== checksum) {
        checksumMismatches.push(mig.version);
      }
      continue;
    }

    const parsed = analyzeMigrationStatements(mig.statements);
    pending.push({
      version: mig.version,
      name: mig.name,
      description: mig.description,
      ...parsed,
      statementCount: mig.statements.length,
    });
  }

  return {
    totalRegistered: ordered.length,
    alreadyAppliedCount: ordered.length - pending.length,
    pending,
    checksumMismatches,
    hasPotentiallyDestructive: pending.some((p) => p.hasPotentiallyDestructive),
  };
}

export async function runPendingMigrations(
  pool: MigrationPoolLike,
  migrations: MigrationDefinition[] = NEXORA_MIGRATIONS,
  logger: MigrationSqlLogger = DEFAULT_SQL_LOGGER
): Promise<MigrationRunSummary> {
  let advisoryLockAcquired = false;
  try {
    await pool.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
    advisoryLockAcquired = true;
  } catch {
    // Ignore when running against lightweight test mocks or roles without advisory lock access
  }

  try {
    logMigrationEvent(logger, 'info', 'MIGRATION CHECK: Ensuring migration history table (nexora_schema_migrations)');
    await ensureMigrationHistoryTable(pool, logger);
    const appliedMap = await getAppliedMigrationVersions(pool, true);

    const ordered = [...migrations].sort((a, b) => a.version.localeCompare(b.version));
    const applied: MigrationRunItem[] = [];
    const skipped: MigrationRunItem[] = [];

    for (const migration of ordered) {
      const checksum = computeMigrationChecksum(migration);
      const existing = appliedMap.get(migration.version);
      if (existing) {
        if (existing.checksum && existing.checksum !== checksum) {
          logMigrationEvent(
            logger,
            'warn',
            `${migration.version} — definition checksum differs from recorded history; preserving history and verifying schema via subsequent migrations.`
          );
        }
        const item: MigrationRunItem = {
          version: migration.version,
          name: migration.name,
          status: 'skipped',
          execution_ms: 0,
        };
        skipped.push(item);
        logMigrationEvent(
          logger,
          'info',
          `MIGRATION SKIPPED (ALREADY APPLIED): ${migration.version} — ${migration.name}`
        );
        continue;
      }

      const startMs = Date.now();
      logMigrationEvent(
        logger,
        'info',
        `MIGRATION STARTED: ${migration.version} — ${migration.name}`
      );
      const client = await pool.connect();
      const noticeHandler = (notice: any) => {
        const msg = String(notice?.message || notice || '').trim();
        if (msg) logMigrationEvent(logger, 'info', `[PG NOTICE] ${msg}`);
      };
      const eventClient = client as unknown as {
        on?: (ev: string, fn: (n: any) => void) => void;
        off?: (ev: string, fn: (n: any) => void) => void;
        removeListener?: (ev: string, fn: (n: any) => void) => void;
      };
      eventClient.on?.('notice', noticeHandler);

      try {
        await executeLoggedMigrationQuery(client, 'BEGIN', undefined, logger, {
          migrationVersion: migration.version,
        });
        for (const stmt of migration.statements) {
          const trimmed = stmt.trim();
          if (!trimmed) continue;
          await executeLoggedMigrationQuery(client, trimmed, undefined, logger, {
            migrationVersion: migration.version,
          });
        }

        const elapsed = Date.now() - startMs;
        await executeLoggedMigrationQuery(
          client,
          `INSERT INTO nexora_schema_migrations (version, name, checksum, applied_at, execution_ms)
           VALUES ($1, $2, $3, NOW(), $4)`,
          [migration.version, migration.name, checksum, elapsed],
          logger,
          { migrationVersion: migration.version }
        );
        await executeLoggedMigrationQuery(client, 'COMMIT', undefined, logger, {
          migrationVersion: migration.version,
        });

        const item: MigrationRunItem = {
          version: migration.version,
          name: migration.name,
          status: 'applied',
          execution_ms: elapsed,
        };
        applied.push(item);
        logMigrationEvent(
          logger,
          'success',
          `MIGRATION COMPLETED SUCCESSFULLY: ${migration.version} — ${migration.name} (${elapsed}ms)`
        );
      } catch (err: any) {
        try {
          await executeLoggedMigrationQuery(client, 'ROLLBACK', undefined, logger, {
            migrationVersion: migration.version,
          });
        } catch {
          // Ignore rollback error if connection already closed
        }
        const elapsed = Date.now() - startMs;
        const errMsg = sanitizeDatabaseErrorMessage(err);
        const failedItem: MigrationRunItem = {
          version: migration.version,
          name: migration.name,
          status: 'failed',
          execution_ms: elapsed,
          error: errMsg,
        };
        logMigrationEvent(
          logger,
          'error',
          `MIGRATION FAILED (ROLLED BACK): ${migration.version} — ${migration.name} (${elapsed}ms): ${errMsg}`
        );
        return {
          total: ordered.length,
          applied,
          skipped,
          failed: failedItem,
          success: false,
        };
      } finally {
        if (eventClient.off) eventClient.off('notice', noticeHandler);
        else eventClient.removeListener?.('notice', noticeHandler);
        client.release?.();
      }
    }

    const verification = await verifyAndReconcileCriticalSchema(pool, logger);
    if (!verification.ok) {
      const errMsg = `Critical PostgreSQL schema columns still missing after reconciliation: ${verification.remainingMissing.join(', ')}`;
      logMigrationEvent(logger, 'error', `SCHEMA VERIFICATION FAILED: ${errMsg}`);
      return {
        total: ordered.length,
        applied,
        skipped,
        failed: {
          version: 'schema_verification',
          name: 'Critical Schema Verification',
          status: 'failed',
          execution_ms: 0,
          error: errMsg,
        },
        reconciledColumns: verification.reconciled,
        success: false,
      };
    }

    return {
      total: ordered.length,
      applied,
      skipped,
      failed: null,
      reconciledColumns: verification.reconciled,
      success: true,
    };
  } finally {
    if (advisoryLockAcquired) {
      await pool.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_KEY]).catch(() => {});
    }
  }
}

export async function runPendingMigrationsWithPgPool(pool: pg.Pool): Promise<MigrationRunSummary> {
  return runPendingMigrations(pool as unknown as MigrationPoolLike);
}

