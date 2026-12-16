#!/usr/bin/env tsx
/**
 * NEXORA ERP — Safeguarded Database Deletion Command (`npm run db:delete`)
 *
 * Enforces all strict safeguards:
 * - Prominent permanent data-loss warning.
 * - Target database & environment identification.
 * - Blocks production unless dedicated --confirm-production + NEXORA_PROD_DELETE_AUTH authorization is verified.
 * - Verifies active Super Admin credentials against PostgreSQL.
 * - Creates & verifies a full encrypted backup BEFORE deleting anything (stops if verification fails).
 * - Requires explicit confirmation phrase ('DELETE') AND exact target database name.
 * - Drops ONLY NEXORA tables inside target database's public schema (never unrelated DBs).
 * - Persistently logs operator, timestamp, environment, backup UID, and result.
 */

import dotenv from 'dotenv';
dotenv.config();

import readline from 'readline';
import pg from 'pg';
import { runtimeConfig } from '../server/config/runtimeConfig';
import { executeSafeguardedDatabaseDelete, isProductionEnvironment } from '../server/migrations/dbDeleteSafeguards';
import { backupSchedulerService } from '../server/security/backupSchedulerService';
import { closeDbPool } from '../server/db';

function readArg(flag: string): string | undefined {
  const prefix = `--${flag}=`;
  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
    if (arg === `--${flag}` && i + 1 < process.argv.length) return process.argv[i + 1];
  }
  return undefined;
}

function askPrompt(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return Promise.resolve('');
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans);
    });
  });
}

async function main() {
  const databaseUrl = runtimeConfig.databaseUrl || process.env.DATABASE_URL || '';
  if (!databaseUrl) {
    console.error('[db:delete] ERROR: DATABASE_URL is not configured in .env.');
    process.exit(1);
  }

  let parsedHost = 'localhost';
  let parsedDbName = 'nexora';
  try {
    const u = new URL(databaseUrl);
    parsedHost = `${u.hostname}${u.port ? `:${u.port}` : ''}`;
    parsedDbName = u.pathname.replace(/^\//, '') || 'nexora';
  } catch {
    // Keep defaults
  }

  const environment = process.env.APP_ENV || process.env.NODE_ENV || 'development';
  const confirmProductionFlag = process.argv.includes('--confirm-production');

  console.log('');
  console.log('=====================================================================');
  console.log('CRITICAL WARNING: NEXORA DATABASE DELETION (PERMANENT DATA LOSS RISK)');
  console.log('=====================================================================');
  console.log(`Target PostgreSQL Database : ${parsedDbName}`);
  console.log(`PostgreSQL Host            : ${parsedHost}`);
  console.log(`Current Environment        : ${environment}`);
  console.log('Scope                      : NEXORA tables in target public schema only');
  console.log('Safe Boundary              : Unrelated PostgreSQL databases are untouched');
  console.log('=====================================================================');
  console.log('');

  if (isProductionEnvironment(environment) && !confirmProductionFlag) {
    console.error('[db:delete] BLOCKED: Database deletion is blocked in production by default.');
    console.error('Dedicated authorization (--confirm-production and NEXORA_PROD_DELETE_AUTH + --auth-token) is required.');
    process.exit(1);
  }

  const adminEmail =
    readArg('admin-email') ||
    (await askPrompt('Verify active Super Admin email: '));
  const adminPassword =
    readArg('admin-password') ||
    process.env.NEXORA_DELETE_ADMIN_PASSWORD ||
    (await askPrompt('Verify Super Admin password: '));

  const confirmedActionText =
    readArg('confirm-phrase') ||
    (await askPrompt('Type DELETE to acknowledge permanent table removal: '));

  const confirmedDatabaseName =
    readArg('confirm-db-name') ||
    (await askPrompt(`Type exact target database name ("${parsedDbName}") to confirm: `));

  const authTokenProvided = readArg('auth-token') || process.env.NEXORA_DELETE_AUTH_TOKEN || '';

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 4,
    connectionTimeoutMillis: runtimeConfig.pgConnectionTimeoutMs,
    idleTimeoutMillis: runtimeConfig.pgIdleTimeoutMs,
    statement_timeout: runtimeConfig.pgStatementTimeoutMs,
    ssl: runtimeConfig.pgSsl,
  });

  try {
    const result = await executeSafeguardedDatabaseDelete({
      pool,
      targetDatabase: parsedDbName,
      targetHost: parsedHost,
      environment,
      adminEmail,
      adminPassword,
      confirmedActionText,
      confirmedDatabaseName,
      confirmProductionFlag,
      productionAuthTokenProvided: authTokenProvided,
      expectedProductionAuthToken: process.env.NEXORA_PROD_DELETE_AUTH || '',
      createAndVerifyBackup: async () => {
        const rec = await backupSchedulerService.runManualBackup(
          {
            executionType: 'cli',
            notes: `Mandatory pre-deletion safety backup for ${parsedDbName} (${environment})`,
          },
          { id: null, email: adminEmail || 'db:delete-cli' }
        );
        return {
          success: rec.execution_status === 'completed',
          backupUid: rec.backup_uid,
          verified: rec.verification_status === 'verified',
          error: rec.error_details || undefined,
        };
      },
    });

    console.log('');
    if (!result.deleted) {
      console.error(`[db:delete] Operation did NOT execute: ${result.abortedReason}`);
      console.error(`Audit log recorded at: ${result.logFilePath}`);
      process.exitCode = 1;
      return;
    }

    console.log('=== NEXORA Database Deletion Complete ===');
    console.log(`Target database        : ${parsedDbName} (PostgreSQL database remains INTACT)`);
    console.log(`Pre-delete backup      : ${result.backupUid} (VERIFIED)`);
    console.log(`Dropped NEXORA tables  : ${result.droppedTables.length}`);
    console.log(`Skipped non-NEXORA tbl : ${result.skippedNonNexoraTables.length}`);
    console.log(`Rollback limitation    : ${result.rollbackLimitation}`);
    console.log(`Audit log              : ${result.logFilePath}`);
    console.log('');
  } finally {
    await pool.end().catch(() => {});
    await closeDbPool().catch(() => {});
  }
}

main();
