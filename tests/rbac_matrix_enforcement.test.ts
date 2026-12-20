/**
 * NEXORA ERP — Access Management & Permission Matrix Enforcement Suite
 * Verifies:
 *  1. Standard User ('user') & Quality Inspector ('quality_inspector') DENY enforcement on:
 *     - Sidebar navigation (/api/navigation/menu & buildPrioritizedNavigationTree)
 *     - Direct URL route guards (isRouteAuthorizedForPermissions) across canonical & alias routes
 *     - Dashboard widgets, role-insights, notifications, and summary drilldown links
 *     - All Fair Performance & Reports APIs (403 Forbidden)
 *     - All Best Employee & Rewards APIs (403 Forbidden)
 *  2. Authorized role matrix coverage (super_admin, admin, production_manager, auditor, department_supervisor, performance_user)
 *  3. Permission Matrix Save -> immediate propagation (/api/auth/me, /api/navigation/menu, API access) -> revoke -> seed non-regression -> PG transactional sync
 */

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_rbac_matrix_2026';
process.env.BACKUP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.AUDIT_SIGNING_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

import {
  buildPrioritizedNavigationTree,
  isRouteAuthorizedForPermissions,
} from '../shared/rbacNavigation';
import { setTestDbProvider, type DbPoolHandle } from '../server/db';
import { store } from '../server/store';
import { authService } from '../server/authService';
import { securityStore } from '../server/security/securityStore';

function createRbacMockDbPool(): {
  pool: DbPoolHandle;
  pgRoles: Map<string, { id: number; code: string; name: string }>;
  pgPermissions: Map<string, { id: number; code: string; name: string }>;
  pgRolePermissions: Array<{ role_code: string; permission_code: string }>;
} {
  const nowIso = new Date().toISOString();
  const pgRoles = new Map<string, { id: number; code: string; name: string }>();
  const pgPermissions = new Map<string, { id: number; code: string; name: string }>();
  const pgRolePermissions: Array<{ role_code: string; permission_code: string }> = [];
  let nextRoleId = 1;
  let nextPermId = 1;

  const execSql = async (sql: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const clean = sql.replace(/\s+/g, ' ').trim();
    const upper = clean.toUpperCase();

    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      return { rows: [] };
    }

    if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) {
      return {
        rows: [
          {
            id: 1,
            policy_name: 'Standard Policy',
            productivity_weight: 50,
            quality_weight: 30,
            punctuality_weight: 20,
            productivity_metric_mode: 'accepted_output',
            min_attendance_days_for_award: 20,
            is_active: true,
          },
        ],
      };
    }

    if (upper.includes('FROM MANUFACTURING_CALENDAR_SETTINGS')) {
      return {
        rows: [
          {
            id: 1,
            setting_name: 'Default Plant Calendar',
            working_days_per_week: 6,
            working_days_per_month: 26,
            default_shift_minutes: 480,
            planned_break_minutes: 30,
            approved_downtime_minutes: 0,
            available_productive_minutes: 450,
            is_active: true,
          },
        ],
      };
    }

    if (upper.includes('FROM PERFORMANCE_EMPLOYEES')) {
      return {
        rows: [
          {
            id: 11,
            emp_id: 'EMP-0011',
            first_name: 'Asha',
            last_name: 'Stitcher',
            department_id: 1,
            department: 'Stitching',
            designation: 'Operator',
            is_active: true,
            hardware_id: 'HW-11',
          },
        ],
      };
    }

    if (upper.includes('FROM DEPARTMENTS')) {
      return {
        rows: [{ id: 1, code: 'STITCH', name: 'Stitching', status: 'active', is_active: true }],
      };
    }

    if (upper.includes('FROM EMPLOYEE_REWARD_RULES')) {
      return {
        rows: [
          {
            id: 1,
            rule_name: 'Monthly Best Performer',
            category: 'best_employee',
            frequency: 'monthly',
            min_productivity_pct: 90,
            min_quality_pct: 95,
            min_working_days: 20,
            reward_type: 'Cash Bonus',
            reward_amount: 2500,
            approval_authority: 'Admin',
            is_active: true,
          },
        ],
      };
    }

    if (upper.includes('FROM EMPLOYEE_REWARD_RECORDS')) {
      return {
        rows: [
          {
            id: 1,
            award_code: 'RWD-001',
            employee_id: 11,
            category: 'best_employee',
            period_type: 'monthly',
            period_start: '2026-11-01',
            period_end: '2026-11-30',
            final_score: 96.5,
            reward_type: 'Cash Bonus',
            reward_amount: 2500,
            approval_status: 'approved',
          },
        ],
      };
    }

    if (upper.includes('FROM DASHBOARD_NOTIFICATIONS')) {
      return {
        rows: [
          {
            id: 1,
            notification_type: 'reward_approved',
            title: 'Best Employee Award Approved',
            message: 'Monthly Best Employee recognition finalized',
            severity: 'info',
            target_permission: 'operations.rewards.view',
            action_route: '/workforce/operations-engine/rewards',
            is_read: false,
            created_at: nowIso,
          },
          {
            id: 2,
            notification_type: 'performance_report_ready',
            title: 'Fair Performance Snapshot Ready',
            message: 'November Fair Performance & Reports snapshot published',
            severity: 'info',
            target_permission: 'operations.performance.view',
            action_route: '/workforce/operations-engine',
            is_read: false,
            created_at: nowIso,
          },
          {
            id: 3,
            notification_type: 'general_notice',
            title: 'Plant Safety Briefing',
            message: 'Scheduled briefing at 9 AM',
            severity: 'info',
            target_permission: 'dashboard.notifications.view',
            action_route: '/dashboard',
            is_read: false,
            created_at: nowIso,
          },
        ],
      };
    }

    if (upper.includes('INSERT INTO ROLES')) {
      const code = String(params[0] || '');
      const name = String(params[1] || code);
      let r = pgRoles.get(code);
      if (!r) {
        r = { id: nextRoleId++, code, name };
        pgRoles.set(code, r);
      }
      return { rows: [{ id: r.id }] };
    }

    if (upper.includes('INSERT INTO PERMISSIONS')) {
      const code = String(params[0] || '');
      const name = String(params[1] || code);
      let p = pgPermissions.get(code);
      if (!p) {
        p = { id: nextPermId++, code, name };
        pgPermissions.set(code, p);
      }
      return { rows: [{ id: p.id }] };
    }

    if (upper.includes('DELETE FROM ROLE_PERMISSIONS')) {
      const code = String(params[1] || params[0] || '');
      for (let i = pgRolePermissions.length - 1; i >= 0; i--) {
        if (pgRolePermissions[i].role_code === code) {
          pgRolePermissions.splice(i, 1);
        }
      }
      return { rows: [] };
    }

    if (upper.includes('INSERT INTO ROLE_PERMISSIONS')) {
      const roleCode = String(params[2] || '');
      const permCode = String(params[3] || '');
      if (roleCode && permCode) {
        pgRolePermissions.push({ role_code: roleCode, permission_code: permCode });
      }
      return { rows: [] };
    }

    return { rows: [] };
  };

  const pool: DbPoolHandle = {
    query: execSql,
    connect: async () => ({
      query: execSql,
      release: () => {},
    }),
  };

  return { pool, pgRoles, pgPermissions, pgRolePermissions };
}

describe('NEXORA RBAC & Permission Matrix Enforcement', () => {
  test('Sidebar navigation & direct-URL guards strictly isolate Fair Performance and Best Employee & Rewards', () => {
    const allMenus = store.getNavigationMenus();

    const extractAllRoutes = (items: any[]): string[] => {
      const routes: string[] = [];
      const walk = (list: any[]) => {
        for (const item of list || []) {
          if (Array.isArray(item.children) && item.children.length > 0) {
            walk(item.children);
          } else if (item.route) {
            routes.push(item.route);
          }
        }
      };
      walk(items);
      return routes;
    };

    const blockedRoutesForStandardUser = [
      '/workforce/operations-engine',
      '/workforce/operations-engine/rewards',
      '/operations-engine',
      '/operations-engine?tab=rewards',
      '/operations-engine?tab=performance',
      '/operations-performance',
      '/workforce/performance/reports',
    ];

    const roleFixtures: Record<string, { perms: string[]; menus: string[] }> = {
      user: {
        perms: ['dashboard.view', 'dashboard.notifications.view'],
        menus: ['dashboard'],
      },
      quality_inspector: {
        perms: ['dashboard.view', 'operations.quality.view', 'operations.quality.inspect'],
        menus: ['dashboard', 'production_quality_inspection'],
      },
      department_supervisor: {
        perms: ['dashboard.view', 'operations.performance.view', 'performance.view_department', 'operations.assignments.manage'],
        menus: ['dashboard', 'analytics_fair_performance', 'workforce_assign_operations'],
      },
      performance_user: {
        perms: ['dashboard.view', 'operations.performance.view', 'performance.view'],
        menus: ['dashboard', 'analytics_fair_performance', 'workforce_live_performance'],
      },
      super_admin: { perms: ['*'], menus: [] },
      admin: {
        perms: ['dashboard.view', 'operations.performance.view', 'operations.rewards.view'],
        menus: ['dashboard', 'analytics_fair_performance', 'analytics_best_employee_rewards'],
      },
      production_manager: {
        perms: ['dashboard.view', 'operations.performance.view', 'operations.rewards.view'],
        menus: ['dashboard', 'analytics_fair_performance', 'analytics_best_employee_rewards'],
      },
      auditor: {
        perms: ['dashboard.view', 'operations.performance.view', 'operations.rewards.view'],
        menus: ['dashboard', 'analytics_fair_performance', 'analytics_best_employee_rewards'],
      },
    };

    // 1. Standard User ('user'): DENY both modules everywhere
    const stdCfg = roleFixtures.user;
    const stdRoutes = extractAllRoutes(
      buildPrioritizedNavigationTree(allMenus, stdCfg.perms, false, { hasActiveRole: true, assignedMenuKeys: stdCfg.menus })
    );
    assert.equal(stdRoutes.includes('/workforce/operations-engine'), false, 'Standard User sidebar must hide Fair Performance & Reports');
    assert.equal(stdRoutes.includes('/workforce/operations-engine/rewards'), false, 'Standard User sidebar must hide Best Employee & Rewards');
    const stdCheck = (codes: string[]) => codes.some((c) => stdCfg.perms.includes(c));
    for (const r of blockedRoutesForStandardUser) {
      assert.equal(
        isRouteAuthorizedForPermissions(r, stdCheck, { hasActiveRole: true, assignedMenuKeys: stdCfg.menus }),
        false,
        `Standard User must be denied direct URL: ${r}`
      );
    }

    // 2. Quality Inspector: also DENY both modules
    const qcCfg = roleFixtures.quality_inspector;
    const qcRoutes = extractAllRoutes(
      buildPrioritizedNavigationTree(allMenus, qcCfg.perms, false, { hasActiveRole: true, assignedMenuKeys: qcCfg.menus })
    );
    assert.equal(qcRoutes.includes('/workforce/operations-engine'), false);
    assert.equal(qcRoutes.includes('/workforce/operations-engine/rewards'), false);
    const qcCheck = (codes: string[]) => codes.some((c) => qcCfg.perms.includes(c));
    assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine', qcCheck, { hasActiveRole: true, assignedMenuKeys: qcCfg.menus }), false);
    assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/rewards', qcCheck, { hasActiveRole: true, assignedMenuKeys: qcCfg.menus }), false);

    // 3. Department Supervisor & Performance User: Fair Performance allowed, Best Employee & Rewards denied
    for (const roleCode of ['department_supervisor', 'performance_user']) {
      const cfg = roleFixtures[roleCode];
      const routes = extractAllRoutes(
        buildPrioritizedNavigationTree(allMenus, cfg.perms, false, { hasActiveRole: true, assignedMenuKeys: cfg.menus })
      );
      const check = (codes: string[]) => codes.some((c) => cfg.perms.includes(c));
      assert.equal(routes.includes('/workforce/operations-engine'), true, `${roleCode} sidebar should include Fair Performance`);
      assert.equal(routes.includes('/workforce/operations-engine/rewards'), false, `${roleCode} sidebar must hide Rewards`);
      assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine', check, { hasActiveRole: true, assignedMenuKeys: cfg.menus }), true);
      assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/rewards', check, { hasActiveRole: true, assignedMenuKeys: cfg.menus }), false);
    }

    // 4. Super Admin, Admin, Production Manager, Auditor: both modules allowed
    for (const roleCode of ['super_admin', 'admin', 'production_manager', 'auditor']) {
      const cfg = roleFixtures[roleCode];
      const isSuper = roleCode === 'super_admin';
      const routes = extractAllRoutes(
        buildPrioritizedNavigationTree(allMenus, cfg.perms, isSuper, isSuper ? { isSuperAdmin: true } as any : { hasActiveRole: true, assignedMenuKeys: cfg.menus })
      );
      const check = (codes: string[]) => isSuper || codes.some((c) => cfg.perms.includes(c));
      assert.equal(routes.includes('/workforce/operations-engine'), true, `${roleCode} should see Fair Performance`);
      assert.equal(routes.includes('/workforce/operations-engine/rewards'), true, `${roleCode} should see Best Employee & Rewards`);
      assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine', check, isSuper ? { isSuperAdmin: true } : { hasActiveRole: true, assignedMenuKeys: cfg.menus }), true);
      assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/rewards', check, isSuper ? { isSuperAdmin: true } : { hasActiveRole: true, assignedMenuKeys: cfg.menus }), true);
    }
  });

  test('Backend APIs enforce HTTP 403 for Standard User, filter widgets/notifications, and propagate matrix saves immediately', async () => {
    const mock = createRbacMockDbPool();
    setTestDbProvider(async () => mock.pool);

    const { app } = await import('../server');
    const srv = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    const mkToken = async (role: string, emailPrefix: string) => {
      const u = store.createUser({
        first_name: 'RBAC',
        last_name: role,
        email: `${emailPrefix}_${Date.now()}_${Math.random().toString(16).slice(2)}@nexora.local`,
        username: `${emailPrefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`,
        department: 'Stitching',
        employee_id: 'EMP-0011',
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
      return {
        user: u,
        token: authService.signAccessToken({
          sub: u.email,
          uid: u.id,
          id: u.id,
          email: u.email,
          username: u.username,
          role,
          jti,
        }),
      };
    };

    const createdRoleCodes: string[] = [];
    const savedRoleStates = new Map<string, { perms: string[]; menus: string[] }>();
    const ensureRole = (code: string, name: string, perms: string[], menus: string[]) => {
      const existing = store.getRoleByCode(code);
      if (!existing) {
        store.createRole({ code, name, description: `Test ${name}`, is_system: false, is_active: true }, perms);
        createdRoleCodes.push(code);
      } else {
        savedRoleStates.set(code, {
          perms: [...store.getRolePermissions(code)],
          menus: [...store.getRoleMenus(code)],
        });
        store.setRolePermissions(code, perms);
      }
      store.setRoleMenus(code, menus);
    };

    const origStdPerms = ['dashboard.view', 'dashboard.notifications.view'];
    const origStdMenus = ['dashboard'];
    ensureRole('user', 'Standard User', origStdPerms, origStdMenus);
    ensureRole(
      'production_manager',
      'Production Manager',
      ['dashboard.view', 'operations.performance.view', 'operations.rewards.view'],
      ['dashboard', 'analytics_fair_performance', 'analytics_best_employee_rewards']
    );
    ensureRole(
      'department_supervisor',
      'Department Supervisor',
      ['dashboard.view', 'operations.performance.view', 'performance.view_department'],
      ['dashboard', 'analytics_fair_performance']
    );
    ensureRole(
      'auditor',
      'Auditor',
      ['dashboard.view', 'operations.performance.view', 'operations.rewards.view'],
      ['dashboard', 'analytics_fair_performance', 'analytics_best_employee_rewards']
    );
    ensureRole(
      'quality_inspector',
      'Quality Inspector',
      ['dashboard.view', 'operations.quality.view', 'operations.quality.inspect'],
      ['dashboard', 'production_quality_inspection']
    );

    const collectTreeRoutes = (nodes: any[]): string[] => {
      const out: string[] = [];
      const walk = (list: any[]) => {
        for (const n of list || []) {
          if (Array.isArray(n.children) && n.children.length > 0) walk(n.children);
          else if (n.route) out.push(n.route);
        }
      };
      walk(nodes);
      return out;
    };

    try {
      const std = await mkToken('user', 'std_rbac');
      const superAdmin = await mkToken('super_admin', 'sa_rbac');
      const prodMgr = await mkToken('production_manager', 'pm_rbac');

      const authGet = (urlPath: string, tok: string) =>
        fetch(`${baseUrl}${urlPath}`, { headers: { Authorization: `Bearer ${tok}` } });
      const authSend = (urlPath: string, method: string, tok: string, body?: any) =>
        fetch(`${baseUrl}${urlPath}`, {
          method,
          headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });

      // A. Standard User HTTP 403 checks across Fair Performance & Reports
      const deniedPerformanceEndpoints: Array<[string, string, any?]> = [
        ['GET', '/api/operations-engine/performance/reports'],
        ['GET', '/api/operations-engine/performance/reports/export?format=xlsx'],
        ['GET', '/api/operations-engine/performance/snapshots'],
        ['POST', '/api/operations-engine/performance/snapshots', {}],
        ['GET', '/api/operations-engine/performance/self-scorecard'],
        ['GET', '/api/operations-engine/scoring-policy'],
        ['GET', '/api/operations-engine/scoring-policy/history'],
        ['PUT', '/api/operations-engine/scoring-policy', { productivity_weight: 50, quality_weight: 30, punctuality_weight: 20 }],
        ['GET', '/api/dashboard/employee-performance'],
        ['GET', '/api/dashboard/multi-period'],
      ];

      for (const [method, endpoint, body] of deniedPerformanceEndpoints) {
        const res = method === 'GET' ? await authGet(endpoint, std.token) : await authSend(endpoint, method, std.token, body);
        assert.equal(res.status, 403, `Standard User must receive 403 on ${method} ${endpoint} (got ${res.status})`);
      }

      // B. Standard User HTTP 403 checks across Best Employee & Rewards
      const deniedRewardsEndpoints: Array<[string, string, any?]> = [
        ['GET', '/api/operations-engine/rewards/rules'],
        ['GET', '/api/operations-engine/rewards/candidates'],
        ['GET', '/api/operations-engine/rewards/history'],
        ['GET', '/api/operations-engine/rewards/payout-summary'],
        ['GET', '/api/operations-engine/rewards/1/certificate'],
        ['POST', '/api/operations-engine/rewards/rules', { rule_name: 'Hack', category: 'best_employee' }],
        ['PUT', '/api/operations-engine/rewards/rules/1', { reward_amount: 9999 }],
        ['POST', '/api/operations-engine/rewards/nominate', { employee_id: 11, rule_id: 1 }],
        ['POST', '/api/operations-engine/rewards/1/decision', { decision: 'approve' }],
        ['POST', '/api/operations-engine/rewards/1/disburse', { payout_reference: 'PAY-1' }],
      ];

      for (const [method, endpoint, body] of deniedRewardsEndpoints) {
        const res = method === 'GET' ? await authGet(endpoint, std.token) : await authSend(endpoint, method, std.token, body);
        assert.equal(res.status, 403, `Standard User must receive 403 on ${method} ${endpoint} (got ${res.status})`);
      }

      // C. Standard User navigation menu, widgets, role-insights & notifications leak zero Fair Performance / Rewards items
      const navRes = await authGet('/api/navigation/menu', std.token);
      assert.equal(navRes.status, 200);
      const navJson: any = await navRes.json();
      const navRoutes = collectTreeRoutes(navJson.data || []);
      assert.equal(navRoutes.includes('/workforce/operations-engine'), false);
      assert.equal(navRoutes.includes('/workforce/operations-engine/rewards'), false);

      const widgetsRes = await authGet('/api/dashboard/widgets', std.token);
      assert.equal(widgetsRes.status, 200);
      const widgetsJson: any = await widgetsRes.json();
      const quickRoutes = (widgetsJson.data?.quickActions || []).map((q: any) => q.route);
      assert.equal(quickRoutes.includes('/workforce/operations-engine'), false, 'Widgets quickActions must omit Fair Performance for Standard User');
      assert.equal(quickRoutes.includes('/workforce/operations-engine/rewards'), false, 'Widgets quickActions must omit Rewards for Standard User');

      const insightsRes = await authGet('/api/dashboard/role-insights', std.token);
      assert.equal(insightsRes.status, 200);
      const insightsJson: any = await insightsRes.json();
      assert.equal(insightsJson.data?.employee_personal_insights, null, 'Standard User must receive null employee_personal_insights');

      const notifRes = await authGet('/api/dashboard/notifications', std.token);
      assert.equal(notifRes.status, 200);
      const notifJson: any = await notifRes.json();
      const notifRoutes = (notifJson.data?.notifications || []).map((n: any) => n.action_route);
      assert.equal(notifRoutes.includes('/workforce/operations-engine/rewards'), false, 'Notifications must exclude rewards links for Standard User');
      assert.equal(notifRoutes.includes('/workforce/operations-engine'), false, 'Notifications must exclude Fair Performance links for Standard User');
      assert.ok(notifRoutes.includes('/dashboard'), 'Unrestricted notifications remain visible');

      const summaryRes = await authGet('/api/dashboard/summary', std.token);
      assert.equal(summaryRes.status, 200);
      const summaryJson: any = await summaryRes.json();
      assert.equal(summaryJson.data?.sections?.employee_kpis, undefined, 'Dashboard summary must omit employee_kpis for Standard User');

      // D. Authorized roles retain legitimate access while Supervisor remains blocked on Rewards
      const pmRulesRes = await authGet('/api/operations-engine/rewards/rules', prodMgr.token);
      assert.equal(pmRulesRes.status, 200, 'Production Manager retains access to rewards/rules');
      const pmPerfRes = await authGet('/api/operations-engine/performance/reports', prodMgr.token);
      assert.equal(pmPerfRes.status, 200, 'Production Manager retains access to performance/reports');

      const supUser = await mkToken('department_supervisor', 'sup_rbac');
      assert.equal((await authGet('/api/operations-engine/performance/reports', supUser.token)).status, 200, 'Supervisor retains Fair Performance');
      assert.equal((await authGet('/api/operations-engine/rewards/rules', supUser.token)).status, 403, 'Supervisor stays denied on Rewards');

      const auditorUser = await mkToken('auditor', 'aud_rbac');
      assert.equal((await authGet('/api/operations-engine/performance/reports', auditorUser.token)).status, 200, 'Auditor retains Fair Performance');
      assert.equal((await authGet('/api/operations-engine/rewards/rules', auditorUser.token)).status, 200, 'Auditor retains Rewards');

      const qcUser = await mkToken('quality_inspector', 'qc_rbac');
      assert.equal((await authGet('/api/operations-engine/performance/reports', qcUser.token)).status, 403, 'Quality Inspector denied Fair Performance');
      assert.equal((await authGet('/api/operations-engine/rewards/rules', qcUser.token)).status, 403, 'Quality Inspector denied Rewards');

      // E. Permission Matrix Save -> Immediate Propagation -> Seed Non-Regression -> Revocation
      const grantedList = Array.from(new Set([...origStdPerms, 'operations.rewards.view']));
      const grantedMenus = Array.from(new Set([...origStdMenus, 'analytics_best_employee_rewards']));
      const grantRes = await authSend('/api/roles/user/permissions', 'PUT', superAdmin.token, {
        permissions: grantedList,
        menus: grantedMenus,
      });
      assert.equal(grantRes.status, 200);

      // Immediate effect on /api/auth/me, /api/navigation/menu, and /api/operations-engine/rewards/rules
      const meAfterGrant: any = await (await authGet('/api/auth/me', std.token)).json();
      assert.ok(
        meAfterGrant.data?.user?.permissions?.includes('operations.rewards.view'),
        '/api/auth/me immediately reflects newly granted permission'
      );

      const navAfterGrant: any = await (await authGet('/api/navigation/menu', std.token)).json();
      assert.ok(
        collectTreeRoutes(navAfterGrant.data || []).includes('/workforce/operations-engine/rewards'),
        '/api/navigation/menu immediately shows Best Employee & Rewards after grant'
      );

      const rulesAfterGrant = await authGet('/api/operations-engine/rewards/rules', std.token);
      assert.equal(rulesAfterGrant.status, 200, 'Standard User immediately accesses rewards/rules when explicitly granted');

      // initSeed() re-run must NOT overwrite admin-saved matrix changes
      store.initSeed();
      assert.ok(
        store.getRolePermissions('user').includes('operations.rewards.view'),
        'Re-running initSeed() must preserve saved role permission matrix changes'
      );

      // Transactional PG sync check
      const stdRole = store.getRoleByCode('user')!;
      const prevDisablePg = process.env.DISABLE_PG_FOR_TESTS;
      const prevDbUrl = process.env.DATABASE_URL;
      process.env.DISABLE_PG_FOR_TESTS = 'false';
      process.env.DATABASE_URL = prevDbUrl || 'postgresql://test:test@127.0.0.1:5432/nexora_test';
      try {
        await store.syncRolePermissionsToPostgres(mock.pool as any, stdRole, grantedList);
      } finally {
        process.env.DISABLE_PG_FOR_TESTS = prevDisablePg;
        if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = prevDbUrl;
      }
      assert.ok(
        mock.pgRolePermissions.some((rp) => rp.role_code === 'user' && rp.permission_code === 'operations.rewards.view'),
        'Transactional PG sync persists role_permissions rows'
      );

      // Revoke permission -> immediate 403 & menu hidden
      const revokeRes = await authSend('/api/roles/user/permissions', 'PUT', superAdmin.token, {
        permissions: origStdPerms,
        menus: origStdMenus,
      });
      assert.equal(revokeRes.status, 200);

      const rulesAfterRevoke = await authGet('/api/operations-engine/rewards/rules', std.token);
      assert.equal(rulesAfterRevoke.status, 403, 'Revoking permission immediately enforces HTTP 403');
      const navAfterRevoke: any = await (await authGet('/api/navigation/menu', std.token)).json();
      assert.equal(
        collectTreeRoutes(navAfterRevoke.data || []).includes('/workforce/operations-engine/rewards'),
        false,
        'Revoking permission immediately hides menu item'
      );
    } finally {
      for (const code of createdRoleCodes) {
        try {
          store.setRolePermissions(code, []);
          store.setRoleMenus(code, []);
          const r = store.getRoleByCode(code);
          if (r) store.deleteRole(r.id);
        } catch {}
      }
      for (const [code, prev] of savedRoleStates.entries()) {
        store.setRolePermissions(code, prev.perms);
        store.setRoleMenus(code, prev.menus);
      }
      setTestDbProvider(null);
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
