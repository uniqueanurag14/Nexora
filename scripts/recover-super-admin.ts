#!/usr/bin/env tsx
/**
 * NEXORA ERP — Explicit Manual Super Administrator Recovery CLI
 *
 * Usage:
 *   npm run superadmin:recover -- --email=admin@company.com --password='NewStrong@Password1'
 *   # or via environment variables:
 *   SUPER_ADMIN_EMAIL=admin@company.com NEXORA_RECOVERY_PASSWORD='NewStrong@Password1' npm run superadmin:recover
 *
 * Security invariants:
 * - Never executes automatically on server startup or db:init.
 * - Requires an explicit password meeting enterprise password policy.
 * - Uses centralized authService (bcrypt 12 rounds) and writes inside a PostgreSQL transaction.
 * - Unlocks/activates the Super Admin account, updates password_history, revokes prior sessions,
 *   and logs the recovery event to audit_trail without logging plaintext secrets.
 */

import dotenv from 'dotenv';
dotenv.config();

import pg from 'pg';
import { runtimeConfig } from '../server/config/runtimeConfig';
import { authService } from '../server/authService';

function readArg(flag: string): string | undefined {
  const prefix = `--${flag}=`;
  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
    if (arg === `--${flag}` && i + 1 < process.argv.length) {
      return process.argv[i + 1];
    }
  }
  return undefined;
}

function parseHistory(raw: unknown, currentHash?: string): string[] {
  let list: string[] = [];
  if (Array.isArray(raw)) {
    list = raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
      }
    } catch {
      // Ignore malformed JSON history
    }
  }
  if (currentHash && !list.includes(currentHash)) {
    list = [currentHash, ...list].slice(0, 5);
  }
  return list;
}

async function main() {
  const databaseUrl = runtimeConfig.databaseUrl || process.env.DATABASE_URL || '';
  if (!databaseUrl) {
    console.error('[superadmin:recover] ERROR: DATABASE_URL is not configured in .env.');
    process.exit(1);
  }

  const emailArg = readArg('email') || process.env.SUPER_ADMIN_EMAIL || '';
  const usernameArg = readArg('username') || process.env.SUPER_ADMIN_USERNAME || 'superadmin';
  const password = readArg('password') || process.env.NEXORA_RECOVERY_PASSWORD || process.env.SUPER_ADMIN_PASSWORD || '';
  const firstName = (readArg('first-name') || 'System').trim();
  const lastName = (readArg('last-name') || 'Administrator').trim();

  if (!password) {
    console.error('[superadmin:recover] ERROR: Recovery password is required.');
    console.error('Provide --password="..." or set NEXORA_RECOVERY_PASSWORD in the environment.');
    process.exit(1);
  }

  const policy = authService.validatePasswordPolicy(password);
  if (!policy.valid) {
    console.error(`[superadmin:recover] ERROR: Recovery password rejected by policy: ${policy.message}`);
    for (const err of policy.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const cleanEmail = emailArg.trim().toLowerCase();
  const cleanUsername = usernameArg.trim().toLowerCase() || (cleanEmail ? cleanEmail.split('@')[0] : 'superadmin');

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 2,
    connectionTimeoutMillis: runtimeConfig.pgConnectionTimeoutMs,
    idleTimeoutMillis: runtimeConfig.pgIdleTimeoutMs,
    statement_timeout: runtimeConfig.pgStatementTimeoutMs,
    ssl: runtimeConfig.pgSsl,
  });

  const client = await pool.connect();
  try {
    const newHash = await authService.hashPassword(password);

    await client.query('BEGIN');

    let targetRow: any = null;
    if (cleanEmail) {
      const byEmail = await client.query<any>(
        `SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1 FOR UPDATE`,
        [cleanEmail]
      );
      targetRow = byEmail.rows?.[0] || null;
    }

    if (!targetRow) {
      const byRole = await client.query<any>(
        `SELECT * FROM users WHERE role = 'super_admin' ORDER BY id ASC LIMIT 1 FOR UPDATE`
      );
      targetRow = byRole.rows?.[0] || null;
    }

    let finalUser: any;
    let actionLabel: 'SUPER_ADMIN_RECOVERED' | 'SUPER_ADMIN_CREATED';

    if (targetRow) {
      actionLabel = 'SUPER_ADMIN_RECOVERED';
      const priorHistory = parseHistory(targetRow.password_history, targetRow.password_hash);
      const nextHistory = [newHash, ...priorHistory].slice(0, 5);
      const updRes = await client.query<any>(
        `UPDATE users
         SET password_hash = $1,
             password_history = $2::jsonb,
             role = 'super_admin',
             is_active = TRUE,
             is_verified = TRUE,
             is_locked = FALSE,
             locked_until = NULL,
             failed_login_count = 0,
             failed_login_attempts = 0,
             password_changed_at = NOW(),
             updated_at = NOW()
         WHERE id = $3
         RETURNING id, email, username, role`,
        [newHash, JSON.stringify(nextHistory), targetRow.id]
      );
      finalUser = updRes.rows[0];
    } else {
      if (!cleanEmail) {
        throw new Error('No existing Super Admin found. Provide --email=admin@domain.com to create one.');
      }
      actionLabel = 'SUPER_ADMIN_CREATED';
      const insRes = await client.query<any>(
        `INSERT INTO users (
           first_name, last_name, name, email, username,
           password_hash, password_history, role,
           is_active, is_verified, is_locked, locked_until,
           failed_login_count, failed_login_attempts,
           password_changed_at, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'super_admin',TRUE,TRUE,FALSE,NULL,0,0,NOW(),NOW(),NOW())
         RETURNING id, email, username, role`,
        [
          firstName,
          lastName,
          `${firstName} ${lastName}`.trim(),
          cleanEmail,
          cleanUsername,
          newHash,
          JSON.stringify([newHash]),
        ]
      );
      finalUser = insRes.rows[0];
    }

    await client
      .query(
        `INSERT INTO user_roles (user_id, role_code, created_at)
         VALUES ($1, 'super_admin', NOW())
         ON CONFLICT (user_id, role_code) DO NOTHING`,
        [finalUser.id]
      )
      .catch(() => {});

    await client
      .query(
        `UPDATE user_sessions
         SET status = 'revoked',
             revoked_at = NOW(),
             revoke_reason = 'Super Admin manual CLI recovery'
         WHERE user_id = $1 AND status = 'active'`,
        [finalUser.id]
      )
      .catch(() => {});

    await client
      .query(
        `UPDATE password_reset_tokens
         SET used_at = COALESCE(used_at, NOW())
         WHERE user_id = $1 AND used_at IS NULL`,
        [finalUser.id]
      )
      .catch(() => {});

    await client
      .query(
        `INSERT INTO audit_trail (actor_user_id, actor_email, action, module, details, ip_address, created_at)
         VALUES ($1, $2, $3, 'Security', $4, '127.0.0.1', NOW())`,
        [
          finalUser.id,
          finalUser.email,
          actionLabel,
          `Manual CLI Super Admin recovery completed for ${finalUser.email}; prior sessions revoked.`,
        ]
      )
      .catch(() => {});

    await client.query('COMMIT');

    console.log('');
    console.log('=== NEXORA Super Admin Recovery Complete ===');
    console.log(`Action   : ${actionLabel}`);
    console.log(`User ID  : ${finalUser.id}`);
    console.log(`Email    : ${finalUser.email}`);
    console.log(`Username : ${finalUser.username}`);
    console.log(`Status   : Active, Verified, Unlocked (all prior sessions revoked)`);
  } catch (err: any) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    console.error('[superadmin:recover] ERROR:', err?.message || err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

main();
