/**
 * NEXORA ERP — Menu Reorganization, Logo Assets, RBAC Route Guards & Role-Based Dashboard Tests
 */

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  PRIORITY_MENU_SPECS,
  buildPrioritizedNavigationTree,
  buildFlattenedMenuCatalog,
  getAllMenuCatalogEntries,
  isRouteAuthorizedForPermissions,
  resolveDashboardPersona,
} from '../shared/rbacNavigation';
import { store } from '../server/store';

test('Logo assets exist in WebP & PNG variants with compact web-optimized file sizes', () => {
  const publicDir = path.join(process.cwd(), 'public', 'image');
  const requiredFiles = [
    'nexora-logo-light.webp',
    'nexora-logo-light.png',
    'nexora-logo-dark.webp',
    'nexora-logo-dark.png',
    'nexora-icon.webp',
    'nexora-icon.png',
  ];

  for (const fname of requiredFiles) {
    const full = path.join(publicDir, fname);
    assert.equal(fs.existsSync(full), true, `Missing optimized asset ${fname}`);
    const stat = fs.statSync(full);
    assert.ok(stat.size > 1000 && stat.size < 120_000, `${fname} size ${stat.size}B should be compact (<120KB)`);
  }
});

function collectLeafRoutes(nodes: ReturnType<typeof buildPrioritizedNavigationTree>): string[] {
  const routes: string[] = [];
  const walk = (list: typeof nodes) => {
    for (const item of list) {
      if (Array.isArray(item.children) && item.children.length > 0) {
        walk(item.children);
      } else {
        routes.push(item.route);
      }
    }
  };
  walk(nodes);
  return routes;
}

test('Priority Menu Sections promote Workforce, Standards, and Performance menus to independent level-1 main menus with zero duplicate keys, IDs, or leaf routes', () => {
  const superAdminTree = buildPrioritizedNavigationTree(
    store.getNavigationMenus(),
    ['*'],
    true
  );

  const topKeys = superAdminTree.map((i) => i.menu_key);
  assert.deepEqual(topKeys, [
    'dashboard',
    'users_employees',
    'departments',
    'roles_permissions',
    'permissions_catalog',
    'access_management',
    'ops_workforce',
    'ops_production',
    'ops_analytics',
    'ops_inventory',
    'ops_suppliers',
    'ops_warehouses',
    'ops_procurement',
    'settings',
    'security_center',
    'my_profile',
    'change_password',
  ]);
  assert.equal(topKeys.includes('ops_supply_chain'), false, 'Operations & Supply Chain parent menu must be removed');

  for (const key of [
    'ops_workforce',
    'ops_production',
    'ops_analytics',
    'ops_inventory',
    'ops_suppliers',
    'ops_warehouses',
    'ops_procurement',
  ]) {
    const node = superAdminTree.find((i) => i.menu_key === key);
    assert.ok(node, `Expected top-level menu ${key}`);
    assert.equal(node.level, 1, `${key} must be level 1`);
    assert.ok(Array.isArray(node.children) && node.children.length > 0, `${key} must contain level-2 child pages`);
    assert.ok(node.children.every((child) => child.level === 2), `${key} children must be level 2`);
  }

  const catalog = getAllMenuCatalogEntries();
  const seenKeys = new Set<string>();
  for (const entry of catalog) {
    assert.equal(seenKeys.has(entry.menu_key), false, `Duplicate menu_key ${entry.menu_key}`);
    seenKeys.add(entry.menu_key);
  }

  const flat = buildFlattenedMenuCatalog();
  const seenIds = new Set<number>();
  for (const m of flat) {
    assert.equal(seenIds.has(m.id), false, `Duplicate menu id ${m.id}`);
    seenIds.add(m.id);
  }

  const leafRoutes = collectLeafRoutes(superAdminTree);
  assert.equal(new Set(leafRoutes).size, leafRoutes.length, 'Leaf sidebar routes must be unique');
});

test('Role-based navigation strictly isolates admin menus and enforces deny-by-default & menu assignment', () => {
  const allMenus = store.getNavigationMenus();

  // Unassigned user (0 active roles) -> ONLY My Account items
  const unassignedTree = buildPrioritizedNavigationTree(allMenus, [], false, {
    hasActiveRole: false,
    assignedMenuKeys: [],
  });
  assert.deepEqual(collectLeafRoutes(unassignedTree), ['/profile', '/change-password']);

  // Permission without assigned menu -> hidden
  const noMenuTree = buildPrioritizedNavigationTree(allMenus, ['dashboard.view', 'roles.view'], false, {
    hasActiveRole: true,
    assignedMenuKeys: [],
  });
  assert.deepEqual(collectLeafRoutes(noMenuTree), ['/profile', '/change-password']);

  const opsPerms = ['dashboard.view', 'operations.view', 'operations.standard_time.manage'];
  const opsTree = buildPrioritizedNavigationTree(allMenus, opsPerms, false, {
    hasActiveRole: true,
    assignedMenuKeys: ['dashboard', 'production_operations_bom', 'production_quality_inspection'],
  });
  const opsRoutes = collectLeafRoutes(opsTree);
  assert.ok(opsRoutes.includes('/dashboard'), 'Ops user should see Dashboard');
  assert.ok(opsRoutes.includes('/workforce/operations-engine/operations'), 'Ops user should see Operation & Standard Time Management');
  assert.equal(opsRoutes.includes('/workforce/operations-engine/quality'), false, 'Quality Inspection menu must be removed');
  assert.equal(opsRoutes.includes('/roles'), false, 'Ops user must NOT see Roles & Permissions');
  assert.equal(opsRoutes.includes('/access-management'), false, 'Ops user must NOT see Access Management');
  assert.equal(opsRoutes.includes('/settings/general'), false, 'Ops user must NOT see Settings');
  assert.equal(opsRoutes.includes('/security-center'), false, 'Ops user must NOT see Security & Audit Logs');

  const supPerms = ['dashboard.view', 'operations.assignments.manage', 'performance.view_department'];
  const supTree = buildPrioritizedNavigationTree(allMenus, supPerms, false, {
    hasActiveRole: true,
    assignedMenuKeys: ['dashboard', 'workforce_assign_operations', 'workforce_live_performance'],
  });
  const supRoutes = collectLeafRoutes(supTree);
  assert.ok(supRoutes.includes('/dashboard'));
  assert.ok(supRoutes.includes('/workforce/operations-engine/assignments'), 'Supervisor can assign operations');
  assert.ok(supRoutes.includes('/workforce/performance/live'), 'Supervisor can view Live Workforce Performance');
  assert.equal(supRoutes.includes('/roles'), false, 'Supervisor must NOT see Roles & Permissions');
  assert.equal(supRoutes.includes('/settings/general'), false, 'Supervisor must NOT see Settings');

  const mgrPerms = ['dashboard.view', 'operations.forecasts.view', 'operations.rewards.view'];
  const mgrTree = buildPrioritizedNavigationTree(allMenus, mgrPerms, false, {
    hasActiveRole: true,
    assignedMenuKeys: ['dashboard', 'production_readiness_wip', 'analytics_forecasting_bottlenecks', 'analytics_best_employee_rewards'],
  });
  const mgrRoutes = collectLeafRoutes(mgrTree);
  assert.equal(mgrRoutes.includes('/workforce/operations-engine/readiness'), false, 'Readiness & WIP menu must be removed');
  assert.ok(mgrRoutes.includes('/workforce/operations-engine/forecasting'));
  assert.ok(mgrRoutes.includes('/workforce/operations-engine/rewards'));
  assert.equal(mgrRoutes.includes('/access-management'), false, 'Production Manager must NOT see Access Management');

  const empPerms = ['dashboard.view'];
  const empTree = buildPrioritizedNavigationTree(allMenus, empPerms, false, {
    hasActiveRole: true,
    assignedMenuKeys: ['dashboard'],
  });
  const empRoutes = collectLeafRoutes(empTree);
  assert.ok(empRoutes.includes('/dashboard'));
  assert.ok(empRoutes.includes('/profile'));
  assert.ok(empRoutes.includes('/change-password'));
  assert.equal(empRoutes.includes('/users'), false, 'Employee must NOT see Users & Employees');
  assert.equal(empRoutes.includes('/roles'), false, 'Employee must NOT see Roles & Permissions');
  assert.equal(empRoutes.includes('/security-center'), false, 'Employee must NOT see Security & Audit Logs');
  assert.equal(empRoutes.includes('/workforce/operations-engine/quality'), false, 'Employee must NOT see Quality Inspection');
});

test('Direct-URL route guard blocks unauthorized access, unassigned roles, and missing menu assignments', () => {
  const empPerms = new Set(['dashboard.view']);
  const empCheck = (codes: string[]) => codes.some((c) => empPerms.has(c));

  assert.equal(isRouteAuthorizedForPermissions('/dashboard', empCheck, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), true);
  assert.equal(isRouteAuthorizedForPermissions('/dashboard', empCheck, { hasActiveRole: true, assignedMenuKeys: [] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/dashboard', empCheck, { hasActiveRole: false, assignedMenuKeys: ['dashboard'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/profile', () => false, { hasActiveRole: false, assignedMenuKeys: [] }), true);
  assert.equal(isRouteAuthorizedForPermissions('/change-password', () => false, { hasActiveRole: false, assignedMenuKeys: [] }), true);
  assert.equal(isRouteAuthorizedForPermissions('/users', empCheck, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/roles', empCheck, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/access-management', empCheck, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/security-center', empCheck, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/settings/general', empCheck, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/quality', empCheck, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/unknown/secret-route', () => true, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }), false);

  const opsPerms = new Set(['dashboard.view', 'operations.view', 'operations.standard_time.manage']);
  const opsCheck = (codes: string[]) => codes.some((c) => opsPerms.has(c));
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/operations', opsCheck, { hasActiveRole: true, assignedMenuKeys: ['production_operations_bom'] }), true);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/quality', () => true, { hasActiveRole: true, assignedMenuKeys: ['production_quality_inspection'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/readiness', () => true, { hasActiveRole: true, assignedMenuKeys: ['production_readiness_wip'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/products', () => true, { hasActiveRole: true, assignedMenuKeys: ['production_products'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/production', () => true, { hasActiveRole: true, assignedMenuKeys: ['production_work_orders'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/roles', opsCheck, { hasActiveRole: true, assignedMenuKeys: ['production_operations_bom'] }), false);
  assert.equal(isRouteAuthorizedForPermissions('/settings/general', opsCheck, { hasActiveRole: true, assignedMenuKeys: ['production_operations_bom'] }), false);

  const superCheck = () => true;
  assert.equal(isRouteAuthorizedForPermissions('/access-management', superCheck, { isSuperAdmin: true }), true);
  assert.equal(isRouteAuthorizedForPermissions('/security-center', superCheck, { isSuperAdmin: true }), true);
});

test('Dashboard Persona resolution maps all 6 enterprise roles accurately and preserves full ERP menu catalog', () => {
  assert.equal(resolveDashboardPersona('super_admin').persona, 'super_admin');
  assert.equal(resolveDashboardPersona('admin').persona, 'admin');
  assert.equal(resolveDashboardPersona('production_manager').persona, 'manager');
  assert.equal(resolveDashboardPersona('department_supervisor').persona, 'supervisor');
  assert.equal(resolveDashboardPersona('quality_inspector').persona, 'quality_inspector');
  assert.equal(resolveDashboardPersona('user').persona, 'employee');

  assert.ok(PRIORITY_MENU_SPECS.length >= 10, 'PRIORITY_MENU_SPECS defines top-level sections');
  assert.ok(getAllMenuCatalogEntries().length >= 50, 'Full hierarchical ERP menu catalog preserves primary + nested modules');
});

test('HTTP API /api/dashboard/widgets & /api/navigation/menu respond 200 without crashing and enforce 403 on admin routes', async () => {
  const { authService } = await import('../server/authService');
  const { securityStore } = await import('../server/security/securityStore');
  const { app } = await import('../server');

  const srv = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    let adminUser = store.getAllUsers().find((u) => u.role === 'super_admin');
    if (!adminUser) {
      adminUser = store.createUser({
        first_name: 'MenuTest',
        last_name: 'SuperAdmin',
        email: `menutest_super_${Date.now()}@nexora.local`,
        username: `menutest_super_${Date.now()}`,
        role: 'super_admin',
        roles: ['super_admin'],
        password_hash: 'unused_for_jwt_test',
        is_active: true,
        is_verified: true,
      } as any);
    }
    assert.ok(adminUser, 'super_admin exists for HTTP test');

    const jtiAdmin = crypto.randomUUID();
    const adminToken = authService.signAccessToken({
      sub: adminUser.email,
      uid: adminUser.id,
      id: adminUser.id,
      email: adminUser.email,
      username: adminUser.username,
      role: 'super_admin',
      jti: jtiAdmin,
    });
    await securityStore.createSession({
      session_id: crypto.randomUUID(),
      jti: jtiAdmin,
      refresh_jti: crypto.randomUUID(),
      user_id: adminUser.id,
      username: adminUser.username,
      user_email: adminUser.email,
      user_role: 'super_admin',
      ip_address: '127.0.0.1',
      device_id: 'test-dev-admin',
      device_name: 'Test Runner',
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

    const widgetsRes = await fetch(`${baseUrl}/api/dashboard/widgets`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(widgetsRes.status, 200);
    const widgetsBody: any = await widgetsRes.json();
    assert.equal(widgetsBody.success, true);
    assert.equal(widgetsBody.data?.persona?.persona, 'super_admin');
    assert.ok(Array.isArray(widgetsBody.data?.summaryCards) && widgetsBody.data.summaryCards.length === 4);
    assert.ok(widgetsBody.data?.governanceOverview && widgetsBody.data.governanceOverview.total_users >= 1);

    const navRes = await fetch(`${baseUrl}/api/navigation/menu`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(navRes.status, 200);
    const navBody: any = await navRes.json();
    assert.equal(navBody.success, true);
    assert.equal(navBody.data[0]?.route, '/dashboard');

    const itemsRes = await fetch(`${baseUrl}/api/navigation/menu-items`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(itemsRes.status, 200);

    // Verify quality_inspector role isolation via live HTTP token
    const qcRoleExisted = Boolean(store.getRoleByCode('quality_inspector'));
    const prevQcPerms = qcRoleExisted ? [...store.getRolePermissions('quality_inspector')] : [];
    const prevQcMenus = qcRoleExisted ? [...store.getRoleMenus('quality_inspector')] : [];
    if (!qcRoleExisted) {
      store.createRole(
        {
          code: 'quality_inspector',
          name: 'Quality Inspector',
          description: 'Test QC role',
          is_system: false,
          is_active: true,
        },
        ['dashboard.view', 'operations.quality.view', 'operations.quality.inspect']
      );
    } else {
      store.setRolePermissions('quality_inspector', ['dashboard.view', 'operations.quality.view', 'operations.quality.inspect']);
    }
    store.setRoleMenus('quality_inspector', ['dashboard', 'production_quality_inspection']);

    const qcEmail = `qc_test_${Date.now()}@nexora.local`;
    const qcUser = store.createUser({
      first_name: 'Quality',
      last_name: 'Checker',
      email: qcEmail,
      username: `qc_${Date.now()}`,
      role: 'quality_inspector',
      roles: ['quality_inspector'],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
    } as any);
    const jtiQc = crypto.randomUUID();
    const qcToken = authService.signAccessToken({
      sub: qcUser.email,
      uid: qcUser.id,
      id: qcUser.id,
      email: qcUser.email,
      username: qcUser.username,
      role: 'quality_inspector',
      jti: jtiQc,
    });
    await securityStore.createSession({
      session_id: crypto.randomUUID(),
      jti: jtiQc,
      refresh_jti: crypto.randomUUID(),
      user_id: qcUser.id,
      username: qcUser.username,
      user_email: qcUser.email,
      user_role: 'quality_inspector',
      ip_address: '127.0.0.1',
      device_id: 'test-dev-qc',
      device_name: 'Test Runner',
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

    const qcWidgetsRes = await fetch(`${baseUrl}/api/dashboard/widgets`, {
      headers: { Authorization: `Bearer ${qcToken}` },
    });
    assert.equal(qcWidgetsRes.status, 200);
    const qcWidgetsBody: any = await qcWidgetsRes.json();
    assert.equal(qcWidgetsBody.data?.persona?.persona, 'quality_inspector');
    assert.equal(qcWidgetsBody.data?.governanceOverview, null);

    const qcRolesRes = await fetch(`${baseUrl}/api/roles`, {
      headers: { Authorization: `Bearer ${qcToken}` },
    });
    assert.equal(qcRolesRes.status, 403);

    if (qcRoleExisted) {
      store.setRolePermissions('quality_inspector', prevQcPerms);
      store.setRoleMenus('quality_inspector', prevQcMenus);
    } else {
      store.setRolePermissions('quality_inspector', []);
      store.setRoleMenus('quality_inspector', []);
      const r = store.getRoleByCode('quality_inspector');
      if (r) store.deleteRole(r.id);
    }
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
