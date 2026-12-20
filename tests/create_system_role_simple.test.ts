/**
 * NEXORA ERP — Simple Create New System Role & Menu Assignment Tests
 *
 * Covers:
 * 1. Create System Role without Role Type (optional, exact success message).
 * 2. Mandatory Role Name validation.
 * 3. Case-insensitive duplicate Role Name prevention (create & edit).
 * 4. Menu selection saves only selected existing menus (ignores obsolete keys).
 * 5. Assigning menus does NOT auto-grant action permissions.
 * 6. Existing action permissions continue working independently.
 * 7. Assigned users only receive selected menus (navigation tree).
 * 8. Direct access to unassigned pages/routes is rejected (API 403 & route guard).
 * 9. Editing role details, clearing Role Type, and adding/removing menus.
 * 10. Existing roles & user permissions stay intact; self-role privilege edit blocked (403).
 */

import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { isRouteAuthorizedForPermissions } from '../shared/rbacNavigation';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-simple-role-'));
const tmpStateFile = path.join(tmpRoot, 'security_state.json');

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.ENABLE_EMAIL_NOTIFICATIONS = 'false';
process.env.SUPER_ADMIN_ENABLED = 'false';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_simple_role_2026';
process.env.JWT_ISSUER = 'nexora';
process.env.JWT_AUDIENCE = 'nexora-application';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.AUDIT_SIGNING_KEY = crypto.randomBytes(32).toString('hex');
process.env.API_RATE_LIMIT_MAX = '2000';
process.env.AUTH_RATE_LIMIT_MAX = '1000';

const liveStorePath = path.resolve(process.cwd(), 'database', 'nexora_store.json');

let server: http.Server;
let baseUrl = '';
let originalStoreBackup: string | null = null;
let ipCounter = 1;

function nextIp(): string {
  ipCounter++;
  return `10.97.${Math.floor(ipCounter / 250) + 1}.${(ipCounter % 250) + 1}`;
}

async function reqJson(
  endpoint: string,
  options: { method?: string; headers?: Record<string, string>; body?: any } = {}
): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': nextIp(),
      'User-Agent': 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

function collectMenuKeys(nodes: any[], out = new Set<string>()): Set<string> {
  for (const n of nodes || []) {
    if (n.menu_key) out.add(n.menu_key);
    if (Array.isArray(n.children)) collectMenuKeys(n.children, out);
  }
  return out;
}

describe('NEXORA Simple Create New System Role & Menu Assignment', async () => {
  const { reloadSecurityConfig } = await import('../server/security/config');
  reloadSecurityConfig();
  const { securityStore } = await import('../server/security/securityStore');
  securityStore.setStatePathForTests(tmpStateFile);
  const { securityMonitor } = await import('../server/security/securityMonitor');
  const { authService } = await import('../server/authService');
  const { store } = await import('../server/store');
  const { app } = await import('../server');

  let superUser: any;
  let superToken = '';
  let existingRoleCount = 0;
  let createdRoleId = 0;
  let createdRoleCode = '';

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
      device_id: `dev-fp-${u.id}-${jti.slice(0, 6)}`,
      device_name: 'SimpleRoleTest',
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

  before(async () => {
    originalStoreBackup = fs.existsSync(liveStorePath) ? fs.readFileSync(liveStorePath, 'utf-8') : null;
    existingRoleCount = store.getRoles().length;

    superUser = store.createUser({
      first_name: 'Role',
      last_name: 'SuperAdmin',
      email: `role_super_${Date.now()}@nexora.test`,
      username: `role_super_${Date.now()}`,
      department: 'Executive',
      role: 'super_admin',
      roles: ['super_admin'],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    superToken = await issueTokenForUser(superUser, 'super_admin');

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    securityMonitor.resetInMemoryCountersForTests();
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (originalStoreBackup !== null) {
      fs.writeFileSync(liveStorePath, originalStoreBackup, 'utf-8');
      store.reloadFromDisk();
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  test('1. Super Admin creates a System Role without Role Type and without Department', async () => {
    const res = await reqJson('/api/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Floor Checker Simple',
        description: 'Checks daily floor records',
        is_active: true,
        menus: ['dashboard', 'departments', 'obsolete_deleted_menu_xyz'],
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.message, 'System Role created successfully.');
    assert.equal(res.body.data.role_type, null);
    assert.equal(res.body.data.department, null);
    assert.equal(res.body.data.code, 'floor_checker_simple');
    // Only valid existing menu keys are persisted
    assert.deepEqual(res.body.data.menus.sort(), ['dashboard', 'departments']);
    // No action permissions are auto-granted
    assert.deepEqual(res.body.data.permissions, []);

    createdRoleId = res.body.data.id;
    createdRoleCode = res.body.data.code;
  });

  test('2. Role Name is mandatory and blank values are rejected', async () => {
    const emptyRes = await reqJson('/api/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { name: '   ', description: 'No name', menus: ['dashboard'] },
    });
    assert.equal(emptyRes.status, 400);
    assert.ok(emptyRes.body.errors.some((e: any) => e.field === 'name'));
  });

  test('3. Duplicate Role Names are rejected case-insensitively on create and edit', async () => {
    const dupCreate = await reqJson('/api/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'floor CHECKER simple',
        code: `different_slug_${Date.now()}`,
        is_active: true,
      },
    });
    assert.equal(dupCreate.status, 400);
    assert.ok(dupCreate.body.errors.some((e: any) => e.field === 'name'));

    const existingSuperName = store.getRoleByCode('super_admin')!.name;
    const dupEdit = await reqJson(`/api/roles/${createdRoleId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { name: existingSuperName.toUpperCase() },
    });
    assert.equal(dupEdit.status, 400);
    assert.ok(dupEdit.body.errors.some((e: any) => e.field === 'name'));
  });

  test('4. Assigned menus do NOT auto-grant action permissions, and existing action permissions work independently', async () => {
    const floorUser = store.createUser({
      first_name: 'Floor',
      last_name: 'Checker',
      email: `floor_checker_${Date.now()}@nexora.test`,
      username: `floor_checker_${Date.now()}`,
      department: 'Production',
      role: createdRoleCode,
      roles: [createdRoleCode],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    const floorToken = await issueTokenForUser(floorUser, createdRoleCode);

    // Without action permissions, dashboard API and departments API return 403
    assert.equal(
      (await reqJson('/api/dashboard/widgets', { headers: { Authorization: `Bearer ${floorToken}` } })).status,
      403
    );
    assert.equal(
      (await reqJson('/api/departments', { headers: { Authorization: `Bearer ${floorToken}` } })).status,
      403
    );

    // Grant dashboard.view explicitly (leaving departments unassigned for actions)
    const permRes = await reqJson(`/api/roles/${createdRoleCode}/permissions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { permissions: ['dashboard.view', 'roles.view'] },
    });
    assert.equal(permRes.status, 200);

    // Now dashboard works because both menu ('dashboard') and action ('dashboard.view') are assigned
    assert.equal(
      (await reqJson('/api/dashboard/widgets', { headers: { Authorization: `Bearer ${floorToken}` } })).status,
      200
    );
    // Roles menu is NOT assigned, so navigation tree excludes roles_permissions despite roles.view permission
    const navRes = await reqJson('/api/navigation/menu', {
      headers: { Authorization: `Bearer ${floorToken}` },
    });
    assert.equal(navRes.status, 200, JSON.stringify(navRes.body));
    const navKeys = collectMenuKeys(navRes.body.data || []);
    assert.equal(navKeys.has('dashboard'), true);
    assert.equal(navKeys.has('roles_permissions'), false);
    assert.equal(navKeys.has('users_employees'), false);

    // Direct route guard blocks unassigned routes
    assert.equal(
      isRouteAuthorizedForPermissions(
        '/roles',
        (codes) => codes.some((c) => ['dashboard.view', 'roles.view'].includes(c)),
        { assignedMenuKeys: ['dashboard', 'departments'], hasActiveRole: true, isSuperAdmin: false }
      ),
      false
    );
    assert.equal(
      isRouteAuthorizedForPermissions(
        '/dashboard',
        (codes) => codes.some((c) => ['dashboard.view', 'roles.view'].includes(c)),
        { assignedMenuKeys: ['dashboard', 'departments'], hasActiveRole: true, isSuperAdmin: false }
      ),
      true
    );
  });

  test('5. Super Admin can edit role details, optionally set & clear Role Type, and remove menus', async () => {
    const typesRes = await reqJson('/api/roles/types', {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(typesRes.status, 200);
    const validRoleType = (typesRes.body.data || [])[0] || '';
    assert.ok(validRoleType, 'Expected at least one role type option in /api/roles/types');

    const updateWithType = await reqJson(`/api/roles/${createdRoleId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Floor Checker Updated',
        role_type: validRoleType,
        description: 'Updated description',
        is_active: true,
        menus: ['departments', 'removed_fake_menu'],
      },
    });
    assert.equal(updateWithType.status, 200, JSON.stringify(updateWithType.body));
    assert.equal(updateWithType.body.data.name, 'Floor Checker Updated');
    assert.equal(updateWithType.body.data.role_type, validRoleType);
    assert.deepEqual(updateWithType.body.data.menus, ['departments']);
    // Existing action permissions remain intact when editing menus only
    assert.deepEqual(updateWithType.body.data.permissions.sort(), ['dashboard.view', 'roles.view']);

    const clearType = await reqJson(`/api/roles/${createdRoleId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        role_type: '',
      },
    });
    assert.equal(clearType.status, 200, JSON.stringify(clearType.body));
    assert.equal(clearType.body.data.role_type, null);
  });

  test('6. Non-super-admin cannot modify menus/permissions/status of their own assigned role', async () => {
    const editorRoleRes = await reqJson('/api/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Role Editor Limited',
        is_active: true,
        menus: ['roles_permissions'],
        permissions: ['roles.view', 'roles.edit', 'permissions.assign'],
      },
    });
    assert.equal(editorRoleRes.status, 201);
    const editorRole = editorRoleRes.body.data;

    const editorUser = store.createUser({
      first_name: 'Self',
      last_name: 'Editor',
      email: `self_editor_${Date.now()}@nexora.test`,
      username: `self_editor_${Date.now()}`,
      department: 'IT',
      role: editorRole.code,
      roles: [editorRole.code],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    const editorToken = await issueTokenForUser(editorUser, editorRole.code);

    const selfEditRole = await reqJson(`/api/roles/${editorRole.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${editorToken}` },
      body: { menus: ['dashboard', 'users_employees'] },
    });
    assert.equal(selfEditRole.status, 403);

    const selfEditPerms = await reqJson(`/api/roles/${editorRole.code}/permissions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${editorToken}` },
      body: { permissions: ['*'] },
    });
    assert.equal(selfEditPerms.status, 403);

    const selfEditMenus = await reqJson(`/api/roles/${editorRole.id}/menus`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${editorToken}` },
      body: { menus: ['dashboard'] },
    });
    assert.equal(selfEditMenus.status, 403);
  });

  test('7. Existing roles remain intact after role creation and edits', () => {
    const allRoles = store.getRoles();
    assert.ok(allRoles.length >= existingRoleCount + 2);
    assert.ok(allRoles.some(r => r.code === 'super_admin' && r.is_active));
  });
});
