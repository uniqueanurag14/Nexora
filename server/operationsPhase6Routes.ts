/**
 * NEXORA ERP — Phase 6: Granular Permissions & Unified Performance Reporting API Routes
 *
 * Strictly reuses:
 * - Phase 4 Calculation Engine (`evaluatePhase4PerformanceFromDb`)
 * - Phase 5 Dashboard Aggregation (`buildPhase5DashboardData`)
 * - Existing RBAC & Data Scope Enforcement (`resolveOperationsAccess`, `enforceOperationsScope`)
 * - Existing `performance_report_history` metadata table (no duplicate PII/performance rows)
 */

import type { Router, Response, NextFunction } from 'express';
import { getDb, type DbClientLike } from './db';
import {
  evaluatePhase4PerformanceFromDb,
  type Phase4QueryFilters,
} from './services/performanceCalculationEngine';
import {
  buildPhase5DashboardData,
  resolvePhase5DateRange,
} from './services/phase5DashboardService';
import {
  buildPhase6CsvBuffer,
  buildPhase6ExportTable,
  buildPhase6PdfBuffer,
  buildPhase6ReportPayload,
  buildPhase6XlsxBuffer,
  type Phase6ReportPayload,
  type Phase6ReportType,
} from './services/phase6ReportingService';
import {
  hasAnyPerm,
  loadScopedFilterOptions,
  parsePositiveInt,
  PHASE5_CATEGORIES_PERMS,
  PHASE5_DEPARTMENTS_VIEW_PERMS,
  PHASE5_EMPLOYEES_VIEW_PERMS,
  PHASE5_EXPORT_PERMS,
  PHASE5_OPERATIONS_VIEW_PERMS,
  PHASE5_PRINT_PERMS,
  PHASE5_REPORT_HISTORY_PERMS,
  PHASE5_REPORTS_GENERATE_PERMS,
  PHASE5_CALC_HISTORY_PERMS,
  PHASE5_EMPLOYEE_DETAILS_PERMS,
  PHASE5_FLAGS_VIEW_PERMS,
  PHASE5_INCOMPLETE_PERMS,
  PHASE5_TIMING_HISTORY_PERMS,
  PHASE5_TRENDS_PERMS,
  PHASE5_COMPARE_PERMS,
  validateScopeExtraFilters,
} from './operationsPhase5Routes';
import type { OperationsAccessContext } from './operationsPerformanceRoutes';
import type { AuthenticatedRequest } from '../server';

export interface Phase6RouterDeps {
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

const VALID_REPORT_TYPES: Phase6ReportType[] = ['employees', 'operations', 'departments', 'shifts'];

function parseReportType(raw: unknown): Phase6ReportType {
  const s = String(raw || 'employees').trim().toLowerCase();
  return (VALID_REPORT_TYPES.includes(s as Phase6ReportType) ? s : 'employees') as Phase6ReportType;
}

function buildFilterSummary(params: {
  departmentLabel?: string;
  teamName?: string;
  lineName?: string;
  employeeId?: number;
  operationId?: number;
  shiftId?: number;
  category?: string;
  dataStatus?: string;
  search?: string;
}): string {
  const parts: string[] = [];
  if (params.departmentLabel) parts.push(`Dept: ${params.departmentLabel}`);
  if (params.teamName) parts.push(`Team: ${params.teamName}`);
  if (params.lineName) parts.push(`Line: ${params.lineName}`);
  if (params.employeeId) parts.push('Single Employee');
  if (params.operationId) parts.push('Filtered Operation');
  if (params.shiftId) parts.push('Filtered Shift');
  if (params.category && params.category !== 'all') parts.push(`Category: ${params.category}`);
  if (params.dataStatus && params.dataStatus !== 'all') parts.push(`Status: ${params.dataStatus}`);
  if (params.search) parts.push(`Search: "${params.search}"`);
  return parts.length > 0 ? parts.join(' | ') : 'All Authorized Records';
}

async function recordReportHistory(
  db: { query: DbClientLike['query'] },
  params: {
    report: Phase6ReportPayload;
    format: 'screen' | 'xlsx' | 'csv' | 'pdf' | 'print';
    departmentId: number | null;
    departmentName: string | null;
    rowCount: number;
    userId: number;
    userEmail: string;
    status?: 'completed' | 'failed';
  }
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO performance_report_history
       (report_name, report_type, period_preset, period_start, period_end,
        department_id, department_name, format, row_count,
        evaluated_employee_count, total_completed_units, overall_efficiency_pct,
        filter_summary, generated_by_user_id, generated_by_email, generation_status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW())`,
      [
        params.report.header.report_name,
        params.report.header.report_type,
        params.report.header.period_preset,
        params.report.header.period_start,
        params.report.header.period_end,
        params.departmentId,
        params.departmentName,
        params.format,
        params.rowCount,
        params.report.footer.total_employees_evaluated,
        params.report.footer.total_completed_units,
        params.report.footer.overall_efficiency_pct,
        params.report.filter_summary,
        params.userId,
        params.userEmail,
        params.status || 'completed',
      ]
    );
  } catch (err: any) {
    // Only tolerate missing-table error during partial migration environments
    if (err?.code !== '42P01') {
      throw err;
    }
  }
}

function getRowCountForType(report: Phase6ReportPayload, reportType: Phase6ReportType): number {
  if (reportType === 'operations') return report.operations.length;
  if (reportType === 'departments') return report.departments.length;
  if (reportType === 'shifts') return report.shifts.length;
  return report.employees.length;
}

function buildReportCapabilities(access: OperationsAccessContext) {
  const isSelf = access.scope === 'self';
  return {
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
    can_export: hasAnyPerm(access, PHASE5_EXPORT_PERMS, 'performance.export'),
    can_view_calculation_history: !isSelf && hasAnyPerm(access, PHASE5_CALC_HISTORY_PERMS, 'performance.calculation_history.view'),
    can_view_report_history: hasAnyPerm(access, PHASE5_REPORT_HISTORY_PERMS, 'performance.report_history.view'),
  };
}

function applySectionPermissions(
  report: Phase6ReportPayload,
  capabilities: ReturnType<typeof buildReportCapabilities>
): Phase6ReportPayload {
  const next: Phase6ReportPayload = { ...report };
  if (!capabilities.can_view_employees) {
    next.employees = [];
    next.shifts = [];
  }
  if (!capabilities.can_view_operations) {
    next.operations = [];
  }
  if (!capabilities.can_view_departments) {
    next.departments = [];
  }
  if (!capabilities.can_view_categories) {
    next.employees = next.employees.map((e) => ({ ...e, performance_category: 'Restricted' }));
    next.departments = next.departments.map((d) => ({ ...d, performance_category: 'Restricted' }));
  }
  return next;
}

async function runScopedPhase6Report(
  db: { query: DbClientLike['query'] },
  access: OperationsAccessContext,
  query: any,
  userEmail: string,
  deps: Phase6RouterDeps
) {
  const reportType = parseReportType(query?.report_type);
  const requestedDeptId = parsePositiveInt(query?.department_id);
  const requestedEmpId = parsePositiveInt(query?.employee_id);
  const requestedOpId = parsePositiveInt(query?.operation_id);
  const requestedShiftId = parsePositiveInt(query?.shift_id);
  const requestedTeam = query?.team_name ? String(query.team_name).trim() : undefined;
  const requestedLine = query?.line_name ? String(query.line_name).trim() : undefined;
  const categoryFilter = query?.category ? String(query.category).trim() : undefined;
  const dataStatusFilter = query?.data_status ? String(query.data_status).trim() : undefined;
  const searchFilter = query?.search ? String(query.search).trim() : undefined;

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

  let resolvedDeptName: string | null = null;
  if (scopeCheck.departmentId) {
    const deptRowRes = await db
      .query(`SELECT id, name FROM departments WHERE id = $1 LIMIT 1`, [scopeCheck.departmentId])
      .catch(() => ({ rows: [] }));
    const deptRow = deptRowRes.rows?.[0];
    resolvedDeptName = deptRow?.name ? String(deptRow.name) : null;
    if (access.scope === 'department' && !access.isSuperAdmin && requestedDeptId) {
      if (
        access.department &&
        (!deptRow || String(deptRow.name || '').trim().toLowerCase() !== access.department.trim().toLowerCase())
      ) {
        return {
          allowed: false as const,
          denyMessage: 'Forbidden: You are only authorized to access reports within your assigned department.',
        };
      }
    }
  } else if (access.department && access.scope === 'department') {
    resolvedDeptName = access.department;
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
    category: categoryFilter,
    search: searchFilter,
  });

  const filterSummary = buildFilterSummary({
    departmentLabel: resolvedDeptName || undefined,
    teamName: requestedTeam,
    lineName: requestedLine,
    employeeId: requestedEmpId,
    operationId: requestedOpId,
    shiftId: requestedShiftId,
    category: categoryFilter,
    dataStatus: dataStatusFilter,
    search: searchFilter,
  });

  const rawReport = buildPhase6ReportPayload(phase4Output, dashboard, {
    report_type: reportType,
    department_label: resolvedDeptName || undefined,
    generated_by: userEmail,
    data_status: dataStatusFilter,
    category_filter: categoryFilter,
    search: searchFilter,
    filter_summary: filterSummary,
  });

  return {
    allowed: true as const,
    reportType,
    scopeCheck,
    resolvedDeptId: scopeCheck.departmentId ?? null,
    resolvedDeptName,
    report: rawReport,
    phase4Output,
  };
}

function checkReportTypeViewPerm(
  access: OperationsAccessContext,
  capabilities: ReturnType<typeof buildReportCapabilities>,
  reportType: Phase6ReportType
): { allowed: boolean; message?: string } {
  if (reportType === 'employees' && !capabilities.can_view_employees) {
    return { allowed: false, message: 'Forbidden: Permission required to access employee-wise performance reports.' };
  }
  if (reportType === 'operations' && !capabilities.can_view_operations) {
    return { allowed: false, message: 'Forbidden: Permission required to access operation-wise performance reports.' };
  }
  if (reportType === 'departments' && (access.scope === 'self' || !capabilities.can_view_departments)) {
    return { allowed: false, message: 'Forbidden: Permission required to access department-wise performance reports.' };
  }
  if (reportType === 'shifts' && !capabilities.can_view_employees) {
    return { allowed: false, message: 'Forbidden: Permission required to access shift-wise performance reports.' };
  }
  return { allowed: true };
}

export function registerOperationsPhase6Routes(router: Router, deps: Phase6RouterDeps): void {
  /**
   * GET /api/operations-engine/phase6/reports
   * Returns unified Performance Reports payload strictly computed by Phase 4 + Phase 5 services.
   */
  router.get(
    '/phase6/reports',
    deps.requireAnyPermission(PHASE5_REPORTS_GENERATE_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        const capabilities = buildReportCapabilities(access);
        if (!capabilities.can_generate_reports) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Report generation permission is explicitly denied for your account.',
          });
        }

        const result = await runScopedPhase6Report(db, access, req.query, req.user!.email, deps);
        if (!result.allowed) {
          return res.status(403).json({ success: false, message: result.denyMessage });
        }

        const typeCheck = checkReportTypeViewPerm(access, capabilities, result.reportType);
        if (!typeCheck.allowed) {
          return res.status(403).json({ success: false, message: typeCheck.message });
        }

        const scopedReport = applySectionPermissions(result.report, capabilities);
        const filterOptions = await loadScopedFilterOptions(db, result.scopeCheck);

        if (String(req.query.record_history || '') === '1') {
          await recordReportHistory(db, {
            report: scopedReport,
            format: 'screen',
            departmentId: result.resolvedDeptId,
            departmentName: result.resolvedDeptName,
            rowCount: getRowCountForType(scopedReport, result.reportType),
            userId: req.user!.id,
            userEmail: req.user!.email,
          });
        }

        return res.json({
          success: true,
          data: {
            ...scopedReport,
            scope: {
              mode: access.userDataScope?.scope_mode || access.scope,
              department: access.department,
            },
            permissions: capabilities,
            filter_options: filterOptions,
          },
        });
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to generate performance report.');
      }
    }
  );

  /**
   * GET /api/operations-engine/phase6/reports/export
   * Exports Employee-wise, Operation-wise, Department-wise, or Shift-wise report
   * in .xlsx, .csv, or .pdf with exact Header + Details + Footer totals.
   */
  router.get(
    '/phase6/reports/export',
    deps.requireAnyPermission(PHASE5_EXPORT_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        const capabilities = buildReportCapabilities(access);
        if (!capabilities.can_export) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Export permission is explicitly denied for your account.',
          });
        }

        const format = String(req.query.format || 'xlsx').trim().toLowerCase();
        if (!['xlsx', 'csv', 'pdf'].includes(format)) {
          return res.status(400).json({ success: false, message: 'Supported export formats: xlsx, csv, pdf.' });
        }

        const result = await runScopedPhase6Report(db, access, req.query, req.user!.email, deps);
        if (!result.allowed) {
          return res.status(403).json({ success: false, message: result.denyMessage });
        }

        const typeCheck = checkReportTypeViewPerm(access, capabilities, result.reportType);
        if (!typeCheck.allowed) {
          return res.status(403).json({ success: false, message: typeCheck.message });
        }

        const scopedReport = applySectionPermissions(result.report, capabilities);
        const table = buildPhase6ExportTable(scopedReport, result.reportType);

        await recordReportHistory(db, {
          report: scopedReport,
          format: format as 'xlsx' | 'csv' | 'pdf',
          departmentId: result.resolvedDeptId,
          departmentName: result.resolvedDeptName,
          rowCount: table.rows.length,
          userId: req.user!.id,
          userEmail: req.user!.email,
        });

        await deps.logManufacturingAudit(db, {
          req,
          actorId: req.user?.id,
          actorEmail: req.user?.email || 'system',
          entityType: 'phase6_performance_report_export',
          entityId: `${result.reportType}:${format}`,
          action: 'EXPORT',
          afterValues: {
            report_type: result.reportType,
            format,
            period_start: scopedReport.header.period_start,
            period_end: scopedReport.header.period_end,
            row_count: table.rows.length,
            overall_efficiency_pct: scopedReport.footer.overall_efficiency_pct,
          },
        });

        const fileBase = `nexora_performance_report_${result.reportType}_${scopedReport.header.period_start}_to_${scopedReport.header.period_end}`;

        if (format === 'pdf') {
          const pdfBuf = buildPhase6PdfBuffer(
            scopedReport.header,
            scopedReport.footer,
            table.pdfHeaders,
            table.pdfRows
          );
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.pdf"`);
          return res.send(pdfBuf);
        }

        if (format === 'csv') {
          const csvBuf = buildPhase6CsvBuffer(scopedReport.header, scopedReport.footer, table.rows);
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.csv"`);
          return res.send(csvBuf);
        }

        const xlsxBuf = buildPhase6XlsxBuffer(
          scopedReport.header,
          scopedReport.footer,
          table.sheetName,
          table.rows
        );
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.xlsx"`);
        return res.send(xlsxBuf);
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to export performance report.');
      }
    }
  );

  /**
   * POST /api/operations-engine/phase6/reports/print-log
   * Enforces print permission, logs metadata in performance_report_history, and returns verified printable report.
   */
  router.post(
    '/phase6/reports/print-log',
    deps.requireAnyPermission(PHASE5_PRINT_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        const capabilities = buildReportCapabilities(access);
        if (!capabilities.can_print_reports) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Print report permission is explicitly denied for your account.',
          });
        }

        const result = await runScopedPhase6Report(db, access, req.body || {}, req.user!.email, deps);
        if (!result.allowed) {
          return res.status(403).json({ success: false, message: result.denyMessage });
        }

        const typeCheck = checkReportTypeViewPerm(access, capabilities, result.reportType);
        if (!typeCheck.allowed) {
          return res.status(403).json({ success: false, message: typeCheck.message });
        }

        const scopedReport = applySectionPermissions(result.report, capabilities);
        await recordReportHistory(db, {
          report: scopedReport,
          format: 'print',
          departmentId: result.resolvedDeptId,
          departmentName: result.resolvedDeptName,
          rowCount: getRowCountForType(scopedReport, result.reportType),
          userId: req.user!.id,
          userEmail: req.user!.email,
        });

        await deps.logManufacturingAudit(db, {
          req,
          actorId: req.user?.id,
          actorEmail: req.user?.email || 'system',
          entityType: 'phase6_performance_report_print',
          entityId: result.reportType,
          action: 'PRINT',
          afterValues: {
            report_type: result.reportType,
            period_start: scopedReport.header.period_start,
            period_end: scopedReport.header.period_end,
            row_count: getRowCountForType(scopedReport, result.reportType),
          },
        });

        return res.json({ success: true, data: scopedReport });
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to prepare printable performance report.');
      }
    }
  );

  /**
   * GET /api/operations-engine/phase6/reports/history
   * Returns metadata-only report generation history strictly isolated by user/department scope.
   */
  router.get(
    '/phase6/reports/history',
    deps.requireAnyPermission(PHASE5_REPORT_HISTORY_PERMS),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = deps.resolveOperationsAccess(req);
        if (!hasAnyPerm(access, PHASE5_REPORT_HISTORY_PERMS, 'performance.report_history.view')) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: Report history permission is explicitly denied for your account.',
          });
        }

        const requestedDeptId = parsePositiveInt(req.query.department_id);
        const scopeCheck = await deps.enforceOperationsScope(db, access, requestedDeptId);
        if (!scopeCheck.allowed) {
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }

        const params: any[] = [];
        const where: string[] = ['1=1'];

        if (access.scope === 'self') {
          params.push(req.user!.id);
          where.push(`generated_by_user_id = $${params.length}`);
        } else if (scopeCheck.departmentId) {
          params.push(scopeCheck.departmentId);
          where.push(`department_id = $${params.length}`);
        } else if (scopeCheck.allowedDepartmentIds && scopeCheck.allowedDepartmentIds.length > 0) {
          params.push(scopeCheck.allowedDepartmentIds);
          where.push(`department_id = ANY($${params.length}::int[])`);
        } else if (access.scope === 'department' && !access.isSuperAdmin && access.department) {
          params.push(access.department.trim().toLowerCase());
          where.push(`LOWER(COALESCE(department_name, '')) = $${params.length}`);
        }

        if (req.query.report_type && req.query.report_type !== 'all') {
          params.push(String(req.query.report_type).trim().toLowerCase());
          where.push(`report_type = $${params.length}`);
        }
        if (req.query.format && req.query.format !== 'all') {
          params.push(String(req.query.format).trim().toLowerCase());
          where.push(`format = $${params.length}`);
        }

        const resRows = await db
          .query(
            `SELECT id, report_name, report_type, period_preset, period_start, period_end,
                    department_id, department_name, format, row_count,
                    evaluated_employee_count, total_completed_units, overall_efficiency_pct,
                    filter_summary, generated_by_email, generation_status, created_at
             FROM performance_report_history
             WHERE ${where.join(' AND ')}
             ORDER BY created_at DESC, id DESC
             LIMIT 150`,
            params
          )
          .catch((err: any) => {
            if (err?.code === '42P01') return { rows: [] };
            throw err;
          });

        return res.json({ success: true, data: resRows.rows || [] });
      } catch (err: any) {
        return deps.sendApiError(res, err, 'Failed to load performance report history.');
      }
    }
  );
}
