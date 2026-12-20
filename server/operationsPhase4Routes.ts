/**
 * NEXORA ERP — Phase 4 Employee Performance Calculation Engine API Routes
 *
 * All calculations execute inside server/services/performanceCalculationEngine.ts
 * over verified PostgreSQL tables. Strictly enforces authentication, granular RBAC
 * permissions, and company/department/self scope isolation.
 */

import type { Router, Response, NextFunction } from 'express';
import { getDb, type DbClientLike } from './db';
import { isValidIsoDate } from './security/redaction';
import {
  DEFAULT_PHASE4_CATEGORIES,
  DEFAULT_PHASE4_POLICY,
  evaluatePhase4PerformanceFromDb,
  normalizePhase4Policy,
  persistPhase4CalculationRun,
  type CalculationPeriodType,
} from './services/performanceCalculationEngine';
import { parsePauseHistory } from './services/hardwareWorkCompletionService';
import type { OperationsAccessContext } from './operationsPerformanceRoutes';
import type { AuthenticatedRequest } from '../server';

export interface Phase4RouterDeps {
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
    requestedEmployeeId?: number
  ) => Promise<{
    allowed: boolean;
    denyMessage?: string;
    departmentId?: number;
    employeeId?: number;
    allowedDepartmentIds?: number[];
    allowedEmployeeIds?: number[];
  }>;
}

const PHASE4_VIEW_PERMS = [
  'performance.calculations.view',
  'performance.operations_breakdown.view',
  'performance.department_breakdown.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
  'performance.view_self',
  'reports.employee_performance.view',
];

const PHASE4_FLAG_VIEW_PERMS = [
  'performance.flags.view',
  'performance.flags.review',
  'performance.calculations.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
];

const PHASE4_FLAG_REVIEW_PERMS = [
  'performance.flags.review',
  'operations.production.correct',
  'operations.downtime.approve',
  'operations.rewards.manage',
];

const PHASE4_RECALC_PERMS = [
  'performance.recalculate',
  'operations.rewards.manage',
];

const PHASE4_CALC_HISTORY_PERMS = [
  'performance.calculation_history.view',
  'performance.recalculate',
  'performance.calculations.view',
  'operations.performance.view',
  'performance.view',
  'performance.view_department',
];

const PHASE4_POLICY_MANAGE_PERMS = [
  'performance.thresholds.manage',
  'operations.rewards.manage',
];

function resolvePhase4Period(query: any): {
  period_type: CalculationPeriodType;
  period_start: string;
  period_end: string;
} {
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const rawPeriod = String(query?.period || query?.period_type || 'daily').toLowerCase();
  const validPeriods: CalculationPeriodType[] = ['daily', 'weekly', 'monthly', 'shift', 'custom'];
  const periodType: CalculationPeriodType = (validPeriods.includes(rawPeriod as CalculationPeriodType)
    ? rawPeriod
    : 'daily') as CalculationPeriodType;

  const rawStart = query?.start_date ? String(query.start_date).trim() : '';
  const rawEnd = query?.end_date ? String(query.end_date).trim() : '';

  if ((periodType === 'custom' || rawStart) && isValidIsoDate(rawStart)) {
    const endDate = rawEnd && isValidIsoDate(rawEnd) ? rawEnd : todayStr;
    return {
      period_type: periodType,
      period_start: rawStart <= endDate ? rawStart : endDate,
      period_end: rawStart <= endDate ? endDate : rawStart,
    };
  }
  if (periodType === 'weekly') {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - 6);
    return { period_type: 'weekly', period_start: d.toISOString().slice(0, 10), period_end: todayStr };
  }
  if (periodType === 'monthly') {
    return { period_type: 'monthly', period_start: `${todayStr.slice(0, 7)}-01`, period_end: todayStr };
  }
  if (periodType === 'shift') {
    const shiftDate = rawStart && isValidIsoDate(rawStart) ? rawStart : todayStr;
    return { period_type: 'shift', period_start: shiftDate, period_end: shiftDate };
  }
  return { period_type: 'daily', period_start: todayStr, period_end: todayStr };
}

export function registerOperationsPhase4Routes(router: Router, deps: Phase4RouterDeps): void {
  const {
    requireAnyPermission,
    sendApiError,
    logManufacturingAudit,
    resolveOperationsAccess,
    enforceOperationsScope,
  } = deps;

  // 1. Live / on-demand calculation over verified PostgreSQL records
  router.get('/phase4/calculate', requireAnyPermission(PHASE4_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const reqDeptId = req.query.department_id ? Number(req.query.department_id) : undefined;
      const reqEmpId = req.query.employee_id ? Number(req.query.employee_id) : undefined;

      const scopeCheck = await enforceOperationsScope(db, access, reqDeptId, reqEmpId);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const { period_type, period_start, period_end } = resolvePhase4Period(req.query);
      const output = await evaluatePhase4PerformanceFromDb(db, {
        period_type,
        period_start,
        period_end,
        employee_id: scopeCheck.employeeId,
        allowed_employee_ids: scopeCheck.allowedEmployeeIds,
        department_id: scopeCheck.departmentId,
        allowed_department_ids: scopeCheck.allowedDepartmentIds,
        operation_id: req.query.operation_id ? Number(req.query.operation_id) : undefined,
        shift_id: req.query.shift_id ? Number(req.query.shift_id) : undefined,
        team_name: req.query.team_name ? String(req.query.team_name) : undefined,
        line_name: req.query.line_name ? String(req.query.line_name) : undefined,
      });

      const canViewDeptBreakdown =
        access.scope !== 'self' &&
        (access.isSuperAdmin ||
          access.permissions.has('performance.department_breakdown.view') ||
          access.permissions.has('operations.performance.view') ||
          access.permissions.has('performance.view') ||
          access.permissions.has('performance.view_department'));

      const canViewOpsBreakdown =
        access.isSuperAdmin ||
        access.permissions.has('performance.operations_breakdown.view') ||
        access.permissions.has('operations.performance.view') ||
        access.permissions.has('performance.view') ||
        access.permissions.has('performance.view_department') ||
        access.permissions.has('performance.view_self');

      const canViewFlags =
        access.scope !== 'self' &&
        (access.isSuperAdmin ||
          PHASE4_FLAG_VIEW_PERMS.some((p) => access.permissions.has(p)));

      return res.json({
        success: true,
        data: {
          ...output,
          access_scope: access.scope,
          operation_summary: canViewOpsBreakdown ? output.operation_summary : [],
          department_summary: canViewDeptBreakdown ? output.department_summary : [],
          flags: canViewFlags
            ? output.flags
            : output.flags.filter((f) => scopeCheck.employeeId && f.employee_id === scopeCheck.employeeId),
          incomplete_or_excluded_records:
            access.scope === 'self'
              ? output.incomplete_or_excluded_records.filter(
                  (r) => scopeCheck.employeeId && r.employee_id === scopeCheck.employeeId
                )
              : output.incomplete_or_excluded_records,
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to run Phase 4 employee performance calculation.');
    }
  });

  // 2. Recalculate & persist auditable calculation run snapshot + review flags
  router.post('/phase4/recalculate', requireAnyPermission(PHASE4_RECALC_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      if (!access.isSuperAdmin && access.deniedPermissions?.has('performance.recalculate')) {
        client.release();
        return res.status(403).json({ success: false, message: 'Forbidden: Performance recalculation permission is explicitly denied for your account.' });
      }
      if (access.scope === 'self') {
        client.release();
        return res.status(403).json({ success: false, message: 'Self-service users cannot execute recalculation runs.' });
      }

      const body = req.body || {};
      const reqDeptId = body.department_id ? Number(body.department_id) : undefined;
      const reqEmpId = body.employee_id ? Number(body.employee_id) : undefined;
      const scopeCheck = await enforceOperationsScope(db, access, reqDeptId, reqEmpId);
      if (!scopeCheck.allowed) {
        client.release();
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const { period_type, period_start, period_end } = resolvePhase4Period(body);
      const filters = {
        period_type,
        period_start,
        period_end,
        employee_id: scopeCheck.employeeId,
        allowed_employee_ids: scopeCheck.allowedEmployeeIds,
        department_id: scopeCheck.departmentId,
        allowed_department_ids: scopeCheck.allowedDepartmentIds,
        operation_id: body.operation_id ? Number(body.operation_id) : undefined,
        shift_id: body.shift_id ? Number(body.shift_id) : undefined,
        team_name: body.team_name ? String(body.team_name) : undefined,
        line_name: body.line_name ? String(body.line_name) : undefined,
      };

      const output = await evaluatePhase4PerformanceFromDb(db, filters);

      await client.query('BEGIN');
      const saved = await persistPhase4CalculationRun(client, {
        output,
        filters,
        triggeredBy: req.user!.email,
        triggerSource: body.trigger_source === 'api' ? 'api' : 'recalculation',
        notes: body.notes ? String(body.notes).trim() : '',
      });

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'PerformanceCalculationRun',
        entityId: saved.run.run_uid || saved.run.id,
        action: 'PHASE4_PERFORMANCE_RECALCULATED',
        reason: body.notes ? String(body.notes).trim() : `Recalculated ${period_type} (${period_start} to ${period_end})`,
        afterValues: {
          run_uid: saved.run.run_uid,
          period_type,
          period_start,
          period_end,
          results_count: saved.results_count,
          flags_count: saved.flags_count,
          policy_version: output.policy.version_number,
        },
      });
      await client.query('COMMIT');

      return res.status(201).json({
        success: true,
        message: `Performance recalculation saved (${saved.results_count} employees, ${saved.flags_count} flags).`,
        data: {
          run: saved.run,
          output,
        },
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to recalculate and persist Phase 4 performance run.');
    } finally {
      client.release();
    }
  });

  // 3. List & inspect historical Phase 4 calculation runs
  router.get('/phase4/runs', requireAnyPermission(PHASE4_CALC_HISTORY_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      if (!access.isSuperAdmin && access.deniedPermissions?.has('performance.calculation_history.view')) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Calculation history permission is explicitly denied for your account.',
        });
      }
      if (access.scope === 'self') {
        return res.status(403).json({
          success: false,
          message: 'Self-service users cannot access organization calculation runs.',
        });
      }
      const scopeCheck = await enforceOperationsScope(
        db,
        access,
        req.query.department_id ? Number(req.query.department_id) : undefined
      );
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const params: any[] = [];
      let sql = `SELECT * FROM performance_calculation_runs WHERE 1=1`;
      if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        sql += ` AND department_id = $${params.length}`;
      }
      sql += ` ORDER BY created_at DESC, id DESC LIMIT 100`;
      const rows = await db.query(sql, params).catch(() => ({ rows: [] }));
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load Phase 4 calculation runs.');
    }
  });

  router.get('/phase4/runs/:id', requireAnyPermission(PHASE4_CALC_HISTORY_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      if (!access.isSuperAdmin && access.deniedPermissions?.has('performance.calculation_history.view')) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Calculation history permission is explicitly denied for your account.',
        });
      }
      const runId = Number(req.params.id);
      if (!Number.isFinite(runId) || runId <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid calculation run ID.' });
      }
      const scopeCheck = await enforceOperationsScope(db, access);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }

      const runRes = await db.query(`SELECT * FROM performance_calculation_runs WHERE id = $1 LIMIT 1`, [runId]);
      if (!runRes.rows || runRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Calculation run not found.' });
      }

      const rParams: any[] = [runId];
      let rWhere = `run_id = $1`;
      if (scopeCheck.employeeId) {
        rParams.push(scopeCheck.employeeId);
        rWhere += ` AND employee_id = $${rParams.length}`;
      } else if (scopeCheck.allowedEmployeeIds?.length) {
        rParams.push(scopeCheck.allowedEmployeeIds);
        rWhere += ` AND employee_id = ANY($${rParams.length}::int[])`;
      }
      if (scopeCheck.departmentId) {
        rParams.push(scopeCheck.departmentId);
        rWhere += ` AND department_id = $${rParams.length}`;
      } else if (scopeCheck.allowedDepartmentIds?.length) {
        rParams.push(scopeCheck.allowedDepartmentIds);
        rWhere += ` AND department_id = ANY($${rParams.length}::int[])`;
      }

      const resultsRes = await db.query(
        `SELECT * FROM performance_calculation_results WHERE ${rWhere} ORDER BY employee_id ASC`,
        rParams
      );
      const flagsRes =
        access.scope === 'self'
          ? { rows: [] }
          : await db.query(
              `SELECT * FROM performance_calculation_flags WHERE ${rWhere} ORDER BY severity ASC, id DESC`,
              rParams
            );

      return res.json({
        success: true,
        data: {
          run: runRes.rows[0],
          results: resultsRes.rows || [],
          flags: flagsRes.rows || [],
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load calculation run details.');
    }
  });

  // 4. Persisted Review Flags Queue & Flag Resolution
  router.get('/phase4/flags', requireAnyPermission(PHASE4_FLAG_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      if (!access.isSuperAdmin && access.deniedPermissions?.has('performance.flags.view')) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Review flags permission is explicitly denied for your account.',
        });
      }
      if (access.scope === 'self') {
        return res.status(403).json({
          success: false,
          message: 'Self-service users cannot view organization review flag queues.',
        });
      }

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
        SELECT f.*,
               TRIM(COALESCE(pe.first_name, '') || ' ' || COALESCE(pe.last_name, '')) AS employee_name,
               pe.department_id,
               mo.operation_code,
               mo.name AS operation_name
        FROM performance_calculation_flags f
        LEFT JOIN performance_employees pe ON pe.id = f.employee_id
        LEFT JOIN manufacturing_operations mo ON mo.id = f.operation_id
        WHERE 1=1
      `;

      if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        sql += ` AND pe.department_id = $${params.length}`;
      } else if (scopeCheck.allowedDepartmentIds?.length) {
        params.push(scopeCheck.allowedDepartmentIds);
        sql += ` AND pe.department_id = ANY($${params.length}::int[])`;
      }
      if (scopeCheck.employeeId) {
        params.push(scopeCheck.employeeId);
        sql += ` AND f.employee_id = $${params.length}`;
      } else if (scopeCheck.allowedEmployeeIds?.length) {
        params.push(scopeCheck.allowedEmployeeIds);
        sql += ` AND f.employee_id = ANY($${params.length}::int[])`;
      }

      if (req.query.review_status && req.query.review_status !== 'all') {
        params.push(String(req.query.review_status));
        sql += ` AND f.review_status = $${params.length}`;
      }
      if (req.query.severity && req.query.severity !== 'all') {
        params.push(String(req.query.severity));
        sql += ` AND f.severity = $${params.length}`;
      }
      sql += ` ORDER BY CASE WHEN f.review_status = 'open' THEN 0 ELSE 1 END, f.created_at DESC, f.id DESC LIMIT 250`;

      const rows = await db.query(sql, params).catch(() => ({ rows: [] }));
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch performance calculation flags.');
    }
  });

  router.post('/phase4/flags/:id/review', requireAnyPermission(PHASE4_FLAG_REVIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      if (access.scope === 'self') {
        client.release();
        return res.status(403).json({ success: false, message: 'Forbidden: self-service accounts cannot review calculation flags.' });
      }
      const flagId = Number(req.params.id);
      if (!Number.isFinite(flagId) || flagId <= 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid flag ID.' });
      }

      const { review_status, resolution_notes } = req.body || {};
      const nextStatus = String(review_status || 'acknowledged').trim().toLowerCase();
      if (!['open', 'acknowledged', 'corrected', 'dismissed'].includes(nextStatus)) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid review_status.' });
      }

      await client.query('BEGIN');
      const existing = await client.query(`SELECT * FROM performance_calculation_flags WHERE id = $1 LIMIT 1`, [flagId]);
      if (!existing.rows || existing.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Calculation flag not found.' });
      }
      const flagRow = existing.rows[0];
      if (flagRow.employee_id) {
        const sc = await enforceOperationsScope(client, access, undefined, Number(flagRow.employee_id));
        if (!sc.allowed) {
          await client.query('ROLLBACK');
          return res.status(403).json({ success: false, message: sc.denyMessage });
        }
      }

      const upd = await client.query(
        `UPDATE performance_calculation_flags
         SET review_status = $1,
             reviewed_by = $2,
             reviewed_at = NOW(),
             resolution_notes = $3
         WHERE id = $4
         RETURNING *`,
        [nextStatus, req.user!.email, String(resolution_notes || '').trim(), flagId]
      );

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'PerformanceCalculationFlag',
        entityId: flagId,
        action: 'PHASE4_FLAG_REVIEWED',
        reason: String(resolution_notes || '').trim(),
        beforeValues: { review_status: flagRow.review_status },
        afterValues: { review_status: nextStatus, resolution_notes: String(resolution_notes || '').trim() },
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: `Flag marked as '${nextStatus}'.`, data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to review calculation flag.');
    } finally {
      client.release();
    }
  });

  // 5. Approve or reject an operator pause entry on task_time_sessions (preserves raw paused/resumed timestamps)
  router.post('/task-sessions/:id/pause-review', requireAnyPermission(PHASE4_FLAG_REVIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      if (access.scope === 'self') {
        client.release();
        return res.status(403).json({ success: false, message: 'Forbidden: self-service accounts cannot approve pauses.' });
      }
      const sessionId = Number(req.params.id);
      if (!Number.isFinite(sessionId) || sessionId <= 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid work cycle session ID.' });
      }

      const { pause_index, paused_at, decision, category, review_notes } = req.body || {};
      const nextStatus = decision === 'reject' || decision === 'rejected' ? 'rejected' : 'approved';

      await client.query('BEGIN');
      const curRes = await client.query(`SELECT * FROM task_time_sessions WHERE id = $1 LIMIT 1 FOR UPDATE`, [sessionId]);
      if (!curRes.rows || curRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Work cycle session not found.' });
      }
      const session = curRes.rows[0];
      const sc = await enforceOperationsScope(client, access, undefined, Number(session.employee_id));
      if (!sc.allowed) {
        await client.query('ROLLBACK');
        return res.status(403).json({ success: false, message: sc.denyMessage });
      }

      const hist = parsePauseHistory(session.pause_history);
      if (hist.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'No pause history entries exist on this work cycle.' });
      }

      let targetIdx = Number.isInteger(Number(pause_index)) ? Number(pause_index) : -1;
      if (targetIdx < 0 && paused_at) {
        const targetIso = new Date(paused_at).toISOString();
        targetIdx = hist.findIndex((h) => h.paused_at === paused_at || (h.paused_at && new Date(h.paused_at).toISOString() === targetIso));
      }
      if (targetIdx < 0 || targetIdx >= hist.length) {
        targetIdx = hist.length - 1;
      }

      const beforeEntry = { ...hist[targetIdx] };
      hist[targetIdx] = {
        ...hist[targetIdx],
        category: category ? String(category).trim() : hist[targetIdx].category || 'supervisor_approved',
        approval_status: nextStatus,
        approved_by: req.user!.email,
        approved_at: new Date().toISOString(),
        review_notes: review_notes ? String(review_notes).trim() : hist[targetIdx].review_notes || '',
      };

      // Recompute approved excluded_pause_seconds cleanly without mutating timestamps
      const approvedSecs = hist.reduce((sum, item) => {
        if (item.approval_status !== 'approved') return sum;
        if (Number.isFinite(Number(item.duration_seconds))) {
          return sum + Math.max(0, Math.round(Number(item.duration_seconds)));
        }
        if (item.paused_at && item.resumed_at) {
          const d = Math.round((new Date(item.resumed_at).getTime() - new Date(item.paused_at).getTime()) / 1000);
          return sum + Math.max(0, d);
        }
        return sum;
      }, 0);

      const upd = await client.query(
        `UPDATE task_time_sessions
         SET pause_history = $1::jsonb,
             excluded_pause_seconds = $2,
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [JSON.stringify(hist), approvedSecs, sessionId]
      );

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'TaskTimeSessionPause',
        entityId: `${sessionId}:${targetIdx}`,
        action: 'PHASE4_PAUSE_REVIEWED',
        reason: String(review_notes || '').trim(),
        beforeValues: beforeEntry,
        afterValues: hist[targetIdx],
      });

      await client.query('COMMIT');
      return res.json({
        success: true,
        message: `Pause entry #${targetIdx + 1} marked as ${nextStatus}.`,
        data: upd.rows[0],
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to review work cycle pause entry.');
    } finally {
      client.release();
    }
  });

  // 6. Get & Update Configurable Minimum Thresholds, Pause Rules & Performance Categories
  router.get('/phase4/policy', requireAnyPermission(PHASE4_VIEW_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const polRes = await db
        .query(`SELECT * FROM performance_scoring_policies WHERE is_active = TRUE ORDER BY updated_at DESC, id DESC LIMIT 1`)
        .catch(() => ({ rows: [] }));
      const policy = normalizePhase4Policy(polRes.rows?.[0] || null);
      return res.json({ success: true, data: policy });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load Phase 4 calculation policy.');
    }
  });

  router.put('/phase4/policy', requireAnyPermission(PHASE4_POLICY_MANAGE_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      if (access.scope === 'self') {
        client.release();
        return res.status(403).json({ success: false, message: 'Forbidden: insufficient privileges to modify calculation policy.' });
      }

      const body = req.body || {};
      const minUnits = Number(body.min_completed_units ?? DEFAULT_PHASE4_POLICY.min_completed_units);
      const minProdMins = Number(body.min_productive_minutes ?? DEFAULT_PHASE4_POLICY.min_productive_minutes);
      const minCycles = Number(body.min_completed_cycles ?? DEFAULT_PHASE4_POLICY.min_completed_cycles);
      const fastRatio = Number(body.fast_cycle_threshold_ratio ?? DEFAULT_PHASE4_POLICY.fast_cycle_threshold_ratio);
      const slowRatio = Number(body.slow_cycle_threshold_ratio ?? DEFAULT_PHASE4_POLICY.slow_cycle_threshold_ratio);
      const repFast = Number(body.repeated_fast_cycle_count ?? DEFAULT_PHASE4_POLICY.repeated_fast_cycle_count);

      if (!Number.isFinite(minUnits) || minUnits < 0 || !Number.isFinite(minProdMins) || minProdMins < 0 || !Number.isFinite(minCycles) || minCycles < 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'Minimum data thresholds must be zero or positive numbers.' });
      }
      if (!Number.isFinite(fastRatio) || fastRatio < 0.05 || fastRatio > 0.95) {
        client.release();
        return res.status(400).json({ success: false, message: 'Fast cycle threshold ratio must be between 0.05 and 0.95.' });
      }
      if (!Number.isFinite(slowRatio) || slowRatio < 1.2 || slowRatio > 20) {
        client.release();
        return res.status(400).json({ success: false, message: 'Slow cycle threshold ratio must be between 1.2 and 20.' });
      }
      if (!Number.isInteger(repFast) || repFast < 2 || repFast > 25) {
        client.release();
        return res.status(400).json({ success: false, message: 'Repeated fast cycle count must be an integer between 2 and 25.' });
      }

      const rawCats = Array.isArray(body.efficiency_categories) ? body.efficiency_categories : DEFAULT_PHASE4_CATEGORIES;
      if (rawCats.length === 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'At least one performance category band is required.' });
      }
      const normalized = normalizePhase4Policy({
        ...body,
        min_completed_units: Math.floor(minUnits),
        min_productive_minutes: minProdMins,
        min_completed_cycles: Math.floor(minCycles),
        only_exclude_approved_pauses: body.only_exclude_approved_pauses === undefined ? true : Boolean(body.only_exclude_approved_pauses),
        approved_pause_categories: Array.isArray(body.approved_pause_categories)
          ? body.approved_pause_categories
          : DEFAULT_PHASE4_POLICY.approved_pause_categories,
        efficiency_categories: rawCats,
        fast_cycle_threshold_ratio: fastRatio,
        slow_cycle_threshold_ratio: slowRatio,
        repeated_fast_cycle_count: repFast,
      });

      await client.query('BEGIN');
      const curRes = await client.query(
        `SELECT * FROM performance_scoring_policies WHERE is_active = TRUE ORDER BY updated_at DESC, id DESC LIMIT 1`
      );
      let updatedRow: any = null;
      if (curRes.rows && curRes.rows.length > 0) {
        const cur = curRes.rows[0];
        const nextVer = Number(cur.version_number || 1) + 1;
        const upd = await client.query(
          `UPDATE performance_scoring_policies
           SET version_number = $1,
               min_completed_units = $2,
               min_productive_minutes = $3,
               min_completed_cycles = $4,
               only_exclude_approved_pauses = $5,
               approved_pause_categories = $6::jsonb,
               efficiency_categories = $7::jsonb,
               fast_cycle_threshold_ratio = $8,
               slow_cycle_threshold_ratio = $9,
               repeated_fast_cycle_count = $10,
               updated_by = $11,
               updated_at = NOW()
           WHERE id = $12
           RETURNING *`,
          [
            nextVer,
            normalized.min_completed_units,
            normalized.min_productive_minutes,
            normalized.min_completed_cycles,
            normalized.only_exclude_approved_pauses,
            JSON.stringify(normalized.approved_pause_categories),
            JSON.stringify(normalized.efficiency_categories),
            normalized.fast_cycle_threshold_ratio,
            normalized.slow_cycle_threshold_ratio,
            normalized.repeated_fast_cycle_count,
            req.user!.email,
            cur.id,
          ]
        );
        updatedRow = upd.rows[0];
      } else {
        const ins = await client.query(
          `INSERT INTO performance_scoring_policies
           (policy_name, version_number, productivity_weight, quality_weight, consistency_weight,
            min_completed_units, min_productive_minutes, min_completed_cycles, only_exclude_approved_pauses,
            approved_pause_categories, efficiency_categories, fast_cycle_threshold_ratio, slow_cycle_threshold_ratio,
            repeated_fast_cycle_count, is_active, updated_by, created_at, updated_at)
           VALUES ($1, 1, 60.00, 25.00, 15.00, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, TRUE, $11, NOW(), NOW())
           RETURNING *`,
          [
            normalized.policy_name,
            normalized.min_completed_units,
            normalized.min_productive_minutes,
            normalized.min_completed_cycles,
            normalized.only_exclude_approved_pauses,
            JSON.stringify(normalized.approved_pause_categories),
            JSON.stringify(normalized.efficiency_categories),
            normalized.fast_cycle_threshold_ratio,
            normalized.slow_cycle_threshold_ratio,
            normalized.repeated_fast_cycle_count,
            req.user!.email,
          ]
        );
        updatedRow = ins.rows[0];
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'Phase4CalculationPolicy',
        entityId: updatedRow.id,
        action: 'PHASE4_CALCULATION_POLICY_UPDATED',
        afterValues: normalized,
      });

      await client.query('COMMIT');
      return res.json({
        success: true,
        message: 'Phase 4 calculation thresholds and categories saved.',
        data: normalizePhase4Policy(updatedRow),
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to update Phase 4 calculation policy.');
    } finally {
      client.release();
    }
  });
}
