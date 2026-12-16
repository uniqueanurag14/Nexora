#!/usr/bin/env tsx
/**
 * NEXORA ERP — Unified PostgreSQL Initialization Command (`npm run db:init`)
 *
 * Guarantees 100% schema parity with `npm run db:update` and follows security-first guards:
 * - Validates DATABASE_URL structure and rejects PostgreSQL system databases before connecting.
 * - Guards production environments against accidental initialization unless explicitly authorized.
 * - Executes all versioned migrations (`NEXORA_MIGRATIONS`) idempotently inside transactions.
 * - Bootstraps ONLY system RBAC roles, permissions, role_permissions, and non-sensitive settings
 *   without overwriting existing configurations or inserting dummy/demo business data.
 * - Never exposes passwords, connection strings, or sensitive environment variables in logs.
 */

import dotenv from 'dotenv';
dotenv.config();

import readline from 'readline';
import pg from 'pg';
import { runtimeConfig } from '../server/config/runtimeConfig';
import { runDbInitBootstrap } from '../server/migrations/dbInitBootstrap';
import { isProductionEnvironment } from '../server/migrations/dbDeleteSafeguards';
import { recordDbManagementAudit } from '../server/migrations/dbMgmtAudit';
import {
  DbInitializationError,
  inferRequiredActionFromDbError,
  sanitizeDatabaseErrorMessage,
  validateDatabaseConfiguration,
} from '../server/migrations/dbSafety';
import { closeDbPool } from '../server/db';
import { store } from '../server/store';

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
  const configCheck = validateDatabaseConfiguration(databaseUrl);
  if (!configCheck.valid) {
    console.error(`[db:init] CONFIGURATION ERROR: ${configCheck.error}`);
    console.error('[db:init] Required action: Configure a valid non-system PostgreSQL DATABASE_URL in .env and re-run "npm run db:init".');
    process.exitCode = 1;
    return;
  }

  const targetDatabase = configCheck.targetDatabase;
  const targetHost = configCheck.targetHost;
  const environment = process.env.APP_ENV || process.env.NODE_ENV || 'development';
  const confirmProductionFlag = process.argv.includes('--confirm-production');

  if (isProductionEnvironment(environment)) {
    if (!confirmProductionFlag) {
      console.error(`[db:init] BLOCKED: Direct initialization in "${environment}" environment requires --confirm-production.`);
      console.error(`[db:init] Target: database="${targetDatabase}" host="${targetHost}"`);
      console.error('[db:init] Required action: Re-run with "--confirm-production --confirm-db-name=' + targetDatabase + '" after verifying backups.');
      process.exitCode = 1;
      return;
    }

    const expectedProdToken = String(process.env.NEXORA_PROD_INIT_AUTH || '').trim();
    const providedProdToken = String(readArg('auth-token') || process.env.NEXORA_INIT_AUTH_TOKEN || '').trim();
    if (expectedProdToken && (!providedProdToken || providedProdToken !== expectedProdToken)) {
      console.error('[db:init] BLOCKED: Missing or invalid NEXORA_PROD_INIT_AUTH authorization token for production initialization.');
      process.exitCode = 1;
      return;
    }

    const confirmedDb = readArg('confirm-db-name') || (await askPrompt(`Production mode detected. Type exact database name ("${targetDatabase}") to initialize: `));
    if (confirmedDb.trim() !== targetDatabase) {
      console.error(`[db:init] ABORTED: Database name confirmation mismatch for "${targetDatabase}".`);
      process.exitCode = 1;
      return;
    }
  }

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 4,
    connectionTimeoutMillis: runtimeConfig.pgConnectionTimeoutMs,
    idleTimeoutMillis: runtimeConfig.pgIdleTimeoutMs,
    statement_timeout: runtimeConfig.pgStatementTimeoutMs,
    ssl: runtimeConfig.pgSsl,
  });

  let currentPhase = 'PostgreSQL Connectivity Check';
  let currentTable = 'connection';

  try {
    const client = await pool.connect();
    let dbName = targetDatabase;
    let dbUser = 'postgres';
    try {
      const infoRes = await client.query(
        'SELECT current_database() AS db, current_user AS usr, version() AS pg_ver'
      );
      dbName = String(infoRes.rows[0]?.db || targetDatabase);
      dbUser = String(infoRes.rows[0]?.usr || 'postgres');
    } finally {
      client.release();
    }

    currentPhase = 'Schema Migrations & RBAC Bootstrap';
    currentTable = 'nexora_schema_migrations / rbac';
    const migrationLog = {
      info: (m: string) => console.log(m),
      error: (m: string) => console.error(sanitizeDatabaseErrorMessage(m)),
    };
    const summary = await runDbInitBootstrap(pool, migrationLog);

    currentPhase = 'Application Store Hydration';
    currentTable = 'nexora_app_state';
    await store.hydrateFromPostgres();
    await store.flushPendingWrites();

    const tablesRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const tableCount = Number(tablesRes.rows[0]?.cnt ?? 0);

    await recordDbManagementAudit(pool, {
      action: 'db:init',
      targetDatabase: dbName,
      environment,
      operatorEmail: summary.superAdminEmail || 'cli-operator@nexora',
      status: 'SUCCEEDED',
      details: `Migrations=${summary.migrations.applied.length}/${summary.migrations.total}, Tables=${tableCount}, SuperAdmin=${summary.superAdminStatus}`,
    });

    console.log('');
    console.log('NEXORA DATABASE INITIALIZATION');
    console.log(`[✓] PostgreSQL connection verified (${dbName} @ ${targetHost} as ${dbUser})`);
    console.log(
      `[✓] Schema migrations checked/applied (${summary.migrations.total} total, ${summary.migrations.applied.length} applied, ${summary.migrations.skipped.length} skipped)`
    );
    console.log(
      `[✓] Default roles and permissions initialized (${summary.rolesEnsured} roles, ${summary.permissionsEnsured} permissions, ${summary.rolePermissionsSeeded} default role grants added)`
    );
    console.log(`[✓] System settings verified (${summary.settingsEnsured} keys, ${tableCount} tables)`);

    if (summary.superAdminStatus === 'disabled') {
      console.log('[SKIP] Super Admin bootstrap is disabled.');
    } else if (summary.superAdminStatus === 'already_completed' || summary.superAdminStatus === 'preserved') {
      console.log(
        `[SKIP] Super Admin already bootstrapped/preserved (${summary.superAdminEmail || 'existing account'}).`
      );
    } else {
      console.log(`[✓] Super Admin bootstrapped (${summary.superAdminEmail}) — one-time setup complete.`);
      console.log('[!] SECURITY NOTICE: Set SUPER_ADMIN_ENABLED=false in .env now to lock one-time bootstrap.');
    }
    console.log('');
  } catch (err: any) {
    const safeDetails = sanitizeDatabaseErrorMessage(err);
    await recordDbManagementAudit(pool, {
      action: 'db:init',
      targetDatabase,
      environment,
      operatorEmail: 'cli-operator@nexora',
      status: 'FAILED',
      details: safeDetails,
    }).catch(() => {});

    console.error('');
    if (err instanceof DbInitializationError) {
      console.error(`[db:init] FAILED STEP       : ${err.context.step}`);
      console.error(`[db:init] TABLE / OPERATION : ${err.context.table} (${err.context.operation})`);
      console.error(
        `[db:init] ROLLBACK STATUS   : ${
          err.context.rolledBack ? 'Rolled back cleanly (no partial changes committed)' : 'No transaction committed'
        }`
      );
      console.error(`[db:init] CAUSE             : ${err.context.cause}`);
      console.error(`[db:init] REQUIRED ACTION   : ${err.context.requiredAction}`);
    } else {
      console.error(`[db:init] FAILED STEP       : ${currentPhase}`);
      console.error(`[db:init] TABLE / OPERATION : ${currentTable}`);
      console.error('[db:init] ROLLBACK STATUS   : No partial bootstrap changes committed');
      console.error(`[db:init] CAUSE             : ${safeDetails}`);
      console.error(`[db:init] REQUIRED ACTION   : ${inferRequiredActionFromDbError(err, currentTable)}`);
    }
    console.error('');
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
    await closeDbPool().catch(() => {});
  }
}

main();

