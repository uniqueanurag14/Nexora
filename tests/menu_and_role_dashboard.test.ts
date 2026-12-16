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

test('Priority Menu Sections A–E strictly match items 1–16 order with zero duplicates', () => {
  const superAdminTree = buildPrioritizedNavigationTree(
    store.getNavigationMenus(),
    ['*'],
    true
  );

  const corePriorityItems = superAdminTree
    .filter((item) => item.priority_rank !== undefined)
    .sort((a, b) => (a.priority_rank ?? 999) - (b.priority_rank ?? 999));

  assert.deepEqual(
    corePriorityItems.map((i) => ({ rank: i.priority_rank, label: i.label, route: i.route })),
    [
      { rank: 1, label: 'Dashboard', route: '/dashboard' },
      { rank: 2, label: 'Users & Employees', route: '/users' },
      { rank: 3, label: 'Departments', route: '/administration/departments' },
      { rank: 4, label: 'Roles & Permissions', route: '/roles' },
      { rank: 5, label: 'Permissions Catalog', route: '/permissions' },
      { rank: 6, label: 'Access Management', route: '/access-management' },
      { rank: 7, label: 'Performance Employee Registration', route: '/workforce/performance/registration' },
      { rank: 8, label: 'Assign Operations', route: '/workforce/operations-engine/assignments' },
      { rank: 9, label: 'Live Workforce Performance', route: '/workforce/performance/live' },
      { rank: 10, label: 'Quality Inspection', route: '/workforce/operations-engine/quality' },
      { rank: 11, label: 'Production Readiness & WIP', route: '/workforce/operations-engine/readiness' },
      { rank: 12, label: 'Fair Performance & Reports', route: '/workforce/operations-engine' },
      { rank: 13, label: 'Best Employee & Rewards', route: '/workforce/operations-engine/rewards' },
      { rank: 14, label: 'Forecasting & Bottlenecks', route: '/workforce/operations-engine/forecasting' },
      { rank: 15, label: 'Settings', route: '/settings/general' },
      { rank: 16, label: 'Security & Audit Logs', route: '/security-center' },
    ]
  );

  const flat = buildFlattenedMenuCatalog();
  const seenIds = new Set<number>();
  for (const m of flat) {
    assert.equal(seenIds.has(m.id), false, `Duplicate menu id ${m.id}`);
    seenIds.add(m.id);
  }

  const topRoutes = superAdminTree.map((item) => item.route);
  assert.equal(new Set(topRoutes).size, topRoutes.length, 'Top-level sidebar routes must be unique');
});

test('Role-based navigation strictly isolates admin menus across Super Admin, Manager, Supervisor, QC Inspector & Employee', () => {
  const allMenus = store.getNavigationMenus();

  const qcPerms = store.getRolePermissions('quality_inspector');
  const qcTree = buildPrioritizedNavigationTree(allMenus, qcPerms, false);
  const qcRoutes = qcTree.map((m) => m.route);
  assert.ok(qcRoutes.includes('/dashboard'), 'QC Inspector should see Dashboard');
  assert.ok(qcRoutes.includes('/workforce/operations-engine/quality'), 'QC Inspector should see Quality Inspection');
  assert.equal(qcRoutes.includes('/roles'), false, 'QC Inspector must NOT see Roles & Permissions');
  assert.equal(qcRoutes.includes('/access-management'), false, 'QC Inspector must NOT see Access Management');
  assert.equal(qcRoutes.includes('/settings/general'), false, 'QC Inspector must NOT see Settings');
  assert.equal(qcRoutes.includes('/security-center'), false, 'QC Inspector must NOT see Security & Audit Logs');

  const supPerms = store.getRolePermissions('department_supervisor');
  const supTree = buildPrioritizedNavigationTree(allMenus, supPerms, false);
  const supRoutes = supTree.map((m) => m.route);
  assert.ok(supRoutes.includes('/dashboard'));
  assert.ok(supRoutes.includes('/workforce/operations-engine/assignments'), 'Supervisor can assign operations');
  assert.ok(supRoutes.includes('/workforce/performance/live'), 'Supervisor can view Live Workforce Performance');
  assert.equal(supRoutes.includes('/roles'), false, 'Supervisor must NOT see Roles & Permissions');
  assert.equal(supRoutes.includes('/settings/general'), false, 'Supervisor must NOT see Settings');

  const mgrPerms = store.getRolePermissions('production_manager');
  const mgrTree = buildPrioritizedNavigationTree(allMenus, mgrPerms, false);
  const mgrRoutes = mgrTree.map((m) => m.route);
  assert.ok(mgrRoutes.includes('/workforce/operations-engine/readiness'));
  assert.ok(mgrRoutes.includes('/workforce/operations-engine/forecasting'));
  assert.ok(mgrRoutes.includes('/workforce/operations-engine/rewards'));
  assert.equal(mgrRoutes.includes('/access-management'), false, 'Production Manager must NOT see Access Management');

  const empPerms = store.getRolePermissions('user');
  const empTree = buildPrioritizedNavigationTree(allMenus, empPerms, false);
  const empRoutes = empTree.map((m) => m.route);
  assert.ok(empRoutes.includes('/dashboard'));
  assert.ok(empRoutes.includes('/profile'));
  assert.ok(empRoutes.includes('/change-password'));
  assert.equal(empRoutes.includes('/users'), false, 'Employee must NOT see Users & Employees');
  assert.equal(empRoutes.includes('/roles'), false, 'Employee must NOT see Roles & Permissions');
  assert.equal(empRoutes.includes('/security-center'), false, 'Employee must NOT see Security & Audit Logs');
  assert.equal(empRoutes.includes('/workforce/operations-engine/quality'), false, 'Employee must NOT see Quality Inspection');
});

test('Direct-URL route guard blocks unauthorized access and permits authorized routes', () => {
  const empPerms = new Set(store.getRolePermissions('user'));
  const empCheck = (codes: string[]) => codes.some((c) => empPerms.has(c));

  assert.equal(isRouteAuthorizedForPermissions('/dashboard', empCheck), true);
  assert.equal(isRouteAuthorizedForPermissions('/profile', empCheck), true);
  assert.equal(isRouteAuthorizedForPermissions('/users', empCheck), false);
  assert.equal(isRouteAuthorizedForPermissions('/roles', empCheck), false);
  assert.equal(isRouteAuthorizedForPermissions('/access-management', empCheck), false);
  assert.equal(isRouteAuthorizedForPermissions('/security-center', empCheck), false);
  assert.equal(isRouteAuthorizedForPermissions('/settings/general', empCheck), false);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/quality', empCheck), false);

  const qcPerms = new Set(store.getRolePermissions('quality_inspector'));
  const qcCheck = (codes: string[]) => codes.some((c) => qcPerms.has(c));
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/quality', qcCheck), true);
  assert.equal(isRouteAuthorizedForPermissions('/roles', qcCheck), false);
  assert.equal(isRouteAuthorizedForPermissions('/settings/general', qcCheck), false);

  const superCheck = () => true;
  assert.equal(isRouteAuthorizedForPermissions('/access-management', superCheck), true);
  assert.equal(isRouteAuthorizedForPermissions('/security-center', superCheck), true);
});

test('Dashboard Persona resolution maps all 6 enterprise roles accurately', () => {
  assert.equal(resolveDashboardPersona('super_admin').persona, 'super_admin');
  assert.equal(resolveDashboardPersona('admin').persona, 'admin');
  assert.equal(resolveDashboardPersona('production_manager').persona, 'manager');
  assert.equal(resolveDashboardPersona('department_supervisor').persona, 'supervisor');
  assert.equal(resolveDashboardPersona('quality_inspector').persona, 'quality_inspector');
  assert.equal(resolveDashboardPersona('user').persona, 'employee');

  assert.ok(PRIORITY_MENU_SPECS.length >= 20, 'PRIORITY_MENU_SPECS preserves primary + ERP modules');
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
    const qcEmail = `qc_test_${Date.now()}@nexora.local`;
    const qcUser = store.createUser({
      first_name: 'Quality',
      last_name: 'Checker',
      email: qcEmail,
      username: `qc_${Date.now()}`,
      role: 'quality_inspector',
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
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
