/**
 * NEXORA ERP — Database Configuration Validation, Credential Redaction & Structured Error Diagnostics
 *
 * Shared security-first helpers used across `db:init`, `db:update`, `db:review`, and `db:delete`.
 */

export interface DatabaseConfigValidationResult {
  valid: boolean;
  targetDatabase: string;
  targetHost: string;
  error?: string;
}

const FORBIDDEN_SYSTEM_DATABASES = new Set(['postgres', 'template0', 'template1']);

/**
 * Redacts PostgreSQL connection strings, passwords, tokens, and sensitive env values
 * from any diagnostic or audit string before logging or throwing.
 */
export function sanitizeDatabaseErrorMessage(input: unknown): string {
  let text = input instanceof Error ? input.message : String(input ?? 'Unknown database error');

  // Redact any embedded credentials in postgres/http URIs: scheme://user:pass@host -> scheme://***:***@host
  text = text.replace(
    /((?:postgres(?:ql)?|https?):\/\/)([^:\s/@]+):([^@\s]+)@/gi,
    '$1***:***@'
  );

  // Redact key=value password/secret/token patterns
  text = text.replace(
    /\b(password|passwd|pwd|secret|token|auth_token|api_key|encryption_key)\s*([=:])\s*(['"]?)[^\s,'";)]+\3/gi,
    '$1$2[REDACTED]'
  );

  // Redact exact runtime secrets if they happen to appear in an error string
  const sensitiveValues = [
    process.env.SUPER_ADMIN_PASSWORD,
    process.env.NEXORA_PROD_DELETE_AUTH,
    process.env.NEXORA_PROD_INIT_AUTH,
    process.env.NEXORA_DELETE_AUTH_TOKEN,
    process.env.NEXORA_DELETE_ADMIN_PASSWORD,
    process.env.JWT_ACCESS_SECRET,
    process.env.BACKUP_ENCRYPTION_KEY,
    process.env.AUDIT_SIGNING_KEY,
  ];
  for (const secret of sensitiveValues) {
    if (secret && secret.length >= 4) {
      text = text.split(secret).join('[REDACTED]');
    }
  }

  return text;
}

/**
 * Validates DATABASE_URL structure and rejects empty, malformed, or system database targets
 * before opening a PostgreSQL pool. Never includes credentials in returned fields.
 */
export function validateDatabaseConfiguration(databaseUrl: string): DatabaseConfigValidationResult {
  const raw = String(databaseUrl || '').trim();
  if (!raw) {
    return {
      valid: false,
      targetDatabase: '',
      targetHost: '',
      error: 'DATABASE_URL is not configured in the environment.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      valid: false,
      targetDatabase: '',
      targetHost: '',
      error: 'DATABASE_URL is not a valid PostgreSQL connection URL.',
    };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
    return {
      valid: false,
      targetDatabase: '',
      targetHost: '',
      error: `Unsupported database protocol "${parsed.protocol}". PostgreSQL (postgres:// or postgresql://) is required.`,
    };
  }

  const hostname = parsed.hostname.trim();
  if (!hostname) {
    return {
      valid: false,
      targetDatabase: '',
      targetHost: '',
      error: 'DATABASE_URL must specify a valid PostgreSQL hostname.',
    };
  }

  const targetHost = `${hostname}${parsed.port ? `:${parsed.port}` : ''}`;
  const targetDatabase = parsed.pathname.replace(/^\/+/, '').trim();

  if (!targetDatabase) {
    return {
      valid: false,
      targetDatabase: '',
      targetHost,
      error: 'DATABASE_URL must include an explicit target database name (e.g. /nexora).',
    };
  }

  if (FORBIDDEN_SYSTEM_DATABASES.has(targetDatabase.toLowerCase())) {
    return {
      valid: false,
      targetDatabase,
      targetHost,
      error: `Refusing to run schema initialization or updates against PostgreSQL system database "${targetDatabase}".`,
    };
  }

  return {
    valid: true,
    targetDatabase,
    targetHost,
  };
}

export interface DbOperationFailureContext {
  step: string;
  table: string;
  operation: string;
  rolledBack: boolean;
  requiredAction: string;
  cause: string;
}

export class DbInitializationError extends Error {
  public readonly context: DbOperationFailureContext;

  constructor(context: DbOperationFailureContext) {
    const safeCause = sanitizeDatabaseErrorMessage(context.cause);
    const rollbackText = context.rolledBack
      ? 'Transaction rolled back cleanly; no partial changes were committed.'
      : 'No schema/bootstrap transaction was committed.';
    super(
      `[Step: ${context.step}] [Table/Op: ${context.table} -> ${context.operation}] ${safeCause} | Rollback: ${rollbackText} | Action required: ${context.requiredAction}`
    );
    this.name = 'DbInitializationError';
    this.context = { ...context, cause: safeCause };
  }
}

export function inferRequiredActionFromDbError(err: any, table: string): string {
  const code = String(err?.code || '');
  const safeMsg = sanitizeDatabaseErrorMessage(err?.message || '').toLowerCase();

  if (code === '42703' || (safeMsg.includes('column') && safeMsg.includes('does not exist'))) {
    return `Schema drift detected on "${table}". Run "npm run db:update -- --yes" (or "npm run db:review" first) to reconcile missing columns, then re-run "npm run db:init".`;
  }
  if (code === '42P01' || (safeMsg.includes('relation') && safeMsg.includes('does not exist'))) {
    return `Required table "${table}" is missing. Run "npm run db:update -- --yes" to apply pending schema migrations, then re-run "npm run db:init".`;
  }
  if (code === '23502' || safeMsg.includes('null value in column')) {
    return `Legacy NOT NULL constraint conflict on "${table}". Run "npm run db:update -- --yes" to execute migration 014 schema reconciliation without altering data.`;
  }
  if (code === '23505' || safeMsg.includes('duplicate key')) {
    return `Unique constraint conflict on "${table}". Inspect duplicate records with "npm run db:review" before retrying.`;
  }
  if (code === '42501' || safeMsg.includes('permission denied')) {
    return 'Verify the PostgreSQL user configured in DATABASE_URL has DDL and table write privileges on the target public schema.';
  }
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ETIMEDOUT' || safeMsg.includes('connect')) {
    return 'Verify the PostgreSQL server is running, reachable at the configured host/port, and DATABASE_URL settings are valid.';
  }
  if (safeMsg.includes('super_admin') || safeMsg.includes('password policy')) {
    return 'Verify SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD in .env meet policy requirements (or set SUPER_ADMIN_ENABLED=false), then re-run "npm run db:init".';
  }
  return 'Inspect the database state using "npm run db:review", resolve the reported schema/connectivity issue, and retry.';
}
