import fs from 'fs';
import path from 'path';
import { sanitizeDatabaseErrorMessage } from './dbSafety';

export interface DbManagementLogEntry {
  action: 'db:init' | 'db:update' | 'db:review' | 'db:delete';
  targetDatabase: string;
  environment: string;
  operatorEmail: string;
  backupUid?: string | null;
  status: 'SUCCEEDED' | 'ABORTED' | 'FAILED';
  details: string;
  executedAt?: string;
}

export function appendDbManagementFileLog(entry: DbManagementLogEntry): string {
  const logsDir = path.resolve(process.cwd(), process.env.LOGS_DIR || './private_logs');
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true, mode: 0o700 });
  }
  const logFile = path.join(logsDir, 'db-management.log');
  const safeDetails = sanitizeDatabaseErrorMessage(entry.details);
  const record = {
    executed_at: entry.executedAt || new Date().toISOString(),
    action: entry.action,
    target_database: entry.targetDatabase,
    environment: entry.environment,
    operator_email: entry.operatorEmail,
    backup_uid: entry.backupUid || null,
    status: entry.status,
    details: safeDetails,
  };
  fs.appendFileSync(logFile, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 });
  return logFile;
}

export async function recordDbManagementAudit(
  pool: { query: (sql: string, params?: any[]) => Promise<any> } | null,
  entry: DbManagementLogEntry
): Promise<string> {
  const filePath = appendDbManagementFileLog(entry);
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO database_management_logs (
           action, target_database, environment, operator_email, backup_uid, status, details, executed_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
        [
          entry.action,
          entry.targetDatabase,
          entry.environment,
          entry.operatorEmail,
          entry.backupUid || null,
          entry.status,
          entry.details,
        ]
      );
    } catch {
      // Table may not exist yet or may have just been removed during db:delete; file log remains authoritative
    }
  }
  return filePath;
}
