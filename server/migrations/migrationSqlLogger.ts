/**
 * NEXORA ERP — Detailed PostgreSQL Migration SQL Logger
 *
 * Inspects and logs every SQL operation executed during database migrations
 * (`npm run db:update`, `npm run db:init`) with:
 * - Precision timestamps
 * - Parsed database action labels (CREATE TABLE, ALTER TABLE, ADD/MODIFY/DROP COLUMN,
 *   CREATE/DROP INDEX, ADD/DROP CONSTRAINT & FOREIGN KEY, UPDATE, DELETE, INSERT,
 *   DROP TABLE, TRUNCATE, CREATE/DROP TRIGGER, CREATE FUNCTION)
 * - Affected table names
 * - Complete SQL query prior to execution
 * - Highlighted success (duration + row count) and error/rollback status
 *
 * Strictly read-only instrumentation: never modifies SQL statements, schema,
 * or transaction behavior.
 */

import { runtimeConfig } from '../config/runtimeConfig';
import { sanitizeDatabaseErrorMessage } from './dbSafety';

export interface MigrationSqlLogger {
  info: (msg: string) => void;
  error: (msg: string) => void;
}

export interface ParsedSqlOperation {
  action: string;
  target: string;
  tables: string[];
  details: string[];
}

export interface MigrationQueryExecutor {
  query: (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
}

export interface ExecuteLoggedSqlOptions {
  migrationVersion?: string;
  maskParams?: boolean;
  suppressLogs?: boolean;
  skipNonEmptyCheck?: boolean;
}

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

function supportsColor(): boolean {
  return Boolean(typeof process !== 'undefined' && process.stdout?.isTTY && !process.env.NO_COLOR);
}

function colorize(text: string, ...codes: string[]): string {
  if (!supportsColor() || codes.length === 0) return text;
  return `${codes.join('')}${text}${ANSI.reset}`;
}

export function formatSqlLogTimestamp(date: Date = new Date()): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}.${pad3(date.getMilliseconds())}`;
}

export function isMigrationSqlLoggingEnabled(): boolean {
  return runtimeConfig.dbMigrationSqlLogging !== false;
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n\r]*/g, ' ');
}

function cleanIdent(raw: string | undefined): string {
  return String(raw || '')
    .replace(/"/g, '')
    .trim();
}

function splitSqlClauses(sql: string): string[] {
  // Unescape doubled single quotes so EXECUTE '...' bodies inside DO $$ blocks parse cleanly
  const normalized = stripSqlComments(sql).replace(/''/g, "'");
  return normalized
    .split(';')
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Extracts structured SQL actions, affected tables, and column/index/FK details
 * from standalone statements as well as multi-statement PL/pgSQL DO $$ blocks.
 */
export function describeSqlOperations(sql: string): {
  operations: ParsedSqlOperation[];
  affectedTables: string[];
} {
  const trimmed = sql.trim();
  const upperExact = trimmed.toUpperCase();
  if (upperExact === 'BEGIN' || upperExact === 'COMMIT' || upperExact === 'ROLLBACK') {
    return {
      operations: [
        {
          action: `${upperExact} TRANSACTION`,
          target: 'transaction',
          tables: [],
          details: [],
        },
      ],
      affectedTables: [],
    };
  }

  const operations: ParsedSqlOperation[] = [];
  const affectedTableSet = new Set<string>();
  const addTable = (tbl: string) => {
    const t = cleanIdent(tbl);
    if (t && !t.startsWith('(') && t.toLowerCase() !== 'pg_indexes' && t.toLowerCase() !== 'information_schema.columns') {
      affectedTableSet.add(t);
    }
    return t;
  };

  const clauses = splitSqlClauses(trimmed);
  for (const clause of clauses) {
    // 1. CREATE TABLE
    for (const m of clause.matchAll(
      /\bCREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)/gi
    )) {
      const table = addTable(m[1]);
      const details: string[] = [];

      // Inline column foreign keys: `<col> <type> ... REFERENCES <ref_table>(<ref_col>)`
      for (const fk of clause.matchAll(
        /\b([a-z0-9_"]+)\s+(?:[a-z0-9_\[\]\s]|\([^)]*\))+?\bREFERENCES\s+([a-z0-9_."]+)(?:\s*\(([^)]+)\))?/gi
      )) {
        const col = cleanIdent(fk[1]);
        if (!col || /^(key|foreign|constraint|references)$/i.test(col)) continue;
        const refTbl = cleanIdent(fk[2]);
        const refCol = cleanIdent(fk[3] || 'id');
        if (refTbl) {
          details.push(`FOREIGN KEY: ${table}.${col} -> ${refTbl}(${refCol})`);
        }
      }

      // Table-level foreign keys: `FOREIGN KEY (<cols>) REFERENCES <ref_table>(<ref_cols>)`
      for (const fk of clause.matchAll(
        /\bFOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([a-z0-9_."]+)(?:\s*\(([^)]+)\))?/gi
      )) {
        const cols = cleanIdent(fk[1]);
        const refTbl = cleanIdent(fk[2]);
        const refCols = cleanIdent(fk[3] || 'id');
        details.push(`FOREIGN KEY: ${table}(${cols}) -> ${refTbl}(${refCols})`);
      }

      operations.push({
        action: 'CREATE TABLE',
        target: table,
        tables: [table],
        details,
      });
    }

    // 2. DROP TABLE
    for (const m of clause.matchAll(/\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-z0-9_."]+)/gi)) {
      const table = addTable(m[1]);
      operations.push({
        action: 'DROP TABLE',
        target: table,
        tables: [table],
        details: [],
      });
    }

    // 3. TRUNCATE TABLE
    for (const m of clause.matchAll(/\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?([a-z0-9_."]+)/gi)) {
      const table = addTable(m[1]);
      operations.push({
        action: 'TRUNCATE TABLE',
        target: table,
        tables: [table],
        details: [],
      });
    }

    // 4. ALTER TABLE (column additions/modifications/deletions, constraint & FK ops)
    for (const m of clause.matchAll(
      /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-z0-9_."]+)\s+([\s\S]+)$/gi
    )) {
      const table = addTable(m[1]);
      const rest = (m[2] || '').replace(/\s+(?:EXCEPTION|END)\b[\s\S]*$/i, '');
      const details: string[] = [];

      // ADD COLUMN
      for (const ac of rest.matchAll(
        /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?!CONSTRAINT\b|PRIMARY\b|UNIQUE\b|FOREIGN\b|CHECK\b)([a-z0-9_"]+)\s+([a-z0-9_]+(?:\([^)]*\))?(?:\[\])?)/gi
      )) {
        const col = cleanIdent(ac[1]);
        const colType = ac[2].trim();
        details.push(`ADD COLUMN: ${table}.${col} (${colType})`);
      }

      // ADD COLUMN ... REFERENCES <ref_table>
      for (const fk of rest.matchAll(
        /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?!CONSTRAINT\b)([a-z0-9_"]+)\s+[^,]*?\bREFERENCES\s+([a-z0-9_."]+)(?:\s*\(([^)]+)\))?/gi
      )) {
        const col = cleanIdent(fk[1]);
        const refTbl = cleanIdent(fk[2]);
        const refCol = cleanIdent(fk[3] || 'id');
        details.push(`ADD FOREIGN KEY: ${table}.${col} -> ${refTbl}(${refCol})`);
      }

      // ALTER / MODIFY COLUMN
      for (const mc of rest.matchAll(
        /\bALTER\s+(?:COLUMN\s+)?([a-z0-9_"]+)\s+(TYPE\s+[a-z0-9_."]+(?:\s*\([^)]*\))?(?:\[\])?|SET\s+DEFAULT\s+[^,]+|DROP\s+DEFAULT|SET\s+NOT\s+NULL|DROP\s+NOT\s+NULL)/gi
      )) {
        const col = cleanIdent(mc[1]);
        const change = mc[2].trim();
        details.push(`MODIFY COLUMN: ${table}.${col} (${change})`);
      }

      // RENAME COLUMN
      for (const rc of rest.matchAll(
        /\bRENAME\s+(?:COLUMN\s+)?([a-z0-9_"]+)\s+TO\s+([a-z0-9_"]+)/gi
      )) {
        details.push(`MODIFY COLUMN: ${table}.${cleanIdent(rc[1])} RENAME TO ${cleanIdent(rc[2])}`);
      }

      // DROP COLUMN
      for (const dc of rest.matchAll(
        /\bDROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(?!CONSTRAINT\b|DEFAULT\b)([a-z0-9_"]+)/gi
      )) {
        const col = cleanIdent(dc[1]);
        details.push(`DROP COLUMN: ${table}.${col}`);
      }

      // ADD FOREIGN KEY constraint
      for (const afk of rest.matchAll(
        /\bADD\s+(?:CONSTRAINT\s+([a-z0-9_"]+)\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([a-z0-9_."]+)(?:\s*\(([^)]+)\))?/gi
      )) {
        const conName = cleanIdent(afk[1] || 'unnamed_fk');
        const cols = cleanIdent(afk[2]);
        const refTbl = cleanIdent(afk[3]);
        const refCols = cleanIdent(afk[4] || 'id');
        details.push(`ADD FOREIGN KEY: ${table}(${cols}) -> ${refTbl}(${refCols}) [${conName}]`);
      }

      // ADD CHECK / UNIQUE / PRIMARY KEY constraint
      for (const acn of rest.matchAll(
        /\bADD\s+CONSTRAINT\s+([a-z0-9_"]+)\s+(CHECK|UNIQUE|PRIMARY\s+KEY)/gi
      )) {
        details.push(`ADD CONSTRAINT (${acn[2].toUpperCase()}): ${table}.${cleanIdent(acn[1])}`);
      }

      // DROP CONSTRAINT
      for (const dcn of rest.matchAll(
        /\bDROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?([a-z0-9_%."]+)/gi
      )) {
        details.push(`DROP CONSTRAINT: ${table}.${cleanIdent(dcn[1])}`);
      }

      operations.push({
        action: 'ALTER TABLE',
        target: table,
        tables: [table],
        details,
      });
    }

    // 5. CREATE [UNIQUE] INDEX
    for (const m of clause.matchAll(
      /\bCREATE\s+(UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."]+)\s+ON\s+([a-z0-9_."]+)/gi
    )) {
      const isUnique = Boolean(m[1]);
      const indexName = cleanIdent(m[2]);
      const table = addTable(m[3]);
      operations.push({
        action: isUnique ? 'CREATE UNIQUE INDEX' : 'CREATE INDEX',
        target: `${indexName} ON ${table}`,
        tables: [table],
        details: [],
      });
    }

    // 6. DROP INDEX
    for (const m of clause.matchAll(
      /\bDROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?([a-z0-9_%."]+)/gi
    )) {
      const indexName = cleanIdent(m[1]);
      const referencedTables: string[] = [];
      if (indexName.includes('%')) {
        for (const tv of trimmed.matchAll(/\('([a-z0-9_]+)'\s*,\s*'([a-z0-9_]+)'\)/gi)) {
          addTable(tv[1]);
          referencedTables.push(tv[1]);
        }
      }
      operations.push({
        action: 'DROP INDEX',
        target: referencedTables.length > 0 ? `conditional (${Array.from(new Set(referencedTables)).join(', ')})` : indexName,
        tables: Array.from(new Set(referencedTables)),
        details: [],
      });
    }

    // 7. UPDATE TABLE (skip PostgreSQL ON CONFLICT DO UPDATE SET)
    if (!/\bON\s+CONFLICT\b[\s\S]*\bDO\s+UPDATE\s+SET\b/i.test(clause)) {
      for (const m of clause.matchAll(
        /\bUPDATE\s+(?:ONLY\s+)?([a-z0-9_."]+)\s+(?:(?:AS\s+)?[a-z0-9_]+\s+)?SET\b/gi
      )) {
        const table = addTable(m[1]);
        operations.push({
          action: 'UPDATE TABLE',
          target: table,
          tables: [table],
          details: [],
        });
      }
    }

    // 8. DELETE FROM
    for (const m of clause.matchAll(/\bDELETE\s+FROM\s+(?:ONLY\s+)?([a-z0-9_."]+)/gi)) {
      const table = addTable(m[1]);
      operations.push({
        action: 'DELETE FROM',
        target: table,
        tables: [table],
        details: [],
      });
    }

    // 9. INSERT INTO
    for (const m of clause.matchAll(/\bINSERT\s+INTO\s+([a-z0-9_."]+)/gi)) {
      const table = addTable(m[1]);
      operations.push({
        action: 'INSERT INTO',
        target: table,
        tables: [table],
        details: [],
      });
    }

    // 10. CREATE FUNCTION / TRIGGER / DROP TRIGGER
    for (const m of clause.matchAll(
      /\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z0-9_."]+)/gi
    )) {
      operations.push({
        action: 'CREATE FUNCTION',
        target: cleanIdent(m[1]),
        tables: [],
        details: [],
      });
    }

    for (const m of clause.matchAll(
      /\bDROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?([a-z0-9_."]+)\s+ON\s+([a-z0-9_."]+)/gi
    )) {
      const trig = cleanIdent(m[1]);
      const table = addTable(m[2]);
      operations.push({
        action: 'DROP TRIGGER',
        target: `${trig} ON ${table}`,
        tables: [table],
        details: [],
      });
    }

    for (const m of clause.matchAll(
      /\bCREATE\s+TRIGGER\s+([a-z0-9_."]+)\s+[\s\S]*?\bON\s+([a-z0-9_."]+)/gi
    )) {
      const trig = cleanIdent(m[1]);
      const table = addTable(m[2]);
      operations.push({
        action: 'CREATE TRIGGER',
        target: `${trig} ON ${table}`,
        tables: [table],
        details: [],
      });
    }
  }

  // Fallback for PL/pgSQL DO blocks that inspect metadata or run dynamic SQL
  if (operations.length === 0 && /^DO\s*\$\$/i.test(trimmed)) {
    const tablesInPlpgsql = Array.from(
      trimmed.matchAll(/table_name\s*=\s*'([a-z0-9_]+)'|\('([a-z0-9_]+)'\s*,/gi)
    )
      .map((m) => m[1] || m[2])
      .filter(Boolean);
    for (const t of tablesInPlpgsql) addTable(t);
    operations.push({
      action: 'PL/PGSQL BLOCK',
      target: tablesInPlpgsql.length > 0 ? tablesInPlpgsql.join(', ') : 'public schema',
      tables: tablesInPlpgsql,
      details: [],
    });
  }

  // Deduplicate identical consecutive action+target pairs inside compound blocks
  const deduped: ParsedSqlOperation[] = [];
  const seenKey = new Set<string>();
  for (const op of operations) {
    const key = `${op.action}::${op.target}::${op.details.join('|')}`;
    if (!seenKey.has(key)) {
      seenKey.add(key);
      deduped.push(op);
    }
  }

  return {
    operations: deduped,
    affectedTables: Array.from(affectedTableSet),
  };
}

export function logMigrationEvent(
  logger: MigrationSqlLogger,
  level: 'info' | 'success' | 'error' | 'warn',
  message: string
): void {
  const ts = `[${formatSqlLogTimestamp()}]`;
  if (level === 'error') {
    logger.error(`${colorize(ts, ANSI.dim)} ${colorize(`[ERROR] ${message}`, ANSI.red, ANSI.bold)}`);
    return;
  }
  if (level === 'success') {
    logger.info(`${colorize(ts, ANSI.dim)} ${colorize(`[SUCCESS] ${message}`, ANSI.green, ANSI.bold)}`);
    return;
  }
  if (level === 'warn') {
    logger.info(`${colorize(ts, ANSI.dim)} ${colorize(`[WARN] ${message}`, ANSI.yellow, ANSI.bold)}`);
    return;
  }
  logger.info(`${colorize(ts, ANSI.dim)} ${message}`);
}

/**
 * Logs every SQL statement in full (operations, affected tables, complete SQL text)
 * right before executing it, then highlights success (duration + row count) or error.
 */
export async function executeLoggedMigrationQuery(
  executor: MigrationQueryExecutor,
  sql: string,
  params: any[] | undefined,
  logger: MigrationSqlLogger,
  options: ExecuteLoggedSqlOptions = {}
): Promise<{ rows: any[]; rowCount?: number | null }> {
  const shouldLog = !options.suppressLogs && isMigrationSqlLoggingEnabled();
  const trimmedSql = sql.trim();
  const parsed = shouldLog ? describeSqlOperations(trimmedSql) : { operations: [], affectedTables: [] };
  const tableLabel =
    parsed.affectedTables.length > 0 ? parsed.affectedTables.join(', ') : 'database/session';

  if (shouldLog) {
    const tsPrefix = `[${formatSqlLogTimestamp()}]`;
    if (parsed.operations.length > 0) {
      for (const op of parsed.operations) {
        const isDestructive = /^(DROP\s|DELETE\s|TRUNCATE\s)/i.test(op.action);
        const label = `${op.action}: ${op.target}`;
        logger.info(
          `${colorize(tsPrefix, ANSI.dim)} ${colorize(
            label,
            isDestructive ? ANSI.yellow : ANSI.cyan,
            ANSI.bold
          )}`
        );
        for (const detail of op.details) {
          logger.info(`${colorize(tsPrefix, ANSI.dim)}   -> ${detail}`);
        }
      }
    } else {
      logger.info(`${colorize(tsPrefix, ANSI.dim)} SQL STATEMENT`);
    }

    logger.info(`${colorize(tsPrefix, ANSI.dim)} AFFECTED TABLE(S): ${tableLabel}`);
    logger.info(`${colorize(tsPrefix, ANSI.dim)} COMPLETE SQL:\n${trimmedSql}`);
    if (params && params.length > 0) {
      if (options.maskParams) {
        logger.info(`${colorize(tsPrefix, ANSI.dim)} SQL PARAMS: [${params.length} param(s) masked for security]`);
      } else {
        logger.info(`${colorize(tsPrefix, ANSI.dim)} SQL PARAMS: ${JSON.stringify(params)}`);
      }
    }
  }

  const startedAt = Date.now();
  try {
    const result = await executor.query(trimmedSql, params);
    const elapsedMs = Date.now() - startedAt;
    if (shouldLog) {
      const rowInfo =
        typeof result?.rowCount === 'number'
          ? `, rows affected: ${result.rowCount}`
          : Array.isArray(result?.rows) && result.rows.length > 0
            ? `, rows returned: ${result.rows.length}`
            : '';
      logMigrationEvent(
        logger,
        'success',
        `SQL OK (${elapsedMs}ms, table(s): ${tableLabel}${rowInfo})`
      );
    }
    return result;
  } catch (err: any) {
    const elapsedMs = Date.now() - startedAt;
    if (shouldLog) {
      const safeErr = sanitizeDatabaseErrorMessage(err);
      logMigrationEvent(
        logger,
        'error',
        `SQL FAILED (${elapsedMs}ms, table(s): ${tableLabel}): ${safeErr}`
      );
    }
    throw err;
  }
}
