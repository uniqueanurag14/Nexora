/**
 * NEXORA ERP — Read-Only PostgreSQL Database Review & Diagnostics (`npm run db:review`)
 *
 * Verifies without modifying production data:
 * 1. PostgreSQL connectivity & database metadata.
 * 2. Table existence compared against expected NEXORA schema definitions.
 * 3. Critical column completeness across core authentication, RBAC & performance tables.
 * 4. Foreign keys, unique/primary/check constraints, and indexes (including duplicate indexes).
 * 5. Applied migration history vs registered `NEXORA_MIGRATIONS` (pending, gaps, checksum mismatches).
 * 6. Structured diagnostic summary & proposed remediation plan.
 */

import { NEXORA_MIGRATIONS, type MigrationDefinition } from './migrations';
import { computeMigrationChecksum, type MigrationPoolLike } from './migrationRunner';

export interface DbDiagnosticsReport {
  checkedAt: string;
  connected: boolean;
  databaseName: string;
  databaseUser: string;
  postgresVersion: string;
  migrations: {
    registeredCount: number;
    appliedCount: number;
    pendingVersions: string[];
    checksumMismatches: string[];
    orphanAppliedVersions: string[];
  };
  tables: {
    expectedCount: number;
    actualCount: number;
    missingTables: string[];
    unexpectedTables: string[];
  };
  columns: {
    missingCriticalColumns: string[];
  };
  constraints: {
    foreignKeysCount: number;
    uniqueConstraintsCount: number;
    primaryKeysCount: number;
    checkConstraintsCount: number;
    tablesMissingPrimaryKey: string[];
  };
  indexes: {
    totalIndexes: number;
    expectedIndexesCount: number;
    missingExpectedIndexes: string[];
    duplicateIndexDefinitions: Array<{ table: string; definition: string; indexes: string[] }>;
  };
  bootstrapState: {
    superAdminCount: number;
    bootstrapCompleted: boolean;
    bootstrapStatus: string;
  };
  healthy: boolean;
  remediationPlan: string[];
}

export const EXPECTED_CRITICAL_TABLES_COLUMNS: Record<string, string[]> = {
  users: [
    'id',
    'email',
    'username',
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
    'password_history',
  ],
  roles: ['id', 'name', 'code', 'description', 'is_system', 'is_active'],
  permissions: ['id', 'code', 'name', 'module', 'category', 'description'],
  role_permissions: ['id', 'role_id', 'permission_id', 'role_code', 'permission_code'],
  system_settings: ['setting_key', 'setting_value', 'category', 'updated_at'],
  user_roles: ['id', 'user_id', 'role_code'],
  user_sessions: ['id', 'session_id', 'user_id', 'access_jti', 'refresh_token_hash', 'status', 'last_activity_at'],
  password_reset_tokens: ['id', 'user_id', 'token_hash', 'expires_at', 'used_at'],
  nexora_app_state: ['state_key', 'state_data', 'updated_at'],
  system_bootstrap_state: ['bootstrap_key', 'status', 'super_admin_user_id', 'super_admin_email', 'completed_at'],
  audit_trail: ['id', 'actor_email', 'action', 'module', 'created_at'],
  departments: ['id', 'code', 'name'],
  performance_employees: ['id', 'emp_id', 'first_name', 'department_id'],
  employee_operation_assignments: ['id', 'assignment_code', 'employee_id', 'operation_id', 'status'],
  operation_quality_inspections: ['id', 'inspection_code', 'employee_id', 'operation_id', 'inspected_qty'],
  work_orders: ['id', 'work_order_number', 'wo_number', 'status'],
  suppliers: ['id', 'code', 'name'],
  purchase_requests: ['id', 'pr_number'],
  overtime_policies: ['id', 'policy_code', 'policy_name'],
  employee_overtime_records: ['id', 'overtime_code', 'overtime_date', 'work_date'],
};

export function extractExpectedSchemaFromMigrations(migrations: MigrationDefinition[] = NEXORA_MIGRATIONS): {
  tables: Set<string>;
  indexes: Set<string>;
  indexAlternatives: Map<string, string>;
} {
  const tables = new Set<string>(['nexora_schema_migrations']);
  const indexes = new Set<string>();
  const indexAlternatives = new Map<string, string>();

  for (const mig of migrations) {
    for (const stmt of mig.statements) {
      const clean = stmt.replace(/\s+/g, ' ').trim();
      for (const m of clean.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)/gi)) {
        tables.add(m[1].replace(/"/g, '').toLowerCase());
      }

      const excMatch = clean.match(
        /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)\s+ON\s+[\s\S]*?EXCEPTION\s+WHEN\s+unique_violation\s+THEN\s+CREATE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)\s+ON\s+/i
      );
      const fallbackIdx = excMatch ? excMatch[2].replace(/"/g, '').toLowerCase() : null;
      if (excMatch && fallbackIdx) {
        const primaryIdx = excMatch[1].replace(/"/g, '').toLowerCase();
        indexAlternatives.set(primaryIdx, fallbackIdx);
      }

      for (const m of clean.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)\s+ON\s+/gi)) {
        const idxName = m[1].replace(/"/g, '').toLowerCase();
        if (fallbackIdx && idxName === fallbackIdx) {
          continue;
        }
        indexes.add(idxName);
      }
      for (const m of clean.matchAll(/DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?(?:[a-z0-9_."]+\.)?([a-z0-9_"]+)/gi)) {
        indexes.delete(m[1].replace(/"/g, '').toLowerCase());
      }
      for (const m of clean.matchAll(/--\s*cleanup-redundant-index:\s*([a-z0-9_]+)/gi)) {
        indexes.delete(m[1].toLowerCase());
      }
    }
  }

  return { tables, indexes, indexAlternatives };
}

export async function runDatabaseDiagnostics(
  pool: MigrationPoolLike,
  migrations: MigrationDefinition[] = NEXORA_MIGRATIONS
): Promise<DbDiagnosticsReport> {
  const checkedAt = new Date().toISOString();
  const remediationPlan: string[] = [];

  // 1. Connection & server metadata
  const metaRes = await pool.query(
    `SELECT current_database() AS db, current_user AS usr, version() AS pg_ver`
  );
  const meta = metaRes.rows?.[0] || {};
  const databaseName = String(meta.db || 'unknown');
  const databaseUser = String(meta.usr || 'unknown');
  const postgresVersion = String(meta.pg_ver || 'unknown');

  // 2. Expected schema definitions from registered migrations
  const expected = extractExpectedSchemaFromMigrations(migrations);

  // 3. Actual public tables
  const tablesRes = await pool.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`
  );
  const actualTables = new Set<string>(
    (tablesRes.rows || []).map((r: any) => String(r.table_name || '').toLowerCase()).filter(Boolean)
  );

  const missingTables = Array.from(expected.tables)
    .filter((t) => !actualTables.has(t))
    .sort();
  const unexpectedTables = Array.from(actualTables)
    .filter((t) => !expected.tables.has(t))
    .sort();

  // 4. Actual columns check
  const colsRes = await pool.query(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
  );
  const colsByTable = new Map<string, Set<string>>();
  for (const row of colsRes.rows || []) {
    const tbl = String(row.table_name || '').toLowerCase();
    const col = String(row.column_name || '').toLowerCase();
    if (!tbl || !col) continue;
    const set = colsByTable.get(tbl) || new Set<string>();
    set.add(col);
    colsByTable.set(tbl, set);
  }

  const missingCriticalColumns: string[] = [];
  for (const [tbl, expectedCols] of Object.entries(EXPECTED_CRITICAL_TABLES_COLUMNS)) {
    const actualCols = colsByTable.get(tbl);
    for (const col of expectedCols) {
      if (!actualCols || !actualCols.has(col)) {
        missingCriticalColumns.push(`${tbl}.${col}`);
      }
    }
  }

  // 5. Constraints check
  const constraintsRes = await pool.query(
    `SELECT table_name, constraint_type
     FROM information_schema.table_constraints
     WHERE table_schema = 'public'`
  );
  let foreignKeysCount = 0;
  let uniqueConstraintsCount = 0;
  let primaryKeysCount = 0;
  let checkConstraintsCount = 0;
  const tablesWithPk = new Set<string>();
  for (const r of constraintsRes.rows || []) {
    const ctype = String(r.constraint_type || '').toUpperCase();
    const tbl = String(r.table_name || '').toLowerCase();
    if (ctype === 'FOREIGN KEY') foreignKeysCount++;
    else if (ctype === 'UNIQUE') uniqueConstraintsCount++;
    else if (ctype === 'PRIMARY KEY') {
      primaryKeysCount++;
      if (tbl) tablesWithPk.add(tbl);
    } else if (ctype === 'CHECK') checkConstraintsCount++;
  }
  const tablesMissingPrimaryKey = Array.from(actualTables)
    .filter((t) => !tablesWithPk.has(t))
    .sort();

  // 6. Indexes check
  const idxRes = await pool.query(
    `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname`
  );
  const actualIndexNames = new Set<string>();
  const defGroups = new Map<string, { table: string; definition: string; indexes: string[] }>();
  for (const r of idxRes.rows || []) {
    const idxName = String(r.indexname || '').toLowerCase();
    const tbl = String(r.tablename || '').toLowerCase();
    const def = String(r.indexdef || '');
    if (idxName) actualIndexNames.add(idxName);
    const normalizedSpec = def.replace(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+"?[^"\s]+"?\s+ON\s+/i, '').trim();
    if (tbl && normalizedSpec) {
      const key = `${tbl}::${normalizedSpec}`;
      const grp = defGroups.get(key) || { table: tbl, definition: normalizedSpec, indexes: [] };
      grp.indexes.push(idxName);
      defGroups.set(key, grp);
    }
  }
  const missingExpectedIndexes = Array.from(expected.indexes)
    .filter((idx) => {
      if (actualIndexNames.has(idx)) return false;
      const fallback = expected.indexAlternatives.get(idx);
      return !(fallback && actualIndexNames.has(fallback));
    })
    .sort();
  const duplicateIndexDefinitions = Array.from(defGroups.values()).filter((g) => g.indexes.length > 1);

  // 7. Applied migration history vs registered migrations
  let appliedRows: Array<{ version: string; checksum: string }> = [];
  if (actualTables.has('nexora_schema_migrations')) {
    const migRes = await pool.query(
      `SELECT version, checksum FROM nexora_schema_migrations ORDER BY version ASC`
    );
    appliedRows = (migRes.rows || []).map((r: any) => ({
      version: String(r.version || ''),
      checksum: String(r.checksum || ''),
    }));
  }

  const appliedMap = new Map<string, string>();
  for (const r of appliedRows) {
    appliedMap.set(r.version, r.checksum);
  }
  const ordered = [...migrations].sort((a, b) => a.version.localeCompare(b.version));
  const registeredSet = new Set(ordered.map((m) => m.version));

  const pendingVersions: string[] = [];
  const checksumMismatches: string[] = [];
  for (const m of ordered) {
    if (!appliedMap.has(m.version)) {
      pendingVersions.push(m.version);
    } else {
      const recordedChecksum = appliedMap.get(m.version) || '';
      const expectedChecksum = computeMigrationChecksum(m);
      if (recordedChecksum && recordedChecksum !== expectedChecksum) {
        checksumMismatches.push(m.version);
      }
    }
  }
  const orphanAppliedVersions = appliedRows
    .map((r) => r.version)
    .filter((v) => !registeredSet.has(v));

  // 8. Super Admin & bootstrap state check (read-only)
  let superAdminCount = 0;
  if (actualTables.has('users')) {
    try {
      const saRes = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM users WHERE LOWER(TRIM(role)) = 'super_admin'`
      );
      superAdminCount = Number(saRes.rows?.[0]?.cnt || 0);
    } catch {
      superAdminCount = 0;
    }
  }

  let bootstrapCompleted = false;
  let bootstrapStatus = 'not_recorded';
  if (actualTables.has('system_bootstrap_state')) {
    try {
      const bsRes = await pool.query(
        `SELECT status FROM system_bootstrap_state WHERE bootstrap_key = 'super_admin_bootstrap' LIMIT 1`
      );
      if (bsRes.rows?.[0]?.status) {
        bootstrapStatus = String(bsRes.rows[0].status);
        bootstrapCompleted = bootstrapStatus === 'completed';
      }
    } catch {
      bootstrapStatus = 'unavailable';
    }
  }

  // 9. Proposed remediation plan (no data modified)
  if (pendingVersions.length > 0 || missingTables.length > 0 || missingCriticalColumns.length > 0) {
    remediationPlan.push(
      `Run "npm run db:update" to apply ${pendingVersions.length} pending migration(s) and reconcile missing schema objects (${missingTables.length} table(s), ${missingCriticalColumns.length} critical column(s)).`
    );
  }
  if (!actualTables.has('nexora_schema_migrations')) {
    remediationPlan.push('Run "npm run db:init" to initialize nexora_schema_migrations tracking and core RBAC tables.');
  }
  if (checksumMismatches.length > 0) {
    remediationPlan.push(
      `Review checksum drift in nexora_schema_migrations for: ${checksumMismatches.join(', ')}. Do not mutate production data; verify column parity via db:review.`
    );
  }
  if (missingExpectedIndexes.length > 0) {
    remediationPlan.push(
      `Re-run "npm run db:update" or review missing indexes: ${missingExpectedIndexes.slice(0, 8).join(', ')}${missingExpectedIndexes.length > 8 ? '...' : ''}.`
    );
  }
  if (duplicateIndexDefinitions.length > 0) {
    remediationPlan.push(
      `Inspect duplicate index definitions on: ${duplicateIndexDefinitions.map((d) => `${d.table} (${d.indexes.join(', ')})`).join('; ')}.`
    );
  }
  if (superAdminCount === 0 && !bootstrapCompleted) {
    remediationPlan.push(
      'No Super Admin account found. To perform one-time setup, temporarily configure SUPER_ADMIN_ENABLED=true, SUPER_ADMIN_EMAIL, and SUPER_ADMIN_PASSWORD in .env, run "npm run db:init", then set SUPER_ADMIN_ENABLED=false.'
    );
  }

  const healthy =
    pendingVersions.length === 0 &&
    missingTables.length === 0 &&
    missingCriticalColumns.length === 0 &&
    missingExpectedIndexes.length === 0 &&
    checksumMismatches.length === 0;

  return {
    checkedAt,
    connected: true,
    databaseName,
    databaseUser,
    postgresVersion,
    migrations: {
      registeredCount: ordered.length,
      appliedCount: appliedRows.length,
      pendingVersions,
      checksumMismatches,
      orphanAppliedVersions,
    },
    tables: {
      expectedCount: expected.tables.size,
      actualCount: actualTables.size,
      missingTables,
      unexpectedTables,
    },
    columns: {
      missingCriticalColumns,
    },
    constraints: {
      foreignKeysCount,
      uniqueConstraintsCount,
      primaryKeysCount,
      checkConstraintsCount,
      tablesMissingPrimaryKey,
    },
    indexes: {
      totalIndexes: actualIndexNames.size,
      expectedIndexesCount: expected.indexes.size,
      missingExpectedIndexes,
      duplicateIndexDefinitions,
    },
    bootstrapState: {
      superAdminCount,
      bootstrapCompleted,
      bootstrapStatus,
    },
    healthy,
    remediationPlan,
  };
}
