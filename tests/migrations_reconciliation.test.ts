/**
 * NEXORA ERP — PostgreSQL Migration, Schema Drift Reconciliation & Auth Resilience Tests
 *
 * Simulates:
 * 1. Fresh database running all registered migrations (001..011) + idempotent re-run.
 * 2. Legacy Alembic/001 drifted database with 001..009 pre-recorded in `nexora_schema_migrations`:
 *    - `nexora_app_state` having legacy `payload` NOT NULL without `state_data`
 *    - `users` missing `failed_login_count`, `failed_login_attempts`, `is_locked`, `locked_until`, etc.
 *    - `user_sessions` having legacy Alembic columns (`is_revoked`, `token_hash`) without `status`
 *    Verifies `010` + `011` succeed transactionally without failing on `column "status" does not exist`
 *    and without overwriting existing user accounts or password hashes.
 * 3. `information_schema` post-migration drift detection & auto-reconciliation.
 * 4. Advisory lock acquisition & release on both success and rollback.
 * 5. `recordDbFailedLogin()` & `clearUserLoginFailures()` graceful handling of PostgreSQL `42703` errors.
 * 6. Static SQL ordering and PL/pgSQL syntax checks across all `NEXORA_MIGRATIONS`.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_migration_tests_2026';
process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.AUDIT_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

import { NEXORA_MIGRATIONS, type MigrationDefinition } from '../server/migrations/migrations';
import {
  runPendingMigrations,
  computeMigrationChecksum,
  type MigrationPoolLike,
} from '../server/migrations/migrationRunner';
import { runDbInitBootstrap } from '../server/migrations/dbInitBootstrap';
import { recordDbFailedLogin, clearUserLoginFailures } from '../server/authUserRepo';
import { store } from '../server/store';
import { authService } from '../server/authService';
import fs from 'node:fs';
import path from 'node:path';

interface SimulatedCatalog {
  tables: Map<string, Set<string>>;
  notNullCols: Map<string, Set<string>>;
  appliedMigrations: Array<{ version: string; name: string; checksum: string; applied_at: string }>;
  users: Array<Record<string, any>>;
  user_sessions: Array<Record<string, any>>;
  nexora_app_state: Array<Record<string, any>>;
  roles?: Array<Record<string, any>>;
  permissions?: Array<Record<string, any>>;
  role_permissions?: Array<Record<string, any>>;
  system_settings?: Array<Record<string, any>>;
  advisoryLocks: number[];
  advisoryUnlocks: number[];
  indexesCreated: string[];
}

function createSchemaSimPool(sim: SimulatedCatalog): MigrationPoolLike {
  let txSnapshot: string | null = null;
  if (!sim.roles) sim.roles = [];
  if (!sim.permissions) sim.permissions = [];
  if (!sim.role_permissions) sim.role_permissions = [];
  if (!sim.system_settings) sim.system_settings = [];

  const snapshotCatalog = () =>
    JSON.stringify({
      tables: Array.from(sim.tables.entries()).map(([k, v]) => [k, Array.from(v)]),
      notNullCols: Array.from(sim.notNullCols.entries()).map(([k, v]) => [k, Array.from(v)]),
      appliedMigrations: sim.appliedMigrations,
      users: sim.users,
      user_sessions: sim.user_sessions,
      nexora_app_state: sim.nexora_app_state,
      roles: sim.roles,
      permissions: sim.permissions,
      role_permissions: sim.role_permissions,
      system_settings: sim.system_settings,
      indexesCreated: sim.indexesCreated,
    });

  const restoreCatalog = (raw: string) => {
    const parsed = JSON.parse(raw);
    sim.tables = new Map(parsed.tables.map(([k, v]: [string, string[]]) => [k, new Set(v)]));
    sim.notNullCols = new Map(parsed.notNullCols.map(([k, v]: [string, string[]]) => [k, new Set(v)]));
    sim.appliedMigrations = parsed.appliedMigrations;
    sim.users = parsed.users;
    sim.user_sessions = parsed.user_sessions;
    sim.nexora_app_state = parsed.nexora_app_state;
    sim.roles = parsed.roles || [];
    sim.permissions = parsed.permissions || [];
    sim.role_permissions = parsed.role_permissions || [];
    sim.system_settings = parsed.system_settings || [];
    sim.indexesCreated = parsed.indexesCreated;
  };

  const applyDdlLike = (rawSql: string, params?: any[]): { rows: any[] } => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const upper = sql.toUpperCase();

    if (upper === 'BEGIN') {
      txSnapshot = snapshotCatalog();
      return { rows: [] };
    }
    if (upper === 'COMMIT') {
      txSnapshot = null;
      return { rows: [] };
    }
    if (upper === 'ROLLBACK') {
      if (txSnapshot) {
        restoreCatalog(txSnapshot);
        txSnapshot = null;
      }
      return { rows: [] };
    }

    if (upper.startsWith('SELECT PG_ADVISORY_LOCK')) {
      sim.advisoryLocks.push(Number(params?.[0] || 0));
      return { rows: [{ pg_advisory_lock: '' }] };
    }
    if (upper.startsWith('SELECT PG_ADVISORY_UNLOCK')) {
      sim.advisoryUnlocks.push(Number(params?.[0] || 0));
      return { rows: [{ pg_advisory_unlock: true }] };
    }

    if (upper.includes('SELECT VERSION, CHECKSUM, APPLIED_AT FROM NEXORA_SCHEMA_MIGRATIONS')) {
      return { rows: [...sim.appliedMigrations] };
    }

    if (upper.startsWith('INSERT INTO NEXORA_SCHEMA_MIGRATIONS') && params) {
      sim.appliedMigrations.push({
        version: String(params[0]),
        name: String(params[1]),
        checksum: String(params[2]),
        applied_at: new Date().toISOString(),
      });
      return { rows: [] };
    }

    if (!upper.startsWith('DO $$') && upper.includes('FROM INFORMATION_SCHEMA.COLUMNS')) {
      const rows: Array<{ table_name: string; column_name: string }> = [];
      for (const [tbl, cols] of sim.tables.entries()) {
        for (const col of cols) {
          rows.push({ table_name: tbl, column_name: col });
        }
      }
      return { rows };
    }

    // Handle CREATE TABLE IF NOT EXISTS <table> (...)
    const createTblMatch = sql.match(/^CREATE TABLE IF NOT EXISTS\s+([a-z0-9_]+)\s*\(([\s\S]+)\)$/i);
    if (createTblMatch) {
      const tbl = createTblMatch[1].toLowerCase();
      if (!sim.tables.has(tbl)) {
        const cols = new Set<string>();
        const notNulls = new Set<string>();
        for (const line of createTblMatch[2].split(',')) {
          const trimmed = line.trim();
          if (!trimmed || /^(PRIMARY|UNIQUE|FOREIGN|CONSTRAINT|CHECK)\b/i.test(trimmed)) continue;
          const colName = trimmed.split(/\s+/)[0]?.replace(/"/g, '').toLowerCase();
          if (colName) {
            cols.add(colName);
            if (/\bNOT NULL\b/i.test(trimmed)) {
              notNulls.add(colName);
            }
          }
        }
        sim.tables.set(tbl, cols);
        sim.notNullCols.set(tbl, notNulls);
      }
      return { rows: [] };
    }

    // Handle ALTER TABLE <table> ADD COLUMN IF NOT EXISTS <col> ...
    const addColMatch = sql.match(/^ALTER TABLE\s+([a-z0-9_]+)\s+ADD COLUMN IF NOT EXISTS\s+([a-z0-9_]+)/i);
    if (addColMatch) {
      const tbl = addColMatch[1].toLowerCase();
      const col = addColMatch[2].toLowerCase();
      const cols = sim.tables.get(tbl) || new Set<string>();
      cols.add(col);
      sim.tables.set(tbl, cols);
      return { rows: [] };
    }

    // Handle CREATE [UNIQUE] INDEX [IF NOT EXISTS] <idx> ON <table> (<col1>, <col2>, ...)
    const idxMatch = sql.match(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF NOT EXISTS\s+([a-z0-9_]+)\s+ON\s+([a-z0-9_]+)\s*\(([^)]+)\)/i);
    if (idxMatch) {
      const idxName = idxMatch[1].toLowerCase();
      const tbl = idxMatch[2].toLowerCase();
      const colsPart = idxMatch[3];
      const tblCols = sim.tables.get(tbl);
      if (!tblCols) {
        const err: any = new Error(`relation "${tbl}" does not exist`);
        err.code = '42P01';
        throw err;
      }
      // Validate direct column references (ignore expressions like LOWER(TRIM(...)))
      for (const rawCol of colsPart.split(',')) {
        const cleanCol = rawCol.trim().toLowerCase();
        if (/^[a-z_][a-z0-9_]*$/.test(cleanCol) && !tblCols.has(cleanCol)) {
          const err: any = new Error(`column "${cleanCol}" does not exist`);
          err.code = '42703';
          throw err;
        }
      }
      sim.indexesCreated.push(idxName);
      return { rows: [] };
    }

    // Handle DO $$ ... $$ reconciliation blocks for nexora_app_state, users, user_sessions
    if (upper.startsWith('DO $$')) {
      for (const m of sql.matchAll(/ALTER TABLE\s+([a-z0-9_]+)\s+ADD COLUMN IF NOT EXISTS\s+([a-z0-9_]+)/gi)) {
        const tbl = m[1].toLowerCase();
        const col = m[2].toLowerCase();
        const tblCols = sim.tables.get(tbl);
        if (tblCols) tblCols.add(col);
      }
      if (sql.includes("table_name = 'nexora_app_state'") && sql.includes("column_name = 'payload'")) {
        const stateCols = sim.tables.get('nexora_app_state');
        if (stateCols?.has('payload')) {
          stateCols.add('state_data');
          for (const row of sim.nexora_app_state) {
            if (row.state_data == null && row.payload != null) {
              row.state_data = row.payload;
            }
          }
          sim.notNullCols.get('nexora_app_state')?.delete('payload');
        }
      }
      if (sql.includes('ALTER TABLE users ALTER COLUMN name DROP NOT NULL')) {
        sim.notNullCols.get('users')?.delete('name');
      }
      if (sql.includes("table_name = 'user_sessions'")) {
        const sessCols = sim.tables.get('user_sessions');
        if (sessCols) {
          if (!sessCols.has('id')) sessCols.add('id');
          if (sessCols.has('is_revoked')) {
            for (const row of sim.user_sessions) {
              row.status = row.is_revoked ? 'revoked' : row.status || 'active';
            }
          }
          if (sessCols.has('token_hash')) {
            for (const row of sim.user_sessions) {
              if (!row.access_jti && row.token_hash) row.access_jti = row.token_hash;
            }
            sim.notNullCols.get('user_sessions')?.delete('token_hash');
          }
          for (const row of sim.user_sessions) {
            if (!row.session_id) row.session_id = `legacy_${row.id || 1}`;
          }
        }
      }
      if (sql.includes("table_name = 'permissions'") || sql.includes('UPDATE permissions SET description')) {
        const pCols = sim.tables.get('permissions');
        if (pCols) {
          sim.notNullCols.get('permissions')?.delete('action');
          for (const row of sim.permissions || []) {
            if (!row.name) row.name = row.code;
            if (!row.module) row.module = 'General';
            if (row.description == null) {
              row.description = `${row.category || 'action'}: ${row.name || row.code}`;
            }
          }
        }
      }
      if (sql.includes("table_name = 'role_permissions'")) {
        sim.notNullCols.get('role_permissions')?.delete('role');
        sim.notNullCols.get('role_permissions')?.delete('role_code');
        sim.notNullCols.get('role_permissions')?.delete('permission_code');
        for (const row of sim.role_permissions || []) {
          if (!row.role_code && row.role) row.role_code = row.role;
          if (row.role_id == null && row.role_code) {
            const matchedRole = (sim.roles || []).find(
              (r) => String(r.code || '').toLowerCase() === String(row.role_code).toLowerCase()
            );
            if (matchedRole) row.role_id = matchedRole.id;
          }
          if (row.permission_id == null && row.permission_code) {
            const matchedPerm = (sim.permissions || []).find(
              (p) => String(p.code || '').toLowerCase() === String(row.permission_code).toLowerCase()
            );
            if (matchedPerm) row.permission_id = matchedPerm.id;
          }
        }
      }
      if (sql.includes("table_name = 'system_settings'")) {
        sim.notNullCols.get('system_settings')?.delete('key');
        sim.notNullCols.get('system_settings')?.delete('value');
        sim.notNullCols.get('system_settings')?.delete('value_json');
        for (const row of sim.system_settings || []) {
          if (!row.setting_key && row.key) row.setting_key = row.key;
          if (!row.setting_value && row.value != null) row.setting_value = String(row.value);
          if (!row.setting_value && row.value_json != null) {
            row.setting_value = typeof row.value_json === 'string' ? row.value_json : JSON.stringify(row.value_json);
          }
        }
      }
      return { rows: [] };
    }

    if (upper.startsWith('INSERT INTO ROLES')) {
      const code = String(params?.[1] || '');
      const existing = (sim.roles || []).find((r) => String(r.code).toLowerCase() === code.toLowerCase());
      if (existing) {
        return { rows: [] }; // ON CONFLICT (code) DO NOTHING preserves existing role
      }
      const nextId = (sim.roles?.length || 0) + 1;
      const row = { id: nextId, name: params?.[0], code, description: params?.[2], is_system: params?.[3], is_active: params?.[4] };
      sim.roles!.push(row);
      return { rows: [{ id: nextId, code }] };
    }
    if (upper === 'SELECT ID, CODE FROM ROLES') {
      return { rows: (sim.roles || []).map((r) => ({ id: r.id, code: r.code })) };
    }
    if (upper.startsWith('INSERT INTO PERMISSIONS')) {
      const pCols = sim.tables.get('permissions');
      if (pCols && !pCols.has('description')) {
        const err: any = new Error('column "description" of relation "permissions" does not exist');
        err.code = '42703';
        throw err;
      }
      const code = String(params?.[0] || '');
      const existing = (sim.permissions || []).find((p) => String(p.code).toLowerCase() === code.toLowerCase());
      if (existing) {
        return { rows: [] }; // ON CONFLICT (code) DO NOTHING preserves existing permission
      }
      const nextId = (sim.permissions?.length || 0) + 1;
      const row = {
        id: nextId,
        code,
        name: params?.[1],
        module: params?.[2],
        category: params?.[3],
        description: params?.[4],
      };
      sim.permissions!.push(row);
      return { rows: [{ id: nextId, code }] };
    }
    if (upper === 'SELECT ID, CODE FROM PERMISSIONS') {
      return { rows: (sim.permissions || []).map((p) => ({ id: p.id, code: p.code })) };
    }
    if (upper.startsWith('SELECT DISTINCT ROLE_ID')) {
      const seen = new Set<string>();
      const out: any[] = [];
      for (const rp of sim.role_permissions || []) {
        const key = `${rp.role_id || ''}:${String(rp.role_code || '').toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ role_id: rp.role_id ?? null, role_code: String(rp.role_code || '').toLowerCase() });
        }
      }
      return { rows: out };
    }
    if (upper.startsWith('INSERT INTO ROLE_PERMISSIONS')) {
      const roleId = Number(params?.[0]);
      const permId = Number(params?.[1]);
      const roleCode = String(params?.[2] || '');
      const permCode = String(params?.[3] || '');
      const exists = (sim.role_permissions || []).some((rp) => rp.role_id === roleId && rp.permission_id === permId);
      if (!exists) {
        sim.role_permissions!.push({
          id: (sim.role_permissions?.length || 0) + 1,
          role_id: roleId,
          permission_id: permId,
          role_code: roleCode,
          permission_code: permCode,
        });
      }
      return { rows: [] };
    }
    if (upper.startsWith('INSERT INTO SYSTEM_SETTINGS')) {
      const sCols = sim.tables.get('system_settings');
      if (sCols && !sCols.has('setting_value')) {
        const err: any = new Error('column "setting_value" of relation "system_settings" does not exist');
        err.code = '42703';
        throw err;
      }
      const key = String(params?.[0] || '');
      const exists = (sim.system_settings || []).some((s) => s.setting_key === key);
      if (!exists) {
        sim.system_settings!.push({ setting_key: key, setting_value: params?.[1], category: params?.[2] });
      }
      return { rows: [] };
    }
    if (upper.includes('FROM USERS') && upper.includes('SUPER_ADMIN')) {
      const found = sim.users.find(
        (u) =>
          (u.role || '').toLowerCase() === 'super_admin' ||
          (u.email || '').toLowerCase() === String(params?.[0] || '').toLowerCase()
      );
      return { rows: found ? [found] : [] };
    }
    if (upper.startsWith('INSERT INTO USERS')) {
      const nextId = sim.users.length > 0 ? Math.max(...sim.users.map((u) => Number(u.id || 0))) + 1 : 1;
      const newUser = {
        id: nextId,
        first_name: params?.[0],
        last_name: params?.[1],
        name: params?.[2],
        email: params?.[3],
        username: params?.[4],
        password_hash: params?.[5],
        role: 'super_admin',
      };
      sim.users.push(newUser);
      return { rows: [{ id: nextId, email: newUser.email }] };
    }

    return { rows: [] };
  };

  return {
    async query(sql: string, params?: any[]) {
      return applyDdlLike(sql, params);
    },
    async connect() {
      return {
        async query(sql: string, params?: any[]) {
          return applyDdlLike(sql, params);
        },
        release() {},
      };
    },
  };
}

describe('PostgreSQL Migrations & Schema Drift Reconciliation', () => {
  test('All NEXORA_MIGRATIONS are strictly ordered, have valid DO $$ variable declarations, and reconcile user_sessions before indexing', () => {
    const versions = NEXORA_MIGRATIONS.map((m) => m.version);
    const sorted = [...versions].sort((a, b) => a.localeCompare(b));
    assert.deepEqual(versions, sorted);
    assert.ok(versions.includes('010_authentication_and_user_management_hardening'));
    assert.ok(versions.includes('011_schema_reconciliation_and_security_alignment'));

    for (const mig of NEXORA_MIGRATIONS) {
      for (const stmt of mig.statements) {
        assert.ok(!/\bDROP\s+TABLE\b/i.test(stmt), `${mig.version} must not DROP TABLE`);
        assert.ok(!/\bTRUNCATE\b/i.test(stmt), `${mig.version} must not TRUNCATE`);
        assert.ok(!/\bINSERT\s+INTO\b/i.test(stmt), `${mig.version} must not INSERT INTO`);
        // Verify PL/pgSQL FOR loop variables inside DO $$ blocks are declared
        const forMatch = stmt.match(/FOR\s+([a-z_][a-z0-9_]*)\s+IN\s+/i);
        if (forMatch && /^DO\s+\$\$/i.test(stmt.trim())) {
          assert.match(stmt, /\bDECLARE\b/i, `${mig.version} DO $$ block using FOR loop must have DECLARE`);
          assert.match(
            stmt,
            new RegExp(`\\b${forMatch[1]}\\b\\s+TEXT`, 'i'),
            `${mig.version} DO $$ block must declare ${forMatch[1]} TEXT`
          );
        }
      }
    }

    // Verify 001 creates nexora_app_state with state_data (not payload)
    const m001 = NEXORA_MIGRATIONS.find((m) => m.version === '001_core_erp_and_pg_only_state')!;
    assert.match(m001.statements[0], /\bstate_data\b/i);
    assert.doesNotMatch(m001.statements[0], /\bpayload\b/i);

    // Verify 010 adds user_sessions.status BEFORE idx_user_sessions_user_status
    const m010 = NEXORA_MIGRATIONS.find((m) => m.version === '010_authentication_and_user_management_hardening')!;
    const addStatusIdx = m010.statements.findIndex((s) =>
      /ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS status/i.test(s)
    );
    const createStatusIndexIdx = m010.statements.findIndex((s) =>
      /CREATE INDEX IF NOT EXISTS idx_user_sessions_user_status/i.test(s)
    );
    assert.ok(addStatusIdx >= 0, 'Migration 010 must add user_sessions.status');
    assert.ok(createStatusIndexIdx > addStatusIdx, 'Migration 010 must add status BEFORE creating idx_user_sessions_user_status');
  });

  test('Reproduces and resolves exact live PostgreSQL drift (001..009 applied, missing state_data, failed_login_count, user_sessions.status)', async () => {
    const existingPasswordHash = await authService.hashPassword('ExistingProd#Pass2026');
    const sim: SimulatedCatalog = {
      tables: new Map([
        ['nexora_schema_migrations', new Set(['version', 'name', 'checksum', 'applied_at', 'execution_ms'])],
        ['nexora_app_state', new Set(['state_key', 'payload', 'updated_at'])],
        ['users', new Set(['id', 'email', 'name', 'password_hash', 'role', 'is_active', 'is_verified', 'last_login_at', 'created_at', 'updated_at'])],
        ['user_sessions', new Set(['id', 'user_id', 'token_hash', 'ip_address', 'user_agent', 'device_info', 'last_activity_at', 'is_revoked', 'created_at'])],
        ['user_login_history', new Set(['id', 'user_id', 'email_attempted', 'outcome'])],
        ['user_activity_logs', new Set(['id', 'event_uid', 'module', 'action', 'previous_hash', 'event_hash'])],
        ['database_backup_history', new Set(['id', 'backup_uid', 'checksum_sha256', 'initiated_by'])],
      ]),
      notNullCols: new Map([
        ['nexora_app_state', new Set(['state_key', 'payload', 'updated_at'])],
        ['users', new Set(['id', 'email', 'name', 'password_hash'])],
        ['user_sessions', new Set(['id', 'user_id', 'token_hash', 'is_revoked'])],
      ]),
      appliedMigrations: NEXORA_MIGRATIONS.slice(0, 9).map((m) => ({
        version: m.version,
        name: m.name,
        checksum: computeMigrationChecksum(m),
        applied_at: '2026-11-25T10:00:00.000Z',
      })),
      users: [
        {
          id: 7,
          email: 'supervisor@nexora.local',
          name: 'Floor Supervisor',
          password_hash: existingPasswordHash,
          role: 'supervisor',
          is_active: true,
        },
      ],
      user_sessions: [
        { id: 101, user_id: 7, token_hash: 'tok_legacy_active', is_revoked: false },
        { id: 102, user_id: 7, token_hash: 'tok_legacy_revoked', is_revoked: true },
      ],
      nexora_app_state: [
        { state_key: 'primary', payload: { departments: [{ id: 1, name: 'Production' }] } },
      ],
      advisoryLocks: [],
      advisoryUnlocks: [],
      indexesCreated: [],
    };

    const pool = createSchemaSimPool(sim);
    const silentLog = { info: () => {}, error: () => {} };

    const summary = await runPendingMigrations(pool, NEXORA_MIGRATIONS, silentLog);

    assert.equal(summary.success, true, `Expected migration success, got error: ${summary.failed?.error}`);
    assert.equal(summary.failed, null);
    assert.equal(summary.skipped.length, 9);
    assert.equal(summary.applied.length, 14);
    assert.deepEqual(
      summary.applied.map((a) => a.version),
      [
        '010_authentication_and_user_management_hardening',
        '011_schema_reconciliation_and_security_alignment',
        '012_complete_unified_schema_parity',
        '013_system_bootstrap_state',
        '014_rbac_permissions_and_settings_schema_reconciliation',
        '015_comprehensive_schema_parity_and_index_cleanup',
        '016_rbac_menus_actions_and_audit',
        '017_user_activation_dynamic_access_and_scopes',
        '018_department_contact_details_and_auto_codes',
        '019_form_fields_role_type_and_reports_to',
        '020_operation_standard_time_phase1',
        '021_hardware_button_work_completion_phase3',
        '022_performance_calculation_engine_phase4',
        '023_performance_report_history_phase6',
      ]
    );

    // Advisory lock acquired and released cleanly
    assert.equal(sim.advisoryLocks.length, 1);
    assert.equal(sim.advisoryUnlocks.length, 1);

    // 1. nexora_app_state reconciled & legacy payload preserved
    const appStateCols = sim.tables.get('nexora_app_state')!;
    assert.ok(appStateCols.has('state_data'));
    assert.equal(sim.notNullCols.get('nexora_app_state')?.has('payload'), false);
    assert.deepEqual(sim.nexora_app_state[0].state_data, { departments: [{ id: 1, name: 'Production' }] });

    // 2. users reconciled & existing user/hash untouched
    const userCols = sim.tables.get('users')!;
    for (const col of [
      'failed_login_count',
      'failed_login_attempts',
      'last_failed_login_at',
      'is_locked',
      'locked_until',
      'password_history',
      'password_changed_at',
    ]) {
      assert.ok(userCols.has(col), `users.${col} must exist`);
    }
    assert.equal(sim.notNullCols.get('users')?.has('name'), false);
    assert.equal(sim.users[0].password_hash, existingPasswordHash);

    // 3. user_sessions reconciled & status backfilled from is_revoked
    const sessCols = sim.tables.get('user_sessions')!;
    for (const col of ['status', 'access_jti', 'refresh_token_hash', 'previous_refresh_hash', 'session_id']) {
      assert.ok(sessCols.has(col), `user_sessions.${col} must exist`);
    }
    assert.equal(sim.user_sessions[0].status, 'active');
    assert.equal(sim.user_sessions[1].status, 'revoked');
    assert.ok(sim.indexesCreated.includes('idx_user_sessions_user_status'));
  });

  test('Post-migration verification detects and reconciles missing columns even when all migrations are marked applied', async () => {
    const sim: SimulatedCatalog = {
      tables: new Map([
        ['nexora_schema_migrations', new Set(['version', 'name', 'checksum', 'applied_at', 'execution_ms'])],
        ['nexora_app_state', new Set(['state_key', 'payload', 'updated_at'])],
        ['users', new Set(['id', 'email', 'password_hash', 'role', 'is_active', 'is_verified', 'last_login_at'])],
        ['user_sessions', new Set(['id', 'user_id', 'is_revoked'])],
      ]),
      notNullCols: new Map([['nexora_app_state', new Set(['payload'])]]),
      appliedMigrations: NEXORA_MIGRATIONS.map((m) => ({
        version: m.version,
        name: m.name,
        checksum: computeMigrationChecksum(m),
        applied_at: '2026-12-01T00:00:00.000Z',
      })),
      users: [],
      user_sessions: [],
      nexora_app_state: [{ state_key: 'primary', payload: { ok: true } }],
      advisoryLocks: [],
      advisoryUnlocks: [],
      indexesCreated: [],
    };

    const pool = createSchemaSimPool(sim);
    const summary = await runPendingMigrations(pool, NEXORA_MIGRATIONS, { info: () => {}, error: () => {} });

    assert.equal(summary.success, true);
    assert.ok((summary.reconciledColumns || []).includes('nexora_app_state.state_data'));
    assert.ok((summary.reconciledColumns || []).includes('users.failed_login_count'));
    assert.ok((summary.reconciledColumns || []).includes('user_sessions.status'));
    assert.ok(sim.tables.get('nexora_app_state')?.has('state_data'));
    assert.ok(sim.tables.get('users')?.has('failed_login_count'));
    assert.ok(sim.tables.get('user_sessions')?.has('status'));
  });

  test('Advisory lock is released even when a migration throws mid-transaction', async () => {
    const sim: SimulatedCatalog = {
      tables: new Map(),
      notNullCols: new Map(),
      appliedMigrations: [],
      users: [],
      user_sessions: [],
      nexora_app_state: [],
      advisoryLocks: [],
      advisoryUnlocks: [],
      indexesCreated: [],
    };
    const basePool = createSchemaSimPool(sim);
    const failingPool: MigrationPoolLike = {
      query: basePool.query,
      async connect() {
        const c = await basePool.connect();
        return {
          async query(sql: string, params?: any[]) {
            if (sql.includes('BOOM_FAIL')) {
              throw new Error('simulated error');
            }
            return c.query(sql, params);
          },
          release: c.release,
        };
      },
    };
    const migrations: MigrationDefinition[] = [
      {
        version: '001_bad',
        name: 'Bad',
        description: 'Fails',
        statements: ['BOOM_FAIL'],
      },
    ];
    const res = await runPendingMigrations(failingPool, migrations, { info: () => {}, error: () => {} });
    assert.equal(res.success, false);
    assert.equal(sim.advisoryLocks.length, 1);
    assert.equal(sim.advisoryUnlocks.length, 1);
  });

  test('recordDbFailedLogin and clearUserLoginFailures survive PostgreSQL 42703 schema drift without crashing', async () => {
    const createdUser = store.createUser({
      first_name: 'Drift',
      last_name: 'Tester',
      name: 'Drift Tester',
      email: 'drift-tester@nexora.local',
      username: 'drifttester',
      phone: '',
      department: 'Production',
      password_hash: await authService.hashPassword('Strong#Drift2026'),
      password_history: [],
      role: 'user',
      roles: ['user'],
      is_active: true,
      is_verified: true,
      last_login_at: null,
    });

    const driftPgPool = {
      async query(sql: string) {
        if (sql.includes('failed_login_count')) {
          const err: any = new Error('column "failed_login_count" of relation "users" does not exist');
          err.code = '42703';
          throw err;
        }
        return { rows: [] };
      },
      async connect() {
        return {
          query: driftPgPool.query,
          release: () => {},
        };
      },
    };

    const attempt1 = await recordDbFailedLogin(createdUser, driftPgPool, false);
    assert.equal(attempt1.failedCount, 1);
    assert.equal(attempt1.isLocked, false);

    // Clear must also succeed gracefully on 42703
    await clearUserLoginFailures(createdUser, driftPgPool, new Date().toISOString());
    const afterClear = store.findUserById(createdUser.id)!;
    assert.equal(afterClear.failed_login_count, 0);
    assert.equal(afterClear.is_locked, false);
  });

  test('db:init and db:update converge idempotently on 100% identical table set (parity with server/db.ts) and preserve existing Super Admin', async () => {
    const dbTs = fs.readFileSync(path.resolve(process.cwd(), 'server', 'db.ts'), 'utf8');
    const dbTsTables = new Set(
      [...dbTs.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z0-9_]+)/gi)].map((m) => m[1].toLowerCase())
    );

    const makeEmptySim = (): SimulatedCatalog => ({
      tables: new Map(),
      notNullCols: new Map(),
      appliedMigrations: [],
      users: [],
      user_sessions: [],
      nexora_app_state: [],
      advisoryLocks: [],
      advisoryUnlocks: [],
      indexesCreated: [],
    });

    const simInit = makeEmptySim();
    const simUpdate = makeEmptySim();
    const silentLog = { info: () => {}, error: () => {} };

    // 1. Fresh db:init -> db:update (with explicit one-time bootstrap env)
    const prevSaEnabled = process.env.SUPER_ADMIN_ENABLED;
    const prevSaEmail = process.env.SUPER_ADMIN_EMAIL;
    const prevSaPw = process.env.SUPER_ADMIN_PASSWORD;
    process.env.SUPER_ADMIN_ENABLED = 'true';
    process.env.SUPER_ADMIN_EMAIL = 'bootstrap-test@nexora.local';
    process.env.SUPER_ADMIN_PASSWORD = 'Strong#BootstrapPass2026!';
    try {
      const initSummary = await runDbInitBootstrap(createSchemaSimPool(simInit), silentLog);
      assert.equal(initSummary.migrations.success, true);
      assert.equal(initSummary.superAdminStatus, 'created');
      const createdSuperAdminHash = simInit.users[0]?.password_hash;
      assert.ok(createdSuperAdminHash, 'db:init should bootstrap Super Admin when enabled & valid');

      const updateAfterInit = await runPendingMigrations(createSchemaSimPool(simInit), NEXORA_MIGRATIONS, silentLog);
      assert.equal(updateAfterInit.success, true);
      assert.equal(updateAfterInit.applied.length, 0);

      // 2. Re-run db:init -> must preserve existing Super Admin & password hash
      const initSecond = await runDbInitBootstrap(createSchemaSimPool(simInit), silentLog);
      assert.equal(initSecond.migrations.applied.length, 0);
      assert.equal(initSecond.superAdminStatus, 'preserved');
      assert.equal(simInit.users.length, 1);
      assert.equal(simInit.users[0].password_hash, createdSuperAdminHash);
    } finally {
      if (prevSaEnabled === undefined) delete process.env.SUPER_ADMIN_ENABLED;
      else process.env.SUPER_ADMIN_ENABLED = prevSaEnabled;
      if (prevSaEmail === undefined) delete process.env.SUPER_ADMIN_EMAIL;
      else process.env.SUPER_ADMIN_EMAIL = prevSaEmail;
      if (prevSaPw === undefined) delete process.env.SUPER_ADMIN_PASSWORD;
      else process.env.SUPER_ADMIN_PASSWORD = prevSaPw;
    }

    // 3. Fresh db:update -> db:update
    const updateFresh = await runPendingMigrations(createSchemaSimPool(simUpdate), NEXORA_MIGRATIONS, silentLog);
    assert.equal(updateFresh.success, true);
    assert.equal(updateFresh.applied.length, NEXORA_MIGRATIONS.length);

    const initTables = [...simInit.tables.keys()].sort();
    const updateTables = [...simUpdate.tables.keys()].sort();
    assert.deepEqual(initTables, updateTables, 'db:init and db:update must produce identical PostgreSQL table sets');
    assert.ok(initTables.length >= 104, `Expected >= 104 tables, got ${initTables.length}`);

    for (const tbl of dbTsTables) {
      assert.ok(simUpdate.tables.has(tbl), `Table ${tbl} from server/db.ts must exist in NEXORA_MIGRATIONS`);
    }
    assert.ok(simUpdate.tables.get('employee_operation_assignments')?.has('priority'));
    assert.ok(simUpdate.tables.get('employee_operation_assignments')?.has('assignment_date'));
  });

  test('db:init reconciles missing permissions.description, role_permissions, and system_settings on legacy 001/002 DBs without overwriting existing configs', async () => {
    const sim: SimulatedCatalog = {
      tables: new Map([
        ['nexora_schema_migrations', new Set(['version', 'name', 'checksum', 'applied_at', 'execution_ms'])],
        ['nexora_app_state', new Set(['state_key', 'state_data', 'updated_at'])],
        ['users', new Set(['id', 'email', 'username', 'password_hash', 'role', 'is_active', 'is_verified', 'is_locked', 'locked_until', 'failed_login_count', 'failed_login_attempts', 'last_failed_login_at', 'password_changed_at', 'last_login_at', 'password_history'])],
        ['user_sessions', new Set(['id', 'session_id', 'user_id', 'access_jti', 'refresh_token_hash', 'previous_refresh_hash', 'status', 'last_activity_at'])],
        ['password_reset_tokens', new Set(['id', 'user_id', 'token_hash', 'expires_at', 'used_at'])],
        ['user_roles', new Set(['id', 'user_id', 'role_code'])],
        ['roles', new Set(['id', 'code', 'name', 'description', 'is_system', 'is_active', 'created_at', 'updated_at'])],
        // Legacy 001 permissions table: missing id, description, category!
        ['permissions', new Set(['code', 'name', 'module'])],
        // Legacy 001 role_permissions table: missing id, role_id, permission_id!
        ['role_permissions', new Set(['role_code', 'permission_code'])],
        // Legacy 001 system_settings table: missing setting_value, value_json NOT NULL!
        ['system_settings', new Set(['setting_key', 'category', 'value_json', 'updated_by', 'updated_at'])],
        ['audit_trail', new Set(['id', 'user_id', 'user_email', 'action', 'module', 'timestamp'])],
        ['system_bootstrap_state', new Set(['bootstrap_key', 'status', 'super_admin_user_id', 'super_admin_email'])],
        ['database_management_logs', new Set(['id', 'action', 'target_database', 'environment', 'operator_email', 'status'])],
      ]),
      notNullCols: new Map([
        ['role_permissions', new Set(['role_code', 'permission_code'])],
        ['system_settings', new Set(['value_json'])],
      ]),
      appliedMigrations: NEXORA_MIGRATIONS.filter(
        (m) => m.version < '014_rbac_permissions_and_settings_schema_reconciliation'
      ).map((m) => ({
        version: m.version,
        name: m.name,
        checksum: computeMigrationChecksum(m),
        applied_at: '2026-12-01T00:00:00.000Z',
      })),
      users: [],
      user_sessions: [],
      nexora_app_state: [],
      roles: [
        { id: 42, code: 'department_supervisor', name: 'Custom Floor Lead Title', description: 'Preserved custom role description', is_system: true, is_active: true },
      ],
      permissions: [
        { code: 'dashboard.view', name: 'Custom Dashboard Title', module: 'Dashboard', description: 'Preserve my custom permission description' },
      ],
      role_permissions: [
        // department_supervisor already has a tailored single-permission config; db:init must NOT overwrite/re-add revoked permissions
        { id: 1, role_code: 'department_supervisor', permission_code: 'dashboard.view' },
      ],
      system_settings: [
        { setting_key: 'company_name', category: 'general', value_json: 'Acme Custom Corp' },
      ],
      advisoryLocks: [],
      advisoryUnlocks: [],
      indexesCreated: [],
    };

    const prevSaEnabled = process.env.SUPER_ADMIN_ENABLED;
    process.env.SUPER_ADMIN_ENABLED = 'false';
    const silentLog = { info: () => {}, error: () => {} };
    try {
      const firstRun = await runDbInitBootstrap(createSchemaSimPool(sim), silentLog);
      assert.equal(firstRun.migrations.success, true);
      assert.equal(firstRun.migrations.applied.length, 10);
      assert.equal(firstRun.migrations.applied[0].version, '014_rbac_permissions_and_settings_schema_reconciliation');
      assert.equal(firstRun.migrations.applied[1].version, '015_comprehensive_schema_parity_and_index_cleanup');
      assert.equal(firstRun.migrations.applied[2].version, '016_rbac_menus_actions_and_audit');
      assert.equal(firstRun.migrations.applied[3].version, '017_user_activation_dynamic_access_and_scopes');
      assert.equal(firstRun.migrations.applied[4].version, '018_department_contact_details_and_auto_codes');
      assert.equal(firstRun.migrations.applied[5].version, '019_form_fields_role_type_and_reports_to');
      assert.equal(firstRun.migrations.applied[6].version, '020_operation_standard_time_phase1');
      assert.equal(firstRun.migrations.applied[7].version, '021_hardware_button_work_completion_phase3');
      assert.equal(firstRun.migrations.applied[8].version, '022_performance_calculation_engine_phase4');
      assert.equal(firstRun.migrations.applied[9].version, '023_performance_report_history_phase6');

      // Reconciled columns exist
      const permCols = sim.tables.get('permissions')!;
      assert.ok(permCols.has('description'), 'permissions.description must be reconciled');
      assert.ok(permCols.has('id'), 'permissions.id must be reconciled');
      assert.ok(permCols.has('category'), 'permissions.category must be reconciled');

      const rpCols = sim.tables.get('role_permissions')!;
      assert.ok(rpCols.has('id'));
      assert.ok(rpCols.has('role_id'));
      assert.ok(rpCols.has('permission_id'));
      assert.ok(sim.tables.get('system_settings')?.has('setting_value'));

      // Existing custom descriptions, roles, and settings preserved verbatim
      const dashPerm = sim.permissions!.find((p) => p.code === 'dashboard.view');
      assert.equal(dashPerm?.name, 'Custom Dashboard Title');
      assert.equal(dashPerm?.description, 'Preserve my custom permission description');

      const supRole = sim.roles!.find((r) => r.code === 'department_supervisor');
      assert.equal(supRole?.name, 'Custom Floor Lead Title');
      assert.equal(supRole?.description, 'Preserved custom role description');

      // department_supervisor still has ONLY its 1 custom-configured permission (no silent re-granting)
      const supPerms = sim.role_permissions!.filter(
        (rp) => rp.role_code === 'department_supervisor' || rp.role_id === 42
      );
      assert.equal(supPerms.length, 1);
      assert.equal(supPerms[0].role_id, 42);

      // No duplicate permission codes inserted
      const uniquePermCodes = new Set(sim.permissions!.map((p) => p.code.toLowerCase()));
      assert.equal(uniquePermCodes.size, sim.permissions!.length);

      // Legacy setting preserved
      const companySetting = sim.system_settings!.find((s) => s.setting_key === 'company_name');
      assert.equal(companySetting?.setting_value, 'Acme Custom Corp');

      // Repeated db:init execution is strictly idempotent
      const countPermsBefore = sim.permissions!.length;
      const countRpBefore = sim.role_permissions!.length;
      const secondRun = await runDbInitBootstrap(createSchemaSimPool(sim), silentLog);
      assert.equal(secondRun.migrations.applied.length, 0);
      assert.equal(secondRun.rolePermissionsSeeded, 0);
      assert.equal(sim.permissions!.length, countPermsBefore);
      assert.equal(sim.role_permissions!.length, countRpBefore);
    } finally {
      if (prevSaEnabled === undefined) delete process.env.SUPER_ADMIN_ENABLED;
      else process.env.SUPER_ADMIN_ENABLED = prevSaEnabled;
    }
  });
});
