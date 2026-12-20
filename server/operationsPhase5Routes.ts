/**
 * NEXORA ERP — Phase 5 Employee Performance Dashboard API Routes
 *
 * Strictly reuses Phase 4 calculation engine (`evaluatePhase4PerformanceFromDb`)
 * and `phase5DashboardService` aggregations without duplicating formulas.
 * Enforces server-side RBAC, data-scope isolation (company/department/team/line/employees/operation/self),
 * parameterized SQL, and spreadsheet formula-injection sanitization on exports.
 */

import type { Router, Response, NextFunction } from 'express';
import * as XLSX from 'xlsx';
import { getDb, type DbClientLike } from './db';
import {
  evaluatePhase4PerformanceFromDb,
  type Phase4QueryFilters,
} from './services/performanceCalculationEngine';
import {
  buildPhase5DashboardData,
  buildPhase5EmployeeComparison,
  loadEmployeeWorkHistoryForDetail,
  resolvePhase5DateRange,
} from './services/phase5DashboardService';
import { buildSimplePdfBuffer, type OperationsAccessContext } from './operationsPerformanceRoutes';
import type { AuthenticatedRequest } from '../server';

export interface Phase5RouterDeps {
  requireAnyPermission: (
    permissionCodes: string[]
  ) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  sendApiError: (res: Response, err: any, fallbackMessage: string, status?: number) => Response;
  logManufacturingAudit: (
    db: { query: DbClientLike['query'] },
    params: {
      req?: AuthenticatedRequest;
      actorId?: number;
      actorEmail: string;
      entityType: string;
      entityId: string | number;
      action: string;
      reason?: string;
      beforeValues?: any;
      afterValues?: any;
    }
  ) => Promise<void>;
  resolveOperationsAccess: (req: AuthenticatedRequest) => OperationsAccessContext;
  enforceOperationsScope: (
    db: { query: DbClientLike['query'] },
    access: OperationsAccessContext,
    requestedDepartmentId?: number,
    requestedEmployeeId?: number,
    requestedOperationId?: number
  ) => Promise<{
    allowed: boolean;
    denyMessage?: string;
    departmentId?: number;
    employeeId?: number;
    allowedDepartmentIds?: number[];
    allowedEmployeeIds?: number[];
    allowedOperationIds?: number[];
  }>;
}

export const PHASE5_DASHBOARD_VIEW_PERMS = [
  'performance.dashboard.view',
  'dashboard.employee_performance.view',
  'operations.performance.view',
  'performance.calculations.view',
  'performance.employees.view',
  'performance.view',
  'performance.view_department',
  'performance.view_self',
  'reports.employee_performance.view',
];

export const PHASE5_EMPLOYEES_VIEW_PERMS = [
  'performance.employees.view',
  'performance.view',
  'performance.view_department',
  'performance.view_self',
  'operations.performance.view',
  'dashboard.employee_performance.view',
  'reports.employee_performance.view',
  'performance.calculations.view',
];

export const PHASE5_EMPLOYEE_DETAILS_PERMS = [
  'performance.employee_details.view',
  'performance.calculations.view',
  'operations.performance.view',
  'performance.employees.view',
  'performance.view',
  'performance.view_department',
  'performance.view_self',
];

export const PHASE5_OPERATIONS_VIEW_PERMS = [
  'performance.operations_breakdown.view',
  'operations.performance.view',
  'performance.view',
  'dashboard.employee_performance.view',
  'performance.calculations.view',
];

export const PHASE5_DEPARTMENTS_VIEW_PERMS = [
  'performance.department_breakdown.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
  'dashboard.employee_performance.view',
  'performance.calculations.view',
];

export const PHASE5_COMPARE_PERMS = [
  'performance.compare.view',
  'operations.performance.view',
  'performance.view',
];

export const PHASE5_TIMING_HISTORY_PERMS = [
  'performance.timing_history.view',
  'performance.calculations.view',
  'operations.performance.view',
];

export const PHASE5_FLAGS_VIEW_PERMS = [
  'performance.flags.view',
  'performance.flags.review',
  'operations.performance.view',
  'performance.calculations.view',
];

export const PHASE5_TRENDS_PERMS = [
  'performance.trends.view',
  'performance.dashboard.view',
  'dashboard.employee_performance.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
  'reports.employee_performance.view',
];

export const PHASE5_INCOMPLETE_PERMS = [
  'performance.incomplete.view',
  'performance.flags.view',
  'performance.flags.review',
  'operations.performance.view',
  'performance.calculations.view',
  'performance.view',
  'performance.view_department',
];

export const PHASE5_CATEGORIES_PERMS = [
  'performance.categories.view',
  'performance.dashboard.view',
  'performance.employees.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
  'reports.employee_performance.view',
];

export const PHASE5_REPORTS_GENERATE_PERMS = [
  'performance.reports.generate',
  'performance.reports.view',
  'reports.employee_performance.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
  'performance.view_self',
];

export const PHASE5_PRINT_PERMS = [
  'performance.reports.print',
  'performance.reports.generate',
  'performance.export',
  'operations.reports.export',
  'reports.export.pdf',
];

export const PHASE5_CALC_HISTORY_PERMS = [
  'performance.calculation_history.view',
  'performance.recalculate',
  'performance.calculations.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
];

export const PHASE5_REPORT_HISTORY_PERMS = [
  'performance.report_history.view',
  'performance.reports.generate',
  'performance.reports.view',
  'reports.employee_performance.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
];

export const PHASE5_EXPORT_PERMS = [
  'performance.export',
  'operations.reports.export',
  'reports.export.excel',
  'reports.export.pdf',
];

export function hasAnyPerm(
  access: OperationsAccessContext,
  codes: string[],
  primaryDenyCode?: string
): boolean {
  if (access.isSuperAdmin || access.permissions.has('*')) return true;
  if (primaryDenyCode && access.deniedPermissions?.has(primaryDenyCode)) return false;
  return codes.some((c) => access.permissions.has(c) && !access.deniedPermissions?.has(c));
}

export function sanitizeSpreadsheetCell(value: unknown): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : '';
  }
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function sanitizeSpreadsheetRow(row: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = sanitizeSpreadsheetCell(v);
  }
  return out;
}

export function buildCsvBuffer(rows: Record<string, unknown>[]): Buffer {
  if (!rows || rows.length === 0) {
    return Buffer.from('Notice\n"No performance records found for the selected filter period."\n', 'utf8');
  }
  const headers = Object.keys(rows[0]);
  const encodeCsvField = (raw: unknown): string => {
    const safe = String(sanitizeSpreadsheetCell(raw));
    if (/[",\n\r]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  };
  const lines = [
    headers.map(encodeCsvField).join(','),
    ...rows.map((r) => headers.map((h) => encodeCsvField(r[h])).join(',')),
  ];
  return Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');
}

export function parsePositiveInt(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export function validateScopeExtraFilters(
  access: OperationsAccessContext,
  teamName?: string,
  lineName?: string
): { allowed: boolean; denyMessage?: string } {
  if (access.isSuperAdmin || !access.userDataScope) return { allowed: true };
  const uds = access.userDataScope;

  if (teamName && uds.scope_mode === 'team' && Array.isArray(uds.team_names) && uds.team_names.length > 0) {
    const allowedTeams = new Set(uds.team_names.map((t) => String(t).trim().toLowerCase()).filter(Boolean));
    if (!allowedTeams.has(teamName.trim().toLowerCase())) {
      return {
        allowed: false,
        denyMessage: 'You are only authorized to access performance data within your assigned team.',
      };
    }
  }

  if (lineName && uds.scope_mode === 'line' && Array.isArray(uds.line_names) && uds.line_names.length > 0) {
    const allowedLines = new Set(uds.line_names.map((l) => String(l).trim().toLowerCase()).filter(Boolean));
    if (!allowedLines.has(lineName.trim().toLowerCase())) {
      return {
        allowed: false,
        denyMessage: 'You are only authorized to access performance data within your assigned production line.',
      };
    }
  }

  return { allowed: true };
}

export async function loadScopedFilterOptions(
  db: { query: DbClientLike['query'] },
  scope: {
    departmentId?: number;
    employeeId?: number;
    allowedDepartmentIds?: number[];
    allowedEmployeeIds?: number[];
    allowedOperationIds?: number[];
  }
) {
  const deptConds: string[] = [];
  const deptParams: any[] = [];
  if (scope.departmentId) {
    deptParams.push(scope.departmentId);
    deptConds.push(`id = $${deptParams.length}`);
  } else if (scope.allowedDepartmentIds && scope.allowedDepartmentIds.length > 0) {
    deptParams.push(scope.allowedDepartmentIds);
    deptConds.push(`id = ANY($${deptParams.length}::int[])`);
  }

  const empConds: string[] = [`COALESCE(is_active, true) = true`];
  const empParams: any[] = [];
  if (scope.employeeId) {
    empParams.push(scope.employeeId);
    empConds.push(`id = $${empParams.length}`);
  } else if (scope.allowedEmployeeIds && scope.allowedEmployeeIds.length > 0) {
    empParams.push(scope.allowedEmployeeIds);
    empConds.push(`id = ANY($${empParams.length}::int[])`);
  }
  if (scope.departmentId) {
    empParams.push(scope.departmentId);
    empConds.push(`department_id = $${empParams.length}`);
  } else if (scope.allowedDepartmentIds && scope.allowedDepartmentIds.length > 0) {
    empParams.push(scope.allowedDepartmentIds);
    empConds.push(`department_id = ANY($${empParams.length}::int[])`);
  }

  const opConds: string[] = [`COALESCE(status, 'active') = 'active'`];
  const opParams: any[] = [];
  if (scope.allowedOperationIds && scope.allowedOperationIds.length > 0) {
    opParams.push(scope.allowedOperationIds);
    opConds.push(`id = ANY($${opParams.length}::int[])`);
  }
  if (scope.departmentId) {
    opParams.push(scope.departmentId);
    opConds.push(`(department_id = $${opParams.length} OR department_id IS NULL)`);
  } else if (scope.allowedDepartmentIds && scope.allowedDepartmentIds.length > 0) {
    opParams.push(scope.allowedDepartmentIds);
    opConds.push(`(department_id = ANY($${opParams.length}::int[]) OR department_id IS NULL)`);
  }

  const [deptRes, empRes, opRes, shiftRes, teamRes, lineRes] = await Promise.all([
    db
      .query(
        `SELECT id, name FROM departments ${deptConds.length ? `WHERE ${deptConds.join(' AND ')}` : ''} ORDER BY name ASC`,
        deptParams
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT id, emp_id, TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))) AS full_name, department_id, department AS department_name
         FROM performance_employees
         WHERE ${empConds.join(' AND ')}
         ORDER BY first_name ASC, last_name ASC`,
        empParams
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT id, operation_code, name AS operation_name, standard_time_seconds
         FROM manufacturing_operations
         WHERE ${opConds.join(' AND ')}
         ORDER BY operation_code ASC`,
        opParams
      )
      .catch(() => ({ rows: [] })),
    db
      .query(`SELECT id, name FROM manufacturing_shifts WHERE COALESCE(is_active, true) = true ORDER BY name ASC`, [])
      .catch(() => ({ rows: [] })),
    db
      .query(`SELECT DISTINCT name FROM production_teams ORDER BY name ASC`, [])
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT DISTINCT TRIM(workstation) AS line_name
         FROM employee_operation_assignments
         WHERE COALESCE(TRIM(workstation), '') <> ''
         ORDER BY line_name ASC`,
        []
      )
      .catch(() => ({ rows: [] })),
  ]);

  return {
    departments: (deptRes.rows || []).map((r: any) => ({ id: Number(r.id), name: String(r.name) })),
    employees: (empRes.rows || []).map((r: any) => ({
      id: Number(r.id),
      emp_id: String(r.emp_id),
      full_name: String(r.full_name || r.emp_id),
      department_id: r.department_id ? Number(r.department_id) : null,
      department_name: r.department_name || null,
    })),
    operations: (opRes.rows || []).map((r: any) => ({
      id: Number(r.id),
      operation_code: String(r.operation_code),
      operation_name: String(r.operation_name),
      standard_time_seconds: Number(r.standard_time_seconds || 0),
    })),
    shifts: (shiftRes.rows || []).map((r: any) => ({ id: Number(r.id), name: String(r.name) })),
    teams: (teamRes.rows || []).map((r: any) => String(r.name)).filter(Boolean),
    lines: (lineRes.rows || []).map((r: any) => String(r.line_name)).filter(Boolean),
  };
}

async function runScopedPhase5Query(
  db: { query: DbClientLike['query'] },
  access: OperationsAccessContext,
  query: any,
  deps: Phase5RouterDeps
) {
  const requestedDeptId = parsePositiveInt(query?.department_id);
  const requestedEmpId = parsePositiveInt(query?.employee_id);
  const requestedOpId = parsePositiveInt(query?.operation_id);
  const requestedShiftId = parsePositiveInt(query?.shift_id);
  const requestedTeam = query?.team_name ? String(query.team_name).trim() : undefined;
  const requestedLine = query?.line_name ? String(query.line_name).trim() : undefined;

  const scopeCheck = await deps.enforceOperationsScope(
    db,
    access,
    requestedDeptId,
    requestedEmpId,
    requestedOpId
  );
  if (!scopeCheck.allowed) {
    return { allowed: false as const, denyMessage: scopeCheck.denyMessage || 'Access denied by data scope.' };
  }

  if (access.scope === 'department' && !access.isSuperAdmin && requestedDeptId) {
    const deptRowRes = await db
      .query(`SELECT id, name FROM departments WHERE id = $1 LIMIT 1`, [requestedDeptId])
      .catch(() => ({ rows: [] }));
    const deptRow = deptRowRes.rows?.[0];
    if (
      access.department &&
      (!deptRow || String(deptRow.name || '').trim().toLowerCase() !== access.department.trim().toLowerCase())
    ) {
      return {
        allowed: false as const,
        denyMessage: 'Forbidden: You are only authorized to access performance data within your assigned department.',
      };
    }
  }

  const extraScope = validateScopeExtraFilters(access, requestedTeam, requestedLine);
  if (!extraScope.allowed) {
    return { allowed: false as const, denyMessage: extraScope.denyMessage || 'Access denied by data scope.' };
  }

  const dateRange = resolvePhase5DateRange(query);
  const filters: Phase4QueryFilters = {
    period_type: dateRange.period_type,
    period_start: dateRange.period_start,
    period_end: dateRange.period_end,
    department_id: scopeCheck.departmentId,
    employee_id: scopeCheck.employeeId,
    operation_id: requestedOpId,
    shift_id: requestedShiftId,
    team_name: requestedTeam,
    line_name: requestedLine,
    allowed_department_ids: scopeCheck.allowedDepartmentIds,
    allowed_employee_ids: scopeCheck.allowedEmployeeIds,
    allowed_operation_ids: scopeCheck.allowedOperationIds,
  };

  const phase4Output = await evaluatePhase4PerformanceFromDb(db, filters);
  const dashboard = buildPhase5DashboardData(phase4Output, {
    period_preset: dateRange.period_preset,
    category: query?.category ? String(query.category) : undefined,
    search: query?.search ? String(query.search) : undefined,
  });

  return {
    allowed: true as const,
    scopeCheck,
    dateRange,
    filters,
    phase4Output,
    dashboard,
  };
}

export function registerOperationsPhase5Routes(router: Router, deps: Phase5RouterDeps) {
  /**
   * GET /api/operations-engine/phase5/dashboard
   * Returns complete Phase 5 Employee Performance Dashboard payload strictly computed from Phase 4.
   */
  router.get(
    '/phase5/dashboard',
    deps.requireAnyPermission(PHASE5_DASHBOARD_VIEW_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        if (!hasAnyPerm(access, PHASE5_DASHBOARD_VIEW_PERMS, 'performance.dashboard.view')) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Performance dashboard view permission is denied for your account.',
          });
        }
        const result = await runScopedPhase5Query(db, access, req.query, deps);
        if (!result.allowed) {
          return res.status(403).json({ success: false, message: result.denyMessage });
        }

        const isSelf = access.scope === 'self';
        const capabilities = {
          can_view_employees: hasAnyPerm(access, PHASE5_EMPLOYEES_VIEW_PERMS, 'performance.employees.view'),
          can_view_employee_details: hasAnyPerm(access, PHASE5_EMPLOYEE_DETAILS_PERMS, 'performance.employee_details.view'),
          can_view_operations: hasAnyPerm(access, PHASE5_OPERATIONS_VIEW_PERMS, 'performance.operations_breakdown.view'),
          can_view_departments: !isSelf && hasAnyPerm(access, PHASE5_DEPARTMENTS_VIEW_PERMS, 'performance.department_breakdown.view'),
          can_compare: !isSelf && hasAnyPerm(access, PHASE5_COMPARE_PERMS, 'performance.compare.view'),
          can_view_timing_history: hasAnyPerm(access, PHASE5_TIMING_HISTORY_PERMS, 'performance.timing_history.view'),
          can_view_flags: hasAnyPerm(access, PHASE5_FLAGS_VIEW_PERMS, 'performance.flags.view'),
          can_view_trends: hasAnyPerm(access, PHASE5_TRENDS_PERMS, 'performance.trends.view'),
          can_view_incomplete: hasAnyPerm(access, PHASE5_INCOMPLETE_PERMS, 'performance.incomplete.view'),
          can_view_categories: hasAnyPerm(access, PHASE5_CATEGORIES_PERMS, 'performance.categories.view'),
          can_generate_reports: hasAnyPerm(access, PHASE5_REPORTS_GENERATE_PERMS, 'performance.reports.generate'),
          can_print_reports: hasAnyPerm(access, PHASE5_PRINT_PERMS, 'performance.reports.print'),
          can_view_calculation_history: !isSelf && hasAnyPerm(access, PHASE5_CALC_HISTORY_PERMS, 'performance.calculation_history.view'),
          can_view_report_history: hasAnyPerm(access, PHASE5_REPORT_HISTORY_PERMS, 'performance.report_history.view'),
          can_export: hasAnyPerm(access, PHASE5_EXPORT_PERMS, 'performance.export'),
        };

        const filterOptions = await loadScopedFilterOptions(db, result.scopeCheck);
        const payload = { ...result.dashboard };

        if (!capabilities.can_view_employees) {
          payload.ranking = [];
          payload.top_performers = [];
          payload.needs_attention = [];
          payload.trends = { ...payload.trends, by_employee: [] };
        }
        if (!capabilities.can_view_operations) {
          payload.operations = [];
          payload.trends = { ...payload.trends, by_operation: [] };
        }
        if (!capabilities.can_view_departments) {
          payload.departments = [];
        }
        if (!capabilities.can_view_trends) {
          payload.trends = {
            daily: [],
            weekly: [],
            monthly: [],
            by_employee: [],
            by_operation: [],
          };
        }
        if (!capabilities.can_view_flags) {
          payload.flags = [];
        }
        if (!capabilities.can_view_incomplete) {
          payload.incomplete_or_excluded_records = [];
        }
        if (!capabilities.can_view_categories) {
          payload.ranking = payload.ranking.map((r) => ({ ...r, performance_category: 'Restricted' }));
          payload.top_performers = payload.top_performers.map((r) => ({ ...r, performance_category: 'Restricted' }));
          payload.needs_attention = payload.needs_attention.map((r) => ({ ...r, performance_category: 'Restricted' }));
          payload.departments = payload.departments.map((d) => ({ ...d, performance_category: 'Restricted' }));
        }
        payload.alerts = payload.alerts.filter((a) => {
          if (a.alert_type === 'department_efficiency_drop' && !capabilities.can_view_departments) return false;
          if (a.alert_type === 'slow_operation' && !capabilities.can_view_operations) return false;
          if (
            (a.alert_type === 'hardware_rejections' ||
              a.alert_type === 'fast_cycle_review' ||
              a.alert_type === 'unapproved_pause' ||
              a.alert_type === 'incomplete_timing') &&
            !capabilities.can_view_flags
          ) {
            return false;
          }
          if (a.employee_id && !capabilities.can_view_employees) return false;
          return true;
        });

        return res.json({
          success: true,
          data: {
            ...payload,
            scope: {
              mode: access.userDataScope?.scope_mode || access.scope,
              department: access.department,
            },
            permissions: capabilities,
            filter_options: filterOptions,
          },
        });
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to load Employee Performance dashboard.');
      }
    }
  );

  /**
   * GET /api/operations-engine/phase5/employees/:id
   * Employee Performance Detail View + Operation Breakdown + Audited Work History (permission-gated).
   */
  router.get(
    '/phase5/employees/:id',
    deps.requireAnyPermission(PHASE5_EMPLOYEE_DETAILS_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const requestedEmpId = parsePositiveInt(req.params.id);
        if (!requestedEmpId) {
          return res.status(400).json({ success: false, message: 'Valid employee ID is required.' });
        }

        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        if (!hasAnyPerm(access, PHASE5_EMPLOYEE_DETAILS_PERMS, 'performance.employee_details.view')) {
          return res.status(403).json({ success: false, message: 'Forbidden: Employee performance details permission is denied for your account.' });
        }
        const requestedOpId = parsePositiveInt(req.query.operation_id);

        const scopeCheck = await deps.enforceOperationsScope(
          db,
          access,
          undefined,
          requestedEmpId,
          requestedOpId
        );
        if (!scopeCheck.allowed) {
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage || 'Access denied.' });
        }

        const dateRange = resolvePhase5DateRange(req.query);
        const output = await evaluatePhase4PerformanceFromDb(db, {
          period_type: dateRange.period_type,
          period_start: dateRange.period_start,
          period_end: dateRange.period_end,
          department_id: scopeCheck.departmentId,
          employee_id: scopeCheck.employeeId ?? requestedEmpId,
          operation_id: requestedOpId,
          shift_id: parsePositiveInt(req.query.shift_id),
          allowed_department_ids: scopeCheck.allowedDepartmentIds,
          allowed_employee_ids: scopeCheck.allowedEmployeeIds,
          allowed_operation_ids: scopeCheck.allowedOperationIds,
        });

        const emp = output.employees.find((e) => e.employee_id === requestedEmpId);
        if (!emp) {
          return res.status(404).json({ success: false, message: 'Employee performance record not found in your authorized scope.' });
        }

        const canViewTimingHistory = hasAnyPerm(access, PHASE5_TIMING_HISTORY_PERMS, 'performance.timing_history.view');
        const canViewFlags = hasAnyPerm(access, PHASE5_FLAGS_VIEW_PERMS, 'performance.flags.view');
        const canViewCategories = hasAnyPerm(access, PHASE5_CATEGORIES_PERMS, 'performance.categories.view');
        const canViewOperations =
          hasAnyPerm(access, PHASE5_OPERATIONS_VIEW_PERMS, 'performance.operations_breakdown.view') ||
          hasAnyPerm(access, PHASE5_EMPLOYEE_DETAILS_PERMS, 'performance.employee_details.view');

        const workHistory = canViewTimingHistory
          ? await loadEmployeeWorkHistoryForDetail(db, {
              employeeId: emp.employee_id,
              traces: emp.unit_traces,
            })
          : null;

        // Daily trend for this employee (seconds-weighted)
        const empDashboard = buildPhase5DashboardData(output, { period_preset: dateRange.period_preset });
        const empRow = empDashboard.ranking.find((r) => r.employee_id === emp.employee_id) || null;

        return res.json({
          success: true,
          data: {
            reporting_period: {
              period_preset: dateRange.period_preset,
              period_type: output.period_type,
              period_start: output.period_start,
              period_end: output.period_end,
            },
            employee: {
              employee_id: emp.employee_id,
              emp_id: emp.emp_id,
              employee_name: emp.employee_name,
              department_id: emp.department_id,
              department_name: emp.department_name,
              team_name: emp.team_name,
              line_name: emp.line_name,
              shifts: emp.shift_breakdown.map((s) => s.shift_name),
              data_status: empRow?.data_status || 'Insufficient',
              has_sufficient_data: emp.has_sufficient_data,
              insufficient_data_reason: emp.insufficient_data_reason,
              rank: empRow?.rank ?? null,
            },
            summary: {
              completed_units: emp.completed_units,
              completed_cycles: emp.completed_cycles,
              incomplete_cycles: emp.incomplete_cycles,
              excluded_events_count: emp.excluded_events_count,
              standard_time_earned_seconds: emp.standard_time_earned_seconds,
              standard_time_earned_minutes: emp.standard_time_earned_minutes,
              actual_work_duration_seconds: emp.actual_work_duration_seconds,
              approved_pause_seconds: emp.approved_pause_seconds,
              unapproved_pause_seconds: emp.unapproved_pause_seconds,
              approved_downtime_seconds: emp.approved_downtime_seconds,
              actual_productive_seconds: emp.actual_productive_seconds,
              actual_productive_minutes: emp.actual_productive_minutes,
              efficiency_pct: emp.efficiency_pct,
              raw_efficiency_pct: emp.raw_efficiency_pct,
              performance_category: canViewCategories ? emp.performance_category : 'Restricted',
              calculation_status: emp.calculation_status,
            },
            operation_breakdown: canViewOperations ? emp.operation_breakdown : [],
            shift_breakdown: emp.shift_breakdown,
            daily_trend: hasAnyPerm(access, PHASE5_TRENDS_PERMS, 'performance.trends.view') ? empDashboard.trends.daily : [],
            flags: canViewFlags ? emp.flags : [],
            can_view_timing_history: canViewTimingHistory,
            work_history: workHistory,
          },
        });
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to load employee performance detail.');
      }
    }
  );

  /**
   * GET /api/operations-engine/phase5/compare
   * Side-by-side comparison of 2..6 employees within authorized scope.
   */
  router.get(
    '/phase5/compare',
    deps.requireAnyPermission(PHASE5_COMPARE_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        if (!hasAnyPerm(access, PHASE5_COMPARE_PERMS, 'performance.compare.view')) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Employee comparison permission is explicitly denied for your account.',
          });
        }
        if (access.scope === 'self') {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Employee comparison is restricted to supervisors and management.',
          });
        }

        const rawIds = String(req.query.employee_ids || '')
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0);
        const uniqueIds = Array.from(new Set(rawIds)).slice(0, 6);

        if (uniqueIds.length < 2) {
          return res.status(400).json({
            success: false,
            message: 'Select at least 2 valid employees to compare.',
          });
        }

        const requestedOpId = parsePositiveInt(req.query.operation_id);
        let mergedScope: {
          departmentId?: number;
          allowedDepartmentIds?: number[];
          allowedEmployeeIds?: number[];
          allowedOperationIds?: number[];
        } = {};

        for (const empId of uniqueIds) {
          const check = await deps.enforceOperationsScope(db, access, undefined, empId, requestedOpId);
          if (!check.allowed) {
            return res.status(403).json({
              success: false,
              message: check.denyMessage || 'One or more selected employees are outside your authorized scope.',
            });
          }
          mergedScope = {
            departmentId: check.departmentId,
            allowedDepartmentIds: check.allowedDepartmentIds,
            allowedEmployeeIds: check.allowedEmployeeIds,
            allowedOperationIds: check.allowedOperationIds,
          };
        }

        const dateRange = resolvePhase5DateRange(req.query);
        const output = await evaluatePhase4PerformanceFromDb(db, {
          period_type: dateRange.period_type,
          period_start: dateRange.period_start,
          period_end: dateRange.period_end,
          department_id: mergedScope.departmentId,
          operation_id: requestedOpId,
          shift_id: parsePositiveInt(req.query.shift_id),
          allowed_department_ids: mergedScope.allowedDepartmentIds,
          allowed_employee_ids: uniqueIds,
          allowed_operation_ids: mergedScope.allowedOperationIds,
        });

        const comparison = buildPhase5EmployeeComparison(output, uniqueIds);
        return res.json({ success: true, data: comparison });
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to compare employees.');
      }
    }
  );

  /**
   * GET /api/operations-engine/phase5/export
   * Exports exact Dashboard figures in .xlsx, .csv, or .pdf respecting permissions & formula sanitization.
   */
  router.get(
    '/phase5/export',
    deps.requireAnyPermission(PHASE5_EXPORT_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        if (!hasAnyPerm(access, PHASE5_EXPORT_PERMS, 'performance.export')) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Export permission is explicitly denied for your account.',
          });
        }
        const format = String(req.query.format || 'xlsx').toLowerCase();
        if (!['xlsx', 'csv', 'pdf'].includes(format)) {
          return res.status(400).json({ success: false, message: 'Supported export formats: xlsx, csv, pdf.' });
        }

        const reportType = String(req.query.report_type || 'employees').toLowerCase();
        const isSelf = access.scope === 'self';

        if (reportType === 'employees' && !hasAnyPerm(access, PHASE5_EMPLOYEES_VIEW_PERMS, 'performance.employees.view')) {
          return res.status(403).json({ success: false, message: 'Permission required to export employee performance.' });
        }
        if (reportType === 'operations' && !hasAnyPerm(access, PHASE5_OPERATIONS_VIEW_PERMS, 'performance.operations_breakdown.view')) {
          return res.status(403).json({ success: false, message: 'Permission required to export operation performance.' });
        }
        if (reportType === 'departments' && (isSelf || !hasAnyPerm(access, PHASE5_DEPARTMENTS_VIEW_PERMS, 'performance.department_breakdown.view'))) {
          return res.status(403).json({ success: false, message: 'Permission required to export department performance.' });
        }

        const result = await runScopedPhase5Query(db, access, req.query, deps);
        if (!result.allowed) {
          return res.status(403).json({ success: false, message: result.denyMessage });
        }

        const dash = result.dashboard;
        let sheetTitle = 'Employee Performance';
        let rows: Record<string, unknown>[] = [];
        let pdfHeaders: string[] = [];
        let pdfRows: string[][] = [];

        if (reportType === 'operations') {
          sheetTitle = 'Operation Performance';
          rows = dash.operations.map((op) => ({
            'Operation Code': op.operation_code,
            'Operation Name': op.operation_name,
            Departments: op.department_names.join(', '),
            'Employees Performing': op.employee_count,
            'Completed Units': op.completed_units,
            'Unit Std Time (s)': op.effective_unit_standard_time_seconds,
            'Std Time Earned (min)': op.standard_time_earned_minutes,
            'Actual Productive (min)': op.actual_productive_minutes,
            'Efficiency %': op.efficiency_pct !== null ? `${op.efficiency_pct}%` : 'Insufficient Data',
            Status: op.taking_longer_than_standard ? 'Slower Than Standard' : 'On or Above Standard',
          }));
          pdfHeaders = ['Code', 'Operation', 'Emps', 'Units', 'Std Min', 'Prod Min', 'Eff %', 'Status'];
          pdfRows = dash.operations.map((op) => [
            op.operation_code,
            op.operation_name.slice(0, 22),
            String(op.employee_count),
            String(op.completed_units),
            String(op.standard_time_earned_minutes),
            String(op.actual_productive_minutes),
            op.efficiency_pct !== null ? `${op.efficiency_pct}%` : 'Insuff.',
            op.taking_longer_than_standard ? 'Slower' : 'Standard',
          ]);
        } else if (reportType === 'departments') {
          sheetTitle = 'Department Performance';
          rows = dash.departments.map((d) => ({
            Department: d.department_name,
            'Employees In Scope': d.employee_count,
            'Employees Evaluated': d.evaluated_employee_count,
            'Completed Units': d.completed_units,
            'Std Time Earned (min)': d.standard_time_earned_minutes,
            'Actual Productive (min)': d.actual_productive_minutes,
            'Efficiency %': d.efficiency_pct !== null ? `${d.efficiency_pct}%` : 'Insufficient Data',
            Category: d.performance_category,
          }));
          pdfHeaders = ['Department', 'Eval / Total', 'Units', 'Std Min', 'Prod Min', 'Eff %', 'Category'];
          pdfRows = dash.departments.map((d) => [
            d.department_name.slice(0, 20),
            `${d.evaluated_employee_count}/${d.employee_count}`,
            String(d.completed_units),
            String(d.standard_time_earned_minutes),
            String(d.actual_productive_minutes),
            d.efficiency_pct !== null ? `${d.efficiency_pct}%` : 'Insuff.',
            d.performance_category,
          ]);
        } else {
          rows = dash.ranking.map((r) => ({
            Rank: r.rank ?? 'Unranked',
            'Employee ID': r.emp_id,
            'Employee Name': r.employee_name,
            Department: r.department_name || '',
            Team: r.team_name || '',
            Line: r.line_name || '',
            'Completed Units': r.completed_units,
            'Operation Mix': r.operation_mix.map((o) => `${o.operation_code}:${o.completed_units}`).join('; '),
            'Std Time Earned (min)': r.standard_time_earned_minutes,
            'Actual Productive (min)': r.actual_productive_minutes,
            'Efficiency %': r.efficiency_pct !== null ? `${r.efficiency_pct}%` : 'Insufficient Data',
            Category: r.performance_category,
            'Data Status': r.data_status,
          }));
          pdfHeaders = ['Rank', 'Emp ID', 'Employee', 'Dept', 'Units', 'Std Min', 'Prod Min', 'Eff %', 'Category'];
          pdfRows = dash.ranking.map((r) => [
            r.rank !== null ? `#${r.rank}` : '-',
            r.emp_id,
            r.employee_name.slice(0, 18),
            (r.department_name || '-').slice(0, 12),
            String(r.completed_units),
            String(r.standard_time_earned_minutes),
            String(r.actual_productive_minutes),
            r.efficiency_pct !== null ? `${r.efficiency_pct}%` : 'Insuff.',
            r.performance_category.slice(0, 16),
          ]);
        }

        await deps.logManufacturingAudit(db, {
          req,
          actorId: req.user?.id,
          actorEmail: req.user?.email || 'system',
          entityType: 'phase5_employee_performance_export',
          entityId: `${reportType}:${format}`,
          action: 'EXPORT',
          afterValues: {
            report_type: reportType,
            format,
            period_start: dash.period_start,
            period_end: dash.period_end,
            row_count: rows.length,
          },
        });

        const fileBase = `nexora_employee_performance_${reportType}_${dash.period_start}_to_${dash.period_end}`;

        if (format === 'pdf') {
          const avgLabel =
            dash.summary.average_production_efficiency_pct !== null
              ? `${dash.summary.average_production_efficiency_pct}%`
              : 'Insufficient Data';
          const pdfBuf = buildSimplePdfBuffer(
            `NEXORA ${sheetTitle}`,
            `Period: ${dash.period_start} to ${dash.period_end} | Avg Efficiency: ${avgLabel} | Evaluated: ${dash.summary.employees_evaluated}`,
            pdfHeaders,
            pdfRows
          );
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.pdf"`);
          return res.send(pdfBuf);
        }

        if (format === 'csv') {
          const csvBuf = buildCsvBuffer(rows);
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.csv"`);
          return res.send(csvBuf);
        }

        const sanitizedRows =
          rows.length > 0
            ? rows.map(sanitizeSpreadsheetRow)
            : [{ Notice: 'No performance records found for the selected filter period.' }];
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.json_to_sheet(sanitizedRows);
        XLSX.utils.book_append_sheet(wb, ws, sheetTitle);
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.xlsx"`);
        return res.send(buf);
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to export Employee Performance report.');
      }
    }
  );
}
