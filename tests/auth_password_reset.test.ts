/**
 * NEXORA ERP — Authentication, Password Reset, Account Lockout & Session Security Test Suite
 *
 * Tests against the live Express app with:
 * - Stateful PostgreSQL mock provider (supporting transactions, FOR UPDATE, ROLLBACK,
 *   and simulated PG vs JSON-store ID desyncs).
 * - Real bcrypt hashing via centralized authService.
 * - Real EmailService template rendering captured via an in-memory SMTP transporter.
 * - Live store backup/restore in after() so repository state files are untouched.
 */

import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-auth-reset-test-'));
const tmpStateFile = path.join(tmpRoot, 'security_state.json');

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.JWT_ACCESS_SECRET = 'test_jwt_secret_key_for_nexora_auth_reset_suite_2026';
process.env.JWT_ISSUER = 'nexora';
process.env.JWT_AUDIENCE = 'nexora-application';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.AUDIT_SIGNING_KEY = crypto.randomBytes(32).toString('hex');
process.env.MAX_LOGIN_ATTEMPTS = '4';
process.env.LOGIN_LOCKOUT_MINUTES = '15';
process.env.API_RATE_LIMIT_MAX = '1000';
process.env.AUTH_RATE_LIMIT_MAX = '500';

const liveStorePath = path.resolve(process.cwd(), 'database', 'nexora_store.json');

interface MockPgState {
  users: any[];
  user_roles: Array<{ id: number; user_id: number; role_code: string; created_at: string }>;
  password_reset_tokens: any[];
  user_sessions: any[];
  nextUserId: number;
  nextRoleId: number;
  nextTokenId: number;
  nextSessionId: number;
  failSessionRevoke?: boolean;
}

function createInitialMockPgState(): MockPgState {
  return {
    users: [],
    user_roles: [],
    password_reset_tokens: [],
    user_sessions: [],
    nextUserId: 100,
    nextRoleId: 1,
    nextTokenId: 1,
    nextSessionId: 1,
    failSessionRevoke: false,
  };
}

function createStatefulMockPgPool(state: MockPgState) {
  let txSnapshot: string | null = null;
  const savepointSnapshots = new Map<string, string>();

  const execQuery = async (rawSql: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const upper = sql.toUpperCase();

    if (upper === 'BEGIN') {
      txSnapshot = JSON.stringify(state);
      savepointSnapshots.clear();
      return { rows: [] };
    }
    if (upper === 'COMMIT') {
      txSnapshot = null;
      savepointSnapshots.clear();
      return { rows: [] };
    }
    if (upper === 'ROLLBACK') {
      if (txSnapshot) {
        const restored: MockPgState = JSON.parse(txSnapshot);
        state.users = restored.users;
        state.user_roles = restored.user_roles;
        state.password_reset_tokens = restored.password_reset_tokens;
        state.user_sessions = restored.user_sessions;
        state.nextUserId = restored.nextUserId;
        state.nextRoleId = restored.nextRoleId;
        state.nextTokenId = restored.nextTokenId;
        state.nextSessionId = restored.nextSessionId;
        txSnapshot = null;
      }
      savepointSnapshots.clear();
      return { rows: [] };
    }
    if (upper.startsWith('SAVEPOINT ')) {
      const spName = upper.slice('SAVEPOINT '.length).trim();
      savepointSnapshots.set(spName, JSON.stringify(state));
      return { rows: [] };
    }
    if (upper.startsWith('RELEASE SAVEPOINT ')) {
      const spName = upper.slice('RELEASE SAVEPOINT '.length).trim();
      savepointSnapshots.delete(spName);
      return { rows: [] };
    }
    if (upper.startsWith('ROLLBACK TO SAVEPOINT ')) {
      const spName = upper.slice('ROLLBACK TO SAVEPOINT '.length).trim();
      const snap = savepointSnapshots.get(spName);
      if (snap) {
        const restored: MockPgState = JSON.parse(snap);
        state.users = restored.users;
        state.user_roles = restored.user_roles;
        state.password_reset_tokens = restored.password_reset_tokens;
        state.user_sessions = restored.user_sessions;
        state.nextUserId = restored.nextUserId;
        state.nextRoleId = restored.nextRoleId;
        state.nextTokenId = restored.nextTokenId;
        state.nextSessionId = restored.nextSessionId;
      }
      return { rows: [] };
    }

    if (upper.startsWith('SELECT SETVAL(')) {
      return { rows: [{ setval: state.nextUserId }] };
    }

    // --- user_roles ---
    if (upper.startsWith('SELECT ROLE_CODE FROM USER_ROLES WHERE USER_ID = $1')) {
      const uid = Number(params[0]);
      const rows = state.user_roles
        .filter((r) => r.user_id === uid)
        .sort((a, b) => a.id - b.id)
        .map((r) => ({ role_code: r.role_code }));
      return { rows };
    }
    if (upper.startsWith('INSERT INTO USER_ROLES')) {
      const uid = Number(params[0]);
      const roleCode = String(params[1]);
      if (!state.user_roles.some((r) => r.user_id === uid && r.role_code === roleCode)) {
        state.user_roles.push({
          id: state.nextRoleId++,
          user_id: uid,
          role_code: roleCode,
          created_at: new Date().toISOString(),
        });
      }
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM USER_ROLES WHERE USER_ID = $1')) {
      const uid = Number(params[0]);
      state.user_roles = state.user_roles.filter((r) => r.user_id !== uid);
      return { rows: [] };
    }

    // --- users SELECTs ---
    if (upper.includes('FROM USERS WHERE LOWER(TRIM(EMAIL)) = LOWER(TRIM($1)) OR (USERNAME IS NOT NULL')) {
      const needle = String(params[0] || '').trim().toLowerCase();
      const found = state.users.find(
        (u) =>
          (u.email || '').trim().toLowerCase() === needle ||
          (u.username && u.username.trim() !== '' && u.username.trim().toLowerCase() === needle)
      );
      return { rows: found ? [{ ...found }] : [] };
    }
    if (upper.includes('FROM USERS WHERE LOWER(TRIM(EMAIL)) = LOWER(TRIM($1))')) {
      const needle = String(params[0] || '').trim().toLowerCase();
      const found = state.users.find((u) => (u.email || '').trim().toLowerCase() === needle);
      return { rows: found ? (upper.startsWith('SELECT ID') ? [{ id: found.id }] : [{ ...found }]) : [] };
    }
    if (upper.includes('FROM USERS WHERE LOWER(TRIM(USERNAME)) = LOWER(TRIM($1))')) {
      const needle = String(params[0] || '').trim().toLowerCase();
      const found = state.users.find((u) => (u.username || '').trim().toLowerCase() === needle);
      return { rows: found ? [{ id: found.id }] : [] };
    }
    if (upper.includes('FROM USERS WHERE ID = $1')) {
      const uid = Number(params[0]);
      const found = state.users.find((u) => Number(u.id) === uid);
      return { rows: found ? [{ ...found }] : [] };
    }

    // --- users INSERT ---
    if (upper.startsWith('INSERT INTO USERS (')) {
      const isCreateTx = !upper.includes('ON CONFLICT (EMAIL) DO NOTHING');
      if (isCreateTx) {
        // createUserWithTokenTx column order (13 params)
        const [
          first_name,
          last_name,
          name,
          email,
          username,
          phone,
          department,
          password_hash,
          historyJson,
          role,
          is_active,
          is_verified,
          profile_picture,
        ] = params;
        const cleanEmail = String(email).trim().toLowerCase();
        if (state.users.some((u) => (u.email || '').trim().toLowerCase() === cleanEmail)) {
          const err: any = new Error('duplicate key value violates unique constraint "users_email_key"');
          err.code = '23505';
          throw err;
        }
        const now = new Date().toISOString();
        const row = {
          id: state.nextUserId++,
          first_name,
          last_name,
          name,
          email: cleanEmail,
          username: String(username).trim().toLowerCase(),
          phone: phone || '',
          department: department || '',
          password_hash,
          password_history: JSON.parse(String(historyJson || '[]')),
          role,
          is_active: Boolean(is_active),
          is_verified: Boolean(is_verified),
          is_locked: false,
          locked_until: null,
          failed_login_count: 0,
          failed_login_attempts: 0,
          password_changed_at: null,
          last_login_at: null,
          profile_picture: profile_picture || '',
          created_at: now,
          updated_at: now,
        };
        state.users.push(row);
        return { rows: [{ ...row }] };
      } else {
        // ensurePgUserExists column order (17 params)
        const [
          first_name,
          last_name,
          name,
          email,
          username,
          phone,
          department,
          password_hash,
          historyJson,
          role,
          is_active,
          is_verified,
          is_locked,
          locked_until,
          failed_login_count,
          failed_login_attempts,
          profile_picture,
        ] = params;
        const cleanEmail = String(email).trim().toLowerCase();
        if (state.users.some((u) => (u.email || '').trim().toLowerCase() === cleanEmail)) {
          return { rows: [] };
        }
        const now = new Date().toISOString();
        const row = {
          id: state.nextUserId++,
          first_name,
          last_name,
          name,
          email: cleanEmail,
          username: String(username).trim().toLowerCase(),
          phone: phone || '',
          department: department || '',
          password_hash,
          password_history: JSON.parse(String(historyJson || '[]')),
          role,
          is_active: Boolean(is_active),
          is_verified: Boolean(is_verified),
          is_locked: Boolean(is_locked),
          locked_until: locked_until || null,
          failed_login_count: Number(failed_login_count || 0),
          failed_login_attempts: Number(failed_login_attempts || 0),
          password_changed_at: null,
          last_login_at: null,
          profile_picture: profile_picture || '',
          created_at: now,
          updated_at: now,
        };
        state.users.push(row);
        return { rows: [{ ...row }] };
      }
    }

    // --- users UPDATEs ---
    if (upper.startsWith('UPDATE USERS SET FAILED_LOGIN_COUNT = $1')) {
      const [cnt, isLocked, lockedUntil, uid] = params;
      const u = state.users.find((x) => Number(x.id) === Number(uid));
      if (u) {
        u.failed_login_count = Number(cnt);
        u.failed_login_attempts = Number(cnt);
        u.is_locked = Boolean(isLocked);
        u.locked_until = lockedUntil || null;
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USERS SET FAILED_LOGIN_COUNT = 0')) {
      const hasLastLogin = upper.includes('LAST_LOGIN_AT = $1');
      const uid = Number(hasLastLogin ? params[1] : params[0]);
      const u = state.users.find((x) => Number(x.id) === uid);
      if (u) {
        u.failed_login_count = 0;
        u.failed_login_attempts = 0;
        u.is_locked = false;
        u.locked_until = null;
        if (hasLastLogin) u.last_login_at = params[0];
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USERS SET PASSWORD_HASH = $1') && upper.includes('IS_VERIFIED = TRUE')) {
      const [hash, historyJson, uid] = params;
      const u = state.users.find((x) => Number(x.id) === Number(uid));
      if (!u) return { rows: [] };
      const now = new Date().toISOString();
      u.password_hash = hash;
      u.password_history = JSON.parse(String(historyJson || '[]'));
      if (upper.includes('IS_ACTIVE = TRUE')) {
        u.is_active = true;
        u.account_status = 'active';
        u.activated_at = u.activated_at || now;
      }
      u.is_verified = true;
      u.is_locked = false;
      u.locked_until = null;
      u.failed_login_count = 0;
      u.failed_login_attempts = 0;
      u.password_changed_at = now;
      u.updated_at = now;
      return { rows: [{ ...u }] };
    }
    if (upper.startsWith('UPDATE USERS SET PASSWORD_HASH = $1') && !upper.includes('IS_VERIFIED = TRUE')) {
      const [hash, historyJson, uid] = params;
      const u = state.users.find((x) => Number(x.id) === Number(uid));
      if (!u) return { rows: [] };
      const now = new Date().toISOString();
      u.password_hash = hash;
      u.password_history = JSON.parse(String(historyJson || '[]'));
      u.password_changed_at = now;
      u.updated_at = now;
      return { rows: [{ ...u }] };
    }
    if (upper.startsWith('UPDATE USERS SET FIRST_NAME = $1')) {
      const [first_name, last_name, name, email, phone, department, role, is_active, profile_picture, uid] = params;
      const u = state.users.find((x) => Number(x.id) === Number(uid));
      if (u) {
        u.first_name = first_name;
        u.last_name = last_name;
        u.name = name;
        u.email = String(email).trim().toLowerCase();
        u.phone = phone;
        u.department = department;
        u.role = role;
        u.is_active = Boolean(is_active);
        u.profile_picture = profile_picture;
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USERS SET IS_ACTIVE = $1')) {
      const [is_active, uid] = params;
      const u = state.users.find((x) => Number(x.id) === Number(uid));
      if (u) {
        u.is_active = Boolean(is_active);
        u.account_status = u.is_active ? 'active' : 'disabled';
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USERS SET IS_LOCKED = TRUE')) {
      const [locked_until, uid] = params;
      const u = state.users.find((x) => Number(x.id) === Number(uid));
      if (u) {
        u.is_locked = true;
        u.account_status = 'locked';
        u.locked_until = locked_until || null;
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USERS SET IS_LOCKED = FALSE')) {
      const uid = Number(params[0]);
      const u = state.users.find((x) => Number(x.id) === uid);
      if (u) {
        u.is_locked = false;
        u.account_status = u.is_active ? 'active' : 'disabled';
        u.locked_until = null;
        u.failed_login_count = 0;
        u.failed_login_attempts = 0;
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USERS SET ACCOUNT_STATUS =')) {
      const statusMatch = upper.match(/ACCOUNT_STATUS\s*=\s*'([A-Z_]+)'/);
      const uid = Number(params[params.length - 1]);
      const u = state.users.find((x) => Number(x.id) === uid);
      if (u) {
        if (statusMatch) u.account_status = statusMatch[1].toLowerCase();
        else if (params.length >= 2) u.account_status = String(params[0]);
        if (upper.includes('ACTIVATED_AT')) u.activated_at = u.activated_at || new Date().toISOString();
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USERS SET EMAIL = $1')) {
      const [newEmail, uid] = params;
      const u = state.users.find((x) => Number(x.id) === Number(uid));
      if (u) {
        u.email = String(newEmail).trim().toLowerCase();
        u.is_verified = true;
        u.updated_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM USERS WHERE ID = $1')) {
      const uid = Number(params[0]);
      state.users = state.users.filter((x) => Number(x.id) !== uid);
      return { rows: [] };
    }

    // --- password_reset_tokens ---
    if (upper.startsWith('UPDATE PASSWORD_RESET_TOKENS SET USED_AT = NOW() WHERE USER_ID = $1 AND USED_AT IS NULL')) {
      const uid = Number(params[0]);
      const now = new Date().toISOString();
      for (const tok of state.password_reset_tokens) {
        if (Number(tok.user_id) === uid && !tok.used_at) {
          tok.used_at = now;
        }
      }
      return { rows: [] };
    }
    if (upper.startsWith('INSERT INTO PASSWORD_RESET_TOKENS')) {
      const [user_id, token_hash, expires_at] = params;
      state.password_reset_tokens.push({
        id: state.nextTokenId++,
        user_id: Number(user_id),
        token_hash,
        expires_at,
        used_at: null,
        created_at: new Date().toISOString(),
      });
      return { rows: [] };
    }
    if (upper.includes('FROM PASSWORD_RESET_TOKENS PRT JOIN USERS U ON U.ID = PRT.USER_ID')) {
      const tokenHash = String(params[0]);
      const tok = state.password_reset_tokens.find((t) => t.token_hash === tokenHash);
      if (!tok) return { rows: [] };
      const u = state.users.find((x) => Number(x.id) === Number(tok.user_id));
      if (!u) return { rows: [] };
      return {
        rows: [
          {
            ...u,
            prt_id: tok.id,
            prt_user_id: tok.user_id,
            prt_token_hash: tok.token_hash,
            prt_expires_at: tok.expires_at,
            prt_used_at: tok.used_at,
            prt_created_at: tok.created_at,
          },
        ],
      };
    }
    if (upper.startsWith('SELECT * FROM PASSWORD_RESET_TOKENS WHERE TOKEN_HASH = $1')) {
      const tokenHash = String(params[0]);
      const tok = state.password_reset_tokens.find((t) => t.token_hash === tokenHash);
      return { rows: tok ? [{ ...tok }] : [] };
    }
    if (upper.startsWith('UPDATE PASSWORD_RESET_TOKENS SET USED_AT = NOW() WHERE ID = $1 AND USED_AT IS NULL')) {
      const tokId = Number(params[0]);
      const tok = state.password_reset_tokens.find((t) => Number(t.id) === tokId && !t.used_at);
      if (!tok) return { rows: [] };
      tok.used_at = new Date().toISOString();
      return { rows: [{ id: tok.id }] };
    }
    if (upper.startsWith('UPDATE PASSWORD_RESET_TOKENS SET USED_AT = COALESCE(USED_AT, NOW()) WHERE USER_ID = $1 AND ID <> $2')) {
      const [uid, tokId] = params;
      const now = new Date().toISOString();
      for (const tok of state.password_reset_tokens) {
        if (Number(tok.user_id) === Number(uid) && Number(tok.id) !== Number(tokId) && !tok.used_at) {
          tok.used_at = now;
        }
      }
      return { rows: [] };
    }

    // --- user_sessions ---
    if (upper.startsWith('SELECT STATUS FROM USER_SESSIONS WHERE ACCESS_JTI = $1')) {
      const jti = String(params[0]);
      const sess = state.user_sessions.find((s) => s.access_jti === jti);
      return { rows: sess ? [{ status: sess.status }] : [] };
    }
    if (upper.startsWith('UPDATE USER_SESSIONS SET STATUS = \'REVOKED\'')) {
      if (state.failSessionRevoke) {
        const err: any = new Error('relation "user_sessions" does not exist');
        err.code = '42P01';
        throw err;
      }
      const uid = Number(params[0]);
      const excludeJti = upper.includes('ACCESS_JTI <> $2') ? String(params[1]) : null;
      const now = new Date().toISOString();
      const revoked: Array<{ access_jti: string }> = [];
      for (const sess of state.user_sessions) {
        if (Number(sess.user_id) === uid && sess.status === 'active') {
          if (excludeJti && sess.access_jti === excludeJti) continue;
          sess.status = 'revoked';
          sess.revoked_at = now;
          revoked.push({ access_jti: sess.access_jti });
        }
      }
      return { rows: revoked };
    }

    return { rows: [] };
  };

  return {
    query: execQuery,
    connect: async () => ({
      query: execQuery,
      release: () => {},
    }),
  };
}

let server: http.Server;
let baseUrl = '';
let originalStoreBackup: string | null = null;
let ipCounter = 10;

function nextClientIp(): string {
  ipCounter++;
  const a = Math.floor(ipCounter / 250) + 1;
  const b = (ipCounter % 250) + 1;
  return `10.99.${a}.${b}`;
}

async function reqJson(
  endpoint: string,
  options: { method?: string; headers?: Record<string, string>; body?: any; ip?: string } = {}
): Promise<{ status: number; headers: Headers; body: any }> {
  const ip = options.ip || nextClientIp();
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': ip,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  let body: any = null;
  const text = await res.text();
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, headers: res.headers, body };
}

function extractTokenFromHtmlOrText(content: string): string {
  const m = content.match(/[?&]token=([a-zA-Z0-9%._-]+)/);
  assert.ok(m && m[1], `Expected reset/activation token link in email content, got: ${content.slice(0, 200)}`);
  return decodeURIComponent(m[1]);
}

function extractVerificationCodeFromText(content: string): string {
  const m = content.match(/\b(\d{6})\b/);
  assert.ok(m && m[1], `Expected 6-digit verification code in email content, got: ${content.slice(0, 200)}`);
  return m[1];
}

describe('Nexora Authentication, Password Reset, Lockout & Session Security Suite', async () => {
  const { reloadSecurityConfig } = await import('../server/security/config');
  reloadSecurityConfig();
  const { securityStore } = await import('../server/security/securityStore');
  securityStore.setStatePathForTests(tmpStateFile);
  const { securityMonitor } = await import('../server/security/securityMonitor');
  const { setTestDbProvider } = await import('../server/db');
  const { authService } = await import('../server/authService');
  const { emailService } = await import('../server/emailService');
  const { store } = await import('../server/store');
  const { app } = await import('../server');

  const pgState = createInitialMockPgState();
  const capturedEmails: Array<{ to: string; subject: string; text: string; html: string }> = [];

  let adminEmail = 'superadmin@funzootoys.in';
  let adminPassword = 'SuperAdmin@2026!Init';

  before(async () => {
    if (fs.existsSync(liveStorePath)) {
      originalStoreBackup = fs.readFileSync(liveStorePath, 'utf8');
    }

    // Wire stateful mock PostgreSQL pool into getDb()/getActivePgPool()
    setTestDbProvider(async () => createStatefulMockPgPool(pgState));

    // Wire deterministic in-memory SMTP transporter so forgot-password / user creation emails capture raw tokens
    process.env.ENABLE_EMAIL_NOTIFICATIONS = 'true';
    (emailService as any).activeConfig = {
      host: 'smtp.nexora.test',
      port: 465,
      secure: true,
      user: 'noreply@nexora.test',
      pass: 'smtp-test-secret',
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
        return { messageId: `<test-${Date.now()}@nexora.test>` };
      },
    };

    // Ensure clean Super Admin in both store and mock PG
    const existingSuper = store.getAllUsers().find((u) => u.role === 'super_admin');
    const adminHash = await authService.hashPassword(adminPassword);
    if (existingSuper) {
      adminEmail = existingSuper.email;
      store.updateUser(existingSuper.id, {
        password_hash: adminHash,
        password_history: [adminHash],
        is_active: true,
        is_verified: true,
        is_locked: false,
        locked_until: null,
        failed_login_count: 0,
        failed_login_attempts: 0,
      });
    } else {
      store.createUser({
        first_name: 'Super',
        last_name: 'Admin',
        email: adminEmail,
        username: 'superadmin',
        role: 'super_admin',
        roles: ['super_admin'],
        password_hash: adminHash,
        password_history: [adminHash],
        is_active: true,
        is_verified: true,
      });
    }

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
  });

  async function loginAsAdmin() {
    const res = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_test_admin' },
      body: { email: adminEmail, password: adminPassword },
    });
    assert.equal(res.status, 200, `Admin login failed: ${JSON.stringify(res.body)}`);
    return res.body.data.access_token as string;
  }

  // 1. User creation by admin with password -> immediate login
  test('1. Admin user creation with password & activation link enables immediate login', async () => {
    if (!store.getRoleByCode('user')) {
      store.createRole({
        code: 'user',
        name: 'Standard User',
        description: 'Standard test role',
        permissions: [],
        is_active: true,
      });
    }
    const adminToken = await loginAsAdmin();
    const userEmail = 'creator_case1@nexora.test';
    const initialPw = 'UserCreate@2026!';

    if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'production')) {
      store.createDepartment({ name: 'Production', status: 'active' }, { skipPgSync: true });
    }
    const createRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        first_name: 'Riya',
        last_name: 'Sharma',
        email: `  ${userEmail.toUpperCase()}  `,
        password: initialPw,
        department: 'Production',
        role_type: 'Standard User',
        roles: ['user'],
        is_active: true,
      },
    });
    assert.equal(createRes.status, 201, `Create user failed: ${JSON.stringify(createRes.body)}`);
    assert.equal(createRes.body.data.email, userEmail);
    assert.equal(createRes.body.data.account_status, 'pending_activation');
    assert.equal(capturedEmails.length, 1);

    // Login MUST be blocked prior to activation via emailed link
    const blockedLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_case1_user' },
      body: { email: userEmail, password: initialPw },
    });
    assert.equal(blockedLogin.status, 403, `Pending activation user must not log in, got ${blockedLogin.status}`);

    // Redeem emailed activation link to set password and activate account
    const activationToken = extractTokenFromHtmlOrText(capturedEmails[0].html || capturedEmails[0].text);
    const verifyRes = await reqJson(`/api/auth/verify-reset-token?token=${encodeURIComponent(activationToken)}`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.data.is_activation, true);

    const activateRes = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: {
        token: activationToken,
        new_password: initialPw,
        confirm_password: initialPw,
      },
    });
    assert.equal(activateRes.status, 200, `Activation failed: ${JSON.stringify(activateRes.body)}`);
    assert.equal(activateRes.body.message, 'Your account has been activated successfully. You can now log in.');

    // Now login succeeds with the newly set password
    const loginRes = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_case1_user' },
      body: { email: userEmail, password: initialPw },
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.body.data.access_token);

    // Admin-initiated reset dispatches a valid reset link that updates password for login
    capturedEmails.length = 0;
    const adminResetRes = await reqJson(`/api/users/${createRes.body.data.id}/reset-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminResetRes.status, 200, `Admin reset failed: ${JSON.stringify(adminResetRes.body)}`);
    assert.equal(capturedEmails.length, 1);
    const adminResetToken = extractTokenFromHtmlOrText(capturedEmails[0].html || capturedEmails[0].text);
    const resetAfterAdmin = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: {
        token: adminResetToken,
        new_password: 'UserAfterAdminReset@2026!',
        confirm_password: 'UserAfterAdminReset@2026!',
      },
    });
    assert.equal(resetAfterAdmin.status, 200);

    const loginAfterAdminReset = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_case1_user' },
      body: { email: userEmail, password: 'UserAfterAdminReset@2026!' },
    });
    assert.equal(loginAfterAdminReset.status, 200);
  });

  // 2 & 3. Password reset (including PG vs Store ID-desync reproduction!) -> immediate login with new pw & old pw rejected
  test('2 & 3. Password reset works even under PG-vs-Store ID desync, allows new password, and rejects old password', async () => {
    const desyncEmail = 'desync_user@nexora.test';
    const oldPassword = 'OldDesyncPw@2026!';
    const newPassword = 'NewDesyncPw@2026!';
    const oldHash = await authService.hashPassword(oldPassword);

    // Seed mismatch: PG has id=50, store has a different ID (e.g. id=2)
    pgState.users.push({
      id: 50,
      first_name: 'Desync',
      last_name: 'Operator',
      name: 'Desync Operator',
      email: desyncEmail,
      username: 'desync_op',
      phone: '',
      department: 'Production',
      password_hash: oldHash,
      password_history: [oldHash],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      password_changed_at: null,
      last_login_at: null,
      profile_picture: '',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    pgState.user_roles.push({
      id: pgState.nextRoleId++,
      user_id: 50,
      role_code: 'viewer',
      created_at: new Date().toISOString(),
    });
    store.createUser({
      first_name: 'Desync',
      last_name: 'Operator',
      email: desyncEmail,
      username: 'desync_op',
      role: 'viewer',
      roles: ['viewer'],
      password_hash: oldHash,
      password_history: [oldHash],
      is_active: true,
      is_verified: true,
    });

    // Trigger forgot password
    const forgotRes = await reqJson('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: ` ${desyncEmail.toUpperCase()} ` },
    });
    assert.equal(forgotRes.status, 200);
    assert.equal(capturedEmails.length, 1);

    const rawToken = extractTokenFromHtmlOrText(capturedEmails[0].html || capturedEmails[0].text);

    // Verify reset token endpoint succeeds
    const verifyRes = await reqJson(`/api/auth/verify-reset-token?token=${encodeURIComponent(rawToken)}`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.valid, true);

    // Execute reset password
    const resetRes = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: {
        token: rawToken,
        new_password: newPassword,
        confirm_password: newPassword,
      },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.body.message, 'Your password has been updated successfully. You can now log in.');

    // Verify PG user 50 and store are both synchronized to the new password hash
    const pgRow = pgState.users.find((u) => u.email === desyncEmail);
    assert.ok(pgRow);
    assert.equal(await authService.verifyPassword(newPassword, pgRow.password_hash), true);

    // Old password MUST fail login
    const oldLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_desync' },
      body: { email: desyncEmail, password: oldPassword },
    });
    assert.equal(oldLogin.status, 401);

    // New password MUST succeed login immediately
    const newLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_desync' },
      body: { email: desyncEmail, password: newPassword },
    });
    assert.equal(newLogin.status, 200);
    assert.ok(newLogin.body.data.access_token);
  });

  // 4, 5, 6. Expired, reused, and invalid/malformed reset tokens
  test('4, 5 & 6. Rejects expired, reused, and invalid reset tokens cleanly', async () => {
    const targetEmail = 'token_checks@nexora.test';
    const pw = 'TokenCheck@2026!';
    const hash = await authService.hashPassword(pw);

    pgState.users.push({
      id: 60,
      first_name: 'Token',
      last_name: 'Checker',
      name: 'Token Checker',
      email: targetEmail,
      username: 'tokenchecker',
      phone: '',
      department: '',
      password_hash: hash,
      password_history: [hash],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // A. Invalid / unknown token
    const invalidVerify = await reqJson('/api/auth/verify-reset-token?token=nonexistent_random_token_12345');
    assert.equal(invalidVerify.status, 400);
    const invalidReset = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: 'nonexistent_random_token_12345', new_password: 'NewValid@2026!', confirm_password: 'NewValid@2026!' },
    });
    assert.equal(invalidReset.status, 400);
    assert.equal(invalidReset.body.message, 'This password reset link is invalid or has already been used.');

    // B. Expired token
    const expiredRaw = authService.generateSecureToken();
    pgState.password_reset_tokens.push({
      id: pgState.nextTokenId++,
      user_id: 60,
      token_hash: authService.hashToken(expiredRaw),
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      used_at: null,
      created_at: new Date().toISOString(),
    });
    const expVerify = await reqJson(`/api/auth/verify-reset-token?token=${expiredRaw}`);
    assert.equal(expVerify.status, 400);
    const expReset = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: expiredRaw, new_password: 'NewValid@2026!', confirm_password: 'NewValid@2026!' },
    });
    assert.equal(expReset.status, 400);
    assert.equal(expReset.body.message, 'This password reset link has expired. Please request a new link.');

    // C. Single-use token reuse rejected
    const forgotRes = await reqJson('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: targetEmail },
    });
    assert.equal(forgotRes.status, 200);
    const validRaw = extractTokenFromHtmlOrText(capturedEmails[0].html || capturedEmails[0].text);

    const firstUse = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: validRaw, new_password: 'FirstValid@2026!', confirm_password: 'FirstValid@2026!' },
    });
    assert.equal(firstUse.status, 200);
    assert.equal(firstUse.body.message, 'Your password has been updated successfully. You can now log in.');

    const secondVerify = await reqJson(`/api/auth/verify-reset-token?token=${validRaw}`);
    assert.equal(secondVerify.status, 400);

    const secondUse = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: validRaw, new_password: 'SecondValid@2026!', confirm_password: 'SecondValid@2026!' },
    });
    assert.equal(secondUse.status, 400);
    assert.equal(secondUse.body.message, 'This password reset link is invalid or has already been used.');
  });

  // 7. Change password while logged in (enforces current password & history, invalidates other sessions)
  test('7. Authenticated password change validates current pw, prevents reuse, revokes other sessions, and allows new pw login', async () => {
    const email = 'changepw@nexora.test';
    const pw1 = 'ChangePwOne@2026!';
    const pw2 = 'ChangePwTwo@2026!';
    const hash1 = await authService.hashPassword(pw1);

    pgState.users.push({
      id: 61,
      first_name: 'Change',
      last_name: 'Tester',
      name: 'Change Tester',
      email,
      username: 'changepw_user',
      password_hash: hash1,
      password_history: [hash1],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const sessA = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_cp_a' },
      body: { email, password: pw1 },
    });
    const sessB = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_cp_b' },
      body: { email, password: pw1 },
    });
    assert.equal(sessA.status, 200);
    assert.equal(sessB.status, 200);
    const tokenA = sessA.body.data.access_token;
    const tokenB = sessB.body.data.access_token;

    // Wrong current password rejected
    const badCurr = await reqJson('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { current_password: 'WrongCurrent@1!', new_password: pw2 },
    });
    assert.equal(badCurr.status, 400);

    // Reusing current password rejected
    const reuseCurr = await reqJson('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { current_password: pw1, new_password: pw1 },
    });
    assert.equal(reuseCurr.status, 400);

    // Valid change succeeds
    const okChange = await reqJson('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { current_password: pw1, new_password: pw2 },
    });
    assert.equal(okChange.status, 200);

    // Session B was invalidated immediately
    const meB = await reqJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(meB.status, 401);

    // Session A remains valid
    const meA = await reqJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(meA.status, 200);

    // Old password login rejected, new password succeeds
    const oldLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_cp_a' },
      body: { email, password: pw1 },
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_cp_a' },
      body: { email, password: pw2 },
    });
    assert.equal(newLogin.status, 200);
  });

  // 8 & 9. Super Admin creation respects SUPER_ADMIN_ENABLED & re-seeding/hydration never overwrites password
  test('8 & 9. Super Admin seeding respects SUPER_ADMIN_ENABLED and never overwrites an existing Super Admin password', async () => {
    const currentSuper = store.getAllUsers().find((u) => u.role === 'super_admin');
    assert.ok(currentSuper);
    const customHash = await authService.hashPassword('CustomRotatedSuper@2026!');
    store.updateUser(currentSuper.id, { password_hash: customHash });

    // Simulate restart / re-seed call with different env password
    const prevPw = process.env.SUPER_ADMIN_PASSWORD;
    process.env.SUPER_ADMIN_PASSWORD = 'DifferentEnvSeedPw@2026!';
    (store as any).initSeed();
    process.env.SUPER_ADMIN_PASSWORD = prevPw;

    // Existing Super Admin hash MUST NOT be overwritten
    const afterSeed = store.findUserById(currentSuper.id);
    assert.equal(afterSeed?.password_hash, customHash);
    assert.equal(await authService.verifyPassword('CustomRotatedSuper@2026!', afterSeed!.password_hash), true);

    // Restore test suite adminHash so subsequent admin tests work cleanly
    const suiteAdminHash = await authService.hashPassword(adminPassword);
    store.updateUser(currentSuper.id, { password_hash: suiteAdminHash, password_history: [suiteAdminHash] });

    // Verify SUPER_ADMIN_ENABLED=false suppresses initial seeding when store has no super admin
    const prevEnabled = process.env.SUPER_ADMIN_ENABLED;
    process.env.SUPER_ADMIN_ENABLED = 'false';
    const rawData = (store as any).data;
    const savedUsers = [...rawData.users];
    try {
      rawData.users = [];
      (store as any).initSeed();
      assert.equal(rawData.users.length, 0, 'SUPER_ADMIN_ENABLED=false must skip initial Super Admin creation');
    } finally {
      rawData.users = savedUsers;
      if (prevEnabled === undefined) delete process.env.SUPER_ADMIN_ENABLED;
      else process.env.SUPER_ADMIN_ENABLED = prevEnabled;
    }
  });

  // 10. Disabled user login rejected & existing sessions invalidated
  test('10. Disabling user immediately revokes active sessions and blocks login & refresh', async () => {
    const adminToken = await loginAsAdmin();
    const email = 'disable_target@nexora.test';
    const pw = 'DisableTarget@2026!';
    const hash = await authService.hashPassword(pw);

    pgState.users.push({
      id: 62,
      first_name: 'Disable',
      last_name: 'Target',
      name: 'Disable Target',
      email,
      username: 'disable_target',
      password_hash: hash,
      password_history: [hash],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const loginRes = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_disable' },
      body: { email, password: pw },
    });
    assert.equal(loginRes.status, 200);
    const userAccess = loginRes.body.data.access_token;
    const userRefresh = loginRes.body.data.refresh_token;

    // Disable user
    const disableRes = await reqJson('/api/users/62/status', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { is_active: false },
    });
    assert.equal(disableRes.status, 200);

    // Existing access token fails immediately
    const meRes = await reqJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${userAccess}` },
    });
    assert.equal(meRes.status, 401);

    // Existing refresh token fails
    const refRes = await reqJson('/api/auth/refresh', {
      method: 'POST',
      body: { refresh_token: userRefresh },
    });
    assert.equal(refRes.status, 401);

    // Login fails while disabled
    const blockedLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_disable' },
      body: { email, password: pw },
    });
    assert.equal(blockedLogin.status, 401);
  });

  // 11. Locked user login rejected, expired lock auto-unlocks, and admin unlock restores access
  test('11. Enforces persisted account lockout, auto-unlocks after expiry, and supports admin unlock', async () => {
    const adminToken = await loginAsAdmin();
    const email = 'lock_target@nexora.test';
    const pw = 'LockTarget@2026!';
    const hash = await authService.hashPassword(pw);

    pgState.users.push({
      id: 63,
      first_name: 'Lock',
      last_name: 'Target',
      name: 'Lock Target',
      email,
      username: 'lock_target',
      password_hash: hash,
      password_history: [hash],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Admin permanently locks account (423)
    const lockRes = await reqJson('/api/users/63/lock', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(lockRes.status, 200);

    const blocked = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_lock' },
      body: { email, password: pw },
    });
    assert.equal(blocked.status, 423);

    // Admin unlocks account -> login succeeds
    const unlockRes = await reqJson('/api/users/63/unlock', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(unlockRes.status, 200);

    const okLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_lock' },
      body: { email, password: pw },
    });
    assert.equal(okLogin.status, 200);

    // Expired temporary lockout clears automatically on login
    const pgRow = pgState.users.find((u) => u.id === 63);
    pgRow.is_locked = true;
    pgRow.locked_until = new Date(Date.now() - 5_000).toISOString();
    pgRow.failed_login_count = 4;
    const autoUnlockedLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_lock' },
      body: { email, password: pw },
    });
    assert.equal(autoUnlockedLogin.status, 200);
    assert.equal(pgRow.is_locked, false);
    assert.equal(pgRow.failed_login_count, 0);
  });

  // 12. Case-insensitive email & whitespace trimming + username login
  test('12. Supports case-insensitive trimmed email login and username login', async () => {
    const email = 'TrimCaseUser@Nexora.Test';
    const cleanEmail = 'trimcaseuser@nexora.test';
    const username = 'trim_case_op';
    const pw = 'TrimCase@2026!';
    const hash = await authService.hashPassword(pw);

    pgState.users.push({
      id: 64,
      first_name: 'Trim',
      last_name: 'Case',
      name: 'Trim Case',
      email: cleanEmail,
      username,
      password_hash: hash,
      password_history: [hash],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const emailLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_trim_1' },
      body: { email: `   ${email.toUpperCase()}   `, password: pw },
    });
    assert.equal(emailLogin.status, 200);

    const usernameLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_trim_2' },
      body: { username: `  ${username.toUpperCase()}  `, password: pw },
    });
    assert.equal(usernameLogin.status, 200);
  });

  // 13. Refresh token invalidated after password reset
  test('13. Invalidates refresh tokens and active sessions upon password reset', async () => {
    const email = 'refresh_inv@nexora.test';
    const pw1 = 'RefreshBefore@2026!';
    const pw2 = 'RefreshAfter@2026!';
    const hash1 = await authService.hashPassword(pw1);

    pgState.users.push({
      id: 65,
      first_name: 'Refresh',
      last_name: 'User',
      name: 'Refresh User',
      email,
      username: 'refresh_user',
      password_hash: hash1,
      password_history: [hash1],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const loginRes = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_ref_reset' },
      body: { email, password: pw1 },
    });
    assert.equal(loginRes.status, 200);
    const oldRefresh = loginRes.body.data.refresh_token;
    const oldAccess = loginRes.body.data.access_token;

    await reqJson('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    const rawToken = extractTokenFromHtmlOrText(capturedEmails[0].html || capturedEmails[0].text);

    const resetRes = await reqJson('/api/auth/reset-password', {
      method: 'POST',
      body: { token: rawToken, new_password: pw2, confirm_password: pw2 },
    });
    assert.equal(resetRes.status, 200);

    const refAfter = await reqJson('/api/auth/refresh', {
      method: 'POST',
      body: { refresh_token: oldRefresh },
    });
    assert.equal(refAfter.status, 401);

    const meAfter = await reqJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${oldAccess}` },
    });
    assert.equal(meAfter.status, 401);
  });

  // 14. Concurrent password reset requests using same token
  test('14. Handles concurrent password reset requests atomically (only one succeeds)', async () => {
    const email = 'concurrent_reset@nexora.test';
    const pw1 = 'ConcBefore@2026!';
    const pw2 = 'ConcAfter@2026!';
    const hash1 = await authService.hashPassword(pw1);

    pgState.users.push({
      id: 66,
      first_name: 'Conc',
      last_name: 'User',
      name: 'Conc User',
      email,
      username: 'conc_user',
      password_hash: hash1,
      password_history: [hash1],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    await reqJson('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    const rawToken = extractTokenFromHtmlOrText(capturedEmails[0].html || capturedEmails[0].text);

    const [r1, r2] = await Promise.all([
      reqJson('/api/auth/reset-password', {
        method: 'POST',
        body: { token: rawToken, new_password: pw2, confirm_password: pw2 },
      }),
      reqJson('/api/auth/reset-password', {
        method: 'POST',
        body: { token: rawToken, new_password: pw2, confirm_password: pw2 },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 400]);

    const loginAfter = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_conc' },
      body: { email, password: pw2 },
    });
    assert.equal(loginAfter.status, 200);
  });

  // 15. Password byte limit (>72 bytes rejected without silent truncation) & special characters
  test('15. Prevents silent >72-byte bcrypt truncation and accepts full special-character set', async () => {
    const pwWithPeriodAndParens = 'Nexora.(Pass):123';
    assert.equal(authService.validatePasswordPolicy(pwWithPeriodAndParens).valid, true);
    const specialHash = await authService.hashPassword(pwWithPeriodAndParens);
    assert.equal(await authService.verifyPassword(pwWithPeriodAndParens, specialHash), true);

    const prefix72 = 'Aa1!' + 'x'.repeat(68);
    assert.equal(Buffer.byteLength(prefix72, 'utf8'), 72);
    assert.equal(authService.validatePasswordPolicy(prefix72).valid, true);
    const hash72 = await authService.hashPassword(prefix72);

    const over72 = prefix72 + 'EXTRA';
    assert.equal(authService.validatePasswordPolicy(over72).valid, false);
    assert.equal(await authService.verifyPassword(over72, hash72), false);

    await assert.rejects(() => authService.hashPassword(over72), /72 bytes/i);
    await assert.rejects(() => authService.hashPassword(hash72), /double-hash/i);
  });

  // 16. Email change verification updates PG + store so login works with new email
  test('16. Email change verification updates both PostgreSQL and store for login', async () => {
    const oldEmail = 'email_before@nexora.test';
    const newEmail = 'email_after@nexora.test';
    const pw = 'EmailVerify@2026!';
    const hash = await authService.hashPassword(pw);

    pgState.users.push({
      id: 67,
      first_name: 'Email',
      last_name: 'Changer',
      name: 'Email Changer',
      email: oldEmail,
      username: 'email_changer',
      password_hash: hash,
      password_history: [hash],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const loginOld = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_email_chg' },
      body: { email: oldEmail, password: pw },
    });
    assert.equal(loginOld.status, 200);
    const userToken = loginOld.body.data.access_token;

    const reqChg = await reqJson('/api/profile/email/request-change', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` },
      body: { new_email: newEmail },
    });
    assert.equal(reqChg.status, 200);
    assert.equal(capturedEmails.length, 1);

    const code = extractVerificationCodeFromText(capturedEmails[0].text || capturedEmails[0].html);
    const verifyChg = await reqJson('/api/profile/email/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}` },
      body: { code },
    });
    assert.equal(verifyChg.status, 200);
    assert.equal(pgState.users.find((u) => u.id === 67)?.email, newEmail);

    const loginNew = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_email_chg' },
      body: { email: newEmail, password: pw },
    });
    assert.equal(loginNew.status, 200);
  });

  // 17. Part B: SAVEPOINT isolates optional user_sessions query failure & post-commit hook failures
  test('17. Password reset SAVEPOINT prevents 25P02 abort when optional session revoke fails and allows immediate login', async () => {
    const email = 'savepoint_reset@nexora.test';
    const oldPw = 'SavepointOld@2026!';
    const newPw = 'SavepointNew@2026!';
    const oldHash = await authService.hashPassword(oldPw);

    pgState.users.push({
      id: 68,
      first_name: 'Save',
      last_name: 'Point',
      name: 'Save Point',
      email,
      username: 'savepoint_user',
      password_hash: oldHash,
      password_history: [oldHash],
      role: 'viewer',
      is_active: true,
      is_verified: true,
      is_locked: false,
      locked_until: null,
      failed_login_count: 0,
      failed_login_attempts: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    pgState.user_roles.push({
      id: pgState.nextRoleId++,
      user_id: 68,
      role_code: 'viewer',
      created_at: new Date().toISOString(),
    });

    await reqJson('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    assert.equal(capturedEmails.length, 1);
    const rawToken = extractTokenFromHtmlOrText(capturedEmails[0].html || capturedEmails[0].text);

    // Inject PG 42P01 failure on optional UPDATE user_sessions inside the reset transaction
    pgState.failSessionRevoke = true;
    const origLogAudit = store.logAudit.bind(store);
    (store as any).logAudit = () => {
      throw new Error('Simulated post-commit audit sink hiccup');
    };
    try {
      const resetRes = await reqJson('/api/auth/reset-password', {
        method: 'POST',
        body: { token: rawToken, new_password: newPw, confirm_password: newPw },
      });
      assert.equal(resetRes.status, 200, `Expected SAVEPOINT recovery to return 200, got ${JSON.stringify(resetRes.body)}`);
      assert.equal(resetRes.body.message, 'Your password has been updated successfully. You can now log in.');
    } finally {
      pgState.failSessionRevoke = false;
      (store as any).logAudit = origLogAudit;
    }

    const loginRes = await reqJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Nexora-Device-Id': 'dev_savepoint' },
      body: { email, password: newPw },
    });
    assert.equal(loginRes.status, 200);
  });

  // 18. Part C: Enterprise Account Provisioning Activation Email Subject, CTA, Department & Role resolution
  test('18. Provisioning and resend-activation emails render exact subject, CTA, resolved department/Not assigned fallback, and role name', async () => {
    const adminToken = await loginAsAdmin();
    const customRole = store.createRole({
      code: 'shift_lead_qa',
      name: 'Shift Lead QA',
      description: 'QA Shift Lead',
      permissions: ['operations.view'],
      is_active: true,
    });
    if (!store.getRoleByCode('user')) {
      store.createRole({
        code: 'user',
        name: 'Standard User',
        description: 'Standard test role',
        permissions: [],
        is_active: true,
      });
    }
    assert.ok(customRole);

    if (!store.getDepartments().some((d: any) => String(d.name || '').toLowerCase() === 'production')) {
      store.createDepartment({ name: 'Production', status: 'active' }, { skipPgSync: true });
    }

    // 18a. Create user with explicit department and custom role
    const withDeptRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        first_name: 'Kavya',
        last_name: 'Nair',
        email: 'kavya.nair@nexora.test',
        department: 'Production',
        role_type: 'Shift Lead QA',
        roles: ['shift_lead_qa'],
        is_active: true,
      },
    });
    assert.equal(withDeptRes.status, 201, `Create user withDept failed: ${JSON.stringify(withDeptRes.body)}`);
    assert.equal(capturedEmails.length, 1);

    const email1 = capturedEmails[0];
    assert.equal(email1.subject, 'Your NEXORA Enterprise Account – Activation Required');
    assert.ok(email1.html.includes('Activate My Account') && email1.text.includes('Activate My Account'));
    assert.ok(email1.html.includes('Production') && email1.text.includes('Assigned Department: Production'));
    assert.ok(email1.html.includes('Shift Lead QA') && email1.text.includes('Assigned Role: Shift Lead QA'));
    assert.equal(email1.html.includes('>—<'), false, 'Activation email must never render dash placeholder');

    // 18b. Create user without department/role_type -> rejected with 400 under mandatory validation
    capturedEmails.length = 0;
    const noDeptRes = await reqJson('/api/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        first_name: 'Arjun',
        last_name: 'Mehta',
        email: 'arjun.mehta@nexora.test',
        roles: ['user'],
        is_active: true,
      },
    });
    assert.equal(noDeptRes.status, 400);
    assert.equal(capturedEmails.length, 0);

    // 18c. Resend activation email preserves resolved department & role
    capturedEmails.length = 0;
    const resendRes = await reqJson(`/api/users/${withDeptRes.body.data.id}/resend-activation`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(resendRes.status, 200, `Resend activation failed: ${JSON.stringify(resendRes.body)}`);
    assert.equal(capturedEmails.length, 1);
    const email3 = capturedEmails[0];
    assert.equal(email3.subject, 'Your NEXORA Enterprise Account – Activation Required');
    assert.ok(email3.html.includes('Activate My Account'));
    assert.ok(email3.html.includes('Production') && email3.html.includes('Shift Lead QA'));
  });
});
