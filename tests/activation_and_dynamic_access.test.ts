/**
 * NEXORA ERP — User Activation Lifecycle, Honest SMTP Delivery,
 * Stitching Supervisor Role & Dynamic Per-User Access Control Suite
 *
 * Uses mocked SMTP transporter (never sends real emails even when .env has Gmail credentials)
 * and restores database/nexora_store.json in after().
 */

import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-activation-dynamic-'));
const tmpStateFile = path.join(tmpRoot, 'security_state.json');

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.SUPER_ADMIN_ENABLED = 'false';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_activation_dynamic_2026';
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
  return `10.88.${Math.floor(ipCounter / 250) + 1}.${(ipCounter % 250) + 1}`;
}

async function reqJson(
  endpoint: string,
  options: { method?: string; headers?: Record<string, string>; body?: any } = {}
): Promise<{ status: number; headers: Headers; body: any }> {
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
  return { status: res.status, headers: res.headers, body };
}

function extractToken(content: string): string {
  const m = content.match(/[?&]token=([a-zA-Z0-9%._-]+)/);
  assert.ok(m && m[1], `Expected activation token in email content, got: ${content.slice(0, 200)}`);
  return decodeURIComponent(m[1]);
}

function collectLeafRoutes(nodes: any[]): string[] {
  const out: string[] = [];
  const walk = (list: any[]) => {
    for (const n of list || []) {
      if (Array.isArray(n.children) && n.children.length > 0) walk(n.children);
      else if (n.route) out.push(n.route);
    }
  };
  walk(nodes);
  return out;
}

describe('NEXORA Activation Lifecycle & Dynamic Per-User Access Control', async () => {
  const { reloadSecurityConfig } = await import('../server/security/config');
  reloadSecurityConfig();
  const { securityStore } = await import('../server/security/securityStore');
  securityStore.setStatePathForTests(tmpStateFile);
  const { securityMonitor } = await import('../server/security/securityMonitor');
  const { setTestDbProvider } = await import('../server/db');
  const { authService } = await import('../server/authService');
  const { emailService } = await import('../server/emailService');
  const { store, DEFAULT_SUPERVISOR_EVALUATION_WEIGHTS, SUPER_ADMIN_ONLY_PERMISSIONS } = await import('../server/store');
  const { enforceOperationsScope } = await import('../server/operationsPerformanceRoutes');
  const { app } = await import('../server');

  const capturedEmails: Array<{ to: string; subject: string; text: string; html: string }> = [];
  let superToken = '';
  let superUserId = 0;

  const installMockSmtp = () => {
    process.env.ENABLE_EMAIL_NOTIFICATIONS = 'true';
    (emailService as any).activeConfig = {
      host: 'smtp.nexora.test',
      port: 465,
      secure: true,
      user: 'noreply@nexora.test',
      pass: 'mock-smtp-secret',
      fromEmail: 'noreply@nexora.test',
      fromName: 'Nexora Test',
      replyTo: 'noreply@nexora.test',
    };
    (emailService as any).transporter = {
      verify: async () => true,
      sendMail: async (mail: any) => {
        capturedEmails.push({
          to: String(mail.to || ''),
          subject: String(mail.subject || ''),
          text: String(mail.text || ''),
          html: String(mail.html || ''),
        });
        return { messageId: `<mock-${Date.now()}-${Math.random()}@nexora.test>` };
      },
    };
  };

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
      device_id: `dev-act-${u.id}-${jti.slice(0, 6)}`,
      device_name: 'ActivationTest',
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
    setTestDbProvider(null);
    installMockSmtp();

    const adminHash = await authService.hashPassword('SuperAdmin@Act2026!');
    const superUser = store.createUser({
      first_name: 'Super',
      last_name: 'Root',
      email: `super_act_${Date.now()}@nexora.test`,
      username: `super_act_${Date.now()}`,
      role: 'super_admin',
      roles: ['super_admin'],
      password_hash: adminHash,
      password_history: [adminHash],
      is_active: true,
      is_verified: true,
      account_status: 'active',
      role_type: 'Department Supervisor',
    } as any);
    if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'operations')) {
      store.createDepartment({ name: 'Operations', status: 'active' }, { skipPgSync: true });
    }
    if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'stitching')) {
      store.createDepartment({ name: 'Stitching', status: 'active' }, { skipPgSync: true });
    }
    superUserId = superUser.id;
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
    setTestDbProvider(null);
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

  beforeEach(() => {
    capturedEmails.length = 0;
    installMockSmtp();
  });

  test('1. Full user activation lifecycle, single-use, expiry, replacement link, rate limit, disabled/locked guards & honest email failure', async () => {
    const email = `new.emp.${Date.now()}@nexora.test`;
    const chosenPw = 'SecurePass@2026!';

    // Create user -> always pending_activation
    const createRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Asha', last_name: 'Devi', email, department: 'Operations', role_type: 'Department Supervisor', is_active: true },
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    assert.equal(createRes.body.data.account_status, 'pending_activation');
    assert.equal(createRes.body.data.is_active, false);
    assert.equal(createRes.body.email_delivered, true);
    assert.equal(capturedEmails.length, 1);

    const userId = createRes.body.data.id;
    const token1 = extractToken(capturedEmails[0].html || capturedEmails[0].text);

    // Login blocked while pending_activation
    const blocked1 = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { email, password: chosenPw },
    });
    assert.equal(blocked1.status, 403);

    // Verify link does NOT activate account
    const verify1 = await reqJson(`/api/auth/verify-reset-token?token=${encodeURIComponent(token1)}`);
    assert.equal(verify1.status, 200);
    assert.equal(verify1.body.data.is_activation, true);
    assert.equal(store.findUserById(userId)?.account_status, 'pending_activation');
    const stillBlocked = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { email, password: chosenPw },
    });
    assert.equal(stillBlocked.status, 403);

    // Replacement activation link invalidates token1
    capturedEmails.length = 0;
    const genRes = await reqJson(`/api/users/${userId}/generate-activation-link`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(genRes.status, 200, JSON.stringify(genRes.body));
    assert.equal(capturedEmails.length, 1);
    const token2 = extractToken(capturedEmails[0].html || capturedEmails[0].text);
    assert.notEqual(token2, token1);

    const oldVerify = await reqJson(`/api/auth/verify-reset-token?token=${encodeURIComponent(token1)}`);
    assert.equal(oldVerify.status, 400);

    // Activate via token2
    const actRes = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: token2, new_password: chosenPw, confirm_password: chosenPw },
    });
    assert.equal(actRes.status, 200, JSON.stringify(actRes.body));
    assert.equal(actRes.body.message, 'Your account has been activated successfully. You can now log in.');
    const activatedUser = store.findUserById(userId)!;
    assert.equal(activatedUser.account_status, 'active');
    assert.equal(activatedUser.is_active, true);
    assert.ok(activatedUser.activated_at);

    // Reuse fails
    const reuseRes = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: token2, new_password: 'AnotherPass@2026!', confirm_password: 'AnotherPass@2026!' },
    });
    assert.equal(reuseRes.status, 400);

    // Login succeeds after activation
    const loginOk = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev-asha' },
      body: { email, password: chosenPw },
    });
    assert.equal(loginOk.status, 200, JSON.stringify(loginOk.body));
    assert.ok(loginOk.body.data.access_token);

    // Disabled & locked cannot log in
    store.updateUser(userId, { is_active: false, account_status: 'disabled' } as any);
    const loginDisabled = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { email, password: chosenPw },
    });
    assert.ok(loginDisabled.status === 401 || loginDisabled.status === 403);

    store.updateUser(userId, { is_active: true, is_locked: true, account_status: 'locked' } as any);
    const loginLocked = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { email, password: chosenPw },
    });
    assert.ok(loginLocked.status === 403 || loginLocked.status === 423);

    // Expired link fails & disabled user cannot redeem activation link
    const expEmail = `exp.emp.${Date.now()}@nexora.test`;
    capturedEmails.length = 0;
    const expCreate = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Exp', last_name: 'User', email: expEmail, department: 'Operations', role_type: 'Department Supervisor' },
    });
    assert.equal(expCreate.status, 201);
    const expTok = extractToken(capturedEmails[0].html || capturedEmails[0].text);
    const expHash = authService.hashToken(expTok);
    const rec = store.findPasswordResetToken(expHash);
    assert.ok(rec);
    (rec as any).expires_at = new Date(Date.now() - 60_000).toISOString();
    const expVerify = await reqJson(`/api/auth/verify-reset-token?token=${encodeURIComponent(expTok)}`);
    assert.equal(expVerify.status, 400);

    // Disabled user cannot redeem a fresh activation token
    const disEmail = `dis.emp.${Date.now()}@nexora.test`;
    capturedEmails.length = 0;
    const disCreate = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Dis', last_name: 'User', email: disEmail, department: 'Operations', role_type: 'Department Supervisor' },
    });
    const disTok = extractToken(capturedEmails[0].html || capturedEmails[0].text);
    store.updateUser(disCreate.body.data.id, { is_active: false, is_verified: true, account_status: 'disabled' } as any);
    const disRedeem = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: disTok, new_password: 'NewPass@2026!', confirm_password: 'NewPass@2026!' },
    });
    assert.equal(disRedeem.status, 400);

    // Rate limiting on resend activation (3 per 15 min -> 4th returns 429)
    const rlEmail = `rl.emp.${Date.now()}@nexora.test`;
    const rlCreate = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { first_name: 'Rate', last_name: 'Limited', email: rlEmail, department: 'Operations', role_type: 'Department Supervisor' },
    });
    const rlId = rlCreate.body.data.id;
    let saw429 = false;
    for (let i = 0; i < 5; i++) {
      const r = await reqJson(`/api/users/${rlId}/resend-activation`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${superToken}` },
      });
      if (r.status === 429) {
        saw429 = true;
        break;
      }
      assert.equal(r.status, 200);
    }
    assert.equal(saw429, true, 'Expected 429 rate limit on repeated activation resends');

    // Honest email delivery reporting when notifications are disabled
    const prevEnabled = process.env.ENABLE_EMAIL_NOTIFICATIONS;
    process.env.ENABLE_EMAIL_NOTIFICATIONS = 'false';
    (emailService as any).transporter = null;
    (emailService as any).activeConfig = null;
    try {
      const failEmail = `nomail.${Date.now()}@nexora.test`;
      const failCreate = await reqJson('/api/users', {
        method: 'POST',
        headers: { Authorization: `Bearer ${superToken}` },
        body: { first_name: 'No', last_name: 'Mail', email: failEmail, department: 'Operations', role_type: 'Department Supervisor' },
      });
      assert.equal(failCreate.status, 201);
      assert.equal(failCreate.body.data.account_status, 'pending_activation');
      assert.equal(failCreate.body.email_delivered, false);
    } finally {
      if (prevEnabled === undefined) delete process.env.ENABLE_EMAIL_NOTIFICATIONS;
      else process.env.ENABLE_EMAIL_NOTIFICATIONS = prevEnabled;
      installMockSmtp();
    }
  });

  test('2. Auth protection, logout invalidation, and Cache-Control: no-store on /api/*', async () => {
    const unauth = await reqJson('/api/users');
    assert.equal(unauth.status, 401);
    const cc = unauth.headers.get('cache-control') || '';
    assert.ok(cc.toLowerCase().includes('no-store'), `Expected no-store Cache-Control, got: ${cc}`);

    const meRes = await reqJson('/api/auth/me', { headers: { Authorization: `Bearer ${superToken}` } });
    assert.equal(meRes.status, 200);
    assert.ok((meRes.headers.get('cache-control') || '').toLowerCase().includes('no-store'));

    const tempHash = await authService.hashPassword('Logout@2026!');
    const tempUser = store.createUser({
      first_name: 'Log',
      last_name: 'Out',
      email: `logout_${Date.now()}@nexora.test`,
      username: `logout_${Date.now()}`,
      role: 'super_admin',
      roles: ['super_admin'],
      password_hash: tempHash,
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    const tok = await issueTokenForUser(tempUser, 'super_admin');
    const outRes = await reqJson('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}` },
    });
    assert.equal(outRes.status, 200);
    const afterOut = await reqJson('/api/auth/me', { headers: { Authorization: `Bearer ${tok}` } });
    assert.equal(afterOut.status, 401);
  });

  test('3. Three distinct Stitching Supervisors sharing one 0-permission role, live revocation, self-edit block & super-admin-only guard', async () => {
    assert.equal(Boolean(store.getRoleByCode('stitching_supervisor')), false, 'stitching_supervisor must NOT be auto-seeded');

    const roleRes = await reqJson('/api/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        name: 'Stitching Supervisor',
        code: 'stitching_supervisor',
        department: 'Stitching',
        role_type: 'Department Supervisor',
        reports_to: 'Production Manager',
        work_scope: 'Stitching operations',
        description: 'Zero-permission base role for stitching supervisors',
        permissions: [],
        menus: [],
        is_active: true,
      },
    });
    assert.equal(roleRes.status, 201, JSON.stringify(roleRes.body));
    assert.equal(roleRes.body.data.department, 'Stitching');
    assert.equal(roleRes.body.data.reports_to, 'Production Manager');

    const makeSup = async (label: string) => {
      const u = store.createUser({
        first_name: `Sup${label}`,
        last_name: 'Stitch',
        email: `sup_${label.toLowerCase()}_${Date.now()}@nexora.test`,
        username: `sup_${label.toLowerCase()}_${Date.now()}`,
        department: 'Stitching',
        role: 'stitching_supervisor',
        roles: ['stitching_supervisor'],
        password_hash: 'unused',
        is_active: true,
        is_verified: true,
        account_status: 'active',
      } as any);
      const tok = await issueTokenForUser(u, 'stitching_supervisor');
      return { user: u, token: tok };
    };

    const supA = await makeSup('A'); // Limited
    const supB = await makeSup('B'); // Quality-Focused
    const supC = await makeSup('C'); // Full Operational

    // Configure distinct overrides for A, B, C
    const cfgA = await reqJson(`/api/users/${supA.user.id}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        roles: ['stitching_supervisor'],
        department: 'Stitching',
        menu_overrides: [
          { menu_key: 'dashboard', effect: 'allow' },
          { menu_key: 'workforce_live_performance', effect: 'allow' },
        ],
        permission_overrides: [
          { permission_code: 'dashboard.view', effect: 'allow' },
          { permission_code: 'performance.live.view', effect: 'allow' },
        ],
      },
    });
    assert.equal(cfgA.status, 200, JSON.stringify(cfgA.body));

    const cfgB = await reqJson(`/api/users/${supB.user.id}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        roles: ['stitching_supervisor'],
        department: 'Stitching',
        menu_overrides: [
          { menu_key: 'dashboard', effect: 'allow' },
          { menu_key: 'production_quality_inspection', effect: 'allow' },
        ],
        permission_overrides: [
          { permission_code: 'dashboard.view', effect: 'allow' },
          { permission_code: 'operations.quality.view', effect: 'allow' },
          { permission_code: 'operations.quality.create', effect: 'allow' },
          { permission_code: 'operations.quality.edit', effect: 'allow' },
        ],
      },
    });
    assert.equal(cfgB.status, 200, JSON.stringify(cfgB.body));

    const cfgC = await reqJson(`/api/users/${supC.user.id}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        roles: ['stitching_supervisor'],
        department: 'Stitching',
        menu_overrides: [
          { menu_key: 'dashboard', effect: 'allow' },
          { menu_key: 'workforce_assign_operations', effect: 'allow' },
          { menu_key: 'workforce_live_performance', effect: 'allow' },
          { menu_key: 'production_quality_inspection', effect: 'allow' },
          { menu_key: 'production_readiness_wip', effect: 'allow' },
        ],
        permission_overrides: [
          { permission_code: 'dashboard.view', effect: 'allow' },
          { permission_code: 'operations.assignments.view', effect: 'allow' },
          { permission_code: 'operations.assignments.create', effect: 'allow' },
          { permission_code: 'performance.live.view', effect: 'allow' },
          { permission_code: 'operations.quality.view', effect: 'allow' },
          { permission_code: 'operations.readiness.view', effect: 'allow' },
        ],
      },
    });
    assert.equal(cfgC.status, 200, JSON.stringify(cfgC.body));

    const navA = collectLeafRoutes((await reqJson('/api/navigation/menu', { headers: { Authorization: `Bearer ${supA.token}` } })).body.data);
    const navB = collectLeafRoutes((await reqJson('/api/navigation/menu', { headers: { Authorization: `Bearer ${supB.token}` } })).body.data);
    const navC = collectLeafRoutes((await reqJson('/api/navigation/menu', { headers: { Authorization: `Bearer ${supC.token}` } })).body.data);

    assert.ok(navA.includes('/workforce/performance/live') && !navA.includes('/workforce/operations-engine/quality'), `navA=${navA}`);
    assert.ok(navB.includes('/workforce/operations-engine/quality') && !navB.includes('/workforce/performance/live'), `navB=${navB}`);
    assert.ok(
      navC.includes('/workforce/operations-engine/assignments') &&
        navC.includes('/workforce/operations-engine/quality') &&
        navC.includes('/workforce/operations-engine/readiness'),
      `navC=${navC}`
    );

    // Live revocation immediately removes menu & blocks API without re-login
    const revokeB = await reqJson(`/api/users/${supB.user.id}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        roles: ['stitching_supervisor'],
        department: 'Stitching',
        menu_overrides: [{ menu_key: 'dashboard', effect: 'allow' }],
        permission_overrides: [{ permission_code: 'dashboard.view', effect: 'allow' }],
      },
    });
    assert.equal(revokeB.status, 200);
    const navBAfter = collectLeafRoutes((await reqJson('/api/navigation/menu', { headers: { Authorization: `Bearer ${supB.token}` } })).body.data);
    assert.equal(navBAfter.includes('/workforce/operations-engine/quality'), false);
    const qBlocked = await reqJson('/api/operations-engine/quality-inspections', {
      headers: { Authorization: `Bearer ${supB.token}` },
    });
    assert.equal(qBlocked.status, 403);

    // Self-edit access blocked (403)
    const selfAccess = await reqJson(`/api/users/${superUserId}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { roles: ['super_admin'] },
    });
    assert.equal(selfAccess.status, 403);

    // Self-role-edit via PUT /api/users/:id blocked (403)
    const selfRole = await reqJson(`/api/users/${superUserId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: { roles: ['super_admin', 'stitching_supervisor'] },
    });
    assert.equal(selfRole.status, 403);

    // Assigning SUPER_ADMIN_ONLY_PERMISSIONS to a non-super-admin is blocked (403)
    const superOnlyPerm = Array.from(SUPER_ADMIN_ONLY_PERMISSIONS)[0];
    if (superOnlyPerm) {
      const escalRes = await reqJson(`/api/users/${supA.user.id}/access`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${superToken}` },
        body: {
          roles: ['stitching_supervisor'],
          permission_overrides: [{ permission_code: superOnlyPerm, effect: 'allow' }],
        },
      });
      assert.equal(escalRes.status, 403);
    }

    // Super Admin unaffected
    const superMe = await reqJson('/api/auth/me', { headers: { Authorization: `Bearer ${superToken}` } });
    assert.equal(superMe.status, 200);
    assert.ok(superMe.body.data.user.roles.includes('super_admin'));
  });

  test('4. enforceOperationsScope rejects out-of-scope employee/department/operation IDs and allows in-scope IDs', async () => {
    const mockDb = {
      async query(sql: string) {
        if (sql.includes('FROM departments')) {
          return { rows: [{ id: 10, name: 'Stitching' }] };
        }
        if (sql.includes('FROM performance_employees')) {
          return { rows: [{ id: 101, department_id: 10 }] };
        }
        return { rows: [] };
      },
    };
    const access: any = {
      userId: 99,
      email: 'sup@nexora.test',
      role: 'stitching_supervisor',
      roles: ['stitching_supervisor'],
      hasActiveRole: true,
      department: 'Stitching',
      employeeId: null,
      isSuperAdmin: false,
      permissions: new Set(['operations.quality.view']),
      scope: 'department',
      userDataScope: {
        user_id: 99,
        scope_mode: 'employees',
        department_ids: [10],
        department_names: ['Stitching'],
        team_names: [],
        line_names: [],
        employee_ids: [101],
        operation_ids: [501],
      },
    };

    const ok = await enforceOperationsScope(mockDb, access, 10, 101, 501);
    assert.equal(ok.allowed, true);

    const badOp = await enforceOperationsScope(mockDb, access, 10, 101, 999);
    assert.equal(badOp.allowed, false);

    const badEmp = await enforceOperationsScope(mockDb, access, 10, 202, 501);
    assert.equal(badEmp.allowed, false);
  });

  test('5. Closed quality inspection deletion is blocked without operations.quality.delete_closed', async () => {
    const inspections = new Map<number, any>([
      [1, { id: 1, inspection_code: 'QI-1', employee_id: 101, operation_id: 501, workflow_status: 'closed', rework_status: 'none' }],
      [2, { id: 2, inspection_code: 'QI-2', employee_id: 101, operation_id: 501, workflow_status: 'pending', rework_status: 'none' }],
    ]);
    const mockPool = {
      async query(sql: string, params?: any[]) {
        const u = sql.trim().toUpperCase();
        if (u === 'BEGIN' || u === 'COMMIT' || u === 'ROLLBACK') return { rows: [] };
        if (u.startsWith('DELETE FROM OPERATION_QUALITY_INSPECTIONS WHERE ID = $1')) {
          inspections.delete(Number(params?.[0]));
          return { rows: [] };
        }
        if (u.startsWith('SELECT') && u.includes('FROM OPERATION_QUALITY_INSPECTIONS WHERE ID = $1')) {
          const row = inspections.get(Number(params?.[0]));
          return { rows: row ? [row] : [] };
        }
        if (u.includes('FROM PERFORMANCE_EMPLOYEES')) {
          return { rows: [{ id: 101, department_id: 10 }] };
        }
        if (u.includes('FROM DEPARTMENTS')) {
          return { rows: [{ id: 10, name: 'Stitching' }] };
        }
        return { rows: [] };
      },
      async connect() {
        return { query: this.query, release() {} };
      },
    };

    const deleter = store.createUser({
      first_name: 'Qc',
      last_name: 'Del',
      email: `qcdel_${Date.now()}@nexora.test`,
      username: `qcdel_${Date.now()}`,
      department: 'Stitching',
      role: 'stitching_supervisor',
      roles: ['stitching_supervisor'],
      password_hash: 'unused',
      is_active: true,
      is_verified: true,
      account_status: 'active',
    } as any);
    const setDelAccess = await reqJson(`/api/users/${deleter.id}/access`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        roles: ['stitching_supervisor'],
        department: 'Stitching',
        permission_overrides: [{ permission_code: 'operations.quality.delete', effect: 'allow' }],
        data_scope: { scope_mode: 'company', department_ids: [], department_names: [], team_names: [], line_names: [], employee_ids: [], operation_ids: [] },
      },
    });
    assert.equal(setDelAccess.status, 200, JSON.stringify(setDelAccess.body));
    const delTok = await issueTokenForUser(deleter, 'stitching_supervisor');

    setTestDbProvider(async () => mockPool as any);
    try {
      const delClosedDenied = await reqJson('/api/operations-engine/quality-inspections/1', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${delTok}` },
      });
      assert.equal(delClosedDenied.status, 403, JSON.stringify(delClosedDenied.body));
      assert.equal(inspections.has(1), true);

      const delOpenOk = await reqJson('/api/operations-engine/quality-inspections/2', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${delTok}` },
      });
      assert.equal(delOpenOk.status, 200, JSON.stringify(delOpenOk.body));
      assert.equal(inspections.has(2), false);

      const grantClosed = await reqJson(`/api/users/${deleter.id}/access`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${superToken}` },
        body: {
          roles: ['stitching_supervisor'],
          department: 'Stitching',
          permission_overrides: [{ permission_code: 'operations.quality.delete_closed', effect: 'allow' }],
          data_scope: { scope_mode: 'company', department_ids: [], department_names: [], team_names: [], line_names: [], employee_ids: [], operation_ids: [] },
        },
      });
      assert.equal(grantClosed.status, 200, JSON.stringify(grantClosed.body));
      const delClosedAllowed = await reqJson('/api/operations-engine/quality-inspections/1', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${delTok}` },
      });
      assert.equal(delClosedAllowed.status, 200, JSON.stringify(delClosedAllowed.body));
      assert.equal(inspections.has(1), false);
    } finally {
      setTestDbProvider(null);
    }
  });

  test('6. Supervisor evaluation weights validate sum=100 and GET returns has_data=false when offline', async () => {
    const bad = await reqJson('/api/operations-engine/supervisor-evaluation/weights', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        production_target: 40,
        stitching_quality: 25,
        employee_productivity: 20,
        on_time_completion: 15,
        workforce_management: 10,
      },
    });
    assert.equal(bad.status, 400);

    const good = await reqJson('/api/operations-engine/supervisor-evaluation/weights', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: {
        production_target: 25,
        stitching_quality: 30,
        employee_productivity: 20,
        on_time_completion: 15,
        workforce_management: 10,
      },
    });
    assert.equal(good.status, 200);

    // Verify real offline PostgreSQL path returns db_connected=false & no fabricated score
    setTestDbProvider(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:2000');
    });
    try {
      const evOffline = await reqJson('/api/operations-engine/supervisor-evaluation?days=30', {
        headers: { Authorization: `Bearer ${superToken}` },
      });
      assert.equal(evOffline.status, 200);
      assert.equal(evOffline.body.db_connected, false);
      assert.equal(evOffline.body.data.has_data, false);
      assert.equal(evOffline.body.data.overall_score, null);
      assert.equal(evOffline.body.data.weights.stitching_quality, 30);
    } finally {
      setTestDbProvider(null);
    }

    // Also verify connected empty DB returns has_data=false & overall_score=null
    const evEmpty = await reqJson('/api/operations-engine/supervisor-evaluation?days=30', {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(evEmpty.status, 200);
    assert.equal(evEmpty.body.data.has_data, false);
    assert.equal(evEmpty.body.data.overall_score, null);

    // Restore default 30/25/20/15/10 weights
    const restore = await reqJson('/api/operations-engine/supervisor-evaluation/weights', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${superToken}` },
      body: DEFAULT_SUPERVISOR_EVALUATION_WEIGHTS,
    });
    assert.equal(restore.status, 200);
  });
});
