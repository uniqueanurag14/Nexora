/**
 * NEXORA ERP — Strict RBAC Deny-by-Default, Zero-Seed Roles, & Menu/Page/Action Separation Suite
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import {
  getAllMenuCatalogEntries,
  isRouteAuthorizedForPermissions,
  buildPrioritizedNavigationTree,
} from '../shared/rbacNavigation';

// Configure isolated test environment BEFORE dynamically importing store/server
process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.SUPER_ADMIN_ENABLED = 'false';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_strict_rbac_2026';
process.env.BACKUP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.AUDIT_SIGNING_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

function collectLeafRoutes(nodes: any[]): string[] {
  const routes: string[] = [];
  const walk = (list: any[]) => {
    for (const n of list || []) {
      if (Array.isArray(n.children) && n.children.length > 0) {
        walk(n.children);
      } else if (n.route) {
        routes.push(n.route);
      }
    }
  };
  walk(nodes);
  return routes;
}

describe('NEXORA Strict RBAC Enforcement', () => {
  test('Fresh bootstrap with SUPER_ADMIN_ENABLED=false creates ZERO operational roles', async () => {
    const { store } = await import('../server/store');
    store.initSeed();
    const roleCodes = store.getRoles().map((r) => String(r.code || '').toLowerCase());
    assert.ok(roleCodes.includes('super_admin'), 'super_admin system role must exist');

    const forbiddenAutoRoles = [
      'admin',
      'user',
      'auditor',
      'production_manager',
      'department_supervisor',
      'quality_inspector',
      'performance_user',
      'manager',
      'supervisor',
      'viewer',
      'stitching_supervisor',
    ];
    for (const forbidden of forbiddenAutoRoles) {
      assert.equal(roleCodes.includes(forbidden), false, `Operational role '${forbidden}' must NOT be auto-seeded`);
    }
    assert.equal(roleCodes.length, 1, `Expected only super_admin role on fresh bootstrap, got: ${roleCodes.join(', ')}`);
  });

  test('Menu catalog preserves 2-level independent main menu hierarchy, zero duplicates, and fail-closed guards', () => {
    const catalog = getAllMenuCatalogEntries();
    assert.ok(catalog.length >= 50, 'Catalog must contain full menu hierarchy');

    const erpEntries = catalog.filter((e) => e.section_key === 'erp_supply_chain');
    assert.equal(erpEntries.some((e) => e.menu_key === 'ops_supply_chain'), false, 'ops_supply_chain wrapper must be removed');
    assert.ok(erpEntries.some((e) => e.level === 1 && e.menu_key === 'ops_workforce'), 'ops_workforce must be Level 1');
    assert.ok(erpEntries.some((e) => e.level === 1 && e.menu_key === 'ops_production'), 'ops_production must be Level 1');
    assert.ok(erpEntries.some((e) => e.level === 1 && e.menu_key === 'ops_analytics'), 'ops_analytics must be Level 1');
    assert.ok(erpEntries.some((e) => e.level === 2), 'erp_supply_chain has Level 2 leaf pages');

    const seenKeys = new Set<string>();
    const parentKeys = new Set(catalog.map((e) => e.parent_key).filter(Boolean));
    const seenLeafRoutes = new Set<string>();
    for (const entry of catalog) {
      assert.equal(seenKeys.has(entry.menu_key), false, `Duplicate menu_key: ${entry.menu_key}`);
      seenKeys.add(entry.menu_key);

      const isLeaf = !parentKeys.has(entry.menu_key);
      if (isLeaf && entry.route && entry.route !== '#') {
        assert.equal(seenLeafRoutes.has(entry.route), false, `Duplicate leaf route: ${entry.route}`);
        seenLeafRoutes.add(entry.route);
      }
    }

    // Fail-closed route checks
    assert.equal(
      isRouteAuthorizedForPermissions('/dashboard', () => true, { hasActiveRole: true, assignedMenuKeys: [] }),
      false,
      'Missing menu assignment must deny access even when permission matches'
    );
    assert.equal(
      isRouteAuthorizedForPermissions('/dashboard', () => true, { hasActiveRole: false, assignedMenuKeys: ['dashboard'] }),
      false,
      'User without active role must be denied even when menu and permission match'
    );
    assert.equal(
      isRouteAuthorizedForPermissions('/settings/general', () => true, { hasActiveRole: true, assignedMenuKeys: ['settings_general'] }),
      true
    );
    assert.equal(
      isRouteAuthorizedForPermissions('/unknown/route/xyz', () => true, { hasActiveRole: true, assignedMenuKeys: ['dashboard'] }),
      false,
      'Unrecognized routes must fail closed'
    );
    assert.equal(
      isRouteAuthorizedForPermissions('/profile', () => false, { hasActiveRole: false, assignedMenuKeys: [] }),
      true,
      '/profile remains accessible to authenticated unassigned users'
    );
    assert.equal(
      isRouteAuthorizedForPermissions('/change-password', () => false, { hasActiveRole: false, assignedMenuKeys: [] }),
      true,
      '/change-password remains accessible to authenticated unassigned users'
    );

    const noRoleTree = buildPrioritizedNavigationTree([], ['*'], false, { hasActiveRole: false, assignedMenuKeys: [] });
    assert.deepEqual(collectLeafRoutes(noRoleTree), ['/profile', '/change-password']);
  });

  test('HTTP enforcement: 0-role default deny, department immutability, disabled-role immediate 403, and Menu/Page/Action separation', async () => {
    const { store } = await import('../server/store');
    const { authService } = await import('../server/authService');
    const { securityStore } = await import('../server/security/securityStore');
    const { emailService } = await import('../server/emailService');
    const { app } = await import('../server');

    // Mock SMTP so tests never dispatch real emails using .env credentials
    (emailService as any).activeConfig = {
      host: 'smtp.nexora.test',
      port: 465,
      secure: true,
      user: 'noreply@nexora.test',
      pass: 'mock-pass',
      fromEmail: 'noreply@nexora.test',
      fromName: 'Nexora Test',
      replyTo: 'noreply@nexora.test',
    };
    (emailService as any).transporter = {
      verify: async () => true,
      sendMail: async () => ({ messageId: `<mock-${Date.now()}@nexora.test>` }),
    };

    const srv = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    const issueTokenForUser = async (u: any, claimedRole = '') => {
      const jti = crypto.randomUUID();
      await securityStore.createSession({
        session_id: crypto.randomUUID(),
        jti,
        refresh_jti: crypto.randomUUID(),
        user_id: u.id,
        username: u.username || u.email,
        user_email: u.email,
        user_role: claimedRole,
        ip_address: '127.0.0.1',
        device_id: `dev-strict-${u.id}`,
        device_name: 'StrictTest',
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
        username: u.username || u.email,
        role: claimedRole,
        jti,
      });
    };

    const get = (p: string, tok: string) =>
      fetch(`${baseUrl}${p}`, { headers: { Authorization: `Bearer ${tok}` } });
    const send = (p: string, method: string, tok: string, body?: any) =>
      fetch(`${baseUrl}${p}`, {
        method,
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

    try {
      const superUser = store.createUser({
        first_name: 'Root',
        last_name: 'Admin',
        email: `root_strict_${Date.now()}@nexora.local`,
        username: `root_strict_${Date.now()}`,
        department: 'IT',
        role: 'super_admin',
        roles: ['super_admin'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const superToken = await issueTokenForUser(superUser, 'super_admin');

      // Ensure required active department and role type exist for strict validation
      if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'operations')) {
        store.createDepartment({ name: 'Operations', status: 'active' }, { skipPgSync: true });
      }
      store.updateUser(superUser.id, { role_type: 'System Administrator' } as any);

      // 1. 0-role user creation via POST /api/users
      const createZeroRes = await send('/api/users', 'POST', superToken, {
        first_name: 'Zero',
        last_name: 'Role',
        email: `zero_role_${Date.now()}@nexora.local`,
        department: 'Operations',
        role_type: 'System Administrator',
        roles: [],
        is_active: true,
      });
      assert.equal(createZeroRes.status, 201, `Creating 0-role user failed: ${JSON.stringify(await createZeroRes.clone().json().catch(() => ({})))}`);
      const zeroCreated: any = await createZeroRes.json();
      assert.equal(zeroCreated.data.role, '');
      assert.deepEqual(zeroCreated.data.roles, []);
      assert.equal(zeroCreated.data.has_active_role, false);

      const zeroUser = store.findUserById(zeroCreated.data.id)!;
      assert.equal(zeroCreated.data.account_status, 'pending_activation');
      store.updateUser(zeroUser.id, { is_active: true, is_verified: true, account_status: 'active' } as any);
      const zeroToken = await issueTokenForUser(store.findUserById(zeroUser.id)!, '');

      // /api/auth/me reports no active role and empty permissions
      const meZeroRes = await get('/api/auth/me', zeroToken);
      assert.equal(meZeroRes.status, 200);
      const meZero: any = await meZeroRes.json();
      assert.equal(meZero.data.user.has_active_role, false);
      assert.deepEqual(meZero.data.user.roles, []);
      assert.deepEqual(meZero.data.user.permissions, []);
      assert.deepEqual(meZero.data.user.menus, []);

      // /api/navigation/menu returns ONLY My Account
      const navZeroRes = await get('/api/navigation/menu', zeroToken);
      assert.equal(navZeroRes.status, 200);
      const navZero: any = await navZeroRes.json();
      assert.deepEqual(collectLeafRoutes(navZero.data), ['/profile', '/change-password']);

      // All protected endpoints return 403
      for (const ep of [
        '/api/dashboard/widgets',
        '/api/users',
        '/api/roles',
        '/api/settings/effective',
        '/api/erp/purchase-requests',
        '/api/grn',
      ]) {
        const r = await get(ep, zeroToken);
        assert.equal(r.status, 403, `0-role user must receive 403 on GET ${ep}, got ${r.status}`);
      }

      // Self-service profile works, and department cannot be self-modified
      const profGet = await get('/api/users/profile', zeroToken);
      assert.equal(profGet.status, 200);
      const profPut = await send('/api/users/profile', 'PUT', zeroToken, {
        first_name: 'ZeroUpdated',
        last_name: 'Role',
        department: 'HackedExecutive',
      });
      assert.equal(profPut.status, 200);
      const profPutJson: any = await profPut.json();
      assert.equal(profPutJson.data.department, 'Operations', 'Self-service profile update must ignore department');
      assert.notEqual(store.findUserById(zeroUser.id)?.department, 'HackedExecutive');

      // 2. Disabling a role yields immediate 403 without re-login
      const tempRole = store.createRole(
        { code: 'temp_toggle_role', name: 'Temp Toggle Role', description: 'Toggle test', is_system: false, is_active: true },
        ['dashboard.view', 'roles.view']
      );
      store.setRoleMenus('temp_toggle_role', ['dashboard', 'roles_permissions']);
      const toggleUser = store.createUser({
        first_name: 'Toggle',
        last_name: 'User',
        email: `toggle_${Date.now()}@nexora.local`,
        username: `toggle_${Date.now()}`,
        department: 'QA',
        role: 'temp_toggle_role',
        roles: ['temp_toggle_role'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const toggleToken = await issueTokenForUser(toggleUser, 'temp_toggle_role');

      assert.equal((await get('/api/roles', toggleToken)).status, 200);
      const disableRes = await send(`/api/roles/${tempRole.id}/status`, 'PUT', superToken, { is_active: false });
      assert.equal(disableRes.status, 200);

      assert.equal((await get('/api/roles', toggleToken)).status, 403, 'Disabled role must immediately block /api/roles');
      assert.equal((await get('/api/dashboard/widgets', toggleToken)).status, 403, 'Disabled role must immediately block /api/dashboard/widgets');
      const meDisabled: any = await (await get('/api/auth/me', toggleToken)).json();
      assert.equal(meDisabled.data.user.has_active_role, false);
      assert.deepEqual(meDisabled.data.user.permissions, []);

      // 3. Menu != Page View != Action separation
      // 3a. Menu-only settings role cannot view or edit settings
      store.createRole(
        { code: 'settings_menu_only', name: 'Settings Menu Only', description: 'Menu only', is_system: false, is_active: true },
        ['menu.settings']
      );
      store.setRoleMenus('settings_menu_only', ['settings_general']);
      const menuOnlyUser = store.createUser({
        first_name: 'Menu',
        last_name: 'Only',
        email: `menu_only_${Date.now()}@nexora.local`,
        username: `menu_only_${Date.now()}`,
        role: 'settings_menu_only',
        roles: ['settings_menu_only'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const menuOnlyTok = await issueTokenForUser(menuOnlyUser, 'settings_menu_only');
      assert.equal((await get('/api/settings/category/general', menuOnlyTok)).status, 403);
      assert.equal((await get('/api/settings/effective', menuOnlyTok)).status, 403);
      assert.equal((await send('/api/settings/category/general', 'POST', menuOnlyTok, { company_name: 'Nope' })).status, 403);

      // 3b. settings.edit does NOT grant reset actions
      store.createRole(
        { code: 'settings_editor', name: 'Settings Editor', description: 'Edit without reset', is_system: false, is_active: true },
        ['settings.view', 'settings.edit', 'settings.general.view', 'settings.general.edit']
      );
      store.setRoleMenus('settings_editor', ['settings_general']);
      const editorUser = store.createUser({
        first_name: 'Settings',
        last_name: 'Editor',
        email: `settings_ed_${Date.now()}@nexora.local`,
        username: `settings_ed_${Date.now()}`,
        role: 'settings_editor',
        roles: ['settings_editor'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const editorTok = await issueTokenForUser(editorUser, 'settings_editor');
      assert.equal((await get('/api/settings/category/general', editorTok)).status, 200);
      assert.equal((await send('/api/settings/category/general/reset', 'POST', editorTok, {})).status, 403, 'settings.edit must NOT grant category reset');
      assert.equal((await send('/api/settings/key/company_name/reset', 'POST', editorTok, {})).status, 403, 'settings.edit must NOT grant item reset');
      assert.equal((await send('/api/settings/reset-all', 'POST', editorTok, {})).status, 403, 'settings.edit must NOT grant reset-all');

      // 3c. Purchasing view-only cannot create PR/PO or approve
      store.createRole(
        { code: 'purch_viewer', name: 'Purchasing Viewer', description: 'View only', is_system: false, is_active: true },
        ['purchasing.view']
      );
      store.setRoleMenus('purch_viewer', ['procurement_purchasing']);
      const purchUser = store.createUser({
        first_name: 'Purch',
        last_name: 'Viewer',
        email: `purch_v_${Date.now()}@nexora.local`,
        username: `purch_v_${Date.now()}`,
        role: 'purch_viewer',
        roles: ['purch_viewer'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const purchTok = await issueTokenForUser(purchUser, 'purch_viewer');
      assert.equal((await send('/api/erp/purchase-requests', 'POST', purchTok, {})).status, 403);
      assert.equal((await send('/api/erp/purchase-requests/1/status', 'PUT', purchTok, { status: 'approved' })).status, 403);
      assert.equal((await send('/api/purchase-orders', 'POST', purchTok, {})).status, 403);
      assert.equal((await send('/api/purchase-orders/1/status', 'PUT', purchTok, { status: 'sent' })).status, 403);

      // 3d. Goods Receipt view-only cannot create GRN, add QC, or post stock
      store.createRole(
        { code: 'grn_viewer', name: 'GRN Viewer', description: 'View only', is_system: false, is_active: true },
        ['goods_receipt.view']
      );
      store.setRoleMenus('grn_viewer', ['procurement_goods_receipt']);
      const grnUser = store.createUser({
        first_name: 'GRN',
        last_name: 'Viewer',
        email: `grn_v_${Date.now()}@nexora.local`,
        username: `grn_v_${Date.now()}`,
        role: 'grn_viewer',
        roles: ['grn_viewer'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const grnTok = await issueTokenForUser(grnUser, 'grn_viewer');
      assert.equal((await send('/api/grn', 'POST', grnTok, {})).status, 403);
      assert.equal((await send('/api/grn/1/quality-checks', 'POST', grnTok, {})).status, 403);
      assert.equal((await send('/api/grn/1/post-stock', 'POST', grnTok, {})).status, 403);

      // 3e. Performance manager without performance.hardware_test / performance.simulate denied hardware simulate
      store.createRole(
        { code: 'perf_no_hw', name: 'Perf Without HW', description: 'No hardware test', is_system: false, is_active: true },
        ['performance.view', 'performance.manage']
      );
      store.setRoleMenus('perf_no_hw', ['workforce_live_performance']);
      const perfUser = store.createUser({
        first_name: 'Perf',
        last_name: 'NoHW',
        email: `perf_nohw_${Date.now()}@nexora.local`,
        username: `perf_nohw_${Date.now()}`,
        role: 'perf_no_hw',
        roles: ['perf_no_hw'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
      } as any);
      const perfTok = await issueTokenForUser(perfUser, 'perf_no_hw');
      assert.equal((await send('/api/performance/events/simulate', 'POST', perfTok, { hardware_id: 'HW-1' })).status, 403);

      // 4. RBAC catalog, role menus endpoint, and audit history
      const catalogRes = await get('/api/rbac/menus', superToken);
      assert.equal(catalogRes.status, 200);
      const catalogJson: any = await catalogRes.json();
      assert.ok(Array.isArray(catalogJson.data?.tree) && catalogJson.data.tree.length >= 10);
      assert.ok(Array.isArray(catalogJson.data?.flat) && catalogJson.data.flat.length >= 50);

      const updateMenusRes = await send(`/api/roles/${tempRole.id}/menus`, 'PUT', superToken, {
        menus: ['dashboard', 'warehouses_dashboard'],
      });
      assert.equal(updateMenusRes.status, 200);
      assert.deepEqual(store.getRoleMenus('temp_toggle_role').sort(), ['dashboard', 'warehouses_dashboard']);

      const auditRes = await get('/api/rbac/audit-history', superToken);
      assert.equal(auditRes.status, 200);
      const auditJson: any = await auditRes.json();
      assert.ok(Array.isArray(auditJson.data) && auditJson.data.length >= 1, 'RBAC audit history records menu/status changes');
    } finally {
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
