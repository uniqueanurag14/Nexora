import dotenv from 'dotenv';
dotenv.config();

import express, { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import pg from 'pg';
import * as XLSX from 'xlsx';
import crypto from 'crypto';
import { store, deriveAccountStatus, SUPER_ADMIN_ONLY_PERMISSIONS, formatDepartmentCode } from './server/store';
import { emailService, resolveConfiguredAppUrl } from './server/emailService';
import { authService } from './server/authService';
import {
  getActivePgPool,
  findAuthUserByIdentifier,
  findAuthUserByEmail,
  findAuthUserById,
  isDbAccountLocked,
  recordDbFailedLogin,
  clearUserLoginFailures,
  issuePasswordResetTokenTx,
  verifyPasswordResetTokenRecord,
  executePasswordResetTx,
  executeChangePasswordTx,
  createUserWithTokenTx,
  updateUserDetailsTx,
  setUserStatusAndSessionsTx,
  setUserLockStateTx,
  verifyPgRefreshSessionActive,
} from './server/authUserRepo';
import { checkPostgresHealth, closeDbPool } from './server/db';
import performanceRouter, {
  handleSseStream,
  getActiveSseClientCount,
  closeAllSseClients,
  broadcastRbacUpdate,
} from './server/performanceRoutes';
import { healthMonitor } from './server/healthMonitor';
import {
  runtimeConfig,
  validateRuntimeEnvironment,
  ensureStorageDirectories,
  getAuthCookieOptions,
} from './server/config/runtimeConfig';
import { securityConfig, validateSecurityEnvironment } from './server/security/config';
import { extractDeviceContext } from './server/security/deviceParser';
import { securityStore } from './server/security/securityStore';
import { auditService } from './server/security/auditService';
import { securityMonitor } from './server/security/securityMonitor';
import { backupService } from './server/security/backupService';
import { mfaService } from './server/security/mfaService';
import { createSecurityRouter } from './server/security/securityRoutes';
import { createBackupRestoreRouter } from './server/security/backupRestoreRoutes';
import { backupSchedulerService } from './server/security/backupSchedulerService';
import { maintenanceModeMiddleware } from './server/security/maintenanceMode';
import { createErpRouter } from './server/erpRoutes';
import { createOperationsPerformanceRouter } from './server/operationsPerformanceRoutes';
import { createDashboardRouter } from './server/dashboardRoutes';
import {
  PRIORITY_MENU_SPECS,
  buildPrioritizedNavigationTree,
  buildFlattenedMenuCatalog,
  getAllMenuCatalogEntries,
  resolveDashboardPersona,
} from './shared/rbacNavigation';
import {
  httpsEnforcementMiddleware,
  requestLoggingMiddleware,
  securityHeadersMiddleware,
  corsPolicyMiddleware,
  csrfOriginProtectionMiddleware,
  createRateLimiter,
  sqliProbeMonitorMiddleware,
  mutatingRouteAuditMiddleware,
  safeErrorHandler,
} from './server/security/middleware';

// Ensure storage directories, validate startup environment, and seed core store
ensureStorageDirectories();
validateRuntimeEnvironment();
store.initSeed();
validateSecurityEnvironment();

function getCliArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

const cliHost = getCliArgValue('--host');
const cliPortRaw = getCliArgValue('--port');
const cliPort = cliPortRaw && /^\d+$/.test(cliPortRaw) ? parseInt(cliPortRaw, 10) : undefined;

export const app = express();
const SERVER_HOST = (cliHost || runtimeConfig.serverHost).trim();
const PORT = cliPort && cliPort >= 1 && cliPort <= 65535 ? cliPort : runtimeConfig.serverPort;
const APP_NAME = runtimeConfig.appName;
const APP_ENV = runtimeConfig.appEnv;

// Configure trusted proxy strictly from TRUST_PROXY (never blindly trust arbitrary proxies)
app.set('trust proxy', runtimeConfig.trustProxy);
app.disable('x-powered-by');

// PostgreSQL Connection Pool (Optional / Resilient)
let pgPool: pg.Pool | null = null;
if (runtimeConfig.databaseUrl && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
  try {
    pgPool = new pg.Pool({
      connectionString: runtimeConfig.databaseUrl,
      max: Math.min(10, runtimeConfig.pgPoolMax),
      connectionTimeoutMillis: runtimeConfig.pgConnectionTimeoutMs,
      idleTimeoutMillis: runtimeConfig.pgIdleTimeoutMs,
      statement_timeout: runtimeConfig.pgStatementTimeoutMs,
      ssl: runtimeConfig.pgSsl,
    });
    pgPool.on('error', (err) => {
      console.warn('[Nexora PG Pool Notice]:', err.message);
    });
  } catch {}
}

// Production HTTPS enforcement, request logging, security headers, CORS & CSRF origin guard
app.use(httpsEnforcementMiddleware);
app.use(requestLoggingMiddleware);
app.use(securityHeadersMiddleware);
app.use(corsPolicyMiddleware);
app.use(csrfOriginProtectionMiddleware);
app.use(express.json({ limit: runtimeConfig.requestBodyLimit }));
app.use(express.urlencoded({ limit: runtimeConfig.requestBodyLimit, extended: true }));
app.use(maintenanceModeMiddleware);

// Sliding-window API rate limiting & SQLi probe telemetry
const globalApiLimiter = createRateLimiter({
  windowMs: securityConfig.apiRateLimitWindowMs,
  maxRequests: securityConfig.apiRateLimitMax,
  keyPrefix: 'api',
});
const authEndpointLimiter = createRateLimiter({
  windowMs: securityConfig.authRateLimitWindowMs,
  maxRequests: securityConfig.authRateLimitMax,
  keyPrefix: 'auth',
  message: 'Too many authentication attempts. Please wait before trying again.',
});
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});
app.use('/api', globalApiLimiter);
app.use('/api', sqliProbeMonitorMiddleware);
app.use('/api', mutatingRouteAuditMiddleware);

// Static uploads directory serving (configurable via UPLOADS_DIR; private dirs are strictly isolated)
const uploadsDir = runtimeConfig.uploadsDir;
const avatarsDir = path.join(uploadsDir, 'avatars');
if (!fs.existsSync(avatarsDir)) {
  fs.mkdirSync(avatarsDir, { recursive: true });
}

app.use('/uploads', (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}, express.static(uploadsDir, { maxAge: '7d', dotfiles: 'deny' }));

// Authentication Middleware
export interface AuthenticatedRequest extends Request {
  user?: {
    id: number;
    email: string;
    username?: string;
    role: string;
    roles?: string[];
    permissions?: string[];
    menus?: string[];
    is_super_admin?: boolean;
    has_active_role?: boolean;
    jti: string;
    session_id?: string;
  };
}

const authenticateToken = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    const dev = extractDeviceContext(req);
    securityMonitor.trackUnauthorizedAccess({
      statusCode: 401,
      ipAddress: dev.ipAddress,
      deviceId: dev.deviceId,
      deviceName: dev.deviceName,
      endpoint: req.originalUrl,
    }).catch(() => {});
    return res.status(401).json({ success: false, message: 'Authentication required. No access token provided.' });
  }

  try {
    const decoded = authService.verifyAccessToken(token);
    const uid = decoded.uid || decoded.id;
    if (decoded.jti && store.isTokenRevoked(decoded.jti)) {
      return res.status(401).json({ success: false, message: 'Session token has been revoked. Please sign in again.' });
    }
    const existingAccount = store.findUserById(uid);
    if (existingAccount) {
      if (!existingAccount.is_active) {
        return res.status(401).json({ success: false, message: 'Account has been deactivated. Please sign in again.' });
      }
      if (
        existingAccount.is_locked &&
        (!existingAccount.locked_until || new Date(existingAccount.locked_until).getTime() > Date.now())
      ) {
        return res.status(401).json({ success: false, message: 'Account is locked. Please contact your administrator.' });
      }
    }

    const liveActiveRoles = existingAccount
      ? store.getUserActiveRoles(existingAccount)
      : (decoded.role && store.getRoleByCode(decoded.role)?.is_active ? [decoded.role] : []);
    const livePerms = existingAccount
      ? store.getUserEffectivePermissions(existingAccount)
      : (liveActiveRoles[0] ? store.getRolePermissions(liveActiveRoles[0]) : []);
    const liveMenus = existingAccount
      ? store.getUserEffectiveMenus(existingAccount)
      : (liveActiveRoles[0] ? store.getRoleMenus(liveActiveRoles[0]) : []);
    const isSuper = liveActiveRoles.includes('super_admin');

    if (decoded.jti) {
      const sessState = securityStore.isSessionActive(decoded.jti);
      if (!sessState.active) {
        return res.status(401).json({ success: false, message: sessState.reason || 'Session is no longer active. Please sign in again.' });
      }
      securityStore.touchSessionActivity(decoded.jti);
      req.user = {
        id: uid,
        email: decoded.sub,
        username: decoded.username,
        role: liveActiveRoles[0] || '',
        roles: liveActiveRoles,
        permissions: livePerms,
        menus: liveMenus,
        is_super_admin: isSuper,
        has_active_role: liveActiveRoles.length > 0,
        jti: decoded.jti,
        session_id: sessState.session?.session_id,
      };
    } else {
      req.user = {
        id: uid,
        email: decoded.sub,
        username: decoded.username,
        role: liveActiveRoles[0] || '',
        roles: liveActiveRoles,
        permissions: livePerms,
        menus: liveMenus,
        is_super_admin: isSuper,
        has_active_role: liveActiveRoles.length > 0,
        jti: decoded.jti,
      };
    }

    next();
  } catch (err: any) {
    const dev = extractDeviceContext(req);
    securityMonitor.trackUnauthorizedAccess({
      statusCode: 401,
      ipAddress: dev.ipAddress,
      deviceId: dev.deviceId,
      deviceName: dev.deviceName,
      endpoint: req.originalUrl,
    }).catch(() => {});
    const msg = err?.name === 'TokenExpiredError'
      ? 'Your session has expired. Please log in again.'
      : 'Invalid or expired authentication token.';
    return res.status(401).json({ success: false, message: msg });
  }
};

const requirePermission = (permissionCode: string) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required.' });
    }

    const user = store.findUserById(req.user.id);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: User account no longer exists.',
      });
    }
    const activeRoles = store.getUserActiveRoles(user);

    if (activeRoles.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: No active role assigned. Contact your administrator.',
      });
    }

    const isSuper = activeRoles.includes('super_admin');
    if (isSuper) {
      return next();
    }

    const perms = store.getUserEffectivePermissions(user);
    const aliases = [permissionCode];
    if (permissionCode.endsWith('.edit')) aliases.push(permissionCode.replace('.edit', '.update'));
    if (permissionCode.endsWith('.update')) aliases.push(permissionCode.replace('.update', '.edit'));
    if (permissionCode.endsWith('.view')) aliases.push(permissionCode.replace('.view', '.read'));
    if (permissionCode.startsWith('categories.')) aliases.push(permissionCode.replace('categories.', 'inventory.'));
    if (permissionCode.startsWith('items.')) aliases.push(permissionCode.replace('items.', 'inventory.'));
    if (permissionCode.startsWith('warehouses.')) aliases.push(permissionCode.replace('warehouses.', 'inventory.'));
    if (permissionCode.startsWith('settings.') || permissionCode === 'settings') {
      if (permissionCode.endsWith('.view')) aliases.push('settings.view');
      if (permissionCode.endsWith('.edit')) aliases.push('settings.edit');
    }

    const hasPerm =
      perms.includes('*') ||
      aliases.some(a => perms.includes(a)) ||
      (permissionCode === 'settings.view' && perms.some(p => p.startsWith('settings.') && p.endsWith('.view')));
    if (!hasPerm) {
      const dev = extractDeviceContext(req);
      store.logAudit({
        user_id: req.user.id,
        user_email: req.user.email,
        action: 'ACCESS_DENIED',
        module: 'Authorization',
        details: `Access denied to [${permissionCode}]. Active roles: ${activeRoles.join(', ')}`,
        ip_address: dev.ipAddress,
      });
      auditService.log({
        req,
        module_name: 'Authorization',
        action_type: 'ACCESS_DENIED',
        status: 'DENIED',
        response_status_code: 403,
        description: `Permission [${permissionCode}] denied for ${req.user.email}`,
      }).catch(() => {});
      securityMonitor.trackUnauthorizedAccess({
        statusCode: 403,
        userId: req.user.id,
        username: req.user.username,
        userEmail: req.user.email,
        ipAddress: dev.ipAddress,
        deviceId: dev.deviceId,
        deviceName: dev.deviceName,
        endpoint: req.originalUrl,
        permission: permissionCode,
      }).catch(() => {});
      return res.status(403).json({
        success: false,
        message: `Forbidden: Missing required authorization [${permissionCode}].`,
      });
    }

    next();
  };
};

const hasAnyAllowedPermission = (req: AuthenticatedRequest, allowed: string[]): boolean => {
  if (!req.user) return false;
  const user = store.findUserById(req.user.id);
  const activeRoles = user
    ? store.getUserActiveRoles(user)
    : (req.user.role && store.getRoleByCode(req.user.role)?.is_active ? [req.user.role] : []);
  if (activeRoles.length === 0) return false;
  if (activeRoles.includes('super_admin')) return true;
  const perms = user ? store.getUserEffectivePermissions(user) : store.getRolePermissions(activeRoles[0]);
  return perms.includes('*') || allowed.some(p => perms.includes(p));
};

const checkStatusTogglePermission = (
  req: AuthenticatedRequest,
  res: Response,
  modulePrefix: 'users' | 'roles' | 'departments',
  enabling: boolean
): boolean => {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Unauthorized: Authentication required.' });
    return false;
  }
  const user = store.findUserById(req.user.id);
  if (!user) {
    res.status(401).json({ success: false, message: 'Unauthorized: User account no longer exists.' });
    return false;
  }
  const activeRoles = store.getUserActiveRoles(user);
  if (activeRoles.length === 0) {
    res.status(403).json({ success: false, message: 'Forbidden: No active role assigned. Contact your administrator.' });
    return false;
  }
  if (activeRoles.includes('super_admin')) return true;

  const perms = store.getUserEffectivePermissions(user);
  if (perms.includes('*')) return true;

  const disablePerm = `${modulePrefix}.disable`;
  const enablePerm = `${modulePrefix}.enable`;
  const allowed = enabling
    ? perms.includes(enablePerm) || (perms.includes(disablePerm) && !store.isPermissionExplicitlyDenied(user.id, enablePerm))
    : perms.includes(disablePerm);

  if (!allowed) {
    res.status(403).json({
      success: false,
      message: `Forbidden: Missing required authorization [${enabling ? enablePerm : disablePerm}].`,
    });
    return false;
  }
  return true;
};

const getMergedRoleTypeOptions = async (): Promise<string[]> => {
  const seen = new Map<string, string>();
  const addVal = (raw?: string | null) => {
    const cleaned = typeof raw === 'string' ? raw.trim() : '';
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) seen.set(key, cleaned);
  };
  for (const opt of store.getRoleTypeOptions()) addVal(opt);
  const db = await getActivePgPool().catch(() => null);
  if (db) {
    try {
      const rRes: any = await db.query(
        `SELECT DISTINCT role_type FROM roles WHERE role_type IS NOT NULL AND TRIM(role_type) <> ''`
      );
      for (const row of rRes.rows || []) addVal(row.role_type);
    } catch {
      // Ignore if column not yet migrated
    }
    try {
      const uRes: any = await db.query(
        `SELECT DISTINCT role_type FROM users WHERE role_type IS NOT NULL AND TRIM(role_type) <> ''`
      );
      for (const row of uRes.rows || []) addVal(row.role_type);
    } catch {
      // Ignore if column not yet migrated
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
};

const parseReportsToUserId = (
  raw: unknown,
  selfUserId?: number
): { value: number | null; error?: string; summary?: { id: number; name: string; email: string; department: string } | null } => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { value: null, summary: null };
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    return { value: null, error: 'Selected reporting person is invalid.' };
  }
  if (selfUserId !== undefined && num === selfUserId) {
    return { value: null, error: 'A user cannot report to themselves.' };
  }
  const summary = store.resolveUserSummary(num);
  if (!summary) {
    return { value: null, error: 'Selected reporting person was not found.' };
  }
  return { value: num, summary };
};

// Mount Performance Router (per-route authentication, RBAC, department scope, and hardware test gating enforced inside performanceRoutes)
app.use('/api/performance', performanceRouter);

// Unified Single-Domain Server-Sent Events Endpoint (https://domain/api/events)
app.get('/api/events', handleSseStream);

// Mount Enterprise Security Center API Router (/api/security/*)
app.use('/api/security', createSecurityRouter({ authenticateToken, requirePermission }));

// Mount Operation-Based Performance, Quality, Readiness, Forecasting & Rewards API Router (/api/operations-engine/*)
app.use('/api/operations-engine', createOperationsPerformanceRouter({ authenticateToken, requirePermission }));

// Mount Dynamic Role-Based & Permission-Based Visual Manufacturing Dashboard API Router (/api/dashboard/*)
app.use('/api/dashboard', createDashboardRouter({ authenticateToken, requirePermission }));

// ==========================================
// REST API ROUTES (/api/*)
// ==========================================

// --- Public Production-Safe Health Probes (No secrets, DB credentials, or internal paths) ---
app.get('/api/health', async (_req, res) => {
  const [pgHealth, storeHealth] = await Promise.all([
    checkPostgresHealth(),
    Promise.resolve(store.checkHealth()),
  ]);
  const isReady = pgHealth.connected || storeHealth.available;
  const overallStatus = pgHealth.connected ? 'healthy' : storeHealth.available ? 'degraded' : 'unhealthy';
  const httpCode = isReady ? 200 : 503;

  res.status(httpCode).json({
    success: isReady,
    status: overallStatus,
    message: overallStatus === 'healthy'
      ? 'Nexora Enterprise Backend API active and connected to PostgreSQL'
      : 'Nexora Backend API running (PostgreSQL database connection unavailable)',
    data: {
      app: APP_NAME,
      status: overallStatus,
      environment: APP_ENV,
      storage_engine: 'postgresql',
      postgresql: pgHealth.connected ? 'connected' : 'unavailable',
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
});

// Authenticated Detailed Administrative Health Endpoint
app.get('/api/health/admin', authenticateToken, requirePermission('settings.view'), async (_req, res) => {
  const [pgHealth, storeHealth] = await Promise.all([
    checkPostgresHealth(),
    Promise.resolve(store.checkHealth()),
  ]);
  const mem = process.memoryUsage();
  res.json({
    success: true,
    data: {
      app: APP_NAME,
      environment: APP_ENV,
      node_env: runtimeConfig.nodeEnv,
      timezone: runtimeConfig.appTimezone,
      https_only: runtimeConfig.httpsOnly,
      secure_cookies: runtimeConfig.secureCookies,
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      storage_engine: 'postgresql',
      postgresql: {
        status: pgHealth.connected ? 'connected' : 'unavailable',
        latency_ms: pgHealth.latency_ms,
        pool_total: pgHealth.pool_total,
        pool_idle: pgHealth.pool_idle,
        pool_waiting: pgHealth.pool_waiting,
        state_store: {
          status: storeHealth.available ? 'available' : 'unavailable',
          writable: storeHealth.writable,
          size_bytes: storeHealth.size_bytes,
          engine: storeHealth.engine,
        },
      },
      sse_active_clients: getActiveSseClientCount(),
      smtp_configured: Boolean(process.env.SMTP_HOST),
      backup_encryption_configured: securityConfig.backupEncryptionKeyConfigured,
      memory_mb: {
        rss: Math.round(mem.rss / 1048576),
        heap_used: Math.round(mem.heapUsed / 1048576),
        heap_total: Math.round(mem.heapTotal / 1048576),
      },
    },
  });
});

app.get('/api/health/liveness', (_req, res) => {
  res.json({
    success: true,
    message: 'Backend process active',
    data: { status: 'ok', app: APP_NAME, uptime_seconds: Math.round(process.uptime()) },
  });
});

app.get('/api/health/readiness', async (_req, res) => {
  const [pgHealth, storeHealth] = await Promise.all([
    checkPostgresHealth(),
    Promise.resolve(store.checkHealth()),
  ]);
  const ready = pgHealth.connected || storeHealth.available;
  res.status(ready ? 200 : 503).json({
    success: ready,
    message: pgHealth.connected ? 'System ready (PostgreSQL connected)' : ready ? 'System ready (degraded)' : 'PostgreSQL unavailable',
    data: {
      status: pgHealth.connected ? 'healthy' : ready ? 'degraded' : 'unhealthy',
      storage_engine: 'postgresql',
      postgresql: pgHealth.connected ? 'connected' : 'unavailable',
      app: APP_NAME,
      env: APP_ENV,
      timestamp: new Date().toISOString(),
    },
  });
});

app.get('/api/branding', (_req, res) => {
  const branding = store.getBrandingConfig();
  res.json({
    success: true,
    message: 'Branding settings retrieved',
    data: {
      app_name: branding.app_name,
      company_name: branding.company_name,
      brand_tagline: branding.brand_tagline,
    },
  });
});

app.get('/api/health/status', async (_req, res) => {
  const pgHealth = await checkPostgresHealth();
  res.json({
    success: true,
    message: 'Operational status retrieved',
    data: {
      app_name: APP_NAME,
      environment: APP_ENV,
      storage_engine: 'postgresql',
      database_connected: pgHealth.connected,
      smtp_configured: !!process.env.SMTP_HOST,
      timezone: runtimeConfig.appTimezone,
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
});

// --- Full System Health Monitor (Live Server & Connection Status) ---
app.get('/api/system/health-monitor', async (_req, res) => {
  try {
    const report = await healthMonitor.runFullCheck();
    res.json({
      success: true,
      data: report,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to execute system health check',
      error: runtimeConfig.isProduction ? 'Health check unavailable' : err.message,
    });
  }
});

// --- Auth Routes (Hardened with Lockout, Device Tracking, Refresh Rotation & Optional MFA) ---
app.post('/api/auth/login', authEndpointLimiter, async (req, res) => {
  const identifier = String(req.body?.username || req.body?.email || req.body?.email_or_username || '').trim();
  const password = String(req.body?.password || '');
  const mfaCode = String(req.body?.mfa_code || '').trim();
  const devCtx = extractDeviceContext(req);
  const ip = devCtx.ipAddress;

  if (!identifier || !password) {
    return res.status(400).json({
      success: false,
      message: 'Email/username and password are required.',
      errors: [
        { field: 'email', message: !identifier ? 'Email or username is required' : '' },
        { field: 'password', message: !password ? 'Password is required' : '' },
      ].filter(e => e.message),
    });
  }

  // Enforce brute-force lockout protection
  const lockCheck = securityMonitor.checkAccountLockout(identifier, ip);
  if (lockCheck.locked) {
    await securityStore.recordLoginEvent({
      user_id: null,
      username: identifier,
      email: identifier.includes('@') ? identifier : null,
      user_role: null,
      session_id: null,
      event_type: 'LOGIN_FAILED',
      login_status: 'LOCKED',
      failure_reason: lockCheck.reason || 'Account locked',
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      device_type: devCtx.deviceType,
      os_name: devCtx.osName,
      os_version: devCtx.osVersion,
      browser_name: devCtx.browserName,
      browser_version: devCtx.browserVersion,
      user_agent: devCtx.userAgent,
      client_source: devCtx.clientSource,
      verified_machine_name: devCtx.verifiedMachineName,
      is_new_device: false,
      is_suspicious: true,
      login_at: new Date().toISOString(),
      logout_at: null,
    });
    res.setHeader('Retry-After', String(lockCheck.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      message: `Too many failed sign-in attempts. Please wait ${Math.ceil(lockCheck.retryAfterSeconds / 60)} minute(s) before retrying.`,
      retry_after_seconds: lockCheck.retryAfterSeconds,
    });
  }

  // Authoritative PostgreSQL-first lookup (syncs relational user & ID into store)
  const { user, db: authDb } = await findAuthUserByIdentifier(identifier);

  const genericAuthError = 'Invalid credentials. Please verify your email/username and password.';

  if (!user) {
    await securityMonitor.recordFailedLoginAttempt({
      identifier,
      ipAddress: ip,
      deviceId: devCtx.deviceId,
      deviceName: devCtx.deviceName,
      reason: 'Account not found',
    });
    await securityStore.recordLoginEvent({
      user_id: null,
      username: identifier,
      email: identifier.includes('@') ? identifier : null,
      user_role: null,
      session_id: null,
      event_type: 'LOGIN_FAILED',
      login_status: 'FAILED',
      failure_reason: 'Invalid credentials',
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      device_type: devCtx.deviceType,
      os_name: devCtx.osName,
      os_version: devCtx.osVersion,
      browser_name: devCtx.browserName,
      browser_version: devCtx.browserVersion,
      user_agent: devCtx.userAgent,
      client_source: devCtx.clientSource,
      verified_machine_name: devCtx.verifiedMachineName,
      is_new_device: false,
      is_suspicious: false,
      login_at: new Date().toISOString(),
      logout_at: null,
    });
    store.logAudit({
      user_id: null,
      user_email: identifier.includes('@') ? identifier : `${identifier}@system`,
      username: identifier,
      action: 'LOGIN_FAILED',
      module: 'Authentication',
      details: `Sign-in failed for identifier "${identifier}"`,
      ip_address: ip,
    });
    await auditService.log({
      req,
      user_id: null,
      username: identifier,
      module_name: 'Authentication',
      action_type: 'LOGIN_FAILED',
      status: 'FAILED',
      response_status_code: 401,
      description: `Failed login attempt for unknown identifier "${identifier}"`,
    });
    return res.status(401).json({ success: false, message: genericAuthError });
  }

  if (user) {
    const dbLock = await isDbAccountLocked(user, authDb);
    if (dbLock.locked) {
      await securityStore.recordLoginEvent({
        user_id: user.id,
        username: user.username,
        email: user.email,
        user_role: user.role,
        session_id: null,
        event_type: 'LOGIN_FAILED',
        login_status: 'LOCKED',
        failure_reason: dbLock.reason || 'Account locked',
        ip_address: ip,
        device_id: devCtx.deviceId,
        device_name: devCtx.deviceName,
        device_type: devCtx.deviceType,
        os_name: devCtx.osName,
        os_version: devCtx.osVersion,
        browser_name: devCtx.browserName,
        browser_version: devCtx.browserVersion,
        user_agent: devCtx.userAgent,
        client_source: devCtx.clientSource,
        verified_machine_name: devCtx.verifiedMachineName,
        is_new_device: false,
        is_suspicious: true,
        login_at: new Date().toISOString(),
        logout_at: null,
      });
      if (!dbLock.permanent && dbLock.retryAfterSeconds > 0) {
        res.setHeader('Retry-After', String(dbLock.retryAfterSeconds));
        return res.status(429).json({
          success: false,
          message: dbLock.reason || 'Account temporarily locked due to repeated failed login attempts.',
          retry_after_seconds: dbLock.retryAfterSeconds,
        });
      }
      return res.status(423).json({
        success: false,
        message: dbLock.reason || 'Account is locked. Please contact your system administrator.',
      });
    }
  }

  const loginAccountStatus = deriveAccountStatus(user);
  if (loginAccountStatus === 'pending_activation') {
    await securityStore.recordLoginEvent({
      user_id: user.id,
      username: user.username,
      email: user.email,
      user_role: user.role,
      session_id: null,
      event_type: 'LOGIN_FAILED',
      login_status: 'PENDING_ACTIVATION',
      failure_reason: 'Account pending activation',
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      device_type: devCtx.deviceType,
      os_name: devCtx.osName,
      os_version: devCtx.osVersion,
      browser_name: devCtx.browserName,
      browser_version: devCtx.browserVersion,
      user_agent: devCtx.userAgent,
      client_source: devCtx.clientSource,
      verified_machine_name: devCtx.verifiedMachineName,
      is_new_device: false,
      is_suspicious: false,
      login_at: new Date().toISOString(),
      logout_at: null,
    });
    store.logAudit({
      user_id: user.id,
      user_email: user.email,
      username: user.username,
      action: 'LOGIN_BLOCKED_PENDING_ACTIVATION',
      module: 'Authentication',
      details: `Sign-in rejected: Account ${user.email} is awaiting activation.`,
      ip_address: ip,
    });
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_PENDING_ACTIVATION',
      message: 'Your account is pending activation. Please open the activation link sent to your email and set your password first.',
    });
  }

  if (!user.is_active || loginAccountStatus === 'disabled') {
    await securityStore.recordLoginEvent({
      user_id: user.id,
      username: user.username,
      email: user.email,
      user_role: user.role,
      session_id: null,
      event_type: 'LOGIN_FAILED',
      login_status: 'INACTIVE_ACCOUNT',
      failure_reason: 'Account inactive or disabled',
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      device_type: devCtx.deviceType,
      os_name: devCtx.osName,
      os_version: devCtx.osVersion,
      browser_name: devCtx.browserName,
      browser_version: devCtx.browserVersion,
      user_agent: devCtx.userAgent,
      client_source: devCtx.clientSource,
      verified_machine_name: devCtx.verifiedMachineName,
      is_new_device: false,
      is_suspicious: true,
      login_at: new Date().toISOString(),
      logout_at: null,
    });
    store.logAudit({
      user_id: user.id,
      user_email: user.email,
      username: user.username,
      action: 'LOGIN_BLOCKED_INACTIVE',
      module: 'Authentication',
      details: `Sign-in rejected: Account ${user.email} is inactive or disabled.`,
      ip_address: ip,
    });
    return res.status(401).json({
      success: false,
      message: 'Your account is disabled. Please contact your administrator.',
    });
  }

  const validPassword = await authService.verifyPassword(password, user.password_hash);
  if (!validPassword) {
    const monAttempt = await securityMonitor.recordFailedLoginAttempt({
      identifier,
      userId: user.id,
      username: user.username,
      email: user.email,
      ipAddress: ip,
      deviceId: devCtx.deviceId,
      deviceName: devCtx.deviceName,
      reason: 'Incorrect password',
    });
    await recordDbFailedLogin(user, authDb, monAttempt.lockedNow).catch((err: any) => {
      console.error('[Auth Failed Login DB Warning]:', err?.message || err);
    });
    await securityStore.recordLoginEvent({
      user_id: user.id,
      username: user.username,
      email: user.email,
      user_role: user.role,
      session_id: null,
      event_type: 'LOGIN_FAILED',
      login_status: 'FAILED',
      failure_reason: 'Invalid credentials',
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      device_type: devCtx.deviceType,
      os_name: devCtx.osName,
      os_version: devCtx.osVersion,
      browser_name: devCtx.browserName,
      browser_version: devCtx.browserVersion,
      user_agent: devCtx.userAgent,
      client_source: devCtx.clientSource,
      verified_machine_name: devCtx.verifiedMachineName,
      is_new_device: false,
      is_suspicious: false,
      login_at: new Date().toISOString(),
      logout_at: null,
    });
    store.logAudit({
      user_id: user.id,
      user_email: user.email,
      username: user.username,
      action: 'LOGIN_FAILED',
      module: 'Authentication',
      details: `Sign-in failed: Incorrect password attempt for account ${user.email}`,
      ip_address: ip,
    });
    await auditService.log({
      req,
      user_id: user.id,
      username: user.username,
      user_email: user.email,
      user_role: user.role,
      module_name: 'Authentication',
      action_type: 'LOGIN_FAILED',
      status: 'FAILED',
      response_status_code: 401,
      description: `Incorrect password attempt for ${user.email}`,
    });
    return res.status(401).json({ success: false, message: genericAuthError });
  }

  // Check if this client device has been explicitly blocked by an administrator
  if (securityStore.isDeviceBlocked(user.id, devCtx.deviceId)) {
    await securityStore.recordLoginEvent({
      user_id: user.id,
      username: user.username,
      email: user.email,
      user_role: user.role,
      session_id: null,
      event_type: 'LOGIN_FAILED',
      login_status: 'BLOCKED_DEVICE',
      failure_reason: 'Device blocked by administrator',
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      device_type: devCtx.deviceType,
      os_name: devCtx.osName,
      os_version: devCtx.osVersion,
      browser_name: devCtx.browserName,
      browser_version: devCtx.browserVersion,
      user_agent: devCtx.userAgent,
      client_source: devCtx.clientSource,
      verified_machine_name: devCtx.verifiedMachineName,
      is_new_device: false,
      is_suspicious: true,
      login_at: new Date().toISOString(),
      logout_at: null,
    });
    await securityMonitor.raiseEvent({
      event_code: 'BLOCKED_DEVICE_LOGIN_ATTEMPT',
      title: 'Blocked Device Attempted Sign-In',
      severity: 'HIGH',
      user_id: user.id,
      username: user.username,
      user_email: user.email,
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      endpoint: '/api/auth/login',
      description: `User ${user.email} attempted to sign in from blocked device "${devCtx.deviceName}" (${ip}).`,
      notifyAdmin: true,
    });
    return res.status(403).json({
      success: false,
      message: 'This device has been blocked by your system administrator. Contact IT Security to restore access.',
    });
  }

  // Optional Administrator TOTP MFA verification if enrolled
  const userMfa = securityStore.getUserMfa(user.id);
  if (userMfa?.enabled && userMfa.secret_encrypted) {
    if (!mfaCode) {
      return res.status(200).json({
        success: false,
        mfa_required: true,
        message: 'Two-factor authentication code is required to complete sign-in.',
      });
    }
    const secret = mfaService.decryptSecret(userMfa.secret_encrypted);
    let mfaOk = mfaService.verifyCode(secret, mfaCode);
    if (!mfaOk && userMfa.recovery_code_hashes.length > 0) {
      const recHash = mfaService.hashRecoveryCode(mfaCode);
      const idx = userMfa.recovery_code_hashes.indexOf(recHash);
      if (idx !== -1) {
        mfaOk = true;
        userMfa.recovery_code_hashes.splice(idx, 1);
        await securityStore.saveUserMfa(userMfa);
      }
    }
    if (!mfaOk) {
      await securityStore.recordLoginEvent({
        user_id: user.id,
        username: user.username,
        email: user.email,
        user_role: user.role,
        session_id: null,
        event_type: 'MFA_FAILED',
        login_status: 'FAILED',
        failure_reason: 'Invalid MFA code',
        ip_address: ip,
        device_id: devCtx.deviceId,
        device_name: devCtx.deviceName,
        device_type: devCtx.deviceType,
        os_name: devCtx.osName,
        os_version: devCtx.osVersion,
        browser_name: devCtx.browserName,
        browser_version: devCtx.browserVersion,
        user_agent: devCtx.userAgent,
        client_source: devCtx.clientSource,
        verified_machine_name: devCtx.verifiedMachineName,
        is_new_device: false,
        is_suspicious: true,
        login_at: new Date().toISOString(),
        logout_at: null,
      });
      return res.status(401).json({ success: false, mfa_required: true, message: 'Invalid authenticator or recovery code.' });
    }
  }

  // Clear brute-force counter and DB lockout/failure count on successful authentication
  securityMonitor.clearFailedLoginAttempts(identifier);
  const jti = `jti_${crypto.randomBytes(16).toString('hex')}`;
  const refresh = authService.generateRefreshToken();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const accessExpSec = authService.getAccessTokenExpirySeconds();
  const expiresAt = new Date(nowMs + accessExpSec * 1000).toISOString();
  const refreshExpiresAt = new Date(nowMs + securityConfig.refreshTokenExpiryDays * 86400 * 1000).toISOString();

  // Register/update client device & detect new device / IP anomalies
  const deviceResult = await securityStore.upsertDevice({
    user_id: user.id,
    username: user.username,
    user_email: user.email,
    device_id: devCtx.deviceId,
    device_name: devCtx.deviceName,
    device_type: devCtx.deviceType,
    os_name: devCtx.osName,
    os_version: devCtx.osVersion,
    browser_name: devCtx.browserName,
    browser_version: devCtx.browserVersion,
    user_agent: devCtx.userAgent,
    client_source: devCtx.clientSource,
    verified_machine_name: devCtx.verifiedMachineName,
    ip_address: ip,
  });

  // Reset failed login counts/lockout and update last_login_at in PostgreSQL + store
  await clearUserLoginFailures(user, authDb, now);

  // Create server-side tracked session (in both enterprise securityStore & legacy store)
  const secSession = await securityStore.createSession({
    user_id: user.id,
    username: user.username,
    user_email: user.email,
    user_role: user.role,
    access_jti: jti,
    refresh_token_hash: refresh.hash,
    device_id: devCtx.deviceId,
    device_name: devCtx.deviceName,
    device_type: devCtx.deviceType,
    os_name: devCtx.osName,
    browser_name: devCtx.browserName,
    ip_address: ip,
    user_agent: devCtx.userAgent,
    client_source: devCtx.clientSource,
    expires_at: expiresAt,
    refresh_expires_at: refreshExpiresAt,
  });

  store.createSession({
    user_id: user.id,
    jti,
    ip_address: ip,
    user_agent: devCtx.userAgent,
  });

  await securityStore.recordLoginEvent({
    user_id: user.id,
    username: user.username,
    email: user.email,
    user_role: user.role,
    session_id: secSession.session_id,
    event_type: 'LOGIN',
    login_status: 'SUCCESS',
    failure_reason: null,
    ip_address: ip,
    device_id: devCtx.deviceId,
    device_name: devCtx.deviceName,
    device_type: devCtx.deviceType,
    os_name: devCtx.osName,
    os_version: devCtx.osVersion,
    browser_name: devCtx.browserName,
    browser_version: devCtx.browserVersion,
    user_agent: devCtx.userAgent,
    client_source: devCtx.clientSource,
    verified_machine_name: devCtx.verifiedMachineName,
    is_new_device: deviceResult.isNewDevice,
    is_suspicious: deviceResult.isNewDevice || deviceResult.ipChanged,
    login_at: now,
    logout_at: null,
  });

  if (deviceResult.isNewDevice) {
    await securityMonitor.raiseEvent({
      event_code: 'NEW_DEVICE_LOGIN',
      title: 'Sign-In Detected from New Device',
      severity: 'MEDIUM',
      user_id: user.id,
      username: user.username,
      user_email: user.email,
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      endpoint: '/api/auth/login',
      description: `User ${user.email} signed in from a previously unseen device "${devCtx.deviceName}" (${ip}).`,
      notifyAdmin: true,
      notifyUserEmail: user.email,
      notifyUserName: `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username,
      cooldownKey: `newdev:${user.id}:${devCtx.deviceId}`,
    });
  } else if (deviceResult.ipChanged) {
    await securityMonitor.raiseEvent({
      event_code: 'UNUSUAL_IP_CHANGE',
      title: 'Device IP Address Changed on Sign-In',
      severity: 'LOW',
      user_id: user.id,
      username: user.username,
      user_email: user.email,
      ip_address: ip,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      endpoint: '/api/auth/login',
      description: `Device "${devCtx.deviceName}" for ${user.email} signed in from a different IP (${ip}).`,
    });
  }

  // Audit logs (both tamper-evident enterprise log and legacy store log)
  store.logAudit({
    user_id: user.id,
    user_email: user.email,
    username: user.username,
    action: 'LOGIN_SUCCESS',
    module: 'Authentication',
    details: `User signed in successfully from ${ip} (${devCtx.deviceName})`,
    ip_address: ip,
  });
  await auditService.log({
    req,
    user_id: user.id,
    username: user.username,
    user_email: user.email,
    user_role: user.role,
    session_id: secSession.session_id,
    module_name: 'Authentication',
    action_type: 'LOGIN_SUCCESS',
    entity_type: 'UserSession',
    entity_id: secSession.session_id,
    status: 'SUCCESS',
    response_status_code: 200,
    description: `Authenticated from ${ip} via ${devCtx.deviceName} (${devCtx.clientSource})`,
  });

  // Generate centralized JWT token
  const token = authService.signAccessToken({
    sub: user.email,
    uid: user.id,
    id: user.id,
    username: user.username,
    role: user.role,
    jti,
  });

  const loginActiveRoles = store.getUserActiveRoles(user);
  const safeUser = {
    id: user.id,
    first_name: user.first_name,
    last_name: user.last_name,
    name: `${user.first_name} ${user.last_name}`,
    email: user.email,
    username: user.username,
    phone: user.phone || '',
    department: user.department || '',
    profile_picture: user.profile_picture || '',
    role: loginActiveRoles[0] || '',
    roles: loginActiveRoles,
    active_roles: loginActiveRoles,
    has_active_role: loginActiveRoles.length > 0,
    is_active: user.is_active,
    is_verified: user.is_verified,
    account_status: deriveAccountStatus(user),
    activated_at: user.activated_at || null,
    mfa_enabled: Boolean(userMfa?.enabled),
    last_login_at: now,
    created_at: user.created_at,
    permissions: store.getUserEffectivePermissions(user),
    menus: store.getUserEffectiveMenus(user),
    data_scope: store.getUserDataScope(user.id),
    has_user_overrides: store.hasUserAccessOverrides(user.id),
  };

  res.cookie(
    'nexora_refresh_token',
    refresh.raw,
    getAuthCookieOptions(securityConfig.refreshTokenExpiryDays * 86400 * 1000)
  );

  return res.json({
    success: true,
    message: 'Authentication successful.',
    data: {
      user: safeUser,
      access_token: token,
      refresh_token: refresh.raw,
      session_id: secSession.session_id,
      token_type: 'bearer',
      expires_in_seconds: accessExpSec,
    },
  });
});

function readRefreshCookie(req: Request): string {
  const raw = req.headers.cookie || '';
  const match = raw.match(/(?:^|;\s*)nexora_refresh_token=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

// Refresh Token Rotation Endpoint (with automatic reuse/theft detection)
app.post('/api/auth/refresh', authEndpointLimiter, async (req, res) => {
  const rawRefresh = String(req.body?.refresh_token || readRefreshCookie(req) || '').trim();
  if (!rawRefresh) {
    return res.status(400).json({ success: false, message: 'Refresh token is required.' });
  }

  const oldHash = authService.hashToken(rawRefresh);
  const newJti = `jti_${crypto.randomBytes(16).toString('hex')}`;
  const newRefresh = authService.generateRefreshToken();
  const nowMs = Date.now();
  const accessExpSec = authService.getAccessTokenExpirySeconds();
  const expiresAt = new Date(nowMs + accessExpSec * 1000).toISOString();
  const refreshExpiresAt = new Date(nowMs + securityConfig.refreshTokenExpiryDays * 86400 * 1000).toISOString();

  const rotated = await securityStore.rotateRefreshToken({
    refreshTokenHash: oldHash,
    newAccessJti: newJti,
    newRefreshTokenHash: newRefresh.hash,
    newExpiresAt: expiresAt,
    newRefreshExpiresAt: refreshExpiresAt,
  });

  if (!('session' in rotated)) {
    if (rotated.compromised && rotated.userId) {
      store.revokeAllUserSessions(rotated.userId);
      await securityMonitor.raiseEvent({
        event_code: 'REFRESH_TOKEN_REUSE_COMPROMISE',
        title: 'CRITICAL: Refresh Token Reuse Detected — Sessions Terminated',
        severity: 'CRITICAL',
        user_id: rotated.userId,
        ip_address: extractDeviceContext(req).ipAddress,
        endpoint: '/api/auth/refresh',
        description: rotated.reason,
        notifyAdmin: true,
      });
    }
    return res.status(401).json({ success: false, message: rotated.reason });
  }

  const pgSessState = await verifyPgRefreshSessionActive(rotated.session.access_jti);
  if (!pgSessState.active) {
    await securityStore.revokeSessionById(rotated.session.session_id, null, pgSessState.reason || 'Revoked in database');
    return res.status(401).json({ success: false, message: 'Session is no longer active. Please sign in again.' });
  }

  const { user, db: refreshDb } = await findAuthUserById(rotated.session.user_id);
  if (!user || !user.is_active) {
    await securityStore.revokeSessionById(rotated.session.session_id, null, 'User inactive during refresh');
    return res.status(401).json({ success: false, message: 'Account is no longer active.' });
  }
  const dbLockState = await isDbAccountLocked(user, refreshDb);
  if (dbLockState.locked) {
    await securityStore.revokeSessionById(rotated.session.session_id, null, 'User account locked during refresh');
    return res.status(401).json({ success: false, message: 'Account is locked. Please sign in again after unlocking.' });
  }

  const accessToken = authService.signAccessToken({
    sub: user.email,
    uid: user.id,
    id: user.id,
    username: user.username,
    role: user.role,
    jti: newJti,
  });

  res.cookie(
    'nexora_refresh_token',
    newRefresh.raw,
    getAuthCookieOptions(securityConfig.refreshTokenExpiryDays * 86400 * 1000)
  );

  return res.json({
    success: true,
    data: {
      access_token: accessToken,
      refresh_token: newRefresh.raw,
      session_id: rotated.session.session_id,
      token_type: 'bearer',
      expires_in_seconds: accessExpSec,
    },
  });
});

app.post('/api/auth/logout', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const devCtx = extractDeviceContext(req);
  if (req.user?.jti) {
    store.revokeToken(req.user.jti);
    const revoked = await securityStore.revokeSessionById(req.user.jti, req.user.id, 'User signed out', 'logged_out');
    if (revoked) {
      await securityStore.markLoginLogout(revoked.session_id);
    }
    await securityStore.recordLoginEvent({
      user_id: req.user.id,
      username: req.user.username || null,
      email: req.user.email,
      user_role: req.user.role,
      session_id: revoked?.session_id || req.user.session_id || null,
      event_type: 'LOGOUT',
      login_status: 'LOGGED_OUT',
      failure_reason: null,
      ip_address: devCtx.ipAddress,
      device_id: devCtx.deviceId,
      device_name: devCtx.deviceName,
      device_type: devCtx.deviceType,
      os_name: devCtx.osName,
      os_version: devCtx.osVersion,
      browser_name: devCtx.browserName,
      browser_version: devCtx.browserVersion,
      user_agent: devCtx.userAgent,
      client_source: devCtx.clientSource,
      verified_machine_name: devCtx.verifiedMachineName,
      is_new_device: false,
      is_suspicious: false,
      login_at: new Date().toISOString(),
      logout_at: new Date().toISOString(),
    });
    store.logAudit({
      user_id: req.user.id,
      user_email: req.user.email,
      action: 'LOGOUT',
      module: 'Authentication',
      details: 'User terminated active session',
      ip_address: devCtx.ipAddress,
    });
    await auditService.log({
      req,
      module_name: 'Authentication',
      action_type: 'LOGOUT',
      entity_type: 'UserSession',
      entity_id: revoked?.session_id || req.user.jti,
      status: 'SUCCESS',
      response_status_code: 200,
      description: `User ${req.user.email} signed out cleanly`,
    });
  }
  res.clearCookie('nexora_refresh_token', {
    ...getAuthCookieOptions(0),
    maxAge: undefined,
  });
  res.json({ success: true, message: 'Logged out successfully.' });
});

app.get('/api/auth/me', authenticateToken, (req: AuthenticatedRequest, res) => {
  const user = store.findUserById(req.user!.id);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  const activeRoles = store.getUserActiveRoles(user);
  const safeUser = {
    id: user.id,
    first_name: user.first_name,
    last_name: user.last_name,
    name: `${user.first_name} ${user.last_name}`,
    email: user.email,
    username: user.username,
    phone: user.phone || '',
    department: user.department || '',
    profile_picture: user.profile_picture || '',
    role: activeRoles[0] || '',
    roles: activeRoles,
    active_roles: activeRoles,
    has_active_role: activeRoles.length > 0,
    is_active: user.is_active,
    is_verified: user.is_verified,
    account_status: deriveAccountStatus(user),
    activated_at: user.activated_at || null,
    last_login_at: user.last_login_at,
    created_at: user.created_at,
    permissions: store.getUserEffectivePermissions(user),
    menus: store.getUserEffectiveMenus(user),
    data_scope: store.getUserDataScope(user.id),
    has_user_overrides: store.hasUserAccessOverrides(user.id),
  };

  res.json({
    success: true,
    message: 'Session active',
    data: {
      authenticated: true,
      user: safeUser,
    },
  });
});

// --- Password Recovery Rate Limiting ---
interface RateLimitRecord {
  count: number;
  resetAt: number;
}
const forgotPasswordRateLimits = new Map<string, RateLimitRecord>();
const resetPasswordRateLimits = new Map<string, RateLimitRecord>();
const resendActivationRateLimits = new Map<string, RateLimitRecord>();

function checkRateLimit(map: Map<string, RateLimitRecord>, key: string, maxAttempts: number, windowMs: number): boolean {
  const now = Date.now();
  const record = map.get(key);
  if (!record || record.resetAt < now) {
    map.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (record.count >= maxAttempts) {
    return false;
  }
  record.count++;
  return true;
}

// POST /api/auth/forgot-password
app.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body;
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || req.socket.remoteAddress || '127.0.0.1';

  if (!email || typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({
      success: false,
      message: 'Account email address is required.',
    });
  }

  const cleanEmail = email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Please provide a valid email address.',
    });
  }

  // Rate limit: max 5 requests per 15 minutes per email/IP
  const rateLimitKey = `${clientIp}_${cleanEmail}`;
  if (!checkRateLimit(forgotPasswordRateLimits, rateLimitKey, 5, 15 * 60 * 1000)) {
    return res.status(429).json({
      success: false,
      message: 'Too many password reset requests. Please wait 15 minutes before trying again.',
    });
  }

  // Check email service availability before user lookup so responses never enumerate accounts
  if (!emailService.isConfigured()) {
    console.error('[Auth Error] Cannot process forgot-password: SMTP is not configured in server environment.');
    return res.status(503).json({
      success: false,
      message: 'Email delivery service is currently unavailable on the server. Please contact your system administrator.',
    });
  }

  // Authoritative PostgreSQL-first lookup (distinct from performance employees)
  const { user } = await findAuthUserByEmail(cleanEmail);
  const genericConfirmation =
    'If an eligible account exists for this email address, password reset instructions will be sent.';

  // If user does not exist or is inactive/disabled, return generic privacy-preserving confirmation
  if (!user || !user.is_active) {
    return res.json({
      success: true,
      message: genericConfirmation,
    });
  }

  try {
    // Read dynamic reset token expiration setting (default 15 minutes)
    const expirySetting = store.getEffectiveSetting('reset_token_expiry_minutes');
    const expiryMinutes = Math.max(1, Math.min(1440, parseInt(expirySetting?.value || '15', 10) || 15));
    const ttlSeconds = expiryMinutes * 60;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    // Generate secure single-use token and SHA-256 hash
    const rawToken = authService.generateSecureToken();
    const tokenHash = authService.hashToken(rawToken);

    // Atomically persist reset token in PostgreSQL (and mirror to store)
    const { tokenRecord, authoritativeUser } = await issuePasswordResetTokenTx(user, tokenHash, expiresAt, ttlSeconds);

    // Deliver email via SMTP
    const displayName =
      `${authoritativeUser.first_name || ''} ${authoritativeUser.last_name || ''}`.trim() ||
      authoritativeUser.username ||
      authoritativeUser.email;
    const emailResult = await emailService.sendPasswordResetEmail({
      recipientEmail: authoritativeUser.email,
      recipientName: displayName,
      resetToken: rawToken,
      expiresAt: new Date(tokenRecord.expires_at),
      appUrl: resolveConfiguredAppUrl(process.env.NODE_ENV === 'production' ? undefined : `${req.protocol}://${req.get('host')}`),
    });

    if (!emailResult.success) {
      return res.status(503).json({
        success: false,
        message: emailResult.error || 'The email delivery service could not dispatch the reset instructions. Please verify SMTP settings.',
      });
    }

    store.logAudit({
      user_id: authoritativeUser.id,
      user_email: authoritativeUser.email,
      action: 'PASSWORD_RESET_REQUESTED',
      module: 'Authentication',
      details: 'Password recovery email dispatched successfully via SMTP.',
      ip_address: clientIp,
    });

    return res.json({
      success: true,
      message: genericConfirmation,
    });
  } catch (err: any) {
    console.error('[Auth Error] Error processing forgot-password:', err);
    return res.status(500).json({
      success: false,
      message: 'An unexpected error occurred while processing your request. Please try again.',
    });
  }
});

// GET /api/auth/verify-reset-token
app.get('/api/auth/verify-reset-token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const { token } = req.query;

  if (!token || typeof token !== 'string' || !token.trim()) {
    return res.status(400).json({
      success: false,
      valid: false,
      message: 'Password reset token is required.',
    });
  }

  try {
    const check = await verifyPasswordResetTokenRecord(token.trim());
    if (!check.valid || !check.user) {
      return res.status(check.statusCode || 400).json({
        success: false,
        valid: false,
        message: check.message || 'This password reset link is invalid or has expired.',
      });
    }

    // Mask email for user reassurance
    const [local, domain] = check.user.email.split('@');
    const maskedLocal = local.length > 2 ? `${local[0]}${'*'.repeat(local.length - 2)}${local.slice(-1)}` : `${local[0]}*`;
    const maskedEmail = `${maskedLocal}@${domain}`;

    return res.json({
      success: true,
      valid: true,
      data: {
        email: maskedEmail,
        generated_at: check.createdAt,
        expires_at: check.expiresAt,
        is_activation: Boolean(check.isActivation),
      },
      message: check.isActivation ? 'Activation link is valid.' : 'Reset token is valid.',
    });
  } catch (err: any) {
    console.error('[Auth Error] Error verifying reset token:', err);
    return res.status(500).json({
      success: false,
      valid: false,
      message: 'Unable to verify password reset token due to a server error.',
    });
  }
});

// POST /api/auth/reset-password
app.post('/api/auth/reset-password', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  const { token, new_password, confirm_password } = req.body;
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || req.socket.remoteAddress || '127.0.0.1';

  // Rate limit: max 5 reset attempts per 15 minutes per IP
  if (!checkRateLimit(resetPasswordRateLimits, clientIp, 5, 15 * 60 * 1000)) {
    return res.status(429).json({
      success: false,
      message: 'Too many password reset attempts. Please wait 15 minutes before trying again.',
    });
  }

  if (!token || typeof token !== 'string' || !token.trim()) {
    return res.status(400).json({
      success: false,
      message: 'Reset token is required.',
    });
  }

  if (!new_password || typeof new_password !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'New password is required.',
    });
  }

  if (confirm_password !== undefined && new_password !== confirm_password) {
    return res.status(400).json({
      success: false,
      message: 'New password and confirmation password do not match.',
    });
  }

  const complexity = authService.validatePasswordPolicy(new_password);
  if (!complexity.valid) {
    return res.status(400).json({
      success: false,
      message: complexity.message || 'Password does not meet enterprise security requirements.',
      errors: complexity.errors,
    });
  }

  try {
    const result = await executePasswordResetTx({
      rawToken: token.trim(),
      newPassword: new_password,
    });

    if (!result.success || !result.user) {
      return res.status(result.statusCode).json({
        success: false,
        message: result.message,
      });
    }

    const user = result.user;

    // Post-commit audit and confirmation email must never fail or mislead the user after password commit
    try {
      store.logAudit({
        user_id: user.id,
        user_email: user.email,
        action: 'PASSWORD_RESET_SUCCESS',
        module: 'Authentication',
        details: 'User successfully completed password reset/activation. All prior active sessions invalidated.',
        ip_address: clientIp,
      });
      await auditService.log({
        req,
        user_id: user.id,
        user_email: user.email,
        module_name: 'Authentication',
        action_type: 'PASSWORD_RESET_SUCCESS',
        entity_type: 'User',
        entity_id: user.id,
        status: 'SUCCESS',
        description: 'Password reset completed; all prior active sessions forcibly invalidated.',
      });
    } catch (auditErr: any) {
      console.warn('[Auth Notice] Post-commit password reset audit warning:', auditErr?.message || auditErr);
    }

    // Dispatch confirmation email
    try {
      const displayName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username || user.email;
      await emailService.sendPasswordChangedConfirmationEmail({
        recipientEmail: user.email,
        recipientName: displayName,
        changedAt: new Date(),
        appUrl: resolveConfiguredAppUrl(process.env.NODE_ENV === 'production' ? undefined : `${req.protocol}://${req.get('host')}`),
      });
    } catch (emailErr) {
      console.warn('[Auth Notice] Password reset confirmation email notice:', emailErr);
    }

    return res.json({
      success: true,
      is_activation: Boolean(result.isActivation),
      message: result.message,
    });
  } catch (err: any) {
    console.error('[Auth Error] Password reset unexpected failure:', {
      name: err?.name,
      code: err?.code,
      message: err?.message,
      detail: err?.detail,
      constraint: err?.constraint,
      table: err?.table,
      column: err?.column,
    });
    return res.status(500).json({
      success: false,
      message: "We couldn't update your password right now. Please try again later.",
    });
  }
});

app.post('/api/auth/change-password', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const { current_password, new_password } = req.body;
  const userId = req.user!.id;

  if (!current_password || !new_password) {
    return res.status(400).json({
      success: false,
      message: 'Both current password and new password are required.',
    });
  }

  try {
    const result = await executeChangePasswordTx({
      userId,
      currentPassword: current_password,
      newPassword: new_password,
      currentJti: req.user!.jti,
    });

    if (!result.success || !result.user) {
      return res.status(result.statusCode).json({
        success: false,
        message: result.message,
        errors: result.errors,
      });
    }

    const user = result.user;
    const revokedCount = result.revokedCount || 0;

    store.logAudit({
      user_id: userId,
      user_email: user.email,
      action: 'PASSWORD_CHANGE',
      module: 'Profile',
      details: 'User successfully changed account password. Other sessions invalidated.',
      ip_address: req.ip || '127.0.0.1',
    });
    (res.locals as any).__nexoraAudited = true;
    await auditService.log({
      req,
      module_name: 'Profile',
      action_type: 'PASSWORD_CHANGE',
      entity_type: 'User',
      entity_id: userId,
      status: 'SUCCESS',
      description: `User changed password; ${revokedCount} other session(s) forcibly revoked.`,
    });

    // Dispatch confirmation email
    try {
      const displayName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username || user.email;
      await emailService.sendPasswordChangedConfirmationEmail({
        recipientEmail: user.email,
        recipientName: displayName,
        changedAt: new Date(),
        appUrl: process.env.APP_URL || `${req.protocol}://${req.get('host')}`,
      });
    } catch (emailErr) {
      console.warn('[Auth Notice] Password change confirmation email notice:', emailErr);
    }

    return res.json({
      success: true,
      message: result.message,
    });
  } catch (err: any) {
    console.error('[Auth Error] Change password transaction failed:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update password due to a database transaction error. No changes were applied.',
    });
  }
});

// --- Database-Driven Priority Navigation Menu API ---
app.get('/api/navigation/menu', authenticateToken, (req: AuthenticatedRequest, res) => {
  const user = store.findUserById(req.user!.id);
  if (!user) {
    return res.status(401).json({ success: false, message: 'Unauthorized: User account not found.' });
  }
  const activeRoles = store.getUserActiveRoles(user);
  const hasActiveRole = activeRoles.length > 0;
  const isSuper = activeRoles.includes('super_admin');
  const allMenus = store.getNavigationMenus();
  const perms = !hasActiveRole
    ? []
    : isSuper
    ? ['*']
    : store.getUserEffectivePermissions(user);
  const assignedMenuKeys = isSuper
    ? null
    : store.getUserEffectiveMenus(user);

  const tree = buildPrioritizedNavigationTree(allMenus, perms, isSuper, {
    assignedMenuKeys,
    hasActiveRole,
  });

  res.json({
    success: true,
    message: 'Navigation menu retrieved',
    data: tree,
  });
});

// --- User Profile APIs ---
app.get('/api/users/profile', authenticateToken, (req: AuthenticatedRequest, res) => {
  const user = store.findUserById(req.user!.id);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }
  const activeRoles = store.getUserActiveRoles(user);

  res.json({
    success: true,
    message: 'User profile retrieved successfully.',
    data: {
      id: user.id,
      first_name: user.first_name,
      last_name: user.last_name,
      name: `${user.first_name} ${user.last_name}`,
      email: user.email,
      username: user.username,
      phone: user.phone || '',
      department: user.department || '',
      profile_picture: user.profile_picture || '',
      role: activeRoles[0] || '',
      roles: activeRoles,
      has_active_role: activeRoles.length > 0,
      is_active: user.is_active,
      is_verified: user.is_verified,
      last_login_at: user.last_login_at,
      created_at: user.created_at,
    },
  });
});

app.put('/api/users/profile', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const { first_name, last_name, phone, profile_picture } = req.body;
  const userId = req.user!.id;

  const user = store.findUserById(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  // Validate First Name and Last Name if provided (mandatory, non-empty, trimmed)
  let cleanFirst = user.first_name;
  if (first_name !== undefined) {
    cleanFirst = String(first_name).trim();
    if (!cleanFirst) {
      return res.status(400).json({ success: false, message: 'First name is required and cannot be blank.' });
    }
  }

  let cleanLast = user.last_name;
  if (last_name !== undefined) {
    cleanLast = String(last_name).trim();
    if (!cleanLast) {
      return res.status(400).json({ success: false, message: 'Last name is required and cannot be blank.' });
    }
  }

  // Department is centrally controlled by administrators (never self-editable via profile)
  const updated = store.updateUser(userId, {
    first_name: cleanFirst,
    last_name: cleanLast,
    name: `${cleanFirst} ${cleanLast}`.trim(),
    phone: phone !== undefined ? String(phone).trim() : user.phone,
    profile_picture: profile_picture !== undefined ? String(profile_picture).trim() : user.profile_picture,
  });

  if (!updated) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  // Mirror updates to PostgreSQL if connected
  if (pgPool) {
    try {
      await pgPool.query(
        `UPDATE users SET first_name = $1, last_name = $2, phone = $3, profile_picture = $4, updated_at = NOW() WHERE id = $5`,
        [updated.first_name, updated.last_name, updated.phone, updated.profile_picture, userId]
      );
    } catch (pgErr) {
      console.warn('[PostgreSQL Sync Note]', pgErr);
    }
  }

  store.logAudit({
    user_id: userId,
    user_email: updated.email,
    username: updated.username,
    action: 'PROFILE_UPDATED',
    module: 'Profile',
    details: `User updated personal profile (name: ${cleanFirst} ${cleanLast}, phone, avatar).`,
    ip_address: req.ip || '127.0.0.1',
  });

  const activeRoles = store.getUserActiveRoles(updated);
  res.json({
    success: true,
    message: 'Profile updated successfully.',
    data: {
      id: updated.id,
      first_name: updated.first_name,
      last_name: updated.last_name,
      name: `${updated.first_name} ${updated.last_name}`,
      email: updated.email,
      username: updated.username,
      phone: updated.phone || '',
      department: updated.department || '',
      profile_picture: updated.profile_picture || '',
      role: activeRoles[0] || '',
      roles: activeRoles,
      has_active_role: activeRoles.length > 0,
      is_active: updated.is_active,
      is_verified: updated.is_verified,
      last_login_at: updated.last_login_at,
      created_at: updated.created_at,
    },
  });
});

// Dedicated endpoint to upload or link profile picture
app.post('/api/users/profile/picture', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const user = store.findUserById(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  const { image_data, image_url, file_name } = req.body;

  if (!image_data && !image_url) {
    return res.status(400).json({ success: false, message: 'Please provide either an image file or a valid image URL.' });
  }

  let finalPictureUrl = '';

  if (image_url) {
    const cleanUrl = String(image_url).trim();
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://') && !cleanUrl.startsWith('/uploads/')) {
      return res.status(400).json({ success: false, message: 'Profile image URL must start with http://, https://, or /uploads/.' });
    }
    finalPictureUrl = cleanUrl;
  } else if (image_data) {
    let base64Content = String(image_data).trim();
    let ext = 'jpg';

    // Match data URI scheme: data:image/(png|jpeg|jpg|webp);base64,....
    const dataUriMatch = base64Content.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i);
    if (dataUriMatch) {
      const rawExt = dataUriMatch[1].toLowerCase();
      ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
      base64Content = dataUriMatch[2];
    } else if (file_name) {
      const fileExt = path.extname(file_name).toLowerCase().replace('.', '');
      if (['jpg', 'jpeg', 'png', 'webp'].includes(fileExt)) {
        ext = fileExt === 'jpeg' ? 'jpg' : fileExt;
      } else {
        return res.status(400).json({ success: false, message: 'Invalid image format. Allowed formats: JPEG, JPG, PNG, WEBP.' });
      }
    }

    const allowedExts = ['jpg', 'png', 'webp'];
    if (!allowedExts.includes(ext)) {
      return res.status(400).json({ success: false, message: 'Invalid image format. Allowed formats: JPEG, JPG, PNG, WEBP.' });
    }

    try {
      const buffer = Buffer.from(base64Content, 'base64');
      const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
      if (buffer.length > MAX_SIZE_BYTES) {
        return res.status(400).json({ success: false, message: 'Profile picture exceeds the maximum allowed size of 5 MB.' });
      }

      const filename = `avatar_${userId}_${Date.now()}.${ext}`;
      const filePath = path.join(avatarsDir, filename);

      fs.writeFileSync(filePath, buffer);
      finalPictureUrl = `/uploads/avatars/${filename}`;
    } catch (writeErr) {
      console.error('[Profile Picture Write Error]', writeErr);
      return res.status(500).json({ success: false, message: 'Failed to process or save profile picture.' });
    }
  }

  const updated = store.updateUser(userId, {
    profile_picture: finalPictureUrl,
  });

  if (!updated) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  if (pgPool) {
    try {
      await pgPool.query(
        `UPDATE users SET profile_picture = $1, updated_at = NOW() WHERE id = $2`,
        [finalPictureUrl, userId]
      );
    } catch (pgErr) {
      console.warn('[PostgreSQL Sync Note]', pgErr);
    }
  }

  store.logAudit({
    user_id: userId,
    user_email: updated.email,
    username: updated.username,
    action: 'PROFILE_PICTURE_UPDATED',
    module: 'Profile',
    details: `User updated profile picture (${finalPictureUrl.startsWith('/uploads') ? 'Uploaded File' : 'Image URL'}).`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: 'Profile picture updated successfully.',
    data: {
      profile_picture: finalPictureUrl,
      user: {
        id: updated.id,
        first_name: updated.first_name,
        last_name: updated.last_name,
        name: `${updated.first_name} ${updated.last_name}`,
        email: updated.email,
        username: updated.username,
        phone: updated.phone || '',
        department: updated.department || '',
        profile_picture: updated.profile_picture || '',
        role: updated.role,
        is_active: updated.is_active,
        is_verified: updated.is_verified,
        last_login_at: updated.last_login_at,
        created_at: updated.created_at,
      },
    },
  });
});


// Request email change (dispatches 6-digit verification code to the new address)
app.post('/api/profile/email/request-change', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const { new_email } = req.body;
  const userId = req.user!.id;
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || req.socket.remoteAddress || '127.0.0.1';

  if (!new_email || typeof new_email !== 'string') {
    return res.status(400).json({ success: false, message: 'New email address is required.' });
  }

  const cleanEmail = new_email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({ success: false, message: 'Please provide a valid email format.' });
  }

  const user = store.findUserById(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  if (cleanEmail === user.email.toLowerCase()) {
    return res.status(400).json({ success: false, message: 'New email cannot be identical to your current verified email.' });
  }

  // Check if another account is already using this email
  const existingWithEmail = store.findUserByEmail(cleanEmail);
  if (existingWithEmail && existingWithEmail.id !== userId) {
    return res.status(400).json({ success: false, message: 'The specified email address is already in use by another account.' });
  }

  try {
    const { token, code, expires_at } = store.createEmailChangeRequest(userId, cleanEmail);

    // Dispatch verification email
    const displayName = `${user.first_name} ${user.last_name}`.trim() || user.username || 'User';
    await emailService.sendEmailVerificationEmail({
      recipientEmail: cleanEmail,
      recipientName: displayName,
      verificationCode: code,
      verificationToken: token,
      appUrl: process.env.APP_URL || `${req.protocol}://${req.get('host')}`,
    });

    store.logAudit({
      user_id: userId,
      user_email: user.email,
      username: user.username,
      action: 'EMAIL_CHANGE_REQUESTED',
      module: 'Profile',
      details: `Verification request initiated to change email to ${cleanEmail}. Current email remains active until confirmed.`,
      previous_value: user.email,
      updated_value: cleanEmail,
      ip_address: clientIp,
    });

    res.json({
      success: true,
      message: `Verification code sent to ${cleanEmail}. Your current email remains active until confirmed.`,
      data: {
        pending_email: cleanEmail,
        expires_at,
      },
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message || 'Failed to initiate email verification.' });
  }
});

// Verify and confirm email change
app.post('/api/profile/email/verify', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const { code, token } = req.body;
  const tokenOrCode = (code || token || '').trim();
  const userId = req.user!.id;
  const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.ip || req.socket.remoteAddress || '127.0.0.1';

  if (!tokenOrCode) {
    return res.status(400).json({ success: false, message: 'Verification code or token is required.' });
  }

  const user = store.findUserById(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  const previousEmail = user.email;
  const result = store.verifyEmailChange(tokenOrCode);
  if (!result.success || !result.newEmail) {
    return res.status(400).json({ success: false, message: result.message });
  }

  try {
    const db = await getActivePgPool({ requiredInProduction: true });
    if (db) {
      await db.query(
        'UPDATE users SET email = $1, is_verified = TRUE, updated_at = NOW() WHERE id = $2',
        [result.newEmail, userId]
      );
    }
  } catch (dbErr: any) {
    // Roll back store email change if PG update failed
    store.updateUser(userId, { email: previousEmail });
    return res.status(500).json({ success: false, message: 'Failed to update verified email in database.' });
  }

  store.logAudit({
    user_id: userId,
    user_email: result.newEmail,
    username: user.username,
    action: 'EMAIL_CHANGED',
    module: 'Profile',
    details: `Email address successfully updated and verified.`,
    previous_value: previousEmail,
    updated_value: result.newEmail,
    ip_address: clientIp,
  });

  res.json({
    success: true,
    message: 'Email address successfully updated and verified.',
    data: {
      new_email: result.newEmail,
    },
  });
});

// User's own active sessions
app.get('/api/profile/sessions', authenticateToken, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const sessions = store.getUserSessions(userId);

  const formatted = sessions.map(s => ({
    id: s.id,
    ip_address: s.ip_address,
    user_agent: s.user_agent,
    created_at: s.created_at,
    last_active_at: s.last_active_at,
    is_current: s.jti === req.user!.jti,
    is_revoked: s.is_revoked,
  }));

  res.json({
    success: true,
    message: 'Personal active sessions retrieved.',
    data: formatted,
  });
});

// Revoke all other sessions for current user
app.delete('/api/profile/sessions/other', authenticateToken, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const currentJti = req.user!.jti;
  const revokedCount = store.revokeOtherUserSessions(userId, currentJti);

  store.logAudit({
    user_id: userId,
    user_email: req.user!.email,
    action: 'SESSION_REVOKE_OTHERS',
    module: 'Profile',
    details: `User terminated ${revokedCount} other active session(s).`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: `Successfully signed out from ${revokedCount} other active session(s).`,
    revoked_count: revokedCount,
  });
});

// Revoke a specific personal session
app.delete('/api/profile/sessions/:id', authenticateToken, (req: AuthenticatedRequest, res) => {
  const sessionId = parseInt(req.params.id, 10);
  const userId = req.user!.id;
  const userSessions = store.getUserSessions(userId);
  const targetSession = userSessions.find(s => s.id === sessionId);

  if (!targetSession) {
    return res.status(404).json({ success: false, message: 'Session not found in your active sessions.' });
  }

  store.revokeSession(sessionId);

  store.logAudit({
    user_id: userId,
    user_email: req.user!.email,
    action: 'SESSION_REVOKED',
    module: 'Profile',
    details: `User terminated personal session #${sessionId} (${targetSession.ip_address})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: 'Session successfully revoked.',
  });
});

// ==========================================
// USER MANAGEMENT ENDPOINTS (Section 4 & 9)
// ==========================================

// 1. List Users with Search and Filtering
app.get('/api/users', authenticateToken, requirePermission('users.view'), async (req: AuthenticatedRequest, res) => {
  const query = (req.query.search as string) || (req.query.q as string) || '';
  const roleFilter = (req.query.role as string) || '';
  const statusFilter = (req.query.status as string) || '';

  const filtered = store.searchUsers(query, roleFilter, statusFilter);
  const data = filtered.map(u => {
    const rawRoles = Array.isArray(u.roles) ? u.roles.filter(Boolean) : (u.role ? [u.role] : []);
    const activeRoles = store.getUserActiveRoles(u);
    const reportsToSummary = store.resolveUserSummary(u.reports_to_user_id);
    return {
      id: u.id,
      first_name: u.first_name,
      last_name: u.last_name,
      name: `${u.first_name} ${u.last_name}`.trim(),
      email: u.email,
      username: u.username,
      phone: u.phone,
      department: u.department,
      role_type: u.role_type || null,
      reports_to_user_id: u.reports_to_user_id ?? null,
      reports_to_name: reportsToSummary?.name || null,
      reports_to_email: reportsToSummary?.email || null,
      reports_to_department: reportsToSummary?.department || null,
      profile_picture: u.profile_picture || '',
      role: rawRoles[0] || '',
      roles: rawRoles,
      active_roles: activeRoles,
      has_active_role: activeRoles.length > 0,
      is_active: u.is_active,
      is_verified: u.is_verified,
      is_locked: Boolean(u.is_locked),
      account_status: deriveAccountStatus(u),
      activated_at: u.activated_at || null,
      activation_email_sent_at: u.activation_email_sent_at || null,
      has_user_overrides: store.hasUserAccessOverrides(u.id),
      data_scope: store.getUserDataScope(u.id),
      last_login_at: u.last_login_at,
      created_at: u.created_at,
    };
  });

  res.json({
    success: true,
    message: `Retrieved ${data.length} user account(s).`,
    data,
  });
});

// 1b. Eligible Reporting Users (minimal non-sensitive fields for searchable "Reports To" dropdown)
app.get('/api/users/reporting-options', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const allowed = [
    'users.view',
    'users.read',
    'users.create',
    'users.edit',
    'users.update',
    'roles.view',
    'roles.read',
    'roles.create',
    'roles.edit',
    'roles.update',
    'departments.view',
    'departments.manage',
    'performance.view',
    'performance.manage',
  ];
  if (!hasAnyAllowedPermission(req, allowed)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Missing permission required to view reporting users.',
    });
  }

  const search = String(req.query.search || '').trim().toLowerCase();
  const excludeIdRaw = req.query.exclude_id !== undefined ? Number(req.query.exclude_id) : NaN;
  const excludeId = Number.isInteger(excludeIdRaw) && excludeIdRaw > 0 ? excludeIdRaw : null;

  // Optionally map employee IDs from performance_employees when PostgreSQL is reachable
  const empIdByName = new Map<string, string>();
  const empIdByUserId = new Map<number, string>();
  const db = await getActivePgPool().catch(() => null);
  if (db) {
    try {
      const empRes: any = await db.query(
        `SELECT emp_id, name, user_id FROM performance_employees WHERE emp_id IS NOT NULL`
      );
      for (const row of empRes.rows || []) {
        if (row.emp_id && row.user_id) empIdByUserId.set(Number(row.user_id), String(row.emp_id).trim());
        if (row.emp_id && row.name) empIdByName.set(String(row.name).trim().toLowerCase(), String(row.emp_id).trim());
      }
    } catch {
      try {
        const empRes: any = await db.query(
          `SELECT emp_id, name FROM performance_employees WHERE emp_id IS NOT NULL`
        );
        for (const row of empRes.rows || []) {
          if (row.emp_id && row.name) empIdByName.set(String(row.name).trim().toLowerCase(), String(row.emp_id).trim());
        }
      } catch {
        // Non-fatal if performance_employees is unavailable
      }
    }
  }

  const options = store
    .getAllUsers()
    .filter(u => {
      if (excludeId !== null && u.id === excludeId) return false;
      if (u.is_active !== true) return false;
      if (u.is_locked === true) return false;
      const acctStatus = deriveAccountStatus(u);
      return acctStatus === 'active';
    })
    .map(u => {
      const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.name || u.username || u.email;
      const employeeId = empIdByUserId.get(u.id) || empIdByName.get(fullName.toLowerCase()) || null;
      return {
        id: u.id,
        name: fullName,
        first_name: u.first_name || '',
        last_name: u.last_name || '',
        username: u.username || '',
        email: u.email || '',
        department: u.department || '',
        employee_id: employeeId,
        is_active: true,
        account_status: deriveAccountStatus(u),
      };
    })
    .filter(opt => {
      if (!search) return true;
      return (
        opt.name.toLowerCase().includes(search) ||
        opt.username.toLowerCase().includes(search) ||
        opt.email.toLowerCase().includes(search) ||
        (opt.employee_id ? opt.employee_id.toLowerCase().includes(search) : false)
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({
    success: true,
    message: `Retrieved ${options.length} eligible reporting user(s).`,
    data: options,
  });
});

// 2. View Single User Details
app.get('/api/users/:id', authenticateToken, requirePermission('users.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const user = store.findUserById(id);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  const effectiveRoles = Array.isArray(user.roles) ? user.roles.filter(Boolean) : (user.role ? [user.role] : []);
  const activeRoles = store.getUserActiveRoles(user);
  const effectivePerms = store.getUserEffectivePermissions(user);
  const effectiveMenus = store.getUserEffectiveMenus(user);
  const reportsToSummary = store.resolveUserSummary(user.reports_to_user_id);

  res.json({
    success: true,
    message: 'User details retrieved.',
    data: {
      id: user.id,
      first_name: user.first_name,
      last_name: user.last_name,
      name: `${user.first_name} ${user.last_name}`.trim(),
      email: user.email,
      username: user.username,
      phone: user.phone,
      department: user.department,
      role_type: user.role_type || null,
      reports_to_user_id: user.reports_to_user_id ?? null,
      reports_to_name: reportsToSummary?.name || null,
      reports_to_email: reportsToSummary?.email || null,
      reports_to_department: reportsToSummary?.department || null,
      profile_picture: user.profile_picture || '',
      role: effectiveRoles[0] || '',
      roles: effectiveRoles,
      active_roles: activeRoles,
      has_active_role: activeRoles.length > 0,
      is_active: user.is_active,
      is_verified: user.is_verified,
      is_locked: Boolean(user.is_locked),
      account_status: deriveAccountStatus(user),
      activated_at: user.activated_at || null,
      activation_email_sent_at: user.activation_email_sent_at || null,
      has_user_overrides: store.hasUserAccessOverrides(user.id),
      data_scope: store.getUserDataScope(user.id),
      last_login_at: user.last_login_at,
      created_at: user.created_at,
      permissions: effectivePerms,
      menus: effectiveMenus,
    },
  });
});

// 3. Create User with Separate First & Last Name, Validated Email, Department, and Activation Flow
// Manual role assignment: 0 roles allowed (user gets NO operational/admin access until an admin assigns an active role)
app.post('/api/users', authenticateToken, requirePermission('users.create'), async (req: AuthenticatedRequest, res) => {
  const { first_name, last_name, email, password, role, roles, phone, department, department_id, role_type, reports_to_user_id, is_active, profile_picture } = req.body;

  const errors: { field: string; message: string }[] = [];
  if (!first_name || !first_name.trim()) {
    errors.push({ field: 'first_name', message: 'First name is required.' });
  }
  if (!last_name || !last_name.trim()) {
    errors.push({ field: 'last_name', message: 'Last name is required.' });
  }
  if (!email || !email.trim()) {
    errors.push({ field: 'email', message: 'Email address is required.' });
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    errors.push({ field: 'email', message: 'Email address must be a valid RFC format.' });
  }

  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail && store.findUserByEmail(cleanEmail)) {
    errors.push({ field: 'email', message: 'A user account with this email address already exists.' });
  }

  // Mandatory active department validation (by name, code, or department_id)
  const cleanDept = typeof department === 'string' ? department.trim() : '';
  const hasDeptId = department_id !== undefined && department_id !== null && String(department_id).trim() !== '';
  const deptById = hasDeptId
    ? store.getDepartments().find(d => Number(d.id) === Number(department_id))
    : undefined;
  let deptObj = deptById || (cleanDept
    ? store.getDepartmentByName(cleanDept) || store.getDepartmentByCode(cleanDept)
    : undefined);
  if (!deptObj && hasDeptId) {
    const db = await getActivePgPool();
    if (db) {
      try {
        const dRes = await db.query<any>(
          `SELECT id, code, name, status, is_active FROM departments WHERE id = $1 LIMIT 1`,
          [Number(department_id)]
        );
        if (dRes.rows?.[0]) {
          const r = dRes.rows[0];
          deptObj = {
            id: Number(r.id),
            code: r.code,
            name: r.name,
            description: '',
            status: (r.status === 'active' || r.is_active === true) ? 'active' : 'disabled',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
        }
      } catch {
        // Ignore if departments table not yet queried
      }
    }
  }
  if (!cleanDept && !hasDeptId) {
    errors.push({ field: 'department', message: 'Please select a department.' });
  } else if (!deptObj) {
    errors.push({ field: 'department', message: 'Selected department was not found. Please choose a valid department.' });
  } else if (deptObj.status !== 'active') {
    errors.push({ field: 'department', message: `Cannot assign inactive department '${deptObj.name}'. Please choose an active department.` });
  }

  // Mandatory Role Type validation against existing NEXORA role types
  const cleanRoleType = typeof role_type === 'string' ? role_type.trim() : '';
  let canonicalRoleType = '';
  if (!cleanRoleType) {
    errors.push({ field: 'role_type', message: 'Please select a Role Type.' });
  } else {
    const availableRoleTypes = await getMergedRoleTypeOptions();
    const matchedRoleType = availableRoleTypes.find(rt => rt.toLowerCase() === cleanRoleType.toLowerCase());
    if (!matchedRoleType) {
      errors.push({ field: 'role_type', message: 'Selected Role Type is not valid. Please choose from the list.' });
    } else {
      canonicalRoleType = matchedRoleType;
    }
  }

  // Optional Reports To validation
  const parsedReportsTo = parseReportsToUserId(reports_to_user_id);
  if (parsedReportsTo.error) {
    errors.push({ field: 'reports_to_user_id', message: parsedReportsTo.error });
  }

  // Validate assigned roles when provided (0 roles allowed for strict manual assignment)
  const rawRoleInputs: any[] = Array.isArray(roles) ? roles : role ? [role] : [];
  const assignedRoles: string[] = [];
  if (rawRoleInputs.length > 0) {
    const allRoles = store.getRoles();
    for (const rawRole of rawRoleInputs) {
      const rStr = String(rawRole || '').trim();
      if (!rStr) continue;
      const existingRole =
        store.getRoleByCode(rStr) ||
        (/^\d+$/.test(rStr) ? allRoles.find(r => Number(r.id) === Number(rStr)) : undefined) ||
        allRoles.find(r => r.name.toLowerCase() === rStr.toLowerCase());
      if (!existingRole) {
        errors.push({ field: 'roles', message: `Specified role '${rStr}' does not exist.` });
      } else if (!existingRole.is_active) {
        errors.push({ field: 'roles', message: `Cannot assign disabled role '${existingRole.name}'.` });
      } else if (!assignedRoles.includes(existingRole.code)) {
        assignedRoles.push(existingRole.code);
      }
    }
  }

  // If password provided, validate policy
  if (password) {
    const pwValidation = authService.validatePasswordPolicy(password);
    if (!pwValidation.valid) {
      errors.push({ field: 'password', message: pwValidation.message || 'Password does not meet complexity requirements.' });
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed. Please correct the highlighted fields.',
      errors,
    });
  }

  const primaryRole = assignedRoles[0] || '';
  const cleanFirst = first_name.trim();
  const cleanLast = last_name.trim();
  const cleanPhone = (phone || '').trim();
  const activeStatus = is_active !== false;
  const canonicalDepartment = deptObj ? deptObj.name : cleanDept;

  // Single-use account setup & activation token (strictly 24 hours by default, clamped safely to [1, 168])
  const activationExpirySetting = store.getEffectiveSetting('activation_token_expiry_hours');
  const rawExpiryHours = parseInt(activationExpirySetting?.value || process.env.ACTIVATION_LINK_EXPIRY_HOURS || '24', 10);
  const expiryHours = Number.isFinite(rawExpiryHours) && rawExpiryHours >= 1 && rawExpiryHours <= 168 ? rawExpiryHours : 24;
  const setupTokenTtlSeconds = expiryHours * 60 * 60;
  const generatedAt = new Date();
  const expiresAt = new Date(generatedAt.getTime() + setupTokenTtlSeconds * 1000);
  const setupToken = authService.generateSecureToken();
  const setupTokenHash = authService.hashToken(setupToken);

  // Every newly created account begins in Pending Activation with an unusable random hash
  // (never allow sign-in prior to completing password setup via the activation link; never email passwords).
  const initialPasswordHash = await authService.hashPassword(authService.generateSecureToken());

  let newUser;
  try {
    newUser = await createUserWithTokenTx({
      first_name: cleanFirst,
      last_name: cleanLast,
      email: cleanEmail,
      username: cleanEmail.split('@')[0],
      phone: cleanPhone,
      department: canonicalDepartment,
      role_type: canonicalRoleType,
      reports_to_user_id: parsedReportsTo.value,
      password_hash: initialPasswordHash,
      role: primaryRole,
      roles: assignedRoles,
      is_active: false,
      is_verified: false,
      account_status: activeStatus ? 'pending_activation' : 'disabled',
      profile_picture: (profile_picture || '').trim(),
      setupTokenHash,
      expiresAt,
      setupTokenTtlSeconds,
    });
  } catch (createErr: any) {
    if (createErr?.statusCode === 400) {
      return res.status(400).json({
        success: false,
        message: createErr.message,
        errors: createErr.field ? [{ field: createErr.field, message: createErr.message }] : undefined,
      });
    }
    console.error('[User Creation Error]:', createErr);
    return res.status(500).json({
      success: false,
      message: 'Failed to create user account due to a server error.',
    });
  }

  // Use authoritative database-mirrored timestamps for the activation email
  const persistedToken = store.findPasswordResetToken(setupTokenHash);
  const emailGeneratedAt = persistedToken?.created_at ? new Date(persistedToken.created_at) : generatedAt;
  const emailExpiresAt = persistedToken?.expires_at ? new Date(persistedToken.expires_at) : expiresAt;

  // Resolve persisted human-readable department & role names before dispatching activation email
  const persistedRoles = (Array.isArray(newUser.roles) ? newUser.roles : []).filter(Boolean);
  const roleDisplayName =
    persistedRoles.length > 0
      ? persistedRoles.map(code => store.getRoleByCode(code)?.name || code).join(', ')
      : 'No Role Assigned';
  const persistedDeptRaw = (newUser.department || canonicalDepartment || '').trim();
  const resolvedDeptEntity = persistedDeptRaw
    ? store.getDepartmentByName(persistedDeptRaw) || store.getDepartmentByCode(persistedDeptRaw)
    : undefined;
  const departmentDisplayName = resolvedDeptEntity?.name || persistedDeptRaw || 'Not assigned';

  // Dispatch activation / password setup email and report HONEST delivery status
  let emailDelivered = false;
  let emailError: string | undefined;
  let missingEmailSettings: string[] | undefined;
  try {
    const emailRes = await emailService.sendAccountActivationEmail({
      recipientEmail: newUser.email,
      recipientName: newUser.name,
      department: departmentDisplayName,
      role: roleDisplayName,
      setupToken,
      generatedAt: emailGeneratedAt,
      expiresAt: emailExpiresAt,
      appUrl: resolveConfiguredAppUrl(process.env.NODE_ENV === 'production' ? undefined : `${req.protocol}://${req.get('host')}`),
    });
    emailDelivered = Boolean(emailRes?.success && emailRes?.delivered !== false && !emailRes?.simulated);
    if (!emailDelivered) {
      emailError = emailRes?.error || 'Activation email could not be delivered because mail delivery is not configured.';
      missingEmailSettings = emailRes?.missingSettings;
    } else {
      const sentAt = new Date().toISOString();
      store.updateUser(newUser.id, { activation_email_sent_at: sentAt });
      newUser.activation_email_sent_at = sentAt;
      const db = await getActivePgPool();
      if (db) {
        await db.query(`UPDATE users SET activation_email_sent_at = $1 WHERE id = $2`, [sentAt, newUser.id]).catch(() => {});
      }
    }
  } catch (emailErr: any) {
    emailDelivered = false;
    emailError = emailErr?.message || 'Unexpected error sending activation email.';
    console.warn('[User Creation] Activation email dispatch warning:', emailError);
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'USER_CREATED',
    module: 'User Management',
    details: `Created new user account for ${cleanFirst} ${cleanLast} (${cleanEmail}) with status '${deriveAccountStatus(newUser)}' and role(s): ${assignedRoles.length ? assignedRoles.join(', ') : 'None'}. Activation email delivered: ${emailDelivered ? 'Yes' : 'No'}.`,
    ip_address: req.ip || '127.0.0.1',
  });

  const statusMessage = emailDelivered
    ? `User account '${cleanFirst} ${cleanLast}' was created with status Pending Activation. An activation email has been sent with a single-use link valid for ${expiryHours} hour(s).`
    : `User account '${cleanFirst} ${cleanLast}' was created with status Pending Activation, but the activation email was NOT sent. ${emailError || 'Please verify email server settings and resend the activation link.'}`;

  res.status(201).json({
    success: true,
    message: statusMessage,
    activation_link_sent: emailDelivered,
    email_delivered: emailDelivered,
    email_error: emailError,
    missing_email_settings: missingEmailSettings,
    data: {
      id: newUser.id,
      first_name: newUser.first_name,
      last_name: newUser.last_name,
      name: newUser.name,
      email: newUser.email,
      username: newUser.username,
      phone: newUser.phone,
      department: newUser.department,
      role_type: newUser.role_type || null,
      reports_to_user_id: newUser.reports_to_user_id ?? null,
      reports_to_name: parsedReportsTo.summary?.name || null,
      reports_to_email: parsedReportsTo.summary?.email || null,
      reports_to_department: parsedReportsTo.summary?.department || null,
      profile_picture: newUser.profile_picture || '',
      role: newUser.role,
      roles: newUser.roles,
      active_roles: store.getUserActiveRoles(newUser),
      has_active_role: store.getUserActiveRoles(newUser).length > 0,
      is_active: newUser.is_active,
      is_verified: newUser.is_verified,
      account_status: deriveAccountStatus(newUser),
      activated_at: newUser.activated_at || null,
      activation_email_sent_at: newUser.activation_email_sent_at || null,
      created_at: newUser.created_at,
      activation_link_sent: emailDelivered,
      email_delivered: emailDelivered,
      email_error: emailError,
      missing_email_settings: missingEmailSettings,
      activation_expires_in_hours: expiryHours,
    },
  });
});

// 4. Update User Details & Roles (0 roles allowed; last active super_admin protected)
app.put('/api/users/:id', authenticateToken, requirePermission('users.edit'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { user: existingUser } = await findAuthUserById(id);
  if (!existingUser) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  const { first_name, last_name, email, role, roles, phone, department, role_type, reports_to_user_id, is_active, profile_picture } = req.body;

  const errors: { field: string; message: string }[] = [];
  if (first_name !== undefined && !first_name.trim()) {
    errors.push({ field: 'first_name', message: 'First name cannot be blank.' });
  }
  if (last_name !== undefined && !last_name.trim()) {
    errors.push({ field: 'last_name', message: 'Last name cannot be blank.' });
  }

  if (email !== undefined) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      errors.push({ field: 'email', message: 'Email cannot be blank.' });
    } else {
      const emailConflict = store.findUserByEmail(cleanEmail);
      if (emailConflict && emailConflict.id !== id) {
        errors.push({ field: 'email', message: 'Another user already uses this email address.' });
      }
    }
  }

  // Validate department when provided (mandatory non-blank; must exist; require active if changing)
  let validatedDeptName: string | undefined = undefined;
  if (department !== undefined) {
    const cleanDept = String(department || '').trim();
    if (!cleanDept) {
      errors.push({ field: 'department', message: 'Please select a department.' });
    } else {
      const deptObj = store.getDepartmentByName(cleanDept) || store.getDepartmentByCode(cleanDept);
      const isUnchangedDept = (existingUser.department || '').trim().toLowerCase() === cleanDept.toLowerCase();
      if (!deptObj) {
        errors.push({ field: 'department', message: 'Selected department was not found. Please choose a valid department.' });
      } else if (deptObj.status !== 'active' && !isUnchangedDept) {
        errors.push({ field: 'department', message: `Cannot assign inactive department '${deptObj.name}'.` });
      } else {
        validatedDeptName = deptObj.name;
      }
    }
  }

  // Validate role_type when provided
  let validatedRoleType: string | undefined = undefined;
  if (role_type !== undefined) {
    const cleanRoleType = String(role_type || '').trim();
    if (!cleanRoleType) {
      errors.push({ field: 'role_type', message: 'Please select a Role Type.' });
    } else {
      const isUnchangedRoleType = (existingUser.role_type || '').trim().toLowerCase() === cleanRoleType.toLowerCase();
      const availableRoleTypes = await getMergedRoleTypeOptions();
      const matched = availableRoleTypes.find(rt => rt.toLowerCase() === cleanRoleType.toLowerCase());
      if (matched) {
        validatedRoleType = matched;
      } else if (isUnchangedRoleType) {
        validatedRoleType = cleanRoleType;
      } else {
        errors.push({ field: 'role_type', message: 'Selected Role Type is not valid. Please choose from the list.' });
      }
    }
  }

  // Validate optional reports_to_user_id when provided (prevent self-reporting & non-existent IDs)
  let validatedReportsTo: number | null | undefined = undefined;
  if (reports_to_user_id !== undefined) {
    const parsedReportsTo = parseReportsToUserId(reports_to_user_id, id);
    if (parsedReportsTo.error) {
      errors.push({ field: 'reports_to_user_id', message: parsedReportsTo.error });
    } else {
      validatedReportsTo = parsedReportsTo.value;
    }
  }

  // Validate assigned roles if provided (0 roles allowed)
  let newAssignedRoles: string[] | undefined = undefined;
  if (roles !== undefined || role !== undefined) {
    const rawInputs = Array.isArray(roles) ? roles : role ? [role] : [];
    newAssignedRoles = [];
    for (const rRaw of rawInputs) {
      const rCode = String(rRaw || '').trim();
      if (!rCode) continue;
      const existingRole = store.getRoleByCode(rCode);
      if (!existingRole) {
        errors.push({ field: 'roles', message: `Role '${rCode}' does not exist.` });
      } else if (!existingRole.is_active) {
        errors.push({ field: 'roles', message: `Cannot assign disabled role '${existingRole.name}'.` });
      } else if (!newAssignedRoles.includes(existingRole.code)) {
        newAssignedRoles.push(existingRole.code);
      }
    }

    // Protect last active Super Admin from losing super_admin role
    const hadSuperAdmin =
      existingUser.role === 'super_admin' ||
      (Array.isArray(existingUser.roles) && existingUser.roles.includes('super_admin'));
    if (hadSuperAdmin && !newAssignedRoles.includes('super_admin')) {
      const otherActiveSupers = store
        .getAllUsers()
        .filter(
          u =>
            u.id !== id &&
            u.is_active &&
            (u.role === 'super_admin' || (Array.isArray(u.roles) && u.roles.includes('super_admin')))
        );
      if (otherActiveSupers.length === 0) {
        errors.push({ field: 'roles', message: 'Cannot remove super_admin from the last active Super Admin account.' });
      }
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed. Please correct the highlighted errors.',
      errors,
    });
  }

  // Prevent users from editing their own role assignments
  const callerUser = store.findUserById(req.user!.id);
  const callerIsSuperAdmin = Boolean(callerUser && store.getUserActiveRoles(callerUser).includes('super_admin'));
  if (newAssignedRoles !== undefined && req.user!.id === id) {
    const prevRoles = Array.isArray(existingUser.roles) ? existingUser.roles.filter(Boolean).sort() : (existingUser.role ? [existingUser.role] : []);
    const nextRoles = [...newAssignedRoles].sort();
    if (JSON.stringify(prevRoles) !== JSON.stringify(nextRoles)) {
      return res.status(403).json({
        success: false,
        message: 'You cannot change your own role assignments. Ask another administrator to update them.',
      });
    }
  }
  if (newAssignedRoles !== undefined && !callerIsSuperAdmin && newAssignedRoles.includes('super_admin')) {
    return res.status(403).json({
      success: false,
      message: 'Only a Super Administrator can assign the Super Admin role.',
    });
  }

  try {
    const updatePayload: Partial<typeof existingUser> = {};
    if (first_name !== undefined) updatePayload.first_name = first_name.trim();
    if (last_name !== undefined) updatePayload.last_name = last_name.trim();
    if (email !== undefined) updatePayload.email = email.trim().toLowerCase();
    if (phone !== undefined) updatePayload.phone = phone.trim();
    if (validatedDeptName !== undefined) updatePayload.department = validatedDeptName;
    if (validatedRoleType !== undefined) updatePayload.role_type = validatedRoleType;
    if (validatedReportsTo !== undefined) updatePayload.reports_to_user_id = validatedReportsTo;
    if (is_active !== undefined) {
      if (is_active && !existingUser.is_verified && deriveAccountStatus(existingUser) === 'pending_activation') {
        updatePayload.is_active = false;
        updatePayload.account_status = 'pending_activation';
      } else {
        updatePayload.is_active = !!is_active;
        updatePayload.account_status = is_active
          ? existingUser.is_verified
            ? 'active'
            : 'pending_activation'
          : 'disabled';
      }
    }
    if (profile_picture !== undefined) updatePayload.profile_picture = String(profile_picture).trim();
    if (newAssignedRoles !== undefined) {
      updatePayload.roles = newAssignedRoles;
      updatePayload.role = newAssignedRoles[0] || '';
    }

    const updated = await updateUserDetailsTx(id, updatePayload, newAssignedRoles);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (newAssignedRoles !== undefined || is_active !== undefined) {
      broadcastRbacUpdate({ userId: id, reason: 'USER_ROLES_UPDATED' });
    }

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'USER_UPDATED',
      module: 'User Management',
      details: `Updated user account details for ${updated.name} (ID: ${id}; roles: ${(updated.roles || []).join(', ') || 'None'})`,
      ip_address: req.ip || '127.0.0.1',
    });

    const activeRoles = store.getUserActiveRoles(updated);
    const reportsToSummary = store.resolveUserSummary(updated.reports_to_user_id);
    const { password_hash: _ph, password_history: _phist, ...safeUpdated } = updated;
    res.json({
      success: true,
      message: `User '${updated.name}' updated successfully.`,
      data: {
        ...safeUpdated,
        role_type: updated.role_type || null,
        reports_to_user_id: updated.reports_to_user_id ?? null,
        reports_to_name: reportsToSummary?.name || null,
        reports_to_email: reportsToSummary?.email || null,
        reports_to_department: reportsToSummary?.department || null,
        active_roles: activeRoles,
        has_active_role: activeRoles.length > 0,
        account_status: deriveAccountStatus(updated),
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      message: err.message || 'Failed to update user.',
    });
  }
});

// 5. Delete User with Last Super Admin Safeguard
app.delete('/api/users/:id', authenticateToken, requirePermission('users.delete'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const targetUser = store.findUserById(id);
  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  const result = store.deleteUser(id);
  if (!result.success) {
    return res.status(400).json({ success: false, message: result.message });
  }

  const db = await getActivePgPool();
  if (db) {
    try {
      await db.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await db.query('DELETE FROM users WHERE id = $1', [id]);
    } catch (pgErr) {
      console.warn('[PostgreSQL Sync Note]', pgErr);
    }
  }

  broadcastRbacUpdate({ userId: id, reason: 'USER_DELETED' });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'USER_DELETED',
    module: 'User Management',
    details: `Deleted user record: ${targetUser.name} (${targetUser.email})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: result.message,
  });
});

// 6. Activate or Disable User Status (separate users.enable / users.disable enforcement)
app.put('/api/users/:id/status', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { is_active } = req.body;

  if (is_active === undefined) {
    return res.status(400).json({ success: false, message: 'Account status (is_active) is required.' });
  }

  if (!checkStatusTogglePermission(req, res, 'users', Boolean(is_active))) {
    return;
  }

  try {
    const updated = await setUserStatusAndSessionsTx(id, !!is_active, req.user!.id);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    broadcastRbacUpdate({ userId: id, reason: 'USER_STATUS_UPDATED' });

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: is_active ? 'USER_ACTIVATED' : 'USER_DISABLED',
      module: 'User Management',
      details: `${is_active ? 'Activated' : 'Disabled'} user account: ${updated.name} (${updated.email})`,
      ip_address: req.ip || '127.0.0.1',
    });

    const { password_hash: _ph, password_history: _phist, ...safeUpdated } = updated;
    res.json({
      success: true,
      message: `User account '${updated.name}' has been ${is_active ? 'activated' : 'disabled'}.`,
      data: {
        ...safeUpdated,
        account_status: deriveAccountStatus(updated),
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      message: err.message || 'Operation failed.',
    });
  }
});

// 6b. Lock or Unlock User Account (Clears DB + brute-force lock state cleanly)
app.post('/api/users/:id/unlock', authenticateToken, requirePermission('users.edit'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = await setUserLockStateTx(id, false, req.user!.id, null);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'USER_UNLOCKED',
      module: 'User Management',
      details: `Unlocked user account: ${updated.name} (${updated.email})`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({
      success: true,
      message: `User account '${updated.name}' has been unlocked.`,
      data: updated,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Failed to unlock account.' });
  }
});

app.post('/api/users/:id/lock', authenticateToken, requirePermission('users.edit'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = await setUserLockStateTx(id, true, req.user!.id, null);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'USER_LOCKED',
      module: 'User Management',
      details: `Locked user account: ${updated.name} (${updated.email})`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({
      success: true,
      message: `User account '${updated.name}' has been locked.`,
      data: updated,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Failed to lock account.' });
  }
});

// 7. Admin-Initiated Password Reset (Dispatches reset email with configured expiration)
app.post('/api/users/:id/reset-password', authenticateToken, requirePermission('users.edit'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { user: targetUser } = await findAuthUserById(id);
  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'User account not found.' });
  }

  // Prevent short-lived password reset tokens from overwriting a pending user's 24-hour activation link
  if (deriveAccountStatus(targetUser) === 'pending_activation') {
    return res.status(400).json({
      success: false,
      message: 'This account is pending activation. Please use Resend Activation Email to issue a fresh 24-hour activation link.',
    });
  }

  const expirySetting = store.getEffectiveSetting('reset_token_expiry_minutes');
  const expiryMinutes = Math.max(1, Math.min(1440, parseInt(expirySetting?.value || '15', 10) || 15));
  const ttlSeconds = expiryMinutes * 60;
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const resetToken = authService.generateSecureToken();
  const tokenHash = authService.hashToken(resetToken);

  let authoritativeExpiresAt = expiresAt;
  try {
    const { tokenRecord } = await issuePasswordResetTokenTx(targetUser, tokenHash, expiresAt, ttlSeconds);
    authoritativeExpiresAt = new Date(tokenRecord.expires_at);
  } catch (dbErr: any) {
    console.error('[Admin Reset Token Error]:', dbErr);
    return res.status(500).json({ success: false, message: 'Failed to persist password reset token in database.' });
  }

  const adminName = req.user?.username || req.user?.email || 'System Administrator';
  const displayName = targetUser.name || `${targetUser.first_name} ${targetUser.last_name}`.trim();

  let resetEmailDelivered = false;
  let resetEmailError: string | undefined;
  let resetMissingSettings: string[] | undefined;
  try {
    const emailRes = await emailService.sendAdminInitiatedPasswordResetEmail({
      recipientEmail: targetUser.email,
      recipientName: displayName,
      resetToken,
      expiresAt: authoritativeExpiresAt,
      adminName,
      appUrl: resolveConfiguredAppUrl(process.env.NODE_ENV === 'production' ? undefined : `${req.protocol}://${req.get('host')}`),
    });
    resetEmailDelivered = Boolean(emailRes?.success && emailRes?.delivered !== false && !emailRes?.simulated);
    if (!resetEmailDelivered) {
      resetEmailError = emailRes?.error || 'Password reset email could not be delivered.';
      resetMissingSettings = emailRes?.missingSettings;
    }
  } catch (emailErr: any) {
    return res.status(500).json({ success: false, message: `Failed to dispatch reset email: ${emailErr.message}` });
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'ADMIN_PASSWORD_RESET_DISPATCHED',
    module: 'User Management',
    details: `Admin requested password reset for ${targetUser.email} (Link expires in ${expiryMinutes} minutes; delivered: ${resetEmailDelivered ? 'Yes' : 'No'})`,
    ip_address: req.ip || '127.0.0.1',
  });

  if (!resetEmailDelivered) {
    return res.status(502).json({
      success: false,
      email_delivered: false,
      missing_email_settings: resetMissingSettings,
      message: `A replacement password reset link was created (and any older link was cancelled), but the email was NOT sent. ${resetEmailError || 'Please check your email server settings.'}`,
    });
  }

  res.json({
    success: true,
    email_delivered: true,
    message: `Password reset email sent to ${targetUser.email}. The link expires in ${expiryMinutes} minutes.`,
  });
});

// 8. Resend / Replace Account Setup & Activation Email (invalidates prior unused links; rate limited)
const handleResendActivation = async (req: AuthenticatedRequest, res: Response) => {
  const id = parseInt(req.params.id, 10);
  const { user: targetUser } = await findAuthUserById(id);
  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'User account not found.' });
  }

  const acctStatus = deriveAccountStatus(targetUser);
  if (acctStatus === 'active') {
    return res.status(400).json({
      success: false,
      message: 'This account is already active. Please use Send Password Reset instead.',
    });
  }
  if (acctStatus === 'disabled') {
    return res.status(400).json({
      success: false,
      message: 'This account is disabled. Please enable the account before sending an activation link.',
    });
  }

  // Rate limit: max 3 resend/replacement requests per 15 minutes per target user
  if (!checkRateLimit(resendActivationRateLimits, `resend:${id}`, 3, 15 * 60 * 1000)) {
    return res.status(429).json({
      success: false,
      message: 'Too many activation link requests for this user. Please wait 15 minutes before sending another.',
    });
  }

  const activationExpirySetting = store.getEffectiveSetting('activation_token_expiry_hours');
  const rawExpiryHours = parseInt(activationExpirySetting?.value || process.env.ACTIVATION_LINK_EXPIRY_HOURS || '24', 10);
  const expiryHours = Number.isFinite(rawExpiryHours) && rawExpiryHours >= 1 && rawExpiryHours <= 168 ? rawExpiryHours : 24;
  const ttlSeconds = expiryHours * 60 * 60;
  const generatedAt = new Date();
  const expiresAt = new Date(generatedAt.getTime() + ttlSeconds * 1000);

  const setupToken = authService.generateSecureToken();
  const tokenHash = authService.hashToken(setupToken);

  let authoritativeGeneratedAt = generatedAt;
  let authoritativeExpiresAt = expiresAt;
  try {
    const { tokenRecord } = await issuePasswordResetTokenTx(targetUser, tokenHash, expiresAt, ttlSeconds);
    authoritativeGeneratedAt = new Date(tokenRecord.created_at);
    authoritativeExpiresAt = new Date(tokenRecord.expires_at);
  } catch (dbErr: any) {
    console.error('[Resend Activation Token Error]:', dbErr);
    return res.status(500).json({ success: false, message: 'Failed to create a replacement activation link.' });
  }

  const displayName = targetUser.name || `${targetUser.first_name} ${targetUser.last_name}`.trim();
  const targetRoles = (Array.isArray(targetUser.roles) ? targetUser.roles : [targetUser.role]).filter(Boolean);
  const roleDisplayName =
    targetRoles.length > 0
      ? targetRoles.map(code => store.getRoleByCode(code)?.name || code).join(', ')
      : 'No Role Assigned';
  const targetDeptRaw = (targetUser.department || '').trim();
  const resolvedDeptEntity = targetDeptRaw
    ? store.getDepartmentByName(targetDeptRaw) || store.getDepartmentByCode(targetDeptRaw)
    : undefined;
  const departmentDisplayName = resolvedDeptEntity?.name || targetDeptRaw || 'Not assigned';

  let emailDelivered = false;
  let emailError: string | undefined;
  let missingEmailSettings: string[] | undefined;
  try {
    const emailRes = await emailService.sendAccountActivationEmail({
      recipientEmail: targetUser.email,
      recipientName: displayName,
      department: departmentDisplayName,
      role: roleDisplayName,
      setupToken,
      generatedAt: authoritativeGeneratedAt,
      expiresAt: authoritativeExpiresAt,
      appUrl: resolveConfiguredAppUrl(process.env.NODE_ENV === 'production' ? undefined : `${req.protocol}://${req.get('host')}`),
    });
    emailDelivered = Boolean(emailRes?.success && emailRes?.delivered !== false && !emailRes?.simulated);
    if (!emailDelivered) {
      emailError = emailRes?.error || 'Activation email could not be delivered because mail delivery is not configured.';
      missingEmailSettings = emailRes?.missingSettings;
    } else {
      const sentAt = new Date().toISOString();
      store.updateUser(targetUser.id, { activation_email_sent_at: sentAt });
      const db = await getActivePgPool();
      if (db) {
        await db.query(`UPDATE users SET activation_email_sent_at = $1 WHERE id = $2`, [sentAt, targetUser.id]).catch(() => {});
      }
    }
  } catch (emailErr: any) {
    emailDelivered = false;
    emailError = emailErr?.message || 'Unexpected error sending activation email.';
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: req.body?.mode === 'replace' ? 'ACTIVATION_LINK_REPLACED' : 'ACTIVATION_EMAIL_RESENT',
    module: 'User Management',
    details: `${req.body?.mode === 'replace' ? 'Generated replacement activation link' : 'Resent account activation email'} for ${targetUser.email} (previous links invalidated; delivered: ${emailDelivered ? 'Yes' : 'No'})`,
    ip_address: req.ip || '127.0.0.1',
  });

  if (!emailDelivered) {
    return res.status(502).json({
      success: false,
      link_replaced: true,
      email_delivered: false,
      generated_at: authoritativeGeneratedAt.toISOString(),
      expires_at: authoritativeExpiresAt.toISOString(),
      expires_in_hours: expiryHours,
      missing_email_settings: missingEmailSettings,
      message: `A replacement activation link was generated and any older link was cancelled, but the email was NOT sent. ${emailError || 'Please check email server settings.'}`,
    });
  }

  res.json({
    success: true,
    link_replaced: true,
    email_delivered: true,
    generated_at: authoritativeGeneratedAt.toISOString(),
    expires_at: authoritativeExpiresAt.toISOString(),
    expires_in_hours: expiryHours,
    message:
      req.body?.mode === 'replace'
        ? `A new activation link has been sent to ${targetUser.email}, and any earlier link has been cancelled. The new link expires in ${expiryHours} hour(s).`
        : `Account activation email resent to ${targetUser.email}. Previous links have been cancelled, and the new link expires in ${expiryHours} hour(s).`,
  });
};

app.post('/api/users/:id/resend-activation', authenticateToken, requirePermission('users.edit'), handleResendActivation);
app.post('/api/users/:id/generate-activation-link', authenticateToken, requirePermission('users.edit'), (req: AuthenticatedRequest, res: Response) => {
  req.body = { ...(req.body || {}), mode: 'replace' };
  return handleResendActivation(req, res);
});

// 9. Per-User Dynamic Access Control (Roles, Menu Overrides, Action Overrides, Data Scope)
function callerCanManageUserAccess(req: AuthenticatedRequest, write: boolean): { allowed: boolean; isSuperAdmin: boolean } {
  const caller = req.user ? store.findUserById(req.user.id) : undefined;
  if (!caller) return { allowed: false, isSuperAdmin: false };
  const roles = store.getUserActiveRoles(caller);
  const isSuperAdmin = roles.includes('super_admin');
  if (isSuperAdmin) return { allowed: true, isSuperAdmin: true };
  if (roles.length === 0) return { allowed: false, isSuperAdmin: false };
  const perms = store.getUserEffectivePermissions(caller);
  const required = write
    ? ['permissions.assign', 'roles.manage', 'roles.edit']
    : ['permissions.assign', 'roles.manage', 'roles.edit', 'roles.view', 'users.view', 'users.edit'];
  return { allowed: perms.includes('*') || required.some(p => perms.includes(p)), isSuperAdmin: false };
}

app.get('/api/users/:id/access', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const check = callerCanManageUserAccess(req, false);
  if (!check.allowed) {
    return res.status(403).json({ success: false, message: 'You do not have permission to view individual user access settings.' });
  }
  const id = parseInt(req.params.id, 10);
  const user = store.findUserById(id);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User account not found.' });
  }
  const activeRoles = store.getUserActiveRoles(user);
  const rolePermissions = new Set<string>();
  const roleMenus = new Set<string>();
  for (const rCode of activeRoles) {
    for (const p of store.getRolePermissions(rCode)) rolePermissions.add(p);
    for (const m of store.getRoleMenus(rCode)) roleMenus.add(m);
  }
  return res.json({
    success: true,
    data: {
      user: {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        name: `${user.first_name} ${user.last_name}`.trim(),
        email: user.email,
        department: user.department || '',
        roles: Array.isArray(user.roles) ? user.roles.filter(Boolean) : (user.role ? [user.role] : []),
        active_roles: activeRoles,
        is_active: user.is_active,
        is_verified: user.is_verified,
        is_locked: Boolean(user.is_locked),
        account_status: deriveAccountStatus(user),
        activated_at: user.activated_at || null,
        is_super_admin: activeRoles.includes('super_admin'),
      },
      role_permissions: Array.from(rolePermissions),
      role_menus: Array.from(roleMenus),
      permission_overrides: store.getUserPermissionOverrides(user.id),
      menu_overrides: store.getUserMenuOverrides(user.id),
      effective_permissions: store.getUserEffectivePermissions(user),
      effective_menus: store.getUserEffectiveMenus(user),
      data_scope: store.getUserDataScope(user.id),
      has_user_overrides: store.hasUserAccessOverrides(user.id),
    },
  });
});

app.put('/api/users/:id/access', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const check = callerCanManageUserAccess(req, true);
  if (!check.allowed) {
    return res.status(403).json({ success: false, message: 'You do not have permission to change user access settings.' });
  }
  const id = parseInt(req.params.id, 10);
  if (req.user!.id === id) {
    return res.status(403).json({
      success: false,
      message: 'You cannot change your own permissions, menus, roles, or data access. Ask another administrator to make this change.',
    });
  }
  const { user: targetUser } = await findAuthUserById(id);
  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'User account not found.' });
  }
  const targetIsSuper =
    targetUser.role === 'super_admin' ||
    (Array.isArray(targetUser.roles) && targetUser.roles.includes('super_admin'));
  if (targetIsSuper && !check.isSuperAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Only a Super Administrator can update another Super Administrator.',
    });
  }

  const { roles, department, permission_overrides, menu_overrides, data_scope } = req.body || {};

  // Validate roles if supplied
  let newRoles: string[] | undefined;
  if (roles !== undefined) {
    const rawList: any[] = Array.isArray(roles) ? roles : [];
    newRoles = [];
    for (const rRaw of rawList) {
      const rCode = String(rRaw || '').trim();
      if (!rCode) continue;
      if (rCode === 'super_admin' && !check.isSuperAdmin) {
        return res.status(403).json({ success: false, message: 'Only a Super Administrator can assign the Super Admin role.' });
      }
      const existingRole = store.getRoleByCode(rCode);
      if (!existingRole || !existingRole.is_active) {
        return res.status(400).json({ success: false, message: `Selected role '${rCode}' is unavailable or inactive.` });
      }
      if (!newRoles.includes(existingRole.code)) newRoles.push(existingRole.code);
    }
    if (targetIsSuper && !newRoles.includes('super_admin')) {
      const otherSupers = store
        .getAllUsers()
        .filter(u => u.id !== id && u.is_active && (u.role === 'super_admin' || u.roles?.includes('super_admin')));
      if (otherSupers.length === 0) {
        return res.status(400).json({ success: false, message: 'Cannot remove Super Admin access from the last active Super Administrator.' });
      }
    }
  }

  // Validate permission overrides (block Super Admin-only permissions for non-super_admin users)
  let cleanPermOverrides: Array<{ permission_code: string; effect: 'allow' | 'deny' }> | undefined;
  if (permission_overrides !== undefined) {
    if (!Array.isArray(permission_overrides)) {
      return res.status(400).json({ success: false, message: 'Invalid permission override list.' });
    }
    cleanPermOverrides = [];
    const willBeSuper = newRoles ? newRoles.includes('super_admin') : targetIsSuper;
    for (const item of permission_overrides) {
      const code = String(item?.permission_code || '').trim();
      const effect = item?.effect === 'allow' || item?.effect === 'deny' ? item.effect : null;
      if (!code || !effect) continue;
      if (!willBeSuper && effect === 'allow' && SUPER_ADMIN_ONLY_PERMISSIONS.has(code)) {
        return res.status(403).json({
          success: false,
          message: 'That restricted system permission is reserved for Super Administrators only.',
        });
      }
      cleanPermOverrides.push({ permission_code: code, effect });
    }
  }

  let cleanMenuOverrides: Array<{ menu_key: string; effect: 'allow' | 'deny' }> | undefined;
  if (menu_overrides !== undefined) {
    if (!Array.isArray(menu_overrides)) {
      return res.status(400).json({ success: false, message: 'Invalid menu override list.' });
    }
    cleanMenuOverrides = menu_overrides
      .filter((m: any) => typeof m?.menu_key === 'string' && m.menu_key.trim() && (m.effect === 'allow' || m.effect === 'deny'))
      .map((m: any) => ({ menu_key: m.menu_key.trim(), effect: m.effect as 'allow' | 'deny' }));
  }

  const prevState = {
    roles: targetUser.roles || [],
    department: targetUser.department || '',
    permission_overrides: store.getUserPermissionOverrides(id),
    menu_overrides: store.getUserMenuOverrides(id),
    data_scope: store.getUserDataScope(id),
  };

  if (newRoles !== undefined || department !== undefined) {
    const patch: any = {};
    if (newRoles !== undefined) {
      patch.roles = newRoles;
      patch.role = newRoles[0] || '';
    }
    if (department !== undefined) {
      patch.department = String(department || '').trim();
    }
    await updateUserDetailsTx(id, patch, newRoles);
  }

  store.setUserAccessOverrides({
    userId: id,
    permissionOverrides: cleanPermOverrides,
    menuOverrides: cleanMenuOverrides,
    dataScope: data_scope === undefined ? undefined : data_scope,
    actorUserId: req.user!.id,
  });

  if (pgPool && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    await store.syncUserAccessToPostgres(pgPool, id).catch(err => {
      console.warn('[User Access PG Sync Note]:', err?.message || err);
    });
  }

  const refreshed = store.findUserById(id) || targetUser;
  store.logRbacPermissionAudit({
    actor_user_id: req.user!.id,
    actor_email: req.user!.email,
    target_type: 'user',
    target_id: id,
    target_code: refreshed.email,
    action: 'USER_ACCESS_UPDATED',
    previous_state: prevState,
    new_state: {
      roles: refreshed.roles || [],
      department: refreshed.department || '',
      permission_overrides: store.getUserPermissionOverrides(id),
      menu_overrides: store.getUserMenuOverrides(id),
      data_scope: store.getUserDataScope(id),
      details: `Updated individual access for ${refreshed.name}: ${store.getUserEffectiveMenus(refreshed).length} menu(s), ${store.getUserEffectivePermissions(refreshed).length} action permission(s).`,
    },
    ip_address: req.ip || '127.0.0.1',
  });

  broadcastRbacUpdate({ userId: id, reason: 'USER_ACCESS_UPDATED' });

  return res.json({
    success: true,
    message: `Access settings updated for ${refreshed.name}. Changes take effect immediately.`,
    data: {
      user_id: id,
      roles: refreshed.roles || [],
      active_roles: store.getUserActiveRoles(refreshed),
      department: refreshed.department || '',
      permission_overrides: store.getUserPermissionOverrides(id),
      menu_overrides: store.getUserMenuOverrides(id),
      effective_permissions: store.getUserEffectivePermissions(refreshed),
      effective_menus: store.getUserEffectiveMenus(refreshed),
      data_scope: store.getUserDataScope(id),
      has_user_overrides: store.hasUserAccessOverrides(id),
    },
  });
});

app.get('/api/access-control/options', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const check = callerCanManageUserAccess(req, false);
  if (!check.allowed) {
    return res.status(403).json({ success: false, message: 'You do not have permission to view access scope options.' });
  }
  const departments = store.getDepartments().map(d => ({
    id: d.id,
    name: d.name,
    code: d.code || '',
    status: d.status || 'active',
  }));
  let teams: string[] = [];
  let lines: string[] = [];
  let employees: Array<{ id: number; emp_id: string; name: string; department: string; department_id: number | null }> = [];
  let operations: Array<{ id: number; code: string; name: string; department_id: number | null }> = [];

  try {
    const db = await getActivePgPool({ requiredInProduction: false });
    if (db) {
      const [teamRes, lineRes, empRes, opRes] = await Promise.all([
        db.query(`SELECT DISTINCT TRIM(name) AS name FROM production_teams WHERE COALESCE(TRIM(name), '') <> '' ORDER BY name`).catch(() => ({ rows: [] })),
        db.query(`SELECT DISTINCT TRIM(workstation) AS name FROM employee_operation_assignments WHERE COALESCE(TRIM(workstation), '') <> '' ORDER BY name`).catch(() => ({ rows: [] })),
        db.query(`SELECT id, emp_id, TRIM(CONCAT(COALESCE(first_name,''), ' ', COALESCE(last_name,''))) AS name, COALESCE(department, '') AS department, department_id FROM performance_employees WHERE COALESCE(is_active, TRUE) = TRUE ORDER BY first_name, last_name, id LIMIT 500`).catch(() => ({ rows: [] })),
        db.query(`SELECT id, COALESCE(operation_code, '') AS code, name, department_id FROM manufacturing_operations WHERE COALESCE(status, 'active') <> 'inactive' ORDER BY name, id LIMIT 500`).catch(() => ({ rows: [] })),
      ]);
      teams = (teamRes.rows || []).map((r: any) => String(r.name)).filter(Boolean);
      lines = (lineRes.rows || []).map((r: any) => String(r.name)).filter(Boolean);
      employees = (empRes.rows || []).map((r: any) => ({
        id: Number(r.id),
        emp_id: String(r.emp_id || ''),
        name: String(r.name || r.emp_id || `Employee #${r.id}`).trim(),
        department: String(r.department || ''),
        department_id: r.department_id ? Number(r.department_id) : null,
      }));
      operations = (opRes.rows || []).map((r: any) => ({
        id: Number(r.id),
        code: String(r.code || ''),
        name: String(r.name || `Operation #${r.id}`),
        department_id: r.department_id ? Number(r.department_id) : null,
      }));
    }
  } catch {
    // Database optional when offline; departments still returned from synced store
  }

  return res.json({
    success: true,
    data: { departments, teams, lines, employees, operations },
  });
});

// ==========================================
// DEPARTMENT MANAGEMENT ENDPOINTS
// ==========================================

// 1. List All Departments (accessible to roles managing departments, users, or workforce performance)
app.get('/api/departments', authenticateToken, (req: AuthenticatedRequest, res) => {
  const user = store.findUserById(req.user!.id);
  const activeRoles = user
    ? store.getUserActiveRoles(user)
    : (req.user!.role && store.getRoleByCode(req.user!.role)?.is_active ? [req.user!.role] : []);
  if (activeRoles.length === 0) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: No active role assigned.',
    });
  }
  const isSuper = activeRoles.includes('super_admin');
  if (!isSuper) {
    const perms = user ? store.getUserEffectivePermissions(user) : store.getRolePermissions(activeRoles[0]);
    const allowed = [
      'departments.view',
      'departments.read',
      'departments.manage',
      'users.view',
      'users.create',
      'users.edit',
      'users.update',
      'roles.view',
      'roles.create',
      'roles.edit',
      'roles.update',
      'performance.view',
      'performance.manage',
    ];
    if (!perms.includes('*') && !allowed.some(p => perms.includes(p))) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Missing permission required to view departments.',
      });
    }
  }
  const search = (req.query.search as string) || '';
  const status = (req.query.status as string) || '';
  const departments = store.getDepartments({ search, status });
  res.json({
    success: true,
    message: `Retrieved ${departments.length} department(s).`,
    data: departments,
  });
});

// 2. View Single Department
app.get('/api/departments/:id', authenticateToken, requirePermission('departments.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid department ID.' });
  }
  const dept = store.getDepartmentById(id);
  if (!dept) {
    return res.status(404).json({ success: false, message: 'Department not found.' });
  }
  const employee_count = store.getDepartmentEmployeeCount(dept.name);
  res.json({
    success: true,
    message: 'Department details retrieved.',
    data: { ...dept, employee_count },
  });
});

const DEPARTMENT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEPARTMENT_MOBILE_CHARS_RE = /^\+?[0-9][0-9()\s-]{5,29}$/;

function validateDepartmentContact(email: unknown, mobileNo: unknown): {
  email: string;
  mobile_no: string;
  error?: string;
} {
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanMobile = typeof mobileNo === 'string' ? mobileNo.trim() : '';

  if (cleanEmail) {
    if (cleanEmail.length > 255 || !DEPARTMENT_EMAIL_RE.test(cleanEmail)) {
      return { email: cleanEmail, mobile_no: cleanMobile, error: 'Please enter a valid department email address.' };
    }
  }
  if (cleanMobile) {
    const digitsOnly = cleanMobile.replace(/\D/g, '');
    if (!DEPARTMENT_MOBILE_CHARS_RE.test(cleanMobile) || digitsOnly.length < 7 || digitsOnly.length > 15) {
      return {
        email: cleanEmail,
        mobile_no: cleanMobile,
        error: 'Please enter a valid mobile number (7 to 15 digits, optional country code such as +91).',
      };
    }
  }
  return { email: cleanEmail, mobile_no: cleanMobile };
}

function userHasDepartmentPermission(req: AuthenticatedRequest, code: string): boolean {
  const user = req.user ? store.findUserById(req.user.id) : undefined;
  if (!user) return false;
  const activeRoles = store.getUserActiveRoles(user);
  if (activeRoles.includes('super_admin')) return true;
  const perms = store.getUserEffectivePermissions(user);
  return perms.includes('*') || perms.includes(code);
}

// 3. Create Department (Auto-generates immutable unique code: DPT-0 + DepartmentID)
app.post('/api/departments', authenticateToken, requirePermission('departments.create'), async (req: AuthenticatedRequest, res) => {
  const { name, description, email, mobile_no, status, is_active } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName || cleanName.length < 2) {
    return res.status(400).json({ success: false, message: 'Department name must be at least 2 characters.' });
  }
  if (cleanName.length > 150) {
    return res.status(400).json({ success: false, message: 'Department name cannot exceed 150 characters.' });
  }
  const cleanDescription = typeof description === 'string' ? description.trim() : '';
  if (cleanDescription.length > 1000) {
    return res.status(400).json({ success: false, message: 'Department description cannot exceed 1000 characters.' });
  }

  const contact = validateDepartmentContact(email, mobile_no);
  if (contact.error) {
    return res.status(400).json({ success: false, message: contact.error });
  }

  if (store.getDepartmentByName(cleanName)) {
    return res.status(409).json({ success: false, message: `A department with name '${cleanName}' already exists.` });
  }

  const wantsDisabled = status === 'disabled' || status === 'inactive' || is_active === false;
  if (wantsDisabled && !userHasDepartmentPermission(req, 'departments.disable')) {
    return res.status(403).json({
      success: false,
      message: 'You do not have permission to create a disabled department.',
    });
  }
  const initialStatus: 'active' | 'disabled' = wantsDisabled ? 'disabled' : 'active';

  try {
    let pgAssignedId: number | undefined;
    let persistedInPg = false;

    if (pgPool) {
      let client: pg.PoolClient | null = null;
      try {
        client = await pgPool.connect();
        await client.query('BEGIN');
        const dupName = await client.query(
          'SELECT id FROM departments WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1',
          [cleanName]
        );
        if (dupName.rows && dupName.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({ success: false, message: `A department with name '${cleanName}' already exists.` });
        }

        // Advance PostgreSQL sequence forward only (never rewind) so deleted or store-tracked IDs are never reused
        const seqNameRes = await client.query<{ seq_name: string | null }>(
          `SELECT pg_get_serial_sequence('public.departments', 'id') AS seq_name`
        );
        const seqName = seqNameRes.rows[0]?.seq_name;
        if (seqName) {
          const maxRes = await client.query<{ max_id: string }>('SELECT COALESCE(MAX(id), 0) AS max_id FROM departments');
          let seqRows: Array<{ last_value: string; is_called: boolean }> = [];
          await client.query('SAVEPOINT sp_dept_seq');
          try {
            const seqState = await client.query<{ last_value: string; is_called: boolean }>(
              'SELECT last_value, is_called FROM public.departments_id_seq'
            );
            seqRows = seqState.rows || [];
            await client.query('RELEASE SAVEPOINT sp_dept_seq');
          } catch {
            await client.query('ROLLBACK TO SAVEPOINT sp_dept_seq');
            await client.query('RELEASE SAVEPOINT sp_dept_seq');
          }
          const maxId = Number(maxRes.rows[0]?.max_id || 0);
          const curLast = seqRows[0] ? Number(seqRows[0].last_value || 0) : 0;
          const curCalled = seqRows[0] ? Boolean(seqRows[0].is_called) : false;
          const effectiveCurrent = curCalled ? curLast : Math.max(0, curLast - 1);
          const targetFloor = Math.max(maxId, store.getDepartmentIdHighWater());
          if (targetFloor > effectiveCurrent) {
            await client.query('SELECT setval($1::regclass, $2, true)', [seqName, targetFloor]);
          }
        }

        let resolvedId: number | null = null;
        for (let attempt = 0; attempt < 25; attempt++) {
          const tempCode = `__PENDING_${crypto.randomUUID()}`;
          const ins = await client.query(
            `INSERT INTO departments (code, name, description, email, mobile_no, status, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
             RETURNING id`,
            [tempCode, cleanName, cleanDescription, contact.email, contact.mobile_no, initialStatus, initialStatus === 'active']
          );
          const candidateId = Number(ins.rows[0].id);
          const candidateCode = formatDepartmentCode(candidateId);
          const dupCode = await client.query(
            'SELECT id FROM departments WHERE UPPER(TRIM(code)) = UPPER($1) AND id <> $2 LIMIT 1',
            [candidateCode, candidateId]
          );
          if (dupCode.rows && dupCode.rows.length > 0) {
            await client.query('DELETE FROM departments WHERE id = $1', [candidateId]);
            continue;
          }
          await client.query(
            'UPDATE departments SET code = $1, updated_at = NOW() WHERE id = $2',
            [candidateCode, candidateId]
          );
          resolvedId = candidateId;
          break;
        }

        if (!resolvedId) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message: 'Unable to allocate a unique automatic department code. Please try again.',
          });
        }

        await client.query('COMMIT');
        pgAssignedId = resolvedId;
        persistedInPg = true;
      } catch (pgErr: any) {
        if (client) {
          await client.query('ROLLBACK').catch(() => {});
        }
        if (pgErr?.code === '23505') {
          return res.status(409).json({
            success: false,
            message: 'A department with the same name or generated code already exists.',
          });
        }
        if (pgErr?.code === '42703') {
          console.warn('[Departments API] Missing email/mobile_no columns on public.departments; run "npm run db:update" to apply migration 018.');
        }
        // Connection unavailable or schema not yet migrated: fall through to store-managed sequence
      } finally {
        if (client) client.release();
      }
    }

    const newDept = store.createDepartment(
      {
        id: pgAssignedId,
        name: cleanName,
        description: cleanDescription,
        email: contact.email,
        mobile_no: contact.mobile_no,
        status: initialStatus,
      },
      { skipPgSync: persistedInPg }
    );

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'DEPARTMENT_CREATED',
      module: 'Departments',
      details: `Created department '${newDept.name}' (${newDept.code})`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.status(201).json({
      success: true,
      message: 'Department created successfully!',
      data: { ...newDept, employee_count: 0 },
    });
  } catch (err: any) {
    const statusCode = String(err?.message || '').includes('already exists') ? 409 : 400;
    return res.status(statusCode).json({ success: false, message: err.message || 'Failed to create department.' });
  }
});

// 4. Update Department (Department Code is immutable and always ignored from request body)
app.put('/api/departments/:id', authenticateToken, requirePermission('departments.edit'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid department ID.' });
  }
  const existing = store.getDepartmentById(id);
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Department not found.' });
  }

  const { name, description, email, mobile_no, status, is_active } = req.body || {};

  let cleanName: string | undefined;
  if (name !== undefined) {
    cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ success: false, message: 'Department name must be at least 2 characters.' });
    }
    if (cleanName.length > 150) {
      return res.status(400).json({ success: false, message: 'Department name cannot exceed 150 characters.' });
    }
  }

  let cleanDescription: string | undefined;
  if (description !== undefined) {
    cleanDescription = typeof description === 'string' ? description.trim() : '';
    if (cleanDescription.length > 1000) {
      return res.status(400).json({ success: false, message: 'Department description cannot exceed 1000 characters.' });
    }
  }

  const contact = validateDepartmentContact(
    email !== undefined ? email : existing.email || '',
    mobile_no !== undefined ? mobile_no : existing.mobile_no || ''
  );
  if (contact.error) {
    return res.status(400).json({ success: false, message: contact.error });
  }

  let requestedStatus: 'active' | 'disabled' | undefined;
  if (status !== undefined) {
    if (status === 'active') requestedStatus = 'active';
    else if (status === 'disabled' || status === 'inactive') requestedStatus = 'disabled';
    else return res.status(400).json({ success: false, message: "Status must be 'active' or 'disabled'." });
  } else if (is_active !== undefined) {
    requestedStatus = is_active ? 'active' : 'disabled';
  }

  if (requestedStatus !== undefined && requestedStatus !== existing.status) {
    if (!userHasDepartmentPermission(req, 'departments.disable')) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to enable or disable departments.',
      });
    }
  }

  try {
    const updated = store.updateDepartment(id, {
      name: cleanName,
      description: cleanDescription,
      email: email !== undefined ? contact.email : undefined,
      mobile_no: mobile_no !== undefined ? contact.mobile_no : undefined,
      status: requestedStatus,
    });
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Department not found.' });
    }

    if (pgPool) {
      try {
        await pgPool.query(
          `UPDATE departments
           SET name = $1, description = $2, email = $3, mobile_no = $4, status = $5, is_active = $6, updated_at = NOW()
           WHERE id = $7`,
          [updated.name, updated.description, updated.email || '', updated.mobile_no || '', updated.status, updated.status === 'active', id]
        );
      } catch (pgErr: any) {
        if (pgErr?.code === '42703') {
          console.warn('[Departments API] Missing email/mobile_no columns on public.departments; run "npm run db:update" to apply migration 018.');
          await pgPool
            .query(
              `UPDATE departments
               SET name = $1, description = $2, status = $3, is_active = $4, updated_at = NOW()
               WHERE id = $5`,
              [updated.name, updated.description, updated.status, updated.status === 'active', id]
            )
            .catch(() => {});
        }
      }
    }

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'DEPARTMENT_UPDATED',
      module: 'Departments',
      details: `Updated department '${updated.name}' (${updated.code})`,
      ip_address: req.ip || '127.0.0.1',
    });

    const employee_count = store.getDepartmentEmployeeCount(updated.name);
    res.json({
      success: true,
      message: `Department '${updated.name}' updated successfully.`,
      data: { ...updated, employee_count },
    });
  } catch (err: any) {
    const statusCode = String(err?.message || '').includes('already exists') ? 409 : 400;
    return res.status(statusCode).json({ success: false, message: err.message || 'Failed to update department.' });
  }
});

// 5. Enable or Disable Department (separate departments.enable / departments.disable enforcement)
app.put('/api/departments/:id/status', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid department ID.' });
  }
  const rawStatus = req.body?.status;
  const status = rawStatus === 'inactive' ? 'disabled' : rawStatus;
  if (status !== 'active' && status !== 'disabled') {
    return res.status(400).json({ success: false, message: "Status must be 'active' or 'disabled'." });
  }
  if (!checkStatusTogglePermission(req, res, 'departments', status === 'active')) {
    return;
  }

  const updated = store.toggleDepartmentStatus(id, status);
  if (!updated) {
    return res.status(404).json({ success: false, message: 'Department not found.' });
  }

  if (pgPool) {
    try {
      await pgPool.query(
        'UPDATE departments SET status = $1, is_active = $2, updated_at = NOW() WHERE id = $3',
        [status, status === 'active', id]
      );
    } catch {}
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'DEPARTMENT_STATUS_TOGGLED',
    module: 'Departments',
    details: `Changed department '${updated.name}' (${updated.code}) status to ${status}`,
    ip_address: req.ip || '127.0.0.1',
  });

  const employee_count = store.getDepartmentEmployeeCount(updated.name);
  res.json({
    success: true,
    message: `Department '${updated.name}' is now ${status === 'active' ? 'active' : 'inactive'}.`,
    data: { ...updated, employee_count },
  });
});

// 6. Delete Department with Safe Check (Blocked if Users Assigned; ID/Code never reused)
app.delete('/api/departments/:id', authenticateToken, requirePermission('departments.delete'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid department ID.' });
  }
  const dept = store.getDepartmentById(id);
  if (!dept) {
    return res.status(404).json({ success: false, message: 'Department not found.' });
  }

  const result = store.deleteDepartment(id);
  if (!result.success) {
    return res.status(400).json({ success: false, message: result.message });
  }

  if (pgPool) {
    try {
      await pgPool.query('DELETE FROM departments WHERE id = $1', [id]);
    } catch {}
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'DEPARTMENT_DELETED',
    module: 'Departments',
    details: `Deleted department '${dept.name}' (${dept.code})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: result.message,
  });
});

// ==========================================
// ROLE & PERMISSION MANAGEMENT ENDPOINTS (Section 5, 6, 8)
// ==========================================

function getRoleAssignedUsers(roleCode: string) {
  const codeLower = roleCode.toLowerCase();
  return store
    .getAllUsers()
    .filter(u => {
      const userRoles = Array.isArray(u.roles) ? u.roles : u.role ? [u.role] : [];
      return userRoles.some(ur => String(ur).toLowerCase() === codeLower);
    })
    .map(u => ({
      id: u.id,
      name: u.name || `${u.first_name} ${u.last_name}`.trim(),
      email: u.email,
      department: u.department || '',
      is_active: u.is_active,
    }));
}

// 1. List All Roles
app.get('/api/roles', authenticateToken, requirePermission('roles.view'), (req: AuthenticatedRequest, res) => {
  const roles = store.getRoles();
  const data = roles.map(r => {
    const permissions = store.getRolePermissions(r.code);
    const menus = store.getRoleMenus(r.code);
    const assigned_users = getRoleAssignedUsers(r.code);
    const reportsToSummary = store.resolveUserSummary(r.reports_to_user_id);
    return {
      id: r.id,
      name: r.name,
      code: r.code,
      description: r.description,
      department: r.department || null,
      role_type: r.role_type || null,
      reports_to: reportsToSummary?.name || r.reports_to || null,
      reports_to_user_id: r.reports_to_user_id ?? null,
      reports_to_name: reportsToSummary?.name || null,
      reports_to_email: reportsToSummary?.email || null,
      reports_to_department: reportsToSummary?.department || null,
      work_scope: r.work_scope || null,
      is_system: r.is_system,
      is_active: r.is_active,
      permissions,
      menus,
      user_count: assigned_users.length,
      assigned_users,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  });

  res.json({
    success: true,
    message: `Retrieved ${data.length} system role(s).`,
    data,
  });
});

// 1b. List Available Role Types (sourced strictly from existing NEXORA records)
app.get('/api/roles/types', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const allowed = [
    'roles.view',
    'roles.read',
    'roles.create',
    'roles.edit',
    'roles.update',
    'users.view',
    'users.read',
    'users.create',
    'users.edit',
    'users.update',
    'departments.view',
    'departments.manage',
    'performance.view',
    'performance.manage',
  ];
  if (!hasAnyAllowedPermission(req, allowed)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Missing permission required to view role types.',
    });
  }
  const roleTypes = await getMergedRoleTypeOptions();
  res.json({
    success: true,
    message: `Retrieved ${roleTypes.length} role type(s).`,
    data: roleTypes,
  });
});

// 2. View Single Role
app.get('/api/roles/:id', authenticateToken, requirePermission('roles.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const role = store.getRoleById(id);
  if (!role) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }

  const permissions = store.getRolePermissions(role.code);
  const menus = store.getRoleMenus(role.code);
  const assigned_users = getRoleAssignedUsers(role.code);
  const reportsToSummary = store.resolveUserSummary(role.reports_to_user_id);

  res.json({
    success: true,
    message: 'Role details retrieved.',
    data: {
      id: role.id,
      name: role.name,
      code: role.code,
      description: role.description,
      department: role.department || null,
      role_type: role.role_type || null,
      reports_to: reportsToSummary?.name || role.reports_to || null,
      reports_to_user_id: role.reports_to_user_id ?? null,
      reports_to_name: reportsToSummary?.name || null,
      reports_to_email: reportsToSummary?.email || null,
      reports_to_department: reportsToSummary?.department || null,
      work_scope: role.work_scope || null,
      is_system: role.is_system,
      is_active: role.is_active,
      permissions,
      menus,
      user_count: assigned_users.length,
      assigned_users,
      created_at: role.created_at,
      updated_at: role.updated_at,
    },
  });
});

// 3. Create Role (Zero auto-granted action permissions; optional Role Type & Department; manual menu selection only)
app.post('/api/roles', authenticateToken, requirePermission('roles.create'), async (req: AuthenticatedRequest, res) => {
  const { name, code, description, department, role_type, reports_to, reports_to_user_id, work_scope, is_active, permissions, menus } = req.body;

  const errors: { field: string; message: string }[] = [];
  const rawName = typeof name === 'string' ? name.trim() : '';
  if (!rawName) {
    errors.push({ field: 'name', message: 'Role name is required.' });
  } else {
    const duplicateName = store.getRoles().find(r => r.name.trim().toLowerCase() === rawName.toLowerCase());
    if (duplicateName) {
      errors.push({ field: 'name', message: `Role name '${rawName}' already exists.` });
    }
  }

  const rawCode = typeof code === 'string' ? code.trim() : '';
  const slug = (rawCode || rawName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!slug) {
    errors.push({ field: 'code', message: 'Role code or slug is required.' });
  } else if (store.getRoleByCode(slug)) {
    errors.push({ field: 'code', message: `Role code '${slug}' is already taken.` });
  }

  // Optional Department validation (only validate when provided)
  const cleanDept = typeof department === 'string' ? department.trim() : '';
  const deptObj = cleanDept ? store.getDepartmentByName(cleanDept) || store.getDepartmentByCode(cleanDept) : undefined;
  if (cleanDept) {
    if (!deptObj) {
      errors.push({ field: 'department', message: 'Selected department was not found. Please choose a valid department.' });
    } else if (deptObj.status !== 'active') {
      errors.push({ field: 'department', message: `Cannot assign inactive department '${deptObj.name}'.` });
    }
  }

  // Optional Role Type validation (Super Admin may create a role without Role Type)
  const cleanRoleType = typeof role_type === 'string' ? role_type.trim() : '';
  let canonicalRoleType: string | undefined = undefined;
  if (cleanRoleType) {
    const availableRoleTypes = await getMergedRoleTypeOptions();
    const matched = availableRoleTypes.find(rt => rt.toLowerCase() === cleanRoleType.toLowerCase());
    if (!matched) {
      errors.push({ field: 'role_type', message: 'Selected Role Type is not valid. Please choose from the list.' });
    } else {
      canonicalRoleType = matched;
    }
  }

  // Optional Reports To user reference
  const parsedReportsTo = parseReportsToUserId(reports_to_user_id);
  if (parsedReportsTo.error) {
    errors.push({ field: 'reports_to_user_id', message: parsedReportsTo.error });
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: errors[0]?.message || 'Validation failed. Please correct the highlighted fields.',
      errors,
    });
  }

  const cleanName = rawName;
  const cleanDesc = typeof description === 'string' ? description.trim() : '';
  const activeStatus = is_active !== false;
  const resolvedReportsToText = parsedReportsTo.summary?.name || (reports_to ? String(reports_to).trim() : undefined);
  const initialPerms = Array.isArray(permissions)
    ? Array.from(new Set(permissions.filter((p): p is string => typeof p === 'string' && p.trim().length > 0 && !SUPER_ADMIN_ONLY_PERMISSIONS.has(p.trim()))))
    : [];
  const validMenuKeys = new Set(getAllMenuCatalogEntries().map(m => m.menu_key));
  const initialMenus = Array.isArray(menus)
    ? Array.from(
        new Set(
          menus
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .map(m => m.trim())
            .filter(m => validMenuKeys.has(m))
        )
      )
    : [];

  const newRole = store.createRole(
    {
      name: cleanName,
      code: slug,
      description: cleanDesc,
      department: deptObj ? deptObj.name : undefined,
      role_type: canonicalRoleType,
      reports_to: resolvedReportsToText,
      reports_to_user_id: parsedReportsTo.value,
      work_scope: work_scope ? String(work_scope).trim() : undefined,
      is_system: false,
      is_active: activeStatus,
    },
    initialPerms
  );
  if (initialMenus.length > 0) {
    store.setRoleMenus(newRole.code, initialMenus);
  }

  if (pgPool && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    try {
      await store.syncRolePermissionsToPostgres(pgPool, newRole, initialPerms);
      if (initialMenus.length > 0) {
        await store.syncRoleMenusToPostgres(pgPool, newRole, initialMenus);
      }
      await store.flushPendingWrites();
    } catch (pgErr: any) {
      console.error('[PostgreSQL Role Create Sync Error]', pgErr);
      return res.status(500).json({
        success: false,
        message: 'Failed to persist role and permissions to PostgreSQL.',
      });
    }
  }

  store.logRbacPermissionAudit({
    actor_user_id: req.user!.id,
    actor_email: req.user!.email,
    target_type: 'role',
    target_id: newRole.id,
    target_code: newRole.code,
    action: 'ROLE_CREATED',
    previous_state: { permissions: [], menus: [] },
    new_state: {
      permissions: initialPerms,
      menus: initialMenus,
      details: `Created role '${cleanName}' [${slug}] with ${initialMenus.length} menu(s) and ${initialPerms.length} permission(s)`,
    },
    ip_address: req.ip || '127.0.0.1',
  });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'ROLE_CREATED',
    module: 'Role Management',
    details: `Created new role '${cleanName}' [${slug}] with ${initialPerms.length} permission(s) and ${initialMenus.length} menu(s)`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.status(201).json({
    success: true,
    message: 'System Role created successfully.',
    data: {
      ...newRole,
      department: newRole.department || null,
      role_type: newRole.role_type || null,
      reports_to_user_id: newRole.reports_to_user_id ?? null,
      reports_to_name: parsedReportsTo.summary?.name || null,
      reports_to_email: parsedReportsTo.summary?.email || null,
      reports_to_department: parsedReportsTo.summary?.department || null,
      permissions: initialPerms,
      menus: initialMenus,
      user_count: 0,
      assigned_users: [],
    },
  });
});

// 4. Update Role Details, Menus & Permissions
app.put('/api/roles/:id', authenticateToken, requirePermission('roles.edit'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const role = store.getRoleById(id);
  if (!role) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }

  const { name, description, department, role_type, reports_to, reports_to_user_id, work_scope, is_active, permissions, menus } = req.body;

  // Non-super-admin users cannot modify access/status of their own assigned role
  const actor = store.findUserById(req.user!.id);
  const actorRoles = actor ? store.getUserActiveRoles(actor) : (req.user!.role ? [req.user!.role] : []);
  const actorIsSuperAdmin = actorRoles.includes('super_admin');
  if (!actorIsSuperAdmin && actorRoles.includes(role.code) && (permissions !== undefined || menus !== undefined || is_active !== undefined)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You cannot modify access permissions, menus, or status for your own assigned role.',
    });
  }

  const errors: { field: string; message: string }[] = [];

  if (name !== undefined) {
    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) {
      errors.push({ field: 'name', message: 'Role name cannot be empty.' });
    } else {
      const duplicateName = store.getRoles().find(r => r.id !== role.id && r.name.trim().toLowerCase() === cleanName.toLowerCase());
      if (duplicateName) {
        errors.push({ field: 'name', message: `Role name '${cleanName}' already exists.` });
      }
    }
  }

  if (role.code === 'super_admin' && is_active === false) {
    errors.push({ field: 'is_active', message: `System-critical role '${role.name}' cannot be deactivated.` });
  }

  let hasDeptUpdate = false;
  let validatedDept: string | undefined = undefined;
  if (department !== undefined) {
    hasDeptUpdate = true;
    const cleanDept = String(department || '').trim();
    if (!cleanDept) {
      validatedDept = undefined;
    } else {
      const deptObj = store.getDepartmentByName(cleanDept) || store.getDepartmentByCode(cleanDept);
      const isUnchanged = (role.department || '').trim().toLowerCase() === cleanDept.toLowerCase();
      if (!deptObj) {
        errors.push({ field: 'department', message: 'Selected department was not found. Please choose a valid department.' });
      } else if (deptObj.status !== 'active' && !isUnchanged) {
        errors.push({ field: 'department', message: `Cannot assign inactive department '${deptObj.name}'.` });
      } else {
        validatedDept = deptObj.name;
      }
    }
  }

  let hasRoleTypeUpdate = false;
  let validatedRoleType: string | undefined = undefined;
  if (role_type !== undefined) {
    hasRoleTypeUpdate = true;
    const cleanRoleType = String(role_type || '').trim();
    if (!cleanRoleType) {
      validatedRoleType = undefined;
    } else {
      const isUnchanged = (role.role_type || '').trim().toLowerCase() === cleanRoleType.toLowerCase();
      const availableRoleTypes = await getMergedRoleTypeOptions();
      const matched = availableRoleTypes.find(rt => rt.toLowerCase() === cleanRoleType.toLowerCase());
      if (matched) {
        validatedRoleType = matched;
      } else if (isUnchanged) {
        validatedRoleType = cleanRoleType;
      } else {
        errors.push({ field: 'role_type', message: 'Selected Role Type is not valid. Please choose from the list.' });
      }
    }
  }

  let parsedReportsTo: ReturnType<typeof parseReportsToUserId> | undefined = undefined;
  if (reports_to_user_id !== undefined) {
    parsedReportsTo = parseReportsToUserId(reports_to_user_id);
    if (parsedReportsTo.error) {
      errors.push({ field: 'reports_to_user_id', message: parsedReportsTo.error });
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: errors[0]?.message || 'Validation failed.',
      errors,
    });
  }

  const prevPerms = store.getRolePermissions(role.code);
  const prevMenus = store.getRoleMenus(role.code);

  const updatedFields: Partial<typeof role> = {};
  if (name !== undefined) updatedFields.name = name.trim();
  if (description !== undefined) updatedFields.description = typeof description === 'string' ? description.trim() : '';
  if (hasDeptUpdate) updatedFields.department = validatedDept;
  if (hasRoleTypeUpdate) updatedFields.role_type = validatedRoleType;
  if (parsedReportsTo !== undefined) {
    updatedFields.reports_to_user_id = parsedReportsTo.value;
    updatedFields.reports_to = parsedReportsTo.summary?.name || undefined;
  } else if (reports_to !== undefined) {
    updatedFields.reports_to = String(reports_to || '').trim() || undefined;
  }
  if (work_scope !== undefined) updatedFields.work_scope = String(work_scope || '').trim() || undefined;
  if (is_active !== undefined) updatedFields.is_active = !!is_active;

  const normalizedPerms = Array.isArray(permissions)
    ? Array.from(new Set(permissions.filter((p): p is string => typeof p === 'string' && p.trim().length > 0 && (actorIsSuperAdmin || !SUPER_ADMIN_ONLY_PERMISSIONS.has(p.trim())))))
    : undefined;
  const validMenuKeys = new Set(getAllMenuCatalogEntries().map(m => m.menu_key));
  const normalizedMenus = Array.isArray(menus)
    ? Array.from(
        new Set(
          menus
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .map(m => m.trim())
            .filter(m => validMenuKeys.has(m))
        )
      )
    : undefined;

  const updatedRole = store.updateRole(id, updatedFields, normalizedPerms);
  if (!updatedRole) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }
  if (normalizedMenus !== undefined) {
    store.setRoleMenus(updatedRole.code, normalizedMenus);
  }

  const effectiveRolePerms =
    normalizedPerms !== undefined ? normalizedPerms : store.getRolePermissions(updatedRole.code);
  const effectiveRoleMenus =
    normalizedMenus !== undefined ? normalizedMenus : store.getRoleMenus(updatedRole.code);

  if (pgPool && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    try {
      await store.syncRolePermissionsToPostgres(pgPool, updatedRole, effectiveRolePerms);
      if (normalizedMenus !== undefined) {
        await store.syncRoleMenusToPostgres(pgPool, updatedRole, effectiveRoleMenus);
      }
      await store.flushPendingWrites();
    } catch (pgErr: any) {
      console.error('[PostgreSQL Role Update Sync Error]', pgErr);
      return res.status(500).json({
        success: false,
        message: 'Failed to persist role changes to PostgreSQL.',
      });
    }
  }

  store.logRbacPermissionAudit({
    actor_user_id: req.user!.id,
    actor_email: req.user!.email,
    target_type: 'role',
    target_id: updatedRole.id,
    target_code: updatedRole.code,
    action: 'ROLE_UPDATED',
    previous_state: { permissions: prevPerms, menus: prevMenus },
    new_state: {
      permissions: effectiveRolePerms,
      menus: effectiveRoleMenus,
      is_active: updatedRole.is_active,
      details: `Updated role '${updatedRole.name}' [${updatedRole.code}] (${effectiveRoleMenus.length} menu(s), ${effectiveRolePerms.length} permission(s), active: ${updatedRole.is_active})`,
    },
    ip_address: req.ip || '127.0.0.1',
  });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'ROLE_UPDATED',
    module: 'Role Management',
    details: `Updated role definition for '${updatedRole.name}' [${updatedRole.code}]`,
    ip_address: req.ip || '127.0.0.1',
  });

  broadcastRbacUpdate({ roleCode: updatedRole.code, reason: 'ROLE_UPDATED' });
  const assigned_users = getRoleAssignedUsers(updatedRole.code);
  const reportsToSummary = store.resolveUserSummary(updatedRole.reports_to_user_id);

  res.json({
    success: true,
    message: `Role '${updatedRole.name}' updated successfully.`,
    data: {
      ...updatedRole,
      department: updatedRole.department || null,
      role_type: updatedRole.role_type || null,
      reports_to_user_id: updatedRole.reports_to_user_id ?? null,
      reports_to_name: reportsToSummary?.name || null,
      reports_to_email: reportsToSummary?.email || null,
      reports_to_department: reportsToSummary?.department || null,
      permissions: effectiveRolePerms,
      menus: effectiveRoleMenus,
      user_count: assigned_users.length,
      assigned_users,
    },
  });
});

// 5. Delete Role (all non-super_admin roles without active user assignment)
app.delete('/api/roles/:id', authenticateToken, requirePermission('roles.delete'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const role = store.getRoleById(id);
  if (!role) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }

  const prevPerms = store.getRolePermissions(role.code);
  const prevMenus = store.getRoleMenus(role.code);
  const result = store.deleteRole(id);
  if (!result.success) {
    return res.status(400).json({ success: false, message: result.message });
  }

  if (pgPool && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    try {
      await store.deleteRoleFromPostgres(pgPool, id, role.code);
      await store.flushPendingWrites();
    } catch (pgErr: any) {
      console.error('[PostgreSQL Role Delete Sync Error]', pgErr);
      return res.status(500).json({
        success: false,
        message: 'Failed to delete role from PostgreSQL.',
      });
    }
  }

  store.logRbacPermissionAudit({
    actor_user_id: req.user!.id,
    actor_email: req.user!.email,
    target_type: 'role',
    target_id: role.id,
    target_code: role.code,
    action: 'ROLE_DELETED',
    previous_state: { permissions: prevPerms, menus: prevMenus },
    new_state: { permissions: [], menus: [], details: `Deleted role '${role.name}' [${role.code}]` },
    ip_address: req.ip || '127.0.0.1',
  });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'ROLE_DELETED',
    module: 'Role Management',
    details: `Deleted role: '${role.name}' [${role.code}]`,
    ip_address: req.ip || '127.0.0.1',
  });

  broadcastRbacUpdate({ roleCode: role.code, reason: 'ROLE_DELETED' });

  res.json({
    success: true,
    message: result.message,
  });
});

// 6. Toggle Role Status (separate roles.enable / roles.disable enforcement; protects super_admin)
app.put('/api/roles/:id/status', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const role = store.getRoleById(id);
  if (!role) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }

  const { is_active } = req.body;
  if (is_active === undefined) {
    return res.status(400).json({ success: false, message: 'Role status (is_active) is required.' });
  }
  if (!checkStatusTogglePermission(req, res, 'roles', Boolean(is_active))) {
    return;
  }
  if (role.code === 'super_admin' && is_active === false) {
    return res.status(400).json({ success: false, message: `System-critical role '${role.name}' cannot be disabled.` });
  }

  const updated = store.updateRole(id, { is_active: !!is_active });
  if (!updated) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }

  if (pgPool && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    try {
      await pgPool.query(
        'UPDATE roles SET is_active = $1, updated_at = NOW() WHERE id = $2 OR LOWER(TRIM(code)) = LOWER(TRIM($3))',
        [!!is_active, id, updated.code]
      );
      await store.flushPendingWrites();
    } catch (pgErr: any) {
      console.error('[PostgreSQL Role Status Sync Error]', pgErr);
      return res.status(500).json({
        success: false,
        message: 'Failed to persist role status to PostgreSQL.',
      });
    }
  }

  store.logRbacPermissionAudit({
    actor_user_id: req.user!.id,
    actor_email: req.user!.email,
    target_type: 'role',
    target_id: updated.id,
    target_code: updated.code,
    action: is_active ? 'ROLE_ACTIVATED' : 'ROLE_DISABLED',
    previous_state: {
      is_active: !is_active,
      permissions: store.getRolePermissions(updated.code),
      menus: store.getRoleMenus(updated.code),
    },
    new_state: {
      is_active: Boolean(is_active),
      permissions: store.getRolePermissions(updated.code),
      menus: store.getRoleMenus(updated.code),
      details: `${is_active ? 'Activated' : 'Disabled'} role '${updated.name}' [${updated.code}]`,
    },
    ip_address: req.ip || '127.0.0.1',
  });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: is_active ? 'ROLE_ACTIVATED' : 'ROLE_DISABLED',
    module: 'Role Management',
    details: `${is_active ? 'Activated' : 'Disabled'} role: '${role.name}'`,
    ip_address: req.ip || '127.0.0.1',
  });

  broadcastRbacUpdate({ roleCode: updated.code, reason: 'ROLE_STATUS_CHANGED' });

  res.json({
    success: true,
    message: `Role '${role.name}' ${is_active ? 'activated' : 'disabled'} successfully.`,
    data: {
      ...updated,
      permissions: store.getRolePermissions(updated.code),
      menus: store.getRoleMenus(updated.code),
    },
  });
});

// 7. Update Permissions (and optional Menus) for Role (by ID or Code)
app.put(['/api/roles/:id/permissions', '/api/roles/:code/permissions'], authenticateToken, requirePermission('permissions.assign'), async (req: AuthenticatedRequest, res) => {
  const param = req.params.id || req.params.code;
  let role = !isNaN(Number(param)) ? store.getRoleById(Number(param)) : store.getRoleByCode(param);

  if (!role) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }

  const { permissions, menus } = req.body;
  if (!Array.isArray(permissions)) {
    return res.status(400).json({ success: false, message: 'Permissions payload must be an array of permission strings.' });
  }

  const actor = store.findUserById(req.user!.id);
  const actorRoles = actor ? store.getUserActiveRoles(actor) : (req.user!.role ? [req.user!.role] : []);
  const actorIsSuperAdmin = actorRoles.includes('super_admin');
  if (!actorIsSuperAdmin && actorRoles.includes(role.code)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You cannot modify access permissions for your own assigned role.',
    });
  }

  const prevPerms = store.getRolePermissions(role.code);
  const prevMenus = store.getRoleMenus(role.code);

  // Prevent duplicate assignments & normalize strings
  const uniquePerms = Array.from(
    new Set(permissions.filter((p): p is string => typeof p === 'string' && p.trim().length > 0 && (actorIsSuperAdmin || !SUPER_ADMIN_ONLY_PERMISSIONS.has(p.trim()))))
  );
  const validMenuKeys = new Set(getAllMenuCatalogEntries().map(m => m.menu_key));
  const uniqueMenus = Array.isArray(menus)
    ? Array.from(
        new Set(
          menus
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .map(m => m.trim())
            .filter(m => validMenuKeys.has(m))
        )
      )
    : undefined;

  store.setRolePermissions(role.code, uniquePerms);
  if (uniqueMenus !== undefined) {
    store.setRoleMenus(role.code, uniqueMenus);
  }

  if (pgPool && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    try {
      await store.syncRolePermissionsToPostgres(pgPool, role, uniquePerms);
      if (uniqueMenus !== undefined) {
        await store.syncRoleMenusToPostgres(pgPool, role, uniqueMenus);
      }
      await store.flushPendingWrites();
    } catch (pgErr: any) {
      console.error('[PostgreSQL Role Permissions Sync Error]', pgErr);
      return res.status(500).json({
        success: false,
        message: 'Failed to persist role permissions to PostgreSQL.',
      });
    }
  }

  const finalMenus = uniqueMenus !== undefined ? uniqueMenus : store.getRoleMenus(role.code);

  store.logRbacPermissionAudit({
    actor_user_id: req.user!.id,
    actor_email: req.user!.email,
    target_type: 'role',
    target_id: role.id,
    target_code: role.code,
    action: 'PERMISSIONS_ASSIGNED',
    previous_state: { permissions: prevPerms, menus: prevMenus },
    new_state: {
      permissions: uniquePerms,
      menus: finalMenus,
      details: `Updated permissions for role '${role.name}' (${uniquePerms.length} permission(s), ${finalMenus.length} menu(s))`,
    },
    ip_address: req.ip || '127.0.0.1',
  });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'PERMISSIONS_ASSIGNED',
    module: 'Permissions',
    details: `Updated permissions for role '${role.name}' (${uniquePerms.length} assigned)`,
    ip_address: req.ip || '127.0.0.1',
  });

  broadcastRbacUpdate({ roleCode: role.code, reason: 'ROLE_PERMISSIONS_UPDATED' });

  res.json({
    success: true,
    message: `Permissions updated successfully for role '${role.name}'.`,
    data: {
      role: role.code,
      permissions: uniquePerms,
      menus: finalMenus,
    },
  });
});

// 7b. Update Menu Assignments for Role (by ID or Code)
app.put(['/api/roles/:id/menus', '/api/roles/:code/menus'], authenticateToken, requirePermission('permissions.assign'), async (req: AuthenticatedRequest, res) => {
  const param = req.params.id || req.params.code;
  const role = !isNaN(Number(param)) ? store.getRoleById(Number(param)) : store.getRoleByCode(param);

  if (!role) {
    return res.status(404).json({ success: false, message: 'Role not found.' });
  }

  const rawMenus = Array.isArray(req.body?.menus)
    ? req.body.menus
    : Array.isArray(req.body?.menu_keys)
    ? req.body.menu_keys
    : null;
  if (!rawMenus) {
    return res.status(400).json({ success: false, message: 'menus array is required.' });
  }

  const actor = store.findUserById(req.user!.id);
  const actorRoles = actor ? store.getUserActiveRoles(actor) : (req.user!.role ? [req.user!.role] : []);
  if (!actorRoles.includes('super_admin') && actorRoles.includes(role.code)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You cannot modify assigned menus for your own assigned role.',
    });
  }

  const prevMenus = store.getRoleMenus(role.code);
  const perms = store.getRolePermissions(role.code);
  const validKeys = new Set(getAllMenuCatalogEntries().map(m => m.menu_key));
  const uniqueMenus: string[] = Array.from(
    new Set<string>(
      (rawMenus as unknown[])
        .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        .map((m) => m.trim())
        .filter((m) => validKeys.has(m))
    )
  );

  store.setRoleMenus(role.code, uniqueMenus);

  if (pgPool && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    try {
      await store.syncRoleMenusToPostgres(pgPool, role, uniqueMenus);
      await store.flushPendingWrites();
    } catch (pgErr: any) {
      console.error('[PostgreSQL Role Menus Sync Error]', pgErr);
      return res.status(500).json({
        success: false,
        message: 'Failed to persist role menus to PostgreSQL.',
      });
    }
  }

  store.logRbacPermissionAudit({
    actor_user_id: req.user!.id,
    actor_email: req.user!.email,
    target_type: 'role',
    target_id: role.id,
    target_code: role.code,
    action: 'MENUS_ASSIGNED',
    previous_state: { permissions: perms, menus: prevMenus },
    new_state: {
      permissions: perms,
      menus: uniqueMenus,
      details: `Updated menu assignments for role '${role.name}' (${uniqueMenus.length} menu(s))`,
    },
    ip_address: req.ip || '127.0.0.1',
  });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'MENUS_ASSIGNED',
    module: 'Permissions',
    details: `Updated menu assignments for role '${role.name}' (${uniqueMenus.length} assigned)`,
    ip_address: req.ip || '127.0.0.1',
  });

  broadcastRbacUpdate({ roleCode: role.code, reason: 'ROLE_MENUS_UPDATED' });

  res.json({
    success: true,
    message: `Menus updated successfully for role '${role.name}'.`,
    data: {
      role: role.code,
      menus: uniqueMenus,
    },
  });
});

// 8. List All System Permissions
app.get('/api/permissions', authenticateToken, requirePermission('permissions.view'), (req: AuthenticatedRequest, res) => {
  const perms = store.getPermissions();
  res.json({
    success: true,
    message: `Retrieved ${perms.length} system permission(s).`,
    data: perms,
  });
});

// 8b. Hierarchical RBAC Menu Catalog & Audit History
app.get('/api/rbac/menus', authenticateToken, requirePermission('roles.view'), (_req: AuthenticatedRequest, res) => {
  res.json({
    success: true,
    message: 'Hierarchical RBAC menu catalog retrieved.',
    data: {
      tree: PRIORITY_MENU_SPECS,
      flat: getAllMenuCatalogEntries(),
    },
  });
});

app.get('/api/rbac/audit-history', authenticateToken, requirePermission('roles.view'), (req: AuthenticatedRequest, res) => {
  const roleCode = typeof req.query.role_code === 'string' ? req.query.role_code.trim() : undefined;
  const logs = store.getRbacPermissionAuditLogs(roleCode ? { target_code: roleCode } : undefined);
  res.json({
    success: true,
    message: `Retrieved ${logs.length} permission change audit record(s).`,
    data: logs,
  });
});

// 9. Menu Items Catalog for Permission Matrix (Section 8)
app.get('/api/navigation/menu-items', authenticateToken, requirePermission('roles.view'), (req: AuthenticatedRequest, res) => {
  const prioritized = buildFlattenedMenuCatalog();
  const stored = store.getNavigationMenus();
  const byId = new Map(stored.map(m => [m.id, m]));
  const merged = prioritized.map(p => ({
    ...p,
    is_active: byId.get(p.id)?.is_active ?? p.is_active,
    required_permission: byId.get(p.id)?.required_permission ?? p.required_permission,
  }));
  res.json({
    success: true,
    message: 'Menu items retrieved for matrix mapping.',
    data: merged,
  });
});

// --- Role-Specific Platform & Governance Dashboard Data API ---
app.get('/api/dashboard/widgets', authenticateToken, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = store.findUserById(req.user!.id);
    const roles = user
      ? store.getUserActiveRoles(user)
      : (req.user!.role && store.getRoleByCode(req.user!.role)?.is_active ? [req.user!.role] : []);
    if (roles.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: No active role assigned. Contact your administrator.',
      });
    }
    const isSuper = roles.includes('super_admin');
    const perms = isSuper
      ? ['*']
      : user
      ? store.getUserEffectivePermissions(user)
      : store.getRolePermissions(roles[0]);
    const hasPerm = (code: string) => isSuper || perms.includes('*') || perms.includes(code);
    const assignedMenus = isSuper ? [] : user ? store.getUserEffectiveMenus(user) : store.getRoleMenus(roles[0]);
    if (!isSuper && !hasPerm('dashboard.view') && !hasPerm('menu.dashboard')) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Missing required authorization [dashboard.view].',
      });
    }
    if (!isSuper && assignedMenus.length > 0 && !assignedMenus.includes('dashboard')) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Dashboard menu is not assigned to your active role.',
      });
    }

    const users = store.getAllUsers();
    const activeUsersCount = users.filter(u => u.is_active).length;
    const departments = store.getDepartments();
    const activeDepartmentsCount = departments.length;
    const activeRoles = store.getRoles().filter(r => r.is_active);
    const activeSessionsAll = store.getAllSessions({ status: 'active' });
    const securityMetrics = securityStore.getOverviewMetrics();
    const totalActiveSessions = Math.max(activeSessionsAll.length, securityMetrics.active_sessions_count || 0);
    const ownActiveSessionCount = store.getUserSessions(req.user!.id).filter(s => !s.is_revoked).length;
    const pgHealth = await checkPostgresHealth();
    const personaMeta = resolveDashboardPersona(req.user!.role, roles);

    const allAudit = store.getAuditTrail();
    const visibleAudit = hasPerm('settings.audit.view') || hasPerm('security.view') || hasPerm('settings.view')
      ? allAudit.slice(0, 8)
      : allAudit.filter(a => a.user_email.toLowerCase() === req.user!.email.toLowerCase()).slice(0, 5);

    const summaryCards: Array<{
      id: string;
      title: string;
      value: string | number;
      status: string;
      description: string;
      route: string;
      permission: string;
    }> = [];

    if (hasPerm('users.view') || hasPerm('action.users_view')) {
      summaryCards.push({
        id: 'registered_accounts',
        title: 'Total Users',
        value: users.length,
        status: 'normal',
        description: `${activeUsersCount} active user account${activeUsersCount === 1 ? '' : 's'}`,
        route: '/users',
        permission: 'users.view',
      });
    }

    if (hasPerm('departments.view')) {
      summaryCards.push({
        id: 'departments_count',
        title: 'Departments',
        value: activeDepartmentsCount,
        status: 'normal',
        description: `${departments.length} total configured department${departments.length === 1 ? '' : 's'}`,
        route: '/administration/departments',
        permission: 'departments.view',
      });
    }

    if (hasPerm('roles.view')) {
      summaryCards.push({
        id: 'system_roles',
        title: 'Configured Roles',
        value: activeRoles.length,
        status: 'success',
        description: 'Active RBAC roles in access matrix',
        route: '/roles',
        permission: 'roles.view',
      });
    }

    if (hasPerm('settings.sessions.view') || hasPerm('security.view')) {
      summaryCards.push({
        id: 'active_sessions',
        title: 'Active Sessions',
        value: totalActiveSessions,
        status: 'normal',
        description: `${ownActiveSessionCount} on your current account`,
        route: '/security-center',
        permission: 'settings.sessions.view',
      });
    } else {
      summaryCards.push({
        id: 'active_sessions',
        title: 'Your Sessions',
        value: ownActiveSessionCount,
        status: 'normal',
        description: 'Active authenticated sessions',
        route: '/profile',
        permission: 'menu.dashboard',
      });
    }

    const securityEvents24h = allAudit.filter(a => {
      const t = new Date(a.timestamp).getTime();
      return Number.isFinite(t) && Date.now() - t <= 86400000;
    }).length;

    const canViewGovernance =
      isSuper ||
      hasPerm('users.view') ||
      hasPerm('roles.view') ||
      hasPerm('security.view') ||
      hasPerm('settings.audit.view') ||
      hasPerm('settings.view');

    const rolesOverview =
      isSuper || hasPerm('roles.view') || hasPerm('roles.manage')
        ? activeRoles.map((r) => {
            const roleCode = String(r.code || '').toLowerCase();
            const userCount = users.filter(
              (u) =>
                u.is_active &&
                (String(u.role || '').toLowerCase() === roleCode ||
                  (Array.isArray(u.roles) && u.roles.some((ur) => String(ur).toLowerCase() === roleCode)))
            ).length;
            return {
              id: r.id,
              code: r.code,
              name: r.name,
              is_system: Boolean(r.is_system),
              permission_count: store.getRolePermissions(r.code).length,
              user_count: userCount,
            };
          })
        : null;

    const candidateQuickActions: Array<{
      id: string;
      label: string;
      description: string;
      route: string;
      icon: string;
      anyPerms: string[];
      personas?: string[];
    }> = [
      {
        id: 'qa_users',
        label: 'Users & Employees',
        description: 'Manage accounts, role assignments, and employee status',
        route: '/users',
        icon: 'Users',
        anyPerms: ['users.view', 'users.manage'],
        personas: ['super_admin', 'admin'],
      },
      {
        id: 'qa_roles',
        label: 'Roles & Access',
        description: 'Configure RBAC roles and permission boundaries',
        route: '/access-management',
        icon: 'Shield',
        anyPerms: ['permissions.assign', 'roles.manage', 'roles.view'],
        personas: ['super_admin', 'admin'],
      },
      {
        id: 'qa_security',
        label: 'Security & Audit Logs',
        description: 'Review active sessions, alerts, and audit trail',
        route: '/security-center',
        icon: 'ShieldAlert',
        anyPerms: ['security.view', 'security.manage', 'settings.audit.view'],
        personas: ['super_admin'],
      },
      {
        id: 'qa_settings',
        label: 'System Settings',
        description: 'Configure workspace, backups, and security policies',
        route: '/settings/general',
        icon: 'Settings',
        anyPerms: ['settings.view', 'settings.edit'],
        personas: ['super_admin', 'admin'],
      },
      {
        id: 'qa_assign',
        label: 'Assign Operations',
        description: 'Allocate employees, machines, and targets to shifts',
        route: '/workforce/operations-engine/assignments',
        icon: 'ClipboardCheck',
        anyPerms: ['operations.assignments.manage', 'operations.manage'],
        personas: ['admin', 'manager', 'supervisor'],
      },
      {
        id: 'qa_live',
        label: 'Live Workforce',
        description: 'Monitor active floor operations and live output',
        route: '/workforce/performance/live',
        icon: 'Monitor',
        anyPerms: ['performance.view', 'performance.view_department', 'performance.view_self', 'menu.workforce'],
        personas: ['manager', 'supervisor', 'employee'],
      },
      {
        id: 'qa_quality',
        label: 'Quality Inspection',
        description: 'Review pending batches, defects, and rework approvals',
        route: '/workforce/operations-engine/quality',
        icon: 'ShieldCheck',
        anyPerms: ['operations.quality.inspect', 'operations.quality.approve', 'operations.quality.view'],
        personas: ['quality_inspector', 'manager', 'supervisor'],
      },
      {
        id: 'qa_readiness',
        label: 'Production Readiness & WIP',
        description: 'Track work order component sets and completion rates',
        route: '/workforce/operations-engine/readiness',
        icon: 'PackageCheck',
        anyPerms: ['operations.readiness.view', 'operations.readiness.manage', 'production.view'],
        personas: ['manager', 'admin', 'quality_inspector'],
      },
      {
        id: 'qa_forecast',
        label: 'Forecasting & Bottlenecks',
        description: 'Inspect bottleneck stages and daily capacity outlook',
        route: '/workforce/operations-engine/forecasting',
        icon: 'TrendingUp',
        anyPerms: ['operations.forecasts.view', 'operations.forecasting.view', 'reports.forecast.view'],
        personas: ['manager', 'super_admin'],
      },
      {
        id: 'qa_reports',
        label: 'Fair Performance & Reports',
        description: 'Inspect standard-time scores and quality metrics',
        route: '/workforce/operations-engine',
        icon: 'Activity',
        anyPerms: ['operations.performance.view', 'performance.view', 'reports.employee_performance.view', 'dashboard.employee_performance.view'],
        personas: ['manager', 'supervisor', 'admin', 'super_admin'],
      },
      {
        id: 'qa_rewards',
        label: 'Best Employee & Rewards',
        description: 'View performance awards and eligibility rankings',
        route: '/workforce/operations-engine/rewards',
        icon: 'Trophy',
        anyPerms: ['operations.rewards.view', 'operations.rewards.manage', 'operations.rewards.approve', 'dashboard.rewards.view'],
        personas: ['manager', 'admin', 'super_admin'],
      },
      {
        id: 'qa_profile',
        label: 'My Profile',
        description: 'Review personal account details and session status',
        route: '/profile',
        icon: 'User',
        anyPerms: ['menu.profile', 'profile.view'],
        personas: ['employee', 'quality_inspector', 'supervisor'],
      },
    ];

    const quickActions = candidateQuickActions
      .filter(
        (qa) =>
          (!qa.personas || qa.personas.includes(personaMeta.persona)) &&
          qa.anyPerms.some((code) => hasPerm(code))
      )
      .slice(0, 4)
      .map(({ id, label, description, route, icon }) => ({
        id,
        label,
        description,
        route,
        icon,
      }));

    const canViewSystemHealth =
      isSuper || hasPerm('settings.view') || hasPerm('security.view') || hasPerm('settings.backups.view');
    const latestBackup = canViewSystemHealth
      ? securityStore.getBackupHistory({ page: 1, limit: 1 }).items?.[0] || null
      : null;

    res.json({
      success: true,
      message: 'Dashboard data retrieved',
      data: {
        persona: personaMeta,
        summaryCards,
        rolesOverview,
        quickActions,
        governanceOverview: canViewGovernance
          ? {
              total_users: users.length,
              active_users: activeUsersCount,
              inactive_users: Math.max(0, users.length - activeUsersCount),
              locked_users: users.filter((u) => u.is_locked).length,
              unverified_users: users.filter((u) => !u.is_verified).length,
              total_departments: departments.length,
              active_departments: activeDepartmentsCount,
              active_roles: activeRoles.length,
              active_sessions: totalActiveSessions,
              audit_events_24h: securityEvents24h,
              audit_total: allAudit.length,
            }
          : null,
        systemHealth: canViewSystemHealth
          ? {
              database_connected: pgHealth.connected,
              database_latency_ms: pgHealth.latency_ms,
              pool_total: pgHealth.pool_total,
              pool_idle: pgHealth.pool_idle,
              active_sessions: totalActiveSessions,
              security_events_24h: securityEvents24h,
              last_backup_at: latestBackup?.completed_at || latestBackup?.started_at || null,
              last_backup_status: latestBackup?.verification_status || (pgHealth.connected ? 'ready' : 'offline'),
            }
          : null,
        recentActivity: visibleAudit.map(a => ({
          id: `audit-${a.id}`,
          action: a.action,
          module: a.module,
          details: a.details,
          actor: a.user_email,
          user_email: a.user_email,
          timestamp: a.timestamp,
        })),
        systemReadiness: {
          database: pgHealth.connected ? 'connected' : 'unavailable',
          database_error: pgHealth.connected ? null : 'PostgreSQL database connection unavailable',
          rbac: 'enforced',
          navigation: 'priority_ordered',
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

const normalizeSettingsPermSlug = (rawCategory?: string): string => {
  const c = String(rawCategory || '').trim().toLowerCase().replace(/-/g, '_');
  if (c === 'email_smtp' || c === 'email') return 'email';
  if (c === 'application_preferences' || c === 'preferences') return 'preferences';
  return c;
};

const requireSettingsAction = (action: 'view' | 'edit' | 'reset', scope: 'category' | 'item' | 'all' = 'category') => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required.' });
    }
    const user = store.findUserById(req.user.id);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Unauthorized: User account no longer exists.' });
    }
    const activeRoles = store.getUserActiveRoles(user);
    if (activeRoles.length === 0) {
      return res.status(403).json({ success: false, message: 'Forbidden: No active role assigned. Contact your administrator.' });
    }
    if (activeRoles.includes('super_admin')) {
      return next();
    }
    const perms = store.getUserEffectivePermissions(user);
    if (perms.includes('*')) {
      return next();
    }
    const rawCategory = (req.params?.category as string) || (req.query?.category as string) || '';
    const slug = normalizeSettingsPermSlug(rawCategory);
    let allowed = false;
    let requiredLabel = 'settings.view';
    if (action === 'view') {
      requiredLabel = slug ? `settings.${slug}.view` : 'settings.view';
      allowed = slug
        ? perms.includes('settings.view') || perms.includes(`settings.${slug}.view`)
        : perms.includes('settings.view') || perms.some(p => p.startsWith('settings.') && p.endsWith('.view'));
    } else if (action === 'edit') {
      requiredLabel = slug ? `settings.${slug}.edit` : 'settings.edit';
      allowed = perms.includes('settings.edit') || (slug ? perms.includes(`settings.${slug}.edit`) : false);
    } else if (action === 'reset') {
      if (scope === 'all') {
        requiredLabel = 'settings.reset.all';
        allowed = perms.includes('settings.reset.all');
      } else if (scope === 'item') {
        requiredLabel = 'settings.reset.item';
        allowed =
          perms.includes('settings.reset.all') ||
          perms.includes('settings.reset.item') ||
          perms.includes('settings.reset.setting');
      } else {
        requiredLabel = slug ? `settings.${slug}.reset` : 'settings.reset.category';
        allowed =
          perms.includes('settings.reset.all') ||
          perms.includes('settings.reset.category') ||
          (slug ? perms.includes(`settings.${slug}.reset`) : false);
      }
    }
    if (!allowed) {
      const dev = extractDeviceContext(req);
      store.logAudit({
        user_id: req.user.id,
        user_email: req.user.email,
        action: 'ACCESS_DENIED',
        module: 'Authorization',
        details: `Access denied to [${requiredLabel}]. Active roles: ${activeRoles.join(', ')}`,
        ip_address: dev.ipAddress,
      });
      return res.status(403).json({
        success: false,
        message: `Forbidden: You lack required permission '${requiredLabel}'.`,
        required_permission: requiredLabel,
      });
    }
    return next();
  };
};

// --- Unified Settings & Configuration Governance APIs ---
// 1. Get Effective System Settings (all categories, or filtered by ?category=)
app.get('/api/settings/effective', authenticateToken, requireSettingsAction('view'), (req: AuthenticatedRequest, res) => {
  const category = (req.query.category as string) || undefined;
  const result = store.getEffectiveSettings(category);
  res.json({
    success: true,
    message: 'Effective system settings retrieved',
    data: result,
  });
});

// 2. Get Category Definitions and Effective Settings
app.get('/api/settings/category/:category', authenticateToken, requireSettingsAction('view'), (req: AuthenticatedRequest, res) => {
  const category = req.params.category;
  const result = store.getEffectiveSettings(category);
  res.json({
    success: true,
    message: `Settings retrieved for category '${category}'`,
    data: result,
  });
});

// 3. Update Category Settings (Database Override)
app.post('/api/settings/category/:category', authenticateToken, requireSettingsAction('edit'), (req: AuthenticatedRequest, res) => {
  const category = req.params.category;
  const updates = req.body || {};
  const prevSettings = store.getSettings();

  const result = store.updateCategorySettings(category, updates, req.user!.email);

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'CATEGORY_SETTINGS_UPDATED',
    module: 'Settings',
    details: `Updated ${result.updated.length} setting(s) in category '${category}': ${result.updated.join(', ')}`,
    previous_value: JSON.stringify(prevSettings),
    updated_value: JSON.stringify(store.getSettings()),
    ip_address: req.ip || '127.0.0.1',
  });

  if (category === 'email_smtp') {
    emailService.reloadConfig();
  }

  res.json({
    success: true,
    message: `Settings for '${category}' saved successfully.`,
    data: store.getEffectiveSettings(category),
  });
});

// 4. Reset Category to .env Defaults (Removes Database Overrides for that category)
app.post('/api/settings/category/:category/reset', authenticateToken, requireSettingsAction('reset', 'category'), (req: AuthenticatedRequest, res) => {
  const category = req.params.category;
  const result = store.resetSettingCategory(category);

  if (category === 'email_smtp') {
    emailService.reloadConfig();
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'CATEGORY_SETTINGS_RESET',
    module: 'Settings',
    details: `Reverted ${result.count} override(s) in category '${category}' to .env defaults.`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: `Category '${category}' reset to original .env defaults. Removed ${result.count} database override(s).`,
    data: store.getEffectiveSettings(category),
  });
});

// 5. Reset Single Setting Key to .env Default
app.post('/api/settings/key/:key/reset', authenticateToken, requireSettingsAction('reset', 'item'), (req: AuthenticatedRequest, res) => {
  const key = req.params.key;
  const removed = store.resetSettingKey(key);

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'SETTING_KEY_RESET',
    module: 'Settings',
    details: `Reverted setting '${key}' to original .env default.`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: `Setting '${key}' reverted to .env default.`,
    removed,
  });
});

// 6. Reset ALL Configurable Settings to .env Defaults
app.post('/api/settings/reset-all', authenticateToken, requireSettingsAction('reset', 'all'), (req: AuthenticatedRequest, res) => {
  const result = store.resetAllSettings();

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'ALL_SETTINGS_RESET',
    module: 'Settings',
    details: `All database overrides cleared (${result.count} cleared). Reverted to original .env defaults.`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: `All configurable settings have been successfully restored to their original .env defaults (${result.count} overrides removed).`,
    data: store.getEffectiveSettings(),
  });
});

// 7. Test Email & SMTP Connectivity
app.post('/api/settings/email-smtp/test', authenticateToken, requirePermission('settings.edit'), async (req: AuthenticatedRequest, res) => {
  const recipientEmail = req.body.recipient_email || req.user!.email;

  if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    return res.status(400).json({ success: false, message: 'Valid recipient email address is required.' });
  }

  const result = await emailService.sendTestEmail({
    recipientEmail,
    senderName: process.env.SMTP_FROM_NAME || 'Nexora Services',
    senderEmail: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
  });

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: result.success ? 'SMTP_TEST_EMAIL_SUCCESS' : 'SMTP_TEST_EMAIL_FAILED',
    module: 'Settings',
    details: result.success
      ? `Successfully dispatched SMTP test verification email to ${recipientEmail}`
      : `Failed to dispatch SMTP test verification email to ${recipientEmail}: ${result.error}`,
    ip_address: req.ip || '127.0.0.1',
  });

  if (result.success) {
    return res.json({
      success: true,
      message: `Test email successfully dispatched to ${recipientEmail}. Please check your inbox or spam folder.`,
      messageId: result.messageId,
    });
  } else {
    return res.status(500).json({
      success: false,
      message: result.error || 'Failed to send test verification email. Please check your SMTP credentials.',
    });
  }
});

// 7b. Test SMTP Connection Handshake (without sending email)
app.post('/api/settings/email-smtp/verify-connection', authenticateToken, requirePermission('settings.view'), async (req: AuthenticatedRequest, res) => {
  const result = await emailService.testConnection();
  if (result.success) {
    return res.json({
      success: true,
      message: 'SMTP handshake connection verified successfully! Mail server is reachable and credentials are valid.',
    });
  } else {
    return res.status(400).json({
      success: false,
      message: result.error || 'SMTP server connection handshake failed. Please check host, port, credentials and SSL/TLS configuration.',
    });
  }
});

// --- Legacy Settings API Support ---
app.get('/api/settings/general', authenticateToken, requirePermission('settings.view'), (req: AuthenticatedRequest, res) => {
  const currentSettings = store.getSettings();
  res.json({
    success: true,
    message: 'General settings retrieved',
    data: {
      app_name: currentSettings.app_name || process.env.APP_NAME || 'Nexora',
      company_name: currentSettings.company_name || process.env.APP_COMPANY || '',
      timezone: currentSettings.timezone || process.env.APP_TIMEZONE || 'Asia/Kolkata',
      date_format: currentSettings.date_format || 'YYYY-MM-DD',
      currency: currentSettings.currency || 'USD',
      support_email: currentSettings.support_email || 'support@nexora.io',
      session_timeout_minutes: currentSettings.session_timeout_minutes || '15',
    },
  });
});

app.put('/api/settings/general', authenticateToken, requirePermission('settings.edit'), (req: AuthenticatedRequest, res) => {
  const { app_name, company_name, timezone, date_format, currency, support_email, session_timeout_minutes } = req.body;
  const prevSettings = store.getSettings();

  if (app_name) store.updateSetting('app_name', String(app_name).trim(), 'general', req.user!.email);
  if (company_name) store.updateSetting('company_name', String(company_name).trim(), 'general', req.user!.email);
  if (timezone) store.updateSetting('timezone', String(timezone).trim(), 'general', req.user!.email);
  if (date_format) store.updateSetting('date_format', String(date_format).trim(), 'display', req.user!.email);
  if (currency) store.updateSetting('currency', String(currency).trim(), 'general', req.user!.email);
  if (support_email) store.updateSetting('support_email', String(support_email).trim(), 'general', req.user!.email);
  if (session_timeout_minutes) store.updateSetting('session_timeout_minutes', String(session_timeout_minutes).trim(), 'security', req.user!.email);

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'SETTINGS_UPDATED',
    module: 'Settings',
    details: 'General application branding and governance preferences updated.',
    previous_value: JSON.stringify(prevSettings),
    updated_value: JSON.stringify(store.getSettings()),
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: 'General application settings saved successfully.',
    data: store.getSettings(),
  });
});

// Security & Password Policy Settings
app.get('/api/settings/security', authenticateToken, requirePermission('settings.view'), (req: AuthenticatedRequest, res) => {
  const currentSettings = store.getSettings();
  res.json({
    success: true,
    message: 'Security governance settings retrieved',
    data: {
      min_password_length: parseInt(currentSettings.min_password_length || '8', 10),
      require_uppercase: currentSettings.require_uppercase !== 'false',
      require_numbers: currentSettings.require_numbers !== 'false',
      require_symbols: currentSettings.require_symbols !== 'false',
      session_timeout_minutes: parseInt(currentSettings.session_timeout_minutes || '15', 10),
      max_login_attempts: parseInt(currentSettings.max_login_attempts || '5', 10),
      lockout_duration_minutes: parseInt(currentSettings.lockout_duration_minutes || '15', 10),
      reset_token_expiry_minutes: parseInt(currentSettings.reset_token_expiry_minutes || '60', 10),
      auto_backup_schedule: currentSettings.auto_backup_schedule || 'daily_midnight',
    },
  });
});

app.put('/api/settings/security', authenticateToken, requirePermission('settings.edit'), (req: AuthenticatedRequest, res) => {
  const {
    min_password_length,
    require_uppercase,
    require_numbers,
    require_symbols,
    session_timeout_minutes,
    max_login_attempts,
    lockout_duration_minutes,
    reset_token_expiry_minutes,
    auto_backup_schedule,
  } = req.body;

  const prev = store.getSettings();

  if (min_password_length !== undefined) store.updateSetting('min_password_length', String(min_password_length), 'security', req.user!.email);
  if (require_uppercase !== undefined) store.updateSetting('require_uppercase', String(require_uppercase), 'security', req.user!.email);
  if (require_numbers !== undefined) store.updateSetting('require_numbers', String(require_numbers), 'security', req.user!.email);
  if (require_symbols !== undefined) store.updateSetting('require_symbols', String(require_symbols), 'security', req.user!.email);
  if (session_timeout_minutes !== undefined) store.updateSetting('session_timeout_minutes', String(session_timeout_minutes), 'security', req.user!.email);
  if (max_login_attempts !== undefined) store.updateSetting('max_login_attempts', String(max_login_attempts), 'security', req.user!.email);
  if (lockout_duration_minutes !== undefined) store.updateSetting('lockout_duration_minutes', String(lockout_duration_minutes), 'security', req.user!.email);
  if (reset_token_expiry_minutes !== undefined) store.updateSetting('reset_token_expiry_minutes', String(reset_token_expiry_minutes), 'security', req.user!.email);
  if (auto_backup_schedule !== undefined) store.updateSetting('auto_backup_schedule', String(auto_backup_schedule), 'security', req.user!.email);

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'SECURITY_SETTINGS_UPDATED',
    module: 'Security',
    details: 'Security governance, lockout thresholds, and backup schedules updated.',
    previous_value: JSON.stringify(prev),
    updated_value: JSON.stringify(store.getSettings()),
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: 'Security governance settings saved successfully.',
    data: store.getSettings(),
  });
});

app.get('/api/settings/audit-trail', authenticateToken, requirePermission('settings.view'), (req: AuthenticatedRequest, res) => {
  const { module, user_email, action, search } = req.query;
  const logs = store.getAuditTrail({
    module: module as string,
    user_email: user_email as string,
    action: action as string,
    search: search as string,
  });

  res.json({
    success: true,
    message: 'Audit trail retrieved',
    data: logs,
  });
});

// Admin View: All Active Sessions across users
app.get(['/api/settings/sessions', '/api/settings/active-sessions'], authenticateToken, requirePermission('settings.sessions'), (req: AuthenticatedRequest, res) => {
  const { search, status, user_id } = req.query;
  const sessions = store.getAllSessions({
    search: search as string,
    status: status as string,
    user_id: user_id ? parseInt(user_id as string, 10) : undefined,
  });

  const formatted = sessions.map(s => ({
    id: s.id,
    user_id: s.user_id,
    username: s.username || 'unknown',
    employee_name: s.employee_name || 'Staff User',
    ip_address: s.ip_address,
    user_agent: s.user_agent,
    created_at: s.created_at,
    last_active_at: s.last_active_at,
    is_current: s.jti === req.user!.jti,
    is_revoked: s.is_revoked,
    status: s.is_revoked ? 'REVOKED' : 'ACTIVE',
  }));

  res.json({
    success: true,
    message: 'Active user sessions retrieved',
    data: formatted,
  });
});

// Admin: Revoke specific session
app.delete(['/api/settings/sessions/:id', '/api/settings/active-sessions/:id'], authenticateToken, requirePermission('settings.sessions'), (req: AuthenticatedRequest, res) => {
  const sessionId = parseInt(req.params.id, 10);
  const allSessions = store.getAllSessions();
  const target = allSessions.find(s => s.id === sessionId);

  if (!target) {
    return res.status(404).json({ success: false, message: 'Session record not found.' });
  }

  const success = store.revokeSession(sessionId);
  if (!success) {
    return res.status(400).json({ success: false, message: 'Could not revoke session.' });
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'ADMIN_SESSION_TERMINATED',
    module: 'Sessions',
    details: `Administrator terminated active session #${sessionId} for user '${target.username}' (IP: ${target.ip_address})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({ success: true, message: `Session for '${target.username}' successfully terminated.` });
});

// Admin: Batch terminate sessions
app.post(['/api/settings/sessions/terminate-batch', '/api/settings/active-sessions/terminate-batch'], authenticateToken, requirePermission('settings.sessions'), (req: AuthenticatedRequest, res) => {
  const { session_ids, user_id, all } = req.body;
  const allSessions = store.getAllSessions();
  let count = 0;

  if (all) {
    // Revoke all non-current sessions
    for (const s of allSessions) {
      if (!s.is_revoked && s.jti !== req.user!.jti) {
        store.revokeSession(s.id);
        count++;
      }
    }
  } else if (user_id) {
    for (const s of allSessions) {
      if (s.user_id === Number(user_id) && !s.is_revoked && s.jti !== req.user!.jti) {
        store.revokeSession(s.id);
        count++;
      }
    }
  } else if (Array.isArray(session_ids)) {
    for (const id of session_ids) {
      const s = allSessions.find(item => item.id === Number(id));
      if (s && !s.is_revoked && s.jti !== req.user!.jti) {
        store.revokeSession(s.id);
        count++;
      }
    }
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'ADMIN_BATCH_SESSIONS_TERMINATED',
    module: 'Sessions',
    details: `Administrator terminated ${count} active user session(s).`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    message: `Successfully terminated ${count} active session(s).`,
    terminated_count: count,
  });
});

// Database Backups History
app.get(['/api/settings/backups', '/api/settings/database-backups'], authenticateToken, requirePermission('settings.backup'), (req: AuthenticatedRequest, res) => {
  const backups = store.getDatabaseBackups();
  res.json({
    success: true,
    message: 'Database backup history retrieved',
    data: backups,
  });
});

// Create manual backup
app.post(['/api/settings/backups', '/api/settings/database-backups'], authenticateToken, requirePermission('settings.backup'), (req: AuthenticatedRequest, res) => {
  const { notes } = req.body;
  try {
    const backup = store.createDatabaseBackup('MANUAL', req.user!.email, notes);

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      username: req.user!.username,
      action: 'DATABASE_BACKUP_CREATED',
      module: 'Database',
      details: `Generated snapshot: ${backup.filename} (${backup.size_bytes} bytes, SHA-256: ${backup.sha256.substring(0, 12)}...)`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.json({
      success: true,
      message: `Database backup snapshot '${backup.filename}' created and verified successfully.`,
      data: backup,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: `Backup generation failed: ${err.message}` });
  }
});

// Restore database backup (Protected: Requires Super Admin or Password Confirmation)
app.post(['/api/settings/backups/restore', '/api/settings/database-backups/restore'], authenticateToken, requirePermission('settings.backup'), async (req: AuthenticatedRequest, res) => {
  const { backup_id, admin_password } = req.body;

  if (!backup_id) {
    return res.status(400).json({ success: false, message: 'Backup identifier is required for restoration.' });
  }

  // Safety confirmation: verify user's password before initiating restore
  const adminUser = store.findUserById(req.user!.id);
  if (!adminUser) {
    return res.status(404).json({ success: false, message: 'Authenticated administrator account not found.' });
  }

  if (!admin_password) {
    return res.status(400).json({
      success: false,
      message: 'Restoring a database snapshot will overwrite application state. Please confirm with your administrator password.',
    });
  }

  const validPassword = await authService.verifyPassword(admin_password, adminUser.password_hash);
  if (!validPassword) {
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      username: req.user!.username,
      action: 'RESTORE_PASSWORD_FAILED',
      module: 'Database',
      details: `Failed database restore attempt for backup ${backup_id}: Incorrect confirmation password`,
      ip_address: req.ip || '127.0.0.1',
    });
    return res.status(401).json({
      success: false,
      message: 'Incorrect administrator password. Database restore aborted.',
    });
  }

  try {
    const result = store.restoreDatabaseBackup(backup_id, req.user!.email);

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      username: req.user!.username,
      action: 'DATABASE_BACKUP_RESTORED',
      module: 'Database',
      details: `Database restored from snapshot ${backup_id}. Tables restored: ${result.table_count || 'all'}.`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.json({
      success: true,
      message: result.message,
      data: {
        backup_id,
        restored_at: new Date().toISOString(),
        table_count: result.table_count,
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: `Database restore failed: ${err.message}`,
    });
  }
});

// Download database backup file
app.get(['/api/settings/backups/:id/download', '/api/settings/database-backups/:id/download'], authenticateToken, requirePermission('settings.backups.download'), (req: AuthenticatedRequest, res) => {
  const backupId = req.params.id;
  const backup = store.getDatabaseBackups().find(b => b.id === backupId);
  if (!backup) {
    return res.status(404).json({ success: false, message: 'Backup record not found.' });
  }
  const filepath = path.resolve(process.cwd(), 'database', 'backups', backup.filename);
  if (!fs.existsSync(filepath)) {
    return res.status(404).json({ success: false, message: 'Backup file missing from disk.' });
  }
  res.download(filepath, backup.filename);
});

// Delete database backup snapshot
app.delete(['/api/settings/backups/:id', '/api/settings/database-backups/:id'], authenticateToken, requirePermission('settings.backups.delete'), (req: AuthenticatedRequest, res) => {
  const backupId = req.params.id;
  const deleted = store.deleteDatabaseBackup(backupId);
  if (!deleted) {
    return res.status(404).json({ success: false, message: 'Backup snapshot not found.' });
  }
  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    username: req.user!.username,
    action: 'DATABASE_BACKUP_DELETED',
    module: 'Database',
    details: `Deleted backup snapshot ${backupId}`,
    ip_address: req.ip || '127.0.0.1',
  });
  res.json({ success: true, message: 'Database backup removed successfully.' });
});

// Export Audit Trail
app.get('/api/settings/audit-trail/export', authenticateToken, requirePermission('settings.audit.export'), (req: AuthenticatedRequest, res) => {
  const { format = 'csv' } = req.query;
  const logs = store.getAuditTrail();
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="nexora_audit_${Date.now()}.json"`);
    return res.json({ success: true, data: logs });
  }
  const header = ['ID', 'Timestamp', 'User Email', 'Action', 'Module', 'IP Address', 'Details'];
  const rows = logs.map(l => [
    l.id,
    l.timestamp,
    `"${(l.user_email || '').replace(/"/g, '""')}"`,
    `"${(l.action || '').replace(/"/g, '""')}"`,
    `"${(l.module || '').replace(/"/g, '""')}"`,
    l.ip_address,
    `"${(l.details || '').replace(/"/g, '""')}"`,
  ]);
  const csvContent = [header.join(','), ...rows.map(r => r.join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="nexora_audit_${Date.now()}.csv"`);
  res.send(csvContent);
});

// ==========================================
// MODULE 7: SUPPLIER MANAGEMENT ROUTES
// ==========================================

function sanitizeFormula(val: any): string {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (['=', '+', '-', '@', '\t', '\r'].includes(str.charAt(0))) {
    return `'${str}`;
  }
  return str;
}

// Get next supplier code
app.get('/api/suppliers/next-code', authenticateToken, requirePermission('suppliers.view'), (req: AuthenticatedRequest, res) => {
  const code = store.getNextSupplierCode();
  res.json({
    success: true,
    data: { next_code: code },
    message: 'Next supplier code generated.',
  });
});

// List suppliers with search, filter, and pagination
app.get('/api/suppliers', authenticateToken, requirePermission('suppliers.view'), async (req: AuthenticatedRequest, res) => {
  const { search, category, status, page, page_size, sort_by, sort_order } = req.query;

  const result = store.getSuppliers({
    search: search as string,
    category: category as string,
    status: status as string,
    page: page ? parseInt(page as string, 10) : 1,
    pageSize: page_size ? parseInt(page_size as string, 10) : 10,
    sortBy: (sort_by as string) || 'created_at',
    sortOrder: (sort_order as 'asc' | 'desc') || 'desc',
  });

  res.json({
    success: true,
    data: result,
    message: 'Suppliers retrieved successfully.',
  });
});


// Export suppliers to Excel (.xlsx) with formula sanitization
app.get('/api/suppliers/export/excel', authenticateToken, requirePermission('suppliers.export'), (req: AuthenticatedRequest, res) => {
  const { search, category, status, sort_by, sort_order } = req.query;
  const result = store.getSuppliers({
    search: search as string,
    category: category as string,
    status: status as string,
    page: 1,
    pageSize: 100000,
    sortBy: (sort_by as string) || 'created_at',
    sortOrder: (sort_order as 'asc' | 'desc') || 'desc',
  });

  const rows = result.items.map(s => ({
    'Supplier Code': sanitizeFormula(s.code),
    'Supplier Name': sanitizeFormula(s.name),
    'Category': sanitizeFormula(s.category),
    'Status': sanitizeFormula(s.status),
    'Contact First Name': sanitizeFormula(s.contact_first_name),
    'Contact Last Name': sanitizeFormula(s.contact_last_name),
    'Email Address': sanitizeFormula(s.email),
    'Phone': sanitizeFormula(s.phone),
    'Alternate Phone': sanitizeFormula(s.alternate_phone),
    'Tax ID / GSTIN': sanitizeFormula(s.tax_id),
    'Address Line 1': sanitizeFormula(s.address_line1),
    'Address Line 2': sanitizeFormula(s.address_line2),
    'City': sanitizeFormula(s.city),
    'State': sanitizeFormula(s.state),
    'Postal Code': sanitizeFormula(s.postal_code),
    'Country': sanitizeFormula(s.country),
    'Website': sanitizeFormula(s.website),
    'Notes': sanitizeFormula(s.notes),
    'Created Date': s.created_at ? s.created_at.split('T')[0] : '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Suppliers');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `Nexora_Suppliers_${dateStr}.xlsx`;

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'SUPPLIERS_EXPORTED',
    module: 'Suppliers',
    details: `Exported ${result.items.length} supplier record(s) to Excel (${filename})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

// Download blank Excel import template
app.get('/api/suppliers/import/template', authenticateToken, requirePermission('suppliers.view'), (req: AuthenticatedRequest, res) => {
  const headers = [
    {
      'Supplier Code': '',
      'Supplier Name': '',
      'Category': '',
      'Tax ID': '',
      'Status': 'active',
      'Contact First Name': '',
      'Contact Last Name': '',
      'Email': '',
      'Phone': '',
      'Alternate Phone': '',
      'Address Line 1': '',
      'Address Line 2': '',
      'City': '',
      'State': '',
      'Postal Code': '',
      'Country': 'India',
      'Website': '',
      'Notes': '',
    }
  ];

  const worksheet = XLSX.utils.json_to_sheet(headers);
  XLSX.utils.sheet_add_aoa(worksheet, [
    [
      'Supplier Code', 'Supplier Name', 'Category', 'Tax ID', 'Status',
      'Contact First Name', 'Contact Last Name', 'Email', 'Phone', 'Alternate Phone',
      'Address Line 1', 'Address Line 2', 'City', 'State', 'Postal Code', 'Country',
      'Website', 'Notes'
    ]
  ], { origin: 'A1' });

  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1:R1');
  range.e.r = 0;
  worksheet['!ref'] = XLSX.utils.encode_range(range);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Supplier_Import_Template');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const filename = 'Nexora_Supplier_Import_Template.xlsx';

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

// Preview uploaded spreadsheet data before commit
app.post('/api/suppliers/import/preview', authenticateToken, requirePermission('suppliers.import'), (req: AuthenticatedRequest, res) => {
  const { file_data, rows: rawRows } = req.body;
  let parsedRows: any[] = [];

  if (file_data) {
    try {
      const base64Data = file_data.replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const workbook = XLSX.read(buffer, { type: 'buffer' });
      const firstSheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[firstSheetName];
      parsedRows = XLSX.utils.sheet_to_json(sheet);
    } catch (e: any) {
      return res.status(400).json({
        success: false,
        message: `Failed to parse Excel spreadsheet: ${e.message}`,
      });
    }
  } else if (Array.isArray(rawRows)) {
    parsedRows = rawRows;
  } else {
    return res.status(400).json({
      success: false,
      message: 'No spreadsheet file or row data provided.',
    });
  }

  if (parsedRows.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'The uploaded spreadsheet contains no data rows.',
    });
  }

  const preview_items: any[] = [];
  const seenCodes = new Set<string>();
  let validCount = 0;
  let duplicateCount = 0;

  for (let i = 0; i < parsedRows.length; i++) {
    const r = parsedRows[i];
    const rowNum = i + 2;
    const errors: string[] = [];

    const code = sanitizeFormula(r['Supplier Code'] || r['code'] || r['Code'] || '').toUpperCase();
    const name = sanitizeFormula(r['Supplier Name'] || r['name'] || r['Name'] || '');
    const category = sanitizeFormula(r['Category'] || r['category'] || '');
    const tax_id = sanitizeFormula(r['Tax ID'] || r['tax_id'] || '');
    const contact_first_name = sanitizeFormula(r['Contact First Name'] || r['contact_first_name'] || r['First Name'] || '');
    const contact_last_name = sanitizeFormula(r['Contact Last Name'] || r['contact_last_name'] || r['Last Name'] || '');
    const email = sanitizeFormula(r['Email'] || r['email'] || r['Email Address'] || '');
    const phone = sanitizeFormula(r['Phone'] || r['phone'] || '');
    const alternate_phone = sanitizeFormula(r['Alternate Phone'] || r['alternate_phone'] || '');
    const address_line1 = sanitizeFormula(r['Address Line 1'] || r['address_line1'] || '');
    const address_line2 = sanitizeFormula(r['Address Line 2'] || r['address_line2'] || '');
    const city = sanitizeFormula(r['City'] || r['city'] || '');
    const state = sanitizeFormula(r['State'] || r['state'] || '');
    const postal_code = sanitizeFormula(r['Postal Code'] || r['postal_code'] || '');
    const country = sanitizeFormula(r['Country'] || r['country'] || 'India');
    const website = sanitizeFormula(r['Website'] || r['website'] || '');
    const notes = sanitizeFormula(r['Notes'] || r['notes'] || '');
    const status = (r['Status'] || r['status'] || 'active').toLowerCase() === 'disabled' ? 'disabled' : 'active';

    if (!name) {
      errors.push('Supplier Name is required.');
    }
    if (!code) {
      errors.push('Supplier Code is required.');
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push('Invalid email address format.');
    }
    if (phone && !/^[+0-9()\s-]{7,25}$/.test(phone)) {
      errors.push('Invalid phone number format.');
    }

    if (code && seenCodes.has(code)) {
      errors.push(`Duplicate supplier code '${code}' in this import file.`);
    } else if (code) {
      seenCodes.add(code);
    }

    const existing = code ? store.getSupplierByCode(code) : null;
    const is_duplicate = !!existing;
    if (is_duplicate) {
      duplicateCount++;
    }

    const is_valid = errors.length === 0;
    if (is_valid) validCount++;

    preview_items.push({
      row_number: rowNum,
      code,
      name,
      category,
      tax_id,
      contact_first_name,
      contact_last_name,
      email,
      phone,
      alternate_phone,
      address_line1,
      address_line2,
      city,
      state,
      postal_code,
      country,
      website,
      notes,
      status,
      is_valid,
      is_duplicate,
      errors,
    });
  }

  res.json({
    success: true,
    data: {
      total_rows: parsedRows.length,
      valid_rows: validCount,
      invalid_rows: parsedRows.length - validCount,
      duplicate_rows: duplicateCount,
      preview_items,
    },
    message: `Preview generated: ${validCount} valid, ${duplicateCount} existing duplicates detected.`,
  });
});

// Commit validated spreadsheet records using atomic policy
app.post('/api/suppliers/import/commit', authenticateToken, requirePermission('suppliers.import'), async (req: AuthenticatedRequest, res) => {
  const { duplicate_policy, rows } = req.body;
  const policy = duplicate_policy === 'update' ? 'update' : 'skip';

  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'No records provided for commit.',
    });
  }

  let created_count = 0;
  let updated_count = 0;
  let skipped_count = 0;
  let failed_count = 0;
  const errors: string[] = [];

  for (const row of rows) {
    try {
      const code = sanitizeFormula(row.code || row['Supplier Code'] || '').toUpperCase();
      const name = sanitizeFormula(row.name || row['Supplier Name'] || '');

      if (!code || !name) {
        failed_count++;
        errors.push(`Row ${row.row_number || '?'}: Missing code or name.`);
        continue;
      }

      const existing = store.getSupplierByCode(code);
      if (existing) {
        if (policy === 'update') {
          const updated = store.updateSupplier(existing.id, {
            name,
            category: row.category !== undefined ? row.category : existing.category,
            tax_id: row.tax_id !== undefined ? row.tax_id : existing.tax_id,
            contact_first_name: row.contact_first_name !== undefined ? row.contact_first_name : existing.contact_first_name,
            contact_last_name: row.contact_last_name !== undefined ? row.contact_last_name : existing.contact_last_name,
            email: row.email !== undefined ? row.email : existing.email,
            phone: row.phone !== undefined ? row.phone : existing.phone,
            alternate_phone: row.alternate_phone !== undefined ? row.alternate_phone : existing.alternate_phone,
            address_line1: row.address_line1 !== undefined ? row.address_line1 : existing.address_line1,
            address_line2: row.address_line2 !== undefined ? row.address_line2 : existing.address_line2,
            city: row.city !== undefined ? row.city : existing.city,
            state: row.state !== undefined ? row.state : existing.state,
            postal_code: row.postal_code !== undefined ? row.postal_code : existing.postal_code,
            country: row.country !== undefined ? row.country : existing.country,
            website: row.website !== undefined ? row.website : existing.website,
            notes: row.notes !== undefined ? row.notes : existing.notes,
            status: row.status || existing.status,
          });

          if (pgPool && updated) {
            try {
              await pgPool.query(
                `UPDATE suppliers SET
                  name = $1, category = $2, tax_id = $3, contact_first_name = $4, contact_last_name = $5,
                  email = $6, phone = $7, alternate_phone = $8, address_line1 = $9, address_line2 = $10,
                  city = $11, state = $12, postal_code = $13, country = $14, website = $15,
                  notes = $16, status = $17, updated_at = NOW()
                 WHERE id = $18`,
                [
                  updated.name, updated.category, updated.tax_id, updated.contact_first_name, updated.contact_last_name,
                  updated.email, updated.phone, updated.alternate_phone, updated.address_line1, updated.address_line2,
                  updated.city, updated.state, updated.postal_code, updated.country, updated.website,
                  updated.notes, updated.status, updated.id
                ]
              );
            } catch (pgErr) {
              console.warn('[PostgreSQL Supplier Import Update Note]', pgErr);
            }
          }

          updated_count++;
        } else {
          skipped_count++;
        }
      } else {
        const newSup = store.createSupplier({
          code,
          name,
          category: row.category || '',
          tax_id: row.tax_id || '',
          status: row.status || 'active',
          contact_first_name: row.contact_first_name || '',
          contact_last_name: row.contact_last_name || '',
          email: row.email || '',
          phone: row.phone || '',
          alternate_phone: row.alternate_phone || '',
          address_line1: row.address_line1 || '',
          address_line2: row.address_line2 || '',
          city: row.city || '',
          state: row.state || '',
          postal_code: row.postal_code || '',
          country: row.country || 'India',
          website: row.website || '',
          notes: row.notes || '',
          created_by: req.user!.id,
        });

        if (pgPool) {
          try {
            await pgPool.query(
              `INSERT INTO suppliers (
                code, name, category, tax_id, status,
                contact_first_name, contact_last_name, email, phone, alternate_phone,
                address_line1, address_line2, city, state, postal_code, country,
                website, notes, created_by, created_at, updated_at
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW(), NOW())
              ON CONFLICT (code) DO NOTHING`,
              [
                newSup.code, newSup.name, newSup.category, newSup.tax_id, newSup.status,
                newSup.contact_first_name, newSup.contact_last_name, newSup.email, newSup.phone, newSup.alternate_phone,
                newSup.address_line1, newSup.address_line2, newSup.city, newSup.state, newSup.postal_code, newSup.country,
                newSup.website, newSup.notes, newSup.created_by
              ]
            );
          } catch (pgErr) {
            console.warn('[PostgreSQL Supplier Import Insert Note]', pgErr);
          }
        }

        created_count++;
      }
    } catch (err: any) {
      failed_count++;
      errors.push(`Row ${row.row_number || '?'}: ${err.message}`);
    }
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'SUPPLIERS_IMPORTED',
    module: 'Suppliers',
    details: `Imported suppliers with policy [${policy}]: Created ${created_count}, Updated ${updated_count}, Skipped ${skipped_count}, Failed ${failed_count}`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    data: {
      total_processed: rows.length,
      created_count,
      updated_count,
      skipped_count,
      failed_count,
      errors,
    },
    message: `Batch import completed. Created: ${created_count}, Updated: ${updated_count}, Skipped: ${skipped_count}.`,
  });
});

// Get single supplier details
app.get('/api/suppliers/:id(\\d+)', authenticateToken, requirePermission('suppliers.view'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);

  if (pgPool) {
    try {
      const resDb = await pgPool.query('SELECT * FROM suppliers WHERE id = $1 LIMIT 1', [id]);
      if (resDb.rows.length > 0) {
        const r = resDb.rows[0];
        const existing = store.getSupplierById(r.id);
        if (!existing) {
          store.createSupplier({
            code: r.code,
            name: r.name,
            category: r.category || '',
            tax_id: r.tax_id || '',
            status: r.status || 'active',
            contact_first_name: r.contact_first_name || '',
            contact_last_name: r.contact_last_name || '',
            email: r.email || '',
            phone: r.phone || '',
            alternate_phone: r.alternate_phone || '',
            address_line1: r.address_line1 || '',
            address_line2: r.address_line2 || '',
            city: r.city || '',
            state: r.state || '',
            postal_code: r.postal_code || '',
            country: r.country || 'India',
            website: r.website || '',
            notes: r.notes || '',
            created_by: r.created_by,
          });
        }
      }
    } catch (pgErr) {
      console.warn('[PostgreSQL Supplier Get Note]', pgErr);
    }
  }

  const supplier = store.getSupplierById(id);
  if (!supplier) {
    return res.status(404).json({ success: false, message: 'Supplier not found.' });
  }
  res.json({ success: true, data: supplier, message: 'Supplier retrieved.' });
});

// Create supplier
app.post('/api/suppliers', authenticateToken, requirePermission('suppliers.create'), async (req: AuthenticatedRequest, res) => {
  const {
    code, name, category, tax_id, status,
    contact_first_name, contact_last_name, email, phone, alternate_phone,
    address_line1, address_line2, city, state, postal_code, country,
    website, notes
  } = req.body;

  if (!code || !code.trim()) {
    return res.status(400).json({ success: false, message: 'Supplier code is required.' });
  }
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Supplier name is required.' });
  }

  const cleanCode = code.trim().toUpperCase();
  const existing = store.getSupplierByCode(cleanCode);
  if (existing) {
    return res.status(400).json({ success: false, message: `Supplier code '${cleanCode}' is already registered.` });
  }

  if (email && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ success: false, message: 'Invalid email address format.' });
  }
  if (phone && phone.trim() && !/^[+0-9()\s-]{7,25}$/.test(phone.trim())) {
    return res.status(400).json({ success: false, message: 'Invalid phone number format.' });
  }

  const newSupplier = store.createSupplier({
    code: cleanCode,
    name: name.trim(),
    category: category ? category.trim() : '',
    tax_id: tax_id ? tax_id.trim() : '',
    status: status === 'disabled' ? 'disabled' : 'active',
    contact_first_name: contact_first_name ? contact_first_name.trim() : '',
    contact_last_name: contact_last_name ? contact_last_name.trim() : '',
    email: email ? email.trim().toLowerCase() : '',
    phone: phone ? phone.trim() : '',
    alternate_phone: alternate_phone ? alternate_phone.trim() : '',
    address_line1: address_line1 ? address_line1.trim() : '',
    address_line2: address_line2 ? address_line2.trim() : '',
    city: city ? city.trim() : '',
    state: state ? state.trim() : '',
    postal_code: postal_code ? postal_code.trim() : '',
    country: country ? country.trim() : 'India',
    website: website ? website.trim() : '',
    notes: notes ? notes.trim() : '',
    created_by: req.user!.id,
  });

  if (pgPool) {
    try {
      await pgPool.query(
        `INSERT INTO suppliers (
          code, name, category, tax_id, status,
          contact_first_name, contact_last_name, email, phone, alternate_phone,
          address_line1, address_line2, city, state, postal_code, country,
          website, notes, created_by, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW(), NOW())
        ON CONFLICT (code) DO NOTHING`,
        [
          newSupplier.code, newSupplier.name, newSupplier.category, newSupplier.tax_id, newSupplier.status,
          newSupplier.contact_first_name, newSupplier.contact_last_name, newSupplier.email, newSupplier.phone, newSupplier.alternate_phone,
          newSupplier.address_line1, newSupplier.address_line2, newSupplier.city, newSupplier.state, newSupplier.postal_code, newSupplier.country,
          newSupplier.website, newSupplier.notes, newSupplier.created_by
        ]
      );
    } catch (pgErr) {
      console.warn('[PostgreSQL Supplier Insert Note]', pgErr);
    }
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'SUPPLIER_CREATED',
    module: 'Suppliers',
    details: `Registered new supplier '${newSupplier.name}' (${newSupplier.code})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.status(201).json({
    success: true,
    data: newSupplier,
    message: `Supplier '${newSupplier.name}' created successfully.`,
  });
});

// Update supplier
app.put('/api/suppliers/:id(\\d+)', authenticateToken, requirePermission('suppliers.edit'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const supplier = store.getSupplierById(id);
  if (!supplier) {
    return res.status(404).json({ success: false, message: 'Supplier not found.' });
  }

  const {
    code, name, category, tax_id, status,
    contact_first_name, contact_last_name, email, phone, alternate_phone,
    address_line1, address_line2, city, state, postal_code, country,
    website, notes
  } = req.body;

  if (code && code.trim()) {
    const cleanCode = code.trim().toUpperCase();
    if (cleanCode !== supplier.code) {
      const existing = store.getSupplierByCode(cleanCode);
      if (existing && existing.id !== id) {
        return res.status(400).json({ success: false, message: `Supplier code '${cleanCode}' is already registered to another supplier.` });
      }
    }
  }

  if (name !== undefined && !name.trim()) {
    return res.status(400).json({ success: false, message: 'Supplier name cannot be empty.' });
  }

  if (email && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ success: false, message: 'Invalid email address format.' });
  }
  if (phone && phone.trim() && !/^[+0-9()\s-]{7,25}$/.test(phone.trim())) {
    return res.status(400).json({ success: false, message: 'Invalid phone number format.' });
  }

  const updated = store.updateSupplier(id, {
    ...(code !== undefined && { code: code.trim().toUpperCase() }),
    ...(name !== undefined && { name: name.trim() }),
    ...(category !== undefined && { category }),
    ...(tax_id !== undefined && { tax_id }),
    ...(status !== undefined && { status }),
    ...(contact_first_name !== undefined && { contact_first_name }),
    ...(contact_last_name !== undefined && { contact_last_name }),
    ...(email !== undefined && { email }),
    ...(phone !== undefined && { phone }),
    ...(alternate_phone !== undefined && { alternate_phone }),
    ...(address_line1 !== undefined && { address_line1 }),
    ...(address_line2 !== undefined && { address_line2 }),
    ...(city !== undefined && { city }),
    ...(state !== undefined && { state }),
    ...(postal_code !== undefined && { postal_code }),
    ...(country !== undefined && { country }),
    ...(website !== undefined && { website }),
    ...(notes !== undefined && { notes }),
  });

  if (pgPool && updated) {
    try {
      await pgPool.query(
        `UPDATE suppliers SET
          code = $1, name = $2, category = $3, tax_id = $4, status = $5,
          contact_first_name = $6, contact_last_name = $7, email = $8, phone = $9, alternate_phone = $10,
          address_line1 = $11, address_line2 = $12, city = $13, state = $14, postal_code = $15, country = $16,
          website = $17, notes = $18, updated_at = NOW()
         WHERE id = $19`,
        [
          updated.code, updated.name, updated.category, updated.tax_id, updated.status,
          updated.contact_first_name, updated.contact_last_name, updated.email, updated.phone, updated.alternate_phone,
          updated.address_line1, updated.address_line2, updated.city, updated.state, updated.postal_code, updated.country,
          updated.website, updated.notes, id
        ]
      );
    } catch (pgErr) {
      console.warn('[PostgreSQL Supplier Update Note]', pgErr);
    }
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'SUPPLIER_UPDATED',
    module: 'Suppliers',
    details: `Updated supplier '${updated!.name}' (${updated!.code})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    data: updated,
    message: `Supplier '${updated!.name}' updated successfully.`,
  });
});

// Delete or Disable supplier
app.delete('/api/suppliers/:id(\\d+)', authenticateToken, requirePermission('suppliers.delete'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const supplier = store.getSupplierById(id);
  if (!supplier) {
    return res.status(404).json({ success: false, message: 'Supplier not found.' });
  }

  const forceDisable = req.query.force_disable === 'true';
  const result = store.deleteSupplier(id, forceDisable);

  if (!result.success) {
    return res.status(400).json({ success: false, message: 'Failed to process supplier deletion.' });
  }

  if (pgPool) {
    try {
      if (result.action === 'disabled') {
        await pgPool.query('UPDATE suppliers SET status = $1, updated_at = NOW() WHERE id = $2', ['disabled', id]);
      } else {
        await pgPool.query('DELETE FROM suppliers WHERE id = $1', [id]);
      }
    } catch (pgErr) {
      console.warn('[PostgreSQL Supplier Delete Note]', pgErr);
    }
  }

  const actionName = result.action === 'disabled' ? 'SUPPLIER_DISABLED' : 'SUPPLIER_DELETED';
  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: actionName,
    module: 'Suppliers',
    details: `${result.action === 'disabled' ? 'Disabled' : 'Deleted'} supplier '${supplier.name}' (${supplier.code})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    data: { id, status: result.action },
    message: `Supplier '${supplier.name}' (${supplier.code}) ${result.action === 'disabled' ? 'disabled' : 'deleted'} successfully.`,
  });
});

// ==========================================
// INVENTORY MANAGEMENT ROUTES (Module 6)
// ==========================================

// --- Dashboard & Low-Stock Alerts ---
app.get('/api/inventory/dashboard', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const data = store.getInventoryDashboard();
  res.json({ success: true, data, message: 'Inventory dashboard metrics retrieved.' });
});

app.get('/api/inventory/alerts/low-stock', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const alerts = store.getLowStockAlerts();
  res.json({ success: true, data: alerts, message: `${alerts.length} low-stock alerts retrieved.` });
});

// --- Categories ---
app.get('/api/inventory/categories', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const { search, status } = req.query;
  let categories = store.getCategories();
  if (search && typeof search === 'string' && search.trim()) {
    const q = search.trim().toLowerCase();
    categories = categories.filter(c =>
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      (c.description && c.description.toLowerCase().includes(q))
    );
  }
  if (status && status !== 'all') {
    const isActive = status === 'active';
    categories = categories.filter(c => c.is_active === isActive);
  }
  res.json({ success: true, data: categories, message: 'Categories retrieved.' });
});

app.post('/api/inventory/categories', authenticateToken, requirePermission('inventory.create'), (req: AuthenticatedRequest, res) => {
  const { code, name, description } = req.body;
  if (!code || !name) {
    return res.status(400).json({ success: false, message: 'Category code and name are required.' });
  }
  try {
    const cat = store.createCategory({ code, name, description });
    res.status(201).json({ success: true, data: cat, message: 'Category created.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/inventory/categories/:id', authenticateToken, requirePermission('inventory.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = store.updateCategory(id, req.body);
    if (!updated) return res.status(404).json({ success: false, message: 'Category not found.' });
    res.json({ success: true, data: updated, message: 'Category updated.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.delete('/api/inventory/categories/:id', authenticateToken, requirePermission('inventory.delete'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const ok = store.deleteCategory(id);
    if (!ok) return res.status(404).json({ success: false, message: 'Category not found.' });
    res.json({ success: true, message: 'Category deleted.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Category Excel Export & Import ---
app.get(['/api/inventory/categories/export/excel', '/api/inventory/export/categories/excel'], authenticateToken, requirePermission('inventory.export'), (req: AuthenticatedRequest, res) => {
  const { search, status } = req.query;
  let categories = store.getCategories();

  if (search && typeof search === 'string' && search.trim()) {
    const q = search.trim().toLowerCase();
    categories = categories.filter(c =>
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      (c.description && c.description.toLowerCase().includes(q))
    );
  }

  if (status && status !== 'all') {
    const isActive = status === 'active';
    categories = categories.filter(c => c.is_active === isActive);
  }

  const rows = categories.map(c => ({
    'Category Code': sanitizeFormula(c.code),
    'Category Name': sanitizeFormula(c.name),
    'Description': sanitizeFormula(c.description || ''),
    'Status': c.is_active ? 'active' : 'disabled',
    'Created Date': c.created_at ? c.created_at.split('T')[0] : '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Categories');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `Nexora_Categories_${dateStr}.xlsx`;

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'CATEGORIES_EXPORTED',
    module: 'Inventory',
    details: `Exported ${categories.length} category records to Excel (${filename})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

// Category Excel Template Download (No fake/sample data)
app.get(['/api/inventory/categories/import/template', '/api/inventory/import/categories/template'], authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const headers = [
    {
      'Category Code': '',
      'Category Name': '',
      'Description': '',
      'Status': 'active',
    }
  ];

  const worksheet = XLSX.utils.json_to_sheet(headers);
  XLSX.utils.sheet_add_aoa(worksheet, [
    ['Category Code', 'Category Name', 'Description', 'Status']
  ], { origin: 'A1' });

  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1:D1');
  range.e.r = 0;
  worksheet['!ref'] = XLSX.utils.encode_range(range);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Category_Import_Template');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const filename = 'Nexora_Category_Import_Template.xlsx';

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

// Category Excel Import Preview
app.post(['/api/inventory/categories/import/preview', '/api/inventory/import/categories/preview'], authenticateToken, requirePermission('inventory.import'), (req: AuthenticatedRequest, res) => {
  const { file_data, rows: rawRows } = req.body;
  let parsedRows: any[] = [];

  if (file_data) {
    try {
      const base64Data = file_data.replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const workbook = XLSX.read(buffer, { type: 'buffer' });
      const firstSheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[firstSheetName];
      parsedRows = XLSX.utils.sheet_to_json(sheet);
    } catch (e: any) {
      return res.status(400).json({ success: false, message: `Failed to parse Excel spreadsheet: ${e.message}` });
    }
  } else if (Array.isArray(rawRows)) {
    parsedRows = rawRows;
  } else {
    return res.status(400).json({ success: false, message: 'No spreadsheet file or row data provided.' });
  }

  if (parsedRows.length === 0) {
    return res.status(400).json({ success: false, message: 'The uploaded spreadsheet contains no data rows.' });
  }

  const preview_categories: any[] = [];
  const seenCodes = new Set<string>();
  let validCount = 0;
  let duplicateCount = 0;

  for (let i = 0; i < parsedRows.length; i++) {
    const r = parsedRows[i];
    const rowNum = i + 2;
    const errors: string[] = [];

    const code = sanitizeFormula(r['Category Code'] || r['code'] || r['Code'] || '').toUpperCase();
    const name = sanitizeFormula(r['Category Name'] || r['name'] || r['Name'] || '');
    const description = sanitizeFormula(r['Description'] || r['description'] || '');
    const status = (r['Status'] || r['status'] || 'active').toLowerCase() === 'disabled' ? 'disabled' : 'active';

    if (!code) errors.push('Category Code is required.');
    if (!name) errors.push('Category Name is required.');

    if (code && seenCodes.has(code)) {
      errors.push(`Duplicate category code '${code}' in this import file.`);
    } else if (code) {
      seenCodes.add(code);
    }

    const existing = code ? store.getCategoryByCode(code) : null;
    const is_duplicate = !!existing;
    if (is_duplicate) duplicateCount++;

    const is_valid = errors.length === 0;
    if (is_valid) validCount++;

    preview_categories.push({
      row_number: rowNum,
      code,
      name,
      description,
      status,
      is_valid,
      is_duplicate,
      errors,
    });
  }

  res.json({
    success: true,
    data: {
      total_rows: parsedRows.length,
      valid_rows: validCount,
      invalid_rows: parsedRows.length - validCount,
      duplicate_rows: duplicateCount,
      preview_categories,
    },
    message: `Category preview generated: ${validCount} valid, ${duplicateCount} duplicates detected.`,
  });
});

// Category Excel Import Commit
app.post(['/api/inventory/categories/import/commit', '/api/inventory/import/categories/commit'], authenticateToken, requirePermission('inventory.import'), (req: AuthenticatedRequest, res) => {
  const { duplicate_policy, rows } = req.body;
  const policy = duplicate_policy === 'update' ? 'update' : 'skip';

  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ success: false, message: 'No category records provided for commit.' });
  }

  let created_count = 0;
  let updated_count = 0;
  let skipped_count = 0;
  let failed_count = 0;
  const errors: string[] = [];

  for (const row of rows) {
    try {
      const code = sanitizeFormula(row.code || row['Category Code'] || '').toUpperCase();
      const name = sanitizeFormula(row.name || row['Category Name'] || '');
      const description = sanitizeFormula(row.description || row['Description'] || '');
      const is_active = (row.status || 'active').toLowerCase() !== 'disabled';

      if (!code || !name) {
        failed_count++;
        errors.push(`Row ${row.row_number || '?'}: Missing code or name.`);
        continue;
      }

      const existing = store.getCategoryByCode(code);
      if (existing) {
        if (policy === 'update') {
          store.updateCategory(existing.id, {
            name,
            description,
            is_active,
          });
          updated_count++;
        } else {
          skipped_count++;
        }
      } else {
        store.createCategory({
          code,
          name,
          description,
        });
        created_count++;
      }
    } catch (err: any) {
      failed_count++;
      errors.push(`Row ${row.row_number || '?'}: ${err.message}`);
    }
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'CATEGORIES_IMPORTED',
    module: 'Inventory',
    details: `Imported categories: ${created_count} created, ${updated_count} updated, ${skipped_count} skipped, ${failed_count} failed`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    data: {
      total_rows: rows.length,
      created_count,
      updated_count,
      skipped_count,
      failed_count,
      errors,
    },
    message: `Category import complete: ${created_count} created, ${updated_count} updated, ${skipped_count} skipped, ${failed_count} failed.`,
  });
});

// --- Units of Measure ---
app.get(['/api/inventory/uom', '/api/inventory/uoms'], authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const uoms = store.getUOMs();
  res.json({ success: true, data: uoms, message: 'Units of measure retrieved.' });
});

app.post(['/api/inventory/uom', '/api/inventory/uoms'], authenticateToken, requirePermission('inventory.create'), (req: AuthenticatedRequest, res) => {
  const { code, name, symbol } = req.body;
  if (!code || !name) {
    return res.status(400).json({ success: false, message: 'UOM code and name are required.' });
  }
  try {
    const uom = store.createUOM({ code, name, symbol: symbol || code });
    res.status(201).json({ success: true, data: uom, message: 'Unit of measure created.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Warehouses / Locations ---
app.get('/api/inventory/warehouses', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const whs = store.getWarehouses();
  res.json({ success: true, data: whs, message: 'Warehouses retrieved.' });
});

app.post('/api/inventory/warehouses', authenticateToken, requirePermission('inventory.create'), (req: AuthenticatedRequest, res) => {
  const { code, name, address } = req.body;
  if (!code || !name) {
    return res.status(400).json({ success: false, message: 'Warehouse code and name are required.' });
  }
  try {
    const wh = store.createWarehouse({ code, name, address });
    res.status(201).json({ success: true, data: wh, message: 'Warehouse created.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/inventory/warehouses/:id', authenticateToken, requirePermission('inventory.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const updated = store.updateWarehouse(id, req.body);
  if (!updated) return res.status(404).json({ success: false, message: 'Warehouse not found.' });
  res.json({ success: true, data: updated, message: 'Warehouse updated.' });
});

// --- Item Master ---
app.get('/api/inventory/items/next-code', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const code = store.getNextItemCode();
  res.json({ success: true, data: { next_code: code }, message: 'Next item code generated.' });
});

app.get('/api/inventory/items', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const { search, category_id, status, page, page_size, sort_by, sort_order } = req.query;
  const result = store.getItems({
    search: search as string,
    category_id: category_id ? parseInt(category_id as string, 10) : undefined,
    status: status as string,
    page: page ? parseInt(page as string, 10) : 1,
    pageSize: page_size ? parseInt(page_size as string, 10) : 10,
    sortBy: (sort_by as string) || 'created_at',
    sortOrder: (sort_order as 'asc' | 'desc') || 'desc',
  });
  res.json({ success: true, data: result, message: 'Items retrieved.' });
});

app.get('/api/inventory/items/:id', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const item = store.getItemById(id);
  if (!item) return res.status(404).json({ success: false, message: 'Item not found.' });
  const cat = item.category_id ? store.getCategoryById(item.category_id) : undefined;
  const uom = item.uom_id ? store.getUOMById(item.uom_id) : undefined;
  const balances = store.getStockBalances(item.id);
  const total_on_hand = balances.reduce((sum, b) => sum + b.quantity, 0);

  res.json({
    success: true,
    data: {
      ...item,
      category_name: cat?.name,
      uom_symbol: uom?.symbol,
      total_on_hand,
      balances,
    },
    message: 'Item retrieved.',
  });
});

app.post('/api/inventory/items', authenticateToken, requirePermission('inventory.create'), (req: AuthenticatedRequest, res) => {
  const {
    code, name, description, category_id, uom_id, item_type, barcode,
    min_stock_level, reorder_quantity, cost_price, selling_price, status,
    initial_warehouse_id, initial_quantity,
  } = req.body;

  if (!code || !code.trim()) {
    return res.status(400).json({ success: false, message: 'Item code is required.' });
  }
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Item name is required.' });
  }

  try {
    const item = store.createItem({
      code,
      name,
      description,
      category_id: category_id ? parseInt(category_id, 10) : null,
      uom_id: uom_id ? parseInt(uom_id, 10) : null,
      item_type,
      barcode,
      min_stock_level: min_stock_level ? parseFloat(min_stock_level) : 0,
      reorder_quantity: reorder_quantity ? parseFloat(reorder_quantity) : 0,
      cost_price: cost_price ? parseFloat(cost_price) : 0,
      selling_price: selling_price ? parseFloat(selling_price) : 0,
      status: status || 'active',
      initial_warehouse_id: initial_warehouse_id ? parseInt(initial_warehouse_id, 10) : undefined,
      initial_quantity: initial_quantity ? parseFloat(initial_quantity) : undefined,
      created_by: req.user!.id,
    });

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'ITEM_CREATED',
      module: 'Inventory',
      details: `Registered item '${item.name}' (${item.code})`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.status(201).json({ success: true, data: item, message: `Item '${item.name}' created.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/inventory/items/:id', authenticateToken, requirePermission('inventory.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = store.updateItem(id, req.body);
    if (!updated) return res.status(404).json({ success: false, message: 'Item not found.' });

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'ITEM_UPDATED',
      module: 'Inventory',
      details: `Updated item '${updated.name}' (${updated.code})`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.json({ success: true, data: updated, message: `Item '${updated.name}' updated.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.delete('/api/inventory/items/:id', authenticateToken, requirePermission('inventory.delete'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const forceDisable = req.query.force_disable === 'true';
  const result = store.deleteItem(id, forceDisable);

  if (!result.success) {
    return res.status(404).json({ success: false, message: 'Item not found.' });
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: result.action === 'disabled' ? 'ITEM_DISABLED' : 'ITEM_DELETED',
    module: 'Inventory',
    details: `${result.action === 'disabled' ? 'Disabled' : 'Deleted'} item ID ${id}`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    data: { id, status: result.action },
    message: `Item ${result.action === 'disabled' ? 'disabled' : 'deleted'} successfully.`,
  });
});

// --- Stock Operations ---
app.post('/api/inventory/operations/receive', authenticateToken, requirePermission('inventory.receive'), (req: AuthenticatedRequest, res) => {
  const { reference_no, item_id, warehouse_id, quantity, supplier_id, unit_cost, notes, transaction_date } = req.body;
  if (!reference_no || !item_id || !warehouse_id || !quantity) {
    return res.status(400).json({ success: false, message: 'Reference number, item, warehouse, and quantity are required.' });
  }

  try {
    const result = store.receiveStock({
      reference_no,
      item_id: parseInt(item_id, 10),
      warehouse_id: parseInt(warehouse_id, 10),
      quantity: parseFloat(quantity),
      supplier_id: supplier_id ? parseInt(supplier_id, 10) : undefined,
      unit_cost: unit_cost ? parseFloat(unit_cost) : undefined,
      notes,
      transaction_date,
      user_id: req.user!.id,
    });

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_RECEIVED',
      module: 'Inventory',
      details: `Received ${quantity} units (Ref: ${reference_no})`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.status(201).json({ success: true, data: result, message: 'Stock received and balance updated.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/api/inventory/operations/issue', authenticateToken, requirePermission('inventory.issue'), (req: AuthenticatedRequest, res) => {
  const { reference_no, item_id, warehouse_id, quantity, reason, notes, transaction_date } = req.body;
  if (!reference_no || !item_id || !warehouse_id || !quantity || !reason) {
    return res.status(400).json({ success: false, message: 'Reference number, item, warehouse, quantity, and reason are required.' });
  }

  try {
    const result = store.issueStock({
      reference_no,
      item_id: parseInt(item_id, 10),
      warehouse_id: parseInt(warehouse_id, 10),
      quantity: parseFloat(quantity),
      reason,
      notes,
      transaction_date,
      user_id: req.user!.id,
    });

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_ISSUED',
      module: 'Inventory',
      details: `Issued ${quantity} units (Ref: ${reference_no}, Reason: ${reason})`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.json({ success: true, data: result, message: 'Stock issued and balance updated.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/api/inventory/operations/adjust', authenticateToken, requirePermission('inventory.adjust'), (req: AuthenticatedRequest, res) => {
  const { reference_no, item_id, warehouse_id, actual_quantity, reason, notes } = req.body;
  if (!reference_no || !item_id || !warehouse_id || actual_quantity === undefined || !reason) {
    return res.status(400).json({ success: false, message: 'Reference number, item, warehouse, actual quantity, and reason are required.' });
  }

  try {
    const result = store.adjustStock({
      reference_no,
      item_id: parseInt(item_id, 10),
      warehouse_id: parseInt(warehouse_id, 10),
      actual_quantity: parseFloat(actual_quantity),
      reason,
      notes,
      user_id: req.user!.id,
    });

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_ADJUSTED',
      module: 'Inventory',
      details: `Adjusted stock to ${actual_quantity} units (Diff: ${result.difference}, Reason: ${reason})`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.json({ success: true, data: result, message: 'Stock adjusted successfully.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/api/inventory/operations/transfer', authenticateToken, requirePermission('inventory.transfer'), (req: AuthenticatedRequest, res) => {
  const { reference_no, item_id, source_warehouse_id, destination_warehouse_id, quantity, notes } = req.body;
  if (!reference_no || !item_id || !source_warehouse_id || !destination_warehouse_id || !quantity) {
    return res.status(400).json({ success: false, message: 'Reference number, item, source/destination warehouses, and quantity are required.' });
  }

  try {
    const result = store.transferStock({
      reference_no,
      item_id: parseInt(item_id, 10),
      source_warehouse_id: parseInt(source_warehouse_id, 10),
      destination_warehouse_id: parseInt(destination_warehouse_id, 10),
      quantity: parseFloat(quantity),
      notes,
      user_id: req.user!.id,
    });

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_TRANSFERRED',
      module: 'Inventory',
      details: `Transferred ${quantity} units across warehouses (Ref: ${reference_no})`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.json({ success: true, data: result, message: 'Stock transferred successfully.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Stock Movements / Ledger ---
app.get('/api/inventory/movements', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const { item_id, transaction_type, warehouse_id, page, page_size } = req.query;
  const result = store.getStockMovements({
    item_id: item_id ? parseInt(item_id as string, 10) : undefined,
    transaction_type: transaction_type as string,
    warehouse_id: warehouse_id ? parseInt(warehouse_id as string, 10) : undefined,
    page: page ? parseInt(page as string, 10) : 1,
    pageSize: page_size ? parseInt(page_size as string, 10) : 20,
  });
  res.json({ success: true, data: result, message: 'Stock movements retrieved.' });
});

// --- Excel Export for Inventory Items ---
app.get('/api/inventory/export/excel', authenticateToken, requirePermission('inventory.export'), (req: AuthenticatedRequest, res) => {
  const { search, category_id, status } = req.query;
  const result = store.getItems({
    search: search as string,
    category_id: category_id ? parseInt(category_id as string, 10) : undefined,
    status: status as string,
    page: 1,
    pageSize: 100000,
  });

  const rows = result.items.map(it => ({
    'Item Code': sanitizeFormula(it.code),
    'Item Name': sanitizeFormula(it.name),
    'Category': sanitizeFormula(it.category_name || ''),
    'Unit of Measure': sanitizeFormula(it.uom_symbol || ''),
    'Quantity On Hand': it.total_on_hand,
    'Min Stock Level': it.min_stock_level,
    'Reorder Quantity': it.reorder_quantity,
    'Cost Price': it.cost_price,
    'Selling Price': it.selling_price,
    'Barcode': sanitizeFormula(it.barcode || ''),
    'Status': sanitizeFormula(it.status),
    'Description': sanitizeFormula(it.description || ''),
    'Created Date': it.created_at ? it.created_at.split('T')[0] : '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventory_Items');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `Nexora_Inventory_${dateStr}.xlsx`;

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'INVENTORY_EXPORTED',
    module: 'Inventory',
    details: `Exported ${result.items.length} inventory item(s) to Excel (${filename})`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

// --- Excel Template Download ---
app.get('/api/inventory/import/template', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const headers = [
    {
      'Item Code': '',
      'Item Name': '',
      'Category': '',
      'Unit of Measure': '',
      'Min Stock Level': 0,
      'Reorder Quantity': 0,
      'Cost Price': 0,
      'Selling Price': 0,
      'Barcode': '',
      'Status': 'active',
      'Description': '',
    }
  ];

  const worksheet = XLSX.utils.json_to_sheet(headers);
  XLSX.utils.sheet_add_aoa(worksheet, [
    [
      'Item Code', 'Item Name', 'Category', 'Unit of Measure',
      'Min Stock Level', 'Reorder Quantity', 'Cost Price', 'Selling Price',
      'Barcode', 'Status', 'Description'
    ]
  ], { origin: 'A1' });

  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1:K1');
  range.e.r = 0;
  worksheet['!ref'] = XLSX.utils.encode_range(range);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Item_Import_Template');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const filename = 'Nexora_Inventory_Import_Template.xlsx';

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

// --- Excel Import Preview & Commit ---
app.post('/api/inventory/import/preview', authenticateToken, requirePermission('inventory.import'), (req: AuthenticatedRequest, res) => {
  const { file_data, rows: rawRows } = req.body;
  let parsedRows: any[] = [];

  if (file_data) {
    try {
      const base64Data = file_data.replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const workbook = XLSX.read(buffer, { type: 'buffer' });
      const firstSheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[firstSheetName];
      parsedRows = XLSX.utils.sheet_to_json(sheet);
    } catch (e: any) {
      return res.status(400).json({ success: false, message: `Failed to parse Excel spreadsheet: ${e.message}` });
    }
  } else if (Array.isArray(rawRows)) {
    parsedRows = rawRows;
  } else {
    return res.status(400).json({ success: false, message: 'No spreadsheet file or row data provided.' });
  }

  if (parsedRows.length === 0) {
    return res.status(400).json({ success: false, message: 'The uploaded spreadsheet contains no data rows.' });
  }

  const preview_items: any[] = [];
  const seenCodes = new Set<string>();
  let validCount = 0;
  let duplicateCount = 0;

  for (let i = 0; i < parsedRows.length; i++) {
    const r = parsedRows[i];
    const rowNum = i + 2;
    const errors: string[] = [];

    const code = sanitizeFormula(r['Item Code'] || r['code'] || r['Code'] || '').toUpperCase();
    const name = sanitizeFormula(r['Item Name'] || r['name'] || r['Name'] || '');
    const category = sanitizeFormula(r['Category'] || r['category'] || '');
    const uom = sanitizeFormula(r['Unit of Measure'] || r['uom'] || r['UOM'] || '');
    const min_stock = parseFloat(r['Min Stock Level'] || r['min_stock_level'] || '0') || 0;
    const reorder_qty = parseFloat(r['Reorder Quantity'] || r['reorder_quantity'] || '0') || 0;
    const cost_price = parseFloat(r['Cost Price'] || r['cost_price'] || '0') || 0;
    const selling_price = parseFloat(r['Selling Price'] || r['selling_price'] || '0') || 0;
    const barcode = sanitizeFormula(r['Barcode'] || r['barcode'] || '');
    const status = (r['Status'] || r['status'] || 'active').toLowerCase() === 'disabled' ? 'disabled' : 'active';
    const description = sanitizeFormula(r['Description'] || r['description'] || '');

    if (!code) errors.push('Item Code is required.');
    if (!name) errors.push('Item Name is required.');

    if (code && seenCodes.has(code)) {
      errors.push(`Duplicate item code '${code}' in this import file.`);
    } else if (code) {
      seenCodes.add(code);
    }

    const existing = code ? store.getItemByCode(code) : null;
    const is_duplicate = !!existing;
    if (is_duplicate) duplicateCount++;

    const is_valid = errors.length === 0;
    if (is_valid) validCount++;

    preview_items.push({
      row_number: rowNum,
      code,
      name,
      category,
      uom,
      min_stock_level: min_stock,
      reorder_quantity: reorder_qty,
      cost_price,
      selling_price,
      barcode,
      status,
      description,
      is_valid,
      is_duplicate,
      errors,
    });
  }

  res.json({
    success: true,
    data: {
      total_rows: parsedRows.length,
      valid_rows: validCount,
      invalid_rows: parsedRows.length - validCount,
      duplicate_rows: duplicateCount,
      preview_items,
    },
    message: `Preview generated: ${validCount} valid, ${duplicateCount} duplicates detected.`,
  });
});

app.post('/api/inventory/import/commit', authenticateToken, requirePermission('inventory.import'), (req: AuthenticatedRequest, res) => {
  const { duplicate_policy, rows } = req.body;
  const policy = duplicate_policy === 'update' ? 'update' : 'skip';

  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ success: false, message: 'No records provided for commit.' });
  }

  let created_count = 0;
  let updated_count = 0;
  let skipped_count = 0;
  let failed_count = 0;
  const errors: string[] = [];

  for (const row of rows) {
    try {
      const code = sanitizeFormula(row.code || row['Item Code'] || '').toUpperCase();
      const name = sanitizeFormula(row.name || row['Item Name'] || '');

      if (!code || !name) {
        failed_count++;
        errors.push(`Row ${row.row_number || '?'}: Missing code or name.`);
        continue;
      }

      // Resolve category if provided (do not auto-create)
      let categoryId: number | null = null;
      if (row.category && String(row.category).trim()) {
        const catQuery = String(row.category).trim();
        const matchedCat = store.getCategoryByCode(catQuery.toUpperCase()) ||
          store.getCategories().find(c => c.name.toLowerCase() === catQuery.toLowerCase() || c.code.toLowerCase() === catQuery.toLowerCase());
        if (matchedCat) {
          categoryId = matchedCat.id;
        }
      }

      // Resolve UOM if provided
      let uomId: number | null = null;
      if (row.uom && String(row.uom).trim()) {
        const uomQuery = String(row.uom).trim();
        const matchedUom = store.getUOMByCode(uomQuery.toUpperCase()) ||
          store.getUOMs().find(u => u.name.toLowerCase() === uomQuery.toLowerCase() || u.symbol.toLowerCase() === uomQuery.toLowerCase());
        if (matchedUom) {
          uomId = matchedUom.id;
        }
      }

      const existing = store.getItemByCode(code);
      if (existing) {
        if (policy === 'update') {
          const updatePayload: any = {
            name,
            min_stock_level: row.min_stock_level !== undefined ? row.min_stock_level : existing.min_stock_level,
            reorder_quantity: row.reorder_quantity !== undefined ? row.reorder_quantity : existing.reorder_quantity,
            cost_price: row.cost_price !== undefined ? row.cost_price : existing.cost_price,
            selling_price: row.selling_price !== undefined ? row.selling_price : existing.selling_price,
            barcode: row.barcode !== undefined ? row.barcode : existing.barcode,
            status: row.status || existing.status,
            description: row.description !== undefined ? row.description : existing.description,
          };
          if (categoryId !== null) {
            updatePayload.category_id = categoryId;
          }
          if (uomId !== null) {
            updatePayload.uom_id = uomId;
          }
          store.updateItem(existing.id, updatePayload);
          updated_count++;
        } else {
          skipped_count++;
        }
      } else {
        store.createItem({
          code,
          name,
          category_id: categoryId,
          uom_id: uomId,
          min_stock_level: row.min_stock_level || 0,
          reorder_quantity: row.reorder_quantity || 0,
          cost_price: row.cost_price || 0,
          selling_price: row.selling_price || 0,
          barcode: row.barcode || '',
          status: row.status || 'active',
          description: row.description || '',
          created_by: req.user!.id,
        });
        created_count++;
      }
    } catch (err: any) {
      failed_count++;
      errors.push(`Row ${row.row_number || '?'}: ${err.message}`);
    }
  }

  store.logAudit({
    user_id: req.user!.id,
    user_email: req.user!.email,
    action: 'INVENTORY_IMPORTED',
    module: 'Inventory',
    details: `Imported inventory with policy [${policy}]: Created ${created_count}, Updated ${updated_count}, Skipped ${skipped_count}, Failed ${failed_count}`,
    ip_address: req.ip || '127.0.0.1',
  });

  res.json({
    success: true,
    data: {
      total_processed: rows.length,
      created_count,
      updated_count,
      skipped_count,
      failed_count,
      errors,
    },
    message: `Batch import completed. Created: ${created_count}, Updated: ${updated_count}, Skipped: ${skipped_count}.`,
  });
});

// ==========================================
// ONLINE SUPPLIER REORDERING & NEGOTIATIONS
// ==========================================

// --- List & Search Reorders ---
app.get('/api/inventory/reorders', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const { status, item_id, supplier_id, search, page, page_size } = req.query;
  const result = store.getReorders({
    status: status as string,
    item_id: item_id ? parseInt(item_id as string, 10) : undefined,
    supplier_id: supplier_id ? parseInt(supplier_id as string, 10) : undefined,
    search: search as string,
    page: page ? parseInt(page as string, 10) : 1,
    pageSize: page_size ? parseInt(page_size as string, 10) : 10,
  });
  res.json({ success: true, data: result, message: 'Reorders retrieved successfully.' });
});

// --- Get Reorder Details ---
app.get('/api/inventory/reorders/:id', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const reorder = store.getReorderById(id);
  if (!reorder) {
    return res.status(404).json({ success: false, message: 'Reorder request not found.' });
  }
  const negotiations = store.getNegotiationHistory(id);
  res.json({
    success: true,
    data: {
      ...reorder,
      negotiations,
    },
    message: 'Reorder retrieved.',
  });
});

// --- Create New Online Reorder Request ---
app.post('/api/inventory/reorders', authenticateToken, requirePermission('inventory.reorder'), async (req: AuthenticatedRequest, res) => {
  const { item_id, supplier_id, quantity, unit_price, expected_delivery_date, notes } = req.body;
  if (!item_id || !supplier_id || !quantity || unit_price === undefined) {
    return res.status(400).json({ success: false, message: 'Item, supplier, quantity, and unit price are required.' });
  }

  try {
    const { reorder, token } = store.createReorderRequest({
      item_id: parseInt(item_id, 10),
      supplier_id: parseInt(supplier_id, 10),
      quantity: parseFloat(quantity),
      unit_price: parseFloat(unit_price),
      expected_delivery_date,
      notes,
      user_id: req.user!.id,
    });

    const item = store.getItemById(reorder.item_id);
    const supplier = store.getSupplierById(reorder.supplier_id);
    const appUrl = `${req.protocol}://${req.get('host')}`;

    // Send email to supplier
    let emailResult: any = { success: true, supplierLink: `${appUrl}/supplier-portal/${token}` };
    if (supplier && supplier.email) {
      emailResult = await emailService.sendSupplierReorderEmail({
        supplierEmail: supplier.email,
        supplierName: supplier.name,
        reorderNo: reorder.reorder_no,
        itemName: item?.name || 'Inventory Item',
        itemCode: item?.code || 'SKU',
        quantity: reorder.quantity,
        unitPrice: reorder.unit_price,
        totalAmount: reorder.total_amount,
        expectedDeliveryDate: reorder.expected_delivery_date,
        notes: reorder.notes,
        token,
        appUrl,
      });
    }

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'REORDER_CREATED',
      module: 'Inventory',
      details: `Created reorder ${reorder.reorder_no} for ${item?.name} (${supplier?.name}) - ₹${reorder.total_amount}`,
      ip_address: req.ip || '127.0.0.1',
    });

    const enriched = store.getReorderById(reorder.id);
    res.status(201).json({
      success: true,
      data: {
        ...enriched,
        supplier_link: emailResult.supplierLink,
        token,
      },
      message: `Reorder request ${reorder.reorder_no} generated and dispatched to supplier.`,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Accept Supplier Counteroffer ---
app.post('/api/inventory/reorders/:id/accept-counteroffer', authenticateToken, requirePermission('inventory.reorder'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { notes } = req.body;
  try {
    const updated = store.buyerAcceptCounteroffer(id, req.user!.id, notes);
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'COUNTEROFFER_ACCEPTED',
      module: 'Inventory',
      details: `Accepted supplier counteroffer for reorder ${updated.reorder_no}`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: 'Supplier counteroffer accepted.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Revise Proposal / Counter-Propose ---
app.post('/api/inventory/reorders/:id/revise', authenticateToken, requirePermission('inventory.reorder'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { unit_price, quantity, expected_delivery_date, notes } = req.body;
  if (!unit_price || !quantity) {
    return res.status(400).json({ success: false, message: 'Unit price and quantity are required.' });
  }

  try {
    const { reorder, token } = store.buyerReviseProposal(id, {
      unit_price: parseFloat(unit_price),
      quantity: parseFloat(quantity),
      expected_delivery_date,
      notes,
      userId: req.user!.id,
    });

    const supplier = store.getSupplierById(reorder.supplier_id);
    const item = store.getItemById(reorder.item_id);
    const appUrl = `${req.protocol}://${req.get('host')}`;

    if (supplier && supplier.email) {
      await emailService.sendSupplierReorderEmail({
        supplierEmail: supplier.email,
        supplierName: supplier.name,
        reorderNo: reorder.reorder_no,
        itemName: item?.name || 'Inventory Item',
        itemCode: item?.code || 'SKU',
        quantity: reorder.quantity,
        unitPrice: reorder.unit_price,
        totalAmount: reorder.total_amount,
        expectedDeliveryDate: reorder.expected_delivery_date,
        notes: `Revised Proposal: ${notes || ''}`,
        token,
        appUrl,
      });
    }

    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'REORDER_REVISED',
      module: 'Inventory',
      details: `Revised proposal for reorder ${reorder.reorder_no}`,
      ip_address: req.ip || '127.0.0.1',
    });

    res.json({
      success: true,
      data: {
        ...reorder,
        supplier_link: `${appUrl}/supplier-portal/${token}`,
      },
      message: 'Revised offer dispatched to supplier.',
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Cancel Reorder ---
app.post('/api/inventory/reorders/:id/cancel', authenticateToken, requirePermission('inventory.reorder'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { reason } = req.body;
  try {
    const updated = store.buyerCancelReorder(id, req.user!.id, reason);
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'REORDER_CANCELLED',
      module: 'Inventory',
      details: `Cancelled reorder ${updated.reorder_no}. Reason: ${reason || 'N/A'}`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: 'Reorder cancelled.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Resend Notification Email / Refresh Link ---
app.post('/api/inventory/reorders/:id/resend-email', authenticateToken, requirePermission('inventory.reorder'), async (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const { reorder, token } = store.regenerateSupplierToken(id);
    const supplier = store.getSupplierById(reorder.supplier_id);
    const item = store.getItemById(reorder.item_id);
    const appUrl = `${req.protocol}://${req.get('host')}`;

    let emailResult: any = { success: true, supplierLink: `${appUrl}/supplier-portal/${token}` };
    if (supplier && supplier.email) {
      emailResult = await emailService.sendSupplierReorderEmail({
        supplierEmail: supplier.email,
        supplierName: supplier.name,
        reorderNo: reorder.reorder_no,
        itemName: item?.name || 'Inventory Item',
        itemCode: item?.code || 'SKU',
        quantity: reorder.quantity,
        unitPrice: reorder.unit_price,
        totalAmount: reorder.total_amount,
        expectedDeliveryDate: reorder.expected_delivery_date,
        notes: reorder.notes,
        token,
        appUrl,
      });
    }

    res.json({
      success: true,
      data: {
        ...reorder,
        supplier_link: emailResult.supplierLink,
      },
      message: 'Reorder link refreshed and notification email re-sent.',
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Negotiation Audit History ---
app.get('/api/inventory/reorders/:id/negotiations', authenticateToken, requirePermission('inventory.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const negotiations = store.getNegotiationHistory(id);
  res.json({ success: true, data: negotiations, message: 'Negotiation history retrieved.' });
});

// ==========================================
// PUBLIC SUPPLIER PORTAL (Token-protected)
// ==========================================

// --- Supplier Views Reorder Details via Protected Link ---
app.get('/api/public/supplier-reorders/:token', (req, res) => {
  const token = req.params.token;
  const result = store.getReorderByToken(token);
  if (result.error && !result.reorder) {
    return res.status(404).json({ success: false, message: result.error });
  }
  const negotiations = result.reorder ? store.getNegotiationHistory(result.reorder.id) : [];
  res.json({
    success: true,
    data: {
      ...result.reorder,
      is_expired: !!result.isExpired,
      negotiations,
    },
    message: result.error || 'Reorder details retrieved.',
  });
});

// --- Supplier Accepts Reorder ---
app.post('/api/public/supplier-reorders/:token/accept', (req, res) => {
  const token = req.params.token;
  const { notes } = req.body;
  try {
    const outcome = store.supplierAcceptReorder(token, notes);
    res.json({ success: true, data: outcome.reorder, message: outcome.message });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Supplier Submits Counteroffer / Negotiates ---
app.post('/api/public/supplier-reorders/:token/negotiate', (req, res) => {
  const token = req.params.token;
  const unit_price = req.body.unit_price ?? req.body.counter_unit_price;
  const quantity = req.body.quantity ?? req.body.counter_quantity;
  const delivery_date = req.body.delivery_date ?? req.body.counter_delivery_date;
  const notes = req.body.notes ?? req.body.counter_notes ?? '';

  if (unit_price === undefined || unit_price === null || quantity === undefined || quantity === null) {
    return res.status(400).json({ success: false, message: 'Proposed unit price and quantity are required.' });
  }
  try {
    const outcome = store.supplierNegotiateReorder(token, {
      unit_price: parseFloat(unit_price),
      quantity: parseFloat(quantity),
      delivery_date,
      notes,
    });
    res.json({ success: true, data: outcome.reorder, message: outcome.message });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Supplier Rejects Reorder ---
app.post('/api/public/supplier-reorders/:token/reject', (req, res) => {
  const token = req.params.token;
  const { reason } = req.body;
  if (!reason || !reason.trim()) {
    return res.status(400).json({ success: false, message: 'A rejection reason is required.' });
  }
  try {
    const outcome = store.supplierRejectReorder(token, reason);
    res.json({ success: true, data: outcome.reorder, message: outcome.message });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ==========================================
// MODULE 8: WAREHOUSE MANAGEMENT & CROSS-MODULE
// ==========================================

// --- Warehouse Directory (RBAC Protected) ---
app.get('/api/warehouses', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const warehouses = store.getWarehouses();
  res.json({
    success: true,
    data: warehouses,
    message: `${warehouses.length} warehouse(s) retrieved.`,
  });
});

app.get('/api/warehouses/dashboard-stats', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const stats = store.getWarehouseDashboardStats();
  res.json({
    success: true,
    data: stats,
    message: 'Warehouse dashboard statistics retrieved.',
  });
});

app.get('/api/warehouses/stock', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const warehouseId = req.query.warehouse_id ? parseInt(req.query.warehouse_id as string, 10) : undefined;
  const stock = store.getWarehouseStockDetails(warehouseId);
  res.json({
    success: true,
    data: stock,
    message: 'Warehouse stock balances retrieved.',
  });
});

app.get('/api/warehouses/:id(\\d+)', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const warehouse = store.getWarehouseById(id);
  if (!warehouse) {
    return res.status(404).json({ success: false, message: 'Warehouse not found.' });
  }
  const stock = store.getWarehouseStockDetails(id);
  res.json({
    success: true,
    data: { ...warehouse, stock_items: stock },
    message: 'Warehouse details retrieved.',
  });
});

app.post('/api/warehouses', authenticateToken, requirePermission('warehouses.create'), (req: AuthenticatedRequest, res) => {
  const { code, name, address, contact_details, manager_name, manager_email, manager_phone, warehouse_type, capacity } = req.body;
  if (!code || !name) {
    return res.status(400).json({ success: false, message: 'Warehouse code and name are required.' });
  }
  try {
    const warehouse = store.createWarehouse({
      code,
      name,
      address: contact_details ? `${address || ''} (Contact: ${contact_details})`.trim() : address,
      manager_name,
      manager_email,
      manager_phone,
      warehouse_type,
      capacity: capacity ? parseFloat(capacity) : undefined,
    });
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'WAREHOUSE_CREATED',
      module: 'Warehouse',
      details: `Created warehouse '${warehouse.name}' (${warehouse.code})`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.status(201).json({ success: true, data: warehouse, message: 'Warehouse created successfully.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/warehouses/:id(\\d+)', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = store.updateWarehouse(id, req.body);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Warehouse not found.' });
    }
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'WAREHOUSE_UPDATED',
      module: 'Warehouse',
      details: `Updated warehouse '${updated.name}' (${updated.code})`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: 'Warehouse updated successfully.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.delete('/api/warehouses/:id(\\d+)', authenticateToken, requirePermission('warehouses.delete'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const forceDisable = req.query.force_disable === 'true';
  try {
    const result = store.deleteWarehouse(id, forceDisable);
    if (!result.success) {
      return res.status(400).json({ success: false, message: result.message });
    }
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: result.action === 'disabled' ? 'WAREHOUSE_DISABLED' : 'WAREHOUSE_DELETED',
      module: 'Warehouse',
      details: `${result.message} (ID: ${id})`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, message: result.message });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Warehouse Stock Transfers (RBAC Protected) ---
app.get('/api/warehouses/transfers', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const transfers = store.getStockTransfers(req.query as any);
  res.json({ success: true, data: transfers, message: `${transfers.length} transfer(s) retrieved.` });
});

app.get('/api/warehouses/transfers/:id', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const transfer = store.getTransferById(id);
  if (!transfer) {
    return res.status(404).json({ success: false, message: 'Stock transfer not found.' });
  }
  res.json({ success: true, data: transfer, message: 'Stock transfer retrieved.' });
});

app.post('/api/warehouses/transfers', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const { source_warehouse_id, destination_warehouse_id, item_id, requested_quantity, remarks, notes } = req.body;
  if (!source_warehouse_id || !destination_warehouse_id || !item_id || !requested_quantity) {
    return res.status(400).json({ success: false, message: 'Source, destination, item, and quantity are required.' });
  }
  try {
    const transfer = store.createStockTransfer({
      source_warehouse_id: parseInt(source_warehouse_id, 10),
      destination_warehouse_id: parseInt(destination_warehouse_id, 10),
      item_id: parseInt(item_id, 10),
      requested_quantity: parseFloat(requested_quantity),
      notes: remarks || notes,
      submit_for_approval: true,
      user_id: req.user!.id,
      user_name: req.user!.username,
    });
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_TRANSFER_REQUESTED',
      module: 'Warehouse',
      details: `Created stock transfer ${transfer.transfer_no}`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.status(201).json({ success: true, data: transfer, message: `Transfer ${transfer.transfer_no} requested.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/warehouses/transfers/:id/approve', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = store.approveStockTransfer(id, req.user!.id, req.user!.username);
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_TRANSFER_APPROVED',
      module: 'Warehouse',
      details: `Approved stock transfer ${updated.transfer_no}`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: `Transfer ${updated.transfer_no} approved.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/warehouses/transfers/:id/dispatch', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = store.dispatchStockTransfer(id, req.user!.id, req.user!.username);
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_TRANSFER_DISPATCHED',
      module: 'Warehouse',
      details: `Dispatched stock transfer ${updated.transfer_no} (${updated.requested_quantity} units removed from source)`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: `Transfer ${updated.transfer_no} dispatched in-transit.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/warehouses/transfers/:id/receive', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { received_quantity, remarks, discrepancy_reason } = req.body;
  if (received_quantity === undefined) {
    return res.status(400).json({ success: false, message: 'Received quantity is required.' });
  }
  try {
    const updated = store.receiveStockTransfer(
      id,
      parseFloat(received_quantity),
      remarks || discrepancy_reason,
      req.user!.id,
      req.user!.username
    );
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_TRANSFER_RECEIVED',
      module: 'Warehouse',
      details: `Received stock transfer ${updated.transfer_no} (${updated.received_quantity} units credited to destination)`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: `Transfer ${updated.transfer_no} received and stock updated.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/warehouses/transfers/:id/cancel', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = store.cancelStockTransfer(
      id,
      req.body.remarks || req.body.reason || 'Cancelled by user',
      req.user!.id,
      req.user!.username
    );
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_TRANSFER_CANCELLED',
      module: 'Warehouse',
      details: `Cancelled stock transfer ${updated.transfer_no}`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: `Transfer ${updated.transfer_no} cancelled.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Physical Stock Verification (RBAC Protected) ---
app.get('/api/warehouses/verifications', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const verifications = store.getStockVerifications(req.query as any);
  res.json({ success: true, data: verifications, message: `${verifications.length} verification(s) retrieved.` });
});

app.get('/api/warehouses/verifications/:id', authenticateToken, requirePermission('warehouses.view'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const verification = store.getVerificationById(id);
  if (!verification) {
    return res.status(404).json({ success: false, message: 'Stock verification not found.' });
  }
  res.json({ success: true, data: verification, message: 'Stock verification retrieved.' });
});

app.post('/api/warehouses/verifications', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const { warehouse_id, items, remarks, notes } = req.body;
  if (!warehouse_id || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, message: 'Warehouse ID and counted items list are required.' });
  }
  try {
    const verification = store.createStockVerification({
      warehouse_id: parseInt(warehouse_id, 10),
      items: items.map((it: any) => ({
        item_id: parseInt(it.item_id, 10),
        counted_quantity: parseFloat(it.physical_quantity !== undefined ? it.physical_quantity : (it.counted_quantity || 0)),
        reason: it.discrepancy_reason || it.reason,
      })),
      notes: remarks || notes,
      submit_for_approval: true,
      user_id: req.user!.id,
      user_name: req.user!.username,
    });
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_VERIFICATION_SUBMITTED',
      module: 'Warehouse',
      details: `Submitted physical stock audit ${verification.verification_no} for ${items.length} item(s)`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.status(201).json({ success: true, data: verification, message: `Verification session ${verification.verification_no} submitted.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.put('/api/warehouses/verifications/:id/approve', authenticateToken, requirePermission('warehouses.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const updated = store.approveStockVerification(id, req.user!.id, req.user!.username);
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'STOCK_VERIFICATION_APPROVED',
      module: 'Warehouse',
      details: `Approved physical stock audit ${updated.verification_no} and adjusted system inventory`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: updated, message: `Verification ${updated.verification_no} approved and stock adjusted.` });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Cross-Module: Goods Receipt from Purchase Requests (RBAC Protected) ---
app.post(['/api/inventory/reorders/:id/goods-receipt', '/api/purchasing/requests/:id/receive'], authenticateToken, requirePermission('inventory.edit'), (req: AuthenticatedRequest, res) => {
  const id = parseInt(req.params.id, 10);
  const { warehouse_id, received_quantity, challan_no, notes } = req.body;
  if (!warehouse_id || received_quantity === undefined) {
    return res.status(400).json({ success: false, message: 'Destination warehouse and received quantity are required.' });
  }
  try {
    const result = store.receiveGoodsForReorder(id, {
      destination_warehouse_id: parseInt(warehouse_id, 10),
      received_quantity: parseFloat(received_quantity),
      invoice_ref: challan_no,
      notes,
      user_id: req.user!.id,
      user_name: req.user!.username,
    });
    store.logAudit({
      user_id: req.user!.id,
      user_email: req.user!.email,
      action: 'GOODS_RECEIVED_PURCHASE',
      module: 'Procurement',
      details: `Received ${received_quantity} units into warehouse ${warehouse_id} for reorder #${id} (Challan: ${challan_no || 'N/A'})`,
      ip_address: req.ip || '127.0.0.1',
    });
    res.json({ success: true, data: result, message: 'Goods received and warehouse inventory updated.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// --- Supplier & Email Communications History (RBAC Protected) ---
app.get('/api/suppliers/conversations', authenticateToken, requirePermission('suppliers.view'), (req: AuthenticatedRequest, res) => {
  const { reorder_id, search } = req.query;
  const conversations = store.getEmailConversations({
    reorder_id: reorder_id ? parseInt(reorder_id as string, 10) : undefined,
    search: search ? String(search) : undefined,
  });
  res.json({ success: true, data: conversations, message: `${conversations.length} conversation record(s) retrieved.` });
});

// Mount Persistent PostgreSQL Backup Multi-Scheduler & Back Office Restore Management Routes
app.use('/api/security', createBackupRestoreRouter(authenticateToken));

// Mount PostgreSQL-Only ERP Module Routes (Suppliers Ext, Warehouse Locations, Purchase Orders, GRN/QC, Products/BOM, Production, Readiness, Reporting & Analytics)
app.use('/api', createErpRouter(authenticateToken, requirePermission));

// Catch-all 404 handler for unmatched /api routes
app.all('/api/*', (req, res) => {
  res.status(404).json({
    success: false,
    message: `API endpoint ${req.method} ${req.path} not found.`,
  });
});

// Centralized safe error handler (never leaks stack traces or SQL internals in production)
app.use(safeErrorHandler);

// ==========================================
// BOOTSTRAP VITE & START SERVER
// ==========================================
async function startServer() {
  if (runtimeConfig.databaseUrl && process.env.DISABLE_PG_FOR_TESTS !== 'true') {
    const pgStatus = await checkPostgresHealth();
    if (pgStatus.connected) {
      console.log(`[Nexora Database] PostgreSQL connected (${pgStatus.latency_ms}ms) — hydrating PostgreSQL-only state...`);
      await Promise.allSettled([
        store.hydrateFromPostgres(),
        securityStore.hydrateFromPostgres(),
      ]);
    } else {
      console.warn('[Nexora Database] PostgreSQL unavailable at startup. Verify DATABASE_URL and run "npm run db:update" manually if needed.');
    }
  }

  if (runtimeConfig.isProduction) {
    const distPath = path.resolve(process.cwd(), 'dist');
    const assetsPath = path.join(distPath, 'assets');

    // Immutable long-term cache for Vite content-hashed static assets
    if (fs.existsSync(assetsPath)) {
      app.use('/assets', express.static(assetsPath, { maxAge: '30d', immutable: true, dotfiles: 'deny' }));
    }

    // Serve remaining built frontend files (excluding dotfiles and never caching index.html)
    app.use(
      express.static(distPath, {
        dotfiles: 'deny',
        index: false,
        maxAge: '1h',
      })
    );

    // SPA fallback routing for single-domain deployment (e.g. /admin, /inventory, /security-center)
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
        return next();
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    const disableHmr = process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE && !runtimeConfig.isProduction);
    // Mount Vite dev server middleware directly (ignoring runtime data writes so login never triggers a page reload)
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !disableHmr,
        ws: disableHmr ? false : undefined,
        watch: disableHmr
          ? null
          : {
              ignored: [
                '**/database/**',
                '**/private_backups/**',
                '**/private_logs/**',
                '**/private_tmp/**',
                '**/uploads/**',
                '**/server/**',
                '**/server.ts',
                '**/tests/**',
                '**/deploy/**',
                '**/docs/**',
              ],
            },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Start persistent PostgreSQL backup multi-scheduler & lock-guarded fallback scheduler
  backupSchedulerService.start();
  backupService.startInProcessScheduler();

  const server = app.listen(PORT, SERVER_HOST, () => {
    console.log(
      `[Nexora Server] Listening on http://${SERVER_HOST}:${PORT} (env=${APP_ENV}, public=${runtimeConfig.appUrl})`
    );
    // Non-blocking initial health check & display standardized monitor banner
    setTimeout(async () => {
      try {
        const report = await healthMonitor.runFullCheck();
        healthMonitor.printStatusBanner(report);
        healthMonitor.startMonitoring();
      } catch (err: any) {
        console.error('[Nexora Health Monitor Startup Error]:', err.message);
      }
    }, 350);
  });

  // Tune HTTP keep-alive & headers timeout cleanly for Nginx/Apache reverse proxies
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  let isShuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Nexora Server] Received ${signal}. Initiating graceful shutdown...`);

    // Force-exit safety net after 10 seconds
    const forceTimer = setTimeout(() => {
      console.error('[Nexora Server] Graceful shutdown timed out; forcing exit.');
      process.exit(1);
    }, 10000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();

    try {
      healthMonitor.stopMonitoring();
      backupSchedulerService.stop();
      backupService.stopInProcessScheduler();
      closeAllSseClients();

      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });

      await Promise.allSettled([
        store.flushPendingWrites(),
        pgPool ? pgPool.end() : Promise.resolve(),
        closeDbPool(),
        securityStore.close(),
      ]);
      console.log('[Nexora Server] All connections closed cleanly. Exiting.');
      process.exit(0);
    } catch (err: any) {
      console.error('[Nexora Server] Shutdown error:', err?.message || err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
}

if (process.env.NEXORA_TEST_IMPORT !== 'true') {
  startServer().catch(err => {
    console.error('Failed to start Nexora server:', err);
    process.exit(1);
  });
}
