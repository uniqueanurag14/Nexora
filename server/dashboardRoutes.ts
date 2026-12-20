/**
 * NEXORA ERP — Dynamic Role-Based & Permission-Based Visual Manufacturing Dashboard API Router
 *
 * Strict Architecture & Security Guarantees:
 * - PostgreSQL ONLY: 100% real database schema tables (hardware_production_events,
 *   operation_quality_inspections, work_orders, product_operation_structures,
 *   wip_quantity_transactions, production_assembly_records, employee_reward_records,
 *   manufacturing_operations, manufacturing_shifts, employee_operation_assignments,
 *   dashboard_notifications, manufacturing_audit_logs, manufacturing_calendar_settings).
 * - ZERO silent suppression of PostgreSQL 42P01 (undefined table) or 42703 (undefined column) errors.
 * - Default-deny server-side permission verification on every endpoint & widget.
 * - Strict data scope enforcement: company | department | self.
 * - Separate export permissions: reports.export.excel (Excel) and reports.export.pdf (PDF).
 * - All SQL queries are strictly parameterized ($1, $2, ...).
 * - Reuses server/services/manufacturingEngine.ts for fair standard-time productivity, quality
 *   (zero double-counting), component vs finished readiness, and bottleneck-constrained forecasting.
 */

import express, { Request, Response, NextFunction } from 'express';
import * as XLSX from 'xlsx';
import { getDb, DbPoolHandle } from './db';
import { store } from './store';
import { isValidIsoDate } from './security/redaction';
import {
  DEFAULT_SCORING_POLICY,
  ScoringPolicyConfig,
  OperationWorkSegment,
  DailyDaySummary,
  ProductOperationRequirement,
  OperationWipSnapshot,
  ForecastOperationInput,
  calculateQualityMetrics,
  calculateFairEmployeeScore,
  calculateProductionOrderReadiness,
  calculateForecastAndBottlenecks,
  round2,
} from './services/manufacturingEngine';
import type { AuthenticatedRequest } from '../server';

export type DashboardDataScope = 'company' | 'department' | 'self';

export interface DashboardAccessContext {
  userId: number;
  email: string;
  role: string;
  roles: string[];
  hasActiveRole: boolean;
  department: string | null;
  employeeId: string | null;
  isSuperAdmin: boolean;
  permissions: Set<string>;
  scope: DashboardDataScope;
}

export interface DashboardRouterDeps {
  authenticateToken: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requirePermission: (permissionCode: string) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  dbProvider?: () => Promise<DbPoolHandle>;
}

const VALID_DATE_PRESETS = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'this_quarter',
  'this_year',
  'custom',
] as const;

export type DatePreset = (typeof VALID_DATE_PRESETS)[number];

const REWARD_CATEGORIES = [
  'best_employee_day',
  'best_employee_week',
  'best_employee_month',
  'best_performer_operation',
  'best_quality_performer',
  'most_consistent_employee',
  'overall_best_employee',
  'annual_recognition',
] as const;

export function hasAnyPerm(perms: Set<string>, candidates: string[]): boolean {
  if (perms.has('*')) return true;
  return candidates.some((c) => perms.has(c));
}

export function resolveDashboardAccess(req: AuthenticatedRequest): DashboardAccessContext {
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

  const hasCompanyScope =
    hasActiveRole &&
    (isSuperAdmin ||
      roles.includes('admin') ||
      roles.includes('auditor') ||
      roles.includes('production_manager') ||
      roles.includes('management') ||
      permissions.has('*') ||
      permissions.has('operations.forecasts.view') ||
      permissions.has('operations.forecasting.view') ||
      permissions.has('operations.rewards.manage') ||
      permissions.has('reports.production.view'));

  const hasDepartmentScope =
    hasActiveRole &&
    !hasCompanyScope &&
    (roles.includes('department_supervisor') ||
      roles.includes('supervisor') ||
      roles.includes('quality_inspector') ||
      roles.includes('performance_user') ||
      permissions.has('operations.quality.inspect') ||
      permissions.has('operations.quality.approve') ||
      permissions.has('operations.assignments.manage') ||
      permissions.has('performance.view_department') ||
      permissions.has('performance.manage'));

  const userDataScope = hasActiveRole && !isSuperAdmin && storeUser ? store.getUserDataScope(storeUser.id) : null;
  let scope: DashboardDataScope = hasCompanyScope
    ? 'company'
    : hasDepartmentScope
    ? 'department'
    : 'self';
  let resolvedDepartment = storeUser?.department?.trim() || null;

  if (userDataScope) {
    if (userDataScope.scope_mode === 'company') {
      scope = 'company';
    } else if (userDataScope.scope_mode === 'self') {
      scope = 'self';
    } else {
      scope = 'department';
      if (userDataScope.department_names && userDataScope.department_names.length > 0) {
        resolvedDepartment = userDataScope.department_names[0];
      }
    }
  }

  return {
    userId: reqUser.id,
    email: reqUser.email,
    role: roles[0] || '',
    roles,
    hasActiveRole,
    department: resolvedDepartment,
    employeeId: String((storeUser as any)?.employee_id || '').trim() || null,
    isSuperAdmin,
    permissions,
    scope,
  };
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function resolveDateRange(
  presetRaw: unknown,
  customStartRaw?: unknown,
  customEndRaw?: unknown,
  nowRef?: Date
): {
  preset: DatePreset;
  startDate: string;
  endDate: string;
  prevStartDate: string;
  prevEndDate: string;
  label: string;
} {
  const now = nowRef ? new Date(nowRef) : new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const presetCandidate = String(presetRaw || 'this_month').toLowerCase().trim() as DatePreset;
  const preset: DatePreset = VALID_DATE_PRESETS.includes(presetCandidate) ? presetCandidate : 'this_month';

  let start = new Date(todayUtc);
  let end = new Date(todayUtc);
  let label = 'This Month';

  if (preset === 'today') {
    label = 'Today';
  } else if (preset === 'yesterday') {
    start.setUTCDate(start.getUTCDate() - 1);
    end = new Date(start);
    label = 'Yesterday';
  } else if (preset === 'this_week') {
    const dow = (todayUtc.getUTCDay() + 6) % 7;
    start.setUTCDate(todayUtc.getUTCDate() - dow);
    label = 'This Week';
  } else if (preset === 'last_week') {
    const dow = (todayUtc.getUTCDay() + 6) % 7;
    end.setUTCDate(todayUtc.getUTCDate() - dow - 1);
    start = new Date(end);
    start.setUTCDate(end.getUTCDate() - 6);
    label = 'Last Week';
  } else if (preset === 'this_month') {
    start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 1));
    label = 'This Month';
  } else if (preset === 'last_month') {
    start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1));
    end = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 0));
    label = 'Last Month';
  } else if (preset === 'this_quarter') {
    const qMonth = Math.floor(todayUtc.getUTCMonth() / 3) * 3;
    start = new Date(Date.UTC(todayUtc.getUTCFullYear(), qMonth, 1));
    label = 'This Quarter';
  } else if (preset === 'this_year') {
    start = new Date(Date.UTC(todayUtc.getUTCFullYear(), 0, 1));
    label = 'This Year';
  } else if (preset === 'custom') {
    const cs = typeof customStartRaw === 'string' && isValidIsoDate(customStartRaw) ? customStartRaw : toIsoDate(start);
    const ce = typeof customEndRaw === 'string' && isValidIsoDate(customEndRaw) ? customEndRaw : cs;
    start = new Date(`${cs}T00:00:00.000Z`);
    end = new Date(`${ce}T00:00:00.000Z`);
    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    label = `${toIsoDate(start)} to ${toIsoDate(end)}`;
  }

  const spanDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
  const prevEnd = new Date(start.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getTime() - (spanDays - 1) * 86400000);

  return {
    preset,
    startDate: toIsoDate(start),
    endDate: toIsoDate(end),
    prevStartDate: toIsoDate(prevStart),
    prevEndDate: toIsoDate(prevEnd),
    label,
  };
}

interface ParsedDashboardFilters {
  dateRange: ReturnType<typeof resolveDateRange>;
  department_id: number | null;
  employee_id: number | null;
  operation_id: number | null;
  product_id: number | null;
  production_order_id: number | null;
  shift_id: number | null;
  workstation: string | null;
  quality_status: string | null;
  page: number;
  limit: number;
}

function parsePositiveInt(val: unknown): number | null {
  if (val === undefined || val === null || val === '' || val === 'all') return null;
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseDashboardFilters(req: Request): ParsedDashboardFilters {
  const q = req.query || {};
  const page = Math.max(1, parsePositiveInt(q.page) || 1);
  const limit = Math.min(100, Math.max(1, parsePositiveInt(q.limit) || 20));
  const workstation =
    typeof q.workstation === 'string' && q.workstation.trim() && q.workstation !== 'all'
      ? q.workstation.trim().slice(0, 120)
      : null;
  const qualityStatusRaw = typeof q.quality_status === 'string' ? q.quality_status.trim().toLowerCase() : '';
  const validQualityStatuses = ['approved', 'rejected', 'rework', 'pending'];
  const quality_status = validQualityStatuses.includes(qualityStatusRaw) ? qualityStatusRaw : null;

  return {
    dateRange: resolveDateRange(q.period || q.date_preset, q.start_date, q.end_date),
    department_id: parsePositiveInt(q.department_id),
    employee_id: parsePositiveInt(q.employee_id),
    operation_id: parsePositiveInt(q.operation_id),
    product_id: parsePositiveInt(q.product_id),
    production_order_id: parsePositiveInt(q.production_order_id),
    shift_id: parsePositiveInt(q.shift_id),
    workstation,
    quality_status,
    page,
    limit,
  };
}

/**
 * Executes a parameterized PostgreSQL query WITHOUT silently suppressing schema errors.
 * PostgreSQL 42P01 (undefined_table) and 42703 (undefined_column) errors are logged and propagated
 * so broken schemas or pending migrations are immediately visible and diagnosable.
 */
async function execDashboardQuery<T = any>(
  db: DbPoolHandle,
  sql: string,
  params: any[] = [],
  context = 'dashboard_query'
): Promise<{ rows: T[] }> {
  try {
    const result = await db.query<T>(sql, params);
    return { rows: result.rows || [] };
  } catch (err: any) {
    console.error('[Dashboard PostgreSQL Error]', {
      context,
      code: err?.code || 'UNKNOWN',
      message: err?.message || String(err),
    });
    throw err;
  }
}

function sendDashboardError(res: Response, err: any, fallbackMessage: string) {
  const code = err?.code;
  if (code === 'DB_UNAVAILABLE' || err?.statusCode === 503 || code === 'ECONNREFUSED') {
    return res.status(503).json({
      success: false,
      code: 'DB_UNAVAILABLE',
      message: 'PostgreSQL database is currently unavailable. Please verify database connectivity.',
    });
  }
  if (code === '42P01' || code === '42703') {
    return res.status(500).json({
      success: false,
      code,
      message: `PostgreSQL schema error (${code}): Required tables or columns are missing. Run "npm run db:update" to apply pending migrations.`,
    });
  }
  console.error('[Dashboard API Error]', { code, message: err?.message });
  return res.status(500).json({
    success: false,
    code: code || 'INTERNAL_ERROR',
    message: fallbackMessage,
  });
}

async function resolveScopeEntities(
  db: DbPoolHandle,
  access: DashboardAccessContext,
  filters: ParsedDashboardFilters
): Promise<{
  allowed: boolean;
  denyMessage?: string;
  scopedDepartmentId: number | null;
  scopedEmployeeId: number | null;
}> {
  if (!access.hasActiveRole) {
    return {
      allowed: false,
      denyMessage: 'Forbidden: No active role assigned. Contact your administrator.',
      scopedDepartmentId: null,
      scopedEmployeeId: null,
    };
  }
  if (access.scope === 'company') {
    return {
      allowed: true,
      scopedDepartmentId: filters.department_id,
      scopedEmployeeId: filters.employee_id,
    };
  }

  if (access.scope === 'department') {
    let userDeptId: number | null = null;
    if (access.department) {
      const deptRes = await execDashboardQuery(
        db,
        `SELECT id, name FROM departments WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1`,
        [access.department],
        'resolve_scope_department'
      );
      if (deptRes.rows[0]?.id) {
        userDeptId = Number(deptRes.rows[0].id);
      }
    }
    if (filters.department_id && userDeptId && filters.department_id !== userDeptId) {
      return {
        allowed: false,
        denyMessage: 'Forbidden: Requested department is outside your authorized department scope.',
        scopedDepartmentId: userDeptId,
        scopedEmployeeId: null,
      };
    }
    if (filters.employee_id && userDeptId) {
      const empCheck = await execDashboardQuery(
        db,
        `SELECT id, department_id, department FROM performance_employees WHERE id = $1 LIMIT 1`,
        [filters.employee_id],
        'resolve_scope_employee_dept'
      );
      const emp = empCheck.rows[0];
      if (
        emp &&
        Number(emp.department_id || 0) !== userDeptId &&
        String(emp.department || '').trim().toLowerCase() !== String(access.department || '').trim().toLowerCase()
      ) {
        return {
          allowed: false,
          denyMessage: 'Forbidden: Requested employee belongs to another department.',
          scopedDepartmentId: userDeptId,
          scopedEmployeeId: null,
        };
      }
    }
    return {
      allowed: true,
      scopedDepartmentId: userDeptId ?? filters.department_id,
      scopedEmployeeId: filters.employee_id,
    };
  }

  // Self scope: employee may ONLY view their own records
  let selfEmpId: number | null = null;
  if (access.employeeId) {
    const empRes = await execDashboardQuery(
      db,
      `SELECT id FROM performance_employees WHERE UPPER(TRIM(emp_id)) = UPPER(TRIM($1)) LIMIT 1`,
      [access.employeeId],
      'resolve_scope_self_emp_code'
    );
    if (empRes.rows[0]?.id) selfEmpId = Number(empRes.rows[0].id);
  }
  if (!selfEmpId) {
    const empRes = await execDashboardQuery(
      db,
      `SELECT id FROM performance_employees WHERE id = $1 LIMIT 1`,
      [access.userId],
      'resolve_scope_self_user_id'
    );
    if (empRes.rows[0]?.id) selfEmpId = Number(empRes.rows[0].id);
  }

  if (filters.employee_id && selfEmpId && filters.employee_id !== selfEmpId) {
    return {
      allowed: false,
      denyMessage: 'Forbidden: You are only authorized to view your own performance data.',
      scopedDepartmentId: null,
      scopedEmployeeId: selfEmpId,
    };
  }
  if (filters.employee_id && !selfEmpId) {
    return {
      allowed: false,
      denyMessage: 'Forbidden: You are only authorized to view your own performance data.',
      scopedDepartmentId: null,
      scopedEmployeeId: -1,
    };
  }

  return {
    allowed: true,
    scopedDepartmentId: null,
    scopedEmployeeId: selfEmpId ?? -1,
  };
}

async function loadActiveScoringPolicy(db: DbPoolHandle): Promise<ScoringPolicyConfig> {
  const res = await execDashboardQuery(
    db,
    `SELECT * FROM performance_scoring_policies WHERE is_active = TRUE ORDER BY id DESC LIMIT 1`,
    [],
    'load_active_scoring_policy'
  );
  const row = res.rows[0];
  if (!row) return { ...DEFAULT_SCORING_POLICY };
  return {
    policy_name: row.policy_name || DEFAULT_SCORING_POLICY.policy_name,
    version_number: Number(row.version_number ?? DEFAULT_SCORING_POLICY.version_number ?? 1),
    productivity_weight: Number(row.productivity_weight ?? DEFAULT_SCORING_POLICY.productivity_weight),
    quality_weight: Number(row.quality_weight ?? DEFAULT_SCORING_POLICY.quality_weight),
    consistency_weight: Number(row.consistency_weight ?? DEFAULT_SCORING_POLICY.consistency_weight),
    productivity_metric_mode:
      row.productivity_metric_mode === 'accepted_output' ? 'accepted_output' : 'gross_output',
    quality_metric_mode: row.quality_metric_mode === 'first_pass' ? 'first_pass' : 'final_acceptance',
    max_productivity_score_cap: Number(row.max_productivity_score_cap ?? DEFAULT_SCORING_POLICY.max_productivity_score_cap),
    max_final_score_scale: Number(row.max_final_score_scale ?? DEFAULT_SCORING_POLICY.max_final_score_scale ?? 100),
    consistency_min_productivity_pct: Number(
      row.consistency_min_productivity_pct ?? DEFAULT_SCORING_POLICY.consistency_min_productivity_pct
    ),
    consistency_min_quality_pct: Number(
      row.consistency_min_quality_pct ?? DEFAULT_SCORING_POLICY.consistency_min_quality_pct
    ),
    min_eligible_workdays_weekly: Number(
      row.min_eligible_workdays_weekly ?? DEFAULT_SCORING_POLICY.min_eligible_workdays_weekly
    ),
    min_eligible_workdays_monthly: Number(
      row.min_eligible_workdays_monthly ?? DEFAULT_SCORING_POLICY.min_eligible_workdays_monthly
    ),
    min_reward_productivity_pct: Number(
      row.min_reward_productivity_pct ?? DEFAULT_SCORING_POLICY.min_reward_productivity_pct
    ),
    min_reward_quality_pct: Number(row.min_reward_quality_pct ?? DEFAULT_SCORING_POLICY.min_reward_quality_pct),
    hardware_debounce_seconds: Number(row.hardware_debounce_seconds ?? DEFAULT_SCORING_POLICY.hardware_debounce_seconds),
    scoring_bands: Array.isArray(row.scoring_bands) ? row.scoring_bands : DEFAULT_SCORING_POLICY.scoring_bands,
  };
}

interface CalendarSettings {
  working_days_per_week: number;
  working_days_per_month: number;
  default_shift_minutes: number;
  planned_break_minutes: number;
  approved_downtime_minutes: number;
  available_productive_minutes: number;
}

async function loadCalendarSettings(db: DbPoolHandle): Promise<CalendarSettings> {
  const res = await execDashboardQuery(
    db,
    `SELECT working_days_per_week, working_days_per_month, default_shift_minutes,
            planned_break_minutes, approved_downtime_minutes
     FROM manufacturing_calendar_settings
     WHERE is_active = TRUE
     ORDER BY id DESC
     LIMIT 1`,
    [],
    'load_calendar_settings'
  );
  const row = res.rows[0];
  const defaultShift = Number(row?.default_shift_minutes ?? 480);
  const plannedBreak = Number(row?.planned_break_minutes ?? 0);
  const approvedDowntime = Number(row?.approved_downtime_minutes ?? 0);
  return {
    working_days_per_week: Number(row?.working_days_per_week ?? 6),
    working_days_per_month: Number(row?.working_days_per_month ?? 26),
    default_shift_minutes: defaultShift,
    planned_break_minutes: plannedBreak,
    approved_downtime_minutes: approvedDowntime,
    available_productive_minutes: Math.max(1, defaultShift - plannedBreak),
  };
}

interface AggregatedWorkRow {
  employee_id: number;
  emp_id: string;
  first_name: string;
  last_name: string;
  department_id: number | null;
  department_name: string;
  role_name: string;
  operation_id: number;
  operation_code: string;
  operation_name: string;
  uom: string;
  product_id: number | null;
  product_name: string;
  production_order_id: number | null;
  shift_id: number | null;
  shift_name: string;
  work_date: string;
  standard_time_minutes: number;
  available_productive_minutes: number;
  approved_downtime_minutes: number;
  submitted_qty: number;
  first_pass_accepted_qty: number;
  rejected_qty: number;
  rework_qty: number;
  accepted_after_rework_qty: number;
  pending_inspection_qty: number;
}

/**
 * Aggregates real transactional work records from PostgreSQL tables:
 *  - hardware_production_events (accepted / resolved_accepted)
 *  - operation_quality_inspections (inspection_scope = 'component')
 *  - production_downtime_logs (is_approved = TRUE)
 *  - manufacturing_operations (name, standard_time_minutes, uom)
 *  - manufacturing_shifts (name, available_productive_minutes)
 *  - performance_employees, departments, roles, products
 */
async function fetchAggregatedWorkRows(
  db: DbPoolHandle,
  startDate: string,
  endDate: string,
  scopedDepartmentId: number | null,
  scopedEmployeeId: number | null,
  filters: ParsedDashboardFilters,
  accessDepartmentName: string | null,
  defaultShiftMinutes: number
): Promise<AggregatedWorkRow[]> {
  // 1. Hardware production events query
  const hwParams: any[] = [startDate, endDate];
  const hwClauses: string[] = [
    `h.processing_status IN ('accepted', 'resolved_accepted')`,
    `h.event_timestamp::date >= $1`,
    `h.event_timestamp::date <= $2`,
    `h.employee_id IS NOT NULL`,
    `h.operation_id IS NOT NULL`,
  ];
  if (scopedEmployeeId !== null) {
    hwParams.push(scopedEmployeeId);
    hwClauses.push(`h.employee_id = $${hwParams.length}`);
  }
  if (scopedDepartmentId !== null) {
    hwParams.push(scopedDepartmentId);
    hwClauses.push(`COALESCE(h.department_id, pe.department_id) = $${hwParams.length}`);
  } else if (accessDepartmentName) {
    hwParams.push(accessDepartmentName);
    hwClauses.push(`LOWER(COALESCE(pe.department, '')) = LOWER($${hwParams.length})`);
  }
  if (filters.operation_id !== null) {
    hwParams.push(filters.operation_id);
    hwClauses.push(`h.operation_id = $${hwParams.length}`);
  }
  if (filters.product_id !== null) {
    hwParams.push(filters.product_id);
    hwClauses.push(`h.product_id = $${hwParams.length}`);
  }
  if (filters.production_order_id !== null) {
    hwParams.push(filters.production_order_id);
    hwClauses.push(`h.production_order_id = $${hwParams.length}`);
  }
  if (filters.shift_id !== null) {
    hwParams.push(filters.shift_id);
    hwClauses.push(`h.shift_id = $${hwParams.length}`);
  }
  if (filters.workstation) {
    hwParams.push(filters.workstation);
    hwClauses.push(`LOWER(COALESCE(h.workstation, '')) = LOWER($${hwParams.length})`);
  }

  // 2. Quality inspections query (component scope)
  const qcParams: any[] = [startDate, endDate];
  const qcClauses: string[] = [
    `q.inspection_scope = 'component'`,
    `q.inspected_at::date >= $1`,
    `q.inspected_at::date <= $2`,
  ];
  if (scopedEmployeeId !== null) {
    qcParams.push(scopedEmployeeId);
    qcClauses.push(`q.employee_id = $${qcParams.length}`);
  }
  if (scopedDepartmentId !== null) {
    qcParams.push(scopedDepartmentId);
    qcClauses.push(`pe.department_id = $${qcParams.length}`);
  } else if (accessDepartmentName) {
    qcParams.push(accessDepartmentName);
    qcClauses.push(`LOWER(COALESCE(pe.department, '')) = LOWER($${qcParams.length})`);
  }
  if (filters.operation_id !== null) {
    qcParams.push(filters.operation_id);
    qcClauses.push(`q.operation_id = $${qcParams.length}`);
  }
  if (filters.product_id !== null) {
    qcParams.push(filters.product_id);
    qcClauses.push(`q.product_id = $${qcParams.length}`);
  }
  if (filters.production_order_id !== null) {
    qcParams.push(filters.production_order_id);
    qcClauses.push(`q.production_order_id = $${qcParams.length}`);
  }

  // 3. Approved downtime query
  const dtParams: any[] = [startDate, endDate];
  const dtClauses: string[] = [
    `dt.is_approved = TRUE`,
    `dt.start_at::date >= $1`,
    `dt.start_at::date <= $2`,
  ];
  if (scopedEmployeeId !== null) {
    dtParams.push(scopedEmployeeId);
    dtClauses.push(`dt.employee_id = $${dtParams.length}`);
  }

  const [hwRes, qcRes, dtRes] = await Promise.all([
    execDashboardQuery(
      db,
      `SELECT
         h.employee_id,
         pe.emp_id,
         pe.first_name,
         pe.last_name,
         COALESCE(h.department_id, pe.department_id) AS department_id,
         COALESCE(d.name, pe.department, '') AS department_name,
         COALESCE(r.name, pe.designation, '') AS role_name,
         h.operation_id,
         COALESCE(op.operation_code, 'OP-' || h.operation_id) AS operation_code,
         COALESCE(op.name, 'Operation #' || h.operation_id) AS operation_name,
         COALESCE(op.uom, 'Piece') AS uom,
         h.product_id,
         COALESCE(pr.name, '') AS product_name,
         h.production_order_id,
         h.shift_id,
         COALESCE(s.name, 'Default Shift') AS shift_name,
         COALESCE(s.available_productive_minutes, ${Math.max(1, Math.round(defaultShiftMinutes))}) AS available_productive_minutes,
         h.event_timestamp::date::text AS work_date,
         AVG(COALESCE(h.standard_time_snapshot_minutes, op.standard_time_minutes, 1)) AS standard_time_minutes,
         SUM(COALESCE(h.quantity, 0)) AS submitted_qty
       FROM hardware_production_events h
       INNER JOIN performance_employees pe ON pe.id = h.employee_id
       LEFT JOIN departments d ON d.id = COALESCE(h.department_id, pe.department_id)
       LEFT JOIN roles r ON r.id = pe.role_id
       LEFT JOIN manufacturing_operations op ON op.id = h.operation_id
       LEFT JOIN products pr ON pr.id = h.product_id
       LEFT JOIN manufacturing_shifts s ON s.id = h.shift_id
       WHERE ${hwClauses.join(' AND ')}
       GROUP BY h.employee_id, pe.emp_id, pe.first_name, pe.last_name,
                COALESCE(h.department_id, pe.department_id), COALESCE(d.name, pe.department, ''),
                COALESCE(r.name, pe.designation, ''), h.operation_id, op.operation_code, op.name, op.uom,
                h.product_id, pr.name, h.production_order_id, h.shift_id, s.name, s.available_productive_minutes,
                h.event_timestamp::date
       ORDER BY h.event_timestamp::date ASC, h.employee_id ASC`,
      hwParams,
      'fetch_hardware_production_events'
    ),
    execDashboardQuery(
      db,
      `SELECT
         q.employee_id,
         pe.emp_id,
         pe.first_name,
         pe.last_name,
         pe.department_id,
         COALESCE(d.name, pe.department, '') AS department_name,
         COALESCE(r.name, pe.designation, '') AS role_name,
         q.operation_id,
         COALESCE(op.operation_code, 'OP-' || q.operation_id) AS operation_code,
         COALESCE(op.name, 'Operation #' || q.operation_id) AS operation_name,
         COALESCE(op.uom, 'Piece') AS uom,
         q.product_id,
         COALESCE(pr.name, '') AS product_name,
         q.production_order_id,
         q.inspected_at::date::text AS work_date,
         COALESCE(op.standard_time_minutes, 1) AS standard_time_minutes,
         SUM(COALESCE(q.submitted_qty, 0)) AS submitted_qty,
         SUM(COALESCE(q.first_pass_accepted_qty, 0)) AS first_pass_accepted_qty,
         SUM(COALESCE(q.rejected_qty, 0)) AS rejected_qty,
         SUM(COALESCE(q.rework_qty, 0)) AS rework_qty,
         SUM(COALESCE(q.accepted_after_rework_qty, 0)) AS accepted_after_rework_qty,
         SUM(COALESCE(q.pending_inspection_qty, 0)) AS pending_inspection_qty
       FROM operation_quality_inspections q
       INNER JOIN performance_employees pe ON pe.id = q.employee_id
       LEFT JOIN departments d ON d.id = pe.department_id
       LEFT JOIN roles r ON r.id = pe.role_id
       LEFT JOIN manufacturing_operations op ON op.id = q.operation_id
       LEFT JOIN products pr ON pr.id = q.product_id
       WHERE ${qcClauses.join(' AND ')}
       GROUP BY q.employee_id, pe.emp_id, pe.first_name, pe.last_name,
                pe.department_id, COALESCE(d.name, pe.department, ''),
                COALESCE(r.name, pe.designation, ''), q.operation_id, op.operation_code, op.name, op.uom,
                op.standard_time_minutes, q.product_id, pr.name, q.production_order_id, q.inspected_at::date
       ORDER BY q.inspected_at::date ASC, q.employee_id ASC`,
      qcParams,
      'fetch_quality_inspections'
    ),
    execDashboardQuery(
      db,
      `SELECT dt.employee_id, dt.operation_id, dt.start_at::date::text AS work_date,
              SUM(COALESCE(dt.duration_minutes, 0)) AS downtime_minutes
       FROM production_downtime_logs dt
       WHERE ${dtClauses.join(' AND ')}
       GROUP BY dt.employee_id, dt.operation_id, dt.start_at::date`,
      dtParams,
      'fetch_approved_downtime'
    ),
  ]);

  const dtMap = new Map<string, number>();
  for (const dt of dtRes.rows) {
    const k = `${String(dt.work_date).slice(0, 10)}:${Number(dt.employee_id || 0)}:${Number(dt.operation_id || 0)}`;
    dtMap.set(k, (dtMap.get(k) || 0) + Number(dt.downtime_minutes || 0));
  }

  const merged = new Map<string, AggregatedWorkRow>();

  for (const r of hwRes.rows) {
    const workDate = String(r.work_date || '').slice(0, 10);
    const key = `${workDate}:${Number(r.employee_id)}:${Number(r.operation_id)}:${Number(r.product_id || 0)}:${Number(r.production_order_id || 0)}`;
    const dtKey = `${workDate}:${Number(r.employee_id)}:${Number(r.operation_id)}`;
    const dtAnyOpKey = `${workDate}:${Number(r.employee_id)}:0`;
    merged.set(key, {
      employee_id: Number(r.employee_id),
      emp_id: String(r.emp_id || `EMP-${r.employee_id}`),
      first_name: String(r.first_name || ''),
      last_name: String(r.last_name || ''),
      department_id: r.department_id ? Number(r.department_id) : null,
      department_name: String(r.department_name || 'Unassigned'),
      role_name: String(r.role_name || ''),
      operation_id: Number(r.operation_id),
      operation_code: String(r.operation_code || `OP-${r.operation_id}`),
      operation_name: String(r.operation_name || `Operation #${r.operation_id}`),
      uom: String(r.uom || 'Piece'),
      product_id: r.product_id ? Number(r.product_id) : null,
      product_name: String(r.product_name || ''),
      production_order_id: r.production_order_id ? Number(r.production_order_id) : null,
      shift_id: r.shift_id ? Number(r.shift_id) : null,
      shift_name: String(r.shift_name || 'Default Shift'),
      work_date: workDate,
      standard_time_minutes: Math.max(0.01, Number(r.standard_time_minutes || 1)),
      available_productive_minutes: Math.max(1, Number(r.available_productive_minutes || defaultShiftMinutes)),
      approved_downtime_minutes: (dtMap.get(dtKey) || 0) + (dtMap.get(dtAnyOpKey) || 0),
      submitted_qty: Number(r.submitted_qty || 0),
      first_pass_accepted_qty: 0,
      rejected_qty: 0,
      rework_qty: 0,
      accepted_after_rework_qty: 0,
      pending_inspection_qty: 0,
    });
  }

  for (const q of qcRes.rows) {
    const workDate = String(q.work_date || '').slice(0, 10);
    const key = `${workDate}:${Number(q.employee_id)}:${Number(q.operation_id)}:${Number(q.product_id || 0)}:${Number(q.production_order_id || 0)}`;
    const existing = merged.get(key);
    if (existing) {
      existing.submitted_qty = Math.max(existing.submitted_qty, Number(q.submitted_qty || 0));
      existing.first_pass_accepted_qty += Number(q.first_pass_accepted_qty || 0);
      existing.rejected_qty += Number(q.rejected_qty || 0);
      existing.rework_qty += Number(q.rework_qty || 0);
      existing.accepted_after_rework_qty += Number(q.accepted_after_rework_qty || 0);
      existing.pending_inspection_qty += Number(q.pending_inspection_qty || 0);
    } else {
      const dtKey = `${workDate}:${Number(q.employee_id)}:${Number(q.operation_id)}`;
      const dtAnyOpKey = `${workDate}:${Number(q.employee_id)}:0`;
      merged.set(key, {
        employee_id: Number(q.employee_id),
        emp_id: String(q.emp_id || `EMP-${q.employee_id}`),
        first_name: String(q.first_name || ''),
        last_name: String(q.last_name || ''),
        department_id: q.department_id ? Number(q.department_id) : null,
        department_name: String(q.department_name || 'Unassigned'),
        role_name: String(q.role_name || ''),
        operation_id: Number(q.operation_id),
        operation_code: String(q.operation_code || `OP-${q.operation_id}`),
        operation_name: String(q.operation_name || `Operation #${q.operation_id}`),
        uom: String(q.uom || 'Piece'),
        product_id: q.product_id ? Number(q.product_id) : null,
        product_name: String(q.product_name || ''),
        production_order_id: q.production_order_id ? Number(q.production_order_id) : null,
        shift_id: null,
        shift_name: 'Default Shift',
        work_date: workDate,
        standard_time_minutes: Math.max(0.01, Number(q.standard_time_minutes || 1)),
        available_productive_minutes: Math.max(1, defaultShiftMinutes),
        approved_downtime_minutes: (dtMap.get(dtKey) || 0) + (dtMap.get(dtAnyOpKey) || 0),
        submitted_qty: Number(q.submitted_qty || 0),
        first_pass_accepted_qty: Number(q.first_pass_accepted_qty || 0),
        rejected_qty: Number(q.rejected_qty || 0),
        rework_qty: Number(q.rework_qty || 0),
        accepted_after_rework_qty: Number(q.accepted_after_rework_qty || 0),
        pending_inspection_qty: Number(q.pending_inspection_qty || 0),
      });
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => a.work_date.localeCompare(b.work_date) || a.employee_id - b.employee_id
  );
}

interface ComputedEmployeeAnalytics {
  employees: Array<ReturnType<typeof calculateFairEmployeeScore> & { department_id: number | null; role_name: string }>;
  dailyTrends: Array<{
    work_date: string;
    gross_productivity_pct: number;
    accepted_productivity_pct: number;
    first_pass_quality_pct: number | null;
    submitted_qty: number;
    accepted_qty: number;
    rejected_qty: number;
    rework_qty: number;
    expected_output: number;
  }>;
  operationRankings: Array<{
    operation_id: number;
    operation_code: string;
    operation_name: string;
    employees_count: number;
    submitted_qty: number;
    final_accepted_qty: number;
    rejected_qty: number;
    rework_qty: number;
    pending_inspection_qty: number;
    avg_productivity_pct: number;
    first_pass_quality_pct: number | null;
    expected_output: number;
  }>;
  totals: {
    active_employees: number;
    submitted_qty: number;
    final_accepted_qty: number;
    first_pass_accepted_qty: number;
    rejected_qty: number;
    rework_qty: number;
    pending_inspection_qty: number;
    expected_output: number;
    avg_productivity_pct: number;
    avg_quality_pct: number | null;
    avg_final_score: number;
  };
}

async function computeEmployeePerformanceAnalytics(
  db: DbPoolHandle,
  policy: ScoringPolicyConfig,
  startDate: string,
  endDate: string,
  scopedDepartmentId: number | null,
  scopedEmployeeId: number | null,
  filters: ParsedDashboardFilters,
  accessDepartmentName: string | null,
  defaultShiftMinutes = 480
): Promise<ComputedEmployeeAnalytics> {
  const rows = await fetchAggregatedWorkRows(
    db,
    startDate,
    endDate,
    scopedDepartmentId,
    scopedEmployeeId,
    filters,
    accessDepartmentName,
    defaultShiftMinutes
  );

  if (rows.length === 0) {
    return {
      employees: [],
      dailyTrends: [],
      operationRankings: [],
      totals: {
        active_employees: 0,
        submitted_qty: 0,
        final_accepted_qty: 0,
        first_pass_accepted_qty: 0,
        rejected_qty: 0,
        rework_qty: 0,
        pending_inspection_qty: 0,
        expected_output: 0,
        avg_productivity_pct: 0,
        avg_quality_pct: null,
        avg_final_score: 0,
      },
    };
  }

  const filteredRows = rows.filter((row) => {
    if (!filters.quality_status) return true;
    if (filters.quality_status === 'approved') {
      return row.first_pass_accepted_qty + row.accepted_after_rework_qty > 0;
    }
    if (filters.quality_status === 'rejected') return row.rejected_qty > 0;
    if (filters.quality_status === 'rework') return row.rework_qty > 0;
    if (filters.quality_status === 'pending') return row.pending_inspection_qty > 0;
    return true;
  });

  const empMap = new Map<
    number,
    {
      employee_id: number;
      emp_id: string;
      employee_name: string;
      department: string;
      department_id: number | null;
      role_name: string;
      segMap: Map<string, OperationWorkSegment>;
      dayMap: Map<string, { earnedMin: number; availMin: number; fpAcc: number; inspected: number; finalAcc: number }>;
    }
  >();

  const dailyAgg = new Map<
    string,
    {
      earnedGrossMin: number;
      earnedAccMin: number;
      availMin: number;
      submitted: number;
      fpAcc: number;
      finalAcc: number;
      rejected: number;
      rework: number;
      inspected: number;
      expected: number;
    }
  >();

  const opAgg = new Map<
    number,
    {
      operation_id: number;
      operation_code: string;
      operation_name: string;
      employeeIds: Set<number>;
      earnedPolicyMin: number;
      availMin: number;
      submitted: number;
      fpAcc: number;
      finalAcc: number;
      rejected: number;
      rework: number;
      pending: number;
      inspected: number;
      expected: number;
    }
  >();

  for (const row of filteredRows) {
    const empId = row.employee_id;
    const stdMin = Math.max(0.01, row.standard_time_minutes);
    const netAvailMin = Math.max(1, row.available_productive_minutes - row.approved_downtime_minutes);
    const submitted = row.submitted_qty;
    const fpAcc = row.first_pass_accepted_qty;
    const rejected = row.rejected_qty;
    const rework = row.rework_qty;
    const accAfterRework = row.accepted_after_rework_qty;
    const pending = row.pending_inspection_qty;
    const finalAcc = fpAcc + accAfterRework;
    const inspected = fpAcc + rejected + rework;
    const expectedOut = netAvailMin / stdMin;
    const workDate = row.work_date;

    if (!empMap.has(empId)) {
      empMap.set(empId, {
        employee_id: empId,
        emp_id: row.emp_id,
        employee_name: `${row.first_name} ${row.last_name}`.trim() || row.emp_id,
        department: row.department_name || 'Unassigned',
        department_id: row.department_id,
        role_name: row.role_name,
        segMap: new Map(),
        dayMap: new Map(),
      });
    }
    const empEntry = empMap.get(empId)!;
    const segKey = `${row.operation_id}:${row.product_id || 0}`;
    if (!empEntry.segMap.has(segKey)) {
      empEntry.segMap.set(segKey, {
        operation_id: row.operation_id,
        operation_code: row.operation_code,
        operation_name: row.operation_name,
        product_id: row.product_id,
        product_name: row.product_name || null,
        uom: row.uom,
        standard_time_minutes: stdMin,
        available_productive_minutes: 0,
        submitted_qty: 0,
        first_pass_accepted_qty: 0,
        rejected_qty: 0,
        rework_qty: 0,
        accepted_after_rework_qty: 0,
        pending_inspection_qty: 0,
      });
    }
    const seg = empEntry.segMap.get(segKey)!;
    seg.available_productive_minutes += netAvailMin;
    seg.submitted_qty += submitted;
    seg.first_pass_accepted_qty += fpAcc;
    seg.rejected_qty += rejected;
    seg.rework_qty += rework;
    seg.accepted_after_rework_qty += accAfterRework;
    seg.pending_inspection_qty += pending;

    const earnedForPolicy = (policy.productivity_metric_mode === 'gross_output' ? submitted : finalAcc) * stdMin;
    const dayBucket = empEntry.dayMap.get(workDate) || {
      earnedMin: 0,
      availMin: 0,
      fpAcc: 0,
      inspected: 0,
      finalAcc: 0,
    };
    dayBucket.earnedMin += earnedForPolicy;
    dayBucket.availMin += netAvailMin;
    dayBucket.fpAcc += fpAcc;
    dayBucket.inspected += inspected;
    dayBucket.finalAcc += finalAcc;
    empEntry.dayMap.set(workDate, dayBucket);

    const dAgg = dailyAgg.get(workDate) || {
      earnedGrossMin: 0,
      earnedAccMin: 0,
      availMin: 0,
      submitted: 0,
      fpAcc: 0,
      finalAcc: 0,
      rejected: 0,
      rework: 0,
      inspected: 0,
      expected: 0,
    };
    dAgg.earnedGrossMin += submitted * stdMin;
    dAgg.earnedAccMin += finalAcc * stdMin;
    dAgg.availMin += netAvailMin;
    dAgg.submitted += submitted;
    dAgg.fpAcc += fpAcc;
    dAgg.finalAcc += finalAcc;
    dAgg.rejected += rejected;
    dAgg.rework += rework;
    dAgg.inspected += inspected;
    dAgg.expected += expectedOut;
    dailyAgg.set(workDate, dAgg);

    const opId = row.operation_id;
    const oAgg = opAgg.get(opId) || {
      operation_id: opId,
      operation_code: row.operation_code,
      operation_name: row.operation_name,
      employeeIds: new Set<number>(),
      earnedPolicyMin: 0,
      availMin: 0,
      submitted: 0,
      fpAcc: 0,
      finalAcc: 0,
      rejected: 0,
      rework: 0,
      pending: 0,
      inspected: 0,
      expected: 0,
    };
    oAgg.employeeIds.add(empId);
    oAgg.earnedPolicyMin += earnedForPolicy;
    oAgg.availMin += netAvailMin;
    oAgg.submitted += submitted;
    oAgg.fpAcc += fpAcc;
    oAgg.finalAcc += finalAcc;
    oAgg.rejected += rejected;
    oAgg.rework += rework;
    oAgg.pending += pending;
    oAgg.inspected += inspected;
    oAgg.expected += expectedOut;
    opAgg.set(opId, oAgg);
  }

  const periodDays = Math.max(
    1,
    Math.round((new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86400000) + 1
  );
  const periodType: 'daily' | 'weekly' | 'monthly' | 'custom' =
    periodDays <= 1 ? 'daily' : periodDays <= 7 ? 'weekly' : periodDays <= 31 ? 'monthly' : 'custom';

  const employees: ComputedEmployeeAnalytics['employees'] = [];
  for (const emp of empMap.values()) {
    const dailySummaries: DailyDaySummary[] = Array.from(emp.dayMap.entries()).map(([work_date, d]) => ({
      work_date,
      productivity_pct: d.availMin > 0 ? round2((d.earnedMin / d.availMin) * 100) : 0,
      quality_pct: d.inspected > 0 ? round2((d.finalAcc / d.inspected) * 100) : null,
      eligible_working_day: d.earnedMin > 0 || d.inspected > 0,
    }));

    const score = calculateFairEmployeeScore({
      employee_id: emp.employee_id,
      emp_id: emp.emp_id,
      employee_name: emp.employee_name,
      department: emp.department,
      segments: Array.from(emp.segMap.values()),
      daily_summaries: dailySummaries,
      policy,
      period_type: periodType,
    });
    employees.push({
      ...score,
      department_id: emp.department_id,
      role_name: emp.role_name,
    });
  }

  employees.sort((a, b) => b.final_score - a.final_score || b.actual_productivity_pct - a.actual_productivity_pct);

  const dailyTrends = Array.from(dailyAgg.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([work_date, d]) => ({
      work_date,
      gross_productivity_pct: d.availMin > 0 ? round2((d.earnedGrossMin / d.availMin) * 100) : 0,
      accepted_productivity_pct: d.availMin > 0 ? round2((d.earnedAccMin / d.availMin) * 100) : 0,
      first_pass_quality_pct: d.inspected > 0 ? round2((d.fpAcc / d.inspected) * 100) : null,
      submitted_qty: round2(d.submitted),
      accepted_qty: round2(d.finalAcc),
      rejected_qty: round2(d.rejected),
      rework_qty: round2(d.rework),
      expected_output: round2(d.expected),
    }));

  const operationRankings = Array.from(opAgg.values())
    .map((o) => ({
      operation_id: o.operation_id,
      operation_code: o.operation_code,
      operation_name: o.operation_name,
      employees_count: o.employeeIds.size,
      submitted_qty: round2(o.submitted),
      final_accepted_qty: round2(o.finalAcc),
      rejected_qty: round2(o.rejected),
      rework_qty: round2(o.rework),
      pending_inspection_qty: round2(o.pending),
      avg_productivity_pct: o.availMin > 0 ? round2((o.earnedPolicyMin / o.availMin) * 100) : 0,
      first_pass_quality_pct: o.inspected > 0 ? round2((o.fpAcc / o.inspected) * 100) : null,
      expected_output: round2(o.expected),
    }))
    .sort((a, b) => b.avg_productivity_pct - a.avg_productivity_pct);

  const totalSubmitted = employees.reduce((s, e) => s + e.total_submitted_qty, 0);
  const totalFinalAcc = employees.reduce((s, e) => s + e.total_final_accepted_qty, 0);
  const totalFpAcc = employees.reduce((s, e) => s + e.total_first_pass_accepted_qty, 0);
  const totalRej = employees.reduce((s, e) => s + e.total_rejected_qty, 0);
  const totalRework = employees.reduce((s, e) => s + e.total_rework_qty, 0);
  const totalPending = employees.reduce((s, e) => s + e.total_pending_inspection_qty, 0);
  const totalExpected = employees.reduce((s, e) => s + e.total_expected_output, 0);
  const avgProd =
    employees.length > 0
      ? round2(employees.reduce((s, e) => s + e.actual_productivity_pct, 0) / employees.length)
      : 0;
  const totalInspected = totalFpAcc + totalRej + totalRework;
  const avgQual = totalInspected > 0 ? round2((totalFinalAcc / totalInspected) * 100) : null;
  const avgFinalScore =
    employees.length > 0 ? round2(employees.reduce((s, e) => s + e.final_score, 0) / employees.length) : 0;

  return {
    employees,
    dailyTrends,
    operationRankings,
    totals: {
      active_employees: employees.length,
      submitted_qty: round2(totalSubmitted),
      final_accepted_qty: round2(totalFinalAcc),
      first_pass_accepted_qty: round2(totalFpAcc),
      rejected_qty: round2(totalRej),
      rework_qty: round2(totalRework),
      pending_inspection_qty: round2(totalPending),
      expected_output: round2(totalExpected),
      avg_productivity_pct: avgProd,
      avg_quality_pct: avgQual,
      avg_final_score: avgFinalScore,
    },
  };
}

/**
 * Computes Product Readiness & Bottleneck-Constrained Forecasts from REAL PostgreSQL tables:
 *  - work_orders
 *  - product_operation_structures
 *  - wip_quantity_transactions
 *  - production_assembly_records
 *  - employee_operation_assignments (status = 'active')
 *  - hardware_production_events & operation_quality_inspections
 *  - manufacturing_calendar_settings
 */
async function computeOrdersReadinessAndForecast(
  db: DbPoolHandle,
  filters: ParsedDashboardFilters,
  calendar: CalendarSettings
): Promise<{
  readinessOrders: Array<ReturnType<typeof calculateProductionOrderReadiness>>;
  forecasts: Array<{
    production_order_id: number;
    order_number: string;
    product_id: number;
    product_name: string;
    forecast: ReturnType<typeof calculateForecastAndBottlenecks>;
  }>;
}> {
  const orderParams: any[] = [];
  const orderClauses: string[] = [`wo.status NOT IN ('cancelled', 'archived')`];
  if (filters.product_id) {
    orderParams.push(filters.product_id);
    orderClauses.push(`wo.product_id = $${orderParams.length}`);
  }
  if (filters.production_order_id) {
    orderParams.push(filters.production_order_id);
    orderClauses.push(`wo.id = $${orderParams.length}`);
  }

  const ordersRes = await execDashboardQuery(
    db,
    `SELECT wo.id,
            COALESCE(wo.wo_number, wo.work_order_number, 'WO-' || wo.id) AS order_number,
            wo.product_id,
            COALESCE(p.name, p.product_name, 'Product #' || wo.product_id) AS product_name,
            COALESCE(wo.planned_quantity, wo.planned_qty, 0) AS target_qty,
            wo.status,
            COALESCE(wo.planned_end_date, wo.scheduled_end_date) AS planned_end_date
     FROM work_orders wo
     LEFT JOIN products p ON p.id = wo.product_id
     WHERE ${orderClauses.join(' AND ')}
     ORDER BY wo.id DESC
     LIMIT 25`,
    orderParams,
    'compute_readiness_work_orders'
  );

  if (ordersRes.rows.length === 0) {
    return { readinessOrders: [], forecasts: [] };
  }

  const readinessOrders: Array<ReturnType<typeof calculateProductionOrderReadiness>> = [];
  const forecasts: Array<{
    production_order_id: number;
    order_number: string;
    product_id: number;
    product_name: string;
    forecast: ReturnType<typeof calculateForecastAndBottlenecks>;
  }> = [];

  for (const order of ordersRes.rows) {
    const productId = Number(order.product_id);
    const orderId = Number(order.id);
    const targetQty = Number(order.target_qty || 0);

    const [reqRes, wipTxRes, qcOrderRes, asmRes, assignRes, histHwRes, histQcRes] = await Promise.all([
      execDashboardQuery(
        db,
        `SELECT pos.operation_id,
                COALESCE(op.operation_code, 'OP-' || pos.operation_id) AS operation_code,
                COALESCE(op.name, 'Operation #' || pos.operation_id) AS operation_name,
                COALESCE(pos.component_name, op.name, 'Component') AS component_name,
                COALESCE(pos.required_qty_per_unit, 1) AS required_qty_per_unit,
                COALESCE(pos.standard_time_override_minutes, op.standard_time_minutes, 1) AS standard_time_minutes,
                COALESCE(pos.sequence_order, 1) AS sequence_order,
                COALESCE(pos.is_mandatory, TRUE) AS is_mandatory,
                COALESCE(pos.is_assembly_stage, FALSE) AS is_assembly_stage
         FROM product_operation_structures pos
         LEFT JOIN manufacturing_operations op ON op.id = pos.operation_id
         WHERE pos.product_id = $1 AND COALESCE(pos.is_active, TRUE) = TRUE
         ORDER BY pos.sequence_order ASC, pos.id ASC`,
        [productId],
        'compute_readiness_bom'
      ),
      execDashboardQuery(
        db,
        `SELECT operation_id, tx_type, SUM(COALESCE(quantity, 0)) AS total_qty
         FROM wip_quantity_transactions
         WHERE production_order_id = $1
         GROUP BY operation_id, tx_type`,
        [orderId],
        'compute_readiness_wip_tx'
      ),
      execDashboardQuery(
        db,
        `SELECT operation_id,
                SUM(COALESCE(pending_inspection_qty, 0)) AS pending_qty,
                SUM(COALESCE(rejected_qty, 0)) AS rejected_qty,
                SUM(COALESCE(rework_qty, 0)) AS rework_qty
         FROM operation_quality_inspections
         WHERE production_order_id = $1 AND inspection_scope = 'component'
         GROUP BY operation_id`,
        [orderId],
        'compute_readiness_order_qc'
      ),
      execDashboardQuery(
        db,
        `SELECT
           COALESCE(SUM(assembled_qty), 0) AS assembled_qty,
           COALESCE(SUM(final_approved_qty), 0) AS final_approved_qty,
           COALESCE(SUM(final_rejected_qty), 0) AS final_rejected_qty,
           COALESCE(SUM(rework_required_qty), 0) AS rework_required_qty
         FROM production_assembly_records
         WHERE production_order_id = $1`,
        [orderId],
        'compute_readiness_assembly'
      ),
      execDashboardQuery(
        db,
        `SELECT operation_id, COUNT(DISTINCT employee_id)::int AS assigned_count
         FROM employee_operation_assignments
         WHERE status = 'active'
           AND (product_id = $1 OR product_id IS NULL)
           AND (production_order_id = $2 OR production_order_id IS NULL)
         GROUP BY operation_id`,
        [productId, orderId],
        'compute_forecast_assignments'
      ),
      execDashboardQuery(
        db,
        `SELECT h.operation_id,
                SUM(COALESCE(h.quantity, 0)) AS sub_qty,
                SUM(COALESCE(h.quantity, 0) * COALESCE(h.standard_time_snapshot_minutes, op.standard_time_minutes, 1)) AS earned_min,
                COUNT(DISTINCT (h.employee_id::text || ':' || h.event_timestamp::date::text))::int AS emp_days
         FROM hardware_production_events h
         LEFT JOIN manufacturing_operations op ON op.id = h.operation_id
         WHERE h.product_id = $1 AND h.processing_status IN ('accepted', 'resolved_accepted')
         GROUP BY h.operation_id`,
        [productId],
        'compute_forecast_hist_hw'
      ),
      execDashboardQuery(
        db,
        `SELECT operation_id,
                SUM(COALESCE(first_pass_accepted_qty, 0) + COALESCE(accepted_after_rework_qty, 0)) AS acc_qty,
                SUM(COALESCE(first_pass_accepted_qty, 0) + COALESCE(rejected_qty, 0) + COALESCE(rework_qty, 0)) AS insp_qty
         FROM operation_quality_inspections
         WHERE product_id = $1 AND inspection_scope = 'component'
         GROUP BY operation_id`,
        [productId],
        'compute_forecast_hist_qc'
      ),
    ]);

    const requirements: ProductOperationRequirement[] = reqRes.rows.map((r: any) => ({
      operation_id: Number(r.operation_id),
      operation_code: String(r.operation_code),
      operation_name: String(r.operation_name),
      component_name: String(r.component_name),
      required_qty_per_unit: Number(r.required_qty_per_unit || 1),
      standard_time_minutes: Number(r.standard_time_minutes || 1),
      sequence_order: Number(r.sequence_order || 1),
      is_mandatory: r.is_mandatory !== false,
      is_assembly_stage: Boolean(r.is_assembly_stage),
    }));

    const wipMap = new Map<number, OperationWipSnapshot>();
    const ensureWip = (opId: number): OperationWipSnapshot => {
      if (!wipMap.has(opId)) {
        wipMap.set(opId, {
          operation_id: opId,
          completed_qty: 0,
          quality_approved_qty: 0,
          pending_inspection_qty: 0,
          rejected_qty: 0,
          rework_qty: 0,
          transferred_qty: 0,
          consumed_in_assembly_qty: 0,
        });
      }
      return wipMap.get(opId)!;
    };

    for (const tx of wipTxRes.rows) {
      if (!tx.operation_id) continue;
      const w = ensureWip(Number(tx.operation_id));
      const qty = Number(tx.total_qty || 0);
      const t = String(tx.tx_type || '');
      if (t === 'component_completed') w.completed_qty += qty;
      else if (t === 'component_qc_accepted' || t === 'component_rework_accepted') w.quality_approved_qty += qty;
      else if (t === 'component_qc_rejected') w.rejected_qty += qty;
      else if (t === 'component_rework_started') w.rework_qty += qty;
      else if (t === 'transferred_next') w.transferred_qty += qty;
      else if (t === 'consumed_in_assembly') w.consumed_in_assembly_qty += qty;
      else if (t === 'manual_correction') w.quality_approved_qty += qty;
    }

    for (const q of qcOrderRes.rows) {
      if (!q.operation_id) continue;
      const w = ensureWip(Number(q.operation_id));
      w.pending_inspection_qty = Math.max(w.pending_inspection_qty, Number(q.pending_qty || 0));
      w.rejected_qty = Math.max(w.rejected_qty, Number(q.rejected_qty || 0));
      w.rework_qty = Math.max(w.rework_qty, Number(q.rework_qty || 0));
    }

    const asmRow = asmRes.rows[0] || {};
    const readiness = calculateProductionOrderReadiness({
      production_order_id: orderId,
      order_number: String(order.order_number || `WO-${orderId}`),
      product_id: productId,
      product_name: String(order.product_name),
      target_qty: targetQty,
      requirements,
      wip_by_operation: wipMap,
      assembled_qty: Number(asmRow.assembled_qty || 0),
      final_approved_finished_qty: Number(asmRow.final_approved_qty || 0),
      final_rejected_qty: Number(asmRow.final_rejected_qty || 0),
      rework_required_qty: Number(asmRow.rework_required_qty || 0),
    });
    readinessOrders.push(readiness);

    const assignMap = new Map<number, number>();
    for (const a of assignRes.rows) {
      assignMap.set(Number(a.operation_id), Number(a.assigned_count || 0));
    }

    const histQcMap = new Map<number, number | null>();
    for (const hq of histQcRes.rows) {
      const insp = Number(hq.insp_qty || 0);
      const acc = Number(hq.acc_qty || 0);
      histQcMap.set(Number(hq.operation_id), insp > 0 ? Math.min(1, acc / insp) : null);
    }

    const histEffMap = new Map<number, number | null>();
    for (const hh of histHwRes.rows) {
      const empDays = Math.max(1, Number(hh.emp_days || 0));
      const avail = empDays * calendar.available_productive_minutes;
      const earned = Number(hh.earned_min || 0);
      histEffMap.set(Number(hh.operation_id), avail > 0 && earned > 0 ? earned / avail : null);
    }

    const stages: ForecastOperationInput[] = requirements.map((r) => {
      const w = wipMap.get(r.operation_id);
      const availWip = w ? Math.max(0, w.quality_approved_qty - w.consumed_in_assembly_qty) : 0;
      return {
        operation_id: r.operation_id,
        operation_code: r.operation_code,
        operation_name: r.operation_name,
        component_name: r.component_name,
        required_qty_per_unit: r.required_qty_per_unit,
        standard_time_minutes: r.standard_time_minutes,
        is_mandatory: r.is_mandatory,
        is_assembly_stage: r.is_assembly_stage,
        assigned_employees_count: assignMap.get(r.operation_id) || 0,
        shift_available_productive_minutes: calendar.available_productive_minutes,
        approved_downtime_minutes_per_shift: calendar.approved_downtime_minutes,
        historical_efficiency_ratio: histEffMap.get(r.operation_id) ?? null,
        historical_quality_yield_ratio: histQcMap.get(r.operation_id) ?? null,
        available_wip_qty: availWip,
        waiting_between_ops_qty: w?.pending_inspection_qty || 0,
      };
    });

    if (stages.length > 0) {
      const forecast = calculateForecastAndBottlenecks({
        target_qty: targetQty,
        already_finished_approved_qty: readiness.final_approved_finished_qty,
        working_days_per_week: calendar.working_days_per_week,
        working_days_per_month: calendar.working_days_per_month,
        stages,
      });
      forecasts.push({
        production_order_id: orderId,
        order_number: readiness.order_number,
        product_id: productId,
        product_name: readiness.product_name,
        forecast,
      });
    }
  }

  return { readinessOrders, forecasts };
}

/**
 * Synchronize real operational events into dashboard_notifications (Migration 005 columns).
 * Uses: notification_uid, notification_type, severity, title, message, target_permission,
 *       department_id, department_name, employee_id, operation_id, production_order_id, action_route.
 */
async function syncOperationalNotifications(db: DbPoolHandle): Promise<void> {
  const candidates: Array<{
    notification_uid: string;
    notification_type: string;
    severity: 'info' | 'warning' | 'critical';
    title: string;
    message: string;
    target_permission: string;
    department_id: number | null;
    department_name: string | null;
    employee_id: number | null;
    operation_id: number | null;
    production_order_id: number | null;
    action_route: string;
  }> = [];

  // 1. Pending quality inspections (real table: operation_quality_inspections)
  const pendingQcRes = await execDashboardQuery(
    db,
    `SELECT pe.department_id,
            COALESCE(d.name, pe.department, 'General') AS department_name,
            SUM(COALESCE(q.pending_inspection_qty, 0))::numeric AS pending_qty
     FROM operation_quality_inspections q
     INNER JOIN performance_employees pe ON pe.id = q.employee_id
     LEFT JOIN departments d ON d.id = pe.department_id
     WHERE COALESCE(q.pending_inspection_qty, 0) > 0
     GROUP BY pe.department_id, COALESCE(d.name, pe.department, 'General')
     HAVING SUM(COALESCE(q.pending_inspection_qty, 0)) > 0`,
    [],
    'sync_notif_pending_qc'
  );
  for (const row of pendingQcRes.rows) {
    const qty = round2(Number(row.pending_qty || 0));
    candidates.push({
      notification_uid: `pending_qc_dept_${row.department_id || 0}`,
      notification_type: 'pending_quality_inspection',
      severity: 'warning',
      title: `Pending Quality Inspection (${row.department_name})`,
      message: `${qty} unit(s) awaiting quality inspection in ${row.department_name}.`,
      target_permission: 'dashboard.quality_reports.view',
      department_id: row.department_id ? Number(row.department_id) : null,
      department_name: String(row.department_name || ''),
      employee_id: null,
      operation_id: null,
      production_order_id: null,
      action_route: '/workforce/operations-engine/quality',
    });
  }

  // 2. High rejection / rework alerts (> 10% defect rate on recent inspections)
  const highDefectRes = await execDashboardQuery(
    db,
    `SELECT q.operation_id,
            COALESCE(op.name, 'Operation #' || q.operation_id) AS operation_name,
            pe.department_id,
            COALESCE(d.name, pe.department, 'General') AS department_name,
            SUM(COALESCE(q.rejected_qty, 0) + COALESCE(q.rework_qty, 0)) AS defect_qty,
            SUM(COALESCE(q.first_pass_accepted_qty, 0) + COALESCE(q.rejected_qty, 0) + COALESCE(q.rework_qty, 0)) AS inspected_qty
     FROM operation_quality_inspections q
     INNER JOIN performance_employees pe ON pe.id = q.employee_id
     LEFT JOIN departments d ON d.id = pe.department_id
     LEFT JOIN manufacturing_operations op ON op.id = q.operation_id
     WHERE q.inspected_at >= NOW() - INTERVAL '7 days'
     GROUP BY q.operation_id, op.name, pe.department_id, COALESCE(d.name, pe.department, 'General')
     HAVING SUM(COALESCE(q.first_pass_accepted_qty, 0) + COALESCE(q.rejected_qty, 0) + COALESCE(q.rework_qty, 0)) > 0
        AND (SUM(COALESCE(q.rejected_qty, 0) + COALESCE(q.rework_qty, 0))::numeric /
             NULLIF(SUM(COALESCE(q.first_pass_accepted_qty, 0) + COALESCE(q.rejected_qty, 0) + COALESCE(q.rework_qty, 0)), 0)) > 0.10`,
    [],
    'sync_notif_high_defect'
  );
  for (const row of highDefectRes.rows) {
    const rate = round2((Number(row.defect_qty) / Number(row.inspected_qty)) * 100);
    candidates.push({
      notification_uid: `high_defect_op_${row.operation_id}_${row.department_id || 0}`,
      notification_type: 'high_rejection_alert',
      severity: 'critical',
      title: `High Defect Rate on ${row.operation_name}`,
      message: `${rate}% rejection/rework rate detected across ${round2(Number(row.inspected_qty))} inspected unit(s).`,
      target_permission: 'dashboard.quality_reports.view',
      department_id: row.department_id ? Number(row.department_id) : null,
      department_name: String(row.department_name || ''),
      employee_id: null,
      operation_id: Number(row.operation_id),
      production_order_id: null,
      action_route: '/workforce/operations-engine/quality',
    });
  }

  // 3. Pending reward approvals (real table: employee_reward_records, approval_status = 'pending_approval')
  const rewardRes = await execDashboardQuery(
    db,
    `SELECT COUNT(*)::int AS cnt FROM employee_reward_records WHERE approval_status = 'pending_approval'`,
    [],
    'sync_notif_pending_rewards'
  );
  const pendingRewards = Number(rewardRes.rows[0]?.cnt || 0);
  if (pendingRewards > 0) {
    candidates.push({
      notification_uid: `pending_reward_approvals`,
      notification_type: 'reward_approval_pending',
      severity: 'info',
      title: 'Reward Nominations Awaiting Approval',
      message: `${pendingRewards} employee reward nomination(s) pending management review.`,
      target_permission: 'dashboard.rewards.view',
      department_id: null,
      department_name: null,
      employee_id: null,
      operation_id: null,
      production_order_id: null,
      action_route: '/workforce/operations-engine/rewards',
    });
  }

  // 4. Work orders behind schedule (real table: work_orders, planned_end_date)
  const orderRes = await execDashboardQuery(
    db,
    `SELECT id,
            COALESCE(wo_number, work_order_number, 'WO-' || id) AS order_number,
            status,
            COALESCE(planned_end_date, scheduled_end_date) AS planned_end_date
     FROM work_orders
     WHERE status NOT IN ('completed', 'cancelled', 'archived')
       AND COALESCE(planned_end_date, scheduled_end_date) IS NOT NULL
       AND COALESCE(planned_end_date, scheduled_end_date) < CURRENT_DATE
     LIMIT 5`,
    [],
    'sync_notif_overdue_orders'
  );
  for (const ord of orderRes.rows) {
    candidates.push({
      notification_uid: `order_overdue_${ord.id}`,
      notification_type: 'production_order_behind_target',
      severity: 'critical',
      title: `Work Order ${ord.order_number} Behind Schedule`,
      message: `Work order ${ord.order_number} passed planned end date ${String(ord.planned_end_date).slice(0, 10)} (status: ${ord.status}).`,
      target_permission: 'dashboard.production_summary.view',
      department_id: null,
      department_name: null,
      employee_id: null,
      operation_id: null,
      production_order_id: Number(ord.id),
      action_route: '/workforce/operations-engine/readiness',
    });
  }

  for (const c of candidates) {
    await execDashboardQuery(
      db,
      `INSERT INTO dashboard_notifications
       (notification_uid, notification_type, severity, title, message, target_permission,
        department_id, department_name, employee_id, operation_id, production_order_id, action_route, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
       ON CONFLICT (notification_uid) DO UPDATE SET
         severity = EXCLUDED.severity,
         title = EXCLUDED.title,
         message = EXCLUDED.message,
         target_permission = EXCLUDED.target_permission,
         action_route = EXCLUDED.action_route`,
      [
        c.notification_uid,
        c.notification_type,
        c.severity,
        c.title,
        c.message,
        c.target_permission,
        c.department_id,
        c.department_name,
        c.employee_id,
        c.operation_id,
        c.production_order_id,
        c.action_route,
      ],
      'upsert_dashboard_notification'
    );
  }
}

function buildSimplePdfBuffer(title: string, subtitle: string, headers: string[], rows: string[][]): Buffer {
  const esc = (s: string) =>
    String(s || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const lines: string[] = [
    title,
    subtitle,
    '='.repeat(92),
    headers.join(' | '),
    '-'.repeat(92),
    ...rows.slice(0, 48).map((r) => r.join(' | ')),
  ];

  const textOps = lines
    .map((line, idx) => `BT /F1 ${idx === 0 ? 13 : idx === 1 ? 9 : 8} Tf 36 ${760 - idx * 14} Td (${esc(line.slice(0, 118))}) Tj ET`)
    .join('\n');

  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj',
    `5 0 obj << /Length ${Buffer.byteLength(textOps, 'utf8')} >> stream\n${textOps}\nendstream endobj`,
  ];

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(body, 'utf8');
}

function pctDelta(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return round2(((current - previous) / Math.abs(previous)) * 100);
}

export function createDashboardRouter(deps: DashboardRouterDeps) {
  const router = express.Router();
  const resolveDb = async (): Promise<DbPoolHandle> => (deps.dbProvider ? deps.dbProvider() : getDb());

  router.use(deps.authenticateToken);
  router.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const access = resolveDashboardAccess(req);
    if (!access.hasActiveRole) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: No active role assigned. Contact your administrator.',
      });
    }
    return next();
  });

  // =========================================================================
  // 1. GET /api/dashboard/config
  // =========================================================================
  router.get('/config', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      const hasDashboardAccess =
        access.isSuperAdmin ||
        hasAnyPerm(access.permissions, [
          'dashboard.view',
          'menu.dashboard',
          'dashboard.employee_summary.view',
          'dashboard.production_summary.view',
          'dashboard.employee_performance.view',
          'dashboard.quality_reports.view',
          'dashboard.product_readiness.view',
          'dashboard.production_forecast.view',
          'dashboard.rewards.view',
          'dashboard.notifications.view',
          'dashboard.recent_activity.view',
        ]);
      if (!hasDashboardAccess) {
        return res.status(403).json({ success: false, message: 'Forbidden: Missing dashboard access permission.' });
      }
      const db = await resolveDb();

      const widgetAccess = {
        employee_summary: hasAnyPerm(access.permissions, [
          'dashboard.employee_summary.view',
          'performance.view',
          'operations.performance.view',
        ]),
        production_summary: hasAnyPerm(access.permissions, [
          'dashboard.production_summary.view',
          'production.view',
          'operations.readiness.view',
        ]),
        employee_performance: hasAnyPerm(access.permissions, [
          'dashboard.employee_performance.view',
          'reports.employee_performance.view',
          'operations.performance.view',
          'performance.view',
        ]),
        production_analytics: hasAnyPerm(access.permissions, [
          'dashboard.production_summary.view',
          'reports.production.view',
          'production.view',
        ]),
        quality_reports: hasAnyPerm(access.permissions, [
          'dashboard.quality_reports.view',
          'reports.quality.view',
          'operations.quality.view',
          'operations.quality.inspect',
          'operations.quality.approve',
        ]),
        product_readiness: hasAnyPerm(access.permissions, [
          'dashboard.product_readiness.view',
          'operations.readiness.view',
          'readiness.view',
        ]),
        production_forecast: hasAnyPerm(access.permissions, [
          'dashboard.production_forecast.view',
          'reports.forecast.view',
          'operations.forecasts.view',
          'operations.forecasting.view',
        ]),
        rewards: hasAnyPerm(access.permissions, [
          'dashboard.rewards.view',
          'operations.rewards.view',
          'operations.rewards.manage',
          'operations.rewards.approve',
        ]),
        notifications: hasAnyPerm(access.permissions, ['dashboard.notifications.view', 'dashboard.view']),
        recent_activity: hasAnyPerm(access.permissions, ['dashboard.recent_activity.view', 'dashboard.view']),
        export_excel: hasAnyPerm(access.permissions, ['reports.export.excel', 'operations.reports.export']),
        export_pdf: hasAnyPerm(access.permissions, ['reports.export.pdf', 'operations.reports.export']),
      };

      const scopeCheck = await resolveScopeEntities(db, access, parseDashboardFilters(req));

      const deptSql = scopeCheck.scopedDepartmentId
        ? `SELECT id, code, name FROM departments WHERE id = $1 AND COALESCE(is_active, TRUE) = TRUE ORDER BY name ASC`
        : `SELECT id, code, name FROM departments WHERE COALESCE(is_active, TRUE) = TRUE ORDER BY name ASC`;
      const deptParams = scopeCheck.scopedDepartmentId ? [scopeCheck.scopedDepartmentId] : [];

      const empSql =
        access.scope === 'self'
          ? `SELECT id, emp_id, first_name, last_name, department_id, department FROM performance_employees WHERE id = $1 AND is_active = TRUE ORDER BY first_name ASC`
          : scopeCheck.scopedDepartmentId
          ? `SELECT id, emp_id, first_name, last_name, department_id, department FROM performance_employees WHERE department_id = $1 AND is_active = TRUE ORDER BY first_name ASC`
          : `SELECT id, emp_id, first_name, last_name, department_id, department FROM performance_employees WHERE is_active = TRUE ORDER BY first_name ASC LIMIT 500`;
      const empParams =
        access.scope === 'self'
          ? [scopeCheck.scopedEmployeeId ?? -1]
          : scopeCheck.scopedDepartmentId
          ? [scopeCheck.scopedDepartmentId]
          : [];

      const [deptsRes, empsRes, opsRes, prodsRes, ordersRes, shiftsRes] = await Promise.all([
        execDashboardQuery(db, deptSql, deptParams, 'config_departments'),
        execDashboardQuery(db, empSql, empParams, 'config_employees'),
        execDashboardQuery(
          db,
          `SELECT id, operation_code, name AS operation_name FROM manufacturing_operations WHERE status = 'active' ORDER BY name ASC`,
          [],
          'config_operations'
        ),
        execDashboardQuery(db, `SELECT id, sku, name FROM products ORDER BY name ASC`, [], 'config_products'),
        execDashboardQuery(
          db,
          `SELECT id, COALESCE(wo_number, work_order_number, 'WO-' || id) AS order_number, product_id, status
           FROM work_orders
           WHERE status NOT IN ('cancelled', 'archived')
           ORDER BY id DESC
           LIMIT 100`,
          [],
          'config_work_orders'
        ),
        execDashboardQuery(
          db,
          `SELECT id, shift_code, name AS shift_name FROM manufacturing_shifts WHERE COALESCE(is_active, TRUE) = TRUE ORDER BY id ASC`,
          [],
          'config_shifts'
        ),
      ]);

      // Sidebar menu is the single navigation surface; no duplicate quick-action module cards on Dashboard.
      const quickActions: Array<{
        id: string;
        label: string;
        description: string;
        route: string;
        category: string;
        icon: string;
      }> = [];

      res.json({
        success: true,
        data: {
          scope: access.scope,
          department: access.department,
          role: access.role,
          widget_access: widgetAccess,
          quick_actions: quickActions,
          filter_options: {
            date_presets: VALID_DATE_PRESETS,
            departments: deptsRes.rows.map((d: any) => ({ id: Number(d.id), code: d.code || '', name: d.name })),
            employees: empsRes.rows.map((e: any) => ({
              id: Number(e.id),
              emp_id: e.emp_id,
              name: `${e.first_name || ''} ${e.last_name || ''}`.trim() || e.emp_id,
              department_id: e.department_id ? Number(e.department_id) : null,
              department: e.department || '',
            })),
            operations: opsRes.rows.map((o: any) => ({
              id: Number(o.id),
              code: o.operation_code,
              name: o.operation_name,
            })),
            products: prodsRes.rows.map((p: any) => ({ id: Number(p.id), sku: p.sku || '', name: p.name })),
            production_orders: ordersRes.rows.map((o: any) => ({
              id: Number(o.id),
              order_number: o.order_number,
              product_id: Number(o.product_id),
              status: o.status,
            })),
            shifts: shiftsRes.rows.map((s: any) => ({ id: Number(s.id), code: s.shift_code, name: s.shift_name })),
            quality_statuses: ['approved', 'rejected', 'rework', 'pending'],
          },
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load dashboard configuration');
    }
  });

  // =========================================================================
  // 2. GET /api/dashboard/summary
  // =========================================================================
  router.get('/summary', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      const canSeeAny = hasAnyPerm(access.permissions, [
        'dashboard.view',
        'dashboard.employee_summary.view',
        'dashboard.production_summary.view',
        'dashboard.product_readiness.view',
        'dashboard.production_forecast.view',
      ]);
      if (!canSeeAny) {
        return res.status(403).json({ success: false, message: 'Forbidden: Missing dashboard summary permission.' });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, filters);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const [policy, calendar] = await Promise.all([
        loadActiveScoringPolicy(db),
        loadCalendarSettings(db),
      ]);

      const canEmployeeSummary = hasAnyPerm(access.permissions, [
        'dashboard.employee_summary.view',
        'performance.view',
        'operations.performance.view',
      ]);
      const canProductionSummary = hasAnyPerm(access.permissions, [
        'dashboard.production_summary.view',
        'production.view',
        'operations.readiness.view',
      ]);
      const canReadiness = hasAnyPerm(access.permissions, [
        'dashboard.product_readiness.view',
        'operations.readiness.view',
        'readiness.view',
      ]);
      const canForecast = hasAnyPerm(access.permissions, [
        'dashboard.production_forecast.view',
        'reports.forecast.view',
        'operations.forecasts.view',
        'operations.forecasting.view',
      ]);

      const sections: Record<string, any> = {};

      if (canEmployeeSummary || canProductionSummary) {
        const [currentAnalytics, prevAnalytics] = await Promise.all([
          computeEmployeePerformanceAnalytics(
            db,
            policy,
            filters.dateRange.startDate,
            filters.dateRange.endDate,
            scopeCheck.scopedDepartmentId,
            scopeCheck.scopedEmployeeId,
            filters,
            access.department,
            calendar.available_productive_minutes
          ),
          computeEmployeePerformanceAnalytics(
            db,
            policy,
            filters.dateRange.prevStartDate,
            filters.dateRange.prevEndDate,
            scopeCheck.scopedDepartmentId,
            scopeCheck.scopedEmployeeId,
            filters,
            access.department,
            calendar.available_productive_minutes
          ),
        ]);

        if (canEmployeeSummary) {
          const activeRosterSql =
            access.scope === 'self'
              ? `SELECT COUNT(*)::int AS cnt FROM performance_employees WHERE id = $1 AND is_active = TRUE`
              : scopeCheck.scopedDepartmentId
              ? `SELECT COUNT(*)::int AS cnt FROM performance_employees WHERE department_id = $1 AND is_active = TRUE`
              : `SELECT COUNT(*)::int AS cnt FROM performance_employees WHERE is_active = TRUE`;
          const activeRosterParams =
            access.scope === 'self'
              ? [scopeCheck.scopedEmployeeId ?? -1]
              : scopeCheck.scopedDepartmentId
              ? [scopeCheck.scopedDepartmentId]
              : [];
          const rosterRes = await execDashboardQuery(db, activeRosterSql, activeRosterParams, 'summary_active_roster');
          const totalActiveEmployees = Number(rosterRes.rows[0]?.cnt || 0);

          const topPerformer = currentAnalytics.employees[0] || null;
          const belowTargetCount = currentAnalytics.employees.filter((e) => e.actual_productivity_pct < 85).length;

          sections.employee_kpis = {
            period_label: filters.dateRange.label,
            productivity_metric_mode: policy.productivity_metric_mode,
            active_employees: totalActiveEmployees,
            evaluated_employees: currentAnalytics.employees.length,
            avg_productivity_pct: currentAnalytics.totals.avg_productivity_pct,
            avg_productivity_delta_pct: pctDelta(
              currentAnalytics.totals.avg_productivity_pct,
              prevAnalytics.totals.avg_productivity_pct
            ),
            avg_quality_pct: currentAnalytics.totals.avg_quality_pct,
            avg_quality_delta_pct:
              currentAnalytics.totals.avg_quality_pct !== null && prevAnalytics.totals.avg_quality_pct !== null
                ? pctDelta(currentAnalytics.totals.avg_quality_pct, prevAnalytics.totals.avg_quality_pct)
                : null,
            avg_final_score: currentAnalytics.totals.avg_final_score,
            top_performer:
              hasAnyPerm(access.permissions, [
                'operations.performance.view',
                'reports.employee_performance.view',
                'performance.view',
                'dashboard.employee_performance.view',
              ]) && topPerformer
                ? {
                    employee_id: topPerformer.employee_id,
                    emp_id: topPerformer.emp_id,
                    employee_name: topPerformer.employee_name,
                    department: topPerformer.department,
                    final_score: topPerformer.final_score,
                    productivity_pct: topPerformer.actual_productivity_pct,
                  }
                : null,
            below_target_count: belowTargetCount,
            drilldown_route: hasAnyPerm(access.permissions, [
              'operations.performance.view',
              'reports.employee_performance.view',
              'performance.view',
              'dashboard.employee_performance.view',
            ])
              ? '/workforce/operations-engine'
              : null,
          };
        }

        if (canProductionSummary) {
          const activeOrdersRes = await execDashboardQuery(
            db,
            `SELECT COUNT(*)::int AS cnt FROM work_orders WHERE status NOT IN ('completed', 'cancelled', 'archived')`,
            [],
            'summary_active_work_orders'
          );
          const t = currentAnalytics.totals;
          const pt = prevAnalytics.totals;
          const totalInspected = t.first_pass_accepted_qty + t.rejected_qty + t.rework_qty;
          const rejectionRatePct = totalInspected > 0 ? round2((t.rejected_qty / totalInspected) * 100) : null;
          const prevInspected = pt.first_pass_accepted_qty + pt.rejected_qty + pt.rework_qty;
          const prevRejectionRate = prevInspected > 0 ? round2((pt.rejected_qty / prevInspected) * 100) : null;

          sections.production_kpis = {
            period_label: filters.dateRange.label,
            active_production_orders: Number(activeOrdersRes.rows[0]?.cnt || 0),
            submitted_output_qty: t.submitted_qty,
            submitted_output_delta_pct: pctDelta(t.submitted_qty, pt.submitted_qty),
            accepted_output_qty: t.final_accepted_qty,
            accepted_output_delta_pct: pctDelta(t.final_accepted_qty, pt.final_accepted_qty),
            pending_quality_inspection_qty: t.pending_inspection_qty,
            rejected_qty: t.rejected_qty,
            rejection_rate_pct: rejectionRatePct,
            rejection_rate_delta_pct:
              rejectionRatePct !== null && prevRejectionRate !== null
                ? pctDelta(rejectionRatePct, prevRejectionRate)
                : null,
            rework_qty: t.rework_qty,
            drilldown_route: hasAnyPerm(access.permissions, [
              'operations.quality.view',
              'operations.quality.inspect',
              'operations.quality.approve',
              'dashboard.quality_reports.view',
            ])
              ? '/workforce/operations-engine/quality'
              : null,
          };
        }
      }

      if (canReadiness || canForecast) {
        const { readinessOrders, forecasts } = await computeOrdersReadinessAndForecast(db, filters, calendar);
        if (canReadiness) {
          const totalTarget = readinessOrders.reduce((s, o) => s + o.target_qty, 0);
          const totalReadySets = readinessOrders.reduce((s, o) => s + o.potential_assembly_ready_qty, 0);
          const totalAssembled = readinessOrders.reduce((s, o) => s + o.assembled_qty, 0);
          const totalAwaitingFinal = readinessOrders.reduce((s, o) => s + o.awaiting_final_inspection_qty, 0);
          const totalApprovedFinished = readinessOrders.reduce((s, o) => s + o.final_approved_finished_qty, 0);
          const readinessPct = totalTarget > 0 ? round2(Math.min(100, (totalApprovedFinished / totalTarget) * 100)) : 0;

          sections.finished_product_kpis = {
            period_label: filters.dateRange.label,
            orders_tracked: readinessOrders.length,
            target_finished_qty: round2(totalTarget),
            assembly_ready_sets_qty: round2(totalReadySets),
            assembled_qty: round2(totalAssembled),
            awaiting_final_inspection_qty: round2(totalAwaitingFinal),
            final_approved_finished_qty: round2(totalApprovedFinished),
            finished_product_readiness_pct: readinessPct,
            drilldown_route: '/workforce/operations-engine/readiness',
          };
        }

        if (canForecast) {
          const dailyEst = forecasts.reduce((s, f) => s + f.forecast.expected_daily_finished_toys, 0);
          const weeklyEst = forecasts.reduce((s, f) => s + f.forecast.expected_weekly_finished_toys, 0);
          const monthlyEst = forecasts.reduce((s, f) => s + f.forecast.expected_monthly_finished_toys, 0);
          const bottlenecks = forecasts
            .map((f) => f.forecast.bottleneck_operation)
            .filter((b): b is string => Boolean(b));
          const additionalStaff = forecasts.reduce((s, f) => s + f.forecast.additional_employee_capacity_required, 0);
          const basis = forecasts.some((f) => f.forecast.basis === 'historical_and_standards')
            ? 'historical_and_standards'
            : 'standards_only_insufficient_history';

          sections.forecast_kpis = {
            is_estimate: true,
            basis,
            period_label: filters.dateRange.label,
            expected_daily_finished_qty: dailyEst,
            expected_weekly_finished_qty: weeklyEst,
            expected_monthly_finished_qty: monthlyEst,
            primary_bottleneck: bottlenecks[0] || null,
            bottleneck_count: bottlenecks.length,
            additional_staff_recommended: additionalStaff,
            drilldown_route: '/workforce/operations-engine/forecasting',
          };
        }
      }

      res.json({
        success: true,
        data: {
          scope: access.scope,
          period: filters.dateRange,
          ...sections,
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load dashboard summary metrics');
    }
  });

  // =========================================================================
  // 3. GET /api/dashboard/employee-performance
  // =========================================================================
  router.get('/employee-performance', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (
        !hasAnyPerm(access.permissions, [
          'dashboard.employee_performance.view',
          'reports.employee_performance.view',
          'operations.performance.view',
          'performance.view',
        ])
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view employee performance analytics.',
        });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, filters);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const [policy, calendar] = await Promise.all([
        loadActiveScoringPolicy(db),
        loadCalendarSettings(db),
      ]);
      const analytics = await computeEmployeePerformanceAnalytics(
        db,
        policy,
        filters.dateRange.startDate,
        filters.dateRange.endDate,
        scopeCheck.scopedDepartmentId,
        scopeCheck.scopedEmployeeId,
        filters,
        access.department,
        calendar.available_productive_minutes
      );

      const rewardCategory = String(req.query.reward_category || 'overall_best_employee').toLowerCase();
      const ranked = [...analytics.employees];
      if (rewardCategory === 'best_quality_performer') {
        ranked.sort((a, b) => b.effective_quality_score - a.effective_quality_score || b.final_score - a.final_score);
      } else if (rewardCategory === 'most_consistent_employee') {
        ranked.sort((a, b) => b.consistency_pct - a.consistency_pct || b.final_score - a.final_score);
      } else if (rewardCategory === 'best_performer_operation') {
        ranked.sort((a, b) => b.actual_productivity_pct - a.actual_productivity_pct || b.effective_quality_score - a.effective_quality_score);
      } else {
        ranked.sort((a, b) => b.final_score - a.final_score || b.actual_productivity_pct - a.actual_productivity_pct);
      }

      const total = ranked.length;
      const offset = (filters.page - 1) * filters.limit;
      const pagedLeaderboard = ranked.slice(offset, offset + filters.limit).map((emp, idx) => ({
        rank: offset + idx + 1,
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        department: emp.department,
        role_name: emp.role_name,
        operations: emp.segments.map((s) => s.operation_name),
        standard_time_productivity_pct: emp.actual_productivity_pct,
        gross_productivity_pct: emp.gross_productivity_pct,
        accepted_productivity_pct: emp.accepted_productivity_pct,
        productivity_metric_mode: policy.productivity_metric_mode,
        first_pass_quality_pct: emp.first_pass_quality_pct,
        final_acceptance_pct: emp.final_acceptance_pct,
        consistency_pct: emp.consistency_pct,
        final_score: emp.final_score,
        scoring_band: emp.scoring_band,
        submitted_qty: emp.total_submitted_qty,
        accepted_qty: emp.total_final_accepted_qty,
        expected_output: emp.total_expected_output,
        rejected_qty: emp.total_rejected_qty,
        rework_qty: emp.total_rework_qty,
        is_provisional: emp.is_provisional,
        provisional_reasons: emp.provisional_reasons,
        time_basis_label: emp.time_basis_label,
        reward_eligible: emp.reward_eligible,
        eligibility_reasons: emp.eligibility_reasons,
      }));

      res.json({
        success: true,
        data: {
          scope: access.scope,
          period: filters.dateRange,
          fair_comparison_basis: 'standard_time_normalized_productivity_pct',
          scoring_policy: {
            policy_name: policy.policy_name,
            version_number: policy.version_number ?? 1,
            productivity_metric_mode: policy.productivity_metric_mode,
            quality_metric_mode: policy.quality_metric_mode,
            productivity_weight: policy.productivity_weight,
            quality_weight: policy.quality_weight,
            consistency_weight: policy.consistency_weight,
            max_productivity_score_cap: policy.max_productivity_score_cap,
            min_reward_quality_pct: policy.min_reward_quality_pct,
          },
          totals: analytics.totals,
          charts: {
            productivity_comparison: ranked.slice(0, 15).map((e) => ({
              employee_id: e.employee_id,
              emp_id: e.emp_id,
              employee_name: e.employee_name,
              department: e.department,
              productivity_pct: e.actual_productivity_pct,
              quality_pct: e.effective_quality_score,
              final_score: e.final_score,
              target_pct: 100,
            })),
            productivity_trend: analytics.dailyTrends,
            operation_wise_ranking: analytics.operationRankings,
            productivity_vs_quality: ranked.slice(0, 25).map((e) => ({
              employee_id: e.employee_id,
              employee_name: e.employee_name,
              productivity_pct: e.actual_productivity_pct,
              quality_pct: e.effective_quality_score,
              final_score: e.final_score,
            })),
            target_vs_actual: ranked.slice(0, 15).map((e) => ({
              employee_id: e.employee_id,
              employee_name: e.employee_name,
              expected_output: e.total_expected_output,
              actual_accepted: e.total_final_accepted_qty,
              actual_submitted: e.total_submitted_qty,
            })),
          },
          leaderboard: pagedLeaderboard,
          reward_categories: REWARD_CATEGORIES,
          pagination: {
            page: filters.page,
            limit: filters.limit,
            total,
            total_pages: Math.max(1, Math.ceil(total / filters.limit)),
          },
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load employee performance analytics');
    }
  });

  // =========================================================================
  // 4. GET /api/dashboard/production
  // =========================================================================
  router.get('/production', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (
        !hasAnyPerm(access.permissions, [
          'dashboard.production_summary.view',
          'reports.production.view',
          'production.view',
          'operations.readiness.view',
        ])
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view production analytics.',
        });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, filters);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const calendar = await loadCalendarSettings(db);
      const [rows, orderProgressRes] = await Promise.all([
        fetchAggregatedWorkRows(
          db,
          filters.dateRange.startDate,
          filters.dateRange.endDate,
          scopeCheck.scopedDepartmentId,
          scopeCheck.scopedEmployeeId,
          filters,
          access.department,
          calendar.available_productive_minutes
        ),
        execDashboardQuery(
          db,
          `SELECT wo.id,
                  COALESCE(wo.wo_number, wo.work_order_number, 'WO-' || wo.id) AS order_number,
                  COALESCE(p.name, p.product_name, 'Product #' || wo.product_id) AS product_name,
                  COALESCE(wo.planned_quantity, wo.planned_qty, 0) AS target_qty,
                  wo.status,
                  COALESCE((SELECT SUM(final_approved_qty) FROM production_assembly_records f WHERE f.production_order_id = wo.id), 0) AS completed_qty
           FROM work_orders wo
           LEFT JOIN products p ON p.id = wo.product_id
           WHERE wo.status NOT IN ('cancelled', 'archived')
           ORDER BY wo.id DESC
           LIMIT 15`,
          [],
          'production_order_progress'
        ),
      ]);

      const dailyMap = new Map<string, { submitted: number; accepted: number; rejected: number; rework: number; pending: number }>();
      const prodMap = new Map<number, { product_id: number; product_name: string; submitted: number; accepted: number; rejected: number; rework: number }>();
      const opMap = new Map<number, { operation_id: number; operation_code: string; operation_name: string; emps: Set<number>; target: number; submitted: number; approved: number; rejected: number; pending: number; rework: number }>();
      const shiftMap = new Map<number, { shift_id: number; shift_name: string; submitted: number; accepted: number; rejected: number }>();

      for (const r of rows) {
        const accepted = r.first_pass_accepted_qty + r.accepted_after_rework_qty;
        const netAvail = Math.max(1, r.available_productive_minutes - r.approved_downtime_minutes);
        const target = r.standard_time_minutes > 0 ? netAvail / r.standard_time_minutes : 0;

        const d = dailyMap.get(r.work_date) || { submitted: 0, accepted: 0, rejected: 0, rework: 0, pending: 0 };
        d.submitted += r.submitted_qty;
        d.accepted += accepted;
        d.rejected += r.rejected_qty;
        d.rework += r.rework_qty;
        d.pending += r.pending_inspection_qty;
        dailyMap.set(r.work_date, d);

        const pId = r.product_id || 0;
        const pr = prodMap.get(pId) || {
          product_id: pId,
          product_name: r.product_name || 'Unassigned Product',
          submitted: 0,
          accepted: 0,
          rejected: 0,
          rework: 0,
        };
        pr.submitted += r.submitted_qty;
        pr.accepted += accepted;
        pr.rejected += r.rejected_qty;
        pr.rework += r.rework_qty;
        prodMap.set(pId, pr);

        const op = opMap.get(r.operation_id) || {
          operation_id: r.operation_id,
          operation_code: r.operation_code,
          operation_name: r.operation_name,
          emps: new Set<number>(),
          target: 0,
          submitted: 0,
          approved: 0,
          rejected: 0,
          pending: 0,
          rework: 0,
        };
        op.emps.add(r.employee_id);
        op.target += target;
        op.submitted += r.submitted_qty;
        op.approved += accepted;
        op.rejected += r.rejected_qty;
        op.pending += r.pending_inspection_qty;
        op.rework += r.rework_qty;
        opMap.set(r.operation_id, op);

        const sId = r.shift_id || 0;
        const sh = shiftMap.get(sId) || {
          shift_id: sId,
          shift_name: r.shift_name || 'Default Shift',
          submitted: 0,
          accepted: 0,
          rejected: 0,
        };
        sh.submitted += r.submitted_qty;
        sh.accepted += accepted;
        sh.rejected += r.rejected_qty;
        shiftMap.set(sId, sh);
      }

      res.json({
        success: true,
        data: {
          scope: access.scope,
          period: filters.dateRange,
          daily_trend: Array.from(dailyMap.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([work_date, d]) => ({
              work_date,
              submitted_qty: round2(d.submitted),
              accepted_qty: round2(d.accepted),
              rejected_qty: round2(d.rejected),
              rework_qty: round2(d.rework),
              pending_qty: round2(d.pending),
            })),
          product_wise: Array.from(prodMap.values())
            .sort((a, b) => b.accepted - a.accepted)
            .map((p) => ({
              product_id: p.product_id,
              product_name: p.product_name,
              submitted_qty: round2(p.submitted),
              accepted_qty: round2(p.accepted),
              rejected_qty: round2(p.rejected),
              rework_qty: round2(p.rework),
            })),
          operation_wise: Array.from(opMap.values())
            .sort((a, b) => a.operation_id - b.operation_id)
            .map((o) => ({
              operation_id: o.operation_id,
              operation_code: o.operation_code,
              operation_name: o.operation_name,
              assigned_employees: o.emps.size,
              target_qty: round2(o.target),
              submitted_qty: round2(o.submitted),
              approved_qty: round2(o.approved),
              rejected_qty: round2(o.rejected),
              pending_qty: round2(o.pending),
              rework_qty: round2(o.rework),
              completion_pct: o.target > 0 ? round2(Math.min(100, (o.approved / o.target) * 100)) : 0,
            })),
          shift_wise: Array.from(shiftMap.values())
            .sort((a, b) => b.accepted - a.accepted)
            .map((s) => ({
              shift_id: s.shift_id,
              shift_name: s.shift_name,
              submitted_qty: round2(s.submitted),
              accepted_qty: round2(s.accepted),
              rejected_qty: round2(s.rejected),
            })),
          order_progress: orderProgressRes.rows.map((o: any) => {
            const target = Number(o.target_qty || 0);
            const completed = Number(o.completed_qty || 0);
            return {
              id: Number(o.id),
              order_number: String(o.order_number),
              product_name: String(o.product_name),
              target_qty: round2(target),
              completed_qty: round2(completed),
              progress_pct: target > 0 ? round2(Math.min(100, (completed / target) * 100)) : 0,
              status: o.status,
            };
          }),
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load production analytics');
    }
  });

  // =========================================================================
  // 5. GET /api/dashboard/quality
  // =========================================================================
  router.get('/quality', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (
        !hasAnyPerm(access.permissions, [
          'dashboard.quality_reports.view',
          'reports.quality.view',
          'operations.quality.view',
          'operations.quality.inspect',
          'operations.quality.approve',
        ])
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view quality analytics.',
        });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, filters);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const calendar = await loadCalendarSettings(db);
      const rows = await fetchAggregatedWorkRows(
        db,
        filters.dateRange.startDate,
        filters.dateRange.endDate,
        scopeCheck.scopedDepartmentId,
        scopeCheck.scopedEmployeeId,
        filters,
        access.department,
        calendar.available_productive_minutes
      );

      let totalSub = 0;
      let totalFp = 0;
      let totalRej = 0;
      let totalRw = 0;
      let totalAar = 0;
      let totalPending = 0;

      const opMap = new Map<number, { operation_id: number; operation_name: string; fp: number; rej: number; rw: number; aar: number }>();
      const empMap = new Map<number, { employee_id: number; emp_id: string; employee_name: string; fp: number; rej: number; rw: number; aar: number }>();
      const dayMap = new Map<string, { fp: number; rej: number; rw: number; aar: number }>();

      for (const r of rows) {
        totalSub += r.submitted_qty;
        totalFp += r.first_pass_accepted_qty;
        totalRej += r.rejected_qty;
        totalRw += r.rework_qty;
        totalAar += r.accepted_after_rework_qty;
        totalPending += r.pending_inspection_qty;

        const op = opMap.get(r.operation_id) || { operation_id: r.operation_id, operation_name: r.operation_name, fp: 0, rej: 0, rw: 0, aar: 0 };
        op.fp += r.first_pass_accepted_qty;
        op.rej += r.rejected_qty;
        op.rw += r.rework_qty;
        op.aar += r.accepted_after_rework_qty;
        opMap.set(r.operation_id, op);

        const emp = empMap.get(r.employee_id) || {
          employee_id: r.employee_id,
          emp_id: r.emp_id,
          employee_name: `${r.first_name} ${r.last_name}`.trim() || r.emp_id,
          fp: 0,
          rej: 0,
          rw: 0,
          aar: 0,
        };
        emp.fp += r.first_pass_accepted_qty;
        emp.rej += r.rejected_qty;
        emp.rw += r.rework_qty;
        emp.aar += r.accepted_after_rework_qty;
        empMap.set(r.employee_id, emp);

        const d = dayMap.get(r.work_date) || { fp: 0, rej: 0, rw: 0, aar: 0 };
        d.fp += r.first_pass_accepted_qty;
        d.rej += r.rejected_qty;
        d.rw += r.rework_qty;
        d.aar += r.accepted_after_rework_qty;
        dayMap.set(r.work_date, d);
      }

      const inspected = totalFp + totalRej + totalRw;
      const summaryMetrics = calculateQualityMetrics({
        submitted_qty: totalSub,
        inspected_qty: inspected,
        first_pass_accepted_qty: totalFp,
        rejected_qty: totalRej,
        rework_qty: totalRw,
        accepted_after_rework_qty: totalAar,
        pending_inspection_qty: totalPending,
      });

      res.json({
        success: true,
        data: {
          scope: access.scope,
          period: filters.dateRange,
          summary: {
            submitted_qty: summaryMetrics.submitted_qty,
            inspected_qty: summaryMetrics.inspected_qty,
            first_pass_accepted_qty: summaryMetrics.first_pass_accepted_qty,
            accepted_after_rework_qty: summaryMetrics.accepted_after_rework_qty,
            final_accepted_qty: summaryMetrics.final_accepted_qty,
            rejected_qty: summaryMetrics.rejected_qty,
            rework_qty: summaryMetrics.rework_qty,
            pending_inspection_qty: summaryMetrics.pending_inspection_qty,
            first_pass_quality_pct: summaryMetrics.first_pass_quality_pct,
            final_acceptance_pct: summaryMetrics.final_acceptance_pct,
          },
          operation_defects: Array.from(opMap.values())
            .sort((a, b) => b.rej - a.rej || b.rw - a.rw)
            .map((r) => {
              const rInsp = r.fp + r.rej + r.rw;
              return {
                operation_id: r.operation_id,
                operation_name: r.operation_name,
                first_pass_accepted_qty: round2(r.fp),
                rejected_qty: round2(r.rej),
                rework_qty: round2(r.rw),
                first_pass_quality_pct: rInsp > 0 ? round2((r.fp / rInsp) * 100) : null,
              };
            }),
          employee_quality: Array.from(empMap.values())
            .sort((a, b) => b.fp - a.fp)
            .slice(0, 20)
            .map((r) => {
              const rInsp = r.fp + r.rej + r.rw;
              return {
                employee_id: r.employee_id,
                emp_id: r.emp_id,
                employee_name: r.employee_name,
                first_pass_accepted_qty: round2(r.fp),
                final_accepted_qty: round2(r.fp + r.aar),
                rejected_qty: round2(r.rej),
                rework_qty: round2(r.rw),
                first_pass_quality_pct: rInsp > 0 ? round2((r.fp / rInsp) * 100) : null,
                final_acceptance_pct: rInsp > 0 ? round2(((r.fp + r.aar) / rInsp) * 100) : null,
              };
            }),
          quality_trend: Array.from(dayMap.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([work_date, r]) => {
              const rInsp = r.fp + r.rej + r.rw;
              return {
                work_date,
                first_pass_quality_pct: rInsp > 0 ? round2((r.fp / rInsp) * 100) : null,
                final_acceptance_pct: rInsp > 0 ? round2(((r.fp + r.aar) / rInsp) * 100) : null,
                rework_qty: round2(r.rw),
                rejected_qty: round2(r.rej),
              };
            }),
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load quality analytics');
    }
  });

  // =========================================================================
  // 6. GET /api/dashboard/product-readiness
  // =========================================================================
  router.get('/product-readiness', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (
        !hasAnyPerm(access.permissions, [
          'dashboard.product_readiness.view',
          'operations.readiness.view',
          'readiness.view',
        ])
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view product readiness.',
        });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const calendar = await loadCalendarSettings(db);
      const { readinessOrders } = await computeOrdersReadinessAndForecast(db, filters, calendar);

      res.json({
        success: true,
        data: {
          scope: access.scope,
          orders: readinessOrders,
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load product readiness data');
    }
  });

  // =========================================================================
  // 7. GET /api/dashboard/forecast
  // =========================================================================
  router.get('/forecast', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (
        !hasAnyPerm(access.permissions, [
          'dashboard.production_forecast.view',
          'reports.forecast.view',
          'operations.forecasts.view',
          'operations.forecasting.view',
        ])
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view production forecasts.',
        });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const calendar = await loadCalendarSettings(db);
      const { forecasts } = await computeOrdersReadinessAndForecast(db, filters, calendar);

      res.json({
        success: true,
        data: {
          scope: access.scope,
          is_estimate: true,
          calendar_settings: calendar,
          forecasts,
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load production forecasts');
    }
  });

  // =========================================================================
  // 8. GET /api/dashboard/multi-period — Multi-period comparison & actual vs forecast
  // =========================================================================
  router.get('/multi-period', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (
        !hasAnyPerm(access.permissions, [
          'dashboard.production_summary.view',
          'dashboard.employee_performance.view',
          'reports.production.view',
          'production.view',
          'operations.performance.view',
          'reports.employee_performance.view',
        ])
      ) {
        return res.status(403).json({ success: false, message: 'Forbidden: Missing dashboard comparison permission.' });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, filters);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const [policy, calendar] = await Promise.all([
        loadActiveScoringPolicy(db),
        loadCalendarSettings(db),
      ]);

      const presets: Array<{ key: DatePreset; label: string }> = [
        { key: 'today', label: 'Today' },
        { key: 'this_week', label: 'This Week' },
        { key: 'last_week', label: 'Last Week' },
        { key: 'this_month', label: 'This Month' },
      ];

      const comparisons = await Promise.all(
        presets.map(async (p) => {
          const r = resolveDateRange(p.key);
          const a = await computeEmployeePerformanceAnalytics(
            db,
            policy,
            r.startDate,
            r.endDate,
            scopeCheck.scopedDepartmentId,
            scopeCheck.scopedEmployeeId,
            filters,
            access.department,
            calendar.available_productive_minutes
          );
          return {
            period: p.key,
            label: p.label,
            start_date: r.startDate,
            end_date: r.endDate,
            submitted_qty: a.totals.submitted_qty,
            accepted_qty: a.totals.final_accepted_qty,
            expected_output: a.totals.expected_output,
            avg_productivity_pct: a.totals.avg_productivity_pct,
            avg_quality_pct: a.totals.avg_quality_pct,
            avg_final_score: a.totals.avg_final_score,
          };
        })
      );

      res.json({
        success: true,
        data: {
          scope: access.scope,
          productivity_metric_mode: policy.productivity_metric_mode,
          periods: comparisons,
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load multi-period comparison');
    }
  });

  // =========================================================================
  // 9. SAVED DASHBOARD FILTER PRESETS (Per-User, PostgreSQL)
  // =========================================================================
  router.get('/filter-presets', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      const db = await resolveDb();
      const moduleKey = String(req.query.module_key || 'dashboard').slice(0, 60);
      const result = await execDashboardQuery(
        db,
        `SELECT id, preset_name, module_key, filter_json, is_default, created_at, updated_at
         FROM dashboard_filter_presets
         WHERE user_id = $1 AND module_key = $2
         ORDER BY is_default DESC, preset_name ASC`,
        [access.userId, moduleKey],
        'list_filter_presets'
      );
      res.json({ success: true, data: result.rows });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load saved filter presets');
    }
  });

  router.post('/filter-presets', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      const db = await resolveDb();
      const presetName = String(req.body?.preset_name || '').trim().slice(0, 120);
      const moduleKey = String(req.body?.module_key || 'dashboard').trim().slice(0, 60) || 'dashboard';
      const rawFilterJson = req.body?.filter_json ?? req.body?.filters_json;
      const filterJson = rawFilterJson && typeof rawFilterJson === 'object' ? rawFilterJson : {};
      const isDefault = Boolean(req.body?.is_default);

      if (!presetName) {
        return res.status(400).json({ success: false, message: 'Preset name is required.' });
      }

      if (isDefault) {
        await execDashboardQuery(
          db,
          `UPDATE dashboard_filter_presets SET is_default = FALSE WHERE user_id = $1 AND module_key = $2`,
          [access.userId, moduleKey],
          'clear_default_preset'
        );
      }

      const result = await execDashboardQuery(
        db,
        `INSERT INTO dashboard_filter_presets (user_id, preset_name, module_key, filter_json, is_default, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
         ON CONFLICT (user_id, module_key, preset_name) DO UPDATE SET
           filter_json = EXCLUDED.filter_json,
           is_default = EXCLUDED.is_default,
           updated_at = NOW()
         RETURNING id, preset_name, module_key, filter_json, is_default, created_at, updated_at`,
        [access.userId, presetName, moduleKey, JSON.stringify(filterJson), isDefault],
        'save_filter_preset'
      );
      res.status(201).json({ success: true, data: result.rows[0] });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to save filter preset');
    }
  });

  router.delete('/filter-presets/:id', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      const id = parsePositiveInt(req.params.id);
      if (!id) return res.status(400).json({ success: false, message: 'Invalid preset ID.' });
      const db = await resolveDb();
      await execDashboardQuery(
        db,
        `DELETE FROM dashboard_filter_presets WHERE id = $1 AND user_id = $2`,
        [id, access.userId],
        'delete_filter_preset'
      );
      res.json({ success: true, message: 'Filter preset deleted.' });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to delete filter preset');
    }
  });

  // =========================================================================
  // 10. NOTIFICATIONS CENTRE (Real Migration 005 columns)
  // =========================================================================
  router.get('/notifications', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (!hasAnyPerm(access.permissions, ['dashboard.notifications.view', 'dashboard.view'])) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view dashboard notifications.',
        });
      }

      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, parseDashboardFilters(req));

      await syncOperationalNotifications(db);

      const notifRes = await execDashboardQuery(
        db,
        `SELECT n.id, n.notification_uid, n.notification_type, n.severity, n.title, n.message,
                n.target_permission, n.department_id, n.employee_id, n.action_route,
                n.created_at,
                (r.read_at IS NOT NULL) AS is_read,
                r.read_at
         FROM dashboard_notifications n
         LEFT JOIN dashboard_notification_reads r
           ON r.notification_id = n.id AND r.user_id = $1
         ORDER BY n.created_at DESC, n.id DESC
         LIMIT 50`,
        [access.userId],
        'list_dashboard_notifications'
      );

      const authorized = notifRes.rows.filter((n: any) => {
        const targetPerm = n.target_permission ? String(n.target_permission) : '';
        const actionRoute = String(n.action_route || '');
        const isRewardsNotif =
          actionRoute.includes('/rewards') ||
          actionRoute.includes('tab=rewards') ||
          targetPerm.includes('rewards');
        const isFairPerfNotif =
          !isRewardsNotif &&
          (actionRoute === '/workforce/operations-engine' ||
            actionRoute === '/operations-engine' ||
            actionRoute.includes('tab=performance'));

        if (isRewardsNotif) {
          if (
            !hasAnyPerm(access.permissions, [
              'operations.rewards.view',
              'operations.rewards.manage',
              'operations.rewards.approve',
              'dashboard.rewards.view',
            ])
          ) {
            return false;
          }
        } else if (isFairPerfNotif) {
          if (
            !hasAnyPerm(access.permissions, [
              'operations.performance.view',
              'reports.employee_performance.view',
              'performance.view',
              'dashboard.employee_performance.view',
              'operations.reports.export',
            ])
          ) {
            return false;
          }
        } else if (targetPerm && !hasAnyPerm(access.permissions, [targetPerm])) {
          return false;
        }
        if (access.scope === 'department' && n.department_id && scopeCheck.scopedDepartmentId) {
          if (Number(n.department_id) !== scopeCheck.scopedDepartmentId) return false;
        }
        if (access.scope === 'self') {
          if (n.employee_id && Number(n.employee_id) !== scopeCheck.scopedEmployeeId) return false;
          if (!n.employee_id && n.department_id) return false;
        }
        return true;
      });

      const unreadCount = authorized.filter((n: any) => !n.is_read).length;

      res.json({
        success: true,
        data: {
          unread_count: unreadCount,
          notifications: authorized.map((n: any) => ({
            id: Number(n.id),
            event_type: n.notification_type,
            notification_type: n.notification_type,
            severity: n.severity,
            title: n.title,
            message: n.message,
            target_route: n.action_route || null,
            action_route: n.action_route || null,
            created_at: n.created_at,
            is_read: Boolean(n.is_read),
            read_at: n.read_at || null,
          })),
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load dashboard notifications');
    }
  });

  router.post('/notifications/:id/read', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (!hasAnyPerm(access.permissions, ['dashboard.notifications.view', 'dashboard.view'])) {
        return res.status(403).json({ success: false, message: 'Forbidden: Missing notifications permission.' });
      }
      const notifId = parsePositiveInt(req.params.id);
      if (!notifId) {
        return res.status(400).json({ success: false, message: 'Invalid notification ID.' });
      }
      const db = await resolveDb();
      const existsRes = await execDashboardQuery(
        db,
        `SELECT id FROM dashboard_notifications WHERE id = $1 LIMIT 1`,
        [notifId],
        'check_notification_exists'
      );
      if (existsRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Notification not found.' });
      }
      await execDashboardQuery(
        db,
        `INSERT INTO dashboard_notification_reads (notification_id, user_id, read_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (notification_id, user_id) DO UPDATE SET read_at = NOW()`,
        [notifId, access.userId],
        'mark_notification_read'
      );
      res.json({ success: true, message: 'Notification marked as read.', data: { id: notifId, is_read: true } });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to mark notification as read');
    }
  });

  router.post('/notifications/read-all', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (!hasAnyPerm(access.permissions, ['dashboard.notifications.view', 'dashboard.view'])) {
        return res.status(403).json({ success: false, message: 'Forbidden: Missing notifications permission.' });
      }
      const db = await resolveDb();
      const activeRes = await execDashboardQuery(
        db,
        `SELECT id FROM dashboard_notifications`,
        [],
        'list_notifications_for_read_all'
      );
      let marked = 0;
      for (const row of activeRes.rows) {
        await execDashboardQuery(
          db,
          `INSERT INTO dashboard_notification_reads (notification_id, user_id, read_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (notification_id, user_id) DO NOTHING`,
          [Number(row.id), access.userId],
          'mark_all_notifications_read'
        );
        marked++;
      }
      res.json({ success: true, message: 'All notifications marked as read.', data: { marked_count: marked } });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to mark notifications as read');
    }
  });

  // =========================================================================
  // 11. GET /api/dashboard/recent-activity (Real column: manufacturing_audit_logs.reason)
  // =========================================================================
  router.get('/recent-activity', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (!hasAnyPerm(access.permissions, ['dashboard.recent_activity.view', 'dashboard.view'])) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view recent activity.',
        });
      }

      const db = await resolveDb();
      const mfgLogsRes = await execDashboardQuery(
        db,
        `SELECT id, entity_type, action, actor_email, reason, created_at
         FROM manufacturing_audit_logs
         ORDER BY created_at DESC, id DESC
         LIMIT 20`,
        [],
        'recent_activity_mfg_audit'
      );

      let activities = mfgLogsRes.rows.map((r: any) => ({
        id: `mfg-${r.id}`,
        module: r.entity_type || 'Operations',
        action: r.action,
        actor: r.actor_email || 'System',
        details: String(r.reason || ''),
        timestamp: r.created_at,
      }));

      if (access.scope === 'self') {
        activities = activities.filter((a) => String(a.actor).toLowerCase() === access.email.toLowerCase());
      }

      if (activities.length === 0) {
        const auditLogs = store.getAuditTrail({});
        const filteredAudit =
          access.scope === 'company'
            ? auditLogs
            : auditLogs.filter((a) => String(a.user_email || '').toLowerCase() === access.email.toLowerCase());
        activities = filteredAudit.slice(0, 12).map((a) => ({
          id: `audit-${a.id}`,
          module: a.module,
          action: a.action,
          actor: a.user_email,
          details: a.details,
          timestamp: a.timestamp,
        }));
      }

      res.json({
        success: true,
        data: activities,
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load recent activity');
    }
  });

  // =========================================================================
  // 12. GET /api/dashboard/export — Multi-Sheet Excel & PDF (Strictly Separate Permissions)
  // =========================================================================
  router.get('/export', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      const format = String(req.query.format || 'xlsx').toLowerCase();
      if (format !== 'xlsx' && format !== 'pdf') {
        return res.status(400).json({ success: false, message: 'Invalid export format. Supported formats: xlsx, pdf.' });
      }

      if (format === 'xlsx') {
        if (!hasAnyPerm(access.permissions, ['reports.export.excel', 'operations.reports.export'])) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Missing Excel export permission [reports.export.excel].',
          });
        }
      } else {
        if (!hasAnyPerm(access.permissions, ['reports.export.pdf', 'operations.reports.export'])) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Missing PDF export permission [reports.export.pdf].',
          });
        }
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, filters);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const [policy, calendar] = await Promise.all([
        loadActiveScoringPolicy(db),
        loadCalendarSettings(db),
      ]);
      const analytics = await computeEmployeePerformanceAnalytics(
        db,
        policy,
        filters.dateRange.startDate,
        filters.dateRange.endDate,
        scopeCheck.scopedDepartmentId,
        scopeCheck.scopedEmployeeId,
        filters,
        access.department,
        calendar.available_productive_minutes
      );

      const dateTag = new Date().toISOString().slice(0, 10);

      if (format === 'xlsx') {
        const wb = XLSX.utils.book_new();

        // Sheet 1: Employee Performance
        const empRows = analytics.employees.map((e, idx) => ({
          Rank: idx + 1,
          'Employee ID': e.emp_id,
          'Employee Name': e.employee_name,
          Department: e.department,
          'Policy Mode': policy.productivity_metric_mode,
          'Active Productivity (%)': e.actual_productivity_pct,
          'Gross Productivity (%)': e.gross_productivity_pct,
          'Accepted Productivity (%)': e.accepted_productivity_pct,
          'First-Pass Quality (%)': e.first_pass_quality_pct ?? 'N/A',
          'Final Acceptance (%)': e.final_acceptance_pct ?? 'N/A',
          'Consistency (%)': e.consistency_pct,
          'Final Score': e.final_score,
          Band: e.scoring_band,
          'Submitted Qty': e.total_submitted_qty,
          'Accepted Qty': e.total_final_accepted_qty,
          'Rejected Qty': e.total_rejected_qty,
          'Rework Qty': e.total_rework_qty,
          'Reward Eligible': e.reward_eligible ? 'Yes' : 'No',
        }));
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            empRows.length > 0 ? empRows : [{ Notice: 'No employee performance records for the selected period.' }]
          ),
          'Employee Performance'
        );

        // Sheet 2: Operation Summary
        const opRows = analytics.operationRankings.map((o) => ({
          'Operation Code': o.operation_code,
          Operation: o.operation_name,
          'Active Operators': o.employees_count,
          'Expected Output': o.expected_output,
          'Submitted Qty': o.submitted_qty,
          'Final Accepted Qty': o.final_accepted_qty,
          'Rejected Qty': o.rejected_qty,
          'Rework Qty': o.rework_qty,
          'Pending QC Qty': o.pending_inspection_qty,
          'Avg Productivity (%)': o.avg_productivity_pct,
          'First-Pass Quality (%)': o.first_pass_quality_pct ?? 'N/A',
        }));
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            opRows.length > 0 ? opRows : [{ Notice: 'No operation summary records for the selected period.' }]
          ),
          'Operations Summary'
        );

        // Sheet 3: Readiness & Forecast (only if authorized)
        if (
          hasAnyPerm(access.permissions, [
            'dashboard.product_readiness.view',
            'operations.readiness.view',
            'dashboard.production_forecast.view',
            'operations.forecasts.view',
          ])
        ) {
          const { readinessOrders, forecasts } = await computeOrdersReadinessAndForecast(db, filters, calendar);
          const rfRows = readinessOrders.map((o) => {
            const f = forecasts.find((x) => x.production_order_id === o.production_order_id);
            return {
              'Work Order': o.order_number,
              Product: o.product_name,
              'Target Qty': o.target_qty,
              'Assembly-Ready Sets': o.potential_assembly_ready_qty,
              'Assembled Qty': o.assembled_qty,
              'Finished Approved Qty': o.final_approved_finished_qty,
              'Readiness (%)': o.finished_product_readiness_pct,
              'Est. Daily Output': f?.forecast.expected_daily_finished_toys ?? 0,
              'Est. Weekly Output': f?.forecast.expected_weekly_finished_toys ?? 0,
              'Est. Monthly Output': f?.forecast.expected_monthly_finished_toys ?? 0,
              'Bottleneck Stage': f?.forecast.bottleneck_operation || 'None',
              'Additional Staff Rec.': f?.forecast.additional_employee_capacity_required ?? 0,
            };
          });
          XLSX.utils.book_append_sheet(
            wb,
            XLSX.utils.json_to_sheet(
              rfRows.length > 0 ? rfRows : [{ Notice: 'No active work orders found for readiness/forecasting.' }]
            ),
            'Readiness & Forecast'
          );
        }

        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="Nexora_Dashboard_${dateTag}.xlsx"`);
        return res.send(buf);
      }

      const headers = ['Rank', 'Emp ID', 'Employee', 'Dept', 'Prod%', 'Qual%', 'Score', 'Band'];
      const pdfRows =
        analytics.employees.length > 0
          ? analytics.employees.map((e, idx) => [
              String(idx + 1),
              e.emp_id,
              e.employee_name.slice(0, 18),
              e.department.slice(0, 14),
              `${e.actual_productivity_pct}%`,
              e.first_pass_quality_pct !== null ? `${e.first_pass_quality_pct}%` : 'N/A',
              String(e.final_score),
              e.scoring_band,
            ])
          : [['-', '-', 'No data available for selected period', '-', '-', '-', '-', '-']];

      const pdfBuf = buildSimplePdfBuffer(
        'NEXORA ERP - Role-Based Manufacturing Dashboard Report',
        `Period: ${filters.dateRange.startDate} to ${filters.dateRange.endDate} | Policy: ${policy.productivity_metric_mode} | Scope: ${access.scope.toUpperCase()}`,
        headers,
        pdfRows
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="Nexora_Dashboard_${dateTag}.pdf"`);
      return res.send(pdfBuf);
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to export dashboard report');
    }
  });

  // =========================================================================
  // 13. GET /api/dashboard/role-insights — Role-Specific PostgreSQL Widgets
  // =========================================================================
  router.get('/role-insights', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const access = resolveDashboardAccess(req);
      if (
        !hasAnyPerm(access.permissions, [
          'dashboard.view',
          'dashboard.employee_summary.view',
          'dashboard.production_summary.view',
          'dashboard.employee_performance.view',
          'dashboard.quality_reports.view',
          'dashboard.product_readiness.view',
          'dashboard.production_forecast.view',
          'dashboard.rewards.view',
        ])
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Missing permission to view dashboard role insights.',
        });
      }

      const filters = parseDashboardFilters(req);
      const db = await resolveDb();
      const scopeCheck = await resolveScopeEntities(db, access, filters);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const [policy, calendar] = await Promise.all([
        loadActiveScoringPolicy(db),
        loadCalendarSettings(db),
      ]);

      const canViewPerfOrProd = hasAnyPerm(access.permissions, [
        'dashboard.employee_summary.view',
        'dashboard.employee_performance.view',
        'performance.view',
        'performance.view_department',
        'performance.view_self',
        'operations.performance.view',
        'reports.employee_performance.view',
      ]);

      const canViewQuality = hasAnyPerm(access.permissions, [
        'dashboard.quality_reports.view',
        'reports.quality.view',
        'operations.quality.view',
        'operations.quality.inspect',
        'operations.quality.approve',
      ]);

      const canViewOperations = hasAnyPerm(access.permissions, [
        'operations.view',
        'operations.assignments.manage',
        'operations.readiness.view',
        'production.view',
        'dashboard.production_summary.view',
        'performance.manage',
      ]);

      const canViewRewards = hasAnyPerm(access.permissions, [
        'dashboard.rewards.view',
        'operations.rewards.view',
        'operations.rewards.manage',
        'operations.rewards.approve',
      ]);

      // 1. Department-wise performance (company & department scopes only)
      let departmentPerformance: Array<{
        department: string;
        employees_count: number;
        submitted_qty: number;
        accepted_qty: number;
        rejected_qty: number;
        rework_qty: number;
        avg_productivity_pct: number;
        first_pass_quality_pct: number | null;
      }> | null = null;

      if (access.scope !== 'self' && canViewPerfOrProd) {
        const analytics = await computeEmployeePerformanceAnalytics(
          db,
          policy,
          filters.dateRange.startDate,
          filters.dateRange.endDate,
          scopeCheck.scopedDepartmentId,
          scopeCheck.scopedEmployeeId,
          filters,
          access.department,
          calendar.available_productive_minutes
        );

        const deptBuckets = new Map<
          string,
          {
            employees: Set<number>;
            submitted: number;
            accepted: number;
            fpAcc: number;
            rejected: number;
            rework: number;
            prodSum: number;
          }
        >();

        for (const emp of analytics.employees) {
          const deptName = emp.department || 'Unassigned';
          const b = deptBuckets.get(deptName) || {
            employees: new Set<number>(),
            submitted: 0,
            accepted: 0,
            fpAcc: 0,
            rejected: 0,
            rework: 0,
            prodSum: 0,
          };
          b.employees.add(emp.employee_id);
          b.submitted += emp.total_submitted_qty;
          b.accepted += emp.total_final_accepted_qty;
          b.fpAcc += emp.total_first_pass_accepted_qty;
          b.rejected += emp.total_rejected_qty;
          b.rework += emp.total_rework_qty;
          b.prodSum += emp.actual_productivity_pct;
          deptBuckets.set(deptName, b);
        }

        departmentPerformance = Array.from(deptBuckets.entries())
          .map(([department, b]) => {
            const inspected = b.fpAcc + b.rejected + b.rework;
            return {
              department,
              employees_count: b.employees.size,
              submitted_qty: round2(b.submitted),
              accepted_qty: round2(b.accepted),
              rejected_qty: round2(b.rejected),
              rework_qty: round2(b.rework),
              avg_productivity_pct: b.employees.size > 0 ? round2(b.prodSum / b.employees.size) : 0,
              first_pass_quality_pct: inspected > 0 ? round2((b.fpAcc / inspected) * 100) : null,
            };
          })
          .sort((a, b) => b.accepted_qty - a.accepted_qty || b.avg_productivity_pct - a.avg_productivity_pct);
      }

      // 2. Operations & Assignment Progress (Role & Scope Filtered)
      let operationsProgress: {
        work_orders: { active: number; completed: number; planned: number };
        assignments: { active: number; completed: number; pending_or_transferred: number };
        live_active_workers_today: number;
        recent_assignments: Array<{
          id: number;
          assignment_code: string;
          employee_name: string;
          operation_name: string;
          department_name: string;
          daily_target: number | null;
          status: string;
          shift_name: string;
        }>;
      } | null = null;

      if (canViewOperations) {
        const assignParams: any[] = [];
        const assignClauses: string[] = ['1=1'];
        if (access.scope === 'self') {
          assignParams.push(scopeCheck.scopedEmployeeId ?? -1);
          assignClauses.push(`eoa.employee_id = $${assignParams.length}`);
        } else if (scopeCheck.scopedEmployeeId !== null) {
          assignParams.push(scopeCheck.scopedEmployeeId);
          assignClauses.push(`eoa.employee_id = $${assignParams.length}`);
        } else if (scopeCheck.scopedDepartmentId !== null) {
          assignParams.push(scopeCheck.scopedDepartmentId);
          assignClauses.push(`COALESCE(eoa.department_id, pe.department_id) = $${assignParams.length}`);
        } else if (access.department && access.scope === 'department') {
          assignParams.push(access.department);
          assignClauses.push(`LOWER(COALESCE(pe.department, '')) = LOWER($${assignParams.length})`);
        }

        const [woRes, assignSummaryRes, assignRowsRes, liveWorkersRes] = await Promise.all([
          access.scope !== 'self'
            ? execDashboardQuery(
                db,
                `SELECT
                   COUNT(*) FILTER (WHERE LOWER(COALESCE(status, '')) IN ('in_progress', 'active', 'released', 'started'))::int AS active_cnt,
                   COUNT(*) FILTER (WHERE LOWER(COALESCE(status, '')) IN ('completed', 'closed', 'finished'))::int AS completed_cnt,
                   COUNT(*) FILTER (WHERE LOWER(COALESCE(status, '')) IN ('planned', 'pending', 'draft'))::int AS planned_cnt
                 FROM work_orders`,
                [],
                'role_insights_work_orders'
              )
            : Promise.resolve({ rows: [] }),
          execDashboardQuery(
            db,
            `SELECT
               COUNT(*) FILTER (WHERE LOWER(COALESCE(eoa.status, '')) = 'active')::int AS active_cnt,
               COUNT(*) FILTER (WHERE LOWER(COALESCE(eoa.status, '')) = 'completed')::int AS completed_cnt,
               COUNT(*) FILTER (WHERE LOWER(COALESCE(eoa.status, '')) IN ('transferred', 'inactive', 'pending'))::int AS other_cnt
             FROM employee_operation_assignments eoa
             LEFT JOIN performance_employees pe ON pe.id = eoa.employee_id
             WHERE ${assignClauses.join(' AND ')}`,
            assignParams,
            'role_insights_assignment_summary'
          ),
          execDashboardQuery(
            db,
            `SELECT
               eoa.id,
               eoa.assignment_code,
               COALESCE(NULLIF(TRIM(COALESCE(pe.first_name, '') || ' ' || COALESCE(pe.last_name, '')), ''), eoa.emp_id) AS employee_name,
               COALESCE(op.name, 'Operation #' || eoa.operation_id) AS operation_name,
               COALESCE(d.name, pe.department, '') AS department_name,
               eoa.daily_target,
               eoa.status,
               COALESCE(eoa.shift_name, 'Standard') AS shift_name
             FROM employee_operation_assignments eoa
             LEFT JOIN performance_employees pe ON pe.id = eoa.employee_id
             LEFT JOIN manufacturing_operations op ON op.id = eoa.operation_id
             LEFT JOIN departments d ON d.id = COALESCE(eoa.department_id, pe.department_id)
             WHERE ${assignClauses.join(' AND ')}
             ORDER BY eoa.id DESC
             LIMIT 8`,
            assignParams,
            'role_insights_assignment_rows'
          ),
          execDashboardQuery(
            db,
            `SELECT COUNT(DISTINCT h.employee_id)::int AS active_today
             FROM hardware_production_events h
             LEFT JOIN performance_employees pe ON pe.id = h.employee_id
             WHERE h.processing_status IN ('accepted', 'resolved_accepted')
               AND h.event_timestamp::date = CURRENT_DATE
               ${
                 access.scope === 'self'
                   ? `AND h.employee_id = $1`
                   : scopeCheck.scopedDepartmentId !== null
                   ? `AND COALESCE(h.department_id, pe.department_id) = $1`
                   : ''
               }`,
            access.scope === 'self'
              ? [scopeCheck.scopedEmployeeId ?? -1]
              : scopeCheck.scopedDepartmentId !== null
              ? [scopeCheck.scopedDepartmentId]
              : [],
            'role_insights_live_workers'
          ),
        ]);

        const woRow = woRes.rows[0] || {};
        const aRow = assignSummaryRes.rows[0] || {};
        operationsProgress = {
          work_orders: {
            active: Number(woRow.active_cnt || 0),
            completed: Number(woRow.completed_cnt || 0),
            planned: Number(woRow.planned_cnt || 0),
          },
          assignments: {
            active: Number(aRow.active_cnt || 0),
            completed: Number(aRow.completed_cnt || 0),
            pending_or_transferred: Number(aRow.other_cnt || 0),
          },
          live_active_workers_today: Number(liveWorkersRes.rows[0]?.active_today || 0),
          recent_assignments: assignRowsRes.rows.map((r: any) => ({
            id: Number(r.id),
            assignment_code: String(r.assignment_code || ''),
            employee_name: String(r.employee_name || ''),
            operation_name: String(r.operation_name || ''),
            department_name: String(r.department_name || ''),
            daily_target: r.daily_target != null ? Number(r.daily_target) : null,
            status: String(r.status || 'active'),
            shift_name: String(r.shift_name || ''),
          })),
        };
      }

      // 3. Quality Inspection Queue & Recent Inspection History
      let qualityInspectionQueue: {
        pending_qty: number;
        completed_inspections_count: number;
        passed_qty: number;
        rejected_qty: number;
        rework_qty: number;
        recent_inspections: Array<{
          id: number;
          inspection_code: string;
          operation_name: string;
          employee_name: string;
          inspected_qty: number;
          passed_qty: number;
          rejected_qty: number;
          rework_qty: number;
          defect_reason: string;
          inspected_at: string;
        }>;
      } | null = null;

      if (canViewQuality) {
        const qParams: any[] = [filters.dateRange.startDate, filters.dateRange.endDate];
        const qClauses: string[] = [`q.inspected_at::date >= $1`, `q.inspected_at::date <= $2`];
        if (access.scope === 'self') {
          qParams.push(scopeCheck.scopedEmployeeId ?? -1);
          qClauses.push(`q.employee_id = $${qParams.length}`);
        } else if (scopeCheck.scopedDepartmentId !== null) {
          qParams.push(scopeCheck.scopedDepartmentId);
          qClauses.push(`pe.department_id = $${qParams.length}`);
        }

        const [qAggRes, qRecentRes] = await Promise.all([
          execDashboardQuery(
            db,
            `SELECT
               COUNT(*)::int AS completed_count,
               COALESCE(SUM(q.pending_inspection_qty), 0) AS pending_qty,
               COALESCE(SUM(q.first_pass_accepted_qty + q.accepted_after_rework_qty), 0) AS passed_qty,
               COALESCE(SUM(q.rejected_qty), 0) AS rejected_qty,
               COALESCE(SUM(q.rework_qty), 0) AS rework_qty
             FROM operation_quality_inspections q
             LEFT JOIN performance_employees pe ON pe.id = q.employee_id
             WHERE ${qClauses.join(' AND ')}`,
            qParams,
            'role_insights_quality_agg'
          ),
          execDashboardQuery(
            db,
            `SELECT
               q.id,
               q.inspection_code,
               COALESCE(op.name, 'Operation #' || q.operation_id) AS operation_name,
               COALESCE(NULLIF(TRIM(COALESCE(pe.first_name, '') || ' ' || COALESCE(pe.last_name, '')), ''), 'Operator #' || q.employee_id) AS employee_name,
               q.inspected_qty,
               (q.first_pass_accepted_qty + q.accepted_after_rework_qty) AS passed_qty,
               q.rejected_qty,
               q.rework_qty,
               COALESCE(q.defect_reason, '') AS defect_reason,
               q.inspected_at
             FROM operation_quality_inspections q
             LEFT JOIN performance_employees pe ON pe.id = q.employee_id
             LEFT JOIN manufacturing_operations op ON op.id = q.operation_id
             WHERE ${qClauses.join(' AND ')}
             ORDER BY q.inspected_at DESC, q.id DESC
             LIMIT 8`,
            qParams,
            'role_insights_quality_recent'
          ),
        ]);

        const qa = qAggRes.rows[0] || {};
        qualityInspectionQueue = {
          pending_qty: round2(Number(qa.pending_qty || 0)),
          completed_inspections_count: Number(qa.completed_count || 0),
          passed_qty: round2(Number(qa.passed_qty || 0)),
          rejected_qty: round2(Number(qa.rejected_qty || 0)),
          rework_qty: round2(Number(qa.rework_qty || 0)),
          recent_inspections: qRecentRes.rows.map((r: any) => ({
            id: Number(r.id),
            inspection_code: String(r.inspection_code || ''),
            operation_name: String(r.operation_name || ''),
            employee_name: String(r.employee_name || ''),
            inspected_qty: round2(Number(r.inspected_qty || 0)),
            passed_qty: round2(Number(r.passed_qty || 0)),
            rejected_qty: round2(Number(r.rejected_qty || 0)),
            rework_qty: round2(Number(r.rework_qty || 0)),
            defect_reason: String(r.defect_reason || ''),
            inspected_at: r.inspected_at ? new Date(r.inspected_at).toISOString() : '',
          })),
        };
      }

      // 4. Employee Personal Performance History & Rewards (Self Scope or Selected Employee)
      let employeePersonalInsights: {
        performance_history: Array<{
          work_date: string;
          submitted_qty: number;
          accepted_qty: number;
          productivity_pct: number;
          first_pass_quality_pct: number | null;
        }>;
        rewards: Array<{
          id: number;
          award_code: string;
          category: string;
          period_type: string;
          period_start: string;
          period_end: string;
          final_score: number;
          reward_type: string;
          approval_status: string;
        }>;
      } | null = null;

      if ((access.scope === 'self' || scopeCheck.scopedEmployeeId !== null) && (canViewPerfOrProd || canViewRewards)) {
        const targetEmpId = scopeCheck.scopedEmployeeId ?? -1;
        const [personalAnalytics, rewardsRes] = await Promise.all([
          canViewPerfOrProd
            ? computeEmployeePerformanceAnalytics(
                db,
                policy,
                filters.dateRange.startDate,
                filters.dateRange.endDate,
                scopeCheck.scopedDepartmentId,
                targetEmpId,
                filters,
                access.department,
                calendar.available_productive_minutes
              )
            : Promise.resolve({ dailyTrends: [] }),
          canViewRewards
            ? execDashboardQuery(
                db,
                `SELECT id, award_code, category, period_type, period_start::text, period_end::text, final_score, reward_type, approval_status
                 FROM employee_reward_records
                 WHERE employee_id = $1
                 ORDER BY period_end DESC, id DESC
                 LIMIT 8`,
                [targetEmpId],
                'role_insights_employee_rewards'
              )
            : Promise.resolve({ rows: [] }),
        ]);

        employeePersonalInsights = {
          performance_history: canViewPerfOrProd
            ? personalAnalytics.dailyTrends.map((d) => ({
                work_date: d.work_date,
                submitted_qty: d.submitted_qty,
                accepted_qty: d.accepted_qty,
                productivity_pct:
                  policy.productivity_metric_mode === 'gross_output' ? d.gross_productivity_pct : d.accepted_productivity_pct,
                first_pass_quality_pct: d.first_pass_quality_pct,
              }))
            : [],
          rewards: canViewRewards
            ? rewardsRes.rows.map((rw: any) => ({
                id: Number(rw.id),
                award_code: String(rw.award_code || ''),
                category: String(rw.category || ''),
                period_type: String(rw.period_type || ''),
                period_start: String(rw.period_start || ''),
                period_end: String(rw.period_end || ''),
                final_score: Number(rw.final_score || 0),
                reward_type: String(rw.reward_type || ''),
                approval_status: String(rw.approval_status || ''),
              }))
            : [],
        };
      }

      // 5. Permission-Filtered Pending Tasks
      const pendingTasks: Array<{
        id: string;
        title: string;
        count: number;
        severity: 'info' | 'warning' | 'critical';
        route: string;
      }> = [];

      if (canViewQuality && qualityInspectionQueue && qualityInspectionQueue.pending_qty > 0) {
        pendingTasks.push({
          id: 'task_pending_qc',
          title: 'Units awaiting quality inspection',
          count: Math.round(qualityInspectionQueue.pending_qty),
          severity: 'warning',
          route: '/workforce/operations-engine/quality',
        });
      }

      if (
        access.scope !== 'self' &&
        hasAnyPerm(access.permissions, ['operations.rewards.approve', 'operations.rewards.manage'])
      ) {
        const pendingRewardsRes = await execDashboardQuery(
          db,
          `SELECT COUNT(*)::int AS cnt FROM employee_reward_records WHERE approval_status = 'pending_approval'`,
          [],
          'role_insights_pending_rewards'
        );
        const pendingRewardsCnt = Number(pendingRewardsRes.rows[0]?.cnt || 0);
        if (pendingRewardsCnt > 0) {
          pendingTasks.push({
            id: 'task_pending_rewards',
            title: 'Employee reward nominations awaiting approval',
            count: pendingRewardsCnt,
            severity: 'info',
            route: '/workforce/operations-engine/rewards',
          });
        }
      }

      if (operationsProgress && operationsProgress.work_orders.planned > 0 && access.scope !== 'self') {
        pendingTasks.push({
          id: 'task_planned_orders',
          title: 'Planned production orders queued to start',
          count: operationsProgress.work_orders.planned,
          severity: 'info',
          route: '/workforce/operations-engine/readiness',
        });
      }

      if (access.scope === 'self' && operationsProgress && operationsProgress.assignments.active > 0) {
        pendingTasks.push({
          id: 'task_my_operations',
          title: 'Active assigned operations on your schedule',
          count: operationsProgress.assignments.active,
          severity: 'info',
          route: '/workforce/performance/live',
        });
      }

      if (hasAnyPerm(access.permissions, ['users.view', 'users.manage'])) {
        const allUsers = store.getAllUsers();
        const lockedCnt = allUsers.filter((u) => u.is_locked).length;
        if (lockedCnt > 0) {
          pendingTasks.push({
            id: 'task_locked_users',
            title: 'Locked user accounts requiring review',
            count: lockedCnt,
            severity: 'critical',
            route: '/users',
          });
        }
      }

      res.json({
        success: true,
        data: {
          scope: access.scope,
          department_performance: departmentPerformance,
          operations_progress: operationsProgress,
          quality_inspection_queue: qualityInspectionQueue,
          employee_personal_insights: employeePersonalInsights,
          pending_tasks: pendingTasks,
        },
      });
    } catch (err: any) {
      sendDashboardError(res, err, 'Failed to load role-specific dashboard insights');
    }
  });

  return router;
}
