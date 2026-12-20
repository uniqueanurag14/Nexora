/**
 * NEXORA ERP — Role-Specific Dashboard APIs, One-Time Super Admin Bootstrap,
 * Database Review Diagnostics (`db:review`), Migration Plan (`db:update`),
 * and Safeguarded Deletion (`db:delete`) Comprehensive Automated Tests
 */

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_db_mgmt_and_roles_2026';
process.env.BACKUP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.AUDIT_SIGNING_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { NEXORA_MIGRATIONS } from '../server/migrations/migrations';
import {
  computeMigrationChecksum,
  inspectPendingMigrationPlan,
  runPendingMigrations,
  type MigrationPoolLike,
} from '../server/migrations/migrationRunner';
import { describeSqlOperations } from '../server/migrations/migrationSqlLogger';
import { runDbInitBootstrap } from '../server/migrations/dbInitBootstrap';
import {
  DbInitializationError,
  sanitizeDatabaseErrorMessage,
  validateDatabaseConfiguration,
} from '../server/migrations/dbSafety';
import {
  extractExpectedSchemaFromMigrations,
  runDatabaseDiagnostics,
} from '../server/migrations/dbDiagnostics';
import { executeSafeguardedDatabaseDelete } from '../server/migrations/dbDeleteSafeguards';
import { authService } from '../server/authService';
import { securityStore } from '../server/security/securityStore';
import { setTestDbProvider } from '../server/db';
import { store } from '../server/store';

function createStatefulBootstrapPool(initialUsers: any[] = []): {
  pool: MigrationPoolLike;
  state: {
    users: any[];
    bootstrapState: Map<string, any>;
    auditTrail: any[];
    appliedMigrations: Map<string, string>;
  };
} {
  const users = [...initialUsers];
  const bootstrapState = new Map<string, any>();
  const auditTrail: any[] = [];
  const appliedMigrations = new Map<string, string>(
    NEXORA_MIGRATIONS.map((m) => [m.version, computeMigrationChecksum(m)])
  );
  let snapshot: string | null = null;

  const execSql = async (sql: string, params?: any[]): Promise<{ rows: any[] }> => {
    const clean = sql.replace(/\s+/g, ' ').trim();
    const upper = clean.toUpperCase();

    if (upper === 'BEGIN') {
      snapshot = JSON.stringify({
        users,
        bootstrapState: Array.from(bootstrapState.entries()),
        auditTrail,
      });
      return { rows: [] };
    }
    if (upper === 'COMMIT') {
      snapshot = null;
      return { rows: [] };
    }
    if (upper === 'ROLLBACK') {
      if (snapshot) {
        const parsed = JSON.parse(snapshot);
        users.length = 0;
        users.push(...parsed.users);
        bootstrapState.clear();
        for (const [k, v] of parsed.bootstrapState) bootstrapState.set(k, v);
        auditTrail.length = 0;
        auditTrail.push(...parsed.auditTrail);
        snapshot = null;
      }
      return { rows: [] };
    }

    if (upper.includes('SELECT VERSION, CHECKSUM, APPLIED_AT FROM NEXORA_SCHEMA_MIGRATIONS')) {
      return {
        rows: Array.from(appliedMigrations.entries()).map(([version, checksum]) => ({
          version,
          checksum,
          applied_at: '2026-12-01T00:00:00.000Z',
        })),
      };
    }
    if (upper.startsWith('SELECT BOOTSTRAP_KEY, STATUS')) {
      const row = bootstrapState.get(String(params?.[0] || ''));
      return { rows: row ? [row] : [] };
    }
    if (upper.includes('FROM USERS') && upper.includes('SUPER_ADMIN')) {
      const emailArg = String(params?.[0] || '').toLowerCase();
      const unameArg = String(params?.[1] || '').toLowerCase();
      const found = users.find(
        (u) =>
          String(u.role || '').toLowerCase() === 'super_admin' ||
          (emailArg && String(u.email || '').toLowerCase() === emailArg) ||
          (unameArg && String(u.username || '').toLowerCase() === unameArg)
      );
      return { rows: found ? [found] : [] };
    }
    if (upper.startsWith('INSERT INTO USERS')) {
      const id = users.length > 0 ? Math.max(...users.map((u) => Number(u.id || 0))) + 1 : 1;
      const row = {
        id,
        first_name: params?.[0],
        last_name: params?.[1],
        name: params?.[2],
        email: params?.[3],
        username: params?.[4],
        password_hash: params?.[5],
        role: 'super_admin',
        is_active: true,
        is_locked: false,
      };
      users.push(row);
      return { rows: [{ id, email: row.email }] };
    }
    if (upper.startsWith('INSERT INTO SYSTEM_BOOTSTRAP_STATE')) {
      bootstrapState.set(String(params?.[0]), {
        bootstrap_key: params?.[0],
        status: 'completed',
        super_admin_user_id: params?.[1],
        super_admin_email: params?.[2],
      });
      return { rows: [] };
    }
    if (upper.startsWith('INSERT INTO AUDIT_TRAIL')) {
      auditTrail.push({
        actor_user_id: params?.[0],
        actor_email: params?.[1],
        details: params?.[2],
      });
      return { rows: [] };
    }
    if (upper.startsWith('INSERT INTO ROLES')) {
      return { rows: [{ id: 1, code: String(params?.[1] || '') }] };
    }
    if (upper.startsWith('INSERT INTO PERMISSIONS')) {
      return { rows: [{ id: 1, code: String(params?.[0] || '') }] };
    }
    return { rows: [] };
  };

  return {
    pool: {
      query: execSql,
      async connect() {
        return { query: execSql, release() {} };
      },
    },
    state: { users, bootstrapState, auditTrail, appliedMigrations },
  };
}

describe('Database CLI Lifecycle, Diagnostics, One-Time Super Admin Bootstrap & Role Dashboards', () => {
  test('One-time Super Admin bootstrap is disabled by default, requires strong policy, records completion, and never resets password', async () => {
    const prevEnabled = process.env.SUPER_ADMIN_ENABLED;
    const prevEmail = process.env.SUPER_ADMIN_EMAIL;
    const prevPw = process.env.SUPER_ADMIN_PASSWORD;
    const silentLog = { info: () => {}, error: () => {} };

    try {
      // 1. Default / disabled -> skips Super Admin creation
      delete process.env.SUPER_ADMIN_ENABLED;
      delete process.env.SUPER_ADMIN_EMAIL;
      delete process.env.SUPER_ADMIN_PASSWORD;
      const disabledSim = createStatefulBootstrapPool([]);
      const resDisabled = await runDbInitBootstrap(disabledSim.pool, silentLog);
      assert.equal(resDisabled.superAdminStatus, 'disabled');
      assert.equal(disabledSim.state.users.length, 0);

      // 2. Weak password rejected & rolled back cleanly
      process.env.SUPER_ADMIN_ENABLED = 'true';
      process.env.SUPER_ADMIN_EMAIL = 'boss@nexora.local';
      process.env.SUPER_ADMIN_PASSWORD = 'weak';
      const weakSim = createStatefulBootstrapPool([]);
      await assert.rejects(() => runDbInitBootstrap(weakSim.pool, silentLog), /password policy/i);
      assert.equal(weakSim.state.users.length, 0, 'Transaction rollback must leave zero partial users');

      // 3. Invalid email rejected & rolled back cleanly
      process.env.SUPER_ADMIN_EMAIL = 'not-an-email';
      process.env.SUPER_ADMIN_PASSWORD = 'Strong#SuperAdmin2026!';
      const badEmailSim = createStatefulBootstrapPool([]);
      await assert.rejects(() => runDbInitBootstrap(badEmailSim.pool, silentLog), /SUPER_ADMIN_EMAIL/i);
      assert.equal(badEmailSim.state.users.length, 0);

      // 4. Valid one-time bootstrap succeeds, records completion, logs audit without password
      process.env.SUPER_ADMIN_EMAIL = 'founder@nexora.local';
      process.env.SUPER_ADMIN_PASSWORD = 'Strong#SuperAdmin2026!';
      const liveSim = createStatefulBootstrapPool([]);
      const resCreated = await runDbInitBootstrap(liveSim.pool, silentLog);
      assert.equal(resCreated.superAdminStatus, 'created');
      assert.equal(resCreated.superAdminEmail, 'founder@nexora.local');
      assert.equal(liveSim.state.users.length, 1);
      const originalHash = liveSim.state.users[0].password_hash;
      assert.equal(await authService.verifyPassword('Strong#SuperAdmin2026!', originalHash), true);
      assert.equal(liveSim.state.bootstrapState.get('super_admin_bootstrap')?.status, 'completed');
      assert.equal(liveSim.state.auditTrail.length, 1);
      assert.equal(String(liveSim.state.auditTrail[0].details).includes('Strong#SuperAdmin2026!'), false);

      // 5. Re-running db:init with different password never resets existing Super Admin
      process.env.SUPER_ADMIN_PASSWORD = 'Attempted#Overwrite2026!';
      const resRepeat = await runDbInitBootstrap(liveSim.pool, silentLog);
      assert.equal(resRepeat.superAdminStatus, 'already_completed');
      assert.equal(liveSim.state.users.length, 1);
      assert.equal(liveSim.state.users[0].password_hash, originalHash);
    } finally {
      if (prevEnabled === undefined) delete process.env.SUPER_ADMIN_ENABLED;
      else process.env.SUPER_ADMIN_ENABLED = prevEnabled;
      if (prevEmail === undefined) delete process.env.SUPER_ADMIN_EMAIL;
      else process.env.SUPER_ADMIN_EMAIL = prevEmail;
      if (prevPw === undefined) delete process.env.SUPER_ADMIN_PASSWORD;
      else process.env.SUPER_ADMIN_PASSWORD = prevPw;
    }
  });

  test('inspectPendingMigrationPlan extracts affected tables, columns, indexes, and constraints for db:update preview (and stays read-only on empty DB)', async () => {
    const migrationsUpTo014 = NEXORA_MIGRATIONS.filter(
      (m) => m.version <= '014_rbac_permissions_and_settings_schema_reconciliation'
    );
    const partialAppliedPool: MigrationPoolLike = {
      async query(sql: string) {
        if (sql.includes('SELECT version, checksum, applied_at')) {
          return {
            rows: migrationsUpTo014.slice(0, -1).map((m) => ({
              version: m.version,
              checksum: computeMigrationChecksum(m),
              applied_at: '2026-12-01T00:00:00Z',
            })),
          };
        }
        return { rows: [] };
      },
      async connect() {
        return { query: partialAppliedPool.query, release() {} };
      },
    };

    const plan = await inspectPendingMigrationPlan(partialAppliedPool, migrationsUpTo014);
    assert.equal(plan.pending.length, 1);
    assert.equal(plan.pending[0].version, '014_rbac_permissions_and_settings_schema_reconciliation');
    assert.ok(plan.pending[0].affectedTables.includes('permissions'));
    assert.ok(plan.pending[0].affectedTables.includes('role_permissions'));
    assert.ok(plan.pending[0].affectedTables.includes('system_settings'));
    assert.ok(plan.pending[0].addedColumns.includes('permissions.description'));
    assert.ok(plan.pending[0].createdIndexes.some((i) => i.includes('uq_permissions_code')));

    // Empty database (42P01 on nexora_schema_migrations) returns full plan read-only without executing DDL
    const executedSql: string[] = [];
    const emptyDbPool: MigrationPoolLike = {
      async query(sql: string) {
        executedSql.push(sql);
        if (sql.includes('FROM nexora_schema_migrations')) {
          const err: any = new Error('relation "nexora_schema_migrations" does not exist');
          err.code = '42P01';
          throw err;
        }
        return { rows: [] };
      },
      async connect() {
        return { query: emptyDbPool.query, release() {} };
      },
    };
    const fullPlan = await inspectPendingMigrationPlan(emptyDbPool, NEXORA_MIGRATIONS);
    assert.equal(fullPlan.pending.length, NEXORA_MIGRATIONS.length);
    assert.equal(executedSql.some((s) => /CREATE\s+TABLE/i.test(s)), false);
  });

  test('runDatabaseDiagnostics (db:review) reports missing tables, critical columns, and pending migrations read-only', async () => {
    const expected = extractExpectedSchemaFromMigrations(NEXORA_MIGRATIONS);
    assert.equal(expected.indexes.has('uq_roles_code'), false, '015 cleanup removes redundant uq_roles_code expectation');
    const partialTables = Array.from(expected.tables).filter((t) => t !== 'system_bootstrap_state');

    const diagPool: MigrationPoolLike = {
      async query(sql: string) {
        if (sql.includes('current_database()')) {
          return { rows: [{ db: 'nexora_diag', usr: 'postgres', pg_ver: 'PostgreSQL 16.2' }] };
        }
        if (sql.includes('FROM information_schema.tables')) {
          return { rows: partialTables.map((t) => ({ table_name: t })) };
        }
        if (sql.includes('FROM information_schema.columns')) {
          // Deliberately omit users.failed_login_count to confirm diagnostics catches missing column
          return {
            rows: [
              { table_name: 'users', column_name: 'id' },
              { table_name: 'users', column_name: 'email' },
            ],
          };
        }
        if (sql.includes('FROM information_schema.table_constraints')) {
          return {
            rows: [
              { table_name: 'users', constraint_type: 'PRIMARY KEY' },
              { table_name: 'user_roles', constraint_type: 'FOREIGN KEY' },
            ],
          };
        }
        if (sql.includes('FROM pg_indexes')) {
          return { rows: Array.from(expected.indexes).map((idx) => ({ tablename: 'users', indexname: idx, indexdef: '' })) };
        }
        if (sql.includes('FROM nexora_schema_migrations')) {
          return {
            rows: NEXORA_MIGRATIONS.filter((m) => m.version < '016_').map((m) => ({
              version: m.version,
              checksum: computeMigrationChecksum(m),
            })),
          };
        }
        if (sql.includes("LOWER(TRIM(role)) = 'super_admin'")) {
          return { rows: [{ cnt: 1 }] };
        }
        return { rows: [] };
      },
      async connect() {
        return { query: diagPool.query, release() {} };
      },
    };

    const report = await runDatabaseDiagnostics(diagPool, NEXORA_MIGRATIONS);
    assert.equal(report.databaseName, 'nexora_diag');
    assert.equal(report.healthy, false);
    assert.ok(report.migrations.pendingVersions.includes('016_rbac_menus_actions_and_audit'));
    assert.ok(report.migrations.pendingVersions.includes('017_user_activation_dynamic_access_and_scopes'));
    assert.ok(report.migrations.pendingVersions.includes('018_department_contact_details_and_auto_codes'));
    assert.ok(report.migrations.pendingVersions.includes('019_form_fields_role_type_and_reports_to'));
    assert.ok(report.tables.missingTables.includes('system_bootstrap_state'));
    assert.ok(report.columns.missingCriticalColumns.includes('users.failed_login_count'));
    assert.ok(report.columns.missingCriticalColumns.includes('permissions.description'));
    assert.ok(report.remediationPlan.length >= 1);
  });

  test('executeSafeguardedDatabaseDelete (db:delete) enforces all safeguards (production lock, admin auth, verified backup, DB confirmation, audit log)', async () => {
    const adminPw = 'Strong#DeleteGuard2026!';
    const adminHash = await authService.hashPassword(adminPw);
    const droppedLog: string[] = [];

    const makeMockDeletePool = (): MigrationPoolLike => ({
      async query(sql: string, params?: any[]) {
        if (sql.includes('FROM users') && params?.[0]) {
          if (String(params[0]).toLowerCase() === 'root@nexora.local') {
            return {
              rows: [{ id: 1, email: 'root@nexora.local', role: 'super_admin', password_hash: adminHash, is_active: true, is_locked: false }],
            };
          }
          if (String(params[0]).toLowerCase() === 'viewer@nexora.local') {
            return {
              rows: [{ id: 2, email: 'viewer@nexora.local', role: 'user', password_hash: adminHash, is_active: true, is_locked: false }],
            };
          }
          return { rows: [] };
        }
        if (sql.includes("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")) {
          return { rows: [{ tablename: 'users' }, { tablename: 'nexora_app_state' }, { tablename: 'external_analytics_cache' }] };
        }
        const dropMatch = sql.match(/^DROP TABLE IF EXISTS "public"\."([^"]+)" CASCADE$/);
        if (dropMatch) {
          droppedLog.push(dropMatch[1]);
        }
        return { rows: [] };
      },
      async connect() {
        return { query: this.query, release() {} };
      },
    });

    const silentLog = { info: () => {}, error: () => {} };

    // 1. Production environment blocked unless dedicated flag + auth token match
    const prodBlocked = await executeSafeguardedDatabaseDelete({
      pool: makeMockDeletePool(),
      targetDatabase: 'nexora_prod',
      targetHost: 'localhost:5432',
      environment: 'production',
      adminEmail: 'root@nexora.local',
      adminPassword: adminPw,
      confirmedActionText: 'DELETE',
      confirmedDatabaseName: 'nexora_prod',
      confirmProductionFlag: false,
      createAndVerifyBackup: async () => ({ success: true, backupUid: 'bkp_1', verified: true }),
      logger: silentLog,
    });
    assert.equal(prodBlocked.deleted, false);
    assert.match(prodBlocked.abortedReason || '', /production/i);
    assert.equal(droppedLog.length, 0);

    // 2. Mismatched database name aborts immediately
    const dbMismatch = await executeSafeguardedDatabaseDelete({
      pool: makeMockDeletePool(),
      targetDatabase: 'nexora_dev',
      targetHost: 'localhost:5432',
      environment: 'development',
      adminEmail: 'root@nexora.local',
      adminPassword: adminPw,
      confirmedActionText: 'DELETE',
      confirmedDatabaseName: 'wrong_db',
      confirmProductionFlag: false,
      createAndVerifyBackup: async () => ({ success: true, backupUid: 'bkp_1', verified: true }),
      logger: silentLog,
    });
    assert.equal(dbMismatch.deleted, false);
    assert.match(dbMismatch.abortedReason || '', /mismatch/i);

    // 3. Non-super_admin rejected
    const nonAdmin = await executeSafeguardedDatabaseDelete({
      pool: makeMockDeletePool(),
      targetDatabase: 'nexora_dev',
      targetHost: 'localhost:5432',
      environment: 'development',
      adminEmail: 'viewer@nexora.local',
      adminPassword: adminPw,
      confirmedActionText: 'DELETE',
      confirmedDatabaseName: 'nexora_dev',
      confirmProductionFlag: false,
      createAndVerifyBackup: async () => ({ success: true, backupUid: 'bkp_1', verified: true }),
      logger: silentLog,
    });
    assert.equal(nonAdmin.deleted, false);
    assert.match(nonAdmin.abortedReason || '', /super_admin/i);

    // 4. Backup verification failure MUST stop deletion completely
    const unverifiedBkp = await executeSafeguardedDatabaseDelete({
      pool: makeMockDeletePool(),
      targetDatabase: 'nexora_dev',
      targetHost: 'localhost:5432',
      environment: 'development',
      adminEmail: 'root@nexora.local',
      adminPassword: adminPw,
      confirmedActionText: 'DELETE',
      confirmedDatabaseName: 'nexora_dev',
      confirmProductionFlag: false,
      createAndVerifyBackup: async () => ({ success: true, backupUid: 'bkp_bad', verified: false, error: 'checksum mismatch' }),
      logger: silentLog,
    });
    assert.equal(unverifiedBkp.deleted, false);
    assert.match(unverifiedBkp.abortedReason || '', /verification failed/i);
    assert.equal(droppedLog.length, 0);

    // 5. All safeguards pass -> drops ONLY NEXORA-owned public tables, preserves non-NEXORA tables, keeps DB intact + writes persistent log
    const okRes = await executeSafeguardedDatabaseDelete({
      pool: makeMockDeletePool(),
      targetDatabase: 'nexora_dev',
      targetHost: 'localhost:5432',
      environment: 'development',
      adminEmail: 'root@nexora.local',
      adminPassword: adminPw,
      confirmedActionText: 'DELETE',
      confirmedDatabaseName: 'nexora_dev',
      confirmProductionFlag: false,
      createAndVerifyBackup: async () => ({ success: true, backupUid: 'nx_bkp_verified_001', verified: true }),
      logger: silentLog,
    });
    assert.equal(okRes.deleted, true);
    assert.equal(okRes.databaseIntact, true);
    assert.deepEqual(okRes.droppedTables, ['users', 'nexora_app_state']);
    assert.deepEqual(okRes.skippedNonNexoraTables, ['external_analytics_cache']);
    assert.match(okRes.rollbackLimitation, /backup/i);
    assert.equal(okRes.backupUid, 'nx_bkp_verified_001');
    assert.equal(fs.existsSync(okRes.logFilePath), true);
  });

  test('All 6 role personas receive distinct, RBAC-scoped responses on /api/dashboard/widgets & /api/dashboard/role-insights', async () => {
    setTestDbProvider(async () => ({
      async query<T = any>(sql: string): Promise<{ rows: T[] }> {
        if (sql.includes('FROM performance_scoring_policies')) return { rows: [] };
        if (sql.includes('FROM work_orders')) {
          return { rows: [{ active_cnt: 3, completed_cnt: 5, planned_cnt: 2 } as any] };
        }
        if (sql.includes('COUNT(*) FILTER (WHERE LOWER(COALESCE(eoa.status')) {
          return { rows: [{ active_cnt: 4, completed_cnt: 6, other_cnt: 1 } as any] };
        }
        if (sql.includes('FROM hardware_production_events')) {
          return { rows: [{ active_today: 7 } as any] };
        }
        if (sql.includes('COUNT(*)::int AS completed_count')) {
          return { rows: [{ completed_count: 12, pending_qty: 25, passed_qty: 190, rejected_qty: 4, rework_qty: 6 } as any] };
        }
        if (sql.includes('FROM operation_quality_inspections')) {
          return {
            rows: [
              {
                id: 91,
                inspection_code: 'QC-091',
                operation_name: 'Assembly',
                employee_name: 'Operator One',
                inspected_qty: 50,
                passed_qty: 47,
                rejected_qty: 1,
                rework_qty: 2,
                defect_reason: 'Minor paint mark',
                inspected_at: '2026-12-09T10:00:00.000Z',
              } as any,
            ],
          };
        }
        if (sql.includes('FROM employee_reward_records WHERE approval_status')) {
          return { rows: [{ cnt: 2 } as any] };
        }
        return { rows: [] };
      },
      async connect() {
        return { query: this.query, release: () => {} };
      },
    }));

    const { app } = await import('../server');
    const srv = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    const mkToken = async (role: string, department = 'Production') => {
      const u = store.createUser({
        first_name: role,
        last_name: 'Tester',
        email: `${role}_${Date.now()}_${Math.random().toString(16).slice(2)}@nexora.local`,
        username: `${role}_${Date.now()}_${Math.random().toString(16).slice(2)}`,
        department,
        role,
        roles: [role],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const jti = crypto.randomUUID();
      await securityStore.createSession({
        session_id: crypto.randomUUID(),
        jti,
        refresh_jti: crypto.randomUUID(),
        user_id: u.id,
        username: u.username,
        user_email: u.email,
        user_role: role,
        ip_address: '127.0.0.1',
        device_id: `dev-${role}`,
        device_name: 'Test',
        device_type: 'desktop',
        os_name: 'Linux',
        os_version: '',
        browser_name: 'NodeTest',
        browser_version: '',
        user_agent: 'NodeTest',
        client_source: 'web',
        verified_machine_name: null,
        refresh_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      });
      return authService.signAccessToken({
        sub: u.email,
        uid: u.id,
        id: u.id,
        email: u.email,
        username: u.username,
        role,
        jti,
      });
    };

    const createdRoleCodes: string[] = [];
    const savedRoleStates = new Map<string, { perms: string[]; menus: string[] }>();
    const ensureTestRole = (code: string, name: string, permissions: string[], menus: string[]) => {
      const existing = store.getRoleByCode(code);
      if (!existing) {
        store.createRole({ code, name, description: `Test ${name}`, is_system: false, is_active: true }, permissions);
        createdRoleCodes.push(code);
      } else {
        savedRoleStates.set(code, {
          perms: [...store.getRolePermissions(code)],
          menus: [...store.getRoleMenus(code)],
        });
        store.setRolePermissions(code, permissions);
      }
      store.setRoleMenus(code, menus);
    };

    ensureTestRole(
      'admin',
      'Administrator',
      ['dashboard.view', 'roles.view', 'users.view', 'operations.performance.view', 'operations.quality.view'],
      ['dashboard', 'roles_permissions', 'users_employees', 'analytics_fair_performance', 'production_quality_inspection']
    );
    ensureTestRole(
      'production_manager',
      'Production Manager',
      ['dashboard.view', 'operations.performance.view', 'operations.quality.view', 'operations.readiness.view'],
      ['dashboard', 'analytics_fair_performance', 'production_quality_inspection', 'production_readiness_wip']
    );
    ensureTestRole(
      'department_supervisor',
      'Department Supervisor',
      ['dashboard.view', 'performance.view_department', 'operations.quality.view', 'operations.assignments.manage'],
      ['dashboard', 'workforce_assign_operations', 'production_quality_inspection']
    );
    ensureTestRole(
      'quality_inspector',
      'Quality Inspector',
      ['dashboard.view', 'operations.quality.view', 'operations.quality.inspect'],
      ['dashboard', 'production_quality_inspection']
    );
    ensureTestRole(
      'user',
      'Standard User',
      ['dashboard.view', 'dashboard.notifications.view'],
      ['dashboard']
    );

    try {
      const rolesToCheck = [
        { role: 'super_admin', expectedPersona: 'super_admin', expectRolesOverview: true, expectSysHealth: true, expectDeptPerf: true, expectQcQueue: true },
        { role: 'admin', expectedPersona: 'admin', expectRolesOverview: true, expectSysHealth: false, expectDeptPerf: true, expectQcQueue: true },
        { role: 'production_manager', expectedPersona: 'manager', expectRolesOverview: false, expectSysHealth: false, expectDeptPerf: true, expectQcQueue: true },
        { role: 'department_supervisor', expectedPersona: 'supervisor', expectRolesOverview: false, expectSysHealth: false, expectDeptPerf: true, expectQcQueue: true },
        { role: 'quality_inspector', expectedPersona: 'quality_inspector', expectRolesOverview: false, expectSysHealth: false, expectDeptPerf: false, expectQcQueue: true },
        { role: 'user', expectedPersona: 'employee', expectRolesOverview: false, expectSysHealth: false, expectDeptPerf: false, expectQcQueue: false },
      ];

      for (const spec of rolesToCheck) {
        const tok = await mkToken(spec.role);
        const wRes = await fetch(`${baseUrl}/api/dashboard/widgets`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        assert.equal(wRes.status, 200, `${spec.role} widgets status`);
        const wBody: any = await wRes.json();
        assert.equal(wBody.data?.persona?.persona, spec.expectedPersona);
        assert.equal(Boolean(wBody.data?.rolesOverview), spec.expectRolesOverview, `${spec.role} rolesOverview visibility`);
        assert.equal(Boolean(wBody.data?.systemHealth), spec.expectSysHealth, `${spec.role} systemHealth visibility`);

        const iRes = await fetch(`${baseUrl}/api/dashboard/role-insights`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        assert.equal(iRes.status, 200, `${spec.role} role-insights status`);
        const iBody: any = await iRes.json();
        assert.equal(iBody.data?.department_performance !== null, spec.expectDeptPerf, `${spec.role} dept perf`);
        assert.equal(iBody.data?.quality_inspection_queue !== null, spec.expectQcQueue, `${spec.role} qc queue`);

        if (spec.expectedPersona === 'employee') {
          assert.equal(
            iBody.data?.employee_personal_insights,
            null,
            'Standard User must NOT receive Fair Performance or Rewards personal insights'
          );
        }
      }
    } finally {
      for (const code of createdRoleCodes) {
        try {
          store.setRolePermissions(code, []);
          store.setRoleMenus(code, []);
          const r = store.getRoleByCode(code);
          if (r && typeof (store as any).deleteRole === 'function') (store as any).deleteRole(r.id);
        } catch {}
      }
      for (const [code, prev] of savedRoleStates.entries()) {
        store.setRolePermissions(code, prev.perms);
        store.setRoleMenus(code, prev.menus);
      }
      setTestDbProvider(null);
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  test('Database configuration validation, credential redaction, and structured rollback diagnostics work safely', async () => {
    // 1. Validation rejects empty, malformed, and system DBs
    assert.equal(validateDatabaseConfiguration('').valid, false);
    assert.equal(validateDatabaseConfiguration('mysql://user:pass@localhost:3306/nexora').valid, false);
    assert.equal(validateDatabaseConfiguration('postgresql://postgres:secret@localhost:5432/postgres').valid, false);
    assert.equal(validateDatabaseConfiguration('postgresql://postgres:secret@localhost:5432/template1').valid, false);

    const okCfg = validateDatabaseConfiguration('postgresql://postgres:secret@db.nexora.internal:5432/nexora');
    assert.equal(okCfg.valid, true);
    assert.equal(okCfg.targetDatabase, 'nexora');
    assert.equal(okCfg.targetHost, 'db.nexora.internal:5432');

    // 2. Credential redaction removes passwords & tokens cleanly
    const rawMsg = 'Connection failed for postgresql://pgadmin:SuperSecret#99@10.0.0.8:5432/nexora password=AnotherSecret!';
    const safeMsg = sanitizeDatabaseErrorMessage(rawMsg);
    assert.equal(safeMsg.includes('SuperSecret#99'), false);
    assert.equal(safeMsg.includes('AnotherSecret!'), false);
    assert.ok(safeMsg.includes('postgresql://***:***@10.0.0.8:5432/nexora'));

    // 3. Failure during permissions step rolls back transaction and reports structured step/table/action without leaking credentials
    let rollbackCount = 0;
    const base = createStatefulBootstrapPool([]);
    const failingPermPool: MigrationPoolLike = {
      query: base.pool.query,
      async connect() {
        const c = await base.pool.connect();
        return {
          async query(sql: string, params?: any[]) {
            if (sql.trim().toUpperCase() === 'ROLLBACK') {
              rollbackCount++;
            }
            if (sql.toUpperCase().includes('INSERT INTO PERMISSIONS')) {
              const err: any = new Error(
                'column "description" of relation "permissions" does not exist on postgresql://sa:TopSecret#DbPw@localhost:5432/nexora'
              );
              err.code = '42703';
              throw err;
            }
            return c.query(sql, params);
          },
          release() {},
        };
      },
    };

    await assert.rejects(
      () => runDbInitBootstrap(failingPermPool, { info: () => {}, error: () => {} }),
      (err: any) => {
        assert.ok(err instanceof DbInitializationError);
        assert.equal(err.context.step, 'Permissions Catalog Initialization');
        assert.equal(err.context.table, 'permissions');
        assert.equal(err.context.rolledBack, true);
        assert.match(err.context.requiredAction, /db:update/);
        assert.equal(err.message.includes('TopSecret#DbPw'), false, 'Credentials must never leak in error messages');
        return true;
      }
    );
    assert.equal(rollbackCount, 1);
  });

  test('Detailed SQL migration logger displays timestamps, actions, affected tables, complete SQL, and success/error status', async () => {
    // 1. Parser covers all DDL/DML categories including column & FK operations
    const parsedCreate = describeSqlOperations(
      `CREATE TABLE IF NOT EXISTS user_audit (id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id))`
    );
    assert.equal(parsedCreate.operations[0].action, 'CREATE TABLE');
    assert.equal(parsedCreate.operations[0].target, 'user_audit');
    assert.ok(parsedCreate.operations[0].details.some((d) => d.includes('FOREIGN KEY: user_audit.user_id -> users')));
    assert.deepEqual(parsedCreate.affectedTables, ['user_audit']);

    const parsedAlter = describeSqlOperations(
      `DO $$ BEGIN
         ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(40);
         ALTER TABLE users ALTER COLUMN email TYPE VARCHAR(320);
         ALTER TABLE users DROP COLUMN IF EXISTS legacy_pin;
         ALTER TABLE users ADD CONSTRAINT fk_users_dept FOREIGN KEY (department_id) REFERENCES departments(id);
         CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
         UPDATE users SET phone = '' WHERE phone IS NULL;
         DELETE FROM user_sessions WHERE status = 'expired';
         TRUNCATE TABLE temp_import_rows;
         DROP TABLE IF EXISTS old_users;
       END $$`
    );
    const actions = parsedAlter.operations.map((o) => o.action);
    for (const expectedAction of [
      'ALTER TABLE',
      'CREATE INDEX',
      'UPDATE TABLE',
      'DELETE FROM',
      'TRUNCATE TABLE',
      'DROP TABLE',
    ]) {
      assert.ok(actions.includes(expectedAction), `Expected action ${expectedAction}`);
    }
    const alterDetails = parsedAlter.operations
      .filter((o) => o.action === 'ALTER TABLE')
      .flatMap((o) => o.details);
    assert.ok(alterDetails.some((d) => d.includes('ADD COLUMN: users.phone')));
    assert.ok(alterDetails.some((d) => d.includes('MODIFY COLUMN: users.email')));
    assert.ok(alterDetails.some((d) => d.includes('DROP COLUMN: users.legacy_pin')));
    assert.ok(alterDetails.some((d) => d.includes('ADD FOREIGN KEY: users(department_id) -> departments(id)')));

    // 2. End-to-end migration execution logs every SQL statement, table, timestamp, and error highlight
    const infoLogs: string[] = [];
    const errorLogs: string[] = [];
    const captureLogger = {
      info: (m: string) => infoLogs.push(m),
      error: (m: string) => errorLogs.push(m),
    };
    const mockPool: MigrationPoolLike = {
      async query(sql: string) {
        if (sql.includes('SELECT version, checksum, applied_at')) return { rows: [] };
        return { rows: [] };
      },
      async connect() {
        return {
          async query(sql: string) {
            if (sql.includes('DROP TABLE IF EXISTS failing_table')) {
              throw new Error('cannot drop failing_table due to dependent objects');
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    };

    const sampleMigrations = [
      {
        version: '901_log_success',
        name: 'CreateSampleUsers',
        description: 'Test SQL logging on success',
        statements: [
          `CREATE TABLE IF NOT EXISTS sample_users (id SERIAL PRIMARY KEY, email VARCHAR(255) NOT NULL)`,
          `ALTER TABLE sample_users ADD COLUMN IF NOT EXISTS full_name VARCHAR(150)`,
          `CREATE INDEX IF NOT EXISTS ix_sample_users_email ON sample_users(email)`,
          `UPDATE sample_users SET full_name = 'System' WHERE full_name IS NULL`,
        ],
      },
      {
        version: '902_log_failure',
        name: 'DropFailingTable',
        description: 'Test SQL logging on error',
        statements: [`DROP TABLE IF EXISTS failing_table`],
      },
    ];

    const summary = await runPendingMigrations(mockPool, sampleMigrations, captureLogger);
    assert.equal(summary.success, false);
    assert.equal(summary.applied.length, 1);
    assert.equal(summary.failed?.version, '902_log_failure');

    const combinedInfo = infoLogs.join('\n');
    const combinedErr = errorLogs.join('\n');

    // Timestamps + lifecycle + operations + complete SQL + success highlight
    assert.match(combinedInfo, /\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}\]/);
    assert.ok(combinedInfo.includes('MIGRATION STARTED: 901_log_success — CreateSampleUsers'));
    assert.ok(combinedInfo.includes('CREATE TABLE: sample_users'));
    assert.ok(combinedInfo.includes('ALTER TABLE: sample_users'));
    assert.ok(combinedInfo.includes('ADD COLUMN: sample_users.full_name'));
    assert.ok(combinedInfo.includes('CREATE INDEX: ix_sample_users_email ON sample_users'));
    assert.ok(combinedInfo.includes('UPDATE TABLE: sample_users'));
    assert.ok(combinedInfo.includes('AFFECTED TABLE(S): sample_users'));
    assert.ok(combinedInfo.includes('CREATE TABLE IF NOT EXISTS sample_users (id SERIAL PRIMARY KEY, email VARCHAR(255) NOT NULL)'));
    assert.ok(combinedInfo.includes('[SUCCESS] SQL OK'));
    assert.ok(combinedInfo.includes('[SUCCESS] MIGRATION COMPLETED SUCCESSFULLY: 901_log_success'));

    // Failure highlight & rollback
    assert.ok(combinedInfo.includes('DROP TABLE: failing_table'));
    assert.ok(combinedErr.includes('[ERROR] SQL FAILED'));
    assert.ok(combinedErr.includes('[ERROR] MIGRATION FAILED (ROLLED BACK): 902_log_failure'));

    // Verify scripts/db-init.ts does not suppress migration info logs
    const dbInitSource = fs.readFileSync(path.resolve(process.cwd(), 'scripts/db-init.ts'), 'utf8');
    assert.equal(dbInitSource.includes('info: () => {}'), false, 'scripts/db-init.ts must not suppress migration SQL logs');
  });
});
