/**
 * NEXORA ERP — Department Management: Automatic Code (DPT-0 + ID),
 * Contact Details (Email Address & Mobile No.), Immutability, Non-Reuse & RBAC Tests
 */

import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-dept-auto-'));
const tmpStateFile = path.join(tmpRoot, 'security_state.json');

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.ENABLE_EMAIL_NOTIFICATIONS = 'false';
process.env.SUPER_ADMIN_ENABLED = 'false';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_department_tests_2026';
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
  return `10.92.${Math.floor(ipCounter / 250) + 1}.${(ipCounter % 250) + 1}`;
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

describe('NEXORA Department Management — Auto Code, Contacts & RBAC', async () => {
  const { reloadSecurityConfig } = await import('../server/security/config');
  reloadSecurityConfig();
  const { securityStore } = await import('../server/security/securityStore');
  securityStore.setStatePathForTests(tmpStateFile);
  const { securityMonitor } = await import('../server/security/securityMonitor');
  const { authService } = await import('../server/authService');
  const { store, formatDepartmentCode } = await import('../server/store');
  const { app } = await import('../server');

  let superToken = '';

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
      device_id: `dev-dept-${u.id}-${jti.slice(0, 6)}`,
      device_name: 'DeptTest',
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

    const adminHash = await authService.hashPassword('SuperAdmin@Dept2026!');
    const superUser = store.createUser({
      first_name: 'Dept',
      last_name: 'Admin',
      email: `super_dept_${Date.now()}@nexora.test`,
      username: `super_dept_${Date.now()}`,
      role: 'super_admin',
      roles: ['super_admin'],
      password_hash: adminHash,
      password_history: [adminHash],
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    superToken = await issueTokenForUser(superUser, 'super_admin');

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

  test('1. formatDepartmentCode matches exact DPT-0 + DepartmentID specification', () => {
    assert.equal(formatDepartmentCode(1), 'DPT-01');
    assert.equal(formatDepartmentCode(2), 'DPT-02');
    assert.equal(formatDepartmentCode(3), 'DPT-03');
    assert.equal(formatDepartmentCode(10), 'DPT-010');
    assert.equal(formatDepartmentCode(25), 'DPT-025');
  });

  test('2. Create, validate contacts, ignore manual code, keep code immutable on edit, and never reuse deleted ID/code', async () => {
    // Reject invalid email
    const badEmail = await reqJson('/api/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { name: 'Bad Email Unit', email: 'not-an-email' },
    });
    assert.equal(badEmail.status, 400);

    // Reject invalid mobile number (too short, or stray '+' characters)
    for (const badMob of ['123', '123+456789', '+++919876543210']) {
      const badMobile = await reqJson('/api/departments', {
        method: 'POST',
        headers: { Authorization: `Bearer ${superToken}` },
        body: { name: 'Bad Mobile Unit', mobile_no: badMob },
      });
      assert.equal(badMobile.status, 400, `Expected 400 for mobile "${badMob}"`);
    }

    // Reject non-numeric department ID on GET
    const badIdRes = await reqJson('/api/departments/not-a-number', {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(badIdRes.status, 400);

    // Create with attempted manual code override -> must be ignored
    const createRes = await reqJson('/api/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Stitching Line Alpha',
        code: 'MANUAL-HACK',
        description: 'Primary plush stitching line',
        email: '  STITCHING@FunZoo.test ',
        mobile_no: ' +91 98765 43210 ',
        status: 'active',
      },
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    assert.equal(createRes.body.message, 'Department created successfully!');
    const created = createRes.body.data;
    assert.equal(created.code, `DPT-0${created.id}`);
    assert.notEqual(created.code, 'MANUAL-HACK');
    assert.equal(created.email, 'stitching@funzoo.test');
    assert.equal(created.mobile_no, '+91 98765 43210');
    assert.equal(created.is_active, true);

    // Duplicate name rejected
    const dupRes = await reqJson('/api/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { name: 'stitching line alpha' },
    });
    assert.equal(dupRes.status, 409);

    // Edit department with attempted code change -> code remains immutable
    const editRes = await reqJson(`/api/departments/${created.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Stitching Line Alpha Updated',
        code: 'TAMPER-99',
        description: 'Updated scope',
        email: 'alpha.stitch@funzoo.test',
        mobile_no: '+44 7700 900123',
      },
    });
    assert.equal(editRes.status, 200, JSON.stringify(editRes.body));
    assert.equal(editRes.body.data.code, created.code);
    assert.equal(editRes.body.data.name, 'Stitching Line Alpha Updated');
    assert.equal(editRes.body.data.email, 'alpha.stitch@funzoo.test');
    assert.equal(editRes.body.data.mobile_no, '+44 7700 900123');

    // Delete department -> next created department MUST NOT reuse its ID or code
    const delRes = await reqJson(`/api/departments/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(delRes.status, 200, JSON.stringify(delRes.body));

    const nextRes = await reqJson('/api/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { name: 'Packing & Dispatch Beta' },
    });
    assert.equal(nextRes.status, 201, JSON.stringify(nextRes.body));
    assert.ok(nextRes.body.data.id > created.id, `Expected ID > ${created.id}, got ${nextRes.body.data.id}`);
    assert.equal(nextRes.body.data.code, `DPT-0${nextRes.body.data.id}`);
    assert.notEqual(nextRes.body.data.code, created.code);
  });

  test('3. Legacy department codes are preserved, missing codes backfill safely, and code collisions advance ID', () => {
    const rawData = (store as any).data;
    const legacyExisting = {
      id: 901,
      code: 'ENG_LEGACY',
      name: 'Legacy Engineering 901',
      description: 'Existing record',
      status: 'active' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const missingCode = {
      id: 902,
      code: '',
      name: 'Missing Code Unit 902',
      description: 'Needs backfill',
      status: 'active' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    // Simulate a legacy manual code matching the next sequential ID (904)
    const manualCollision = {
      id: 903,
      code: 'DPT-0904',
      name: 'Manual Collision Unit 903',
      description: 'Legacy manual code',
      status: 'active' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    rawData.departments.push(legacyExisting, missingCode, manualCollision);
    (store as any).normalizeData();

    assert.equal(store.getDepartmentById(901)?.code, 'ENG_LEGACY');
    assert.equal(store.getDepartmentById(902)?.code, 'DPT-0902');

    // Editing legacy record must NOT alter its existing code
    const updatedLegacy = store.updateDepartment(901, { name: 'Legacy Engineering Renamed', code: 'DPT-0901' } as any);
    assert.equal(updatedLegacy?.code, 'ENG_LEGACY');

    // Creating a new department skips 904 because DPT-0904 is already taken -> gets 905 / DPT-0905
    const fresh = store.createDepartment({ name: 'Collision Safe Unit' });
    assert.equal(fresh.id, 905);
    assert.equal(fresh.code, 'DPT-0905');
  });

  test('4. Search, status filters, and delete safeguard for assigned users', async () => {
    const createRes = await reqJson('/api/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Embroidery Finishing',
        email: 'embroidery@funzoo.test',
        mobile_no: '+91 90000 11223',
      },
    });
    assert.equal(createRes.status, 201);
    const dept = createRes.body.data;

    // Search by code, name, and email
    const byCode = await reqJson(`/api/departments?search=${encodeURIComponent(dept.code)}`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(byCode.status, 200);
    assert.equal(byCode.body.data.length, 1);
    assert.equal(byCode.body.data[0].id, dept.id);

    const byEmail = await reqJson('/api/departments?search=embroidery@funzoo.test', {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(byEmail.body.data.some((d: any) => d.id === dept.id), true);

    // Disable & verify inactive filter
    const disRes = await reqJson(`/api/departments/${dept.id}/status`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { status: 'disabled' },
    });
    assert.equal(disRes.status, 200);
    assert.equal(disRes.body.data.status, 'disabled');
    assert.equal(disRes.body.data.is_active, false);

    const inactiveList = await reqJson('/api/departments?status=inactive', {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(inactiveList.body.data.some((d: any) => d.id === dept.id), true);

    const activeList = await reqJson('/api/departments?status=active', {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(activeList.body.data.some((d: any) => d.id === dept.id), false);

    // Assign user -> deletion must be blocked
    store.createUser({
      first_name: 'Assigned',
      last_name: 'Worker',
      email: `assigned_${Date.now()}@nexora.test`,
      username: `assigned_${Date.now()}`,
      department: 'Embroidery Finishing',
      role: '',
      roles: [],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);

    const blockedDel = await reqJson(`/api/departments/${dept.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(blockedDel.status, 400);
    assert.ok(store.getDepartmentById(dept.id));

    // Assign a second user referencing the department by CODE -> employee count queried by NAME includes both
    store.createUser({
      first_name: 'CodeRef',
      last_name: 'Worker',
      email: `coderef_${Date.now()}@nexora.test`,
      username: `coderef_${Date.now()}`,
      department: dept.code,
      role: '',
      roles: [],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    const singleRes = await reqJson(`/api/departments/${dept.id}`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(singleRes.status, 200);
    assert.equal(singleRes.body.data.employee_count, 2);
  });

  test('5. Granular permissions, separate enable/disable guard, departments.update catalog entry & unauthorized denial', async () => {
    // Verify all 6 required department permissions exist in catalog
    const catalogCodes = new Set(store.getPermissions().map((p) => p.code));
    for (const code of [
      'departments.view',
      'departments.create',
      'departments.edit',
      'departments.update',
      'departments.disable',
      'departments.delete',
    ]) {
      assert.ok(catalogCodes.has(code), `Missing catalog permission: ${code}`);
    }

    // Unauthenticated blocked
    const unauth = await reqJson('/api/departments');
    assert.equal(unauth.status, 401);

    // Create zero-permission base role (e.g., stitching_supervisor) -> gets NO automatic department perms
    if (!store.getRoleByCode('stitching_supervisor')) {
      store.createRole({ name: 'Stitching Supervisor', code: 'stitching_supervisor', description: 'Zero default perms', is_active: true } as any, []);
    }
    const viewer = store.createUser({
      first_name: 'View',
      last_name: 'Only',
      email: `viewer_dept_${Date.now()}@nexora.test`,
      username: `viewer_dept_${Date.now()}`,
      role: 'stitching_supervisor',
      roles: ['stitching_supervisor'],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    const viewerTok = await issueTokenForUser(viewer, 'stitching_supervisor');

    // No permissions yet -> 403 even on list
    assert.equal((await reqJson('/api/departments', { headers: { Authorization: `Bearer ${viewerTok}` } })).status, 403);

    // Grant departments.view only -> can list, cannot create/edit/toggle/delete
    await reqJson(`/api/users/${viewer.id}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        roles: ['stitching_supervisor'],
        permission_overrides: [{ permission_code: 'departments.view', effect: 'allow' }],
      },
    });
    assert.equal((await reqJson('/api/departments', { headers: { Authorization: `Bearer ${viewerTok}` } })).status, 200);
    assert.equal(
      (
        await reqJson('/api/departments', {
          method: 'POST',
          headers: { Authorization: `Bearer ${viewerTok}` },
          body: { name: 'Should Fail' },
        })
      ).status,
      403
    );

    // Grant departments.create + departments.update (without departments.disable)
    await reqJson(`/api/users/${viewer.id}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        roles: ['stitching_supervisor'],
        permission_overrides: [
          { permission_code: 'departments.view', effect: 'allow' },
          { permission_code: 'departments.create', effect: 'allow' },
          { permission_code: 'departments.update', effect: 'allow' },
        ],
      },
    });

    // Cannot create disabled without departments.disable
    const disCreate = await reqJson('/api/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${viewerTok}` },
      body: { name: 'Disabled Attempt', status: 'disabled' },
    });
    assert.equal(disCreate.status, 403);

    // Can create active
    const okCreate = await reqJson('/api/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${viewerTok}` },
      body: { name: 'Permitted Unit' },
    });
    assert.equal(okCreate.status, 201);
    const pid = okCreate.body.data.id;

    // Can update name/contact with departments.update
    const okUpdate = await reqJson(`/api/departments/${pid}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${viewerTok}` },
      body: { name: 'Permitted Unit Renamed', email: 'perm@funzoo.test' },
    });
    assert.equal(okUpdate.status, 200);

    // Cannot change status via PUT without departments.disable
    const blockedStatusPut = await reqJson(`/api/departments/${pid}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${viewerTok}` },
      body: { status: 'disabled' },
    });
    assert.equal(blockedStatusPut.status, 403);

    // Cannot toggle status endpoint without departments.disable
    const blockedToggle = await reqJson(`/api/departments/${pid}/status`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${viewerTok}` },
      body: { status: 'disabled' },
    });
    assert.equal(blockedToggle.status, 403);

    // Cannot delete without departments.delete
    const blockedDel = await reqJson(`/api/departments/${pid}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${viewerTok}` },
    });
    assert.equal(blockedDel.status, 403);
  });

  test('6. UI markup preserves vertical Email/Mobile order, read-only code, and zero technical jargon', () => {
    const wizardSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'components', 'DepartmentWizardModal.tsx'), 'utf8');
    const detailsSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'components', 'DepartmentDetailsModal.tsx'), 'utf8');
    const pageSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'pages', 'DepartmentsManagementPage.tsx'), 'utf8');

    const emailIdx = wizardSrc.indexOf('id="dept-email-input"');
    const mobileIdx = wizardSrc.indexOf('id="dept-mobile-input"');
    assert.ok(emailIdx > 0 && mobileIdx > emailIdx, 'Mobile No. must appear immediately after Email Address');
    const between = wizardSrc.slice(emailIdx, mobileIdx);
    assert.ok(!between.includes('grid-cols-2'), 'Email Address and Mobile No. must not be placed side by side');
    assert.ok(wizardSrc.includes('flex flex-col space-y-5'), 'Contact fields container must stack vertically');
    assert.ok(wizardSrc.includes('readOnly'), 'Department Code input must be readOnly');
    assert.ok(wizardSrc.includes('Department created successfully!'), 'Exact success message must be present');
    assert.equal(
      wizardSrc.split('Department created successfully!').length - 1,
      1,
      'Success heading should appear once (not duplicated in modal header and body)'
    );

    const s1Idx = wizardSrc.indexOf('Section 1 – Department Information');
    const s2Idx = wizardSrc.indexOf('Section 2 – Contact Information');
    const s3Idx = wizardSrc.indexOf('Section 3 – Additional Information');
    assert.ok(s1Idx > 0 && s2Idx > s1Idx && s3Idx > s2Idx, 'Wizard sections must appear strictly in 1 -> 2 -> 3 order');

    for (const [label, src] of [
      ['DepartmentWizardModal', wizardSrc],
      ['DepartmentDetailsModal', detailsSrc],
      ['DepartmentsManagementPage', pageSrc],
    ] as const) {
      assert.ok(!/\bPostgreSQL\b|\bRBAC\b|\/administration\/departments|HTTP 403/i.test(src), `${label} must not expose technical jargon`);
    }
  });

  test('7. PG reconciliation preserves codes & advances sequence high-water mark; migration 018 is forward-only', async () => {
    const { NEXORA_MIGRATIONS } = await import('../server/migrations/migrations');
    const m018 = NEXORA_MIGRATIONS.find((m) => m.version === '018_department_contact_details_and_auto_codes');
    assert.ok(m018, 'Migration 018 must exist');
    const sql = m018!.statements.join('\n');
    assert.ok(sql.includes('IF max_id > effective_cur THEN'), 'Migration 018 must only advance sequence forward');
    assert.ok(sql.includes('pg_get_serial_sequence'), 'Migration 018 must inspect serial sequence');

    const rawData = (store as any).data;
    rawData.departments.push({
      id: 1201,
      code: 'KEEP_ME',
      name: 'Keep Code Dept',
      description: '',
      email: '',
      mobile_no: '',
      status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    rawData.department_id_seq = 1201;

    const mockPool = {
      query: async (text: string) => {
        if (text.includes('pg_get_serial_sequence')) {
          return { rows: [{ seq_name: 'public.departments_id_seq' }] };
        }
        if (text.includes('departments_id_seq')) {
          return { rows: [{ last_value: '1250', is_called: true }] };
        }
        if (text.includes('SELECT * FROM departments')) {
          return {
            rows: [
              {
                id: 1201,
                code: 'DPT-01201',
                name: 'Keep Code Dept',
                description: 'Filled from PG',
                email: 'keep@funzoo.test',
                mobile_no: '+91 98111 22233',
                status: 'active',
                is_active: true,
              },
              {
                id: 1202,
                code: 'DPT-01202',
                name: 'Imported From PG',
                description: 'Relational only row',
                email: 'pg@funzoo.test',
                mobile_no: '+91 98222 33344',
                status: 'disabled',
                is_active: false,
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    await (store as any).reconcileDepartmentsFromRelationalPg(mockPool);
    const kept = store.getDepartmentById(1201);
    assert.equal(kept?.code, 'KEEP_ME', 'Existing non-empty code must not be overwritten');
    assert.equal(kept?.email, 'keep@funzoo.test', 'Blank email should be filled from PG');
    assert.equal(kept?.mobile_no, '+91 98111 22233', 'Blank mobile should be filled from PG');

    const imported = store.getDepartmentById(1202);
    assert.equal(imported?.code, 'DPT-01202');
    assert.equal(imported?.status, 'disabled');
    assert.equal(imported?.is_active, false);

    assert.equal(store.getDepartmentIdHighWater(), 1250, 'High-water mark must advance to PG sequence last_value');
    const nextCreated = store.createDepartment({ name: 'Post Reconcile Dept' });
    assert.equal(nextCreated.id, 1251);
    assert.equal(nextCreated.code, 'DPT-01251');
  });
});
