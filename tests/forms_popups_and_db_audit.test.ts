/**
 * NEXORA ERP — Form Validation, Reports-To Selector, Enable/Disable Permissions,
 * Migration 019 (113-table schema), and Popup/Confirmation/Alert Static Contract Tests
 */

import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-forms-popups-'));
const tmpStateFile = path.join(tmpRoot, 'security_state.json');

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.ENABLE_EMAIL_NOTIFICATIONS = 'false';
process.env.SUPER_ADMIN_ENABLED = 'false';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_forms_popups_2026';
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
  return `10.95.${Math.floor(ipCounter / 250) + 1}.${(ipCounter % 250) + 1}`;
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

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'src' && path.basename(dir) === 'frontend') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx|js|jsx)$/.test(ent.name)) out.push(full);
  }
  return out;
}

describe('NEXORA Form Validation, Reports-To, Enable/Disable RBAC, Migration 019 & Popup Contracts', async () => {
  const { reloadSecurityConfig } = await import('../server/security/config');
  reloadSecurityConfig();
  const { securityStore } = await import('../server/security/securityStore');
  securityStore.setStatePathForTests(tmpStateFile);
  const { securityMonitor } = await import('../server/security/securityMonitor');
  const { authService } = await import('../server/authService');
  const { store } = await import('../server/store');
  const { emailService } = await import('../server/emailService');
  const { NEXORA_MIGRATIONS } = await import('../server/migrations/migrations');
  const { extractExpectedSchemaFromMigrations } = await import('../server/migrations/dbDiagnostics');
  const { app } = await import('../server');

  let superUser: any;
  let superToken = '';
  let unprivToken = '';
  let managerUser: any;
  let createdUserId = 0;
  let createdRoleId = 0;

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
      device_name: 'FormsTest',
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
    if (fs.existsSync(liveStorePath)) {
      originalStoreBackup = fs.readFileSync(liveStorePath, 'utf8');
    }

    // Ensure no real SMTP calls can happen
    (emailService as any).transporter = null;
    (emailService as any).activeConfig = null;

    const adminHash = await authService.hashPassword('SuperAdmin@Forms2026!');
    superUser = store.createUser({
      first_name: 'Forms',
      last_name: 'Admin',
      email: `super_forms_${Date.now()}@nexora.test`,
      username: `super_forms_${Date.now()}`,
      role: 'super_admin',
      roles: ['super_admin'],
      department: 'Production',
      role_type: 'System Administrator',
      password_hash: adminHash,
      password_history: [adminHash],
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    superToken = await issueTokenForUser(superUser, 'super_admin');

    const unprivUser = store.createUser({
      first_name: 'No',
      last_name: 'Access',
      email: `unpriv_forms_${Date.now()}@nexora.test`,
      username: `unpriv_forms_${Date.now()}`,
      role: '',
      roles: [],
      department: 'Production',
      role_type: 'Department Supervisor',
      password_hash: adminHash,
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    unprivToken = await issueTokenForUser(unprivUser, '');

    if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'production')) {
      store.createDepartment({ name: 'Production', status: 'active' }, { skipPgSync: true });
    }
    if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'stitching')) {
      store.createDepartment({ name: 'Stitching', status: 'active' }, { skipPgSync: true });
    }
    if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'archived dept')) {
      store.createDepartment({ name: 'Archived Dept', status: 'disabled' }, { skipPgSync: true });
    }

    managerUser = store.createUser({
      first_name: 'Priya',
      last_name: 'Menon',
      email: `priya.menon.${Date.now()}@nexora.test`,
      username: `priya_mgr_${Date.now()}`,
      role: 'super_admin',
      roles: ['super_admin'],
      department: 'Production',
      role_type: 'Department Supervisor',
      password_hash: adminHash,
      password_history: [adminHash],
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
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
      fs.writeFileSync(liveStorePath, originalStoreBackup, 'utf8');
      store.reloadFromDisk();
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  test('1. POST /api/users rejects blank, unknown, and inactive department & blank/unknown role_type', async () => {
    const email = `val_blank_${Date.now()}@nexora.test`;

    const blankRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Test', last_name: 'Blank', email },
    });
    assert.equal(blankRes.status, 400);
    const blankFields = (blankRes.body.errors || []).map((e: any) => e.field);
    assert.ok(blankFields.includes('department'));
    assert.ok(blankFields.includes('role_type'));

    const unknownRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Test', last_name: 'Unknown', email, department: 'NoSuchDept', role_type: 'FakeRoleType' },
    });
    assert.equal(unknownRes.status, 400);
    const unknownFields = (unknownRes.body.errors || []).map((e: any) => e.field);
    assert.ok(unknownFields.includes('department'));
    assert.ok(unknownFields.includes('role_type'));

    const inactiveRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Test', last_name: 'Inactive', email, department: 'Archived Dept', role_type: 'System Administrator' },
    });
    assert.equal(inactiveRes.status, 400);
    assert.ok((inactiveRes.body.errors || []).some((e: any) => e.field === 'department'));
  });

  test('2. POST /api/users accepts valid department, role_type & optional reports_to_user_id and enriches summary', async () => {
    const email = `valid_user_${Date.now()}@nexora.test`;
    const res = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        first_name: 'Rohan',
        last_name: 'Verma',
        email,
        department: 'Stitching',
        role_type: 'Department Supervisor',
        reports_to_user_id: managerUser.id,
        roles: [],
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    createdUserId = res.body.data.id;
    assert.equal(res.body.data.department, 'Stitching');
    assert.equal(res.body.data.role_type, 'Department Supervisor');
    assert.equal(res.body.data.reports_to_user_id, managerUser.id);
    assert.equal(res.body.data.reports_to_name, 'Priya Menon');
    assert.equal(res.body.data.reports_to_email, managerUser.email);
    assert.equal(res.body.data.reports_to_department, 'Production');

    // Without reports_to_user_id (optional)
    const optRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        first_name: 'Optional',
        last_name: 'Manager',
        email: `opt_user_${Date.now()}@nexora.test`,
        department: 'Production',
        role_type: 'System Administrator',
        roles: [],
      },
    });
    assert.equal(optRes.status, 201, JSON.stringify(optRes.body));
    assert.equal(optRes.body.data.reports_to_user_id ?? null, null);
  });

  test('3. PUT /api/users/:id blocks blank department/role_type, self-reporting & unknown user ID, and allows clearing reports_to', async () => {
    assert.ok(createdUserId > 0);

    const blankDept = await reqJson(`/api/users/${createdUserId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Rohan', last_name: 'Verma', department: '', role_type: 'Department Supervisor' },
    });
    assert.equal(blankDept.status, 400);

    const selfReport = await reqJson(`/api/users/${createdUserId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        first_name: 'Rohan',
        last_name: 'Verma',
        department: 'Stitching',
        role_type: 'Department Supervisor',
        reports_to_user_id: createdUserId,
      },
    });
    assert.equal(selfReport.status, 400);

    const missingReport = await reqJson(`/api/users/${createdUserId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        first_name: 'Rohan',
        last_name: 'Verma',
        department: 'Stitching',
        role_type: 'Department Supervisor',
        reports_to_user_id: 9999999,
      },
    });
    assert.equal(missingReport.status, 400);

    const clearRes = await reqJson(`/api/users/${createdUserId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        first_name: 'Rohan',
        last_name: 'Verma',
        department: 'Stitching',
        role_type: 'Department Supervisor',
        reports_to_user_id: null,
      },
    });
    assert.equal(clearRes.status, 200, JSON.stringify(clearRes.body));
    assert.equal(clearRes.body.data.reports_to_user_id ?? null, null);
    assert.equal(clearRes.body.data.reports_to_name ?? null, null);
  });

  test('4. POST/PUT /api/roles validate name/role_type when supplied and save/mirror reports_to_user_id', async () => {
    const invalidRole = await reqJson('/api/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { name: '', code: `bad_role_${Date.now()}`, role_type: 'NonExistentRoleType' },
    });
    assert.equal(invalidRole.status, 400);

    const roleCode = `line_lead_${Date.now()}`;
    const createRes = await reqJson('/api/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Line Lead',
        code: roleCode,
        department: 'Stitching',
        role_type: 'Department Supervisor',
        reports_to_user_id: managerUser.id,
        description: 'Leads line operations',
        permissions: [],
        is_active: true,
      },
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    createdRoleId = createRes.body.data.id;
    assert.equal(createRes.body.data.reports_to_user_id, managerUser.id);
    assert.equal(createRes.body.data.reports_to_name, 'Priya Menon');
    assert.equal(createRes.body.data.reports_to, 'Priya Menon');

    const clearRoleRes = await reqJson(`/api/roles/${createdRoleId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Line Lead',
        department: 'Production',
        role_type: 'System Administrator',
        reports_to_user_id: null,
        reports_to: '',
        description: 'Updated',
      },
    });
    assert.equal(clearRoleRes.status, 200, JSON.stringify(clearRoleRes.body));
    assert.equal(clearRoleRes.body.data.reports_to_user_id ?? null, null);
    assert.equal(clearRoleRes.body.data.department, 'Production');
  });

  test('5. GET /api/users/reporting-options and GET /api/roles/types enforce auth, RBAC, search/exclude & omit secrets', async () => {
    assert.equal((await reqJson('/api/users/reporting-options')).status, 401);
    assert.equal((await reqJson('/api/users/reporting-options', { headers: { Authorization: `Bearer ${unprivToken}` } })).status, 403);
    assert.equal((await reqJson('/api/roles/types')).status, 401);
    assert.equal((await reqJson('/api/roles/types', { headers: { Authorization: `Bearer ${unprivToken}` } })).status, 403);

    const optRes = await reqJson(`/api/users/reporting-options?search=Priya&exclude_id=${superUser.id}`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(optRes.status, 200);
    const list: any[] = optRes.body.data || [];
    assert.ok(list.some((u) => u.id === managerUser.id));
    assert.ok(!list.some((u) => u.id === superUser.id));
    for (const u of list) {
      assert.equal('password_hash' in u, false);
      assert.equal('password_history' in u, false);
    }

    const typesRes = await reqJson('/api/roles/types', {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(typesRes.status, 200);
    assert.ok(Array.isArray(typesRes.body.data));
    assert.ok(typesRes.body.data.includes('System Administrator'));
    assert.ok(typesRes.body.data.includes('Department Supervisor'));
  });

  test('6. PUT /api/users/:id/status strips secrets and enforces separate users.disable vs users.enable with explicit-deny respect', async () => {
    assert.ok(createdUserId > 0);
    store.updateUser(createdUserId, { is_active: true, is_verified: true, account_status: 'active' } as any);

    const roleCode = `status_mgr_${Date.now()}`;
    store.createRole(
      { code: roleCode, name: 'Status Manager', description: 'Test', is_system: false, is_active: true },
      ['users.view', 'users.disable']
    );
    const actor = store.createUser({
      first_name: 'Status',
      last_name: 'Actor',
      email: `status_actor_${Date.now()}@nexora.test`,
      username: `status_actor_${Date.now()}`,
      role: roleCode,
      roles: [roleCode],
      department: 'Production',
      role_type: 'Department Supervisor',
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    const actorToken = await issueTokenForUser(actor, roleCode);

    // Disable succeeds and strips password fields
    const disRes = await reqJson(`/api/users/${createdUserId}/status`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${actorToken}` },
      body: { is_active: false },
    });
    assert.equal(disRes.status, 200, JSON.stringify(disRes.body));
    assert.equal('password_hash' in (disRes.body.data || {}), false);
    assert.equal('password_history' in (disRes.body.data || {}), false);

    // Backward compatibility: users.disable also allows re-enable when users.enable is NOT explicitly denied
    const enCompat = await reqJson(`/api/users/${createdUserId}/status`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${actorToken}` },
      body: { is_active: true },
    });
    assert.equal(enCompat.status, 200, JSON.stringify(enCompat.body));

    // Explicitly deny users.enable -> disable still allowed, enable blocked with 403
    store.data.user_permissions.push({
      id: Date.now(),
      user_id: actor.id,
      permission_code: 'users.enable',
      effect: 'deny',
      created_at: new Date().toISOString(),
    } as any);

    const disAgain = await reqJson(`/api/users/${createdUserId}/status`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${actorToken}` },
      body: { is_active: false },
    });
    assert.equal(disAgain.status, 200);

    const enDenied = await reqJson(`/api/users/${createdUserId}/status`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${actorToken}` },
      body: { is_active: true },
    });
    assert.equal(enDenied.status, 403, JSON.stringify(enDenied.body));
  });

  test('7. Migration 019 is present, idempotent, and expected schema table count remains 113', () => {
    const m019 = NEXORA_MIGRATIONS.find((m) => m.version === '019_form_fields_role_type_and_reports_to');
    assert.ok(m019, 'Migration 019 must exist');
    const sqlText = Array.isArray((m019 as any).sql) ? (m019 as any).sql.join('\n') : String((m019 as any).sql || (m019 as any).statements?.join('\n') || '');
    assert.ok(/ADD COLUMN IF NOT EXISTS role_type/i.test(sqlText));
    assert.ok(/ADD COLUMN IF NOT EXISTS reports_to_user_id/i.test(sqlText));
    assert.ok(/CREATE INDEX IF NOT EXISTS idx_users_reports_to_user_id/i.test(sqlText));
    assert.ok(/CREATE INDEX IF NOT EXISTS idx_roles_reports_to_user_id/i.test(sqlText));
    assert.equal(/\bDROP\s+TABLE\b/i.test(sqlText), false, 'Migration 019 must not drop any tables');

    const schema = extractExpectedSchemaFromMigrations(NEXORA_MIGRATIONS);
    const nonMetaTables = Array.from(schema.tables.keys()).filter((t) => t !== 'for');
    // 116 migration tables (including 3 Phase 4 tables in Migration 022 + 1 Phase 6 table in Migration 023) + nexora_schema_migrations = 117
    const withTracker = new Set([...nonMetaTables, 'nexora_schema_migrations']);
    assert.equal(withTracker.size, 117, `Expected 117 tables, got ${withTracker.size}`);
  });

  test('8. Frontend static contracts: zero raw browser dialogs, centered modals with max-h, exact labels, centered alerts & dedup', () => {
    const files = walkFiles(path.resolve(process.cwd(), 'frontend')).concat([
      path.resolve(process.cwd(), 'src', 'App.tsx'),
    ]);

    const rawDialogs: string[] = [];
    const missingMaxH: string[] = [];

    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (/\bwindow\.(confirm|alert|prompt)\s*\(/.test(line)) {
          rawDialogs.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
        }
        if (/(?<![\w.])(alert|prompt)\s*\(/.test(line) && !/function\s+(alert|prompt)/.test(line)) {
          rawDialogs.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
        }
        if (
          /(?<![\w.])confirm\s*\(/.test(line) &&
          !/await\s+confirm\s*\(/.test(line) &&
          !/confirm:\s*\(/.test(line) &&
          !/const\s+confirm\s*=/.test(line)
        ) {
          rawDialogs.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
        }

        if (f.endsWith('.tsx') && /fixed\s+inset-0/.test(line)) {
          const ov = lines.slice(i, i + 4).join(' ');
          if (
            !/md:hidden|lg:hidden|pointer-events-none|justify-end|items-stretch|data-scroll-lock-ignore|aria-hidden="true"/.test(ov) &&
            !/Modal\.tsx|NotificationBanner\.tsx|ConfirmDialogContext\.tsx/.test(f)
          ) {
            const win = lines.slice(i, i + 16).join('\n');
            if (!/max-h-/.test(win)) {
              missingMaxH.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
            }
          }
        }
      });
    }

    assert.deepEqual(rawDialogs, [], `Found raw browser dialogs: ${rawDialogs.join(', ')}`);
    assert.deepEqual(missingMaxH, [], `Found modals missing max-h-: ${missingMaxH.join(', ')}`);

    const deptSel = fs.readFileSync(path.resolve(process.cwd(), 'frontend/components/DepartmentSelect.tsx'), 'utf8');
    const roleTypeSel = fs.readFileSync(path.resolve(process.cwd(), 'frontend/components/RoleTypeSelect.tsx'), 'utf8');
    const reportsToSel = fs.readFileSync(path.resolve(process.cwd(), 'frontend/components/UserReportsToSelect.tsx'), 'utf8');
    const usersPage = fs.readFileSync(path.resolve(process.cwd(), 'frontend/pages/UsersDirectoryPage.tsx'), 'utf8');
    const banner = fs.readFileSync(path.resolve(process.cwd(), 'frontend/components/NotificationBanner.tsx'), 'utf8');
    const authCtx = fs.readFileSync(path.resolve(process.cwd(), 'frontend/context/AuthContext.tsx'), 'utf8');

    assert.ok(deptSel.includes('Select Department'));
    assert.ok(roleTypeSel.includes('Select Role Type'));
    assert.ok(reportsToSel.includes('Select Reporting Person (Optional)'));
    assert.ok(usersPage.includes('Yes, Disable'));
    assert.ok(usersPage.includes('Yes, Delete'));
    assert.ok(/fixed\s+inset-0/.test(banner) && /items-center\s+justify-center/.test(banner));
    assert.ok(authCtx.includes('recentNotificationsRef'));
  });
});
