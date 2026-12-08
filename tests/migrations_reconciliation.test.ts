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
import { recordDbFailedLogin, clearUserLoginFailures } from '../server/authUserRepo';
import { store } from '../server/store';
import { authService } from '../server/authService';

interface SimulatedCatalog {
  tables: Map<string, Set<string>>;
  notNullCols: Map<string, Set<string>>;
  appliedMigrations: Array<{ version: string; name: string; checksum: string; applied_at: string }>;
  users: Array<Record<string, any>>;
  user_sessions: Array<Record<string, any>>;
  nexora_app_state: Array<Record<string, any>>;
  advisoryLocks: number[];
  advisoryUnlocks: number[];
  indexesCreated: string[];
}

function createSchemaSimPool(sim: SimulatedCatalog): MigrationPoolLike {
  let txSnapshot: string | null = null;

  const snapshotCatalog = () =>
    JSON.stringify({
      tables: Array.from(sim.tables.entries()).map(([k, v]) => [k, Array.from(v)]),
      notNullCols: Array.from(sim.notNullCols.entries()).map(([k, v]) => [k, Array.from(v)]),
      appliedMigrations: sim.appliedMigrations,
      users: sim.users,
      user_sessions: sim.user_sessions,
      nexora_app_state: sim.nexora_app_state,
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
      return { rows: [] };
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
    assert.equal(summary.applied.length, 2);
    assert.deepEqual(
      summary.applied.map((a) => a.version),
      ['010_authentication_and_user_management_hardening', '011_schema_reconciliation_and_security_alignment']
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
});
