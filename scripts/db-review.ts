#!/usr/bin/env tsx
/**
 * NEXORA ERP — Read-Only PostgreSQL Database Review & Diagnostics (`npm run db:review`)
 *
 * Inspects PostgreSQL connectivity, tables, columns, foreign keys, constraints,
 * indexes, applied migration history, and bootstrap state without mutating any data.
 */

import dotenv from 'dotenv';
dotenv.config();

import pg from 'pg';
import { runtimeConfig } from '../server/config/runtimeConfig';
import { runDatabaseDiagnostics } from '../server/migrations/dbDiagnostics';
import { sanitizeDatabaseErrorMessage, validateDatabaseConfiguration } from '../server/migrations/dbSafety';

async function main() {
  const jsonMode = process.argv.includes('--json');
  const databaseUrl = runtimeConfig.databaseUrl || process.env.DATABASE_URL || '';
  const configCheck = validateDatabaseConfiguration(databaseUrl);
  if (!configCheck.valid) {
    console.error(`[db:review] CONFIGURATION ERROR: ${configCheck.error}`);
    process.exitCode = 1;
    return;
  }

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 3,
    connectionTimeoutMillis: runtimeConfig.pgConnectionTimeoutMs,
    idleTimeoutMillis: runtimeConfig.pgIdleTimeoutMs,
    statement_timeout: runtimeConfig.pgStatementTimeoutMs,
    ssl: runtimeConfig.pgSsl,
  });

  try {
    const report = await runDatabaseDiagnostics(pool);

    if (jsonMode) {
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.healthy ? 0 : 1;
      return;
    }

    console.log('');
    console.log('=== NEXORA DATABASE REVIEW & DIAGNOSTICS (READ-ONLY) ===');
    console.log(`Checked at            : ${report.checkedAt}`);
    console.log(`Target database       : ${report.databaseName} (user: ${report.databaseUser})`);
    console.log(`PostgreSQL version    : ${report.postgresVersion.split(',')[0]}`);
    console.log('');
    console.log('--- Migration History ---');
    console.log(`Registered migrations : ${report.migrations.registeredCount}`);
    console.log(`Applied migrations    : ${report.migrations.appliedCount}`);
    console.log(`Pending migrations    : ${report.migrations.pendingVersions.length > 0 ? report.migrations.pendingVersions.join(', ') : 'None'}`);
    console.log(`Checksum mismatches   : ${report.migrations.checksumMismatches.length > 0 ? report.migrations.checksumMismatches.join(', ') : 'None'}`);
    console.log(`Orphan versions       : ${report.migrations.orphanAppliedVersions.length > 0 ? report.migrations.orphanAppliedVersions.join(', ') : 'None'}`);
    console.log('');
    console.log('--- Tables & Critical Columns ---');
    console.log(`Expected tables       : ${report.tables.expectedCount}`);
    console.log(`Actual public tables  : ${report.tables.actualCount}`);
    console.log(`Missing tables        : ${report.tables.missingTables.length > 0 ? report.tables.missingTables.join(', ') : 'None'}`);
    console.log(`Missing critical cols : ${report.columns.missingCriticalColumns.length > 0 ? report.columns.missingCriticalColumns.join(', ') : 'None'}`);
    console.log('');
    console.log('--- Constraints & Indexes ---');
    console.log(
      `Constraints           : ${report.constraints.primaryKeysCount} PK, ${report.constraints.foreignKeysCount} FK, ${report.constraints.uniqueConstraintsCount} UNIQUE, ${report.constraints.checkConstraintsCount} CHECK`
    );
    console.log(`Total public indexes  : ${report.indexes.totalIndexes}`);
    console.log(`Missing indexes       : ${report.indexes.missingExpectedIndexes.length > 0 ? report.indexes.missingExpectedIndexes.join(', ') : 'None'}`);
    console.log(
      `Duplicate index defs  : ${report.indexes.duplicateIndexDefinitions.length > 0 ? report.indexes.duplicateIndexDefinitions.map((d) => `${d.table}: ${d.indexes.join('/')}`).join('; ') : 'None'}`
    );
    console.log('');
    console.log('--- One-Time Bootstrap Status ---');
    console.log(`Super Admin accounts  : ${report.bootstrapState.superAdminCount}`);
    console.log(`Bootstrap state       : ${report.bootstrapState.bootstrapStatus}`);
    console.log('');
    console.log(`Overall Health        : ${report.healthy ? 'HEALTHY' : 'ATTENTION REQUIRED'}`);

    if (report.remediationPlan.length > 0) {
      console.log('');
      console.log('--- Proposed Remediation Actions (No data modified) ---');
      report.remediationPlan.forEach((step, idx) => {
        console.log(`  ${idx + 1}. ${step}`);
      });
    }
    console.log('');
    process.exitCode = report.healthy ? 0 : 1;
  } catch (err: any) {
    console.error('[db:review] ERROR:', sanitizeDatabaseErrorMessage(err));
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
  }
}

main();
