import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getAllMenuCatalogEntries,
  isRouteAuthorizedForPermissions,
} from '../shared/rbacNavigation';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-activation-24h-'));
process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.ENABLE_EMAIL_NOTIFICATIONS = 'false';
process.env.SUPER_ADMIN_ENABLED = 'false';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_activation_24h_2026';
process.env.JWT_ISSUER = 'nexora';
process.env.JWT_AUDIENCE = 'nexora-application';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.AUDIT_SIGNING_KEY = crypto.randomBytes(32).toString('hex');
process.env.API_RATE_LIMIT_MAX = '2000';
process.env.AUTH_RATE_LIMIT_MAX = '1000';

const STORE_FILE = path.resolve(process.cwd(), 'database', 'nexora_store.json');

let server: http.Server;
let baseUrl: string;
let originalStoreSnapshot: string | null = null;
let adminToken = '';
let storeMod: typeof import('../server/store')['store'];
let authServiceMod: typeof import('../server/authService')['authService'];
let emailServiceMod: typeof import('../server/emailService')['emailService'];
let resolveConfiguredAppUrlFn: typeof import('../server/emailService')['resolveConfiguredAppUrl'];
let securityStoreMod: typeof import('../server/security/securityStore')['securityStore'];

async function apiReq(
  method: string,
  route: string,
  options?: { body?: any; token?: string }
): Promise<{ status: number; json: any; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (options?.token) headers.Authorization = `Bearer ${options.token}`;
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, headers: res.headers };
}

test.before(async () => {
  if (fs.existsSync(STORE_FILE)) {
    originalStoreSnapshot = fs.readFileSync(STORE_FILE, 'utf8');
  }
  const serverModule = await import('../server');
  storeMod = (await import('../server/store')).store;
  authServiceMod = (await import('../server/authService')).authService;
  const emailMod = await import('../server/emailService');
  emailServiceMod = emailMod.emailService;
  resolveConfiguredAppUrlFn = emailMod.resolveConfiguredAppUrl;
  securityStoreMod = (await import('../server/security/securityStore')).securityStore;

  const { securityMonitor } = await import('../server/security/securityMonitor');
  securityMonitor.resetInMemoryCountersForTests();

  const existingAdmin = storeMod.getAllUsers().find((u) => (u.roles || [u.role]).includes('super_admin'));
  const admin =
    existingAdmin ||
    storeMod.createUser({
      first_name: 'Test',
      last_name: 'SuperAdmin',
      name: 'Test SuperAdmin',
      email: 'test-superadmin-activation@nexora.local',
      username: 'test_sa_act',
      phone: '',
      department: 'IT',
      password_hash: await authServiceMod.hashPassword('StrongAdmin!123'),
      password_history: [],
      role: 'super_admin',
      roles: ['super_admin'],
      is_active: true,
      is_verified: true,
      account_status: 'active',
      activated_at: new Date().toISOString(),
      profile_picture: '',
      last_login_at: null,
    });

  const jti = crypto.randomUUID();
  securityStoreMod.createSession({
    jti,
    user_id: admin.id,
    email: admin.email,
    ip_address: '127.0.0.1',
    device_name: 'Activation Test Runner',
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
  adminToken = authServiceMod.signAccessToken({
    sub: admin.email,
    uid: admin.id,
    id: admin.id,
    email: admin.email,
    username: admin.username || admin.email,
    role: 'super_admin',
    jti,
  });

  await new Promise<void>((resolve) => {
    server = serverModule.app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (originalStoreSnapshot !== null) {
    fs.writeFileSync(STORE_FILE, originalStoreSnapshot, 'utf8');
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('1. Activation email uses 24-hour validity, shows generation & expiry timestamps with timezone, and rejects localhost in production', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAppUrl = process.env.APP_URL;
  const prevFrontendUrl = process.env.FRONTEND_URL;

  try {
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'http://localhost:3000';
    process.env.FRONTEND_URL = 'http://localhost:3000';
    assert.throws(() => resolveConfiguredAppUrlFn(), /non-localhost/i);
    assert.throws(() => resolveConfiguredAppUrlFn('http://127.0.0.1:3000'), /non-localhost/i);

    process.env.FRONTEND_URL = 'https://nexora.example.com/';
    assert.equal(resolveConfiguredAppUrlFn(), 'https://nexora.example.com');
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = prevFrontendUrl;
  }

  const captured: any[] = [];
  const origDispatchMail = (emailServiceMod as any).dispatchMail;
  (emailServiceMod as any).dispatchMail = async (opts: any) => {
    captured.push(opts);
    return { success: true, delivered: true, simulated: false, messageId: 'mock-id' };
  };

  const origEnvAppUrl = process.env.APP_URL;
  const origEnvFrontendUrl = process.env.FRONTEND_URL;
  process.env.APP_URL = 'https://nexora.example.com';
  process.env.FRONTEND_URL = 'https://nexora.example.com';
  try {
    const generatedAt = new Date('2026-12-20T06:00:00.000Z');
    const expiresAt = new Date(generatedAt.getTime() + 24 * 60 * 60 * 1000);
    const res = await emailServiceMod.sendAccountActivationEmail({
      recipientEmail: 'newhire@example.com',
      recipientName: 'New Hire',
      setupToken: 'tok_test_123456',
      generatedAt,
      expiresAt,
      appUrl: 'https://nexora.example.com',
    });
    assert.equal(res.success, true);
    assert.equal(captured.length, 1);
    const html = String(captured[0].html || '');
    const text = String(captured[0].text || '');
    assert.match(html, /24 hours/i);
    assert.match(html, /Generated:/i);
    assert.match(html, /Expires:/i);
    assert.match(html, /https:\/\/nexora\.example\.com\/reset-password\?token=tok_test_123456&amp;type=activation/);
    assert.match(html, /Opening this link will not consume it/i);
    assert.match(text, /Generated At:/i);
    assert.match(text, /Expires At:/i);
    assert.equal(html.includes('localhost'), false);
  } finally {
    if (origEnvAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = origEnvAppUrl;
    if (origEnvFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = origEnvFrontendUrl;
    (emailServiceMod as any).dispatchMail = origDispatchMail;
  }
});

test('2. Account activation token lifecycle: 24h window, non-consuming verify, single-use, atomic concurrency, resend invalidation, and reset-password guard', async () => {
  const email = `act_${Date.now()}@nexora-test.local`;
  const origDispatchMail = (emailServiceMod as any).dispatchMail;
  const capturedLinks: string[] = [];
  (emailServiceMod as any).dispatchMail = async (opts: any) => {
    const m = String(opts.text || '').match(/token=([a-zA-Z0-9_-]+)/);
    if (m) capturedLinks.push(m[1]);
    return { success: true, delivered: true, simulated: false, messageId: 'mock-' + capturedLinks.length };
  };

  try {
    let dept = storeMod.getDepartments()[0]?.name;
    if (!dept) {
      const deptRes = await apiReq('POST', '/api/departments', {
        token: adminToken,
        body: { name: 'Activation Ops', code: 'ACT_OPS', status: 'active' },
      });
      assert.equal(deptRes.status, 201, `Dept seed failed: ${JSON.stringify(deptRes.json)}`);
      dept = deptRes.json.data.name;
    }

    let roleCode = storeMod.getRoles().find((r) => r.code !== 'super_admin')?.code;
    if (!roleCode) {
      const roleRes = await apiReq('POST', '/api/roles', {
        token: adminToken,
        body: {
          name: `Activation Test Role ${Date.now()}`,
          description: 'Temporary role for activation link testing',
          is_active: true,
          menu_keys: ['dashboard'],
        },
      });
      assert.equal(roleRes.status, 201, `Role seed failed: ${JSON.stringify(roleRes.json)}`);
      roleCode = roleRes.json.data.code;
    }

    const roleType = storeMod.getRoleTypeOptions()[0];

    const createRes = await apiReq('POST', '/api/users', {
      token: adminToken,
      body: {
        first_name: 'Activation',
        last_name: 'Tester',
        email,
        department: dept,
        role_type: roleType,
        roles: [roleCode],
        is_active: true,
      },
    });
    assert.equal(createRes.status, 201, `Create failed: ${JSON.stringify(createRes.json)}`);
    const userId = createRes.json.data.id;
    assert.equal(createRes.json.data.account_status, 'pending_activation');
    assert.equal(createRes.json.data.is_active, false);

    const token1 = capturedLinks[0];
    assert.ok(token1, 'Activation link token should be captured from email');

    // Immediate verify works and sets Cache-Control: no-store
    const verify1 = await apiReq('GET', `/api/auth/verify-reset-token?token=${encodeURIComponent(token1)}`);
    assert.equal(verify1.status, 200);
    assert.equal(verify1.json.valid, true);
    assert.equal(verify1.json.data.is_activation, true);
    assert.match(verify1.headers.get('cache-control') || '', /no-store/i);

    const genMs = new Date(verify1.json.data.generated_at).getTime();
    const expMs = new Date(verify1.json.data.expires_at).getTime();
    const diffHours = (expMs - genMs) / (1000 * 60 * 60);
    assert.ok(diffHours >= 23.99 && diffHours <= 24.01, `Expected 24h validity, got ${diffHours}h`);

    // Repeated opening/previewing MUST NOT consume token
    const verify2 = await apiReq('GET', `/api/auth/verify-reset-token?token=${encodeURIComponent(token1)}`);
    assert.equal(verify2.status, 200);
    assert.equal(verify2.json.valid, true);

    // Admin Send Password Reset MUST NOT overwrite pending activation link
    const blockedReset = await apiReq('POST', `/api/users/${userId}/reset-password`, {
      token: adminToken,
      body: {},
    });
    assert.equal(blockedReset.status, 400);
    assert.match(blockedReset.json.message || '', /Resend Activation Email/i);

    // Resend Activation Email invalidates previous token and creates fresh 24h token
    const resendRes = await apiReq('POST', `/api/users/${userId}/resend-activation`, {
      token: adminToken,
      body: {},
    });
    assert.equal(resendRes.status, 200, `Resend failed: ${JSON.stringify(resendRes.json)}`);
    assert.equal(resendRes.json.expires_in_hours, 24);
    const token2 = capturedLinks[1];
    assert.ok(token2 && token2 !== token1);

    // Old token1 is now invalidated
    const verifyOld = await apiReq('GET', `/api/auth/verify-reset-token?token=${encodeURIComponent(token1)}`);
    assert.equal(verifyOld.status, 400);
    assert.equal(verifyOld.json.valid, false);

    // Simulate token2 still valid after 23h 55m
    const rec2 = storeMod.findPasswordResetToken(authServiceMod.hashToken(token2))!;
    assert.ok(rec2);
    rec2.expires_at = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const verifyNearExpiry = await apiReq('GET', `/api/auth/verify-reset-token?token=${encodeURIComponent(token2)}`);
    assert.equal(verifyNearExpiry.status, 200);
    assert.equal(verifyNearExpiry.json.valid, true);

    // Simulate token2 strictly expired (past 24h) -> rejected on both verify & submit
    rec2.expires_at = new Date(Date.now() - 1000).toISOString();
    const verifyExpired = await apiReq('GET', `/api/auth/verify-reset-token?token=${encodeURIComponent(token2)}`);
    assert.equal(verifyExpired.status, 400);
    assert.equal(verifyExpired.json.valid, false);
    const submitExpired = await apiReq('POST', '/api/auth/reset-password', {
      body: { token: token2, new_password: 'StrongPassword!123', confirm_password: 'StrongPassword!123' },
    });
    assert.equal(submitExpired.status, 400);

    // Account MUST still be pending_activation & inactive
    const stillPending = storeMod.findUserById(userId)!;
    assert.equal(stillPending.is_active, false);
    assert.equal(stillPending.account_status, 'pending_activation');

    // Restore token2 to valid and submit concurrently (double submit) -> exactly ONE succeeds
    rec2.expires_at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const [subA, subB] = await Promise.all([
      apiReq('POST', '/api/auth/reset-password', {
        body: { token: token2, new_password: 'StrongPassword!123', confirm_password: 'StrongPassword!123' },
      }),
      apiReq('POST', '/api/auth/reset-password', {
        body: { token: token2, new_password: 'StrongPassword!123', confirm_password: 'StrongPassword!123' },
      }),
    ]);
    const okCount = [subA, subB].filter((r) => r.status === 200 && r.json.success).length;
    const failCount = [subA, subB].filter((r) => r.status >= 400).length;
    assert.equal(okCount, 1, `Expected exactly 1 concurrent activation success, got ${okCount}`);
    assert.equal(failCount, 1, `Expected exactly 1 concurrent activation rejection, got ${failCount}`);

    // Reuse attempt fails
    const reuse = await apiReq('POST', '/api/auth/reset-password', {
      body: { token: token2, new_password: 'AnotherPassword!456', confirm_password: 'AnotherPassword!456' },
    });
    assert.equal(reuse.status, 400);

    // Account is now active
    const activated = storeMod.findUserById(userId)!;
    assert.equal(activated.is_active, true);
    assert.equal(activated.account_status, 'active');
  } finally {
    (emailServiceMod as any).dispatchMail = origDispatchMail;
  }
});

test('3. Unnecessary production menus and routes are removed and fail closed', () => {
  const entries = getAllMenuCatalogEntries();
  const keys = new Set(entries.map((e) => e.menu_key));

  // Removed menus must NOT appear
  assert.equal(keys.has('production_quality_inspection'), false);
  assert.equal(keys.has('production_work_orders'), false);
  assert.equal(keys.has('production_products'), false);
  assert.equal(keys.has('production_readiness_wip'), false);

  // Required menus MUST exist with simplified Operation & Standard Time label
  assert.equal(keys.has('dashboard'), true);
  assert.equal(keys.has('production_operations_bom'), true);
  assert.equal(keys.has('workforce_assign_operations'), true);
  assert.equal(keys.has('workforce_live_performance'), true);
  assert.equal(keys.has('analytics_employee_performance'), true);
  assert.equal(keys.has('analytics_performance_reports'), true);
  assert.equal(keys.has('my_profile'), true);
  assert.equal(keys.has('change_password'), true);

  const opsEntry = entries.find((e) => e.menu_key === 'production_operations_bom')!;
  assert.equal(opsEntry.label, 'Operation & Standard Time Management');
  assert.equal(opsEntry.description?.toLowerCase().includes('bom'), false);

  // Direct URL navigation to removed modules fails closed even for Super Admin
  const allowAll = () => true;
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/quality', allowAll, { isSuperAdmin: true }), false);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/readiness', allowAll, { isSuperAdmin: true }), false);
  assert.equal(isRouteAuthorizedForPermissions('/products', allowAll, { isSuperAdmin: true }), false);
  assert.equal(isRouteAuthorizedForPermissions('/production', allowAll, { isSuperAdmin: true }), false);
  assert.equal(isRouteAuthorizedForPermissions('/production/readiness', allowAll, { isSuperAdmin: true }), false);

  // Required active routes remain authorized
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/operations', allowAll, { isSuperAdmin: true }), true);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/operations-engine/assignments', allowAll, { isSuperAdmin: true }), true);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/performance/dashboard', allowAll, { isSuperAdmin: true }), true);
  assert.equal(isRouteAuthorizedForPermissions('/workforce/performance/reports', allowAll, { isSuperAdmin: true }), true);
});
