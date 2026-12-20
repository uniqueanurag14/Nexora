/**
 * NEXORA ERP — Operation-Based Employee Performance, Quality,
 * Group Production Readiness, Forecasting, Bottlenecks & Rewards API Router
 *
 * Strict Architecture Guarantees:
 * - PostgreSQL ONLY (single source of truth; zero seed/dummy/mock data).
 * - All SQL statements are strictly parameterized ($1, $2, ...).
 * - Transactional integrity + PostgreSQL advisory locks on concurrent hardware button events,
 *   WIP transfers, assembly consumption, quality approvals, and auto-ID generation.
 * - Granular server-side RBAC enforcement + immutable manufacturing audit trail.
 */

import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import * as XLSX from 'xlsx';
import { getDb, DbClientLike } from './db';
import { store, UserDataScope, SupervisorEvaluationWeights } from './store';
import { auditService } from './security/auditService';
import { securityConfig } from './security/config';
import { isValidIsoDate } from './security/redaction';
import { broadcastWorkEvent } from './performanceRoutes';
import {
  DEFAULT_SCORING_POLICY,
  ScoringPolicyConfig,
  OperationWorkSegment,
  DailyDaySummary,
  ProductOperationRequirement,
  OperationWipSnapshot,
  ForecastOperationInput,
  TimeBasisType,
  convertStandardTimeToMinutes,
  allocateMultiOperationShiftMinutes,
  calculateQualityMetrics,
  calculateFairEmployeeScore,
  calculateProductionOrderReadiness,
  calculateForecastAndBottlenecks,
  calculateShiftDurationMinutes,
  computeNonOverlappingDowntimeMinutes,
  resolveApplicableStandardTime,
  round2,
  round4,
} from './services/manufacturingEngine';
import { registerOperationsPhase1Extensions, loadCalendarSettings } from './operationsPhase1Extensions';
import { registerOperationsWorkforceRoutes } from './operationsWorkforceRoutes';
import { registerOperationsPhase4Routes } from './operationsPhase4Routes';
import { registerOperationsPhase5Routes } from './operationsPhase5Routes';
import { registerOperationsPhase6Routes } from './operationsPhase6Routes';
import {
  validateOperationInput,
  convertStandardTimeToSeconds,
  convertStandardTimeToMinutes as sharedConvertToMinutes,
  normalizeTimeUnit,
} from '../shared/standardTime';
import {
  computeCycleTiming,
  evaluateWorkCycleGate,
  executeAtomicUnitCompletion,
  parsePauseHistory,
  formatCycleDurationSeconds,
} from './services/hardwareWorkCompletionService';
import type { AuthenticatedRequest } from '../server';

interface RouterDeps {
  authenticateToken: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requirePermission: (permissionCode: string) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
}

const VALID_REWARD_CATEGORIES = [
  'best_employee_day',
  'best_employee_week',
  'best_employee_month',
  'best_performer_operation',
  'best_quality_performer',
  'most_consistent_employee',
  'overall_best_employee',
  'annual_recognition',
] as const;

export type OperationsDataScope = 'company' | 'department' | 'self';

export interface OperationsAccessContext {
  userId: number;
  email: string;
  role: string;
  roles: string[];
  hasActiveRole: boolean;
  department: string | null;
  employeeId: string | null;
  isSuperAdmin: boolean;
  permissions: Set<string>;
  deniedPermissions: Set<string>;
  scope: OperationsDataScope;
  userDataScope: UserDataScope | null;
}

export function resolveOperationsAccess(req: AuthenticatedRequest): OperationsAccessContext {
  const reqUser = req.user!;
  const storeUser = store.findUserById(reqUser.id);
  const roles = storeUser
    ? store.getUserActiveRoles(storeUser)
    : (reqUser.role && store.getRoleByCode(reqUser.role)?.is_active ? [reqUser.role] : []);
  const hasActiveRole = roles.length > 0;
  const isSuperAdmin = roles.includes('super_admin');
  const rawPerms = !hasActiveRole
    ? []
    : isSuperAdmin
    ? ['*']
    : storeUser
    ? store.getUserEffectivePermissions(storeUser)
    : store.getRolePermissions(roles[0]);
  const permissions = new Set<string>(rawPerms);
  const deniedPermissions =
    isSuperAdmin || !storeUser
      ? new Set<string>()
      : new Set<string>(
          store
            .getUserPermissionOverrides(storeUser.id)
            .filter((o) => o.effect === 'deny')
            .map((o) => o.permission_code)
        );
  const userDataScope = hasActiveRole && !isSuperAdmin && storeUser ? store.getUserDataScope(storeUser.id) : null;

  const hasCompanyScope =
    hasActiveRole &&
    (isSuperAdmin ||
      roles.includes('admin') ||
      roles.includes('auditor') ||
      roles.includes('production_manager') ||
      roles.includes('management') ||
      permissions.has('*') ||
      permissions.has('operations.forecasts.view') ||
      permissions.has('operations.rewards.manage') ||
      permissions.has('operations.rewards.approve') ||
      permissions.has('reports.production.view'));

  const hasDepartmentScope =
    hasActiveRole &&
    !hasCompanyScope &&
    (roles.includes('department_supervisor') ||
      roles.includes('supervisor') ||
      roles.includes('quality_inspector') ||
      roles.includes('performance_user') ||
      permissions.has('performance.view_department') ||
      permissions.has('operations.assignments.manage') ||
      permissions.has('operations.quality.approve') ||
      permissions.has('performance.manage'));

  let scope: OperationsDataScope = hasCompanyScope
    ? 'company'
    : hasDepartmentScope
    ? 'department'
    : 'self';

  if (userDataScope) {
    if (userDataScope.scope_mode === 'company') {
      scope = 'company';
    } else if (userDataScope.scope_mode === 'self') {
      scope = 'self';
    } else {
      scope = 'department';
    }
  }

  return {
    userId: reqUser.id,
    email: reqUser.email,
    role: roles[0] || '',
    roles,
    hasActiveRole,
    department: userDataScope?.department_names?.[0]?.trim() || storeUser?.department?.trim() || null,
    employeeId: String((storeUser as any)?.employee_id || '').trim() || null,
    isSuperAdmin,
    permissions,
    deniedPermissions,
    scope,
    userDataScope,
  };
}

export async function enforceOperationsScope(
  db: { query: DbClientLike['query'] },
  access: OperationsAccessContext,
  requestedDepartmentId?: number,
  requestedEmployeeId?: number,
  requestedOperationId?: number
): Promise<{
  allowed: boolean;
  denyMessage?: string;
  departmentId?: number;
  employeeId?: number;
  allowedDepartmentIds?: number[];
  allowedEmployeeIds?: number[];
  allowedOperationIds?: number[];
}> {
  if (!access.hasActiveRole) {
    return {
      allowed: false,
      denyMessage: 'No active role assigned. Contact your administrator.',
    };
  }

  const explicit = !access.isSuperAdmin ? access.userDataScope : null;
  const explicitOpIds = Array.isArray(explicit?.operation_ids)
    ? explicit!.operation_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  if (explicitOpIds.length > 0 && requestedOperationId && !explicitOpIds.includes(requestedOperationId)) {
    return {
      allowed: false,
      denyMessage: 'You are only authorized to access your assigned operations.',
    };
  }

  if (access.scope === 'company') {
    return {
      allowed: true,
      departmentId: requestedDepartmentId,
      employeeId: requestedEmployeeId,
      allowedOperationIds: explicitOpIds.length > 0 ? explicitOpIds : undefined,
    };
  }

  if (explicit && explicit.scope_mode !== 'self') {
    const allowedDeptSet = new Set<number>(
      (explicit.department_ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0)
    );
    const allowedDeptNames = new Set<string>(
      (explicit.department_names || []).map((n) => String(n).trim().toLowerCase()).filter(Boolean)
    );
    if (explicit.scope_mode === 'department' && allowedDeptSet.size === 0 && allowedDeptNames.size === 0 && access.department) {
      allowedDeptNames.add(access.department.trim().toLowerCase());
    }
    if (allowedDeptNames.size > 0) {
      const deptRes = await db
        .query(`SELECT id, name FROM departments WHERE LOWER(TRIM(name)) = ANY($1::text[])`, [Array.from(allowedDeptNames)])
        .catch(() => ({ rows: [] }));
      for (const row of deptRes.rows || []) {
        if (row.id) allowedDeptSet.add(Number(row.id));
      }
    }
    const allowedDepartmentIds = allowedDeptSet.size > 0 ? Array.from(allowedDeptSet) : undefined;
    if (requestedDepartmentId && allowedDepartmentIds && !allowedDepartmentIds.includes(requestedDepartmentId)) {
      return {
        allowed: false,
        denyMessage: 'You are only authorized to access records within your assigned department.',
      };
    }

    const explicitEmpIds = (explicit.employee_ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    let allowedEmployeeIds: number[] | undefined;

    if (explicit.scope_mode === 'employees') {
      allowedEmployeeIds = explicitEmpIds.length > 0 ? explicitEmpIds : [-1];
    } else if (explicit.scope_mode === 'team' || explicit.scope_mode === 'line') {
      const matchedEmpSet = new Set<number>();
      const teamNames = (explicit.team_names || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
      const lineNames = (explicit.line_names || []).map((l) => String(l).trim().toLowerCase()).filter(Boolean);
      if (teamNames.length > 0) {
        const tRes = await db
          .query(
            `SELECT DISTINCT tm.employee_id FROM production_team_members tm JOIN production_teams pt ON pt.id = tm.team_id WHERE LOWER(TRIM(pt.name)) = ANY($1::text[])`,
            [teamNames]
          )
          .catch(() => ({ rows: [] }));
        for (const r of tRes.rows || []) {
          if (r.employee_id) matchedEmpSet.add(Number(r.employee_id));
        }
      }
      if (lineNames.length > 0) {
        const lRes = await db
          .query(
            `SELECT DISTINCT employee_id FROM employee_operation_assignments WHERE LOWER(TRIM(COALESCE(workstation, ''))) = ANY($1::text[])`,
            [lineNames]
          )
          .catch(() => ({ rows: [] }));
        for (const r of lRes.rows || []) {
          if (r.employee_id) matchedEmpSet.add(Number(r.employee_id));
        }
      }
      for (const eid of explicitEmpIds) matchedEmpSet.add(eid);
      allowedEmployeeIds = matchedEmpSet.size > 0 ? Array.from(matchedEmpSet) : [-1];
    } else if (explicitEmpIds.length > 0) {
      allowedEmployeeIds = explicitEmpIds;
    }

    if (requestedEmployeeId) {
      if (allowedEmployeeIds && !allowedEmployeeIds.includes(requestedEmployeeId)) {
        return {
          allowed: false,
          denyMessage: 'You are only authorized to access records for your assigned employees.',
        };
      }
      if (!allowedEmployeeIds && (allowedDepartmentIds || allowedDeptNames.size > 0)) {
        const empCheck = await db
          .query(`SELECT id, department_id, department FROM performance_employees WHERE id = $1 LIMIT 1`, [requestedEmployeeId])
          .catch(() => ({ rows: [] }));
        const emp = empCheck.rows?.[0];
        if (emp) {
          const sameId = allowedDepartmentIds ? allowedDepartmentIds.includes(Number(emp.department_id || 0)) : false;
          const sameName = allowedDeptNames.has(String(emp.department || '').trim().toLowerCase());
          if (!sameId && !sameName) {
            return {
              allowed: false,
              denyMessage: 'The requested employee belongs to another department outside your assigned scope.',
            };
          }
        }
      }
    }

    return {
      allowed: true,
      departmentId: requestedDepartmentId ?? (allowedDepartmentIds?.length === 1 ? allowedDepartmentIds[0] : undefined),
      employeeId: requestedEmployeeId ?? (allowedEmployeeIds?.length === 1 ? allowedEmployeeIds[0] : undefined),
      allowedDepartmentIds,
      allowedEmployeeIds,
      allowedOperationIds: explicitOpIds.length > 0 ? explicitOpIds : undefined,
    };
  }

  if (access.scope === 'department') {
    let userDeptId: number | undefined;
    if (access.department) {
      const deptRes = await db
        .query(`SELECT id FROM departments WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1`, [access.department])
        .catch(() => ({ rows: [] }));
      if (deptRes.rows?.[0]?.id) {
        userDeptId = Number(deptRes.rows[0].id);
      }
    }

    if (requestedDepartmentId && userDeptId && requestedDepartmentId !== userDeptId) {
      return {
        allowed: false,
        denyMessage: 'Forbidden: You are only authorized to access performance data within your assigned department.',
      };
    }

    if (requestedEmployeeId && (userDeptId || access.department)) {
      const empCheck = await db
        .query(`SELECT id, department_id, department FROM performance_employees WHERE id = $1 LIMIT 1`, [requestedEmployeeId])
        .catch(() => ({ rows: [] }));
      const emp = empCheck.rows?.[0];
      if (emp) {
        const sameId = userDeptId && Number(emp.department_id || 0) === userDeptId;
        const sameName =
          access.department &&
          String(emp.department || '').trim().toLowerCase() === access.department.trim().toLowerCase();
        if (!sameId && !sameName) {
          return {
            allowed: false,
            denyMessage: 'Forbidden: Requested employee belongs to another department.',
          };
        }
      }
    }

    return {
      allowed: true,
      departmentId: userDeptId ?? requestedDepartmentId,
      employeeId: requestedEmployeeId,
    };
  }

  // Self scope: employee may ONLY view their own records
  let selfEmpId: number | undefined;
  if (access.employeeId) {
    const empRes = await db
      .query(`SELECT id FROM performance_employees WHERE UPPER(TRIM(emp_id)) = UPPER(TRIM($1)) LIMIT 1`, [access.employeeId])
      .catch(() => ({ rows: [] }));
    if (empRes.rows?.[0]?.id) selfEmpId = Number(empRes.rows[0].id);
  }
  if (!selfEmpId) {
    const empRes = await db
      .query(`SELECT id FROM performance_employees WHERE LOWER(TRIM(COALESCE(email, ''))) = LOWER(TRIM($1)) LIMIT 1`, [access.email])
      .catch(() => ({ rows: [] }));
    if (empRes.rows?.[0]?.id) selfEmpId = Number(empRes.rows[0].id);
  }
  if (!selfEmpId) {
    const empRes = await db
      .query(`SELECT id FROM performance_employees WHERE id = $1 LIMIT 1`, [access.userId])
      .catch(() => ({ rows: [] }));
    if (empRes.rows?.[0]?.id) selfEmpId = Number(empRes.rows[0].id);
  }

  if (requestedDepartmentId) {
    return {
      allowed: false,
      denyMessage: 'Forbidden: You are only authorized to view your own performance data.',
    };
  }
  if (requestedEmployeeId && (!selfEmpId || requestedEmployeeId !== selfEmpId)) {
    return {
      allowed: false,
      denyMessage: 'Forbidden: You are only authorized to view your own performance data.',
    };
  }

  return {
    allowed: true,
    departmentId: undefined,
    // If no linked performance_employees row exists for a self-scoped user, bind to -1 so zero other employees leak
    employeeId: selfEmpId ?? -1,
  };
}

function sendApiError(res: Response, err: any, fallbackMessage: string) {
  const isDbUnavailable = err?.code === 'DB_UNAVAILABLE' || err?.statusCode === 503;
  if (err?.statusCode && Number.isInteger(err.statusCode)) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message || fallbackMessage,
      errors: err.errors,
    });
  }
  if (err?.code === '23505') {
    return res.status(409).json({
      success: false,
      message: err.detail || 'A conflicting record with the same unique key already exists.',
    });
  }
  if (err?.code === '23503') {
    return res.status(400).json({
      success: false,
      message: 'Referenced department, product, operation, employee, or production order does not exist.',
    });
  }
  if (err?.code === '23514') {
    return res.status(400).json({
      success: false,
      message: 'Validation constraint violated. Please check quantities, weights, or date bounds.',
    });
  }
  if (err?.code === '42P01') {
    return res.status(503).json({
      success: false,
      message: 'Operations Performance database tables are not initialized yet. Please run "npm run db:update".',
    });
  }
  return res.status(isDbUnavailable ? 503 : 500).json({
    success: false,
    message: isDbUnavailable ? (err?.message || 'PostgreSQL database unavailable.') : fallbackMessage,
  });
}

function getClientIp(req: Request): string {
  return (
    (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown'
  );
}

/**
 * Concurrency-safe auto-generated code inside a PostgreSQL transaction using advisory lock.
 */
async function generateAutoCode(
  client: DbClientLike,
  lockKey: number,
  tableName: string,
  codeColumn: string,
  prefix: string,
  padWidth = 4
): Promise<string> {
  await client.query(`SELECT pg_advisory_xact_lock($1)`, [lockKey]);
  const res = await client.query<{ max_num: string | null }>(
    `SELECT MAX(
       CASE
         WHEN ${codeColumn} ~ ('^' || $1 || '-[0-9]+$')
         THEN CAST(SUBSTRING(${codeColumn} FROM '[0-9]+$') AS BIGINT)
         ELSE 0
       END
     ) AS max_num
     FROM ${tableName}`,
    [prefix]
  );
  const nextSeq = Number(res.rows[0]?.max_num || 0) + 1;
  return `${prefix}-${String(nextSeq).padStart(padWidth, '0')}`;
}

async function logManufacturingAudit(
  client: DbClientLike,
  params: {
    req?: AuthenticatedRequest;
    actorId?: number | null;
    actorEmail: string;
    actorRole?: string;
    entityType: string;
    entityId: string | number;
    action: string;
    beforeValues?: any;
    afterValues?: any;
    reason?: string;
  }
): Promise<void> {
  const ip = params.req ? getClientIp(params.req) : 'system';
  try {
    await client.query(
      `INSERT INTO manufacturing_audit_logs
       (actor_id, actor_email, actor_role, entity_type, entity_id, action, before_values, after_values, reason, ip_address, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, NOW())`,
      [
        params.actorId ?? params.req?.user?.id ?? null,
        params.actorEmail,
        params.actorRole ?? params.req?.user?.role ?? 'system',
        params.entityType,
        String(params.entityId),
        params.action,
        params.beforeValues !== undefined ? JSON.stringify(params.beforeValues) : null,
        params.afterValues !== undefined ? JSON.stringify(params.afterValues) : null,
        params.reason || '',
        ip,
      ]
    );
  } catch {
    // Non-fatal if audit table not yet migrated during partial rollout
  }

  try {
    await auditService.log({
      req: params.req,
      user_id: params.actorId ?? params.req?.user?.id,
      user_email: params.actorEmail,
      module_name: 'Operations Performance',
      action_type: params.action,
      entity_type: params.entityType,
      entity_id: String(params.entityId),
      status: 'SUCCESS',
      description: params.reason || `${params.action} on ${params.entityType} #${params.entityId}`,
      before_values: params.beforeValues,
      after_values: params.afterValues,
    });
  } catch {}
}

/**
 * Loads the active management-configured scoring policy from PostgreSQL.
 * Falls back to DEFAULT_SCORING_POLICY in memory only if management has not saved a policy yet.
 */
async function loadActiveScoringPolicy(db: { query: DbClientLike['query'] }): Promise<ScoringPolicyConfig & { id: number | null; persisted: boolean }> {
  try {
    const res = await db.query(
      `SELECT * FROM performance_scoring_policies WHERE is_active = TRUE ORDER BY updated_at DESC, id DESC LIMIT 1`
    );
    if (res.rows && res.rows.length > 0) {
      const r = res.rows[0];
      return {
        id: Number(r.id),
        persisted: true,
        policy_name: String(r.policy_name),
        version_number: Number(r.version_number || 1),
        productivity_weight: Number(r.productivity_weight),
        quality_weight: Number(r.quality_weight),
        consistency_weight: Number(r.consistency_weight),
        productivity_metric_mode: r.productivity_metric_mode === 'accepted_output' ? 'accepted_output' : 'gross_output',
        quality_metric_mode: r.quality_metric_mode === 'first_pass' ? 'first_pass' : 'final_acceptance',
        max_productivity_score_cap: Number(r.max_productivity_score_cap),
        max_final_score_scale: Number(r.max_final_score_scale || 100),
        consistency_min_productivity_pct: Number(r.consistency_min_productivity_pct),
        consistency_min_quality_pct: Number(r.consistency_min_quality_pct),
        min_eligible_workdays_weekly: Number(r.min_eligible_workdays_weekly),
        min_eligible_workdays_monthly: Number(r.min_eligible_workdays_monthly),
        min_reward_productivity_pct: Number(r.min_reward_productivity_pct),
        min_reward_quality_pct: Number(r.min_reward_quality_pct),
        hardware_debounce_seconds: Number(r.hardware_debounce_seconds),
        double_touch_protection_seconds: Number(r.double_touch_protection_seconds ?? DEFAULT_SCORING_POLICY.double_touch_protection_seconds ?? 30),
        scoring_bands: Array.isArray(r.scoring_bands) && r.scoring_bands.length > 0
          ? r.scoring_bands
          : DEFAULT_SCORING_POLICY.scoring_bands,
      };
    }
  } catch {}
  return { id: null, persisted: false, ...DEFAULT_SCORING_POLICY };
}

/**
 * Generates a lightweight, standards-compliant PDF binary buffer for authorized report exports
 * without external binary dependencies.
 */
export function buildSimplePdfBuffer(title: string, subtitle: string, headers: string[], rows: string[][]): Buffer {
  const esc = (s: string) =>
    String(s || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const linesPerPage = 42;
  const pages: string[][][] = [];
  const allRows = rows.length > 0 ? rows : [['No records matched the selected report filters.']];
  for (let i = 0; i < allRows.length; i += linesPerPage) {
    pages.push(allRows.slice(i, i + linesPerPage));
  }

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push(''); // placeholder for Pages object 2
  objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');
  objects.push('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj');

  const pageObjIds: number[] = [];
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const pageRows = pages[pIdx];
    const contentLines: string[] = [];
    contentLines.push('BT');
    contentLines.push('/F2 13 Tf 36 800 Td (' + esc(title) + ') Tj');
    contentLines.push('/F1 9 Tf 0 -16 Td (' + esc(`${subtitle}  |  Page ${pIdx + 1} of ${pages.length}`) + ') Tj');
    contentLines.push('/F2 8 Tf 0 -22 Td (' + esc(headers.join('  |  ').slice(0, 125)) + ') Tj');
    contentLines.push('/F1 8 Tf');
    for (const r of pageRows) {
      contentLines.push('0 -15 Td (' + esc(r.join('  |  ').slice(0, 130)) + ') Tj');
    }
    contentLines.push('ET');
    const streamData = contentLines.join('\n');
    const contentObjId = objects.length + 1;
    objects.push(`${contentObjId} 0 obj << /Length ${Buffer.byteLength(streamData, 'utf8')} >> stream\n${streamData}\nendstream endobj`);
    const pageObjId = objects.length + 1;
    objects.push(
      `${pageObjId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >> endobj`
    );
    pageObjIds.push(pageObjId);
  }

  objects[1] = `2 0 obj << /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >> endobj`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

async function enrichHwEventPhase3(
  client: DbClientLike,
  eventId: number,
  fields: {
    device_id?: string | null;
    sequence_number?: number | null;
    work_cycle_id?: number | null;
    cycle_started_at?: string | null;
    cycle_completed_at?: string | null;
    excluded_pause_seconds?: number | null;
    actual_duration_seconds?: number | null;
    led_indicator?: 'green' | 'red' | null;
    led_reason?: string | null;
    is_test_event?: boolean;
  }
): Promise<any | null> {
  if (!eventId) return null;
  try {
    await client.query(`SAVEPOINT sp_hw_p3_enrich`);
    const upd = await client.query(
      `UPDATE hardware_production_events
       SET device_id = COALESCE($1, device_id),
           sequence_number = COALESCE($2, sequence_number),
           work_cycle_id = COALESCE($3, work_cycle_id),
           cycle_started_at = COALESCE($4::timestamptz, cycle_started_at),
           cycle_completed_at = COALESCE($5::timestamptz, cycle_completed_at),
           excluded_pause_seconds = COALESCE($6, excluded_pause_seconds),
           actual_duration_seconds = COALESCE($7, actual_duration_seconds),
           led_indicator = COALESCE($8, led_indicator),
           led_reason = COALESCE($9, led_reason),
           is_test_event = COALESCE($10, is_test_event)
       WHERE id = $11
       RETURNING *`,
      [
        fields.device_id ?? null,
        fields.sequence_number ?? null,
        fields.work_cycle_id ?? null,
        fields.cycle_started_at ?? null,
        fields.cycle_completed_at ?? null,
        fields.excluded_pause_seconds ?? null,
        fields.actual_duration_seconds ?? null,
        fields.led_indicator ?? null,
        fields.led_reason ?? null,
        fields.is_test_event ?? false,
        eventId,
      ]
    );
    await client.query(`RELEASE SAVEPOINT sp_hw_p3_enrich`);
    return upd.rows?.[0] || null;
  } catch {
    await client.query(`ROLLBACK TO SAVEPOINT sp_hw_p3_enrich`).catch(() => {});
    await client.query(`RELEASE SAVEPOINT sp_hw_p3_enrich`).catch(() => {});
    return null;
  }
}

/**
 * Shared Transactional Hardware Button Event Processor.
 * Guarantees:
 * - Per-hardware advisory lock preventing concurrent race conditions.
 * - Strict idempotency (event_uid / idempotency_key / sequence retries NEVER double-count production).
 * - Configurable hardware double-touch bounce protection (default 30s in Phase 3 hardware mode).
 * - Exact active work cycle gating in Phase 3 Hardware Mode (1 valid press = 1 completed unit).
 * - Exact Productive Cycle Duration = Completion Time - Start Time - Excluded Pause Time.
 * - Atomic WIP `component_completed` & assignment completion updates with Green/Red LED state tied to DB commit.
 * - Isolated Test Mode (`test_mode: true`) that never alters official completion counts or work cycles.
 */
export async function processHardwareButtonEvent(
  payload: {
    event_id?: string;
    event_uid?: string;
    idempotency_key?: string;
    hardware_id?: string;
    device_id?: string;
    emp_id?: string;
    employee_id?: number | string;
    product_id?: number;
    operation_id?: number;
    production_order_id?: number;
    workstation?: string;
    quantity?: number;
    sequence_number?: number;
    timestamp?: string;
    event_timestamp?: string;
    source?: string;
    notes?: string;
    test_mode?: boolean;
    enforce_work_cycle?: boolean;
  },
  dbOverride?: { connect: () => Promise<DbClientLike> }
): Promise<{
  httpStatus: number;
  success: boolean;
  is_duplicate: boolean;
  exception_queued: boolean;
  led_indicator: 'green' | 'red';
  led_reason: string;
  db_committed: boolean;
  message: string;
  data: any;
}> {
  const db = dbOverride || (await getDb());
  const client = await db.connect();

  const rawHw = String(payload.hardware_id || payload.device_id || '').trim().toUpperCase();
  const rawEmp = payload.emp_id || payload.employee_id;
  const idempotencyKey = String(payload.idempotency_key || payload.event_id || payload.event_uid || '').trim();
  const eventUid =
    String(payload.event_uid || payload.event_id || '').trim() ||
    (idempotencyKey ? `EVT-${idempotencyKey}` : `EVT-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  const source = String(payload.source || 'HARDWARE').toUpperCase();
  const isTestMode = Boolean(payload.test_mode) || source === 'TEST_MODE';
  const isStrictHardwareMode = !isTestMode && (source === 'HARDWARE' || Boolean(payload.enforce_work_cycle));
  const rawQty = payload.quantity !== undefined && payload.quantity !== null ? Number(payload.quantity) : 1;
  const qty = isStrictHardwareMode ? 1 : Math.max(1, Number.isFinite(rawQty) ? rawQty : 1);
  const seqNum =
    payload.sequence_number !== undefined && payload.sequence_number !== null && Number.isFinite(Number(payload.sequence_number))
      ? Number(payload.sequence_number)
      : null;

  const rawTs = payload.event_timestamp || payload.timestamp;
  let eventTime = new Date();
  let timestampExceptionReason: string | null = null;
  if (rawTs) {
    const parsed = new Date(rawTs);
    if (Number.isNaN(parsed.getTime())) {
      timestampExceptionReason = `Invalid event timestamp format: "${String(rawTs)}". Logged to hardware exception queue.`;
    } else if (parsed.getTime() > Date.now() + 60_000) {
      timestampExceptionReason = `Event timestamp "${parsed.toISOString()}" is in the future. Logged to hardware exception queue.`;
      eventTime = parsed;
    } else {
      eventTime = parsed;
    }
  }

  try {
    await client.query('BEGIN');

    // Acquire per-hardware advisory lock to serialize concurrent button events from the same terminal
    const lockScope = rawHw || String(rawEmp || 'GLOBAL_HW');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`hw_btn:${lockScope}`]);

    // 1. Idempotency check (gateway retry with same event_id / idempotency_key / sequence_number NEVER increases production twice)
    if (idempotencyKey || payload.event_uid || payload.event_id) {
      const dupCheck = await client.query(
        `SELECT * FROM hardware_production_events
         WHERE event_uid = $1 OR ($2 <> '' AND idempotency_key = $2)
         LIMIT 1`,
        [eventUid, idempotencyKey]
      );
      if (dupCheck.rows && dupCheck.rows.length > 0) {
        const orig = dupCheck.rows[0];
        const wasGreen =
          orig.led_indicator === 'green' ||
          ['accepted', 'resolved_accepted', 'test_event'].includes(String(orig.processing_status || ''));
        const ledInd: 'green' | 'red' = wasGreen ? 'green' : 'red';
        const ledWhy = orig.led_reason || (wasGreen ? 'Idempotent retry acknowledged (already recorded).' : 'Idempotent retry of rejected event.');
        await client.query('COMMIT');
        return {
          httpStatus: 200,
          success: true,
          is_duplicate: true,
          exception_queued: false,
          led_indicator: ledInd,
          led_reason: ledWhy,
          db_committed: true,
          message: 'Hardware event already processed (idempotent retry ignored).',
          data: { ...orig, duplicate_status: 'idempotent_duplicate', led_indicator: ledInd, led_reason: ledWhy },
        };
      }
    }

    if (seqNum !== null && rawHw) {
      try {
        await client.query(`SAVEPOINT sp_hw_seq_dup`);
        const seqDup = await client.query(
          `SELECT * FROM hardware_production_events
           WHERE UPPER(TRIM(hardware_id)) = $1 AND sequence_number = $2
           LIMIT 1`,
          [rawHw, seqNum]
        );
        await client.query(`RELEASE SAVEPOINT sp_hw_seq_dup`);
        if (seqDup.rows && seqDup.rows.length > 0) {
          const orig = seqDup.rows[0];
          const wasGreen =
            orig.led_indicator === 'green' ||
            ['accepted', 'resolved_accepted', 'test_event'].includes(String(orig.processing_status || ''));
          const ledInd: 'green' | 'red' = wasGreen ? 'green' : 'red';
          const ledWhy = `Duplicate sequence #${seqNum} for ${rawHw} ignored.`;
          await client.query('COMMIT');
          return {
            httpStatus: 200,
            success: true,
            is_duplicate: true,
            exception_queued: false,
            led_indicator: ledInd,
            led_reason: ledWhy,
            db_committed: true,
            message: ledWhy,
            data: { ...orig, duplicate_status: 'idempotent_duplicate', led_indicator: ledInd, led_reason: ledWhy },
          };
        }
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT sp_hw_seq_dup`).catch(() => {});
        await client.query(`RELEASE SAVEPOINT sp_hw_seq_dup`).catch(() => {});
      }
    }

    // 1a. Reject invalid multi-unit quantities on real hardware presses (1 press = 1 unit)
    if (isStrictHardwareMode && payload.quantity !== undefined && payload.quantity !== null && Number(payload.quantity) !== 1) {
      const qtyErrReason = `Invalid quantity "${payload.quantity}" on hardware press. One valid button press must represent exactly 1 completed work unit.`;
      const qtyErrRes = await client.query(
        `INSERT INTO hardware_production_events
         (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
         VALUES ($1, NULLIF($2, ''), $3, NULL, NULL, NULL, $4, $5, $6, NOW(), 'exception_validation_error', 'unique', $7, $8, $9::jsonb)
         RETURNING *`,
        [
          eventUid,
          idempotencyKey,
          rawHw || 'UNKNOWN',
          payload.workstation || null,
          Number(payload.quantity) || 0,
          eventTime.toISOString(),
          source,
          qtyErrReason,
          JSON.stringify(payload),
        ]
      );
      const enrichedErr =
        (await enrichHwEventPhase3(client, qtyErrRes.rows[0]?.id, {
          device_id: payload.device_id || rawHw || null,
          sequence_number: seqNum,
          led_indicator: 'red',
          led_reason: qtyErrReason,
          is_test_event: false,
        })) || { ...qtyErrRes.rows[0], led_indicator: 'red', led_reason: qtyErrReason };
      await client.query('COMMIT');
      return {
        httpStatus: 400,
        success: false,
        is_duplicate: false,
        exception_queued: true,
        led_indicator: 'red',
        led_reason: qtyErrReason,
        db_committed: true,
        message: qtyErrReason,
        data: enrichedErr,
      };
    }

    // 1b. Never silently discard invalid or future timestamps -> log to exception queue
    if (timestampExceptionReason) {
      const tsErrRes = await client.query(
        `INSERT INTO hardware_production_events
         (event_uid, idempotency_key, hardware_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
         VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, NOW(), 'exception_invalid_timestamp', 'unique', $7, $8, $9::jsonb)
         RETURNING *`,
        [
          eventUid,
          idempotencyKey,
          rawHw || 'UNKNOWN',
          payload.workstation || null,
          qty,
          eventTime.toISOString(),
          source,
          timestampExceptionReason,
          JSON.stringify(payload),
        ]
      );
      const enrichedTsErr =
        (await enrichHwEventPhase3(client, tsErrRes.rows[0]?.id, {
          device_id: payload.device_id || rawHw || null,
          sequence_number: seqNum,
          led_indicator: 'red',
          led_reason: timestampExceptionReason,
          is_test_event: isTestMode,
        })) || { ...tsErrRes.rows[0], led_indicator: 'red', led_reason: timestampExceptionReason };
      await client.query('COMMIT');
      return {
        httpStatus: 400,
        success: false,
        is_duplicate: false,
        exception_queued: true,
        led_indicator: 'red',
        led_reason: timestampExceptionReason,
        db_committed: true,
        message: timestampExceptionReason,
        data: enrichedTsErr,
      };
    }

    const policy = await loadActiveScoringPolicy(client);

    // 2. Check hardware_device_mappings (for inactive device detection & fallback mapping) + resolve employee
    let deviceMapping: any = null;
    if (rawHw) {
      const mapRes = await client
        .query(`SELECT * FROM hardware_device_mappings WHERE UPPER(TRIM(hardware_id)) = $1 LIMIT 1`, [rawHw])
        .catch(() => ({ rows: [] }));
      deviceMapping = mapRes.rows?.[0] || null;
      if (deviceMapping && deviceMapping.is_active === false) {
        const inactMsg = `Hardware device "${rawHw}" is marked inactive and cannot record production.`;
        const inactHwRes = await client.query(
          `INSERT INTO hardware_production_events
           (event_uid, idempotency_key, hardware_id, employee_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
           VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, NOW(), 'inactive_hardware', 'unique', $8, $9, $10::jsonb)
           RETURNING *`,
          [
            eventUid,
            idempotencyKey,
            rawHw,
            deviceMapping.employee_id || null,
            payload.workstation || deviceMapping.workstation || null,
            qty,
            eventTime.toISOString(),
            source,
            inactMsg,
            JSON.stringify(payload),
          ]
        );
        const enrichedInact =
          (await enrichHwEventPhase3(client, inactHwRes.rows[0]?.id, {
            device_id: payload.device_id || rawHw,
            sequence_number: seqNum,
            led_indicator: 'red',
            led_reason: inactMsg,
            is_test_event: isTestMode,
          })) || { ...inactHwRes.rows[0], led_indicator: 'red', led_reason: inactMsg };
        await client.query('COMMIT');
        return {
          httpStatus: 400,
          success: false,
          is_duplicate: false,
          exception_queued: true,
          led_indicator: 'red',
          led_reason: inactMsg,
          db_committed: true,
          message: `Hardware device "${rawHw}" is inactive. Logged to hardware exception queue.`,
          data: enrichedInact,
        };
      }
    }

    let empRow: any = null;
    let ambiguousHwOwnership = false;
    if (rawHw) {
      const activeEmpRes = await client.query(
        `SELECT * FROM performance_employees WHERE UPPER(TRIM(hardware_id)) = $1 AND is_active = TRUE ORDER BY id DESC`,
        [rawHw]
      );
      if (activeEmpRes.rows && activeEmpRes.rows.length > 1) {
        ambiguousHwOwnership = true;
      } else if (activeEmpRes.rows && activeEmpRes.rows.length === 1) {
        empRow = activeEmpRes.rows[0];
      } else {
        const res = await client.query(
          `SELECT * FROM performance_employees WHERE UPPER(TRIM(hardware_id)) = $1 ORDER BY is_active DESC, id DESC LIMIT 1`,
          [rawHw]
        );
        empRow = res.rows[0] || null;
      }
    }
    if (!empRow && !ambiguousHwOwnership && deviceMapping?.employee_id) {
      const res = await client.query(`SELECT * FROM performance_employees WHERE id = $1 LIMIT 1`, [deviceMapping.employee_id]);
      empRow = res.rows[0] || null;
    }
    if (!empRow && !ambiguousHwOwnership && rawEmp) {
      const res = await client.query(
        `SELECT * FROM performance_employees WHERE emp_id = $1 OR id = $2 LIMIT 1`,
        [String(rawEmp), Number(rawEmp) || 0]
      );
      empRow = res.rows[0] || null;
    }

    // Check cross-table conflict: hardware_device_mappings assigned to a different active employee than empRow
    if (
      empRow &&
      deviceMapping &&
      deviceMapping.is_active !== false &&
      deviceMapping.employee_id &&
      Number(deviceMapping.employee_id) !== Number(empRow.id)
    ) {
      const otherActiveRes = await client.query(
        `SELECT id FROM performance_employees WHERE id = $1 AND is_active = TRUE LIMIT 1`,
        [deviceMapping.employee_id]
      );
      if (otherActiveRes.rows && otherActiveRes.rows.length > 0) {
        ambiguousHwOwnership = true;
      }
    }

    const resolvedHw = rawHw || String(empRow?.hardware_id || 'UNMAPPED').trim().toUpperCase();

    // 2a. Invalid / unmapped or ambiguously shared Hardware ID -> log invalid event cleanly
    if (!empRow || ambiguousHwOwnership) {
      const invMsg = ambiguousHwOwnership
        ? `Hardware ID "${resolvedHw}" is mapped to multiple active employees and must be unique.`
        : `Hardware ID "${resolvedHw}" is not mapped to any registered Performance Employee.`;
      const invRes = await client.query(
        `INSERT INTO hardware_production_events
         (event_uid, idempotency_key, hardware_id, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
         VALUES ($1, NULLIF($2, ''), $3, $4, $5, NOW(), 'invalid_hardware', 'unique', $6, $7, $8::jsonb)
         RETURNING *`,
        [
          eventUid,
          idempotencyKey,
          resolvedHw,
          qty,
          eventTime.toISOString(),
          source,
          invMsg,
          JSON.stringify(payload),
        ]
      );
      const enrichedInv =
        (await enrichHwEventPhase3(client, invRes.rows[0]?.id, {
          device_id: payload.device_id || resolvedHw,
          sequence_number: seqNum,
          led_indicator: 'red',
          led_reason: invMsg,
          is_test_event: isTestMode,
        })) || { ...invRes.rows[0], led_indicator: 'red', led_reason: invMsg };
      await client.query('COMMIT');
      return {
        httpStatus: ambiguousHwOwnership ? 409 : 404,
        success: false,
        is_duplicate: false,
        exception_queued: true,
        led_indicator: 'red',
        led_reason: invMsg,
        db_committed: true,
        message: ambiguousHwOwnership ? invMsg : `Unregistered Hardware ID "${resolvedHw}". Logged to invalid hardware events.`,
        data: enrichedInv,
      };
    }

    // 2b. Inactive employee -> log rejected_inactive
    if (!empRow.is_active) {
      const inactEmpMsg = `Employee "${empRow.emp_id}" is inactive.`;
      const inactRes = await client.query(
        `INSERT INTO hardware_production_events
         (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
         VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, NOW(), 'rejected_inactive', 'unique', $9, $10, $11::jsonb)
         RETURNING *`,
        [
          eventUid,
          idempotencyKey,
          resolvedHw,
          empRow.id,
          empRow.emp_id,
          empRow.department_id || null,
          qty,
          eventTime.toISOString(),
          source,
          inactEmpMsg,
          JSON.stringify(payload),
        ]
      );
      const enrichedInactEmp =
        (await enrichHwEventPhase3(client, inactRes.rows[0]?.id, {
          device_id: payload.device_id || resolvedHw,
          sequence_number: seqNum,
          led_indicator: 'red',
          led_reason: inactEmpMsg,
          is_test_event: isTestMode,
        })) || { ...inactRes.rows[0], led_indicator: 'red', led_reason: inactEmpMsg };
      await client.query('COMMIT');
      return {
        httpStatus: 400,
        success: false,
        is_duplicate: false,
        exception_queued: true,
        led_indicator: 'red',
        led_reason: inactEmpMsg,
        db_committed: true,
        message: `Employee "${empRow.emp_id}" is inactive. Event rejected and logged.`,
        data: enrichedInactEmp,
      };
    }

    // 2c. Isolated Hardware Test Mode (NEVER alters completed_qty, work cycles, WIP, or real KPIs)
    if (isTestMode) {
      const testReason = `Isolated hardware test ping verified for ${empRow.emp_id} (${resolvedHw}). Real production counts & work cycles were NOT modified.`;
      const testIns = await client.query(
        `INSERT INTO hardware_production_events
         (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
         VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, NOW(), $10, 'unique', $11, $12, $13::jsonb)
         RETURNING *`,
        [
          eventUid,
          idempotencyKey,
          resolvedHw,
          empRow.id,
          empRow.emp_id,
          empRow.department_id || null,
          payload.workstation || deviceMapping?.workstation || null,
          1,
          eventTime.toISOString(),
          'test_event',
          'TEST_MODE',
          testReason,
          JSON.stringify(payload),
        ]
      );
      const enrichedTest =
        (await enrichHwEventPhase3(client, testIns.rows[0]?.id, {
          device_id: payload.device_id || resolvedHw,
          sequence_number: seqNum,
          led_indicator: 'green',
          led_reason: testReason,
          is_test_event: true,
        })) || { ...testIns.rows[0], is_test_event: true, led_indicator: 'green', led_reason: testReason };

      if (deviceMapping?.id) {
        try {
          await client.query(`SAVEPOINT sp_hw_test_seen`);
          await client.query(`UPDATE hardware_device_mappings SET last_seen_at = NOW(), updated_at = NOW() WHERE id = $1`, [deviceMapping.id]);
          await client.query(`RELEASE SAVEPOINT sp_hw_test_seen`);
        } catch {
          await client.query(`ROLLBACK TO SAVEPOINT sp_hw_test_seen`).catch(() => {});
          await client.query(`RELEASE SAVEPOINT sp_hw_test_seen`).catch(() => {});
        }
      }

      await client.query('COMMIT');
      return {
        httpStatus: 200,
        success: true,
        is_duplicate: false,
        exception_queued: false,
        led_indicator: 'green',
        led_reason: testReason,
        db_committed: true,
        message: testReason,
        data: enrichedTest,
      };
    }

    // 3. Configurable hardware debounce / double-touch protection interval check
    const effectiveDebounceSeconds = isStrictHardwareMode
      ? Number(policy.double_touch_protection_seconds ?? 30)
      : Number(policy.hardware_debounce_seconds ?? 0);

    if (effectiveDebounceSeconds > 0) {
      const debounceRes = await client.query(
        `SELECT id, event_uid, event_timestamp
         FROM hardware_production_events
         WHERE UPPER(TRIM(hardware_id)) = $1
           AND processing_status IN ('accepted', 'resolved_accepted')
           AND COALESCE(is_test_event, FALSE) = FALSE
           AND ABS(EXTRACT(EPOCH FROM ($2::timestamptz - event_timestamp))) < $3
         ORDER BY event_timestamp DESC
         LIMIT 1`,
        [resolvedHw, eventTime.toISOString(), effectiveDebounceSeconds]
      );
      if (debounceRes.rows && debounceRes.rows.length > 0) {
        const debounceMsg = isStrictHardwareMode
          ? `Double-touch protection: ignored rapid repeat press within ${effectiveDebounceSeconds}s window.`
          : `Ignored hardware contact bounce within configured ${effectiveDebounceSeconds}s debounce window.`;
        const debIns = await client.query(
          `INSERT INTO hardware_production_events
           (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
           VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, NOW(), 'duplicate_debounce', 'debounce_duplicate', $9, $10, $11::jsonb)
           RETURNING *`,
          [
            eventUid,
            idempotencyKey,
            resolvedHw,
            empRow.id,
            empRow.emp_id,
            empRow.department_id || null,
            qty,
            eventTime.toISOString(),
            source,
            debounceMsg,
            JSON.stringify(payload),
          ]
        );
        const enrichedDeb =
          (await enrichHwEventPhase3(client, debIns.rows[0]?.id, {
            device_id: payload.device_id || resolvedHw,
            sequence_number: seqNum,
            led_indicator: 'red',
            led_reason: debounceMsg,
            is_test_event: false,
          })) || { ...debIns.rows[0], led_indicator: 'red', led_reason: debounceMsg };
        await client.query('COMMIT');
        return {
          httpStatus: isStrictHardwareMode ? 429 : 200,
          success: isStrictHardwareMode ? false : true,
          is_duplicate: true,
          exception_queued: false,
          led_indicator: 'red',
          led_reason: debounceMsg,
          db_committed: true,
          message: debounceMsg,
          data: enrichedDeb,
        };
      }
    }

    // 3b. If payload explicitly specifies operation_id, verify it exists and is active
    if (payload.operation_id) {
      const explicitOpRes = await client
        .query(`SELECT id, status FROM manufacturing_operations WHERE id = $1 LIMIT 1`, [Number(payload.operation_id)])
        .catch(() => ({ rows: [] }));
      if (!explicitOpRes.rows || explicitOpRes.rows.length === 0 || explicitOpRes.rows[0].status === 'inactive') {
        const invOpMsg = `Operation #${payload.operation_id} is invalid or inactive. Sent to supervisor exception queue.`;
        const invOpRes = await client.query(
          `INSERT INTO hardware_production_events
           (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, operation_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
           VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, $10, NOW(), 'exception_invalid_operation', 'unique', $11, $12, $13::jsonb)
           RETURNING *`,
          [
            eventUid,
            idempotencyKey,
            resolvedHw,
            empRow.id,
            empRow.emp_id,
            empRow.department_id || null,
            explicitOpRes.rows?.[0]?.id || null,
            payload.workstation || deviceMapping?.workstation || null,
            qty,
            eventTime.toISOString(),
            source,
            invOpMsg,
            JSON.stringify(payload),
          ]
        );
        const enrichedOpErr =
          (await enrichHwEventPhase3(client, invOpRes.rows[0]?.id, {
            device_id: payload.device_id || resolvedHw,
            sequence_number: seqNum,
            led_indicator: 'red',
            led_reason: invOpMsg,
            is_test_event: false,
          })) || { ...invOpRes.rows[0], led_indicator: 'red', led_reason: invOpMsg };
        await client.query('COMMIT');
        return {
          httpStatus: 400,
          success: false,
          is_duplicate: false,
          exception_queued: true,
          led_indicator: 'red',
          led_reason: invOpMsg,
          db_committed: true,
          message: `Operation #${payload.operation_id} is invalid or inactive. Logged to hardware exception queue.`,
          data: enrichedOpErr,
        };
      }
    }

    // 4. Identify employee's valid operation assignment at event_timestamp
    const assignParams: any[] = [empRow.id, eventTime.toISOString()];
    let assignSql = `
      SELECT a.*, mo.operation_code, mo.name AS operation_name, mo.standard_time_minutes AS op_standard_time, mo.uom AS op_uom, mo.status AS op_status
      FROM employee_operation_assignments a
      JOIN manufacturing_operations mo ON mo.id = a.operation_id
      WHERE a.employee_id = $1
        AND a.start_at <= $2::timestamptz
        AND (a.end_at IS NULL OR a.end_at > $2::timestamptz)
        AND a.status IN ('active', 'transferred', 'completed')
    `;
    if (payload.operation_id) {
      assignParams.push(Number(payload.operation_id));
      assignSql += ` AND a.operation_id = $${assignParams.length}`;
    }
    if (payload.product_id) {
      assignParams.push(Number(payload.product_id));
      assignSql += ` AND a.product_id = $${assignParams.length}`;
    }
    assignSql += ` ORDER BY CASE WHEN a.status = 'active' THEN 0 WHEN a.status = 'completed' THEN 1 ELSE 2 END, a.start_at DESC`;

    const assignRes = await client.query(assignSql, assignParams);
    let matchingAssignments = assignRes.rows || [];

    // Prefer active assignments when active + completed overlap in timestamp
    const activeOnly = matchingAssignments.filter((a: any) => a.status === 'active');
    if (activeOnly.length > 0) {
      matchingAssignments = activeOnly;
    }

    // If strict hardware mode and employee has no running window assignment, also check latest completed assignment so target-reached rejection triggers cleanly
    if (isStrictHardwareMode && matchingAssignments.length === 0) {
      const recentDoneRes = await client.query(
        `SELECT a.*, mo.operation_code, mo.name AS operation_name, mo.standard_time_minutes AS op_standard_time, mo.uom AS op_uom, mo.status AS op_status
         FROM employee_operation_assignments a
         JOIN manufacturing_operations mo ON mo.id = a.operation_id
         WHERE a.employee_id = $1 AND a.status = 'completed'
         ORDER BY COALESCE(a.completed_at, a.end_at, a.updated_at) DESC, a.id DESC
         LIMIT 1`,
        [empRow.id]
      );
      if (recentDoneRes.rows && recentDoneRes.rows.length > 0) {
        // Only treat as completed rejection if there isn't an expired non-completed assignment more recent
        matchingAssignments = recentDoneRes.rows;
      }
    }

    // 4a-0. Guard against assignment pointing to a retired/inactive operation
    if (matchingAssignments.length === 1 && matchingAssignments[0].op_status === 'inactive') {
      const invOpAssign = matchingAssignments[0];
      const invOpAssignMsg = `Assigned operation #${invOpAssign.operation_id} is inactive. Sent to supervisor exception queue.`;
      const invOpRes = await client.query(
        `INSERT INTO hardware_production_events
         (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, product_id, operation_id, production_order_id, assignment_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
         VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), 'exception_invalid_operation', 'unique', $14, $15, $16::jsonb)
         RETURNING *`,
        [
          eventUid,
          idempotencyKey,
          resolvedHw,
          empRow.id,
          empRow.emp_id,
          invOpAssign.department_id || empRow.department_id || null,
          invOpAssign.product_id || null,
          invOpAssign.operation_id,
          invOpAssign.production_order_id || null,
          invOpAssign.id,
          payload.workstation || invOpAssign.workstation || deviceMapping?.workstation || null,
          qty,
          eventTime.toISOString(),
          source,
          invOpAssignMsg,
          JSON.stringify(payload),
        ]
      );
      const enrichedInvOpAssign =
        (await enrichHwEventPhase3(client, invOpRes.rows[0]?.id, {
          device_id: payload.device_id || resolvedHw,
          sequence_number: seqNum,
          led_indicator: 'red',
          led_reason: invOpAssignMsg,
          is_test_event: false,
        })) || { ...invOpRes.rows[0], led_indicator: 'red', led_reason: invOpAssignMsg };
      await client.query('COMMIT');
      return {
        httpStatus: isStrictHardwareMode ? 409 : 202,
        success: isStrictHardwareMode ? false : true,
        is_duplicate: false,
        exception_queued: true,
        led_indicator: 'red',
        led_reason: invOpAssignMsg,
        db_committed: true,
        message: invOpAssignMsg,
        data: enrichedInvOpAssign,
      };
    }

    // 4a. Unassigned / Expired Assignment OR Ambiguous -> NEVER GUESS; send directly to Supervisor Exception Queue
    if (matchingAssignments.length === 0 || matchingAssignments.length > 1) {
      const isAmbiguous = matchingAssignments.length > 1;
      let procStatus = isAmbiguous ? 'exception_ambiguous' : 'exception_unassigned';
      let excReason = isAmbiguous
        ? `Ambiguous operation: employee "${empRow.emp_id}" had ${matchingAssignments.length} overlapping active assignments at ${eventTime.toISOString()}. Sent to supervisor exception queue.`
        : `No active operation assignment found for employee "${empRow.emp_id}" (Hardware ID "${resolvedHw}") at ${eventTime.toISOString()}. Sent to supervisor exception queue.`;

      if (!isAmbiguous) {
        const expiredRes = await client
          .query(
            `SELECT assignment_code, end_at FROM employee_operation_assignments
             WHERE employee_id = $1 AND status <> 'completed' AND end_at IS NOT NULL AND end_at <= $2::timestamptz
             ORDER BY end_at DESC LIMIT 1`,
            [empRow.id, eventTime.toISOString()]
          )
          .catch(() => ({ rows: [] }));
        if (expiredRes.rows && expiredRes.rows.length > 0) {
          procStatus = 'exception_expired_assignment';
          excReason = `Expired assignment: employee "${empRow.emp_id}" last assignment (${expiredRes.rows[0].assignment_code}) ended before ${eventTime.toISOString()}. Sent to supervisor exception queue.`;
        }
      }

      const excRes = await client.query(
        `INSERT INTO hardware_production_events
         (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
         VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, NOW(), $10, 'unique', $11, $12, $13::jsonb)
         RETURNING *`,
        [
          eventUid,
          idempotencyKey,
          resolvedHw,
          empRow.id,
          empRow.emp_id,
          empRow.department_id || null,
          payload.workstation || null,
          qty,
          eventTime.toISOString(),
          procStatus,
          source,
          excReason,
          JSON.stringify(payload),
        ]
      );
      const enrichedExc =
        (await enrichHwEventPhase3(client, excRes.rows[0]?.id, {
          device_id: payload.device_id || resolvedHw,
          sequence_number: seqNum,
          led_indicator: 'red',
          led_reason: excReason,
          is_test_event: false,
        })) || { ...excRes.rows[0], led_indicator: 'red', led_reason: excReason };
      await client.query('COMMIT');
      return {
        httpStatus: isStrictHardwareMode ? 409 : 202,
        success: isStrictHardwareMode ? false : true,
        is_duplicate: false,
        exception_queued: true,
        led_indicator: 'red',
        led_reason: excReason,
        db_committed: true,
        message: excReason,
        data: enrichedExc,
      };
    }

    // 5. Exactly 1 valid assignment resolved -> Resolve exact historical standard time at eventTime
    const assignment = matchingAssignments[0];

    // 5a. Phase 3 Strict Work Cycle Gate (when source === 'HARDWARE' or enforce_work_cycle === true)
    let workCycleToComplete: any = null;
    if (isStrictHardwareMode) {
      const gate = await evaluateWorkCycleGate(client, {
        employeeId: Number(empRow.id),
        assignment,
        eventTime,
      });
      if (!gate.allowed) {
        const rejIns = await client.query(
          `INSERT INTO hardware_production_events
           (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, workstation, quantity, event_timestamp, received_at, processing_status, duplicate_status, source, exception_reason, raw_payload)
           VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, NOW(), $10, 'unique', $11, $12, $13::jsonb)
           RETURNING *`,
          [
            eventUid,
            idempotencyKey,
            resolvedHw,
            empRow.id,
            empRow.emp_id,
            assignment.department_id || empRow.department_id || null,
            payload.workstation || assignment.workstation || null,
            1,
            eventTime.toISOString(),
            gate.processingStatus,
            source,
            gate.ledReason,
            JSON.stringify(payload),
          ]
        );
        const enrichedRej =
          (await enrichHwEventPhase3(client, rejIns.rows[0]?.id, {
            device_id: payload.device_id || resolvedHw,
            sequence_number: seqNum,
            work_cycle_id: gate.workCycle?.id ? Number(gate.workCycle.id) : null,
            led_indicator: 'red',
            led_reason: gate.ledReason,
            is_test_event: false,
          })) || { ...rejIns.rows[0], led_indicator: 'red', led_reason: gate.ledReason };
        await client.query('COMMIT');
        return {
          httpStatus: gate.httpStatus,
          success: false,
          is_duplicate: false,
          exception_queued: false,
          led_indicator: 'red',
          led_reason: gate.ledReason,
          db_committed: true,
          message: gate.ledReason,
          data: enrichedRej,
        };
      }
      workCycleToComplete = gate.workCycle;
    }

    const histRes = await client.query(
      `SELECT operation_id, product_id, standard_time_minutes, uom, effective_from, effective_to
       FROM operation_standard_history
       WHERE operation_id = $1`,
      [assignment.operation_id]
    );
    const stdSnapshot = resolveApplicableStandardTime(
      histRes.rows || [],
      Number(assignment.operation_id),
      assignment.product_id ? Number(assignment.product_id) : null,
      eventTime,
      Number(assignment.op_standard_time)
    );

    const resolvedOrderId = payload.production_order_id ? Number(payload.production_order_id) : (assignment.production_order_id || null);

    // 5b. Check if event_timestamp falls within an approved/in_progress/completed overtime window for this employee
    let matchedOvertimeId: number | null = null;
    const otMatchRes = await client
      .query(
        `SELECT id FROM employee_overtime_records
         WHERE employee_id = $1
           AND status IN ('approved', 'in_progress', 'completed')
           AND COALESCE(actual_start_at, planned_start_at) <= $2::timestamptz
           AND COALESCE(actual_end_at, planned_end_at) >= $2::timestamptz
         ORDER BY id DESC LIMIT 1`,
        [empRow.id, eventTime.toISOString()]
      )
      .catch(() => ({ rows: [] }));
    if (otMatchRes.rows?.[0]?.id) {
      matchedOvertimeId = Number(otMatchRes.rows[0].id);
    }

    // 6. Insert verified accepted production event (keeps exact 18-param signature)
    const accRes = await client.query(
      `INSERT INTO hardware_production_events
       (event_uid, idempotency_key, hardware_id, employee_id, emp_id, department_id, product_id, operation_id, production_order_id, assignment_id, workstation, shift_id, overtime_record_id, quantity, standard_time_snapshot_minutes, event_timestamp, received_at, processing_status, duplicate_status, source, raw_payload)
       VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW(), 'accepted', 'unique', $17, $18::jsonb)
       RETURNING *`,
      [
        eventUid,
        idempotencyKey,
        resolvedHw,
        empRow.id,
        empRow.emp_id,
        assignment.department_id || empRow.department_id || null,
        assignment.product_id || null,
        assignment.operation_id,
        resolvedOrderId,
        assignment.id,
        payload.workstation || assignment.workstation || '',
        assignment.shift_id || null,
        matchedOvertimeId,
        qty,
        stdSnapshot,
        eventTime.toISOString(),
        source,
        JSON.stringify(payload),
      ]
    );
    let createdEvent = accRes.rows[0];

    // 6a. Execute atomic Phase 3 cycle completion, quantity increment, and next-cycle start
    let completionResult: Awaited<ReturnType<typeof executeAtomicUnitCompletion>> | null = null;
    if (isStrictHardwareMode && workCycleToComplete) {
      const nextSessionCode = await generateAutoCode(client, 78201004, 'task_time_sessions', 'session_code', 'TSK', 5);
      completionResult = await executeAtomicUnitCompletion(client, {
        assignment,
        workCycle: workCycleToComplete,
        eventId: createdEvent.id,
        eventTime,
        unitQty: 1,
        nextSessionCode,
        actorLabel: `hardware:${resolvedHw}`,
      });
    }

    const greenReason = completionResult
      ? completionResult.reachedTarget
        ? `Unit #${completionResult.updatedAssignment.completed_qty} recorded (${formatCycleDurationSeconds(completionResult.timing.actualProductiveSeconds)}). Assignment target completed.`
        : `Unit #${completionResult.updatedAssignment.completed_qty} recorded (${formatCycleDurationSeconds(completionResult.timing.actualProductiveSeconds)}). Next cycle started automatically.`
      : 'Work completion event verified and committed.';

    createdEvent =
      (await enrichHwEventPhase3(client, createdEvent.id, {
        device_id: payload.device_id || resolvedHw,
        sequence_number: seqNum,
        work_cycle_id: completionResult?.closedCycle?.id ? Number(completionResult.closedCycle.id) : null,
        cycle_started_at: completionResult?.timing.startedAtIso || null,
        cycle_completed_at: completionResult?.timing.completedAtIso || null,
        excluded_pause_seconds: completionResult ? completionResult.timing.excludedPauseSeconds : null,
        actual_duration_seconds: completionResult ? completionResult.timing.actualProductiveSeconds : null,
        led_indicator: 'green',
        led_reason: greenReason,
        is_test_event: false,
      })) || {
        ...createdEvent,
        device_id: payload.device_id || resolvedHw,
        sequence_number: seqNum,
        work_cycle_id: completionResult?.closedCycle?.id || null,
        cycle_started_at: completionResult?.timing.startedAtIso || null,
        cycle_completed_at: completionResult?.timing.completedAtIso || null,
        excluded_pause_seconds: completionResult ? completionResult.timing.excludedPauseSeconds : 0,
        actual_duration_seconds: completionResult ? completionResult.timing.actualProductiveSeconds : null,
        led_indicator: 'green',
        led_reason: greenReason,
        is_test_event: false,
      };

    if (deviceMapping?.id) {
      try {
        await client.query(`SAVEPOINT sp_hw_last_seen`);
        await client.query(
          `UPDATE hardware_device_mappings
           SET last_seen_at = NOW(),
               last_sequence_number = COALESCE($1, last_sequence_number),
               updated_at = NOW()
           WHERE id = $2`,
          [seqNum, deviceMapping.id]
        );
        await client.query(`RELEASE SAVEPOINT sp_hw_last_seen`);
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT sp_hw_last_seen`).catch(() => {});
        await client.query(`RELEASE SAVEPOINT sp_hw_last_seen`).catch(() => {});
      }
    }

    // Mirror into employee_performance_events for backwards-compatible live monitor display
    try {
      await client.query(
        `INSERT INTO employee_performance_events
         (emp_id, event_timestamp, created_at, source, device_id, idempotency_key, notes)
         VALUES ($1, $2, NOW(), $3, $4, $5, $6)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          empRow.emp_id,
          eventTime.toISOString(),
          source,
          resolvedHw,
          idempotencyKey || eventUid,
          payload.notes || `Operation #${assignment.operation_id} (${stdSnapshot} min/unit)`,
        ]
      );
    } catch {}

    // 7. Record atomic WIP ledger transaction if linked to a Production Order
    if (resolvedOrderId) {
      const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
      await client.query(
        `INSERT INTO wip_quantity_transactions
         (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, source_event_id, reference_id, performed_by, notes, created_at)
         VALUES ($1, $2, $3, $4, $5, 'component_completed', $6, $7, $8, $9, $10, NOW())`,
        [
          txCode,
          resolvedOrderId,
          assignment.product_id,
          assignment.operation_id,
          empRow.id,
          qty,
          createdEvent.id,
          eventUid,
          `hardware:${resolvedHw}`,
          'Automated button press completion',
        ]
      );
    }

    await client.query('COMMIT');

    // Broadcast SSE update strictly AFTER verified DB commit
    try {
      broadcastWorkEvent(
        {
          ...createdEvent,
          operation_code: assignment.operation_code || null,
          operation_name: assignment.operation_name || null,
          hardware_id: resolvedHw,
          assignment_id: assignment.id,
          assignment_status: completionResult?.updatedAssignment?.status || assignment.status,
          assigned_qty:
            completionResult?.updatedAssignment?.assigned_qty ??
            assignment.assigned_qty ??
            assignment.daily_target ??
            null,
          completed_qty: completionResult?.updatedAssignment?.completed_qty ?? assignment.completed_qty ?? null,
          remaining_qty: completionResult?.updatedAssignment?.remaining_qty ?? assignment.remaining_qty ?? null,
          work_status: completionResult
            ? completionResult.reachedTarget
              ? 'completed'
              : 'running'
            : undefined,
          latest_cycle_duration_seconds: completionResult ? completionResult.timing.actualProductiveSeconds : null,
          is_test_event: false,
        },
        empRow
      );
    } catch {}

    return {
      httpStatus: 201,
      success: true,
      is_duplicate: false,
      exception_queued: false,
      led_indicator: 'green',
      led_reason: greenReason,
      db_committed: true,
      message: 'Hardware production event verified and recorded.',
      data: {
        ...createdEvent,
        led_indicator: 'green',
        led_reason: greenReason,
        db_committed: true,
        assignment_progress: completionResult
          ? {
              assignment_id: completionResult.updatedAssignment.id,
              assignment_code: completionResult.updatedAssignment.assignment_code,
              status: completionResult.updatedAssignment.status,
              assigned_qty:
                completionResult.updatedAssignment.assigned_qty ??
                completionResult.updatedAssignment.daily_target ??
                null,
              completed_qty: Number(completionResult.updatedAssignment.completed_qty || 0),
              remaining_qty:
                completionResult.updatedAssignment.remaining_qty !== null && completionResult.updatedAssignment.remaining_qty !== undefined
                  ? Number(completionResult.updatedAssignment.remaining_qty)
                  : null,
              reached_target: completionResult.reachedTarget,
            }
          : null,
        work_cycle: completionResult
          ? {
              closed_cycle_id: completionResult.closedCycle.id,
              closed_cycle_code: completionResult.closedCycle.session_code,
              cycle_number: completionResult.closedCycle.cycle_number || 1,
              started_at: completionResult.timing.startedAtIso,
              completed_at: completionResult.timing.completedAtIso,
              total_elapsed_seconds: completionResult.timing.totalElapsedSeconds,
              excluded_pause_seconds: completionResult.timing.excludedPauseSeconds,
              actual_duration_seconds: completionResult.timing.actualProductiveSeconds,
              next_cycle_id: completionResult.nextCycle?.id || null,
              next_cycle_code: completionResult.nextCycle?.session_code || null,
              next_cycle_started_at: completionResult.nextCycle?.started_at || null,
            }
          : null,
      },
    };
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '42P01') {
      throw err;
    }
    const errMsg = err?.phase3Status
      ? err.message
      : 'Failed to commit hardware work completion event. No partial completion was saved.';
    return {
      httpStatus: err?.httpStatus || 500,
      success: false,
      is_duplicate: false,
      exception_queued: false,
      led_indicator: 'red',
      led_reason: errMsg,
      db_committed: false,
      message: errMsg,
      data: null,
    };
  } finally {
    client.release();
  }
}

/**
 * Helper: Computes server-side Performance Evaluation rows for a given period and filters.
 */
async function evaluateEmployeePerformanceReport(
  db: { query: DbClientLike['query'] },
  filters: {
    period: 'daily' | 'weekly' | 'monthly' | 'custom';
    startDate: string;
    endDate: string;
    employeeId?: number;
    departmentId?: number;
    productId?: number;
    operationId?: number;
    productionOrderId?: number;
    workstation?: string;
    shiftId?: number;
    supervisor?: string;
    qualityStatus?: string;
  }
) {
  const policy = await loadActiveScoringPolicy(db);
  const startIso = `${filters.startDate}T00:00:00.000Z`;
  const endIso = `${filters.endDate}T23:59:59.999Z`;

  // 1. Fetch active/filtered employees
  const empParams: any[] = [];
  let empSql = `
    SELECT pe.id, pe.emp_id, pe.first_name, pe.last_name, pe.department_id,
           COALESCE(d.name, pe.department, '') AS department_name,
           pe.hardware_id, pe.employee_type, pe.is_active
    FROM performance_employees pe
    LEFT JOIN departments d ON d.id = pe.department_id
    WHERE 1=1
  `;
  if (filters.employeeId) {
    empParams.push(filters.employeeId);
    empSql += ` AND pe.id = $${empParams.length}`;
  }
  if (filters.departmentId) {
    empParams.push(filters.departmentId);
    empSql += ` AND pe.department_id = $${empParams.length}`;
  }
  empSql += ` ORDER BY pe.emp_id ASC`;
  const empRes = await db.query(empSql, empParams);
  const employees = empRes.rows || [];
  if (employees.length === 0) {
    return {
      policy,
      records: [],
      operation_summary: [],
      daily_trends: [],
      best_performers_by_operation: [],
    };
  }

  // 2. Fetch accepted hardware production events in date range
  const evParams: any[] = [startIso, endIso];
  let evSql = `
    SELECT e.employee_id, e.operation_id, e.product_id, e.production_order_id,
           e.shift_id, e.workstation, e.quantity, e.standard_time_snapshot_minutes,
           e.event_timestamp,
           mo.operation_code, mo.name AS operation_name, mo.uom, mo.standard_time_minutes AS current_std_min,
           COALESCE(p.name, p.product_name, '') AS product_name,
           a.supervisor_name
    FROM hardware_production_events e
    JOIN manufacturing_operations mo ON mo.id = e.operation_id
    LEFT JOIN products p ON p.id = e.product_id
    LEFT JOIN employee_operation_assignments a ON a.id = e.assignment_id
    WHERE e.processing_status IN ('accepted', 'resolved_accepted')
      AND e.event_timestamp >= $1::timestamptz
      AND e.event_timestamp <= $2::timestamptz
  `;
  if (filters.employeeId) {
    evParams.push(filters.employeeId);
    evSql += ` AND e.employee_id = $${evParams.length}`;
  }
  if (filters.departmentId) {
    evParams.push(filters.departmentId);
    evSql += ` AND e.department_id = $${evParams.length}`;
  }
  if (filters.productId) {
    evParams.push(filters.productId);
    evSql += ` AND e.product_id = $${evParams.length}`;
  }
  if (filters.operationId) {
    evParams.push(filters.operationId);
    evSql += ` AND e.operation_id = $${evParams.length}`;
  }
  if (filters.productionOrderId) {
    evParams.push(filters.productionOrderId);
    evSql += ` AND e.production_order_id = $${evParams.length}`;
  }
  if (filters.workstation) {
    evParams.push(`%${filters.workstation}%`);
    evSql += ` AND e.workstation ILIKE $${evParams.length}`;
  }
  if (filters.shiftId) {
    evParams.push(filters.shiftId);
    evSql += ` AND e.shift_id = $${evParams.length}`;
  }
  if (filters.supervisor) {
    evParams.push(`%${filters.supervisor}%`);
    evSql += ` AND COALESCE(a.supervisor_name, '') ILIKE $${evParams.length}`;
  }
  const evRes = await db.query(evSql, evParams);
  const events = evRes.rows || [];

  // 3. Fetch quality inspections in date range (including rework_minutes)
  const qcParams: any[] = [startIso, endIso];
  let qcSql = `
    SELECT employee_id, COALESCE(responsible_operation_id, operation_id) AS operation_id,
           product_id, production_order_id,
           submitted_qty, inspected_qty, first_pass_accepted_qty,
           rejected_qty, rework_qty, accepted_after_rework_qty, pending_inspection_qty,
           COALESCE(rework_minutes, 0) AS rework_minutes,
           rework_status, inspected_at
    FROM operation_quality_inspections
    WHERE inspection_scope = 'component'
      AND inspected_at >= $1::timestamptz
      AND inspected_at <= $2::timestamptz
  `;
  if (filters.employeeId) {
    qcParams.push(filters.employeeId);
    qcSql += ` AND employee_id = $${qcParams.length}`;
  }
  if (filters.productId) {
    qcParams.push(filters.productId);
    qcSql += ` AND product_id = $${qcParams.length}`;
  }
  if (filters.operationId) {
    qcParams.push(filters.operationId);
    qcSql += ` AND COALESCE(responsible_operation_id, operation_id) = $${qcParams.length}`;
  }
  if (filters.productionOrderId) {
    qcParams.push(filters.productionOrderId);
    qcSql += ` AND production_order_id = $${qcParams.length}`;
  }
  const qcRes = await db.query(qcSql, qcParams);
  const inspections = qcRes.rows || [];

  // 4. Fetch shift definitions, employee shift schedules, holidays, overlapping assignments, and verified task timing sessions
  const [shiftRes, empShiftRes, holidayRes, assignOverlapRes, taskSessRes, dtRes] = await Promise.all([
    db.query(`SELECT id, gross_minutes, break_minutes, available_productive_minutes, working_days FROM manufacturing_shifts WHERE is_active = TRUE`),
    db
      .query(
        `SELECT employee_id, shift_id, effective_from, effective_to
         FROM employee_shift_assignments
         WHERE is_active = TRUE`
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT holiday_date, name, is_planned_shutdown
         FROM manufacturing_holidays
         WHERE holiday_date >= $1::date AND holiday_date <= $2::date`,
        [startIso.slice(0, 10), endIso.slice(0, 10)]
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT employee_id, operation_id, product_id, shift_id, workstation, start_at, end_at
         FROM employee_operation_assignments
         WHERE start_at <= $2::timestamptz
           AND (end_at IS NULL OR end_at >= $1::timestamptz)`,
        [startIso, endIso]
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT employee_id, operation_id, product_id, DATE(started_at) AS work_date,
                SUM(accumulated_active_seconds) AS total_active_seconds
         FROM task_time_sessions
         WHERE status = 'completed'
           AND accumulated_active_seconds > 0
           AND started_at >= $1::timestamptz
           AND started_at <= $2::timestamptz
         GROUP BY employee_id, operation_id, product_id, DATE(started_at)`,
        [startIso, endIso]
      )
      .catch(() => ({ rows: [] })),
    db.query(
      `SELECT employee_id, department_id, workstation, scope_type, affected_employee_ids,
              start_at, end_at, duration_minutes
       FROM production_downtime_logs
       WHERE is_approved = TRUE
         AND start_at <= $2::timestamptz
         AND COALESCE(end_at, start_at + (COALESCE(duration_minutes, 0) * INTERVAL '1 minute')) >= $1::timestamptz`,
      [startIso, endIso]
    ),
  ]);

  const shiftMinMap = new Map<number, number>();
  const shiftDetailMap = new Map<number, { gross: number; brk: number; avail: number }>();
  let fallbackShiftMinutes = 0;
  let fallbackShiftGross = 0;
  let fallbackShiftBreak = 0;
  for (const s of shiftRes.rows || []) {
    const avail = Number(s.available_productive_minutes) || 0;
    const gross = Number(s.gross_minutes) || avail;
    const brk = Number(s.break_minutes) || Math.max(0, gross - avail);
    shiftMinMap.set(Number(s.id), avail);
    shiftDetailMap.set(Number(s.id), { gross, brk, avail });
    if (fallbackShiftMinutes === 0 && avail > 0) {
      fallbackShiftMinutes = avail;
      fallbackShiftGross = gross;
      fallbackShiftBreak = brk;
    }
  }

  const empShiftSchedules = empShiftRes.rows || [];
  const holidayDateSet = new Set<string>(
    (holidayRes.rows || []).map((h: any) => new Date(h.holiday_date).toISOString().slice(0, 10))
  );
  const assignmentsInRange = assignOverlapRes.rows || [];
  const taskSessionsInRange = taskSessRes.rows || [];
  const rawDowntimeRows = dtRes.rows || [];

  const resolveEmployeeShiftForDay = (empId: number, dayKey: string, eventShiftId?: number | null) => {
    if (eventShiftId && shiftDetailMap.has(Number(eventShiftId))) {
      return { ...shiftDetailMap.get(Number(eventShiftId))!, configured: true };
    }
    const scheduled = empShiftSchedules.find((s: any) => {
      if (Number(s.employee_id) !== empId) return false;
      const fromStr = s.effective_from ? new Date(s.effective_from).toISOString().slice(0, 10) : '0000-01-01';
      const toStr = s.effective_to ? new Date(s.effective_to).toISOString().slice(0, 10) : '9999-12-31';
      return dayKey >= fromStr && dayKey <= toStr;
    });
    if (scheduled && shiftDetailMap.has(Number(scheduled.shift_id))) {
      return { ...shiftDetailMap.get(Number(scheduled.shift_id))!, configured: true };
    }
    if (fallbackShiftMinutes > 0) {
      return { gross: fallbackShiftGross, brk: fallbackShiftBreak, avail: fallbackShiftMinutes, configured: false };
    }
    return { gross: 480, brk: 0, avail: 480, configured: false };
  };

  // Helper: computes non-overlapping approved downtime for an employee on a specific day
  // merging employee-specific, affected_employee_ids, shared workstation, and department downtime.
  const getEmployeeDayDowntimeMinutes = (
    empId: number,
    deptId: number | null | undefined,
    dayKey: string,
    empWorkstations: Set<string>
  ): number => {
    const dayStartMs = new Date(`${dayKey}T00:00:00.000Z`).getTime();
    const dayEndMs = new Date(`${dayKey}T23:59:59.999Z`).getTime();
    let legacyTotal = 0;
    const intervals: Array<{ start_at: string; end_at?: string | null; duration_minutes?: number | null }> = [];

    for (const d of rawDowntimeRows) {
      // Backwards compatibility for pre-aggregated mock rows ({ employee_id, work_date, total_downtime })
      if (d.total_downtime !== undefined && !d.start_at) {
        const dKey = d.work_date ? new Date(d.work_date).toISOString().slice(0, 10) : '';
        if (Number(d.employee_id) === empId && dKey === dayKey) {
          legacyTotal += Number(d.total_downtime || 0);
        }
        continue;
      }

      const matchesEmp = Number(d.employee_id) === empId;
      const matchesAffected =
        Array.isArray(d.affected_employee_ids) && d.affected_employee_ids.map(Number).includes(empId);
      const matchesWs =
        d.scope_type === 'workstation' &&
        d.workstation &&
        empWorkstations.has(String(d.workstation).trim().toUpperCase());
      const matchesDept =
        d.scope_type === 'department' && deptId && Number(d.department_id) === Number(deptId);

      if (matchesEmp || matchesAffected || matchesWs || matchesDept) {
        intervals.push({
          start_at: d.start_at,
          end_at: d.end_at,
          duration_minutes: d.duration_minutes ? Number(d.duration_minutes) : null,
        });
      }
    }

    if (intervals.length === 0) return round2(legacyTotal);
    const merged = computeNonOverlappingDowntimeMinutes(intervals, dayStartMs, dayEndMs);
    return round2(merged.total_minutes + legacyTotal);
  };

  // 6. Aggregate per employee -> per (operation, product, snapshotStd) segment + per work_date
  const operationRollup = new Map<
    number,
    {
      operation_id: number;
      operation_code: string;
      operation_name: string;
      submitted_qty: number;
      accepted_qty: number;
      rejected_qty: number;
      rework_qty: number;
      std_minutes_earned_gross: number;
      std_minutes_earned_accepted: number;
      employee_ids: Set<number>;
    }
  >();

  // Global daily trend accumulator
  const trendByDate = new Map<
    string,
    {
      date: string;
      prodSum: number;
      prodCount: number;
      qualSum: number;
      qualCount: number;
      consistentCount: number;
      eligibleCount: number;
      submitted_qty: number;
      accepted_qty: number;
      employeeIds: Set<number>;
    }
  >();

  // Per-operation candidate ranking for Best Performer in Each Operation
  const bestByOperation = new Map<
    number,
    {
      operation_id: number;
      operation_code: string;
      operation_name: string;
      employee_id: number;
      emp_id: string;
      employee_name: string;
      department: string;
      submitted_qty: number;
      accepted_qty: number;
      productivity_pct: number;
      quality_pct: number | null;
      final_score: number;
      scoring_band: string;
      is_provisional: boolean;
    }
  >();

  const evaluatedRecords: any[] = [];

  for (const emp of employees) {
    const empEvents = events.filter((e: any) => Number(e.employee_id) === Number(emp.id));
    const empQc = inspections.filter((q: any) => Number(q.employee_id) === Number(emp.id));
    const empAssigns = assignmentsInRange.filter((a: any) => Number(a.employee_id) === Number(emp.id));
    const empSessions = taskSessionsInRange.filter((ts: any) => Number(ts.employee_id) === Number(emp.id));

    if (empEvents.length === 0 && empQc.length === 0) {
      continue;
    }

    // Group distinct eligible working days from actual recorded work
    const daySet = new Set<string>();
    const dayShiftMin = new Map<string, number>();
    const dayHasConfiguredShift = new Set<string>();
    const dayStdMinAccepted = new Map<string, number>();
    const dayStdMinGross = new Map<string, number>();
    const daySubmitted = new Map<string, number>();
    const dayAccepted = new Map<string, number>();
    // Track per-day segment keys for honest duration-based shift allocation
    const daySegKeys = new Map<string, Set<string>>();

    // Segment map keyed by operation_id + product_id + standard_time_snapshot
    const segMap = new Map<string, OperationWorkSegment>();

    const empWorkstations = new Set<string>();
    for (const ev of empEvents) {
      if (ev.workstation) empWorkstations.add(String(ev.workstation).trim().toUpperCase());
    }
    for (const asgn of empAssigns) {
      if (asgn.workstation) empWorkstations.add(String(asgn.workstation).trim().toUpperCase());
    }

    const dayGrossMin = new Map<string, number>();
    const dayBreakMin = new Map<string, number>();
    const dayDowntimeMin = new Map<string, number>();
    let workedHolidayDays = 0;

    for (const ev of empEvents) {
      const dayKey = new Date(ev.event_timestamp).toISOString().slice(0, 10);
      daySet.add(dayKey);
      const shiftSpec = resolveEmployeeShiftForDay(Number(emp.id), dayKey, ev.shift_id);
      if (shiftSpec.configured) dayHasConfiguredShift.add(dayKey);
      if (!dayShiftMin.has(dayKey)) {
        if (holidayDateSet.has(dayKey)) workedHolidayDays++;
        const dt = getEmployeeDayDowntimeMinutes(Number(emp.id), emp.department_id, dayKey, empWorkstations);
        dayGrossMin.set(dayKey, shiftSpec.gross);
        dayBreakMin.set(dayKey, shiftSpec.brk);
        dayDowntimeMin.set(dayKey, dt);
        dayShiftMin.set(dayKey, Math.max(1, shiftSpec.avail - dt));
      }

      const stdMin = Number(ev.standard_time_snapshot_minutes || ev.current_std_min || 1);
      const qty = Number(ev.quantity || 1);
      const segKey = `${ev.operation_id}:${ev.product_id || 0}:${stdMin}`;

      let seg = segMap.get(segKey);
      if (!seg) {
        seg = {
          operation_id: Number(ev.operation_id),
          operation_code: String(ev.operation_code),
          operation_name: String(ev.operation_name),
          product_id: ev.product_id ? Number(ev.product_id) : null,
          product_name: ev.product_name || null,
          uom: String(ev.uom || 'Piece'),
          standard_time_minutes: stdMin,
          available_productive_minutes: 0,
          submitted_qty: 0,
          first_pass_accepted_qty: 0,
          rejected_qty: 0,
          rework_qty: 0,
          accepted_after_rework_qty: 0,
          pending_inspection_qty: 0,
          rework_minutes: 0,
        };
        segMap.set(segKey, seg);
      }
      seg.submitted_qty += qty;
      daySubmitted.set(dayKey, (daySubmitted.get(dayKey) || 0) + qty);
      dayStdMinGross.set(dayKey, (dayStdMinGross.get(dayKey) || 0) + qty * stdMin);
      if (!daySegKeys.has(dayKey)) daySegKeys.set(dayKey, new Set());
      daySegKeys.get(dayKey)!.add(segKey);
    }

    // Merge QC inspection records into segments without double-counting
    const qcUsedOpProd = new Set<string>();
    const lastProductionDay =
      daySet.size > 0 ? Array.from(daySet).sort()[daySet.size - 1] : null;
    for (const q of empQc) {
      const inspectedDayKey = new Date(q.inspected_at).toISOString().slice(0, 10);
      // Do not inflate an employee's productive working days when QC happens on a later day than production
      const dayKey =
        empEvents.length > 0 && !daySet.has(inspectedDayKey) && lastProductionDay
          ? lastProductionDay
          : inspectedDayKey;
      if (!daySet.has(dayKey)) {
        daySet.add(dayKey);
      }
      if (!dayShiftMin.has(dayKey)) {
        const shiftSpec = resolveEmployeeShiftForDay(Number(emp.id), dayKey, null);
        if (shiftSpec.configured) dayHasConfiguredShift.add(dayKey);
        if (holidayDateSet.has(dayKey)) workedHolidayDays++;
        const dt = getEmployeeDayDowntimeMinutes(Number(emp.id), emp.department_id, dayKey, empWorkstations);
        dayGrossMin.set(dayKey, shiftSpec.gross);
        dayBreakMin.set(dayKey, shiftSpec.brk);
        dayDowntimeMin.set(dayKey, dt);
        dayShiftMin.set(dayKey, Math.max(1, shiftSpec.avail - dt));
      }

      // Find matching segment by operation_id + product_id
      let targetSeg: OperationWorkSegment | undefined;
      for (const s of segMap.values()) {
        if (s.operation_id === Number(q.operation_id) && (!q.product_id || s.product_id === Number(q.product_id) || !s.product_id)) {
          targetSeg = s;
          break;
        }
      }
      if (targetSeg) {
        qcUsedOpProd.add(`${targetSeg.operation_id}:${targetSeg.product_id || 0}`);
        targetSeg.first_pass_accepted_qty += Number(q.first_pass_accepted_qty || 0);
        targetSeg.rejected_qty += Number(q.rejected_qty || 0);
        targetSeg.rework_qty += Number(q.rework_qty || 0);
        targetSeg.accepted_after_rework_qty += Number(q.accepted_after_rework_qty || 0);
        targetSeg.pending_inspection_qty += Number(q.pending_inspection_qty || 0);
        targetSeg.rework_minutes = round2((targetSeg.rework_minutes || 0) + Number(q.rework_minutes || 0));
        const acceptedInQc = Number(q.first_pass_accepted_qty || 0) + Number(q.accepted_after_rework_qty || 0);
        dayAccepted.set(dayKey, (dayAccepted.get(dayKey) || 0) + acceptedInQc);
        dayStdMinAccepted.set(
          dayKey,
          (dayStdMinAccepted.get(dayKey) || 0) + acceptedInQc * targetSeg.standard_time_minutes
        );
      }
    }

    // Allocate available productive minutes across multi-operation segments HONESTLY by:
    // 1. Verified completed task timing sessions (if recorded), OR
    // 2. Actual overlapping operation assignment durations per day (never circularly by output!), OR
    // 3. Equal split across segments active on that day when no duration metadata exists.
    let usedVerifiedTaskSessions = false;
    const segAllocatedMinutes = new Map<string, number>();

    for (const dayKey of daySet) {
      const dayStartMs = new Date(`${dayKey}T00:00:00.000Z`).getTime();
      const dayEndMs = new Date(`${dayKey}T23:59:59.999Z`).getTime();
      const dayAvail = dayShiftMin.get(dayKey) || fallbackShiftMinutes || 480;
      const activeKeys = Array.from(daySegKeys.get(dayKey) || []);
      if (activeKeys.length === 0) continue;

      const daySessionRows = empSessions.filter(
        (ts: any) => new Date(ts.work_date).toISOString().slice(0, 10) === dayKey
      );

      if (daySessionRows.length > 0) {
        let daySessMinsTotal = 0;
        const perKeySess = new Map<string, number>();
        for (const k of activeKeys) {
          const seg = segMap.get(k)!;
          const matchingSec = daySessionRows
            .filter(
              (ts: any) =>
                Number(ts.operation_id) === seg.operation_id &&
                (!seg.product_id || !ts.product_id || Number(ts.product_id) === seg.product_id)
            )
            .reduce((acc: number, ts: any) => acc + Number(ts.total_active_seconds || 0), 0);
          if (matchingSec > 0) {
            const mins = round2(matchingSec / 60);
            perKeySess.set(k, mins);
            daySessMinsTotal += mins;
          }
        }
        if (daySessMinsTotal > 0) {
          usedVerifiedTaskSessions = true;
          dayShiftMin.set(dayKey, round2(daySessMinsTotal));
          for (const [k, mins] of perKeySess.entries()) {
            segAllocatedMinutes.set(k, round2((segAllocatedMinutes.get(k) || 0) + mins));
          }
          continue;
        }
      }

      // Compute actual assignment overlap durations for each active segment on this day
      const segDurationInputs = activeKeys.map((k) => {
        const seg = segMap.get(k)!;
        let overlapMins = 0;
        for (const a of empAssigns) {
          if (Number(a.operation_id) !== seg.operation_id) continue;
          if (seg.product_id && a.product_id && Number(a.product_id) !== seg.product_id) continue;
          const aStart = Math.max(dayStartMs, new Date(a.start_at).getTime());
          const aEnd = Math.min(dayEndMs, a.end_at ? new Date(a.end_at).getTime() : dayEndMs);
          if (aEnd > aStart) {
            overlapMins += (aEnd - aStart) / 60000;
          }
        }
        return { key: k, duration_minutes: overlapMins };
      });

      const allocated = allocateMultiOperationShiftMinutes(dayAvail, segDurationInputs);
      for (const [k, mins] of allocated.entries()) {
        segAllocatedMinutes.set(k, round2((segAllocatedMinutes.get(k) || 0) + mins));
      }
    }

    const totalAvailMinutes = round2(Array.from(dayShiftMin.values()).reduce((a, b) => a + b, 0));
    const segments = Array.from(segMap.values());

    for (const [k, seg] of segMap.entries()) {
      seg.available_productive_minutes = round2(
        segAllocatedMinutes.get(k) || totalAvailMinutes / Math.max(1, segments.length)
      );
      if (!qcUsedOpProd.has(`${seg.operation_id}:${seg.product_id || 0}`)) {
        // No QC inspection submitted yet for this operation -> pending inspection (never auto-rejected)
        seg.pending_inspection_qty = seg.submitted_qty;
      }
    }

    const timeBasis: TimeBasisType = usedVerifiedTaskSessions
      ? 'verified_task_session'
      : dayHasConfiguredShift.size > 0 || fallbackShiftMinutes > 0
      ? 'scheduled_assignment_shift'
      : 'policy_default_shift';

    // Build daily consistency summaries across eligible working days
    const dailySummaries: DailyDaySummary[] = Array.from(daySet)
      .sort()
      .map((dayKey) => {
        const avail = dayShiftMin.get(dayKey) || 1;
        const sub = daySubmitted.get(dayKey) || 0;
        const acc = dayAccepted.get(dayKey) || 0;
        const stdAcc = dayStdMinAccepted.get(dayKey) || 0;
        const stdGross = dayStdMinGross.get(dayKey) || 0;
        const dayProd =
          policy.productivity_metric_mode === 'accepted_output'
            ? round2((stdAcc / avail) * 100)
            : round2((stdGross / avail) * 100);
        const dayQual = sub > 0 && acc > 0 ? round2((Math.min(sub, acc) / sub) * 100) : null;

        // Accumulate daily trend series
        let trend = trendByDate.get(dayKey);
        if (!trend) {
          trend = {
            date: dayKey,
            prodSum: 0,
            prodCount: 0,
            qualSum: 0,
            qualCount: 0,
            consistentCount: 0,
            eligibleCount: 0,
            submitted_qty: 0,
            accepted_qty: 0,
            employeeIds: new Set<number>(),
          };
          trendByDate.set(dayKey, trend);
        }
        trend.prodSum += dayProd;
        trend.prodCount += 1;
        if (dayQual !== null) {
          trend.qualSum += dayQual;
          trend.qualCount += 1;
        }
        trend.eligibleCount += 1;
        const metP = dayProd >= policy.consistency_min_productivity_pct;
        const metQ = dayQual === null || dayQual >= policy.consistency_min_quality_pct;
        if (metP && metQ) trend.consistentCount += 1;
        trend.submitted_qty += sub;
        trend.accepted_qty += acc;
        trend.employeeIds.add(Number(emp.id));

        return {
          work_date: dayKey,
          eligible_working_day: true,
          productivity_pct: dayProd,
          quality_pct: dayQual,
        };
      });

    const scored = calculateFairEmployeeScore({
      employee_id: Number(emp.id),
      emp_id: String(emp.emp_id),
      employee_name: `${emp.first_name || ''} ${emp.last_name || ''}`.trim() || emp.emp_id,
      department: String(emp.department_name || ''),
      segments,
      total_available_productive_minutes: totalAvailMinutes,
      daily_summaries: dailySummaries,
      period_type: filters.period,
      policy,
      time_basis: timeBasis,
    });

    // Optional quality status filter
    if (filters.qualityStatus && filters.qualityStatus !== 'all') {
      if (filters.qualityStatus === 'has_rejections' && scored.total_rejected_qty <= 0) continue;
      if (filters.qualityStatus === 'has_rework' && scored.total_rework_qty <= 0) continue;
      if (filters.qualityStatus === 'pending_qc' && scored.total_pending_inspection_qty <= 0) continue;
      if (filters.qualityStatus === 'clean_pass' && (scored.total_rejected_qty > 0 || scored.total_rework_qty > 0)) continue;
    }

    const totalScheduledGrossMinutes = round2(Array.from(dayGrossMin.values()).reduce((a, b) => a + b, 0));
    const totalScheduledBreakMinutes = round2(Array.from(dayBreakMin.values()).reduce((a, b) => a + b, 0));
    const totalApprovedDowntimeMinutes = round2(Array.from(dayDowntimeMin.values()).reduce((a, b) => a + b, 0));

    evaluatedRecords.push({
      ...scored,
      scheduled_working_minutes: totalScheduledGrossMinutes,
      scheduled_break_minutes: totalScheduledBreakMinutes,
      approved_downtime_minutes: totalApprovedDowntimeMinutes,
      eligible_available_productive_minutes: totalAvailMinutes,
      worked_holiday_days: workedHolidayDays,
    });

    // Update operation-wise rollup & Best Performer per Operation
    for (const seg of scored.segments) {
      let op = operationRollup.get(seg.operation_id);
      if (!op) {
        op = {
          operation_id: seg.operation_id,
          operation_code: seg.operation_code,
          operation_name: seg.operation_name,
          submitted_qty: 0,
          accepted_qty: 0,
          rejected_qty: 0,
          rework_qty: 0,
          std_minutes_earned_gross: 0,
          std_minutes_earned_accepted: 0,
          employee_ids: new Set<number>(),
        };
        operationRollup.set(seg.operation_id, op);
      }
      op.submitted_qty += seg.submitted_qty;
      op.accepted_qty += seg.final_accepted_qty;
      op.rejected_qty += seg.rejected_qty;
      op.rework_qty += seg.rework_qty;
      op.std_minutes_earned_gross += seg.standard_minutes_earned_gross;
      op.std_minutes_earned_accepted += seg.standard_minutes_earned_accepted;
      op.employee_ids.add(scored.employee_id);

      const segProdPct =
        policy.productivity_metric_mode === 'accepted_output'
          ? seg.accepted_productivity_pct
          : seg.gross_productivity_pct;
      const existingBest = bestByOperation.get(seg.operation_id);
      const isBetter =
        !existingBest ||
        scored.final_score > existingBest.final_score ||
        (scored.final_score === existingBest.final_score && segProdPct > existingBest.productivity_pct);
      if (isBetter) {
        bestByOperation.set(seg.operation_id, {
          operation_id: seg.operation_id,
          operation_code: seg.operation_code,
          operation_name: seg.operation_name,
          employee_id: scored.employee_id,
          emp_id: scored.emp_id,
          employee_name: scored.employee_name,
          department: scored.department,
          submitted_qty: seg.submitted_qty,
          accepted_qty: seg.final_accepted_qty,
          productivity_pct: segProdPct,
          quality_pct: seg.final_acceptance_pct,
          final_score: scored.final_score,
          scoring_band: scored.scoring_band,
          is_provisional: scored.is_provisional,
        });
      }
    }
  }

  const daily_trends = Array.from(trendByDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => ({
      date: t.date,
      avg_productivity_pct: t.prodCount > 0 ? round2(t.prodSum / t.prodCount) : 0,
      avg_quality_pct: t.qualCount > 0 ? round2(t.qualSum / t.qualCount) : null,
      consistency_rate_pct: t.eligibleCount > 0 ? round2((t.consistentCount / t.eligibleCount) * 100) : 0,
      submitted_qty: round4(t.submitted_qty),
      accepted_qty: round4(t.accepted_qty),
      active_employees: t.employeeIds.size,
    }));

  return {
    policy,
    records: evaluatedRecords,
    operation_summary: Array.from(operationRollup.values()).map((o) => ({
      operation_id: o.operation_id,
      operation_code: o.operation_code,
      operation_name: o.operation_name,
      employees_count: o.employee_ids.size,
      submitted_qty: round4(o.submitted_qty),
      accepted_qty: round4(o.accepted_qty),
      rejected_qty: round4(o.rejected_qty),
      rework_qty: round4(o.rework_qty),
      std_minutes_earned_gross: round2(o.std_minutes_earned_gross),
      std_minutes_earned_accepted: round2(o.std_minutes_earned_accepted),
    })),
    daily_trends,
    best_performers_by_operation: Array.from(bestByOperation.values()).sort(
      (a, b) => b.final_score - a.final_score
    ),
  };
}

/**
 * Helper: Loads full Group Production Readiness for one Production Order.
 */
async function loadProductionOrderReadiness(db: { query: DbClientLike['query'] }, orderId: number) {
  const woRes = await db.query(
    `SELECT wo.id, COALESCE(wo.wo_number, wo.work_order_number, 'WO-' || wo.id) AS order_number,
            wo.product_id, COALESCE(p.name, p.product_name, 'Product #' || wo.product_id) AS product_name,
            COALESCE(wo.planned_quantity, wo.planned_qty, 0) AS target_qty,
            wo.status, wo.scheduled_start_date, wo.scheduled_end_date
     FROM work_orders wo
     LEFT JOIN products p ON p.id = wo.product_id
     WHERE wo.id = $1
     LIMIT 1`,
    [orderId]
  );
  if (!woRes.rows || woRes.rows.length === 0) return null;
  const wo = woRes.rows[0];

  const reqRes = await db.query(
    `SELECT pos.operation_id, mo.operation_code, mo.name AS operation_name,
            pos.component_name, pos.required_qty_per_unit,
            COALESCE(pos.standard_time_override_minutes, mo.standard_time_minutes) AS standard_time_minutes,
            pos.sequence_order, pos.is_mandatory, pos.is_assembly_stage
     FROM product_operation_structures pos
     JOIN manufacturing_operations mo ON mo.id = pos.operation_id
     WHERE pos.product_id = $1 AND pos.is_active = TRUE
     ORDER BY pos.sequence_order ASC, pos.id ASC`,
    [wo.product_id]
  );

  const requirements: ProductOperationRequirement[] = (reqRes.rows || []).map((r: any) => ({
    operation_id: Number(r.operation_id),
    operation_code: String(r.operation_code),
    operation_name: String(r.operation_name),
    component_name: String(r.component_name),
    required_qty_per_unit: Number(r.required_qty_per_unit),
    standard_time_minutes: Number(r.standard_time_minutes),
    sequence_order: Number(r.sequence_order),
    is_mandatory: Boolean(r.is_mandatory),
    is_assembly_stage: Boolean(r.is_assembly_stage),
  }));

  // Aggregate WIP ledger strictly for THIS production_order_id (prevents cross-order double counting!)
  const wipRes = await db.query(
    `SELECT operation_id, tx_type, COALESCE(SUM(quantity), 0) AS total_qty
     FROM wip_quantity_transactions
     WHERE production_order_id = $1 AND operation_id IS NOT NULL
     GROUP BY operation_id, tx_type`,
    [orderId]
  );

  const wipMap = new Map<number, OperationWipSnapshot>();
  const ensureWip = (opId: number): OperationWipSnapshot => {
    let w = wipMap.get(opId);
    if (!w) {
      w = {
        operation_id: opId,
        completed_qty: 0,
        quality_approved_qty: 0,
        pending_inspection_qty: 0,
        rejected_qty: 0,
        rework_qty: 0,
        transferred_qty: 0,
        consumed_in_assembly_qty: 0,
      };
      wipMap.set(opId, w);
    }
    return w;
  };

  for (const row of wipRes.rows || []) {
    const w = ensureWip(Number(row.operation_id));
    const q = Number(row.total_qty || 0);
    switch (row.tx_type) {
      case 'component_completed':
        w.completed_qty += q;
        break;
      case 'component_qc_accepted':
      case 'component_rework_accepted':
        w.quality_approved_qty += q;
        break;
      case 'component_qc_rejected':
        w.rejected_qty += q;
        break;
      case 'component_rework_started':
        w.rework_qty += q;
        break;
      case 'transferred_next':
        w.transferred_qty += q;
        break;
      case 'consumed_in_assembly':
        w.consumed_in_assembly_qty += q;
        break;
      case 'manual_correction':
        w.quality_approved_qty += q;
        break;
    }
  }

  for (const w of wipMap.values()) {
    w.pending_inspection_qty = Math.max(0, round4(w.completed_qty - w.quality_approved_qty - w.rejected_qty - w.rework_qty));
  }

  // Load assembly & finished inspection totals for THIS production order
  const asmRes = await db.query(
    `SELECT COALESCE(SUM(assembled_qty), 0) AS assembled_qty,
            COALESCE(SUM(final_approved_qty), 0) AS final_approved_qty,
            COALESCE(SUM(final_rejected_qty), 0) AS final_rejected_qty,
            COALESCE(SUM(rework_required_qty), 0) AS rework_required_qty
     FROM production_assembly_records
     WHERE production_order_id = $1`,
    [orderId]
  );
  const asm = asmRes.rows[0] || {};

  return calculateProductionOrderReadiness({
    production_order_id: Number(wo.id),
    order_number: String(wo.order_number),
    product_id: Number(wo.product_id),
    product_name: String(wo.product_name),
    target_qty: Number(wo.target_qty || 0),
    requirements,
    wip_by_operation: wipMap,
    assembled_qty: Number(asm.assembled_qty || 0),
    final_approved_finished_qty: Number(asm.final_approved_qty || 0),
    final_rejected_qty: Number(asm.final_rejected_qty || 0),
    rework_required_qty: Number(asm.rework_required_qty || 0),
  });
}

function enrichOperationRow(row: any) {
  if (!row) return row;
  const unit = normalizeTimeUnit(row.time_unit);
  const rawVal = Number(row.standard_time_value);
  const mins = Number(row.standard_time_minutes);
  const secs = Number(row.standard_time_seconds);
  const computedSecs =
    Number.isFinite(secs) && secs > 0
      ? secs
      : Number.isFinite(rawVal) && rawVal > 0
      ? convertStandardTimeToSeconds(rawVal, unit)
      : Number.isFinite(mins) && mins > 0
      ? convertStandardTimeToSeconds(mins, 'Minutes')
      : 0;
  const computedMins =
    Number.isFinite(mins) && mins > 0
      ? mins
      : Number.isFinite(rawVal) && rawVal > 0
      ? sharedConvertToMinutes(rawVal, unit)
      : 0;
  return {
    ...row,
    time_unit: unit,
    standard_time_value: Number.isFinite(rawVal) && rawVal > 0 ? rawVal : unit === 'Seconds' ? computedSecs : computedMins,
    standard_time_minutes: computedMins,
    standard_time_seconds: computedSecs,
    effective_from: row.effective_from || row.created_at || null,
  };
}

async function resolveActiveDepartment(
  client: DbClientLike,
  departmentId: number | null
): Promise<{ ok: true; id: number; name: string } | { ok: false; message: string; status: number }> {
  if (!departmentId || !Number.isInteger(departmentId) || departmentId <= 0) {
    return { ok: false, status: 400, message: 'Department is required. Select an active existing department.' };
  }
  const dRes = await client.query(`SELECT id, name, is_active FROM departments WHERE id = $1 LIMIT 1`, [departmentId]);
  if (dRes.rows && dRes.rows.length > 0) {
    const row = dRes.rows[0];
    if (row.is_active === false) {
      return { ok: false, status: 400, message: 'Selected department is inactive. Choose an active department.' };
    }
    return { ok: true, id: Number(row.id), name: String(row.name || '') };
  }
  const allStoreDepts = store.getDepartments() || [];
  const storeDept = allStoreDepts.find((d: any) => Number(d.id) === Number(departmentId));
  if (!storeDept) {
    return { ok: false, status: 400, message: 'Selected department was not found.' };
  }
  if (String(storeDept.status || 'active').toLowerCase() === 'inactive' || (storeDept as any).is_active === false) {
    return { ok: false, status: 400, message: 'Selected department is inactive. Choose an active department.' };
  }
  const syncRes = await client.query(
    `INSERT INTO departments (id, code, name, description, is_active, created_at, updated_at)
     VALUES ($1, $2, $3, $4, TRUE, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_active = TRUE
     RETURNING id, name`,
    [storeDept.id, storeDept.code, storeDept.name, storeDept.description || '']
  );
  return { ok: true, id: Number(syncRes.rows[0].id), name: String(syncRes.rows[0].name || '') };
}

export function createOperationsPerformanceRouter(deps: RouterDeps) {
  const router = express.Router();
  const { authenticateToken, requirePermission } = deps;

  const requireAnyPermission = (codes: string[]) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized.' });
    }
    const access = resolveOperationsAccess(req);
    if (!access.hasActiveRole) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: No active role assigned. Contact your administrator.',
      });
    }
    if (access.isSuperAdmin || access.permissions.has('*') || codes.some((c) => access.permissions.has(c))) {
      return next();
    }
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You do not have permission to access this operations resource.',
    });
  };

  const READ_SCOPED_PERMS = ['operations.view', 'performance.view', 'performance.view_department', 'performance.view_self'];
  const PERFORMANCE_REPORTS_VIEW_PERMS = [
    'operations.performance.view',
    'reports.employee_performance.view',
    'performance.view',
    'performance.view_department',
    'dashboard.employee_performance.view',
  ];
  const REWARDS_VIEW_PERMS = [
    'operations.rewards.view',
    'operations.rewards.manage',
    'operations.rewards.approve',
    'dashboard.rewards.view',
  ];

  // =========================================================================
  // 1. HARDWARE GATEWAY INGESTION (Device-Token Authenticated for Python Gateway)
  // =========================================================================
  router.post('/hardware/events', async (req: Request, res: Response) => {
    try {
      const deviceToken =
        (req.headers['x-device-token'] as string) ||
        (req.headers['x-hardware-token'] as string) ||
        (req.headers['authorization']?.startsWith('Bearer ') ? req.headers['authorization'].slice(7) : '');

      const expectedToken = securityConfig.hardwareDeviceToken || process.env.HARDWARE_DEVICE_TOKEN || '';
      const tokenValid =
        Boolean(deviceToken && expectedToken) &&
        deviceToken.length === expectedToken.length &&
        crypto.timingSafeEqual(Buffer.from(deviceToken), Buffer.from(expectedToken));

      if (!tokenValid) {
        return res.status(401).json({
          success: false,
          led_indicator: 'red',
          led_reason: 'Unauthorized hardware gateway. Invalid or missing x-device-token.',
          db_committed: false,
          message: 'Unauthorized hardware gateway. Invalid or missing x-device-token.',
        });
      }

      const result = await processHardwareButtonEvent(req.body || {});
      return res.status(result.httpStatus).json({
        success: result.success,
        is_duplicate: result.is_duplicate,
        exception_queued: result.exception_queued,
        led_indicator: result.led_indicator,
        led_reason: result.led_reason,
        db_committed: result.db_committed,
        message: result.message,
        data: result.data,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        led_indicator: 'red',
        led_reason: err?.message || 'Failed to process hardware button event.',
        db_committed: false,
        message: 'Failed to process hardware button event.',
      });
    }
  });

  // All routes below require authenticated ERP user JWT + granular RBAC permission
  router.use(authenticateToken);

  // =========================================================================
  // 2. REFERENCE OPTIONS (Real active departments, products, employees, orders, shifts)
  // =========================================================================
  const OPTIONS_SCOPED_PERMS = [
    ...READ_SCOPED_PERMS,
    ...PERFORMANCE_REPORTS_VIEW_PERMS,
    ...REWARDS_VIEW_PERMS,
    'performance.live.view',
    'performance.reports.view',
    'operations.create',
    'operations.edit',
    'operations.standard_time.manage',
    'operations.standard_time.history.view',
    'operations.status.manage',
    'operations.delete',
    'operations.manage',
    'operations.assignments.view',
    'operations.assignments.create',
    'operations.assignments.edit',
    'operations.assignments.manage',
    'operations.quality.view',
    'operations.quality.create',
    'operations.quality.edit',
    'operations.quality.inspect',
    'operations.quality.approve',
    'operations.quality.reject',
    'operations.readiness.view',
    'operations.readiness.create',
    'operations.readiness.edit',
    'operations.readiness.manage',
    'operations.forecasts.view',
    'operations.forecasting.view',
    'reports.production.view',
  ];

  router.get('/options', requireAnyPermission(OPTIONS_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const [deptsRes, prodsRes, empsRes, ordersRes, opsRes, shiftsRes] = await Promise.all([
        db.query(`SELECT id, code, name FROM departments WHERE is_active = TRUE ORDER BY name ASC`).catch(() => ({ rows: [] })),
        db.query(`SELECT id, product_code, COALESCE(name, product_name) AS name, status FROM products ORDER BY name ASC`).catch(() => ({ rows: [] })),
        db.query(`SELECT id, emp_id, first_name, last_name, hardware_id, department_id, department, employee_type, is_active FROM performance_employees WHERE is_active = TRUE ORDER BY emp_id ASC`).catch(() => ({ rows: [] })),
        db.query(`SELECT id, COALESCE(wo_number, work_order_number, 'WO-' || id) AS order_number, product_id, COALESCE(planned_quantity, planned_qty, 0) AS target_qty, status FROM work_orders ORDER BY id DESC`).catch(() => ({ rows: [] })),
        db.query(`SELECT * FROM manufacturing_operations ORDER BY operation_code ASC`).catch(() => ({ rows: [] })),
        db.query(`SELECT * FROM manufacturing_shifts WHERE is_active = TRUE ORDER BY shift_code ASC`).catch(() => ({ rows: [] })),
      ]);

      // Reuse active departments from existing Department Management if relational table empty
      const departments =
        (deptsRes.rows || []).length > 0
          ? deptsRes.rows
          : (store.getDepartments({ status: 'active' }) || []).map((d: any) => ({
              id: Number(d.id),
              code: String(d.code || ''),
              name: String(d.name || ''),
            }));

      return res.json({
        success: true,
        data: {
          departments,
          products: prodsRes.rows || [],
          employees: empsRes.rows || [],
          production_orders: ordersRes.rows || [],
          operations: (opsRes.rows || []).map(enrichOperationRow),
          shifts: shiftsRes.rows || [],
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load reference options.');
    }
  });

  // =========================================================================
  // 3. OPERATION MASTER & EFFECTIVE-DATED STANDARD TIME HISTORY
  // =========================================================================
  const OPERATIONS_READ_PERMS = [
    'operations.view',
    'operations.create',
    'operations.edit',
    'operations.standard_time.manage',
    'operations.standard_time.history.view',
    'operations.status.manage',
    'operations.delete',
    'operations.manage',
  ];

  router.get('/operations', requireAnyPermission(OPERATIONS_READ_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const { status, department_id, search, sort } = req.query;
      const params: any[] = [];
      let sql = `
        SELECT mo.*,
               COALESCE(d.name, mo.department_name, '') AS department_label,
               COALESCE(ac.active_assignment_count, 0)::int AS active_assignment_count,
               COALESCE(ac.total_assignment_count, 0)::int AS total_assignment_count
        FROM manufacturing_operations mo
        LEFT JOIN departments d ON d.id = mo.department_id
        LEFT JOIN (
          SELECT operation_id,
                 COUNT(*) FILTER (WHERE status = 'active') AS active_assignment_count,
                 COUNT(*) AS total_assignment_count
          FROM employee_operation_assignments
          GROUP BY operation_id
        ) ac ON ac.operation_id = mo.id
        WHERE 1=1
      `;
      if (status && (status === 'active' || status === 'inactive')) {
        params.push(status);
        sql += ` AND mo.status = $${params.length}`;
      }
      if (department_id && Number(department_id) > 0) {
        params.push(Number(department_id));
        sql += ` AND mo.department_id = $${params.length}`;
      }
      if (search && String(search).trim()) {
        params.push(`%${String(search).trim()}%`);
        sql += ` AND (mo.operation_code ILIKE $${params.length} OR mo.name ILIKE $${params.length} OR mo.description ILIKE $${params.length})`;
      }
      const sortKey = String(sort || 'name_asc').toLowerCase();
      if (sortKey === 'name_desc') {
        sql += ` ORDER BY LOWER(mo.name) DESC, mo.operation_code ASC`;
      } else if (sortKey === 'code_asc') {
        sql += ` ORDER BY LOWER(mo.operation_code) ASC, mo.id ASC`;
      } else if (sortKey === 'code_desc') {
        sql += ` ORDER BY LOWER(mo.operation_code) DESC, mo.id DESC`;
      } else if (sortKey === 'effective_desc') {
        sql += ` ORDER BY COALESCE(mo.effective_from, mo.created_at) DESC, LOWER(mo.name) ASC`;
      } else {
        sql += ` ORDER BY LOWER(mo.name) ASC, LOWER(mo.operation_code) ASC`;
      }

      const [result, summaryRes] = await Promise.all([
        db.query(sql, params),
        db
          .query(
            `SELECT COUNT(*)::int AS total_operations,
                    COUNT(*) FILTER (WHERE status = 'active')::int AS active_operations,
                    COUNT(*) FILTER (WHERE status = 'inactive')::int AS inactive_operations,
                    COUNT(DISTINCT department_id) FILTER (WHERE department_id IS NOT NULL)::int AS departments_with_operations
             FROM manufacturing_operations`
          )
          .catch(() => ({ rows: [] })),
      ]);

      const rows = (result.rows || []).map(enrichOperationRow);
      const sumRow = summaryRes.rows?.[0];
      const summary = sumRow
        ? {
            total_operations: Number(sumRow.total_operations || 0),
            active_operations: Number(sumRow.active_operations || 0),
            inactive_operations: Number(sumRow.inactive_operations || 0),
            departments_with_operations: Number(sumRow.departments_with_operations || 0),
          }
        : {
            total_operations: rows.length,
            active_operations: rows.filter((r: any) => r.status === 'active').length,
            inactive_operations: rows.filter((r: any) => r.status === 'inactive').length,
            departments_with_operations: new Set(rows.map((r: any) => r.department_id).filter(Boolean)).size,
          };

      return res.json({ success: true, data: rows, summary });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to list manufacturing operations.');
    }
  });

  router.get('/operations/:id', requireAnyPermission(OPERATIONS_READ_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid operation ID.' });
      }
      const opRes = await db.query(
        `SELECT mo.*,
                COALESCE(d.name, mo.department_name, '') AS department_label,
                COALESCE(ac.active_assignment_count, 0)::int AS active_assignment_count,
                COALESCE(ac.total_assignment_count, 0)::int AS total_assignment_count,
                COALESCE(hc.history_count, 0)::int AS history_count
         FROM manufacturing_operations mo
         LEFT JOIN departments d ON d.id = mo.department_id
         LEFT JOIN (
           SELECT operation_id,
                  COUNT(*) FILTER (WHERE status = 'active') AS active_assignment_count,
                  COUNT(*) AS total_assignment_count
           FROM employee_operation_assignments
           GROUP BY operation_id
         ) ac ON ac.operation_id = mo.id
         LEFT JOIN (
           SELECT operation_id, COUNT(*) AS history_count
           FROM operation_standard_history
           GROUP BY operation_id
         ) hc ON hc.operation_id = mo.id
         WHERE mo.id = $1
         LIMIT 1`,
        [id]
      );
      if (!opRes.rows || opRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Operation not found.' });
      }
      return res.json({ success: true, data: enrichOperationRow(opRes.rows[0]) });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch operation details.');
    }
  });

  router.post('/operations', requireAnyPermission(['operations.create', 'operations.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const body = req.body || {};
      const validation = validateOperationInput(
        {
          operation_code: body.operation_code,
          name: body.name,
          department_id: body.department_id,
          description: body.description,
          standard_time_value: body.standard_time_value,
          standard_time_minutes: body.standard_time_minutes,
          time_unit: body.time_unit,
          effective_from: body.effective_from,
          status: body.status,
        },
        'create'
      );

      if (!validation.valid) {
        client.release();
        const firstError = Object.values(validation.errors)[0] || 'Please fix the highlighted operation fields.';
        return res.status(400).json({ success: false, message: firstError, errors: validation.errors });
      }

      const {
        operation_code: opCode,
        name: cleanName,
        department_id: reqDeptId,
        description: cleanDesc,
        standard_time_value: stdValue,
        time_unit: resolvedUnit,
        standard_time_minutes: stdMinutes,
        standard_time_seconds: stdSeconds,
        effective_from: effFromIso,
        status: resolvedStatus,
      } = validation.normalized;
      const cleanUom = String(body.uom || 'Piece').trim() || 'Piece';
      const approvedBy = String(body.approved_by || req.user!.email).trim();

      await client.query('BEGIN');

      const dupCode = await client.query(
        `SELECT id FROM manufacturing_operations WHERE LOWER(TRIM(operation_code)) = LOWER(TRIM($1)) LIMIT 1`,
        [opCode]
      );
      if (dupCode.rows && dupCode.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Operation Code "${opCode}" already exists. Enter a unique operation code.`,
          errors: { operation_code: 'Operation Code must be unique.' },
        });
      }

      const deptResult = await resolveActiveDepartment(client, reqDeptId);
      if (deptResult.ok === false) {
        await client.query('ROLLBACK');
        return res.status(deptResult.status).json({
          success: false,
          message: deptResult.message,
          errors: { department_id: deptResult.message },
        });
      }

      const dupName = await client.query(
        `SELECT id FROM manufacturing_operations WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) AND COALESCE(department_id, 0) = $2 LIMIT 1`,
        [cleanName, deptResult.id]
      );
      if (dupName.rows && dupName.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Operation "${cleanName}" already exists in ${deptResult.name}.`,
          errors: { name: 'Operation Name already exists in this department.' },
        });
      }

      const insRes = await client.query(
        `INSERT INTO manufacturing_operations
         (operation_code, name, department_id, department_name, description, uom, standard_time_minutes, standard_time_seconds, standard_time_value, time_unit, effective_from, quality_requirements, is_assembly_operation, status, created_by, updated_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15, NOW(), NOW())
         RETURNING *`,
        [
          opCode,
          cleanName,
          deptResult.id,
          deptResult.name,
          cleanDesc,
          cleanUom,
          stdMinutes,
          stdSeconds,
          stdValue,
          resolvedUnit,
          effFromIso,
          String(body.quality_requirements || '').trim(),
          Boolean(body.is_assembly_operation),
          resolvedStatus,
          req.user!.email,
        ]
      );
      const op = enrichOperationRow(insRes.rows[0]);

      // Create Version 1 effective-dated standard time history record
      await client.query(
        `INSERT INTO operation_standard_history
         (operation_id, product_id, version_number, standard_time_minutes, standard_time_seconds, standard_time_value, time_unit, uom, effective_from, effective_to, changed_by, approved_by, change_reason, created_at)
         VALUES ($1, NULL, 1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, 'Initial approved operation standard', NOW())`,
        [op.id, stdMinutes, stdSeconds, stdValue, resolvedUnit, cleanUom, effFromIso, req.user!.email, approvedBy]
      );

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'Operation',
        entityId: op.operation_code,
        action: 'OPERATION_CREATED',
        afterValues: op,
      });

      await client.query('COMMIT');
      return res.status(201).json({ success: true, message: `Operation ${op.operation_code} created.`, data: op });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to create manufacturing operation.');
    } finally {
      client.release();
    }
  });

  // Update operation details (and optionally publish a new effective-dated standard time if user holds operations.standard_time.manage)
  router.put('/operations/:id', requireAnyPermission(['operations.edit', 'operations.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid operation ID.' });
      }
      const access = resolveOperationsAccess(req);
      const body = req.body || {};

      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM manufacturing_operations WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Operation not found.' });
      }
      const prev = enrichOperationRow(prevRes.rows[0]);

      const nextCode = body.operation_code !== undefined ? String(body.operation_code || '').trim() : String(prev.operation_code || '').trim();
      const nextName = body.name !== undefined ? String(body.name || '').trim() : String(prev.name || '').trim();
      const nextDeptIdInput = body.department_id !== undefined ? (body.department_id ? Number(body.department_id) : null) : (prev.department_id ? Number(prev.department_id) : null);
      const nextDesc = body.description !== undefined ? String(body.description || '').trim() : String(prev.description || '');
      const nextUom = body.uom !== undefined ? String(body.uom || '').trim() || 'Piece' : String(prev.uom || 'Piece');
      const nextQualReq = body.quality_requirements !== undefined ? String(body.quality_requirements || '').trim() : String(prev.quality_requirements || '');
      const nextIsAsm = body.is_assembly_operation !== undefined ? Boolean(body.is_assembly_operation) : Boolean(prev.is_assembly_operation);

      // Check standard time inputs to determine whether a standard time change was requested
      const nextUnit: 'Minutes' | 'Seconds' = body.time_unit !== undefined ? normalizeTimeUnit(body.time_unit) : normalizeTimeUnit(prev.time_unit);
      const rawStdCandidate =
        body.standard_time_value !== undefined && String(body.standard_time_value).trim() !== ''
          ? body.standard_time_value
          : body.standard_time_minutes !== undefined && String(body.standard_time_minutes).trim() !== ''
          ? body.standard_time_minutes
          : prev.standard_time_value;
      const nextStdValNum = Number(rawStdCandidate);
      const nextStdSeconds = convertStandardTimeToSeconds(nextStdValNum, nextUnit);
      const nextStdMinutes = sharedConvertToMinutes(nextStdValNum, nextUnit);

      const standardValueChanged =
        (body.standard_time_value !== undefined || body.standard_time_minutes !== undefined || body.time_unit !== undefined) &&
        (Math.abs(nextStdSeconds - Number(prev.standard_time_seconds || 0)) > 0.0001 || nextUnit !== normalizeTimeUnit(prev.time_unit));

      const prevEffMs = prev.effective_from ? new Date(prev.effective_from).getTime() : 0;
      const incomingEffRaw = body.effective_from !== undefined ? String(body.effective_from || '').trim() : '';
      const incomingEffDate = incomingEffRaw ? new Date(incomingEffRaw) : null;
      if (incomingEffRaw && (!incomingEffDate || Number.isNaN(incomingEffDate.getTime()))) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Enter a valid Effective From date.',
          errors: { effective_from: 'Enter a valid Effective From date.' },
        });
      }
      const effectiveChanged = Boolean(incomingEffDate && Math.abs(incomingEffDate.getTime() - prevEffMs) > 60_000);

      const hasStdManagePerm = access.isSuperAdmin || access.permissions.has('*') || access.permissions.has('operations.standard_time.manage');
      if ((standardValueChanged || effectiveChanged) && !hasStdManagePerm) {
        await client.query('ROLLBACK');
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Only authorized administrators with standard time permission can change standard times.',
        });
      }

      const nextStatus =
        body.status === 'inactive' ? 'inactive' : body.status === 'active' ? 'active' : prev.status;
      if (nextStatus !== prev.status) {
        const hasStatusPerm =
          access.isSuperAdmin ||
          access.permissions.has('*') ||
          access.permissions.has('operations.status.manage') ||
          access.permissions.has('operations.manage');
        if (!hasStatusPerm) {
          await client.query('ROLLBACK');
          return res.status(403).json({
            success: false,
            message: 'Forbidden: You do not have permission to activate or deactivate operations.',
          });
        }
      }

      const fieldValidation = validateOperationInput(
        {
          operation_code: nextCode,
          name: nextName,
          department_id: nextDeptIdInput,
          description: nextDesc,
          standard_time_value: rawStdCandidate,
          time_unit: nextUnit,
          effective_from: incomingEffRaw || prev.effective_from || new Date().toISOString(),
          status: nextStatus,
        },
        'edit'
      );
      if (!fieldValidation.valid) {
        await client.query('ROLLBACK');
        const firstError = Object.values(fieldValidation.errors)[0] || 'Please fix the highlighted fields.';
        return res.status(400).json({ success: false, message: firstError, errors: fieldValidation.errors });
      }

      if ((standardValueChanged || effectiveChanged) && !incomingEffRaw) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Effective From date is required when updating standard time.',
          errors: { effective_from: 'Effective From date is required.' },
        });
      }

      const dupCode = await client.query(
        `SELECT id FROM manufacturing_operations WHERE LOWER(TRIM(operation_code)) = LOWER(TRIM($1)) AND id <> $2 LIMIT 1`,
        [nextCode, id]
      );
      if (dupCode.rows && dupCode.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Operation Code "${nextCode}" is already used by another operation.`,
          errors: { operation_code: 'Operation Code must be unique.' },
        });
      }

      const deptResult = await resolveActiveDepartment(client, nextDeptIdInput);
      if (deptResult.ok === false) {
        await client.query('ROLLBACK');
        return res.status(deptResult.status).json({
          success: false,
          message: deptResult.message,
          errors: { department_id: deptResult.message },
        });
      }

      const dupName = await client.query(
        `SELECT id FROM manufacturing_operations WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) AND COALESCE(department_id, 0) = $2 AND id <> $3 LIMIT 1`,
        [nextName, deptResult.id, id]
      );
      if (dupName.rows && dupName.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Operation "${nextName}" already exists in ${deptResult.name}.`,
          errors: { name: 'Operation Name already exists in this department.' },
        });
      }

      // Apply metadata update first; if standard time changed and is already effective, update active standard fields
      const applyStdToActive =
        (standardValueChanged || effectiveChanged) &&
        incomingEffDate !== null &&
        incomingEffDate.getTime() <= Date.now() + 60_000;

      const updRes = await client.query(
        `UPDATE manufacturing_operations
         SET operation_code = $1,
             name = $2,
             department_id = $3,
             department_name = $4,
             description = $5,
             uom = $6,
             quality_requirements = $7,
             is_assembly_operation = $8,
             status = $9,
             standard_time_minutes = $10,
             standard_time_seconds = $11,
             standard_time_value = $12,
             time_unit = $13,
             effective_from = $14,
             updated_by = $15,
             updated_at = NOW()
         WHERE id = $16
         RETURNING *`,
        [
          nextCode,
          nextName,
          deptResult.id,
          deptResult.name,
          nextDesc,
          nextUom,
          nextQualReq,
          nextIsAsm,
          nextStatus,
          applyStdToActive ? nextStdMinutes : prev.standard_time_minutes,
          applyStdToActive ? nextStdSeconds : prev.standard_time_seconds,
          applyStdToActive ? fieldValidation.normalized.standard_time_value : prev.standard_time_value,
          applyStdToActive ? nextUnit : prev.time_unit,
          applyStdToActive && incomingEffDate ? incomingEffDate.toISOString() : prev.effective_from || new Date().toISOString(),
          req.user!.email,
          id,
        ]
      );
      const updated = enrichOperationRow(updRes.rows[0]);

      if ((standardValueChanged || effectiveChanged) && incomingEffDate) {
        const effIso = incomingEffDate.toISOString();
        const approver = String(body.approved_by || req.user!.email).trim();
        await client.query(
          `UPDATE operation_standard_history
           SET effective_to = $1
           WHERE operation_id = $2 AND product_id IS NULL AND effective_to IS NULL`,
          [effIso, id]
        );
        const verRes = await client.query(
          `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
           FROM operation_standard_history
           WHERE operation_id = $1 AND product_id IS NULL`,
          [id]
        );
        const nextVer = Number(verRes.rows[0]?.next_ver || 1);
        await client.query(
          `INSERT INTO operation_standard_history
           (operation_id, product_id, version_number, standard_time_minutes, standard_time_seconds, standard_time_value, time_unit, uom, effective_from, effective_to, changed_by, approved_by, change_reason, created_at)
           VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, NULL, $9, $10, $11, NOW())`,
          [
            id,
            nextVer,
            nextStdMinutes,
            nextStdSeconds,
            fieldValidation.normalized.standard_time_value,
            nextUnit,
            nextUom,
            effIso,
            req.user!.email,
            approver,
            String(body.change_reason || 'Standard time updated from Operation Management').trim(),
          ]
        );
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'Operation',
        entityId: updated.operation_code,
        action: 'OPERATION_UPDATED',
        beforeValues: prev,
        afterValues: updated,
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: 'Operation updated.', data: updated });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to update operation.');
    } finally {
      client.release();
    }
  });

  // Update Operation Standard Time (strictly authorised + effective-dated version history + optional product-specific override)
  router.put('/operations/:id/standard-time', requirePermission('operations.standard_time.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const {
        standard_time_minutes,
        standard_time_value,
        time_unit,
        product_id,
        uom,
        approved_by,
        change_reason,
        effective_from,
      } = req.body || {};

      const resolvedUnit: 'Minutes' | 'Seconds' = normalizeTimeUnit(time_unit);
      const rawVal = Number(standard_time_value !== undefined && standard_time_value !== '' ? standard_time_value : standard_time_minutes);
      const newStd = sharedConvertToMinutes(rawVal, resolvedUnit);
      const newStdSeconds = convertStandardTimeToSeconds(rawVal, resolvedUnit);
      if (!Number.isFinite(rawVal) || rawVal <= 0 || !Number.isFinite(newStd) || newStd <= 0 || newStdSeconds <= 0) {
        client.release();
        return res.status(400).json({
          success: false,
          message: `New standard time must be greater than zero ${resolvedUnit.toLowerCase()}.`,
          errors: { standard_time_value: `Standard time must be greater than zero ${resolvedUnit.toLowerCase()}.` },
        });
      }
      if (!effective_from || !String(effective_from).trim()) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'Effective From date is required for every standard time revision.',
          errors: { effective_from: 'Effective From date is required.' },
        });
      }
      const effFrom = new Date(effective_from);
      if (Number.isNaN(effFrom.getTime())) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'Invalid Effective From date.',
          errors: { effective_from: 'Enter a valid Effective From date.' },
        });
      }

      const targetProdId = product_id !== undefined && product_id !== null && product_id !== '' ? Number(product_id) : null;

      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM manufacturing_operations WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Operation not found.' });
      }
      const prev = enrichOperationRow(prevRes.rows[0]);
      const nextUom = uom ? String(uom).trim() : prev.uom;
      const approver = String(approved_by || req.user!.email).trim();

      // Close previous active standard version for this (operation, product_id) without touching historical records
      if (targetProdId) {
        await client.query(
          `UPDATE operation_standard_history
           SET effective_to = $1
           WHERE operation_id = $2 AND product_id = $3 AND effective_to IS NULL`,
          [effFrom.toISOString(), id, targetProdId]
        );
      } else {
        await client.query(
          `UPDATE operation_standard_history
           SET effective_to = $1
           WHERE operation_id = $2 AND product_id IS NULL AND effective_to IS NULL`,
          [effFrom.toISOString(), id]
        );
      }

      const verRes = targetProdId
        ? await client.query(
            `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
             FROM operation_standard_history
             WHERE operation_id = $1 AND product_id = $2`,
            [id, targetProdId]
          )
        : await client.query(
            `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
             FROM operation_standard_history
             WHERE operation_id = $1 AND product_id IS NULL`,
            [id]
          );
      const nextVer = Number(verRes.rows[0]?.next_ver || 1);
      const cleanRawVal = Number(rawVal.toFixed(6));

      const histRes = await client.query(
        `INSERT INTO operation_standard_history
         (operation_id, product_id, version_number, standard_time_minutes, standard_time_seconds, standard_time_value, time_unit, uom, effective_from, effective_to, changed_by, approved_by, change_reason, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10, $11, $12, NOW())
         RETURNING *`,
        [
          id,
          targetProdId,
          nextVer,
          newStd,
          newStdSeconds,
          cleanRawVal,
          resolvedUnit,
          nextUom,
          effFrom.toISOString(),
          req.user!.email,
          approver,
          String(change_reason || (targetProdId ? 'Product-specific standard time revision' : 'Standard time revision')).trim(),
        ]
      );

      let updatedOp = prev;
      if (targetProdId) {
        if (effFrom.getTime() <= Date.now() + 60_000) {
          await client.query(
            `UPDATE product_operation_structures
             SET standard_time_override_minutes = $1, updated_at = NOW()
             WHERE product_id = $2 AND operation_id = $3`,
            [newStd, targetProdId, id]
          );
        }
      } else if (effFrom.getTime() <= Date.now() + 60_000) {
        const updRes = await client.query(
          `UPDATE manufacturing_operations
           SET standard_time_minutes = $1, standard_time_seconds = $2, standard_time_value = $3, time_unit = $4, effective_from = $5, uom = $6, updated_by = $7, updated_at = NOW()
           WHERE id = $8
           RETURNING *`,
          [newStd, newStdSeconds, cleanRawVal, resolvedUnit, effFrom.toISOString(), nextUom, req.user!.email, id]
        );
        updatedOp = enrichOperationRow(updRes.rows[0]);
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'OperationStandardTime',
        entityId: prev.operation_code,
        action: 'STANDARD_TIME_REVISED',
        beforeValues: {
          standard_time_minutes: Number(prev.standard_time_minutes),
          standard_time_seconds: Number(prev.standard_time_seconds),
          time_unit: prev.time_unit || 'Minutes',
          uom: prev.uom,
          product_id: targetProdId,
        },
        afterValues: {
          standard_time_minutes: newStd,
          standard_time_seconds: newStdSeconds,
          standard_time_value: cleanRawVal,
          time_unit: resolvedUnit,
          uom: nextUom,
          product_id: targetProdId,
          version: nextVer,
          approved_by: approver,
          effective_from: effFrom.toISOString(),
        },
        reason: String(change_reason || 'Standard time revision').trim(),
      });

      await client.query('COMMIT');
      return res.json({
        success: true,
        message: `Standard time updated to ${cleanRawVal} ${resolvedUnit.toLowerCase()} (${newStdSeconds} sec, Version ${nextVer}). Historical performance records retain their prior standard.`,
        data: { operation: updatedOp, history_entry: histRes.rows[0] },
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to update operation standard time.');
    } finally {
      client.release();
    }
  });

  router.get(
    '/operations/:id/standard-history',
    requireAnyPermission(['operations.standard_time.history.view', 'operations.standard_time.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const resRows = await db.query(
          `SELECT h.*, COALESCE(p.name, p.product_name) AS product_name
           FROM operation_standard_history h
           LEFT JOIN products p ON p.id = h.product_id
           WHERE h.operation_id = $1
           ORDER BY h.effective_from DESC, h.id DESC`,
          [Number(req.params.id)]
        );
        const enriched = (resRows.rows || []).map((row: any) => ({
          ...row,
          standard_time_seconds:
            row.standard_time_seconds != null
              ? Number(row.standard_time_seconds)
              : convertStandardTimeToSeconds(
                  row.standard_time_value ?? row.standard_time_minutes,
                  row.standard_time_value != null ? row.time_unit : 'Minutes'
                ),
        }));
        return res.json({ success: true, data: enriched });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to load standard time history.');
      }
    }
  );

  router.patch(
    '/operations/:id/status',
    requireAnyPermission(['operations.status.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const nextStatus = String(req.body?.status || '').trim().toLowerCase();
        if (!['active', 'inactive'].includes(nextStatus)) {
          client.release();
          return res.status(400).json({ success: false, message: 'Status must be "active" or "inactive".' });
        }

        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM manufacturing_operations WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Operation not found.' });
        }
        const prev = enrichOperationRow(prevRes.rows[0]);

        if (nextStatus === 'active' && (!(Number(prev.standard_time_minutes) > 0) || !(Number(prev.standard_time_seconds) > 0))) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: 'Operation must have an approved positive standard time before it can be activated.',
          });
        }

        const assignCheck = await client
          .query(
            `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active_assignments,
                    COUNT(*)::int AS total_assignments
             FROM employee_operation_assignments
             WHERE operation_id = $1`,
            [id]
          )
          .catch(() => ({ rows: [{ active_assignments: 0, total_assignments: 0 }] }));

        const activeCount = Number(assignCheck.rows?.[0]?.active_assignments || 0);
        const totalCount = Number(assignCheck.rows?.[0]?.total_assignments || 0);

        const updRes = await client.query(
          `UPDATE manufacturing_operations
           SET status = $1, updated_by = $2, updated_at = NOW()
           WHERE id = $3
           RETURNING *`,
          [nextStatus, req.user!.email, id]
        );
        const updated = enrichOperationRow(updRes.rows[0]);

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'Operation',
          entityId: updated.operation_code,
          action: nextStatus === 'active' ? 'OPERATION_ACTIVATED' : 'OPERATION_DEACTIVATED',
          beforeValues: { status: prev.status },
          afterValues: { status: updated.status, active_assignment_count: activeCount },
          reason: String(req.body?.reason || '').trim() || undefined,
        });

        await client.query('COMMIT');
        return res.json({
          success: true,
          message:
            nextStatus === 'inactive'
              ? `Operation ${updated.operation_code} deactivated.${activeCount > 0 ? ` ${activeCount} existing assignment(s) retain their historical record.` : ''}`
              : `Operation ${updated.operation_code} activated.`,
          data: {
            ...updated,
            active_assignment_count: activeCount,
            total_assignment_count: totalCount,
          },
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to update operation status.');
      } finally {
        client.release();
      }
    }
  );

  router.delete('/operations/:id', requirePermission('operations.delete'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid operation ID.' });
      }
      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM manufacturing_operations WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Operation not found.' });
      }
      const prev = prevRes.rows[0];

      const [assignRef, hwRef, qcRef, bomRef, taskRef, histRef] = await Promise.all([
        client.query(`SELECT COUNT(*)::int AS cnt FROM employee_operation_assignments WHERE operation_id = $1`, [id]).catch(() => ({ rows: [{ cnt: 0 }] })),
        client.query(`SELECT COUNT(*)::int AS cnt FROM hardware_production_events WHERE operation_id = $1`, [id]).catch(() => ({ rows: [{ cnt: 0 }] })),
        client.query(`SELECT COUNT(*)::int AS cnt FROM operation_quality_inspections WHERE operation_id = $1 OR responsible_operation_id = $1`, [id]).catch(() => ({ rows: [{ cnt: 0 }] })),
        client.query(`SELECT COUNT(*)::int AS cnt FROM product_operation_structures WHERE operation_id = $1`, [id]).catch(() => ({ rows: [{ cnt: 0 }] })),
        client.query(`SELECT COUNT(*)::int AS cnt FROM task_time_sessions WHERE operation_id = $1`, [id]).catch(() => ({ rows: [{ cnt: 0 }] })),
        client.query(`SELECT COUNT(*)::int AS cnt FROM operation_standard_history WHERE operation_id = $1`, [id]).catch(() => ({ rows: [{ cnt: 0 }] })),
      ]);

      const linkedReasons: string[] = [];
      if (Number(assignRef.rows?.[0]?.cnt || 0) > 0) linkedReasons.push('employee assignments');
      if (Number(hwRef.rows?.[0]?.cnt || 0) > 0) linkedReasons.push('production events');
      if (Number(qcRef.rows?.[0]?.cnt || 0) > 0) linkedReasons.push('quality inspections');
      if (Number(bomRef.rows?.[0]?.cnt || 0) > 0) linkedReasons.push('product operation structures');
      if (Number(taskRef.rows?.[0]?.cnt || 0) > 0) linkedReasons.push('task sessions');
      if (Number(histRef.rows?.[0]?.cnt || 0) > 1) linkedReasons.push('standard time revision history');

      if (linkedReasons.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Cannot delete operation "${prev.name}" because it has linked ${linkedReasons.join(', ')}. Deactivate it instead to preserve historical accuracy.`,
        });
      }

      await client.query(`DELETE FROM manufacturing_operations WHERE id = $1`, [id]);

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'Operation',
        entityId: prev.operation_code,
        action: 'OPERATION_DELETED',
        beforeValues: prev,
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: `Operation ${prev.operation_code} deleted.` });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to delete operation.');
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 4. PRODUCT & OPERATION STRUCTURE (Toy Model Component Requirements)
  // =========================================================================
  router.get('/products/:productId/structure', requirePermission('operations.view'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT pos.*, mo.operation_code, mo.name AS operation_name, mo.uom,
                mo.standard_time_minutes AS default_standard_time_minutes,
                COALESCE(pos.standard_time_override_minutes, mo.standard_time_minutes) AS effective_standard_time_minutes
         FROM product_operation_structures pos
         JOIN manufacturing_operations mo ON mo.id = pos.operation_id
         WHERE pos.product_id = $1
         ORDER BY pos.sequence_order ASC, pos.id ASC`,
        [Number(req.params.productId)]
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch product operation structure.');
    }
  });

  router.post('/products/:productId/structure', requirePermission('operations.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const productId = Number(req.params.productId);
      const {
        operation_id,
        component_name,
        required_qty_per_unit,
        standard_time_override_minutes,
        sequence_order,
        predecessor_operation_id,
        parallel_group,
        is_mandatory,
        is_assembly_stage,
        is_active,
        notes,
      } = req.body || {};

      const reqQty = Number(required_qty_per_unit);
      if (!operation_id || !String(component_name || '').trim() || !Number.isFinite(reqQty) || reqQty <= 0) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'Operation, Component Name, and positive Required Quantity per Finished Toy are required.',
        });
      }

      const overrideMin =
        standard_time_override_minutes !== undefined && standard_time_override_minutes !== null && standard_time_override_minutes !== ''
          ? Number(standard_time_override_minutes)
          : null;
      if (overrideMin !== null && (!Number.isFinite(overrideMin) || overrideMin <= 0)) {
        client.release();
        return res.status(400).json({ success: false, message: 'Standard time override must be a positive number.' });
      }

      const predOpId =
        predecessor_operation_id !== undefined && predecessor_operation_id !== null && predecessor_operation_id !== ''
          ? Number(predecessor_operation_id)
          : null;
      if (predOpId !== null && predOpId === Number(operation_id)) {
        client.release();
        return res.status(400).json({ success: false, message: 'An operation cannot be its own predecessor.' });
      }
      const cleanParallel = parallel_group ? String(parallel_group).trim() : null;

      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO product_operation_structures
         (product_id, operation_id, component_name, required_qty_per_unit, standard_time_override_minutes, sequence_order, predecessor_operation_id, parallel_group, bom_version, is_mandatory, is_assembly_stage, is_active, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10, $11, $12, $13, NOW(), NOW())
         RETURNING *`,
        [
          productId,
          Number(operation_id),
          String(component_name).trim(),
          reqQty,
          overrideMin,
          Math.max(1, Number(sequence_order) || 1),
          predOpId,
          cleanParallel,
          is_mandatory !== false,
          Boolean(is_assembly_stage),
          is_active !== false,
          String(notes || '').trim(),
          req.user!.email,
        ]
      );
      const created = ins.rows[0];

      // Record BOM revision history (best-effort with SAVEPOINT)
      try {
        await client.query(`SAVEPOINT sp_bom_rev_create`);
        await client.query(
          `INSERT INTO product_bom_revision_history
           (product_id, structure_id, revision_number, action, change_reason, before_snapshot, after_snapshot, changed_by, created_at)
           VALUES ($1, $2, 1, 'created', 'Initial BOM operation mapping', NULL, $3::jsonb, $4, NOW())`,
          [productId, created.id, JSON.stringify(created), req.user!.email]
        );
        await client.query(`RELEASE SAVEPOINT sp_bom_rev_create`);
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT sp_bom_rev_create`).catch(() => {});
        await client.query(`RELEASE SAVEPOINT sp_bom_rev_create`).catch(() => {});
      }

      // Record product-specific standard time version if override provided
      if (overrideMin !== null) {
        await client.query(
          `UPDATE operation_standard_history SET effective_to = NOW()
           WHERE operation_id = $1 AND product_id = $2 AND effective_to IS NULL`,
          [Number(operation_id), productId]
        );
        await client.query(
          `INSERT INTO operation_standard_history
           (operation_id, product_id, version_number, standard_time_minutes, uom, effective_from, changed_by, change_reason, created_at)
           VALUES ($1, $2, 1, $3, 'Piece', NOW(), $4, 'Product-specific operation standard override', NOW())`,
          [Number(operation_id), productId, overrideMin, req.user!.email]
        );
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'ProductOperationStructure',
        entityId: created.id,
        action: 'PRODUCT_STRUCTURE_ADDED',
        afterValues: created,
      });

      await client.query('COMMIT');
      return res.status(201).json({ success: true, message: 'Product operation requirement added.', data: created });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to add product operation requirement.');
    } finally {
      client.release();
    }
  });

  router.delete('/structure/:id', requirePermission('operations.manage'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const del = await db.query(`DELETE FROM product_operation_structures WHERE id = $1 RETURNING id`, [Number(req.params.id)]);
      if (!del.rows || del.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Product operation requirement not found.' });
      }
      return res.json({ success: true, message: 'Product operation requirement removed.' });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to remove product operation requirement.');
    }
  });

  // =========================================================================
  // 5. CONFIGURABLE SHIFTS
  // =========================================================================
  router.get(
    '/shifts',
    requireAnyPermission(['operations.shifts.view', 'operations.view', ...READ_SCOPED_PERMS]),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const rows = await db.query(`SELECT * FROM manufacturing_shifts ORDER BY shift_code ASC`);
        return res.json({ success: true, data: rows.rows || [] });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to fetch shifts.');
      }
    }
  );

  router.post(
    '/shifts',
    requireAnyPermission(['operations.shifts.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const {
          name,
          description,
          start_time,
          end_time,
          gross_minutes,
          break_minutes,
          breaks,
          working_days,
          is_overnight,
          effective_from,
          effective_to,
        } = req.body || {};
        const cleanName = String(name || '').trim();
        const computed = calculateShiftDurationMinutes(
          String(start_time || ''),
          String(end_time || ''),
          Array.isArray(breaks) && breaks.length > 0 ? breaks : null,
          gross_minutes ? Number(gross_minutes) : undefined,
          break_minutes !== undefined ? Number(break_minutes) : undefined
        );
        const gross =
          gross_minutes !== undefined && Number.isFinite(Number(gross_minutes)) && Number(gross_minutes) > 0
            ? Math.round(Number(gross_minutes))
            : computed.gross_minutes;
        const brk =
          Array.isArray(breaks) && breaks.length > 0
            ? computed.total_break_minutes
            : Math.max(0, Math.round(Number(break_minutes) || 0));
        const productiveDeducted =
          Array.isArray(breaks) && breaks.length > 0
            ? computed.breaks.reduce((sum, b) => sum + (b.deduct_from_productive ? b.duration_minutes : 0), 0)
            : brk;
        const avail = gross - productiveDeducted;
        if (!cleanName || !start_time || !end_time || !Number.isInteger(gross) || gross <= 0 || avail <= 0) {
          client.release();
          return res.status(400).json({
            success: false,
            message: 'Shift name, start/end times, and valid gross/break minutes (gross > break) are required.',
          });
        }
        if (effective_from && effective_to && new Date(effective_to).getTime() < new Date(effective_from).getTime()) {
          client.release();
          return res.status(400).json({
            success: false,
            message: 'Effective end date must be on or after effective start date.',
          });
        }
        const days =
          Array.isArray(working_days) && working_days.length > 0
            ? working_days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
            : [1, 2, 3, 4, 5, 6];
        const overnightFlag = is_overnight !== undefined ? Boolean(is_overnight) : computed.is_overnight;
        const storedBreaks = Array.isArray(breaks) && breaks.length > 0 ? computed.breaks : [];

        await client.query('BEGIN');
        const shiftCode = await generateAutoCode(client, 78201002, 'manufacturing_shifts', 'shift_code', 'SHF', 3);
        const ins = await client.query(
          `INSERT INTO manufacturing_shifts
           (shift_code, name, description, start_time, end_time, gross_minutes, break_minutes, available_productive_minutes, working_days, is_overnight, breaks, effective_from, effective_to, is_active, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::int[], $10, $11::jsonb, $12, $13, TRUE, $14, NOW(), NOW())
           RETURNING *`,
          [
            shiftCode,
            cleanName,
            String(description || '').trim(),
            String(start_time).trim(),
            String(end_time).trim(),
            gross,
            brk,
            avail,
            days,
            overnightFlag,
            JSON.stringify(storedBreaks),
            effective_from || null,
            effective_to || null,
            req.user!.email,
          ]
        );
        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'ManufacturingShift',
          entityId: shiftCode,
          action: 'SHIFT_CREATED',
          afterValues: ins.rows[0],
        });
        await client.query('COMMIT');
        return res.status(201).json({ success: true, message: `Shift ${shiftCode} created (${avail} productive min).`, data: ins.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to create shift.');
      } finally {
        client.release();
      }
    }
  );

  // =========================================================================
  // 6. EMPLOYEE OPERATION ASSIGNMENTS & MID-SHIFT TRANSFERS
  // =========================================================================
  const ASSIGNMENTS_VIEW_PERMS = [
    'operations.assignments.view',
    'operations.assignments.create',
    'operations.assignments.edit',
    'operations.assignments.manage',
    'operations.manage',
    'operations.view',
    'performance.view',
  ];
  router.get('/assignments', requireAnyPermission(ASSIGNMENTS_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const { status, priority, employee_id, department_id, operation_id, product_id, shift_id, production_order_id, search } = req.query;
      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        department_id ? Number(department_id) : undefined,
        employee_id ? Number(employee_id) : undefined,
        operation_id ? Number(operation_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const params: any[] = [];
      let sql = `
        SELECT a.*,
               pe.first_name, pe.last_name,
               mo.operation_code, mo.name AS operation_name, mo.standard_time_minutes, mo.time_unit, mo.uom,
               COALESCE(p.name, p.product_name, '') AS product_name,
               COALESCE(d.name, pe.department, '') AS department_name,
               COALESCE(wo.wo_number, wo.work_order_number) AS production_order_number,
               osh.version_number AS standard_time_version_number
        FROM employee_operation_assignments a
        JOIN performance_employees pe ON pe.id = a.employee_id
        JOIN manufacturing_operations mo ON mo.id = a.operation_id
        LEFT JOIN products p ON p.id = a.product_id
        LEFT JOIN departments d ON d.id = a.department_id
        LEFT JOIN work_orders wo ON wo.id = a.production_order_id
        LEFT JOIN operation_standard_history osh ON osh.id = a.standard_time_version_id
        WHERE 1=1
      `;
      if (status && status !== 'all') {
        params.push(String(status));
        sql += ` AND a.status = $${params.length}`;
      }
      if (priority && priority !== 'all') {
        params.push(String(priority).toLowerCase());
        sql += ` AND LOWER(COALESCE(a.priority, 'medium')) = $${params.length}`;
      }
      if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        sql += ` AND COALESCE(a.department_id, pe.department_id) = $${params.length}`;
      } else if (scopeCheck.allowedDepartmentIds && scopeCheck.allowedDepartmentIds.length > 0) {
        params.push(scopeCheck.allowedDepartmentIds);
        sql += ` AND COALESCE(a.department_id, pe.department_id) = ANY($${params.length}::int[])`;
      }
      if (scopeCheck.employeeId) {
        params.push(scopeCheck.employeeId);
        sql += ` AND a.employee_id = $${params.length}`;
      } else if (scopeCheck.allowedEmployeeIds && scopeCheck.allowedEmployeeIds.length > 0) {
        params.push(scopeCheck.allowedEmployeeIds);
        sql += ` AND a.employee_id = ANY($${params.length}::int[])`;
      }
      if (operation_id) {
        params.push(Number(operation_id));
        sql += ` AND a.operation_id = $${params.length}`;
      } else if (scopeCheck.allowedOperationIds && scopeCheck.allowedOperationIds.length > 0) {
        params.push(scopeCheck.allowedOperationIds);
        sql += ` AND a.operation_id = ANY($${params.length}::int[])`;
      }
      if (product_id) {
        params.push(Number(product_id));
        sql += ` AND a.product_id = $${params.length}`;
      }
      if (shift_id) {
        params.push(Number(shift_id));
        sql += ` AND a.shift_id = $${params.length}`;
      }
      if (production_order_id) {
        params.push(Number(production_order_id));
        sql += ` AND a.production_order_id = $${params.length}`;
      }
      if (search && String(search).trim()) {
        params.push(`%${String(search).trim()}%`);
        const idx = params.length;
        sql += ` AND (pe.emp_id ILIKE $${idx} OR pe.first_name ILIKE $${idx} OR pe.last_name ILIKE $${idx} OR a.assignment_code ILIKE $${idx} OR a.workstation ILIKE $${idx} OR a.hardware_id ILIKE $${idx} OR mo.name ILIKE $${idx})`;
      }
      sql += ` ORDER BY CASE WHEN a.status = 'active' THEN 0 ELSE 1 END, a.start_at DESC, a.id DESC`;
      const rows = await db.query(sql, params);
      const list = rows.rows || [];

      // Attach live Phase 3 work cycle status & latest cycle duration when task_time_sessions is available
      if (list.length > 0) {
        try {
          const assignIds = list.map((r: any) => Number(r.id)).filter((n: number) => Number.isInteger(n) && n > 0);
          const sessRes = await db.query(
            `SELECT *
             FROM task_time_sessions
             WHERE assignment_id = ANY($1::int[])
             ORDER BY id DESC`,
            [assignIds]
          );
          const sessByAssign = new Map<number, any[]>();
          for (const s of sessRes.rows || []) {
            const aid = Number(s.assignment_id);
            if (!sessByAssign.has(aid)) sessByAssign.set(aid, []);
            sessByAssign.get(aid)!.push(s);
          }
          for (const a of list) {
            const assignedQty =
              a.assigned_qty !== undefined && a.assigned_qty !== null
                ? Number(a.assigned_qty)
                : a.daily_target !== undefined && a.daily_target !== null
                ? Number(a.daily_target)
                : null;
            const completedQty = Number(a.completed_qty || 0);
            const remainingQty =
              a.remaining_qty !== undefined && a.remaining_qty !== null
                ? Number(a.remaining_qty)
                : assignedQty !== null
                ? Math.max(0, Number((assignedQty - completedQty).toFixed(4)))
                : null;
            a.assigned_qty = assignedQty;
            a.completed_qty = completedQty;
            a.remaining_qty = remainingQty;

            const sessions = sessByAssign.get(Number(a.id)) || [];
            const activeSess = sessions.find((s) => s.status === 'running' || s.status === 'paused') || sessions[0] || null;
            const latestCompleted = sessions.find((s) => s.status === 'completed') || null;
            a.work_status =
              a.status === 'completed'
                ? 'completed'
                : activeSess
                ? activeSess.status
                : 'not_started';
            a.active_cycle_id = activeSess ? activeSess.id : null;
            a.active_cycle_started_at = activeSess ? activeSess.started_at : null;
            a.active_cycle_number = activeSess ? Number(activeSess.cycle_number || 1) : null;
            a.latest_cycle_duration_seconds = latestCompleted
              ? Number(latestCompleted.actual_productive_seconds ?? latestCompleted.accumulated_active_seconds ?? 0)
              : null;
          }
        } catch {
          // Graceful fallback when minimal mocks omit task_time_sessions
          for (const a of list) {
            a.assigned_qty = a.assigned_qty ?? a.daily_target ?? null;
            a.completed_qty = Number(a.completed_qty || 0);
            a.remaining_qty = a.remaining_qty ?? (a.assigned_qty != null ? Math.max(0, Number(a.assigned_qty) - a.completed_qty) : null);
            a.work_status = a.status === 'completed' ? 'completed' : 'not_started';
          }
        }
      }

      return res.json({ success: true, data: list });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch employee operation assignments.');
    }
  });

  router.post('/assignments', requireAnyPermission(['operations.assignments.create', 'operations.assignments.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      const {
        employee_id,
        department_id,
        product_id,
        operation_id,
        hardware_id,
        production_order_id,
        workstation,
        shift_id,
        supervisor_name,
        start_at,
        end_at,
        daily_target,
        assigned_qty,
        priority,
        assignment_date,
        close_previous_active,
        allow_concurrent,
        notes,
        remarks,
      } = req.body || {};

      if (!employee_id || !operation_id) {
        client.release();
        return res.status(400).json({ success: false, message: 'Employee and Operation are required.' });
      }

      const rawTargetQty = assigned_qty !== undefined && assigned_qty !== '' && assigned_qty !== null
        ? Number(assigned_qty)
        : daily_target !== undefined && daily_target !== '' && daily_target !== null
        ? Number(daily_target)
        : null;
      if (rawTargetQty !== null && (!Number.isFinite(rawTargetQty) || rawTargetQty <= 0)) {
        client.release();
        return res.status(400).json({ success: false, message: 'Assigned target quantity must be greater than zero.' });
      }

      const normalizedPriority = priority ? String(priority).trim().toLowerCase() : 'medium';
      if (!['low', 'medium', 'high', 'urgent'].includes(normalizedPriority)) {
        client.release();
        return res.status(400).json({ success: false, message: 'Priority must be low, medium, high, or urgent.' });
      }

      const startDt = start_at ? new Date(start_at) : new Date();
      const endDt = end_at ? new Date(end_at) : null;
      if (Number.isNaN(startDt.getTime()) || (endDt && Number.isNaN(endDt.getTime()))) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid assignment start_at or end_at date.' });
      }
      if (endDt && endDt.getTime() <= startDt.getTime()) {
        client.release();
        return res.status(400).json({ success: false, message: 'Assignment end date/time must be after start date/time.' });
      }
      const assignDateStr = assignment_date ? String(assignment_date).trim().slice(0, 10) : startDt.toISOString().slice(0, 10);
      if (Number.isNaN(new Date(`${assignDateStr}T00:00:00Z`).getTime())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid assignment_date.' });
      }

      const resolvedProductId = product_id !== undefined && product_id !== null && product_id !== '' ? Number(product_id) : null;
      const notesVal = String(notes ?? remarks ?? '').trim();

      await client.query('BEGIN');
      const empRes = await client.query(`SELECT * FROM performance_employees WHERE id = $1 AND is_active = TRUE LIMIT 1`, [Number(employee_id)]);
      if (!empRes.rows || empRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Active registered Performance Employee not found.' });
      }
      const emp = empRes.rows[0];
      const requestedDeptId = department_id ? Number(department_id) : (emp.department_id ? Number(emp.department_id) : undefined);
      const scopeCheck = await enforceOperationsScope(client, access, requestedDeptId, emp.id, Number(operation_id));
      if (!scopeCheck.allowed) {
        await client.query('ROLLBACK');
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const hwId = String(hardware_id || emp.hardware_id || '').trim().toUpperCase();
      if (!hwId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Employee has no Hardware ID registered. Assign a Hardware ID first.' });
      }

      // Close previous active assignment on transfer, OR guard against invalid overlapping active assignments
      if (close_previous_active !== false) {
        await client.query(
          `UPDATE employee_operation_assignments
           SET status = 'transferred', end_at = $1, updated_at = NOW()
           WHERE employee_id = $2 AND status = 'active' AND end_at IS NULL`,
          [startDt.toISOString(), emp.id]
        );
      } else if (!allow_concurrent) {
        const overlapRes = await client.query(
          `SELECT id, assignment_code, start_at, end_at
           FROM employee_operation_assignments
           WHERE employee_id = $1
             AND status = 'active'
             AND start_at < COALESCE($3::timestamptz, 'infinity'::timestamptz)
             AND COALESCE(end_at, 'infinity'::timestamptz) > $2::timestamptz
           LIMIT 1`,
          [emp.id, startDt.toISOString(), endDt ? endDt.toISOString() : null]
        );
        if (overlapRes.rows && overlapRes.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message: `Invalid overlapping assignment: employee already has active assignment ${overlapRes.rows[0].assignment_code} during this period. Enable close_previous_active or specify non-overlapping dates.`,
          });
        }
      }

      // Resolve effective standard time version ID for audit traceability
      const stdVerRes = await client.query(
        `SELECT id FROM operation_standard_history
         WHERE operation_id = $1
           AND (product_id = $2 OR product_id IS NULL)
           AND effective_from <= $3::timestamptz
           AND (effective_to IS NULL OR effective_to > $3::timestamptz)
         ORDER BY CASE WHEN product_id IS NOT NULL THEN 0 ELSE 1 END, effective_from DESC, id DESC
         LIMIT 1`,
        [Number(operation_id), resolvedProductId, startDt.toISOString()]
      );
      const stdVersionId = stdVerRes.rows?.[0]?.id ? Number(stdVerRes.rows[0].id) : null;

      // Validate operation exists, is active, has approved positive standard time, and matches department compatibility
      const opCheck = await client.query(
        `SELECT id, status, department_id, standard_time_minutes, standard_time_seconds, effective_from FROM manufacturing_operations WHERE id = $1 LIMIT 1`,
        [Number(operation_id)]
      );
      if (!opCheck.rows || opCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Selected operation was not found.' });
      }
      const targetOp = opCheck.rows[0];
      if (targetOp.status === 'inactive') {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Cannot assign employee to an inactive operation.' });
      }
      if (
        !(Number(targetOp.standard_time_minutes) > 0) ||
        (targetOp.standard_time_seconds != null && !(Number(targetOp.standard_time_seconds) > 0))
      ) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Cannot assign operation without an approved positive standard time.',
        });
      }
      if (!stdVersionId) {
        const anyHist = await client
          .query(`SELECT id FROM operation_standard_history WHERE operation_id = $1 LIMIT 1`, [Number(operation_id)])
          .catch(() => ({ rows: [] }));
        if (anyHist.rows && anyHist.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: 'No approved standard time is effective on the selected assignment date.',
          });
        }
      }
      const opDeptId = targetOp.department_id ? Number(targetOp.department_id) : null;
      if (department_id && opDeptId && Number(department_id) !== opDeptId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Selected operation does not belong to the chosen department.' });
      }
      if (emp.department_id && opDeptId && Number(emp.department_id) !== opDeptId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Operation department does not match employee department.' });
      }

      // Validate hardware device is not marked inactive in hardware_device_mappings
      const hwCheck = await client
        .query(`SELECT hardware_id, is_active FROM hardware_device_mappings WHERE UPPER(TRIM(hardware_id)) = $1 LIMIT 1`, [hwId])
        .catch(() => ({ rows: [] }));
      if (hwCheck.rows?.[0] && hwCheck.rows[0].is_active === false) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: `Hardware device "${hwId}" is inactive. Activate it or assign another device.` });
      }

      let shiftName = '';
      if (shift_id) {
        const sRes = await client.query(`SELECT name, is_active FROM manufacturing_shifts WHERE id = $1 LIMIT 1`, [Number(shift_id)]);
        if (!sRes.rows || sRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Selected shift was not found.' });
        }
        if (sRes.rows[0].is_active === false) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Cannot assign employee to an inactive shift.' });
        }
        shiftName = sRes.rows[0]?.name || '';
      }

      const resolvedDeptId = department_id ? Number(department_id) : (emp.department_id || opDeptId || null);
      const code = await generateAutoCode(client, 78201003, 'employee_operation_assignments', 'assignment_code', 'ASN', 5);
      const ins = await client.query(
        `INSERT INTO employee_operation_assignments
         (assignment_code, employee_id, emp_id, department_id, product_id, operation_id, standard_time_version_id, hardware_id, production_order_id, workstation, shift_id, shift_name, supervisor_name, start_at, end_at, daily_target, status, notes, assigned_by, priority, assignment_date, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'active', $17, $18, $19, $20, NOW(), NOW())
         RETURNING *`,
        [
          code,
          emp.id,
          emp.emp_id,
          resolvedDeptId,
          resolvedProductId,
          Number(operation_id),
          stdVersionId,
          hwId,
          production_order_id ? Number(production_order_id) : null,
          String(workstation || '').trim(),
          shift_id ? Number(shift_id) : null,
          shiftName,
          String(supervisor_name || '').trim(),
          startDt.toISOString(),
          endDt ? endDt.toISOString() : null,
          rawTargetQty,
          notesVal,
          req.user!.email,
          normalizedPriority,
          assignDateStr,
        ]
      );
      let created = ins.rows[0];

      // Initialize Phase 3 assigned_qty / completed_qty / remaining_qty via SAVEPOINT
      try {
        await client.query(`SAVEPOINT sp_assign_qty_init`);
        const qtyUpd = await client.query(
          `UPDATE employee_operation_assignments
           SET assigned_qty = $1,
               completed_qty = 0,
               remaining_qty = $1
           WHERE id = $2
           RETURNING *`,
          [rawTargetQty, created.id]
        );
        await client.query(`RELEASE SAVEPOINT sp_assign_qty_init`);
        if (qtyUpd.rows?.[0]) created = qtyUpd.rows[0];
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT sp_assign_qty_init`).catch(() => {});
        await client.query(`RELEASE SAVEPOINT sp_assign_qty_init`).catch(() => {});
        created = {
          ...created,
          assigned_qty: rawTargetQty,
          completed_qty: 0,
          remaining_qty: rawTargetQty,
        };
      }

      await client
        .query(
          `INSERT INTO employee_assignment_history
           (assignment_id, employee_id, action, reason, after_snapshot, changed_by, created_at)
           VALUES ($1, $2, 'created', $3, $4::jsonb, $5, NOW())`,
          [created.id, emp.id, String(notesVal || 'Assignment created').trim(), JSON.stringify(created), req.user!.email]
        )
        .catch(() => {});

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeOperationAssignment',
        entityId: created.assignment_code,
        action: 'ASSIGNMENT_CREATED',
        afterValues: created,
      });

      await client.query('COMMIT');
      return res.status(201).json({ success: true, message: `Assignment ${created.assignment_code} created.`, data: created });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to create employee operation assignment.');
    } finally {
      client.release();
    }
  });

  // Mid-shift transfer to another operation/product/workstation preserving complete history
  router.post('/assignments/:id/transfer', requireAnyPermission(['operations.assignments.edit', 'operations.assignments.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      const id = Number(req.params.id);
      const { product_id, operation_id, production_order_id, workstation, shift_id, transfer_at, priority, assignment_date, notes, remarks } = req.body || {};
      if (!operation_id) {
        client.release();
        return res.status(400).json({ success: false, message: 'Target Operation is required for transfer.' });
      }
      const transferTime = transfer_at ? new Date(transfer_at) : new Date();
      if (Number.isNaN(transferTime.getTime())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid transfer_at timestamp.' });
      }
      if (priority !== undefined && !['low', 'medium', 'high', 'urgent'].includes(String(priority).trim().toLowerCase())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Priority must be low, medium, high, or urgent.' });
      }

      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM employee_operation_assignments WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Assignment not found.' });
      }
      const prev = prevRes.rows[0];
      const scopeCheck = await enforceOperationsScope(
        client,
        access,
        prev.department_id ? Number(prev.department_id) : undefined,
        Number(prev.employee_id),
        Number(operation_id)
      );
      if (!scopeCheck.allowed) {
        await client.query('ROLLBACK');
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }
      if (prev.status !== 'active') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Cannot transfer assignment ${prev.assignment_code} because its status is "${prev.status}". Only active assignments can be transferred.`,
        });
      }
      if (prev.start_at && transferTime.getTime() < new Date(prev.start_at).getTime()) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Transfer time cannot be earlier than the previous assignment start time.',
        });
      }
      const targetOpCheck = await client.query(
        `SELECT id, status, department_id, standard_time_minutes, standard_time_seconds FROM manufacturing_operations WHERE id = $1 LIMIT 1`,
        [Number(operation_id)]
      );
      if (!targetOpCheck.rows || targetOpCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Target operation was not found.' });
      }
      const transferOp = targetOpCheck.rows[0];
      if (transferOp.status === 'inactive') {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Cannot transfer employee to an inactive operation.' });
      }
      if (
        !(Number(transferOp.standard_time_minutes) > 0) ||
        (transferOp.standard_time_seconds != null && !(Number(transferOp.standard_time_seconds) > 0))
      ) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Cannot transfer employee to an operation without an approved positive standard time.',
        });
      }
      if (
        prev.department_id &&
        transferOp.department_id &&
        Number(prev.department_id) !== Number(transferOp.department_id)
      ) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Target operation department does not match employee department.' });
      }

      // Check for any other conflicting active assignment on the same employee at transferTime
      const otherConflict = await client.query(
        `SELECT assignment_code FROM employee_operation_assignments
         WHERE employee_id = $1 AND id <> $2 AND status = 'active'
           AND COALESCE(end_at, 'infinity'::timestamptz) > $3::timestamptz
         LIMIT 1`,
        [prev.employee_id, id, transferTime.toISOString()]
      );
      if (otherConflict.rows && otherConflict.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Employee already has another active assignment (${otherConflict.rows[0].assignment_code}) overlapping the transfer window.`,
        });
      }

      let nextShiftId = shift_id !== undefined ? (shift_id ? Number(shift_id) : null) : prev.shift_id;
      let nextShiftName = prev.shift_name || '';
      if (shift_id !== undefined) {
        if (nextShiftId) {
          const sRes = await client.query(`SELECT name, is_active FROM manufacturing_shifts WHERE id = $1 LIMIT 1`, [nextShiftId]);
          if (!sRes.rows || sRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Target shift was not found.' });
          }
          if (sRes.rows[0].is_active === false) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'Cannot transfer employee to an inactive shift.' });
          }
          nextShiftName = sRes.rows[0].name || '';
        } else {
          nextShiftName = '';
        }
      }

      const nextProdId =
        product_id !== undefined
          ? product_id !== null && product_id !== ''
            ? Number(product_id)
            : null
          : prev.product_id;

      await client.query(
        `UPDATE employee_operation_assignments SET status = 'transferred', end_at = $1, updated_at = NOW() WHERE id = $2`,
        [transferTime.toISOString(), id]
      );

      const stdVerRes = await client.query(
        `SELECT id FROM operation_standard_history
         WHERE operation_id = $1
           AND (product_id = $2 OR product_id IS NULL)
           AND effective_from <= $3::timestamptz
           AND (effective_to IS NULL OR effective_to > $3::timestamptz)
         ORDER BY CASE WHEN product_id IS NOT NULL THEN 0 ELSE 1 END, effective_from DESC, id DESC
         LIMIT 1`,
        [Number(operation_id), nextProdId, transferTime.toISOString()]
      );
      const stdVersionId = stdVerRes.rows?.[0]?.id ? Number(stdVerRes.rows[0].id) : null;

      const transferReason = String(req.body?.transfer_reason || notes || remarks || `Transferred from ${prev.assignment_code}`).trim();
      const nextPriority = priority !== undefined ? String(priority).trim().toLowerCase() : (prev.priority || 'medium');
      const nextAssignDate = assignment_date ? String(assignment_date).trim().slice(0, 10) : transferTime.toISOString().slice(0, 10);
      const newCode = await generateAutoCode(client, 78201003, 'employee_operation_assignments', 'assignment_code', 'ASN', 5);
      const ins = await client.query(
        `INSERT INTO employee_operation_assignments
         (assignment_code, employee_id, emp_id, department_id, product_id, operation_id, standard_time_version_id, hardware_id, production_order_id, workstation, shift_id, shift_name, supervisor_name, start_at, end_at, daily_target, status, notes, assigned_by, priority, assignment_date, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NULL, $15, 'active', $16, $17, $18, $19, NOW(), NOW())
         RETURNING *`,
        [
          newCode,
          prev.employee_id,
          prev.emp_id,
          prev.department_id,
          nextProdId,
          Number(operation_id),
          stdVersionId,
          prev.hardware_id,
          production_order_id !== undefined ? (production_order_id ? Number(production_order_id) : null) : prev.production_order_id,
          workstation !== undefined ? String(workstation).trim() : prev.workstation,
          nextShiftId,
          nextShiftName,
          prev.supervisor_name,
          transferTime.toISOString(),
          prev.daily_target,
          transferReason,
          req.user!.email,
          nextPriority,
          nextAssignDate,
        ]
      );

      await client
        .query(
          `INSERT INTO employee_assignment_history
           (assignment_id, previous_assignment_id, employee_id, action, reason, before_snapshot, after_snapshot, changed_by, created_at)
           VALUES ($1, $2, $3, 'transferred', $4, $5::jsonb, $6::jsonb, $7, NOW())`,
          [ins.rows[0].id, prev.id, prev.employee_id, transferReason, JSON.stringify(prev), JSON.stringify(ins.rows[0]), req.user!.email]
        )
        .catch(() => {});

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeOperationAssignment',
        entityId: ins.rows[0].assignment_code,
        action: 'EMPLOYEE_OPERATION_TRANSFERRED',
        beforeValues: prev,
        afterValues: ins.rows[0],
        reason: transferReason,
      });

      await client.query('COMMIT');
      return res.status(201).json({ success: true, message: `Transferred employee to ${ins.rows[0].assignment_code}.`, data: ins.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to transfer employee assignment.');
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 7. HARDWARE EVENTS LOG & SUPERVISOR EXCEPTION QUEUE
  // =========================================================================
  router.get('/hardware/events', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const { status, exceptions_only, department_id, employee_id, limit = '100' } = req.query;
      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        department_id ? Number(department_id) : undefined,
        employee_id ? Number(employee_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const params: any[] = [];
      let sql = `
        SELECT e.*,
               pe.first_name, pe.last_name,
               mo.operation_code, mo.name AS operation_name,
               COALESCE(p.name, p.product_name) AS product_name,
               COALESCE(wo.wo_number, wo.work_order_number) AS production_order_number
        FROM hardware_production_events e
        LEFT JOIN performance_employees pe ON pe.id = e.employee_id
        LEFT JOIN manufacturing_operations mo ON mo.id = e.operation_id
        LEFT JOIN products p ON p.id = e.product_id
        LEFT JOIN work_orders wo ON wo.id = e.production_order_id
        WHERE 1=1
      `;
      if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        sql += ` AND COALESCE(e.department_id, pe.department_id) = $${params.length}`;
      }
      if (scopeCheck.employeeId) {
        params.push(scopeCheck.employeeId);
        sql += ` AND e.employee_id = $${params.length}`;
      }
      if (exceptions_only === 'true') {
        sql += ` AND e.processing_status IN ('exception_unassigned', 'exception_ambiguous', 'exception_expired_assignment', 'invalid_hardware', 'inactive_hardware', 'rejected_inactive', 'exception_invalid_operation', 'exception_invalid_timestamp', 'exception_missing_reference', 'exception_validation_error', 'rejected_no_active_cycle', 'rejected_paused_cycle', 'rejected_cancelled_cycle', 'rejected_assignment_completed', 'rejected_inconsistent_timing')`;
      } else if (status && status !== 'all') {
        params.push(String(status));
        sql += ` AND e.processing_status = $${params.length}`;
      }
      const lim = Math.min(300, Math.max(1, Number(limit) || 100));
      params.push(lim);
      sql += ` ORDER BY e.event_timestamp DESC, e.id DESC LIMIT $${params.length}`;
      const rows = await db.query(sql, params);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch hardware production events.');
    }
  });

  router.post('/hardware/exceptions/:id/resolve', requirePermission('operations.production.correct'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { action, employee_id, product_id, operation_id, production_order_id, workstation, update_hardware_mapping, resolution_notes } = req.body || {};

      await client.query('BEGIN');
      const evRes = await client.query(`SELECT * FROM hardware_production_events WHERE id = $1 FOR UPDATE`, [id]);
      if (!evRes.rows || evRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Hardware exception event not found.' });
      }
      const ev = evRes.rows[0];
      if (['accepted', 'resolved_accepted', 'resolved_discarded'].includes(ev.processing_status)) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Event ${ev.event_uid} is already finalized (${ev.processing_status}) and cannot be resolved again.`,
        });
      }

      if (action === 'discard') {
        const cleanNotes = String(resolution_notes || 'Discarded by supervisor').trim();
        const upd = await client.query(
          `UPDATE hardware_production_events
           SET processing_status = 'resolved_discarded', resolved_by = $1, resolved_at = NOW(), resolution_notes = $2
           WHERE id = $3 RETURNING *`,
          [req.user!.email, cleanNotes, id]
        );
        await client
          .query(
            `INSERT INTO hardware_exception_resolution_history
             (event_id, event_uid, action, previous_status, new_status, resolution_notes, before_snapshot, after_snapshot, resolved_by, created_at)
             VALUES ($1, $2, 'discarded', $3, 'resolved_discarded', $4, $5::jsonb, $6::jsonb, $7, NOW())`,
            [ev.id, ev.event_uid, ev.processing_status, cleanNotes, JSON.stringify(ev), JSON.stringify(upd.rows[0]), req.user!.email]
          )
          .catch(() => {});
        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'HardwareEventException',
          entityId: ev.event_uid,
          action: 'EXCEPTION_DISCARDED',
          beforeValues: ev,
          afterValues: upd.rows[0],
          reason: cleanNotes,
        });
        await client.query('COMMIT');
        return res.json({ success: true, message: 'Exception event discarded.', data: upd.rows[0] });
      }

      const finalEmpId = Number(employee_id || ev.employee_id);
      const finalProdId = product_id !== undefined ? (product_id ? Number(product_id) : null) : ev.product_id ? Number(ev.product_id) : null;
      const finalOpId = Number(operation_id || ev.operation_id);
      if (!finalEmpId || !finalOpId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Employee and Operation are required to resolve and credit this event.' });
      }

      // Validate target employee & operation exist and are active
      const empRes = await client.query(`SELECT id, emp_id, department_id, is_active FROM performance_employees WHERE id = $1 LIMIT 1`, [finalEmpId]);
      if (!empRes.rows || empRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Target employee was not found.' });
      }
      if (empRes.rows[0].is_active === false) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Cannot credit a hardware exception to an inactive employee.' });
      }
      const targetEmp = empRes.rows[0];

      const opRes = await client.query(`SELECT id, status, standard_time_minutes FROM manufacturing_operations WHERE id = $1 LIMIT 1`, [finalOpId]);
      if (!opRes.rows || opRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Target operation was not found.' });
      }
      if (opRes.rows[0].status === 'inactive') {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Cannot credit a hardware exception to an inactive operation.' });
      }

      const histRes = await client.query(
        `SELECT operation_id, product_id, standard_time_minutes, uom, effective_from, effective_to
         FROM operation_standard_history WHERE operation_id = $1`,
        [finalOpId]
      );
      const stdSnap = resolveApplicableStandardTime(
        histRes.rows || [],
        finalOpId,
        finalProdId,
        ev.event_timestamp,
        Number(opRes.rows[0]?.standard_time_minutes || 1)
      );

      const finalOrderId = production_order_id !== undefined ? (production_order_id ? Number(production_order_id) : null) : ev.production_order_id || null;
      const finalWs = workstation !== undefined ? String(workstation || '').trim() || null : ev.workstation || null;
      const cleanNotes = String(resolution_notes || 'Resolved by supervisor').trim();

      const upd = await client.query(
        `UPDATE hardware_production_events
         SET employee_id = $1, emp_id = $2, department_id = $3, product_id = $4, operation_id = $5,
             production_order_id = $6, workstation = $7, standard_time_snapshot_minutes = $8,
             processing_status = 'resolved_accepted', resolved_by = $9, resolved_at = NOW(), resolution_notes = $10
         WHERE id = $11 RETURNING *`,
        [
          finalEmpId,
          targetEmp.emp_id || ev.emp_id || null,
          targetEmp.department_id || ev.department_id || null,
          finalProdId,
          finalOpId,
          finalOrderId,
          finalWs,
          stdSnap,
          req.user!.email,
          cleanNotes,
          id,
        ]
      );

      // Optional: also update/create hardware_device_mappings for this hardware_id so future events match cleanly
      if (update_hardware_mapping && ev.hardware_id && ev.hardware_id !== 'UNMAPPED' && ev.hardware_id !== 'UNKNOWN') {
        const hwUpper = String(ev.hardware_id).trim().toUpperCase();
        await client
          .query(
            `INSERT INTO hardware_device_mappings (hardware_id, employee_id, operation_id, workstation, product_id, production_order_id, is_active, notes, updated_by, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, $8, NOW(), NOW())
             ON CONFLICT (hardware_id) DO UPDATE
             SET employee_id = EXCLUDED.employee_id, operation_id = EXCLUDED.operation_id, workstation = COALESCE(NULLIF(EXCLUDED.workstation, ''), hardware_device_mappings.workstation),
                 product_id = EXCLUDED.product_id, production_order_id = EXCLUDED.production_order_id, is_active = TRUE, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
            [hwUpper, finalEmpId, finalOpId, finalWs || '', finalProdId, finalOrderId, `Updated via exception ${ev.event_uid}`, req.user!.email]
          )
          .catch(() => {});
      }

      if (finalOrderId) {
        const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
        await client.query(
          `INSERT INTO wip_quantity_transactions
           (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, source_event_id, reference_id, performed_by, notes, created_at)
           VALUES ($1, $2, $3, $4, $5, 'component_completed', $6, $7, $8, $9, $10, NOW())`,
          [
            txCode,
            finalOrderId,
            finalProdId,
            finalOpId,
            finalEmpId,
            Number(ev.quantity || 1),
            ev.id,
            ev.event_uid,
            req.user!.email,
            `Supervisor resolved exception: ${cleanNotes}`,
          ]
        );
      }

      await client
        .query(
          `INSERT INTO hardware_exception_resolution_history
           (event_id, event_uid, action, previous_status, new_status, resolution_notes, before_snapshot, after_snapshot, resolved_by, created_at)
           VALUES ($1, $2, 'resolved_accepted', $3, 'resolved_accepted', $4, $5::jsonb, $6::jsonb, $7, NOW())`,
          [ev.id, ev.event_uid, ev.processing_status, cleanNotes, JSON.stringify(ev), JSON.stringify(upd.rows[0]), req.user!.email]
        )
        .catch(() => {});

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'HardwareEventException',
        entityId: ev.event_uid,
        action: 'EXCEPTION_RESOLVED_ACCEPTED',
        beforeValues: ev,
        afterValues: upd.rows[0],
        reason: cleanNotes,
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: 'Exception event resolved and credited.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to resolve hardware exception.');
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 8. OPTIONAL TASK TIMING WORKFLOW (Start / Pause / Resume / Complete) & DOWNTIME
  // =========================================================================
  router.get('/task-sessions', requireAnyPermission(READ_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT ts.*, pe.emp_id, pe.first_name, pe.last_name, mo.name AS operation_name,
                COALESCE(p.name, p.product_name, '') AS product_name
         FROM task_time_sessions ts
         JOIN performance_employees pe ON pe.id = ts.employee_id
         JOIN manufacturing_operations mo ON mo.id = ts.operation_id
         LEFT JOIN products p ON p.id = ts.product_id
         ORDER BY ts.started_at DESC LIMIT 100`
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch task time sessions.');
    }
  });

  router.post('/task-sessions/start', requirePermission('operations.assignments.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const { employee_id, assignment_id, product_id, operation_id, production_order_id, notes, started_at } = req.body || {};
      if (!employee_id || !operation_id) {
        client.release();
        return res.status(400).json({ success: false, message: 'Employee and Operation are required.' });
      }
      await client.query('BEGIN');
      const runningCheck = await client.query(
        `SELECT id, session_code FROM task_time_sessions WHERE employee_id = $1 AND status = 'running' LIMIT 1`,
        [Number(employee_id)]
      );
      if (runningCheck.rows && runningCheck.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Employee already has an active running work cycle (${runningCheck.rows[0].session_code || `#${runningCheck.rows[0].id}`}). Complete, pause, or cancel it first.`,
        });
      }
      const code = await generateAutoCode(client, 78201004, 'task_time_sessions', 'session_code', 'TSK', 5);
      const startIso = started_at ? new Date(started_at).toISOString() : new Date().toISOString();
      const ins = await client.query(
        `INSERT INTO task_time_sessions
         (session_code, employee_id, assignment_id, product_id, operation_id, production_order_id, status, started_at, cycle_number, excluded_pause_seconds, pause_history, notes, created_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'running', $7::timestamptz, 1, 0, '[]'::jsonb, $8, $9, NOW()) RETURNING *`,
        [
          code,
          Number(employee_id),
          assignment_id ? Number(assignment_id) : null,
          product_id ? Number(product_id) : null,
          Number(operation_id),
          production_order_id ? Number(production_order_id) : null,
          startIso,
          String(notes || '').trim(),
          req.user!.email,
        ]
      );
      await client.query('COMMIT');
      return res.status(201).json({ success: true, data: ins.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to start task timing session.');
    } finally {
      client.release();
    }
  });

  // Phase 2/3 Assignment Work Cycle Control: Start / Pause / Resume / Cancel Work
  router.post('/assignments/:id/start-work', requireAnyPermission(['operations.assignments.manage', 'operations.assignments.edit', 'operations.production.correct']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { started_at, notes } = req.body || {};
      const startDt = started_at ? new Date(started_at) : new Date();
      if (Number.isNaN(startDt.getTime())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid started_at timestamp.' });
      }

      await client.query('BEGIN');
      const assignRes = await client.query(`SELECT * FROM employee_operation_assignments WHERE id = $1 FOR UPDATE`, [id]);
      if (!assignRes.rows || assignRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Assignment not found.' });
      }
      const assign = assignRes.rows[0];
      if (assign.status !== 'active') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Cannot start work on assignment ${assign.assignment_code || `#${id}`} because its status is "${assign.status}".`,
        });
      }

      const targetQty =
        assign.assigned_qty != null && Number(assign.assigned_qty) > 0
          ? Number(assign.assigned_qty)
          : assign.daily_target != null && Number(assign.daily_target) > 0
          ? Number(assign.daily_target)
          : null;
      if (targetQty !== null && Number(assign.completed_qty || 0) >= targetQty) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Assignment ${assign.assignment_code || `#${id}`} has already completed its target quantity (${targetQty}).`,
        });
      }

      // Enforce single running cycle per employee
      const activeRunRes = await client.query(
        `SELECT * FROM task_time_sessions WHERE employee_id = $1 AND status = 'running' LIMIT 1`,
        [assign.employee_id]
      );
      if (activeRunRes.rows && activeRunRes.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Employee already has a running work cycle (${activeRunRes.rows[0].session_code || `#${activeRunRes.rows[0].id}`}). Complete or pause it before starting another.`,
        });
      }

      const pausedRes = await client.query(
        `SELECT id, session_code FROM task_time_sessions WHERE assignment_id = $1 AND status = 'paused' LIMIT 1`,
        [id]
      );
      if (pausedRes.rows && pausedRes.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Work cycle ${pausedRes.rows[0].session_code || `#${pausedRes.rows[0].id}`} is paused. Resume work instead of starting a duplicate cycle.`,
        });
      }

      const maxCycleRes = await client.query(
        `SELECT COALESCE(MAX(cycle_number), 0) AS max_cycle FROM task_time_sessions WHERE assignment_id = $1`,
        [id]
      );
      const nextCycleNumber = Number(maxCycleRes.rows?.[0]?.max_cycle || 0) + 1;
      const code = await generateAutoCode(client, 78201004, 'task_time_sessions', 'session_code', 'TSK', 5);
      const ins = await client.query(
        `INSERT INTO task_time_sessions
         (session_code, employee_id, assignment_id, product_id, operation_id, production_order_id, status, started_at, cycle_number, excluded_pause_seconds, accumulated_active_seconds, completed_qty, pause_history, notes, created_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'running', $7::timestamptz, $8, 0, 0, 0, '[]'::jsonb, $9, $10, NOW())
         RETURNING *`,
        [
          code,
          assign.employee_id,
          assign.id,
          assign.product_id || null,
          assign.operation_id,
          assign.production_order_id || null,
          startDt.toISOString(),
          nextCycleNumber,
          String(notes || `Started cycle #${nextCycleNumber} for ${assign.assignment_code}`).trim(),
          req.user!.email,
        ]
      );

      await client.query('COMMIT');
      return res.status(201).json({
        success: true,
        message: `Work started for ${assign.assignment_code} (Cycle #${nextCycleNumber}).`,
        data: ins.rows[0],
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to start assignment work cycle.');
    } finally {
      client.release();
    }
  });

  router.post('/assignments/:id/pause-work', requireAnyPermission(['operations.assignments.manage', 'operations.assignments.edit', 'operations.production.correct']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { paused_at, reason, category, approval_status } = req.body || {};
      const pauseDt = paused_at ? new Date(paused_at) : new Date();
      if (Number.isNaN(pauseDt.getTime())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid paused_at timestamp.' });
      }

      await client.query('BEGIN');
      const curRes = await client.query(
        `SELECT * FROM task_time_sessions WHERE assignment_id = $1 AND status = 'running' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [id]
      );
      if (!curRes.rows || curRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ success: false, message: 'No running work cycle found for this assignment.' });
      }
      const cur = curRes.rows[0];
      const hist = parsePauseHistory(cur.pause_history);
      const access = resolveOperationsAccess(req);
      const canSelfApprovePause =
        access.isSuperAdmin ||
        access.permissions.has('performance.flags.review') ||
        access.permissions.has('operations.downtime.approve');
      const requestedStatus =
        approval_status === 'approved' && canSelfApprovePause
          ? 'approved'
          : approval_status === 'rejected' && canSelfApprovePause
          ? 'rejected'
          : 'pending';
      hist.push({
        paused_at: pauseDt.toISOString(),
        resumed_at: null,
        reason: String(reason || 'Operator pause').trim(),
        category: category ? String(category).trim() : 'operator_pause',
        approval_status: requestedStatus,
        approved_by: requestedStatus === 'approved' ? req.user?.email || null : null,
        approved_at: requestedStatus === 'approved' ? new Date().toISOString() : null,
      });

      const upd = await client.query(
        `UPDATE task_time_sessions
         SET status = 'paused',
             paused_at = $1::timestamptz,
             pause_history = $2::jsonb,
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [pauseDt.toISOString(), JSON.stringify(hist), cur.id]
      );
      await client.query('COMMIT');
      return res.json({ success: true, message: 'Work cycle paused.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to pause assignment work cycle.');
    } finally {
      client.release();
    }
  });

  router.post('/assignments/:id/resume-work', requireAnyPermission(['operations.assignments.manage', 'operations.assignments.edit', 'operations.production.correct']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { resumed_at } = req.body || {};
      const resumeDt = resumed_at ? new Date(resumed_at) : new Date();
      if (Number.isNaN(resumeDt.getTime())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid resumed_at timestamp.' });
      }

      await client.query('BEGIN');
      const curRes = await client.query(
        `SELECT * FROM task_time_sessions WHERE assignment_id = $1 AND status = 'paused' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [id]
      );
      if (!curRes.rows || curRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ success: false, message: 'No paused work cycle found for this assignment.' });
      }
      const cur = curRes.rows[0];
      const otherRunning = await client.query(
        `SELECT id, session_code FROM task_time_sessions WHERE employee_id = $1 AND status = 'running' AND id <> $2 LIMIT 1`,
        [cur.employee_id, cur.id]
      );
      if (otherRunning.rows && otherRunning.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Cannot resume: employee already has another running cycle (${otherRunning.rows[0].session_code || `#${otherRunning.rows[0].id}`}).`,
        });
      }

      const pauseStartMs = cur.paused_at ? new Date(cur.paused_at).getTime() : resumeDt.getTime();
      const addedPauseSecs = Math.max(0, Math.round((resumeDt.getTime() - pauseStartMs) / 1000));
      const nextExcludedSecs = Number(cur.excluded_pause_seconds || 0) + addedPauseSecs;

      const hist = parsePauseHistory(cur.pause_history);
      for (let i = hist.length - 1; i >= 0; i--) {
        if (!hist[i].resumed_at) {
          hist[i].resumed_at = resumeDt.toISOString();
          hist[i].duration_seconds = addedPauseSecs;
          break;
        }
      }

      const upd = await client.query(
        `UPDATE task_time_sessions
         SET status = 'running',
             paused_at = NULL,
             excluded_pause_seconds = $1,
             pause_history = $2::jsonb,
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [nextExcludedSecs, JSON.stringify(hist), cur.id]
      );
      await client.query('COMMIT');
      return res.json({
        success: true,
        message: `Work cycle resumed (excluded pause time: ${nextExcludedSecs}s).`,
        data: upd.rows[0],
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to resume assignment work cycle.');
    } finally {
      client.release();
    }
  });

  router.post('/assignments/:id/cancel-work', requireAnyPermission(['operations.assignments.manage', 'operations.assignments.edit', 'operations.production.correct']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { reason } = req.body || {};
      await client.query('BEGIN');
      const curRes = await client.query(
        `SELECT * FROM task_time_sessions WHERE assignment_id = $1 AND status IN ('running', 'paused') ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [id]
      );
      if (!curRes.rows || curRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ success: false, message: 'No running or paused work cycle found to cancel.' });
      }
      const cur = curRes.rows[0];
      const upd = await client.query(
        `UPDATE task_time_sessions
         SET status = 'cancelled',
             cancelled_at = NOW(),
             notes = TRIM(CONCAT(COALESCE(notes, ''), CASE WHEN COALESCE(notes, '') = '' THEN '' ELSE ' | ' END, 'Cancelled: ', $1)),
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [String(reason || 'Cancelled by supervisor').trim(), cur.id]
      );
      await client.query('COMMIT');
      return res.json({ success: true, message: 'Work cycle cancelled.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to cancel assignment work cycle.');
    } finally {
      client.release();
    }
  });

  router.post(
    '/task-sessions/:id/:action',
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (req.params.action === 'pause-review') return next('route');
      return requirePermission('operations.assignments.manage')(req, res, next);
    },
    async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const id = Number(req.params.id);
      const action = req.params.action;
      const curRes = await db.query(`SELECT * FROM task_time_sessions WHERE id = $1 LIMIT 1`, [id]);
      if (!curRes.rows || curRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Task session not found.' });
      }
      const cur = curRes.rows[0];
      const now = req.body?.timestamp ? new Date(req.body.timestamp) : new Date();

      if (action === 'pause' && cur.status === 'running') {
        const delta = Math.max(0, Math.floor((now.getTime() - new Date(cur.updated_at || cur.started_at).getTime()) / 1000));
        const hist = parsePauseHistory(cur.pause_history);
        hist.push({ paused_at: now.toISOString(), resumed_at: null, reason: String(req.body?.reason || 'Paused').trim() });
        const upd = await db.query(
          `UPDATE task_time_sessions
           SET status = 'paused',
               paused_at = $1::timestamptz,
               accumulated_active_seconds = accumulated_active_seconds + $2,
               pause_history = $3::jsonb,
               updated_at = NOW()
           WHERE id = $4 RETURNING *`,
          [now.toISOString(), delta, JSON.stringify(hist), id]
        );
        return res.json({ success: true, data: upd.rows[0] });
      }
      if (action === 'resume' && cur.status === 'paused') {
        const pauseStartMs = cur.paused_at ? new Date(cur.paused_at).getTime() : now.getTime();
        const pauseSecs = Math.max(0, Math.round((now.getTime() - pauseStartMs) / 1000));
        const nextExcludedSecs = Number(cur.excluded_pause_seconds || 0) + pauseSecs;
        const hist = parsePauseHistory(cur.pause_history);
        for (let i = hist.length - 1; i >= 0; i--) {
          if (!hist[i].resumed_at) {
            hist[i].resumed_at = now.toISOString();
            hist[i].duration_seconds = pauseSecs;
            break;
          }
        }
        const upd = await db.query(
          `UPDATE task_time_sessions
           SET status = 'running',
               paused_at = NULL,
               excluded_pause_seconds = $1,
               pause_history = $2::jsonb,
               updated_at = NOW()
           WHERE id = $3 RETURNING *`,
          [nextExcludedSecs, JSON.stringify(hist), id]
        );
        return res.json({ success: true, data: upd.rows[0] });
      }
      if (action === 'cancel' && (cur.status === 'running' || cur.status === 'paused')) {
        const upd = await db.query(
          `UPDATE task_time_sessions SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
          [id]
        );
        return res.json({ success: true, data: upd.rows[0] });
      }
      if (action === 'complete') {
        const timing = computeCycleTiming({
          startedAt: cur.started_at,
          completedAt: now,
          excludedPauseSeconds: cur.excluded_pause_seconds,
          pauseHistory: cur.pause_history,
        });
        const completedQty = Math.max(0, Number(req.body?.completed_qty || 1));
        const upd = await db.query(
          `UPDATE task_time_sessions
           SET status = 'completed',
               completed_at = $1::timestamptz,
               completed_qty = $2,
               actual_productive_seconds = $3,
               accumulated_active_seconds = $4,
               updated_at = NOW()
           WHERE id = $5 RETURNING *`,
          [now.toISOString(), completedQty, timing.valid ? timing.actualProductiveSeconds : 0, Math.round(timing.valid ? timing.actualProductiveSeconds : 0), id]
        );
        return res.json({ success: true, data: upd.rows[0] });
      }
      return res.status(400).json({ success: false, message: `Invalid action "${action}" for session status "${cur.status}".` });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to update task timing session.');
    }
  });

  // Authorised Downtime Logs
  router.get('/downtime', requireAnyPermission(READ_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT dl.*, pe.emp_id, pe.first_name, pe.last_name, mo.name AS operation_name, d.name AS department_name
         FROM production_downtime_logs dl
         LEFT JOIN performance_employees pe ON pe.id = dl.employee_id
         LEFT JOIN manufacturing_operations mo ON mo.id = dl.operation_id
         LEFT JOIN departments d ON d.id = dl.department_id
         ORDER BY CASE WHEN dl.status = 'active' THEN 0 ELSE 1 END, dl.start_at DESC LIMIT 150`
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch downtime logs.');
    }
  });

  router.post(
    '/downtime',
    requireAnyPermission(['operations.downtime.record', 'operations.assignments.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const {
          employee_id,
          department_id,
          production_order_id,
          operation_id,
          workstation,
          affected_employee_ids,
          scope_type,
          downtime_category,
          downtime_type,
          start_at,
          end_at,
          duration_minutes,
          reason,
        } = req.body || {};

        let startDt: Date;
        let endDt: Date;
        let dur: number;
        if (start_at && end_at) {
          startDt = new Date(start_at);
          endDt = new Date(end_at);
          if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime()) || endDt.getTime() <= startDt.getTime()) {
            client.release();
            return res.status(400).json({ success: false, message: 'Downtime end_at must be after start_at.' });
          }
          dur = round2((endDt.getTime() - startDt.getTime()) / 60_000);
        } else {
          dur = Number(duration_minutes);
          if (!Number.isFinite(dur) || dur <= 0) {
            client.release();
            return res.status(400).json({ success: false, message: 'Downtime type and positive duration_minutes (or start_at & end_at) are required.' });
          }
          startDt = start_at ? new Date(start_at) : new Date(Date.now() - dur * 60000);
          endDt = new Date(startDt.getTime() + dur * 60000);
        }
        if (!downtime_type) {
          client.release();
          return res.status(400).json({ success: false, message: 'Downtime type is required.' });
        }

        const resolvedScope = ['employee', 'workstation', 'department'].includes(String(scope_type || ''))
          ? String(scope_type)
          : workstation
          ? 'workstation'
          : department_id && !employee_id
          ? 'department'
          : 'employee';
        const resolvedCat = downtime_category === 'planned' ? 'planned' : 'unplanned';
        const affIds = Array.isArray(affected_employee_ids)
          ? affected_employee_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
          : employee_id
          ? [Number(employee_id)]
          : [];

        await client.query('BEGIN');

        // Overlap guard for same resource
        if (resolvedScope === 'employee' && employee_id) {
          const ov = await client
            .query(
              `SELECT downtime_code FROM production_downtime_logs
               WHERE scope_type = 'employee' AND employee_id = $1 AND status IN ('active', 'pending_approval', 'approved')
                 AND start_at < $3::timestamptz AND COALESCE(end_at, 'infinity'::timestamptz) > $2::timestamptz LIMIT 1`,
              [Number(employee_id), startDt.toISOString(), endDt.toISOString()]
            )
            .catch(() => ({ rows: [] }));
          if (ov.rows && ov.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Overlapping downtime conflict: ${ov.rows[0].downtime_code} already covers this time window.`,
            });
          }
        } else if (resolvedScope === 'workstation' && workstation) {
          const ov = await client
            .query(
              `SELECT downtime_code FROM production_downtime_logs
               WHERE scope_type = 'workstation' AND UPPER(TRIM(workstation)) = UPPER(TRIM($1)) AND status IN ('active', 'pending_approval', 'approved')
                 AND start_at < $3::timestamptz AND COALESCE(end_at, 'infinity'::timestamptz) > $2::timestamptz LIMIT 1`,
              [String(workstation).trim(), startDt.toISOString(), endDt.toISOString()]
            )
            .catch(() => ({ rows: [] }));
          if (ov.rows && ov.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Overlapping workstation downtime conflict: ${ov.rows[0].downtime_code} already covers this time window.`,
            });
          }
        } else if (resolvedScope === 'department' && department_id) {
          const ov = await client
            .query(
              `SELECT downtime_code FROM production_downtime_logs
               WHERE scope_type = 'department' AND department_id = $1 AND status IN ('active', 'pending_approval', 'approved')
                 AND start_at < $3::timestamptz AND COALESCE(end_at, 'infinity'::timestamptz) > $2::timestamptz LIMIT 1`,
              [Number(department_id), startDt.toISOString(), endDt.toISOString()]
            )
            .catch(() => ({ rows: [] }));
          if (ov.rows && ov.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Overlapping department downtime conflict: ${ov.rows[0].downtime_code} already covers this time window.`,
            });
          }
        }

        const actorUser = req.user?.id ? store.findUserById(req.user.id) : undefined;
        const actorPerms = actorUser ? store.getUserEffectivePermissions(actorUser) : store.getRolePermissions(req.user?.role || 'user');
        const canAutoApprove =
          req.user?.role === 'admin' ||
          req.user?.role === 'super_admin' ||
          actorPerms.includes('*') ||
          actorPerms.some((p: string) => ['operations.downtime.approve', 'operations.assignments.manage', 'operations.manage'].includes(p));
        const shouldApprove = req.body?.require_approval ? false : canAutoApprove;

        const code = await generateAutoCode(client, 78201005, 'production_downtime_logs', 'downtime_code', 'DT', 5);
        const ins = await client.query(
          `INSERT INTO production_downtime_logs
           (downtime_code, employee_id, department_id, production_order_id, operation_id, downtime_type, downtime_category,
            scope_type, workstation, affected_employee_ids, status, start_at, end_at, duration_minutes,
            is_approved, approved_by, approved_at, reported_by, reason, created_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::int[], $11, $12, $13, $14, $15, $16, $17, $18, $19, $18, NOW()) RETURNING *`,
          [
            code,
            employee_id ? Number(employee_id) : null,
            department_id ? Number(department_id) : null,
            production_order_id ? Number(production_order_id) : null,
            operation_id ? Number(operation_id) : null,
            String(downtime_type),
            resolvedCat,
            resolvedScope,
            workstation ? String(workstation).trim() : null,
            affIds,
            shouldApprove ? 'approved' : 'pending_approval',
            startDt.toISOString(),
            endDt.toISOString(),
            dur,
            shouldApprove,
            shouldApprove ? req.user!.email : null,
            shouldApprove ? new Date().toISOString() : null,
            req.user!.email,
            String(reason || '').trim(),
          ]
        );
        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'ProductionDowntime',
          entityId: code,
          action: shouldApprove ? 'DOWNTIME_LOGGED_APPROVED' : 'DOWNTIME_LOGGED_PENDING',
          afterValues: ins.rows[0],
        });
        await client.query('COMMIT');
        return res.status(201).json({ success: true, message: `Downtime ${code} logged (${dur} min).`, data: ins.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to log downtime.');
      } finally {
        client.release();
      }
    }
  );

  // =========================================================================
  // 9. QUALITY MANAGEMENT & REWORK CONTROL (Zero Double-Counting)
  // =========================================================================
  const QUALITY_VIEW_PERMS = [
    'operations.quality.view',
    'operations.quality.create',
    'operations.quality.edit',
    'operations.quality.inspect',
    'operations.quality.approve',
    'operations.quality.reject',
    'operations.manage',
    'operations.view',
  ];
  router.get('/quality-inspections', requireAnyPermission(QUALITY_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const { employee_id, department_id, operation_id, production_order_id, rework_status, workflow_status } = req.query;
      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        department_id ? Number(department_id) : undefined,
        employee_id ? Number(employee_id) : undefined,
        operation_id ? Number(operation_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const params: any[] = [];
      let sql = `
        SELECT qi.*,
               pe.emp_id, pe.first_name, pe.last_name, pe.department_id,
               COALESCE(d.name, pe.department, '') AS department_name,
               mo.operation_code, mo.name AS operation_name,
               rmo.name AS responsible_operation_name,
               COALESCE(p.name, p.product_name, '') AS product_name,
               COALESCE(wo.wo_number, wo.work_order_number) AS production_order_number
        FROM operation_quality_inspections qi
        JOIN performance_employees pe ON pe.id = qi.employee_id
        JOIN manufacturing_operations mo ON mo.id = qi.operation_id
        LEFT JOIN departments d ON d.id = pe.department_id
        LEFT JOIN manufacturing_operations rmo ON rmo.id = qi.responsible_operation_id
        LEFT JOIN products p ON p.id = qi.product_id
        LEFT JOIN work_orders wo ON wo.id = qi.production_order_id
        WHERE 1=1
      `;
      if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        sql += ` AND pe.department_id = $${params.length}`;
      } else if (scopeCheck.allowedDepartmentIds && scopeCheck.allowedDepartmentIds.length > 0) {
        params.push(scopeCheck.allowedDepartmentIds);
        sql += ` AND pe.department_id = ANY($${params.length}::int[])`;
      }
      if (scopeCheck.employeeId) {
        params.push(scopeCheck.employeeId);
        sql += ` AND qi.employee_id = $${params.length}`;
      } else if (scopeCheck.allowedEmployeeIds && scopeCheck.allowedEmployeeIds.length > 0) {
        params.push(scopeCheck.allowedEmployeeIds);
        sql += ` AND qi.employee_id = ANY($${params.length}::int[])`;
      }
      if (operation_id) {
        params.push(Number(operation_id));
        sql += ` AND qi.operation_id = $${params.length}`;
      } else if (scopeCheck.allowedOperationIds && scopeCheck.allowedOperationIds.length > 0) {
        params.push(scopeCheck.allowedOperationIds);
        sql += ` AND qi.operation_id = ANY($${params.length}::int[])`;
      }
      if (production_order_id) {
        params.push(Number(production_order_id));
        sql += ` AND qi.production_order_id = $${params.length}`;
      }
      if (rework_status && rework_status !== 'all') {
        params.push(String(rework_status));
        sql += ` AND qi.rework_status = $${params.length}`;
      }
      if (workflow_status && workflow_status !== 'all') {
        params.push(String(workflow_status));
        sql += ` AND qi.workflow_status = $${params.length}`;
      }
      sql += ` ORDER BY qi.inspected_at DESC, qi.id DESC LIMIT 200`;
      const rows = await db.query(sql, params);
      const enriched = (rows.rows || []).map((r: any) => {
        const calc = calculateQualityMetrics({
          submitted_qty: Number(r.submitted_qty),
          inspected_qty: Number(r.inspected_qty),
          first_pass_accepted_qty: Number(r.first_pass_accepted_qty),
          rejected_qty: Number(r.rejected_qty),
          rework_qty: Number(r.rework_qty),
          accepted_after_rework_qty: Number(r.accepted_after_rework_qty),
          pending_inspection_qty: Number(r.pending_inspection_qty),
        });
        return {
          ...r,
          rework_minutes: Number(r.rework_minutes || 0),
          final_accepted_qty: calc.final_accepted_qty,
          first_pass_quality_pct: calc.first_pass_quality_pct,
          final_acceptance_pct: calc.final_acceptance_pct,
        };
      });
      return res.json({ success: true, data: enriched });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch quality inspections.');
    }
  });

  router.post(
    '/quality-inspections',
    requireAnyPermission(['operations.quality.create', 'operations.quality.inspect', 'operations.quality.approve']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const access = resolveOperationsAccess(req);
        const {
          employee_id,
          department_id,
          product_id,
          operation_id,
          responsible_operation_id,
          production_order_id,
          assignment_id,
          inspection_scope,
          submitted_qty,
          inspected_qty,
          first_pass_accepted_qty,
          rejected_qty,
          rework_qty,
          accepted_after_rework_qty,
          rework_minutes,
          defect_reason,
          defect_reason_id,
          defect_category,
          rework_status,
          inspector_name,
          inspected_at,
          idempotency_key,
          remarks,
        } = req.body || {};

        if (!employee_id || !operation_id) {
          client.release();
          return res.status(400).json({ success: false, message: 'Employee and Operation are required.' });
        }

        let inspectedAtIso: string | null = null;
        if (inspected_at) {
          const parsedInsp = new Date(inspected_at);
          if (Number.isNaN(parsedInsp.getTime())) {
            client.release();
            return res.status(400).json({ success: false, message: 'Invalid inspection date/time.' });
          }
          inspectedAtIso = parsedInsp.toISOString();
        }

        const resolvedProductId = product_id !== undefined && product_id !== null && product_id !== '' ? Number(product_id) : null;
        const reworkMins = Math.max(0, Number(rework_minutes || 0));

        const calc = calculateQualityMetrics({
          submitted_qty: Number(submitted_qty),
          inspected_qty: Number(inspected_qty),
          first_pass_accepted_qty: Number(first_pass_accepted_qty || 0),
          rejected_qty: Number(rejected_qty || 0),
          rework_qty: Number(rework_qty || 0),
          accepted_after_rework_qty: Number(accepted_after_rework_qty || 0),
        });
        if (!calc.valid) {
          client.release();
          return res.status(400).json({ success: false, message: calc.error });
        }

        const derivedReworkStatus =
          rework_status ||
          (calc.rework_qty === 0
            ? 'none'
            : calc.accepted_after_rework_qty >= calc.rework_qty
              ? 'rework_completed'
              : 'pending_rework');
        const derivedWorkflowStatus =
          calc.pending_inspection_qty > 0
            ? 'pending'
            : calc.rework_qty > 0 && calc.accepted_after_rework_qty < calc.rework_qty
            ? 'rework'
            : calc.rejected_qty > 0 && calc.final_accepted_qty === 0
            ? 'rejected'
            : 'accepted';

        await client.query('BEGIN');

        // Verify referenced employee and operation exist and enforce supervisor department scope
        const empExists = await client.query(`SELECT id, department_id FROM performance_employees WHERE id = $1 LIMIT 1`, [Number(employee_id)]);
        if (!empExists.rows || empExists.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Selected employee was not found.' });
        }
        const scopeCheck = await enforceOperationsScope(
          client,
          access,
          department_id ? Number(department_id) : (empExists.rows[0].department_id ? Number(empExists.rows[0].department_id) : undefined),
          Number(employee_id),
          Number(operation_id)
        );
        if (!scopeCheck.allowed) {
          await client.query('ROLLBACK');
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }

        const opExists = await client.query(`SELECT id FROM manufacturing_operations WHERE id = $1 LIMIT 1`, [Number(operation_id)]);
        if (!opExists.rows || opExists.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Selected operation was not found.' });
        }

        let resolvedDefectReason = String(defect_reason || '').trim();
        let resolvedDefectCategory = defect_category ? String(defect_category).trim() : null;
        if (defect_reason_id && !resolvedDefectReason) {
          const defRes = await client
            .query(`SELECT reason_name, category FROM quality_defect_reasons WHERE id = $1 LIMIT 1`, [Number(defect_reason_id)])
            .catch(() => ({ rows: [] }));
          if (defRes.rows?.[0]) {
            resolvedDefectReason = defRes.rows[0].reason_name || '';
            resolvedDefectCategory = resolvedDefectCategory || defRes.rows[0].category || null;
          }
        }

        const cleanIdem = String(idempotency_key || '').trim();
        if (cleanIdem) {
          const dupQc = await client
            .query(`SELECT * FROM operation_quality_inspections WHERE idempotency_key = $1 LIMIT 1`, [cleanIdem])
            .catch(() => ({ rows: [] }));
          if (dupQc.rows && dupQc.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Duplicate inspection submission blocked (${dupQc.rows[0].inspection_code} already exists for this batch key).`,
              data: dupQc.rows[0],
            });
          }
        }

        const code = await generateAutoCode(client, 78201006, 'operation_quality_inspections', 'inspection_code', 'QC', 5);
        const ins = await client.query(
          `INSERT INTO operation_quality_inspections
           (inspection_code, employee_id, product_id, operation_id, responsible_operation_id, production_order_id, assignment_id, inspection_scope,
            submitted_qty, inspected_qty, first_pass_accepted_qty, rejected_qty, rework_qty, accepted_after_rework_qty, pending_inspection_qty,
            rework_minutes, defect_reason, defect_reason_id, defect_category, rework_status, workflow_status, idempotency_key, inspector_id, inspector_name, inspected_at, remarks, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NULLIF($22,''),$23,$24,COALESCE($26::timestamptz, NOW()),$25,NOW(),NOW())
           RETURNING *`,
          [
            code,
            Number(employee_id),
            resolvedProductId,
            Number(operation_id),
            responsible_operation_id ? Number(responsible_operation_id) : Number(operation_id),
            production_order_id ? Number(production_order_id) : null,
            assignment_id ? Number(assignment_id) : null,
            inspection_scope === 'final_product' ? 'final_product' : 'component',
            calc.submitted_qty,
            calc.inspected_qty,
            calc.first_pass_accepted_qty,
            calc.rejected_qty,
            calc.rework_qty,
            calc.accepted_after_rework_qty,
            calc.pending_inspection_qty,
            round2(reworkMins),
            resolvedDefectReason,
            defect_reason_id ? Number(defect_reason_id) : null,
            resolvedDefectCategory,
            derivedReworkStatus,
            derivedWorkflowStatus,
            cleanIdem,
            req.user!.id,
            String(inspector_name || req.user!.email).trim(),
            String(remarks || '').trim(),
            inspectedAtIso,
          ]
        );
        const created = ins.rows[0];

        // Post atomic WIP ledger transactions for component QC approvals/rejections/rework
        if (production_order_id && inspection_scope !== 'final_product') {
          const ordId = Number(production_order_id);
          const postTx = async (txType: string, q: number, note: string) => {
            if (q <= 0) return;
            const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
            await client.query(
              `INSERT INTO wip_quantity_transactions
               (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
              [txCode, ordId, resolvedProductId, Number(operation_id), Number(employee_id), txType, q, code, req.user!.email, note]
            );
          };
          await postTx('component_qc_accepted', calc.first_pass_accepted_qty, `First-pass QC accepted (${code})`);
          await postTx('component_qc_rejected', calc.rejected_qty, `QC rejected: ${defect_reason || 'Defect'} (${code})`);
          await postTx('component_rework_started', calc.rework_qty, `Sent to rework (${code})`);
          await postTx('component_rework_accepted', calc.accepted_after_rework_qty, `Accepted after rework (${code})`);
        }

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'QualityInspection',
          entityId: code,
          action: 'QUALITY_INSPECTION_APPROVED',
          afterValues: { ...created, final_accepted_qty: calc.final_accepted_qty, first_pass_quality_pct: calc.first_pass_quality_pct },
        });

        await client.query('COMMIT');
        return res.status(201).json({
          success: true,
          message: `Quality inspection ${code} recorded (Final Accepted: ${calc.final_accepted_qty}).`,
          data: {
            ...created,
            final_accepted_qty: calc.final_accepted_qty,
            first_pass_quality_pct: calc.first_pass_quality_pct,
            final_acceptance_pct: calc.final_acceptance_pct,
          },
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to record quality inspection.');
      } finally {
        client.release();
      }
    }
  );

  // Update rework completion on an existing inspection (credits only the incremental newly-accepted rework delta!)
  router.put('/quality-inspections/:id/rework', requireAnyPermission(['operations.quality.edit', 'operations.quality.approve']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      const id = Number(req.params.id);
      const { accepted_after_rework_qty, rework_minutes, rework_status, remarks } = req.body || {};

      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM operation_quality_inspections WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
      }
      const prev = prevRes.rows[0];
      const scopeCheck = await enforceOperationsScope(client, access, undefined, Number(prev.employee_id), Number(prev.operation_id));
      if (!scopeCheck.allowed) {
        await client.query('ROLLBACK');
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }
      const nextAcceptedRework = Number(accepted_after_rework_qty);
      if (!Number.isFinite(nextAcceptedRework) || nextAcceptedRework < 0 || nextAcceptedRework > Number(prev.rework_qty)) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: `Accepted after rework (${nextAcceptedRework}) cannot exceed rework quantity (${prev.rework_qty}).`,
        });
      }

      const nextReworkMinutes =
        rework_minutes !== undefined && rework_minutes !== '' && rework_minutes !== null
          ? Math.max(0, Number(rework_minutes))
          : Number(prev.rework_minutes || 0);
      const delta = round4(nextAcceptedRework - Number(prev.accepted_after_rework_qty || 0));
      const nextStatus = rework_status || (nextAcceptedRework >= Number(prev.rework_qty) ? 'rework_completed' : 'in_rework');

      const upd = await client.query(
        `UPDATE operation_quality_inspections
         SET accepted_after_rework_qty = $1, rework_minutes = $2, rework_status = $3, remarks = COALESCE(NULLIF($4, ''), remarks), updated_at = NOW()
         WHERE id = $5 RETURNING *`,
        [nextAcceptedRework, round2(nextReworkMinutes), nextStatus, String(remarks || '').trim(), id]
      );

      if (prev.production_order_id && delta > 0 && prev.inspection_scope !== 'final_product') {
        const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
        await client.query(
          `INSERT INTO wip_quantity_transactions
           (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
           VALUES ($1, $2, $3, $4, $5, 'component_rework_accepted', $6, $7, $8, $9, NOW())`,
          [txCode, prev.production_order_id, prev.product_id, prev.operation_id, prev.employee_id, delta, prev.inspection_code, req.user!.email, 'Incremental rework acceptance']
        );
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'QualityInspection',
        entityId: prev.inspection_code,
        action: 'REWORK_UPDATED',
        beforeValues: {
          accepted_after_rework_qty: prev.accepted_after_rework_qty,
          rework_minutes: prev.rework_minutes || 0,
          rework_status: prev.rework_status,
        },
        afterValues: {
          accepted_after_rework_qty: nextAcceptedRework,
          rework_minutes: round2(nextReworkMinutes),
          rework_status: nextStatus,
        },
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: 'Rework status updated without double-counting.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to update rework record.');
    } finally {
      client.release();
    }
  });

  // Delete quality inspection (closed/finalized inspection history protected by default)
  router.delete(
    '/quality-inspections/:id',
    requireAnyPermission(['operations.quality.delete', 'operations.quality.delete_closed']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const access = resolveOperationsAccess(req);
        const id = Number(req.params.id);
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM operation_quality_inspections WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
        }
        const prev = prevRes.rows[0];
        const scopeCheck = await enforceOperationsScope(client, access, undefined, Number(prev.employee_id), Number(prev.operation_id));
        if (!scopeCheck.allowed) {
          await client.query('ROLLBACK');
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }
        const wf = String(prev.workflow_status || '').trim().toLowerCase();
        const rw = String(prev.rework_status || '').trim().toLowerCase();
        const isClosed = ['closed', 'accepted', 'rejected', 'approved'].includes(wf) || rw === 'rework_completed';
        if (isClosed && !access.isSuperAdmin && !access.permissions.has('operations.quality.delete_closed')) {
          await client.query('ROLLBACK');
          return res.status(403).json({
            success: false,
            message: 'Closed quality inspection history cannot be deleted with your current permissions.',
          });
        }
        await client.query(`DELETE FROM operation_quality_inspections WHERE id = $1`, [id]);
        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'QualityInspection',
          entityId: prev.inspection_code || id,
          action: 'QUALITY_INSPECTION_DELETED',
          beforeValues: prev,
        });
        await client.query('COMMIT');
        return res.json({ success: true, message: 'Quality inspection record deleted.' });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to delete quality inspection record.');
      } finally {
        client.release();
      }
    }
  );

  // =========================================================================
  // 10. PERFORMANCE SCORING POLICY CONFIGURATION & VERSION HISTORY
  // =========================================================================
  router.get('/scoring-policy', requireAnyPermission(PERFORMANCE_REPORTS_VIEW_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const policy = await loadActiveScoringPolicy(db);
      return res.json({ success: true, data: policy });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load scoring policy.');
    }
  });

  router.get('/scoring-policy/history', requireAnyPermission(PERFORMANCE_REPORTS_VIEW_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db
        .query(`SELECT * FROM performance_scoring_policy_history ORDER BY version_number DESC, effective_from DESC LIMIT 100`)
        .catch(() => ({ rows: [] }));
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load scoring policy history.');
    }
  });

  router.put('/scoring-policy', requirePermission('operations.rewards.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const body = req.body || {};
      const pw = Number(body.productivity_weight);
      const qw = Number(body.quality_weight);
      const cw = Number(body.consistency_weight);
      if (Math.abs(pw + qw + cw - 100) > 0.01 || pw < 0 || qw < 0 || cw < 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Productivity, Quality, and Consistency weights must sum to exactly 100%.' });
      }
      const cap = Number(body.max_productivity_score_cap ?? 120);
      if (cap < 100 || cap > 200) {
        client.release();
        return res.status(400).json({ success: false, message: 'Maximum productivity score cap must be between 100 and 200.' });
      }
      const maxFinalScale = Number(body.max_final_score_scale ?? 100);
      if (!Number.isFinite(maxFinalScale) || maxFinalScale < 100 || maxFinalScale > 200) {
        client.release();
        return res.status(400).json({ success: false, message: 'Maximum final score scale must be between 100 and 200.' });
      }
      const debounceSec = Number(body.hardware_debounce_seconds ?? 2);
      if (!Number.isInteger(debounceSec) || debounceSec < 0 || debounceSec > 120) {
        client.release();
        return res.status(400).json({ success: false, message: 'Hardware debounce interval must be between 0 and 120 seconds.' });
      }
      const doubleTouchSec = Number(body.double_touch_protection_seconds ?? 30);
      if (!Number.isInteger(doubleTouchSec) || doubleTouchSec < 0 || doubleTouchSec > 300) {
        client.release();
        return res.status(400).json({ success: false, message: 'Double-touch protection interval must be between 0 and 300 seconds.' });
      }

      await client.query('BEGIN');
      const curVerRes = await client.query(
        `SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM performance_scoring_policies`
      );
      const nextVersion = Number(curVerRes.rows?.[0]?.max_ver || 0) + 1;

      await client.query(`UPDATE performance_scoring_policies SET is_active = FALSE WHERE is_active = TRUE`);
      const policyName = String(body.policy_name || 'Active Manufacturing Evaluation Policy').trim();
      const bands = Array.isArray(body.scoring_bands) && body.scoring_bands.length > 0
        ? body.scoring_bands
        : DEFAULT_SCORING_POLICY.scoring_bands;
      const prodMode = body.productivity_metric_mode === 'accepted_output' ? 'accepted_output' : 'gross_output';
      const qualMode = body.quality_metric_mode === 'first_pass' ? 'first_pass' : 'final_acceptance';

      const upsert = await client.query(
        `INSERT INTO performance_scoring_policies
         (policy_name, version_number, productivity_weight, quality_weight, consistency_weight, productivity_metric_mode, quality_metric_mode,
          max_productivity_score_cap, max_final_score_scale, consistency_min_productivity_pct, consistency_min_quality_pct,
          min_eligible_workdays_weekly, min_eligible_workdays_monthly, min_reward_productivity_pct, min_reward_quality_pct,
          hardware_debounce_seconds, scoring_bands, is_active, updated_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,TRUE,$18,NOW(),NOW())
         ON CONFLICT (policy_name) DO UPDATE SET
           version_number = EXCLUDED.version_number,
           productivity_weight = EXCLUDED.productivity_weight,
           quality_weight = EXCLUDED.quality_weight,
           consistency_weight = EXCLUDED.consistency_weight,
           productivity_metric_mode = EXCLUDED.productivity_metric_mode,
           quality_metric_mode = EXCLUDED.quality_metric_mode,
           max_productivity_score_cap = EXCLUDED.max_productivity_score_cap,
           max_final_score_scale = EXCLUDED.max_final_score_scale,
           consistency_min_productivity_pct = EXCLUDED.consistency_min_productivity_pct,
           consistency_min_quality_pct = EXCLUDED.consistency_min_quality_pct,
           min_eligible_workdays_weekly = EXCLUDED.min_eligible_workdays_weekly,
           min_eligible_workdays_monthly = EXCLUDED.min_eligible_workdays_monthly,
           min_reward_productivity_pct = EXCLUDED.min_reward_productivity_pct,
           min_reward_quality_pct = EXCLUDED.min_reward_quality_pct,
           hardware_debounce_seconds = EXCLUDED.hardware_debounce_seconds,
           scoring_bands = EXCLUDED.scoring_bands,
           is_active = TRUE,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING *`,
        [
          policyName,
          nextVersion,
          pw,
          qw,
          cw,
          prodMode,
          qualMode,
          cap,
          maxFinalScale,
          Number(body.consistency_min_productivity_pct ?? 85),
          Number(body.consistency_min_quality_pct ?? 95),
          Math.max(1, Number(body.min_eligible_workdays_weekly ?? 4)),
          Math.max(1, Number(body.min_eligible_workdays_monthly ?? 15)),
          Number(body.min_reward_productivity_pct ?? 90),
          Number(body.min_reward_quality_pct ?? 95),
          debounceSec,
          JSON.stringify(bands),
          req.user!.email,
        ]
      );

      // Update Phase 3 double_touch_protection_seconds via SAVEPOINT for compatibility
      try {
        await client.query(`SAVEPOINT sp_policy_dtp`);
        const dtUpd = await client.query(
          `UPDATE performance_scoring_policies SET double_touch_protection_seconds = $1 WHERE id = $2 RETURNING *`,
          [doubleTouchSec, upsert.rows[0].id]
        );
        await client.query(`RELEASE SAVEPOINT sp_policy_dtp`);
        if (dtUpd.rows?.[0]) upsert.rows[0] = dtUpd.rows[0];
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT sp_policy_dtp`).catch(() => {});
        await client.query(`RELEASE SAVEPOINT sp_policy_dtp`).catch(() => {});
        upsert.rows[0].double_touch_protection_seconds = doubleTouchSec;
      }

      // Record immutable versioned policy history entry
      try {
        await client.query(
          `UPDATE performance_scoring_policy_history SET effective_to = NOW() WHERE effective_to IS NULL`
        );
        await client.query(
          `INSERT INTO performance_scoring_policy_history
           (policy_id, policy_name, version_number, productivity_weight, quality_weight, consistency_weight,
            productivity_metric_mode, quality_metric_mode, max_productivity_score_cap, max_final_score_scale,
            consistency_min_productivity_pct, consistency_min_quality_pct, min_eligible_workdays_weekly,
            min_eligible_workdays_monthly, min_reward_productivity_pct, min_reward_quality_pct,
            hardware_debounce_seconds, scoring_bands, effective_from, effective_to, changed_by, approved_by, change_reason, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,NOW(),NULL,$19,$20,$21,NOW())`,
          [
            upsert.rows[0].id,
            policyName,
            nextVersion,
            pw,
            qw,
            cw,
            prodMode,
            qualMode,
            cap,
            maxFinalScale,
            Number(body.consistency_min_productivity_pct ?? 85),
            Number(body.consistency_min_quality_pct ?? 95),
            Math.max(1, Number(body.min_eligible_workdays_weekly ?? 4)),
            Math.max(1, Number(body.min_eligible_workdays_monthly ?? 15)),
            Number(body.min_reward_productivity_pct ?? 90),
            Number(body.min_reward_quality_pct ?? 95),
            debounceSec,
            JSON.stringify(bands),
            req.user!.email,
            String(body.approved_by || req.user!.email).trim(),
            String(body.change_reason || 'Updated performance scoring policy').trim(),
          ]
        );
      } catch {
        // Non-fatal if migration 006 has not been applied yet
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'ScoringPolicy',
        entityId: upsert.rows[0].id,
        action: 'SCORING_POLICY_UPDATED',
        afterValues: upsert.rows[0],
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: `Performance scoring policy saved (Version ${nextVersion}).`, data: upsert.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to save scoring policy.');
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 11. DAILY / WEEKLY / MONTHLY PERFORMANCE REPORTS + SERVER-SIDE PAGINATION + EXCEL/PDF EXPORT + SNAPSHOTS
  // =========================================================================
  function resolvePeriodDates(query: any): { period: 'daily' | 'weekly' | 'monthly' | 'custom'; startDate: string; endDate: string } {
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);
    const p = String(query.period || 'daily').toLowerCase();

    if (p === 'custom' && query.start_date && isValidIsoDate(String(query.start_date))) {
      const endStr = query.end_date && isValidIsoDate(String(query.end_date)) ? String(query.end_date) : todayStr;
      return { period: 'custom', startDate: String(query.start_date), endDate: endStr };
    }
    if (p === 'weekly') {
      const d = new Date(today);
      d.setUTCDate(d.getUTCDate() - 6);
      return { period: 'weekly', startDate: d.toISOString().slice(0, 10), endDate: todayStr };
    }
    if (p === 'monthly') {
      const startMonth = `${todayStr.slice(0, 7)}-01`;
      return { period: 'monthly', startDate: startMonth, endDate: todayStr };
    }
    return { period: 'daily', startDate: todayStr, endDate: todayStr };
  }

  function computePriorPeriodDates(startDate: string, endDate: string): { prevStart: string; prevEnd: string } {
    const startMs = new Date(`${startDate}T00:00:00.000Z`).getTime();
    const endMs = new Date(`${endDate}T00:00:00.000Z`).getTime();
    const spanDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
    const prevEnd = new Date(startMs - 86400000);
    const prevStart = new Date(prevEnd.getTime() - (spanDays - 1) * 86400000);
    return {
      prevStart: prevStart.toISOString().slice(0, 10),
      prevEnd: prevEnd.toISOString().slice(0, 10),
    };
  }

  router.get('/performance/reports', requireAnyPermission(PERFORMANCE_REPORTS_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const { period, startDate, endDate } = resolvePeriodDates(req.query);
      const sortBy = String(req.query.sort_by || 'final_score');
      const sortDir = String(req.query.sort_dir || 'desc').toLowerCase() === 'asc' ? 1 : -1;
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));

      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        req.query.department_id ? Number(req.query.department_id) : undefined,
        req.query.employee_id ? Number(req.query.employee_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const commonFilters = {
        employeeId: scopeCheck.employeeId,
        departmentId: scopeCheck.departmentId,
        productId: req.query.product_id ? Number(req.query.product_id) : undefined,
        operationId: req.query.operation_id ? Number(req.query.operation_id) : undefined,
        productionOrderId: req.query.production_order_id ? Number(req.query.production_order_id) : undefined,
        workstation: req.query.workstation ? String(req.query.workstation) : undefined,
        shiftId: req.query.shift_id ? Number(req.query.shift_id) : undefined,
        supervisor: req.query.supervisor ? String(req.query.supervisor) : undefined,
        qualityStatus: req.query.quality_status ? String(req.query.quality_status) : undefined,
      };

      const evalResult = await evaluateEmployeePerformanceReport(db, {
        period,
        startDate,
        endDate,
        ...commonFilters,
      });

      // Compute Employee Improvement comparison against the immediate prior equal-length period
      const prevMap = new Map<number, { productivity_pct: number; quality_pct: number | null; final_score: number }>();
      let prevRange: { start_date: string; end_date: string } | null = null;
      if (String(req.query.include_trends || 'true') !== 'false' && evalResult.records.length > 0) {
        const { prevStart, prevEnd } = computePriorPeriodDates(startDate, endDate);
        prevRange = { start_date: prevStart, end_date: prevEnd };
        const prevEval = await evaluateEmployeePerformanceReport(db, {
          period,
          startDate: prevStart,
          endDate: prevEnd,
          ...commonFilters,
        });
        for (const r of prevEval.records) {
          prevMap.set(r.employee_id, {
            productivity_pct: r.actual_productivity_pct,
            quality_pct: r.final_acceptance_pct,
            final_score: r.final_score,
          });
        }
      }

      const enrichedRecords = evalResult.records.map((r: any) => {
        const prev = prevMap.get(r.employee_id);
        return {
          ...r,
          previous_period_productivity_pct: prev ? prev.productivity_pct : null,
          productivity_delta_pct: prev ? round2(r.actual_productivity_pct - prev.productivity_pct) : null,
          previous_period_final_score: prev ? prev.final_score : null,
          score_delta: prev ? round2(r.final_score - prev.final_score) : null,
        };
      });

      const sortableKeys = new Set([
        'final_score',
        'actual_productivity_pct',
        'accepted_productivity_pct',
        'gross_productivity_pct',
        'effective_quality_score',
        'consistency_pct',
        'total_final_accepted_qty',
        'score_delta',
        'emp_id',
      ]);
      const activeSort = sortableKeys.has(sortBy) ? sortBy : 'final_score';

      const sorted = [...enrichedRecords].sort((a: any, b: any) => {
        if (activeSort === 'emp_id') return String(a.emp_id).localeCompare(String(b.emp_id)) * sortDir;
        return ((Number(a[activeSort]) || 0) - (Number(b[activeSort]) || 0)) * sortDir;
      });

      // Assign fair performance rank (based on final_score, NOT raw component counts!)
      const ranked = sorted.map((row, idx) => ({ ...row, rank: idx + 1 }));
      const total = ranked.length;
      const startIdx = (page - 1) * limit;
      const paginated = ranked.slice(startIdx, startIdx + limit);

      const improvement_summary = [...ranked]
        .filter((r) => r.score_delta !== null)
        .sort((a, b) => Number(b.score_delta || 0) - Number(a.score_delta || 0))
        .slice(0, 10)
        .map((r) => ({
          employee_id: r.employee_id,
          emp_id: r.emp_id,
          employee_name: r.employee_name,
          department: r.department,
          previous_productivity_pct: r.previous_period_productivity_pct,
          current_productivity_pct: r.actual_productivity_pct,
          productivity_delta_pct: r.productivity_delta_pct,
          previous_final_score: r.previous_period_final_score,
          current_final_score: r.final_score,
          score_delta: r.score_delta,
        }));

      return res.json({
        success: true,
        data: {
          period,
          start_date: startDate,
          end_date: endDate,
          previous_period: prevRange,
          access_scope: access.scope,
          policy: evalResult.policy,
          operation_summary: evalResult.operation_summary,
          daily_trends: evalResult.daily_trends,
          best_performers_by_operation: evalResult.best_performers_by_operation,
          improvement_summary,
          records: paginated,
          pagination: {
            page,
            limit,
            total,
            total_pages: Math.max(1, Math.ceil(total / limit)),
          },
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to generate operation-based employee performance report.');
    }
  });

  // Persist immutable historical calculation snapshots for auditability & reproducibility
  router.get('/performance/snapshots', requireAnyPermission(PERFORMANCE_REPORTS_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        req.query.department_id ? Number(req.query.department_id) : undefined,
        req.query.employee_id ? Number(req.query.employee_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }
      const params: any[] = [];
      let sql = `
        SELECT s.*, pe.first_name, pe.last_name
        FROM employee_performance_snapshots s
        JOIN performance_employees pe ON pe.id = s.employee_id
        WHERE 1=1
      `;
      if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        sql += ` AND COALESCE(s.department_id, pe.department_id) = $${params.length}`;
      }
      if (scopeCheck.employeeId) {
        params.push(scopeCheck.employeeId);
        sql += ` AND s.employee_id = $${params.length}`;
      }
      if (req.query.period_type && req.query.period_type !== 'all') {
        params.push(String(req.query.period_type));
        sql += ` AND s.period_type = $${params.length}`;
      }
      sql += ` ORDER BY s.created_at DESC, s.id DESC LIMIT 200`;
      const rows = await db.query(sql, params).catch(() => ({ rows: [] }));
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch performance snapshots.');
    }
  });

  router.post('/performance/snapshots', requirePermission('operations.rewards.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const { period, startDate, endDate } = resolvePeriodDates(req.body || {});
      const evalResult = await evaluateEmployeePerformanceReport(db, {
        period,
        startDate,
        endDate,
        departmentId: req.body?.department_id ? Number(req.body.department_id) : undefined,
        employeeId: req.body?.employee_id ? Number(req.body.employee_id) : undefined,
        operationId: req.body?.operation_id ? Number(req.body.operation_id) : undefined,
        productId: req.body?.product_id ? Number(req.body.product_id) : undefined,
      });

      if (evalResult.records.length === 0) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'No verified employee performance records exist in this period to snapshot.',
        });
      }

      await client.query('BEGIN');
      const polHistRes = await client
        .query(`SELECT id FROM performance_scoring_policy_history ORDER BY version_number DESC, id DESC LIMIT 1`)
        .catch(() => ({ rows: [] }));
      const policyVersionId = polHistRes.rows?.[0]?.id ? Number(polHistRes.rows[0].id) : null;

      const createdSnapshots: any[] = [];
      for (const r of evalResult.records) {
        const snapCode = await generateAutoCode(client, 78201012, 'employee_performance_snapshots', 'snapshot_code', 'SNP', 5);
        const empDeptRes = await client.query(`SELECT department_id FROM performance_employees WHERE id = $1 LIMIT 1`, [r.employee_id]);
        const ins = await client.query(
          `INSERT INTO employee_performance_snapshots
           (snapshot_code, period_type, period_start, period_end, employee_id, emp_id, department_id, policy_version_id,
            time_basis, available_productive_minutes, submitted_qty, final_accepted_qty, rejected_qty, rework_qty,
            gross_productivity_pct, accepted_productivity_pct, effective_quality_score, consistency_pct, final_score,
            scoring_band, is_provisional, provisional_reasons, eligible_working_days, snapshot_payload, generated_by, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb,$23,$24::jsonb,$25,NOW())
           RETURNING *`,
          [
            snapCode,
            period,
            startDate,
            endDate,
            r.employee_id,
            r.emp_id,
            empDeptRes.rows?.[0]?.department_id || null,
            policyVersionId,
            r.time_basis || 'scheduled_assignment_shift',
            r.total_available_productive_minutes,
            r.total_submitted_qty,
            r.total_final_accepted_qty,
            r.total_rejected_qty,
            r.total_rework_qty,
            r.gross_productivity_pct,
            r.accepted_productivity_pct,
            r.effective_quality_score,
            r.consistency_pct,
            r.final_score,
            r.scoring_band,
            Boolean(r.is_provisional),
            JSON.stringify(r.provisional_reasons || []),
            r.eligible_working_days,
            JSON.stringify(r),
            req.user!.email,
          ]
        );
        createdSnapshots.push(ins.rows[0]);
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'PerformanceSnapshot',
        entityId: `${period}:${startDate}:${endDate}`,
        action: 'PERFORMANCE_SNAPSHOTS_SAVED',
        afterValues: { count: createdSnapshots.length, period, startDate, endDate },
      });

      await client.query('COMMIT');
      return res.status(201).json({
        success: true,
        message: `Saved ${createdSnapshots.length} immutable performance snapshot(s) for ${startDate} to ${endDate}.`,
        data: createdSnapshots,
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to save performance snapshots.');
    } finally {
      client.release();
    }
  });

  // Authorized Excel (.xlsx) and PDF report export
  router.get('/performance/reports/export', requirePermission('operations.reports.export'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const format = String(req.query.format || 'xlsx').toLowerCase();
      const { period, startDate, endDate } = resolvePeriodDates(req.query);

      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        req.query.department_id ? Number(req.query.department_id) : undefined,
        req.query.employee_id ? Number(req.query.employee_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const evalResult = await evaluateEmployeePerformanceReport(db, {
        period,
        startDate,
        endDate,
        employeeId: scopeCheck.employeeId,
        departmentId: scopeCheck.departmentId,
        productId: req.query.product_id ? Number(req.query.product_id) : undefined,
        operationId: req.query.operation_id ? Number(req.query.operation_id) : undefined,
        productionOrderId: req.query.production_order_id ? Number(req.query.production_order_id) : undefined,
        workstation: req.query.workstation ? String(req.query.workstation) : undefined,
        shiftId: req.query.shift_id ? Number(req.query.shift_id) : undefined,
        supervisor: req.query.supervisor ? String(req.query.supervisor) : undefined,
        qualityStatus: req.query.quality_status ? String(req.query.quality_status) : undefined,
      });

      const ranked = [...evalResult.records]
        .sort((a, b) => b.final_score - a.final_score)
        .map((r, i) => ({ ...r, rank: i + 1 }));

      if (format === 'pdf') {
        const headers = ['Rank', 'Emp ID', 'Employee', 'Submitted', 'Accepted', 'Expected', 'Prod %', 'Quality %', 'Consist %', 'Score', 'Band'];
        const rows = ranked.map((r) => [
          `#${r.rank}`,
          r.emp_id,
          r.employee_name.slice(0, 18),
          String(r.total_submitted_qty),
          String(r.total_final_accepted_qty),
          String(r.total_expected_output),
          `${r.actual_productivity_pct}%`,
          r.final_acceptance_pct !== null ? `${r.effective_quality_score}%` : 'Prov.',
          `${r.consistency_pct}%`,
          `${r.final_score}${r.is_provisional ? '*' : ''}`,
          r.scoring_band,
        ]);
        const pdfBuf = buildSimplePdfBuffer(
          `NEXORA Employee Performance Report (${period.toUpperCase()})`,
          `Range: ${startDate} to ${endDate} | Weights: P ${evalResult.policy.productivity_weight}% / Q ${evalResult.policy.quality_weight}% / C ${evalResult.policy.consistency_weight}% (* = Provisional)`,
          headers,
          rows
        );
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="nexora_performance_${period}_${startDate}.pdf"`);
        return res.send(pdfBuf);
      }

      const sheetRows = ranked.map((r) => ({
        Rank: r.rank,
        'Employee ID': r.emp_id,
        'Employee Name': r.employee_name,
        Department: r.department,
        Operations: r.segments.map((s: any) => s.operation_name).join(', '),
        'Time Basis': r.time_basis_label || r.time_basis || 'Scheduled Shift',
        'Available Minutes': r.total_available_productive_minutes,
        'Expected Output': r.total_expected_output,
        'Submitted Qty': r.total_submitted_qty,
        'First-Pass Accepted': r.total_first_pass_accepted_qty,
        'Rejected Qty': r.total_rejected_qty,
        'Rework Qty': r.total_rework_qty,
        'Rework Minutes': r.total_rework_minutes || 0,
        'Accepted After Rework': r.total_accepted_after_rework_qty,
        'Final Accepted Qty': r.total_final_accepted_qty,
        'Std Min Earned (Completed)': r.total_standard_minutes_earned_gross,
        'Std Min Earned (Accepted)': r.total_standard_minutes_earned_accepted,
        'Active Productivity %': r.actual_productivity_pct,
        'Gross Productivity %': r.gross_productivity_pct,
        'Accepted Productivity %': r.accepted_productivity_pct,
        'First-Pass Quality %': r.first_pass_quality_pct ?? 'Pending QC',
        'Final Acceptance %': r.final_acceptance_pct ?? 'Pending QC',
        'Consistency %': r.consistency_pct,
        'Eligible Workdays': r.eligible_working_days,
        'Final Score': r.final_score,
        'Scoring Band': r.scoring_band,
        'Evaluation Status': r.is_provisional ? `Provisional (${(r.provisional_reasons || []).join('; ')})` : 'Verified',
        'Reward Eligible': r.reward_eligible ? 'Yes' : 'No',
      }));

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(
        sheetRows.length > 0 ? sheetRows : [{ Notice: 'No performance records found for the selected filter period.' }]
      );
      XLSX.utils.book_append_sheet(wb, ws, 'Employee Performance');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="nexora_performance_${period}_${startDate}.xlsx"`);
      return res.send(buf);
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to export performance report.');
    }
  });

  // =========================================================================
  // 12. GROUP PRODUCTION & FINISHED PRODUCT READINESS + WIP ASSEMBLY CONSUMPTION
  // =========================================================================
  router.get('/readiness/orders', requireAnyPermission(['operations.readiness.view', 'operations.readiness.manage']), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const woRes = await db.query(`SELECT id FROM work_orders ORDER BY id DESC LIMIT 50`);
      const results = [];
      for (const row of woRes.rows || []) {
        const readiness = await loadProductionOrderReadiness(db, Number(row.id));
        if (readiness) results.push(readiness);
      }
      return res.json({ success: true, data: results });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load production order readiness.');
    }
  });

  router.get('/readiness/orders/:orderId', requireAnyPermission(['operations.readiness.view', 'operations.readiness.manage']), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const readiness = await loadProductionOrderReadiness(db, Number(req.params.orderId));
      if (!readiness) {
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }
      const asmRows = await db.query(
        `SELECT * FROM production_assembly_records WHERE production_order_id = $1 ORDER BY assembled_at DESC`,
        [Number(req.params.orderId)]
      );
      return res.json({ success: true, data: { ...readiness, assembly_records: asmRows.rows || [] } });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load production order readiness detail.');
    }
  });

  // Record atomic component transfer to next stage
  router.post('/readiness/orders/:orderId/transfer-wip', requireAnyPermission(['operations.readiness.create', 'operations.readiness.edit', 'operations.readiness.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const orderId = Number(req.params.orderId);
      const { operation_id, quantity, notes } = req.body || {};
      const qty = Number(quantity);
      if (!operation_id || !Number.isFinite(qty) || qty <= 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Operation and positive transfer quantity are required.' });
      }
      await client.query('BEGIN');
      const woRes = await client.query(`SELECT id, product_id FROM work_orders WHERE id = $1 FOR UPDATE`, [orderId]);
      if (!woRes.rows || woRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }
      const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
      const ins = await client.query(
        `INSERT INTO wip_quantity_transactions
         (tx_code, production_order_id, product_id, operation_id, tx_type, quantity, performed_by, notes, created_at)
         VALUES ($1, $2, $3, $4, 'transferred_next', $5, $6, $7, NOW()) RETURNING *`,
        [txCode, orderId, woRes.rows[0].product_id, Number(operation_id), qty, req.user!.email, String(notes || 'Transferred to next operation').trim()]
      );
      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'WipTransfer',
        entityId: txCode,
        action: 'WIP_TRANSFERRED',
        afterValues: ins.rows[0],
      });
      await client.query('COMMIT');
      return res.status(201).json({ success: true, message: `WIP transfer ${txCode} recorded.`, data: ins.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to record WIP transfer.');
    } finally {
      client.release();
    }
  });

  // Atomic Assembly Consumption: consumes required accepted components per product_operation_structures
  // so components can NEVER be double-counted across orders or re-used after assembly!
  router.post('/readiness/orders/:orderId/assemble', requireAnyPermission(['operations.readiness.edit', 'operations.readiness.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const orderId = Number(req.params.orderId);
      const qtyToAssemble = Number(req.body?.assembled_qty);
      if (!Number.isFinite(qtyToAssemble) || qtyToAssemble <= 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Assembled toy quantity must be a positive number.' });
      }

      await client.query('BEGIN');
      // Lock the production order row to prevent concurrent over-consumption
      await client.query(`SELECT id FROM work_orders WHERE id = $1 FOR UPDATE`, [orderId]);
      const readiness = await loadProductionOrderReadiness(client, orderId);
      if (!readiness) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }
      const mandatoryComps = readiness.components.filter((c) => c.is_mandatory);
      if (mandatoryComps.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Product has no active mandatory component requirements configured in Product Operation Structure.',
        });
      }
      if (qtyToAssemble > readiness.potential_assembly_ready_qty) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Insufficient quality-approved components for ${qtyToAssemble} toy(s). Current assembly-ready capacity is ${readiness.potential_assembly_ready_qty} toy(s) (limited by ${readiness.limiting_component_operation}).`,
        });
      }

      const asmCode = await generateAutoCode(client, 78201007, 'production_assembly_records', 'assembly_code', 'ASM', 5);
      const asmIns = await client.query(
        `INSERT INTO production_assembly_records
         (assembly_code, production_order_id, product_id, assembled_qty, status, assembled_by, assembled_at, notes)
         VALUES ($1, $2, $3, $4, 'awaiting_final_qc', $5, NOW(), $6) RETURNING *`,
        [asmCode, orderId, readiness.product_id, qtyToAssemble, req.user!.email, String(req.body?.notes || '').trim()]
      );

      // Atomically consume required component quantities for every mandatory operation
      for (const comp of mandatoryComps) {
        const consumeQty = round4(qtyToAssemble * comp.required_qty_per_unit);
        const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
        await client.query(
          `INSERT INTO wip_quantity_transactions
           (tx_code, production_order_id, product_id, operation_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
           VALUES ($1, $2, $3, $4, 'consumed_in_assembly', $5, $6, $7, $8, NOW())`,
          [txCode, orderId, readiness.product_id, comp.operation_id, consumeQty, asmCode, req.user!.email, `Consumed for ${qtyToAssemble} assembled toys (${asmCode})`]
        );
      }

      const asmTxCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
      await client.query(
        `INSERT INTO wip_quantity_transactions
         (tx_code, production_order_id, product_id, operation_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
         VALUES ($1, $2, $3, NULL, 'assembly_completed', $4, $5, $6, 'Assembled finished toys awaiting final QC', NOW())`,
        [asmTxCode, orderId, readiness.product_id, qtyToAssemble, asmCode, req.user!.email]
      );

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'ProductionAssembly',
        entityId: asmCode,
        action: 'COMPONENTS_CONSUMED_AND_ASSEMBLED',
        afterValues: { assembly: asmIns.rows[0], consumed_components: mandatoryComps.map((c) => ({ operation: c.operation_name, qty: qtyToAssemble * c.required_qty_per_unit })) },
      });

      await client.query('COMMIT');
      return res.status(201).json({
        success: true,
        message: `Assembled ${qtyToAssemble} toy(s) (${asmCode}) and consumed corresponding WIP components. Awaiting final quality inspection.`,
        data: asmIns.rows[0],
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to record assembly consumption.');
    } finally {
      client.release();
    }
  });

  // Final Finished Toy Quality Inspection Approval
  router.post(
    '/readiness/assembly/:assemblyId/final-qc',
    requireAnyPermission(['operations.quality.final_approve', 'operations.quality.approve']),
    async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const assemblyId = Number(req.params.assemblyId);
      const approved = Math.max(0, Number(req.body?.final_approved_qty || 0));
      const rejected = Math.max(0, Number(req.body?.final_rejected_qty || 0));
      const rework = Math.max(0, Number(req.body?.rework_required_qty || 0));

      await client.query('BEGIN');
      const curRes = await client.query(`SELECT * FROM production_assembly_records WHERE id = $1 FOR UPDATE`, [assemblyId]);
      if (!curRes.rows || curRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Assembly record not found.' });
      }
      const cur = curRes.rows[0];
      const assembled = Number(cur.assembled_qty);
      if (approved + rejected + rework > assembled + 0.0001) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: `Approved (${approved}) + Rejected (${rejected}) + Rework (${rework}) cannot exceed assembled quantity (${assembled}).`,
        });
      }

      const nextStatus =
        rework > 0 && approved + rejected + rework >= assembled
          ? 'rework_required'
          : approved + rejected + rework >= assembled
            ? 'finished_approved'
            : 'awaiting_final_qc';

      const upd = await client.query(
        `UPDATE production_assembly_records
         SET final_approved_qty = $1, final_rejected_qty = $2, rework_required_qty = $3,
             status = $4, inspected_by = $5, inspected_at = NOW(), notes = COALESCE(NULLIF($6, ''), notes)
         WHERE id = $7 RETURNING *`,
        [approved, rejected, rework, nextStatus, req.user!.email, String(req.body?.notes || '').trim(), assemblyId]
      );

      if (approved > 0) {
        const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
        await client.query(
          `INSERT INTO wip_quantity_transactions
           (tx_code, production_order_id, product_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
           VALUES ($1, $2, $3, 'finished_qc_approved', $4, $5, $6, 'Final quality-approved finished toys', NOW())`,
          [txCode, cur.production_order_id, cur.product_id, approved, cur.assembly_code, req.user!.email]
        );
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'FinishedProductQC',
        entityId: cur.assembly_code,
        action: 'FINAL_PRODUCT_QC_RECORDED',
        beforeValues: cur,
        afterValues: upd.rows[0],
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: `Final QC recorded: ${approved} finished toys approved.`, data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to record final finished product QC.');
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 13. PRODUCTION FORECASTING & BOTTLENECK ENGINE
  // =========================================================================
  async function buildOrderForecast(db: { query: DbClientLike['query'] }, orderId: number) {
    const readiness = await loadProductionOrderReadiness(db, orderId);
    if (!readiness) return null;

    // Load all configured operations for this product (including assembly stage)
    const structRes = await db.query(
      `SELECT pos.operation_id, mo.operation_code, mo.name AS operation_name,
              pos.component_name, pos.required_qty_per_unit,
              COALESCE(pos.standard_time_override_minutes, mo.standard_time_minutes) AS standard_time_minutes,
              pos.is_mandatory, pos.is_assembly_stage
       FROM product_operation_structures pos
       JOIN manufacturing_operations mo ON mo.id = pos.operation_id
       WHERE pos.product_id = $1 AND pos.is_active = TRUE
       ORDER BY pos.sequence_order ASC`,
      [readiness.product_id]
    );

    // Load configurable manufacturing calendar settings (working days, shift duration, breaks, holidays)
    const calendarSettings = await loadCalendarSettings(db);
    const defaultShiftMins = Number(calendarSettings.default_shift_minutes || 480);
    const workingDaysPerWeek = Number(calendarSettings.working_days_per_week || 6);
    const workingDaysPerMonth = Number(calendarSettings.working_days_per_month || Math.round((workingDaysPerWeek / 7) * 30));

    // Load active assignments per operation for this product/order
    const assignRes = await db.query(
      `SELECT a.operation_id, COUNT(DISTINCT a.employee_id)::int AS emp_count,
              AVG(COALESCE(ms.available_productive_minutes, $2))::numeric AS avg_shift_mins
       FROM employee_operation_assignments a
       LEFT JOIN manufacturing_shifts ms ON ms.id = a.shift_id
       WHERE a.product_id = $1 AND a.status = 'active' AND a.end_at IS NULL
         AND (a.production_order_id IS NULL OR a.production_order_id = $3)
       GROUP BY a.operation_id`,
      [readiness.product_id, defaultShiftMins, orderId]
    );
    const assignMap = new Map<number, { count: number; shiftMins: number }>();
    for (const r of assignRes.rows || []) {
      assignMap.set(Number(r.operation_id), { count: Number(r.emp_count || 0), shiftMins: Number(r.avg_shift_mins || defaultShiftMins) });
    }

    // Load last 30 days historical quality yield per operation (returns null if no history -> never fabricated!)
    const qcHistRes = await db.query(
      `SELECT operation_id,
              SUM(submitted_qty) AS total_sub,
              SUM(first_pass_accepted_qty + accepted_after_rework_qty) AS total_acc
       FROM operation_quality_inspections
       WHERE product_id = $1 AND inspected_at >= NOW() - INTERVAL '30 days'
       GROUP BY operation_id`,
      [readiness.product_id]
    );
    const yieldMap = new Map<number, number>();
    for (const r of qcHistRes.rows || []) {
      const sub = Number(r.total_sub || 0);
      const acc = Number(r.total_acc || 0);
      if (sub > 0) yieldMap.set(Number(r.operation_id), Math.min(1, acc / sub));
    }

    // Load average approved downtime per operation over last 14 days
    const dtRes = await db.query(
      `SELECT operation_id, AVG(daily_dt)::numeric AS avg_daily_dt
       FROM (
         SELECT operation_id, DATE(start_at), SUM(duration_minutes) AS daily_dt
         FROM production_downtime_logs
         WHERE is_approved = TRUE AND operation_id IS NOT NULL AND start_at >= NOW() - INTERVAL '14 days'
         GROUP BY operation_id, DATE(start_at)
       ) sub
       GROUP BY operation_id`
    );
    const dtMap = new Map<number, number>();
    for (const r of dtRes.rows || []) {
      dtMap.set(Number(r.operation_id), Number(r.avg_daily_dt || 0));
    }

    const compWipMap = new Map(readiness.components.map((c) => [c.operation_id, c]));

    const stageInputs: ForecastOperationInput[] = (structRes.rows || []).map((s: any) => {
      const opId = Number(s.operation_id);
      const assigned = assignMap.get(opId);
      const comp = compWipMap.get(opId);
      return {
        operation_id: opId,
        operation_code: String(s.operation_code),
        operation_name: String(s.operation_name),
        component_name: String(s.component_name),
        required_qty_per_unit: Number(s.required_qty_per_unit),
        standard_time_minutes: Number(s.standard_time_minutes),
        is_mandatory: Boolean(s.is_mandatory),
        is_assembly_stage: Boolean(s.is_assembly_stage),
        assigned_employees_count: assigned?.count || 0,
        shift_available_productive_minutes: assigned?.shiftMins || defaultShiftMins,
        approved_downtime_minutes_per_shift: dtMap.get(opId) || 0,
        historical_efficiency_ratio: null, // Uses standards unless real historical shift efficiency is recorded
        historical_quality_yield_ratio: yieldMap.has(opId) ? yieldMap.get(opId)! : null,
        available_wip_qty: comp?.available_accepted_qty || 0,
        waiting_between_ops_qty: comp ? comp.pending_inspection_qty + Math.max(0, comp.quality_approved_qty - comp.transferred_qty - comp.consumed_in_assembly_qty) : 0,
      };
    });

    const forecast = calculateForecastAndBottlenecks({
      target_qty: readiness.target_qty,
      already_finished_approved_qty: readiness.final_approved_finished_qty,
      working_days_per_week: workingDaysPerWeek,
      working_days_per_month: workingDaysPerMonth,
      stages: stageInputs,
    });

    return {
      production_order_id: readiness.production_order_id,
      order_number: readiness.order_number,
      product_id: readiness.product_id,
      product_name: readiness.product_name,
      readiness_summary: {
        target_qty: readiness.target_qty,
        potential_assembly_ready_qty: readiness.potential_assembly_ready_qty,
        assembled_qty: readiness.assembled_qty,
        final_approved_finished_qty: readiness.final_approved_finished_qty,
        finished_product_readiness_pct: readiness.finished_product_readiness_pct,
        finished_product_status: readiness.finished_product_status,
      },
      forecast,
    };
  }

  router.get('/forecasting/orders/:orderId', requirePermission('operations.forecasts.view'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const result = await buildOrderForecast(db, Number(req.params.orderId));
      if (!result) {
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }
      return res.json({ success: true, data: result });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to calculate production forecast.');
    }
  });

  router.get('/forecasting/summary', requirePermission('operations.forecasts.view'), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const woRes = await db.query(
        `SELECT id FROM work_orders WHERE LOWER(COALESCE(status, '')) NOT IN ('completed', 'cancelled') ORDER BY id DESC LIMIT 20`
      );
      const orders = [];
      for (const row of woRes.rows || []) {
        const f = await buildOrderForecast(db, Number(row.id));
        if (f) orders.push(f);
      }
      return res.json({ success: true, data: orders });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load production forecasting summary.');
    }
  });

  // =========================================================================
  // 14. BEST EMPLOYEE & REWARD MANAGEMENT (Configurable Rules + Mandatory Approval)
  // =========================================================================
  router.get('/rewards/rules', requireAnyPermission(REWARDS_VIEW_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(`SELECT * FROM employee_reward_rules ORDER BY id DESC`);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch reward rules.');
    }
  });

  router.post('/rewards/rules', requirePermission('operations.rewards.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const { rule_name, category, frequency, min_productivity_pct, min_quality_pct, min_working_days, reward_type, reward_amount, approval_authority } = req.body || {};
      if (!String(rule_name || '').trim() || !VALID_REWARD_CATEGORIES.includes(category)) {
        client.release();
        return res.status(400).json({ success: false, message: 'Valid rule_name and reward category are required.' });
      }
      await client.query('BEGIN');
      const code = await generateAutoCode(client, 78201010, 'employee_reward_rules', 'rule_code', 'RWR', 4);
      const ins = await client.query(
        `INSERT INTO employee_reward_rules
         (rule_code, rule_name, category, frequency, min_productivity_pct, min_quality_pct, min_working_days, reward_type, reward_amount, approval_authority, is_active, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11,NOW(),NOW()) RETURNING *`,
        [
          code,
          String(rule_name).trim(),
          category,
          ['daily', 'weekly', 'monthly', 'annual', 'custom'].includes(frequency) ? frequency : 'monthly',
          Number(min_productivity_pct ?? 90),
          Number(min_quality_pct ?? 95),
          Math.max(1, Number(min_working_days ?? 1)),
          String(reward_type || 'Performance Bonus').trim(),
          Math.max(0, Number(reward_amount || 0)),
          String(approval_authority || 'Plant Manager / Admin').trim(),
          req.user!.email,
        ]
      );
      await client.query('COMMIT');
      return res.status(201).json({ success: true, message: `Reward rule ${code} created.`, data: ins.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to create reward rule.');
    } finally {
      client.release();
    }
  });

  // Evaluate ranked candidates across all 8 reward categories for management review
  router.get('/rewards/candidates', requireAnyPermission(REWARDS_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const { period, startDate, endDate } = resolvePeriodDates(req.query);
      const category = String(req.query.category || 'overall_best_employee');
      const operationId = req.query.operation_id ? Number(req.query.operation_id) : undefined;

      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        req.query.department_id ? Number(req.query.department_id) : undefined,
        req.query.employee_id ? Number(req.query.employee_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const evalResult = await evaluateEmployeePerformanceReport(db, {
        period,
        startDate,
        endDate,
        departmentId: scopeCheck.departmentId,
        employeeId: scopeCheck.employeeId,
        operationId,
      });

      const sorted = [...evalResult.records].sort((a, b) => {
        if (category === 'best_quality_performer') {
          return b.effective_quality_score - a.effective_quality_score || b.final_score - a.final_score;
        }
        if (category === 'most_consistent_employee') {
          return b.consistency_pct - a.consistency_pct || b.final_score - a.final_score;
        }
        return b.final_score - a.final_score || b.actual_productivity_pct - a.actual_productivity_pct;
      });

      return res.json({
        success: true,
        data: {
          category,
          period,
          start_date: startDate,
          end_date: endDate,
          access_scope: access.scope,
          policy: evalResult.policy,
          candidates: sorted.map((c, idx) => ({ ...c, rank: idx + 1 })),
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to compute reward candidates.');
    }
  });

  // Nominate candidate for management approval (NEVER auto-finalised!)
  router.post('/rewards/nominate', requirePermission('operations.rewards.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const {
        rule_id,
        category,
        period_type,
        period_start,
        period_end,
        employee_id,
        operation_id,
        reward_type,
        reward_amount,
        review_notes,
      } = req.body || {};

      if (!employee_id || !VALID_REWARD_CATEGORIES.includes(category) || !period_start || !period_end) {
        client.release();
        return res.status(400).json({ success: false, message: 'Employee, valid reward category, and period_start/period_end are required.' });
      }

      const storedPeriodType = ['daily', 'weekly', 'monthly', 'annual', 'custom'].includes(period_type) ? period_type : 'monthly';
      const evalPeriod = storedPeriodType === 'annual' ? 'custom' : storedPeriodType;

      const evalResult = await evaluateEmployeePerformanceReport(db, {
        period: evalPeriod,
        startDate: String(period_start),
        endDate: String(period_end),
        employeeId: Number(employee_id),
        operationId: operation_id ? Number(operation_id) : undefined,
      });
      const candidate = evalResult.records[0];
      if (!candidate) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'Selected employee has no verified production records in this reporting period.',
        });
      }

      await client.query('BEGIN');
      const awardCode = await generateAutoCode(client, 78201011, 'employee_reward_records', 'award_code', 'AWD', 5);
      const ins = await client.query(
        `INSERT INTO employee_reward_records
         (award_code, rule_id, category, period_type, period_start, period_end, employee_id, emp_id, operation_id,
          productivity_pct, quality_pct, consistency_pct, final_score, eligible_working_days,
          reward_type, reward_amount, approval_status, nominated_by, review_notes, supporting_snapshot, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'pending_approval',$17,$18,$19::jsonb,NOW(),NOW())
         RETURNING *`,
        [
          awardCode,
          rule_id ? Number(rule_id) : null,
          category,
          storedPeriodType,
          String(period_start),
          String(period_end),
          candidate.employee_id,
          candidate.emp_id,
          operation_id ? Number(operation_id) : null,
          candidate.actual_productivity_pct,
          candidate.effective_quality_score,
          candidate.consistency_pct,
          candidate.final_score,
          candidate.eligible_working_days,
          String(reward_type || 'Performance Bonus').trim(),
          Math.max(0, Number(reward_amount || 0)),
          req.user!.email,
          String(review_notes || '').trim(),
          JSON.stringify(candidate),
        ]
      );

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeReward',
        entityId: awardCode,
        action: 'REWARD_NOMINATED',
        afterValues: ins.rows[0],
      });

      await client.query('COMMIT');
      return res.status(201).json({
        success: true,
        message: `Reward nomination ${awardCode} submitted for management approval.`,
        data: ins.rows[0],
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to nominate employee reward.');
    } finally {
      client.release();
    }
  });

  router.get('/rewards/history', requireAnyPermission(REWARDS_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        req.query.department_id ? Number(req.query.department_id) : undefined,
        req.query.employee_id ? Number(req.query.employee_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }
      const params: any[] = [];
      let sql = `
        SELECT rr.*, pe.first_name, pe.last_name, mo.name AS operation_name
        FROM employee_reward_records rr
        JOIN performance_employees pe ON pe.id = rr.employee_id
        LEFT JOIN manufacturing_operations mo ON mo.id = rr.operation_id
        WHERE 1=1
      `;
      if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        sql += ` AND pe.department_id = $${params.length}`;
      }
      if (scopeCheck.employeeId) {
        params.push(scopeCheck.employeeId);
        sql += ` AND rr.employee_id = $${params.length}`;
      }
      sql += ` ORDER BY rr.created_at DESC LIMIT 200`;
      const rows = await db.query(sql, params);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch reward history.');
    }
  });

  router.post('/rewards/:id/decision', requirePermission('operations.rewards.approve'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { decision, review_notes } = req.body || {};
      if (!['approved', 'rejected', 'disbursed'].includes(decision)) {
        client.release();
        return res.status(400).json({ success: false, message: 'Decision must be approved, rejected, or disbursed.' });
      }
      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM employee_reward_records WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Reward record not found.' });
      }
      const prev = prevRes.rows[0];
      const upd = await client.query(
        `UPDATE employee_reward_records
         SET approval_status = $1, approved_by = $2, approved_at = NOW(), review_notes = COALESCE(NULLIF($3, ''), review_notes), updated_at = NOW()
         WHERE id = $4 RETURNING *`,
        [decision, req.user!.email, String(review_notes || '').trim(), id]
      );

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeReward',
        entityId: prev.award_code,
        action: `REWARD_${String(decision).toUpperCase()}`,
        beforeValues: { approval_status: prev.approval_status },
        afterValues: { approval_status: decision, approved_by: req.user!.email },
        reason: String(review_notes || ''),
      });

      // Emit real dashboard notification for reward approval/disbursement
      try {
        await client.query(`SAVEPOINT sp_reward_notif`);
        await client.query(
          `INSERT INTO dashboard_notifications
           (notification_uid, notification_type, severity, title, message, target_permission, action_route, metadata_json, is_read, created_at)
           VALUES ($1, 'reward_decision', $2, $3, $4, 'operations.rewards.view', '/workforce/operations-engine/rewards', $5::jsonb, FALSE, NOW())
           ON CONFLICT (notification_uid) DO UPDATE SET title = EXCLUDED.title, message = EXCLUDED.message, target_permission = EXCLUDED.target_permission, action_route = EXCLUDED.action_route, is_read = FALSE, created_at = NOW()`,
          [
            `reward-${prev.award_code}-${decision}`,
            decision === 'approved' || decision === 'disbursed' ? 'success' : 'info',
            `Reward ${String(decision).toUpperCase()}: ${prev.award_code}`,
            `Award ${prev.award_code} (${prev.category}) was marked as ${decision} by ${req.user!.email}.`,
            JSON.stringify({ reward_id: id, award_code: prev.award_code, decision }),
          ]
        );
        await client.query(`RELEASE SAVEPOINT sp_reward_notif`);
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT sp_reward_notif`).catch(() => {});
        await client.query(`RELEASE SAVEPOINT sp_reward_notif`).catch(() => {});
      }

      await client.query('COMMIT');
      return res.json({ success: true, message: `Reward ${prev.award_code} marked as ${decision}.`, data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to record reward approval decision.');
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 15. MAIN EXECUTIVE OPERATIONS DASHBOARD & AUDIT LOGS
  // =========================================================================
  router.get('/dashboard/summary', requireAnyPermission(['operations.performance.view', 'operations.view', 'operations.quality.inspect', 'operations.quality.approve', 'operations.readiness.view', 'operations.forecasts.view', 'operations.assignments.manage']), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveOperationsAccess(req);
      const canSeeTopPerformers =
        access.isSuperAdmin ||
        access.permissions.has('*') ||
        PERFORMANCE_REPORTS_VIEW_PERMS.some((p) => access.permissions.has(p));
      const db = await getDb();
      const todayStr = new Date().toISOString().slice(0, 10);
      const weekAgoStr = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
      const monthStartStr = `${todayStr.slice(0, 7)}-01`;

      const [empCountRes, prodTodayRes, compTotalsRes, qcTotalsRes, excCountRes, woIdsRes] = await Promise.all([
        db.query(`SELECT COUNT(*)::int AS active_employees FROM performance_employees WHERE is_active = TRUE`).catch(() => ({ rows: [{ active_employees: 0 }] })),
        db.query(
          `SELECT COUNT(DISTINCT employee_id)::int AS active_today
           FROM hardware_production_events
           WHERE processing_status IN ('accepted', 'resolved_accepted')
             AND event_timestamp >= CURRENT_DATE`
        ).catch(() => ({ rows: [{ active_today: 0 }] })),
        db.query(
          `SELECT
             COALESCE(SUM(quantity) FILTER (WHERE event_timestamp >= CURRENT_DATE), 0) AS daily_components,
             COALESCE(SUM(quantity) FILTER (WHERE event_timestamp >= CURRENT_DATE - INTERVAL '6 days'), 0) AS weekly_components,
             COALESCE(SUM(quantity) FILTER (WHERE event_timestamp >= DATE_TRUNC('month', CURRENT_DATE)), 0) AS monthly_components
           FROM hardware_production_events
           WHERE processing_status IN ('accepted', 'resolved_accepted')`
        ).catch(() => ({ rows: [{}] })),
        db.query(
          `SELECT
             COALESCE(SUM(submitted_qty), 0) AS submitted,
             COALESCE(SUM(first_pass_accepted_qty + accepted_after_rework_qty), 0) AS accepted,
             COALESCE(SUM(rejected_qty), 0) AS rejected,
             COALESCE(SUM(rework_qty), 0) AS rework
           FROM operation_quality_inspections
           WHERE inspected_at >= DATE_TRUNC('month', CURRENT_DATE)`
        ).catch(() => ({ rows: [{}] })),
        db.query(
          `SELECT COUNT(*)::int AS open_exceptions
           FROM hardware_production_events
           WHERE processing_status IN ('exception_unassigned', 'exception_ambiguous', 'invalid_hardware')`
        ).catch(() => ({ rows: [{ open_exceptions: 0 }] })),
        db.query(`SELECT id FROM work_orders ORDER BY id DESC LIMIT 10`).catch(() => ({ rows: [] })),
      ]);

      const orderReadinessList = [];
      let totalTargetToys = 0;
      let totalFinishedApprovedToys = 0;
      let totalAssembledToys = 0;
      let totalAssemblyReadyToys = 0;

      for (const r of woIdsRes.rows || []) {
        const rd = await loadProductionOrderReadiness(db, Number(r.id));
        if (rd) {
          orderReadinessList.push(rd);
          totalTargetToys += rd.target_qty;
          totalFinishedApprovedToys += rd.final_approved_finished_qty;
          totalAssembledToys += rd.assembled_qty;
          totalAssemblyReadyToys += rd.potential_assembly_ready_qty;
        }
      }

      // Compute primary order forecast & bottleneck if any production order exists
      let primaryForecast: any = null;
      if (orderReadinessList.length > 0) {
        primaryForecast = await buildOrderForecast(db, orderReadinessList[0].production_order_id);
      }

      // Top fair performers (weekly window to avoid single-day distortion; falls back to monthly/daily if empty)
      const perfEval = await evaluateEmployeePerformanceReport(db, {
        period: 'weekly',
        startDate: weekAgoStr,
        endDate: todayStr,
      });
      const topPerformers = [...perfEval.records]
        .sort((a, b) => b.final_score - a.final_score)
        .slice(0, 5)
        .map((r, i) => ({ ...r, rank: i + 1 }));

      const qc = qcTotalsRes.rows[0] || {};
      const qcSub = Number(qc.submitted || 0);
      const qcAcc = Number(qc.accepted || 0);
      const qualityAcceptanceRate = qcSub > 0 ? round2((Math.min(qcSub, qcAcc) / qcSub) * 100) : null;

      return res.json({
        success: true,
        data: {
          active_employees: Number(empCountRes.rows[0]?.active_employees || 0),
          employees_recorded_today: Number(prodTodayRes.rows[0]?.active_today || 0),
          daily_component_production: round2(Number(compTotalsRes.rows[0]?.daily_components || 0)),
          weekly_component_production: round2(Number(compTotalsRes.rows[0]?.weekly_components || 0)),
          monthly_component_production: round2(Number(compTotalsRes.rows[0]?.monthly_components || 0)),
          open_hardware_exceptions: Number(excCountRes.rows[0]?.open_exceptions || 0),
          total_target_toys: round2(totalTargetToys),
          assembly_ready_toys: round2(totalAssemblyReadyToys),
          assembled_toys: round2(totalAssembledToys),
          finished_approved_toys: round2(totalFinishedApprovedToys),
          finished_toy_readiness_pct: totalTargetToys > 0 ? round2((totalFinishedApprovedToys / totalTargetToys) * 100) : 0,
          quality_acceptance_rate_pct: qualityAcceptanceRate,
          monthly_rejected_qty: round2(Number(qc.rejected || 0)),
          monthly_rework_qty: round2(Number(qc.rework || 0)),
          current_bottleneck: primaryForecast?.forecast?.bottleneck_operation || null,
          forecast_summary: primaryForecast?.forecast || null,
          order_readiness: orderReadinessList,
          top_performers: canSeeTopPerformers ? topPerformers : [],
          scoring_policy: canSeeTopPerformers ? perfEval.policy : null,
          month_range: { start: monthStartStr, end: todayStr },
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load executive operations dashboard.');
    }
  });

  router.get('/audit-logs', requirePermission('operations.view'), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(`SELECT * FROM manufacturing_audit_logs ORDER BY created_at DESC LIMIT 200`);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch manufacturing audit logs.');
    }
  });

  // =========================================================================
  // 14. SUPERVISOR OPERATIONS SUMMARY & WEIGHTED PERFORMANCE EVALUATION
  // =========================================================================
  router.get(
    '/supervisor-dashboard',
    requireAnyPermission([
      'dashboard.view',
      'menu.dashboard',
      'performance.view',
      'performance.view_department',
      'performance.live.view',
      'operations.assignments.view',
      'operations.assignments.manage',
      'operations.quality.view',
      'operations.readiness.view',
      'operations.view',
    ]),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const access = resolveOperationsAccess(req);
        const can = (list: string[]) => access.isSuperAdmin || access.permissions.has('*') || list.some((c) => access.permissions.has(c));
        const canWorkforce = can(['performance.view', 'performance.view_department', 'operations.assignments.view', 'operations.assignments.manage']);
        const canProduction = can(['operations.assignments.view', 'operations.assignments.manage', 'operations.readiness.view', 'dashboard.production_summary.view', 'operations.view']);
        const canLive = can(['performance.live.view', 'performance.view', 'performance.view_department']);
        const canQuality = can(['operations.quality.view', 'operations.quality.inspect', 'operations.quality.approve', 'dashboard.quality_reports.view']);
        const canReadiness = can(['operations.readiness.view', 'dashboard.product_readiness.view']);

        let db: any;
        try {
          db = await getDb();
        } catch {
          return res.json({
            success: true,
            db_connected: false,
            data: {
              scope_mode: access.userDataScope?.scope_mode || access.scope,
              workforce: null,
              production: null,
              live_activity: null,
              quality: null,
              readiness: null,
              permissions: { workforce: canWorkforce, production: canProduction, live: canLive, quality: canQuality, readiness: canReadiness },
            },
          });
        }

        const scopeCheck = await enforceOperationsScope(db, access);
        if (!scopeCheck.allowed) {
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }

        const todayStr = new Date().toISOString().slice(0, 10);
        const buildEmpFilter = (alias: string, params: any[]) => {
          let clause = '';
          if (scopeCheck.departmentId) {
            params.push(scopeCheck.departmentId);
            clause += ` AND ${alias}.department_id = $${params.length}`;
          } else if (scopeCheck.allowedDepartmentIds?.length) {
            params.push(scopeCheck.allowedDepartmentIds);
            clause += ` AND ${alias}.department_id = ANY($${params.length}::int[])`;
          }
          if (scopeCheck.employeeId) {
            params.push(scopeCheck.employeeId);
            clause += ` AND ${alias}.id = $${params.length}`;
          } else if (scopeCheck.allowedEmployeeIds?.length) {
            params.push(scopeCheck.allowedEmployeeIds);
            clause += ` AND ${alias}.id = ANY($${params.length}::int[])`;
          }
          return clause;
        };

        let workforce: any = null;
        if (canWorkforce) {
          const p: any[] = [];
          const f = buildEmpFilter('pe', p);
          const empRes = await db.query(
            `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE COALESCE(pe.is_active, TRUE) = TRUE)::int AS active FROM performance_employees pe WHERE 1=1 ${f}`,
            p
          );
          const activeAssignedParams: any[] = [];
          const af = buildEmpFilter('pe', activeAssignedParams);
          const asgRes = await db.query(
            `SELECT COUNT(DISTINCT a.employee_id)::int AS active_assigned FROM employee_operation_assignments a JOIN performance_employees pe ON pe.id = a.employee_id WHERE a.status = 'active' ${af}`,
            activeAssignedParams
          );
          workforce = {
            total_employees: Number(empRes.rows?.[0]?.total || 0),
            active_employees: Number(empRes.rows?.[0]?.active || 0),
            currently_assigned: Number(asgRes.rows?.[0]?.active_assigned || 0),
          };
        }

        let production: any = null;
        if (canProduction) {
          const p1: any[] = [];
          const f1 = buildEmpFilter('pe', p1);
          let opClause = '';
          if (scopeCheck.allowedOperationIds?.length) {
            p1.push(scopeCheck.allowedOperationIds);
            opClause = ` AND a.operation_id = ANY($${p1.length}::int[])`;
          }
          const tgtRes = await db.query(
            `SELECT COALESCE(SUM(COALESCE(a.daily_target, 0)), 0)::numeric AS target_qty,
                    COUNT(*) FILTER (WHERE a.status = 'active')::int AS active_assignments,
                    COUNT(*) FILTER (WHERE a.status = 'completed')::int AS completed_assignments,
                    COUNT(*) FILTER (WHERE a.status = 'active' AND a.end_at IS NOT NULL AND a.end_at < NOW())::int AS delayed_assignments
             FROM employee_operation_assignments a
             JOIN performance_employees pe ON pe.id = a.employee_id
             WHERE (a.status = 'active' OR a.assignment_date = CURRENT_DATE) ${f1} ${opClause}`,
            p1
          );
          const p2: any[] = [todayStr];
          const f2 = buildEmpFilter('pe', p2);
          let opClause2 = '';
          if (scopeCheck.allowedOperationIds?.length) {
            p2.push(scopeCheck.allowedOperationIds);
            opClause2 = ` AND e.operation_id = ANY($${p2.length}::int[])`;
          }
          const evRes = await db.query(
            `SELECT COALESCE(SUM(COALESCE(e.quantity, 1)), 0)::numeric AS completed_qty
             FROM hardware_production_events e
             JOIN performance_employees pe ON pe.id = e.employee_id
             WHERE e.event_timestamp::date = $1::date AND COALESCE(e.is_valid, TRUE) = TRUE ${f2} ${opClause2}`,
            p2
          ).catch(() => ({ rows: [{ completed_qty: 0 }] }));
          const targetQty = round2(Number(tgtRes.rows?.[0]?.target_qty || 0));
          const completedQty = round2(Number(evRes.rows?.[0]?.completed_qty || 0));
          const remainingQty = round2(Math.max(0, targetQty - completedQty));
          production = {
            date: todayStr,
            target_qty: targetQty,
            completed_qty: completedQty,
            remaining_qty: remainingQty,
            achievement_pct: targetQty > 0 ? round2((completedQty / targetQty) * 100) : null,
            active_assignments: Number(tgtRes.rows?.[0]?.active_assignments || 0),
            completed_assignments: Number(tgtRes.rows?.[0]?.completed_assignments || 0),
            delayed_assignments: Number(tgtRes.rows?.[0]?.delayed_assignments || 0),
          };
        }

        let live_activity: any = null;
        if (canLive) {
          const p: any[] = [todayStr];
          const f = buildEmpFilter('pe', p);
          const liveRes = await db.query(
            `SELECT COUNT(*)::int AS events_today, COUNT(DISTINCT e.employee_id)::int AS active_operators_today
             FROM hardware_production_events e
             JOIN performance_employees pe ON pe.id = e.employee_id
             WHERE e.event_timestamp::date = $1::date AND COALESCE(e.is_valid, TRUE) = TRUE ${f}`,
            p
          ).catch(() => ({ rows: [{ events_today: 0, active_operators_today: 0 }] }));
          live_activity = {
            events_today: Number(liveRes.rows?.[0]?.events_today || 0),
            active_operators_today: Number(liveRes.rows?.[0]?.active_operators_today || 0),
          };
        }

        let quality: any = null;
        if (canQuality) {
          const p: any[] = [todayStr];
          const f = buildEmpFilter('pe', p);
          let opClause = '';
          if (scopeCheck.allowedOperationIds?.length) {
            p.push(scopeCheck.allowedOperationIds);
            opClause = ` AND qi.operation_id = ANY($${p.length}::int[])`;
          }
          const qRes = await db.query(
            `SELECT COALESCE(SUM(qi.inspected_qty), 0)::numeric AS inspected,
                    COALESCE(SUM(qi.first_pass_accepted_qty + qi.accepted_after_rework_qty), 0)::numeric AS accepted,
                    COALESCE(SUM(qi.rejected_qty), 0)::numeric AS rejected,
                    COALESCE(SUM(qi.rework_qty), 0)::numeric AS rework,
                    COUNT(*) FILTER (WHERE qi.workflow_status = 'pending' OR qi.rework_status IN ('pending_rework', 'in_rework'))::int AS open_items
             FROM operation_quality_inspections qi
             JOIN performance_employees pe ON pe.id = qi.employee_id
             WHERE qi.inspected_at::date = $1::date ${f} ${opClause}`,
            p
          ).catch(() => ({ rows: [{}] }));
          const inspected = Number(qRes.rows?.[0]?.inspected || 0);
          const accepted = Number(qRes.rows?.[0]?.accepted || 0);
          quality = {
            inspected_qty: round2(inspected),
            accepted_qty: round2(accepted),
            rejected_qty: round2(Number(qRes.rows?.[0]?.rejected || 0)),
            rework_qty: round2(Number(qRes.rows?.[0]?.rework || 0)),
            open_items: Number(qRes.rows?.[0]?.open_items || 0),
            acceptance_pct: inspected > 0 ? round2((accepted / inspected) * 100) : null,
          };
        }

        let readiness: any = null;
        if (canReadiness) {
          const woRes = await db.query(
            `SELECT COUNT(*)::int AS total_orders,
                    COUNT(*) FILTER (WHERE LOWER(COALESCE(status, '')) IN ('in_progress', 'active', 'open'))::int AS active_orders
             FROM work_orders`
          ).catch(() => ({ rows: [{ total_orders: 0, active_orders: 0 }] }));
          readiness = {
            total_orders: Number(woRes.rows?.[0]?.total_orders || 0),
            active_orders: Number(woRes.rows?.[0]?.active_orders || 0),
          };
        }

        return res.json({
          success: true,
          db_connected: true,
          data: {
            scope_mode: access.userDataScope?.scope_mode || access.scope,
            department: access.department,
            workforce,
            production,
            live_activity,
            quality,
            readiness,
            permissions: { workforce: canWorkforce, production: canProduction, live: canLive, quality: canQuality, readiness: canReadiness },
          },
        });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to load supervisor dashboard summary.');
      }
    }
  );

  router.get(
    '/supervisor-evaluation',
    requireAnyPermission(['dashboard.view', 'menu.dashboard', 'operations.performance.view', 'performance.reports.view', 'operations.rewards.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const weights = store.getSupervisorEvaluationWeights();
      const access = resolveOperationsAccess(req);
      const canEditWeights =
        access.isSuperAdmin ||
        access.permissions.has('operations.rewards.manage') ||
        access.permissions.has('settings.workforce.edit');
      const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));

      let db: any;
      try {
        db = await getDb();
      } catch {
        return res.json({
          success: true,
          db_connected: false,
          data: { weights, can_edit_weights: canEditWeights, period_days: days, has_data: false, overall_score: null, records_count: 0, breakdown: null },
        });
      }

      try {
        const scopeCheck = await enforceOperationsScope(db, access);
        if (!scopeCheck.allowed) {
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }
        const sinceDate = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
        const buildEmpFilter = (alias: string, params: any[]) => {
          let clause = '';
          if (scopeCheck.departmentId) {
            params.push(scopeCheck.departmentId);
            clause += ` AND ${alias}.department_id = $${params.length}`;
          } else if (scopeCheck.allowedDepartmentIds?.length) {
            params.push(scopeCheck.allowedDepartmentIds);
            clause += ` AND ${alias}.department_id = ANY($${params.length}::int[])`;
          }
          if (scopeCheck.employeeId) {
            params.push(scopeCheck.employeeId);
            clause += ` AND ${alias}.id = $${params.length}`;
          } else if (scopeCheck.allowedEmployeeIds?.length) {
            params.push(scopeCheck.allowedEmployeeIds);
            clause += ` AND ${alias}.id = ANY($${params.length}::int[])`;
          }
          return clause;
        };

        const pA: any[] = [sinceDate];
        const fA = buildEmpFilter('pe', pA);
        const asgRes = await db.query(
          `SELECT COUNT(*)::int AS total_asg,
                  COALESCE(SUM(COALESCE(a.daily_target, 0)), 0)::numeric AS total_target,
                  COUNT(*) FILTER (WHERE a.status IN ('completed', 'transferred'))::int AS closed_asg,
                  COUNT(*) FILTER (WHERE a.status IN ('completed', 'transferred') AND (a.end_at IS NULL OR a.updated_at <= a.end_at))::int AS on_time_asg,
                  COUNT(DISTINCT a.employee_id)::int AS assigned_emp_count
           FROM employee_operation_assignments a
           JOIN performance_employees pe ON pe.id = a.employee_id
           WHERE COALESCE(a.assignment_date, a.start_at::date) >= $1::date ${fA}`,
          pA
        ).catch(() => ({ rows: [{}] }));

        const pE: any[] = [sinceDate];
        const fE = buildEmpFilter('pe', pE);
        const evRes = await db.query(
          `SELECT COUNT(*)::int AS event_count, COALESCE(SUM(COALESCE(e.quantity, 1)), 0)::numeric AS total_output
           FROM hardware_production_events e
           JOIN performance_employees pe ON pe.id = e.employee_id
           WHERE e.event_timestamp::date >= $1::date AND COALESCE(e.is_valid, TRUE) = TRUE ${fE}`,
          pE
        ).catch(() => ({ rows: [{}] }));

        const pQ: any[] = [sinceDate];
        const fQ = buildEmpFilter('pe', pQ);
        const qRes = await db.query(
          `SELECT COUNT(*)::int AS qc_count,
                  COALESCE(SUM(qi.inspected_qty), 0)::numeric AS inspected,
                  COALESCE(SUM(qi.first_pass_accepted_qty + qi.accepted_after_rework_qty), 0)::numeric AS accepted
           FROM operation_quality_inspections qi
           JOIN performance_employees pe ON pe.id = qi.employee_id
           WHERE qi.inspected_at::date >= $1::date ${fQ}`,
          pQ
        ).catch(() => ({ rows: [{}] }));

        const pW: any[] = [];
        const fW = buildEmpFilter('pe', pW);
        const wRes = await db.query(
          `SELECT COUNT(*) FILTER (WHERE COALESCE(pe.is_active, TRUE) = TRUE)::int AS active_emp_count FROM performance_employees pe WHERE 1=1 ${fW}`,
          pW
        ).catch(() => ({ rows: [{ active_emp_count: 0 }] }));

        const totalAsg = Number(asgRes.rows?.[0]?.total_asg || 0);
        const eventCount = Number(evRes.rows?.[0]?.event_count || 0);
        const qcCount = Number(qRes.rows?.[0]?.qc_count || 0);
        const recordsCount = totalAsg + eventCount + qcCount;

        if (recordsCount === 0) {
          return res.json({
            success: true,
            db_connected: true,
            data: { weights, can_edit_weights: canEditWeights, period_days: days, has_data: false, overall_score: null, records_count: 0, breakdown: null },
          });
        }

        const totalTarget = Number(asgRes.rows?.[0]?.total_target || 0);
        const totalOutput = Number(evRes.rows?.[0]?.total_output || 0);
        const closedAsg = Number(asgRes.rows?.[0]?.closed_asg || 0);
        const onTimeAsg = Number(asgRes.rows?.[0]?.on_time_asg || 0);
        const inspected = Number(qRes.rows?.[0]?.inspected || 0);
        const accepted = Number(qRes.rows?.[0]?.accepted || 0);
        const activeEmpCount = Number(wRes.rows?.[0]?.active_emp_count || 0);
        const assignedEmpCount = Number(asgRes.rows?.[0]?.assigned_emp_count || 0);

        const clampPct = (v: number | null) => (v === null ? null : round2(Math.min(100, Math.max(0, v))));
        const prodTargetScore = totalTarget > 0 ? clampPct((totalOutput / totalTarget) * 100) : null;
        const qualityScore = inspected > 0 ? clampPct((accepted / inspected) * 100) : null;
        const productivityScore = totalTarget > 0 ? clampPct((totalOutput / totalTarget) * 100) : null;
        const onTimeScore = closedAsg > 0 ? clampPct((onTimeAsg / closedAsg) * 100) : null;
        const workforceScore = activeEmpCount > 0 ? clampPct((assignedEmpCount / activeEmpCount) * 100) : null;

        const parts: Array<{ score: number | null; weight: number }> = [
          { score: prodTargetScore, weight: weights.production_target },
          { score: qualityScore, weight: weights.stitching_quality },
          { score: productivityScore, weight: weights.employee_productivity },
          { score: onTimeScore, weight: weights.on_time_completion },
          { score: workforceScore, weight: weights.workforce_management },
        ];
        const availableWeight = parts.reduce((sum, p) => sum + (p.score !== null ? p.weight : 0), 0);
        const overallScore =
          availableWeight > 0
            ? round2(parts.reduce((sum, p) => sum + (p.score !== null ? p.score * p.weight : 0), 0) / availableWeight)
            : null;

        return res.json({
          success: true,
          db_connected: true,
          data: {
            weights,
            can_edit_weights: canEditWeights,
            period_days: days,
            has_data: true,
            records_count: recordsCount,
            overall_score: overallScore,
            breakdown: {
              production_target: prodTargetScore,
              stitching_quality: qualityScore,
              employee_productivity: productivityScore,
              on_time_completion: onTimeScore,
              workforce_management: workforceScore,
            },
          },
        });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to calculate supervisor evaluation.');
      }
    }
  );

  router.put(
    '/supervisor-evaluation/weights',
    requireAnyPermission(['operations.rewards.manage', 'settings.workforce.edit']),
    async (req: AuthenticatedRequest, res: Response) => {
      const access = resolveOperationsAccess(req);
      if (!access.isSuperAdmin && !access.permissions.has('operations.rewards.manage') && !access.permissions.has('settings.workforce.edit')) {
        return res.status(403).json({ success: false, message: 'You do not have permission to update evaluation weights.' });
      }
      const body = req.body || {};
      const next: SupervisorEvaluationWeights = {
        production_target: Number(body.production_target),
        stitching_quality: Number(body.stitching_quality),
        employee_productivity: Number(body.employee_productivity),
        on_time_completion: Number(body.on_time_completion),
        workforce_management: Number(body.workforce_management),
      };
      const vals = Object.values(next);
      if (vals.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) {
        return res.status(400).json({ success: false, message: 'All evaluation weights must be numbers between 0 and 100.' });
      }
      const total = vals.reduce((a, b) => a + b, 0);
      if (Math.round(total * 100) !== 10000) {
        return res.status(400).json({ success: false, message: `Evaluation weights must total 100% (currently ${round2(total)}%).` });
      }
      store.updateSetting('supervisor_evaluation_weights', JSON.stringify(next), 'workforce', req.user!.email);
      return res.json({ success: true, message: 'Supervisor evaluation weights saved.', data: next });
    }
  );

  // Mount Phase 1 Completion Extensions (Shifts edit, BOM revisions, Bulk/Calendar assignments,
  // Defect Reasons/Pareto/Hold/Attachments, WIP Adjust/Aging/Traveler, Configurable Calendar/What-If/Export,
  // Reward Rules edit/Disbursement/Certificate, Self-Service Scorecard, Production & Scheduled Reporting)
  registerOperationsPhase1Extensions(router, {
    requirePermission,
    requireAnyPermission,
    READ_SCOPED_PERMS,
    PERFORMANCE_REPORTS_VIEW_PERMS,
    REWARDS_VIEW_PERMS,
    sendApiError,
    logManufacturingAudit,
    loadProductionOrderReadiness,
    buildOrderForecast,
    evaluateEmployeePerformanceReport,
    loadActiveScoringPolicy,
    resolveOperationsAccess,
    enforceOperationsScope,
  });

  // Mount Workforce Shifts, Assignment History, Hardware Mappings/Simulator,
  // Downtime Lifecycle, Quality Workflow Integration & Overtime Management (Section 13)
  registerOperationsWorkforceRoutes(router, {
    requirePermission,
    requireAnyPermission,
    READ_SCOPED_PERMS,
    sendApiError,
    generateAutoCode,
    logManufacturingAudit,
    processHardwareButtonEvent,
    resolveApplicableStandardTime,
    loadActiveScoringPolicy,
    resolveOperationsAccess,
    enforceOperationsScope,
  });

  // Mount Phase 4 Central Employee Performance Calculation Engine
  registerOperationsPhase4Routes(router, {
    requireAnyPermission,
    sendApiError,
    logManufacturingAudit,
    resolveOperationsAccess,
    enforceOperationsScope,
  });

  // Mount Phase 5 Employee Performance Dashboard
  registerOperationsPhase5Routes(router, {
    requireAnyPermission,
    sendApiError,
    logManufacturingAudit,
    resolveOperationsAccess,
    enforceOperationsScope,
  });

  // Mount Phase 6 Granular Permissions & Unified Performance Reporting
  registerOperationsPhase6Routes(router, {
    requireAnyPermission,
    sendApiError,
    logManufacturingAudit,
    resolveOperationsAccess,
    enforceOperationsScope,
  });

  return router;
}
