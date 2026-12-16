#!/usr/bin/env tsx
/**
 * NEXORA ERP — Versioned PostgreSQL Migration Command (`npm run db:update`)
 *
 * Safe update workflow:
 * 1. Connects to PostgreSQL and inspects pending migrations.
 * 2. Displays affected tables, added columns, indexes, constraints, and risk level.
 * 3. Requires explicit confirmation (interactive prompt or `--yes` / `--confirm`).
 * 4. Creates and verifies an encrypted pre-migration backup before executing schema changes.
 * 5. Executes pending migrations transactionally (`nexora_schema_migrations`), never inserting dummy data.
 */

import dotenv from 'dotenv';
dotenv.config();

import readline from 'readline';
import pg from 'pg';
import { runtimeConfig } from '../server/config/runtimeConfig';
import {
  inspectPendingMigrationPlan,
  runPendingMigrationsWithPgPool,
} from '../server/migrations/migrationRunner';
import { recordDbManagementAudit } from '../server/migrations/dbMgmtAudit';
import {
  inferRequiredActionFromDbError,
  sanitizeDatabaseErrorMessage,
  validateDatabaseConfiguration,
} from '../server/migrations/dbSafety';
import { backupSchedulerService } from '../server/security/backupSchedulerService';
import { closeDbPool } from '../server/db';

async function promptConfirmation(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return '';
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const autoConfirm = args.has('--yes') || args.has('--confirm') || args.has('-y');
  const skipBackupFlag = args.has('--skip-backup');

  const databaseUrl = runtimeConfig.databaseUrl || process.env.DATABASE_URL || '';
  const configCheck = validateDatabaseConfiguration(databaseUrl);
  if (!configCheck.valid) {
    console.error(`[db:update] CONFIGURATION ERROR: ${configCheck.error}`);
    console.error('[db:update] Required action: Configure a valid non-system PostgreSQL DATABASE_URL in .env and re-run "npm run db:update".');
    process.exitCode = 1;
    return;
  }

  const targetDatabase = configCheck.targetDatabase;
  const environment = process.env.APP_ENV || process.env.NODE_ENV || 'development';

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 4,
    connectionTimeoutMillis: runtimeConfig.pgConnectionTimeoutMs,
    idleTimeoutMillis: runtimeConfig.pgIdleTimeoutMs,
    statement_timeout: runtimeConfig.pgStatementTimeoutMs,
    ssl: runtimeConfig.pgSsl,
  });

  try {
    console.log('[db:update] Connecting to PostgreSQL...');
    const client = await pool.connect();
    let dbName = targetDatabase;
    let dbUser = 'postgres';
    try {
      const infoRes = await client.query(
        'SELECT current_database() AS db, current_user AS usr, version() AS pg_ver'
      );
      dbName = String(infoRes.rows[0]?.db || targetDatabase);
      dbUser = String(infoRes.rows[0]?.usr || 'postgres');
      console.log(`[db:update] Connected to "${dbName}" as "${dbUser}" (env: ${environment}).`);
    } finally {
      client.release();
    }

    // 1. Inspect & print pending migration plan
    const plan = await inspectPendingMigrationPlan(pool);
    console.log('');
    console.log('=== NEXORA Pending Migration Plan ===');
    console.log(`Registered migrations : ${plan.totalRegistered}`);
    console.log(`Already applied       : ${plan.alreadyAppliedCount}`);
    console.log(`Pending migrations    : ${plan.pending.length}`);
    if (plan.checksumMismatches.length > 0) {
      console.log(`Checksum notices      : ${plan.checksumMismatches.join(', ')}`);
    }

    if (plan.pending.length > 0) {
      console.log('');
      for (const item of plan.pending) {
        console.log(`  - ${item.version}: ${item.name}`);
        if (item.affectedTables.length > 0) {
          console.log(`      Tables      : ${item.affectedTables.join(', ')}`);
        }
        if (item.addedColumns.length > 0) {
          console.log(`      New columns : ${item.addedColumns.join(', ')}`);
        }
        if (item.createdIndexes.length > 0) {
          console.log(`      Indexes     : ${item.createdIndexes.length} index(es)`);
        }
        if (item.constraints.length > 0) {
          console.log(`      Constraints : ${item.constraints.join(', ')}`);
        }
        if (item.hasPotentiallyDestructive) {
          console.log('      [WARNING]   : Contains potentially destructive DDL statement(s)');
        }
      }
      console.log('');

      // 2. Require explicit confirmation
      if (!autoConfirm) {
        const answer = await promptConfirmation(
          `Apply ${plan.pending.length} pending migration(s) to database "${dbName}"? Type 'APPLY' to continue: `
        );
        if (answer.trim().toUpperCase() !== 'APPLY') {
          console.log('[db:update] Cancelled by operator. No schema changes were applied.');
          await recordDbManagementAudit(pool, {
            action: 'db:update',
            targetDatabase: dbName,
            environment,
            operatorEmail: 'cli-operator@nexora',
            status: 'ABORTED',
            details: 'Operator declined interactive confirmation prompt.',
          });
          return;
        }
      }

      // 3. Create & verify pre-migration encrypted backup before applying DDL changes
      let backupUid: string | null = null;
      if (!skipBackupFlag) {
        const schemaCheckRes = await pool.query(
          `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
        );
        const publicTables = (schemaCheckRes.rows || [])
          .map((r: any) => String(r.tablename || '').toLowerCase())
          .filter(Boolean);
        const existingAppTables = publicTables.filter((t) => t !== 'nexora_schema_migrations');
        const hasBackupHistoryTable = publicTables.includes('backup_execution_history');

        if (existingAppTables.length === 0) {
          console.log('[db:update] Empty public schema (0 existing application tables); skipping pre-migration dump and proceeding with initialization migrations.');
        } else if (!hasBackupHistoryTable) {
          console.log(
            `[db:update] Detected ${existingAppTables.length} existing table(s) without backup_execution_history; creating standalone verified encrypted pg_dump...`
          );
          try {
            const standalone = await backupSchedulerService.createStandalonePreMigrationBackup(
              `Pre-migration standalone safety backup before applying ${plan.pending.map((p) => p.version).join(', ')}`
            );
            backupUid = standalone.backupUid;
            if (!standalone.verified) {
              throw new Error(`Standalone backup ${standalone.backupUid} failed verification.`);
            }
            console.log(`[db:update] Standalone safety backup verified: ${standalone.backupUid} (${standalone.fileSizeBytes} bytes)`);
          } catch (bkpErr: any) {
            const safeErr = sanitizeDatabaseErrorMessage(bkpErr);
            console.error(`[db:update] ABORTED: Pre-migration standalone backup failed: ${safeErr}`);
            await recordDbManagementAudit(pool, {
              action: 'db:update',
              targetDatabase: dbName,
              environment,
              operatorEmail: 'cli-operator@nexora',
              backupUid,
              status: 'ABORTED',
              details: `Pre-migration standalone backup failed: ${safeErr}`,
            });
            process.exitCode = 1;
            return;
          }
        } else {
          console.log('[db:update] Creating & verifying pre-migration safety backup...');
          try {
            const bkp = await backupSchedulerService.runManualBackup(
              {
                executionType: 'cli',
                notes: `Pre-migration safety backup before applying ${plan.pending.map((p) => p.version).join(', ')}`,
              },
              { id: null, email: 'db:update-cli' }
            );
            backupUid = bkp.backup_uid;
            if (bkp.verification_status !== 'verified') {
              throw new Error(`Backup ${bkp.backup_uid} failed verification (${bkp.verification_status}).`);
            }
            console.log(`[db:update] Safety backup verified: ${bkp.backup_uid}`);
          } catch (bkpErr: any) {
            const safeErr = sanitizeDatabaseErrorMessage(bkpErr);
            console.error(`[db:update] ABORTED: Pre-migration backup failed: ${safeErr}`);
            await recordDbManagementAudit(pool, {
              action: 'db:update',
              targetDatabase: dbName,
              environment,
              operatorEmail: 'cli-operator@nexora',
              backupUid,
              status: 'ABORTED',
              details: `Pre-migration backup failed: ${safeErr}`,
            });
            process.exitCode = 1;
            return;
          }
        }
      }

      // 4. Execute transactional pending migrations
      console.log('[db:update] Applying pending migrations inside transactions...');
      const summary = await runPendingMigrationsWithPgPool(pool);

      console.log('');
      console.log('=== NEXORA PostgreSQL Migration Summary ===');
      console.log(`Total migrations registered : ${summary.total}`);
      console.log(`Newly applied               : ${summary.applied.length}`);
      console.log(`Already applied (skipped)   : ${summary.skipped.length}`);
      if (summary.reconciledColumns && summary.reconciledColumns.length > 0) {
        console.log(`Schema drift reconciled     : ${summary.reconciledColumns.length} column(s)`);
      }
      console.log(`Final status                : ${summary.success ? 'SUCCESS' : 'FAILED'}`);

      await recordDbManagementAudit(pool, {
        action: 'db:update',
        targetDatabase: dbName,
        environment,
        operatorEmail: 'cli-operator@nexora',
        backupUid,
        status: summary.success ? 'SUCCEEDED' : 'FAILED',
        details: summary.success
          ? `Applied ${summary.applied.length} migration(s): ${summary.applied.map((a) => a.version).join(', ')}`
          : `Failed at ${summary.failed?.version}: ${sanitizeDatabaseErrorMessage(summary.failed?.error || 'Unknown error')}`,
      });

      if (!summary.success && summary.failed) {
        const safeErr = sanitizeDatabaseErrorMessage(summary.failed.error || 'Unknown error');
        console.error(`[db:update] FAILED MIGRATION  : ${summary.failed.version} (${summary.failed.name})`);
        console.error('[db:update] ROLLBACK STATUS   : Failed migration transaction rolled back cleanly');
        console.error(`[db:update] CAUSE             : ${safeErr}`);
        console.error(
          `[db:update] REQUIRED ACTION   : ${inferRequiredActionFromDbError({ message: safeErr }, summary.failed.version)}`
        );
        process.exitCode = 1;
        return;
      }
    } else {
      console.log('[db:update] Schema is already up to date. Verifying critical columns...');
      const summary = await runPendingMigrationsWithPgPool(pool);
      if (!summary.success) {
        const safeErr = sanitizeDatabaseErrorMessage(summary.failed?.error || 'Unknown error');
        console.error(`[db:update] Verification failed (rolled back): ${safeErr}`);
        process.exitCode = 1;
        return;
      }
      if (summary.reconciledColumns && summary.reconciledColumns.length > 0) {
        console.log(`[db:update] Reconciled critical columns: ${summary.reconciledColumns.join(', ')}`);
      }
      console.log('Final status                : SUCCESS (No pending migrations)');
    }

    const tablesRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public'`
    );
    console.log(`Public PostgreSQL tables    : ${tablesRes.rows[0]?.cnt ?? 0}`);
  } catch (err: any) {
    const safeErr = sanitizeDatabaseErrorMessage(err);
    console.error(`[db:update] ERROR: ${safeErr}`);
    console.error(`[db:update] REQUIRED ACTION: ${inferRequiredActionFromDbError(err, 'migration_runner')}`);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
    await closeDbPool().catch(() => {});
  }
}

main();
