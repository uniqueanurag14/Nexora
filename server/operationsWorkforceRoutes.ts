/**
 * NEXORA ERP — Workforce Shifts, Assignment History, Hardware Mappings/Simulator,
 * Downtime Lifecycle, Quality Workflow Integration & Overtime Management Routes
 *
 * Mounted under /api/operations-engine alongside core & Phase 1 extension routes.
 * 100% PostgreSQL-backed (zero seed/dummy records, parameterized queries, full audit trails).
 */

import { Router, Response, NextFunction } from 'express';
import * as XLSX from 'xlsx';
import { getDb, DbClientLike } from './db';
import {
  calculateQualityMetrics,
  calculateOvertimePerformanceSummary,
  computeNonOverlappingDowntimeMinutes,
  splitOvertimeBoundaryMinutes,
  round2,
  round4,
} from './services/manufacturingEngine';
import type { AuthenticatedRequest } from '../server';
import type { OperationsAccessContext } from './operationsPerformanceRoutes';
import { store } from './store';

export interface WorkforceRouteDeps {
  requirePermission: (code: string) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requireAnyPermission: (codes: string[]) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  READ_SCOPED_PERMS: string[];
  sendApiError: (res: Response, err: any, fallbackMessage: string) => any;
  generateAutoCode: (
    client: DbClientLike,
    lockKey: number,
    table: string,
    column: string,
    prefix: string,
    padLen?: number
  ) => Promise<string>;
  logManufacturingAudit: (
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
  ) => Promise<void>;
  processHardwareButtonEvent: (
    payload: any,
    dbOverride?: { connect: () => Promise<DbClientLike> }
  ) => Promise<{
    httpStatus: number;
    success: boolean;
    is_duplicate: boolean;
    exception_queued: boolean;
    led_indicator: 'green' | 'red';
    led_reason: string;
    db_committed: boolean;
    message: string;
    data: any;
  }>;
  resolveApplicableStandardTime: (
    historyRows: any[],
    operationId: number,
    productId: number | null,
    eventTimestamp: Date | string,
    fallbackMinutes: number
  ) => number;
  loadActiveScoringPolicy: (db: { query: DbClientLike['query'] }) => Promise<any>;
  resolveOperationsAccess: (req: AuthenticatedRequest) => OperationsAccessContext;
  enforceOperationsScope: (
    db: { query: DbClientLike['query'] },
    access: OperationsAccessContext,
    requestedDepartmentId?: number,
    requestedEmployeeId?: number
  ) => Promise<{ allowed: boolean; denyMessage?: string; departmentId?: number; employeeId?: number }>;
}

function buildSimplePdfBuffer(title: string, lines: string[]): Buffer {
  const safePdfText = (s: string) =>
    String(s || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const maxLines = lines.slice(0, 48);
  const contentParts: string[] = [
    'BT',
    '/F1 13 Tf',
    '40 795 Td',
    `(${safePdfText(title)}) Tj`,
    '/F1 8.5 Tf',
    '0 -20 Td',
  ];
  for (const line of maxLines) {
    contentParts.push(`(${safePdfText(line)}) Tj`);
    contentParts.push('0 -14 Td');
  }
  contentParts.push('ET');
  const stream = contentParts.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

export function registerOperationsWorkforceRoutes(router: Router, deps: WorkforceRouteDeps): void {
  const {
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
  } = deps;

  // =========================================================================
  // 1. SHIFTS & WORKING TIME — EMPLOYEE SHIFT SCHEDULES & SUMMARY
  // =========================================================================
  router.get(
    '/shifts/working-time-summary',
    requireAnyPermission(['operations.shifts.view', ...READ_SCOPED_PERMS]),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const [shiftsRes, empShiftRes, activeDtRes, openExcRes, otTodayRes] = await Promise.all([
          db.query(`SELECT id, shift_code, name, start_time, end_time, gross_minutes, break_minutes, available_productive_minutes, is_overnight, is_active, working_days, breaks FROM manufacturing_shifts ORDER BY shift_code ASC`),
          db
            .query(`SELECT COUNT(DISTINCT employee_id)::int AS cnt FROM employee_shift_assignments WHERE is_active = TRUE AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)`)
            .catch(() => ({ rows: [{ cnt: 0 }] })),
          db
            .query(`SELECT COUNT(*)::int AS active_count, COALESCE(SUM(duration_minutes), 0)::numeric AS today_minutes FROM production_downtime_logs WHERE status = 'active' OR (start_at >= CURRENT_DATE AND status <> 'rejected')`)
            .catch(() => ({ rows: [{ active_count: 0, today_minutes: 0 }] })),
          db
            .query(`SELECT COUNT(*)::int AS cnt FROM hardware_production_events WHERE processing_status IN ('exception_unassigned', 'exception_ambiguous', 'exception_expired_assignment', 'invalid_hardware', 'inactive_hardware', 'rejected_inactive', 'invalid_operation', 'invalid_timestamp', 'missing_production_ref')`)
            .catch(() => ({ rows: [{ cnt: 0 }] })),
          db
            .query(`SELECT COUNT(*)::int AS today_count, COUNT(*) FILTER (WHERE status = 'requested')::int AS pending_count FROM employee_overtime_records WHERE overtime_date = CURRENT_DATE OR status = 'requested'`)
            .catch(() => ({ rows: [{ today_count: 0, pending_count: 0 }] })),
        ]);

        const shifts = shiftsRes.rows || [];
        const activeShifts = shifts.filter((s: any) => s.is_active !== false);

        return res.json({
          success: true,
          data: {
            active_shifts_count: activeShifts.length,
            total_shifts_count: shifts.length,
            employees_assigned_to_shifts: Number(empShiftRes.rows?.[0]?.cnt || 0),
            active_downtime_count: Number(activeDtRes.rows?.[0]?.active_count || 0),
            today_downtime_minutes: round2(Number(activeDtRes.rows?.[0]?.today_minutes || 0)),
            open_exceptions_count: Number(openExcRes.rows?.[0]?.cnt || 0),
            overtime_today_count: Number(otTodayRes.rows?.[0]?.today_count || 0),
            overtime_pending_count: Number(otTodayRes.rows?.[0]?.pending_count || 0),
            shifts,
          },
        });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to load shifts & working time summary.');
      }
    }
  );

  router.get(
    '/shifts/:id/employees',
    requireAnyPermission(['operations.shifts.view', ...READ_SCOPED_PERMS]),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const shiftId = Number(req.params.id);
        const rows = await db.query(
          `SELECT esa.*, pe.emp_id, pe.first_name, pe.last_name, pe.department, pe.hardware_id, pe.is_active AS employee_active,
                  ms.shift_code, ms.name AS shift_name, ms.start_time, ms.end_time
           FROM employee_shift_assignments esa
           JOIN performance_employees pe ON pe.id = esa.employee_id
           JOIN manufacturing_shifts ms ON ms.id = esa.shift_id
           WHERE esa.shift_id = $1
           ORDER BY esa.is_active DESC, esa.effective_from DESC, esa.id DESC`,
          [shiftId]
        );
        return res.json({ success: true, data: rows.rows || [] });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to fetch employees assigned to shift.');
      }
    }
  );

  router.post(
    '/shifts/:id/employees',
    requireAnyPermission(['operations.shifts.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const shiftId = Number(req.params.id);
        const { employee_id, effective_from, effective_to, notes } = req.body || {};
        if (!Number.isInteger(shiftId) || shiftId <= 0 || !employee_id) {
          client.release();
          return res.status(400).json({ success: false, message: 'Valid shift and employee are required.' });
        }
        const effFrom = effective_from ? String(effective_from).slice(0, 10) : new Date().toISOString().slice(0, 10);
        const effTo = effective_to ? String(effective_to).slice(0, 10) : null;
        if (effTo && effTo < effFrom) {
          client.release();
          return res.status(400).json({ success: false, message: 'Effective end date must be on or after start date.' });
        }

        await client.query('BEGIN');
        const shiftRes = await client.query(`SELECT * FROM manufacturing_shifts WHERE id = $1 LIMIT 1`, [shiftId]);
        if (!shiftRes.rows || shiftRes.rows.length === 0 || shiftRes.rows[0].is_active === false) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Shift not found or inactive.' });
        }
        const empRes = await client.query(`SELECT id, emp_id, is_active FROM performance_employees WHERE id = $1 LIMIT 1`, [Number(employee_id)]);
        if (!empRes.rows || empRes.rows.length === 0 || empRes.rows[0].is_active === false) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Active performance employee not found.' });
        }

        // Prevent overlapping active shift schedules for the same employee
        const overlapRes = await client.query(
          `SELECT esa.id, ms.name AS shift_name, esa.effective_from, esa.effective_to
           FROM employee_shift_assignments esa
           JOIN manufacturing_shifts ms ON ms.id = esa.shift_id
           WHERE esa.employee_id = $1
             AND esa.is_active = TRUE
             AND esa.effective_from <= COALESCE($3::date, '9999-12-31'::date)
             AND COALESCE(esa.effective_to, '9999-12-31'::date) >= $2::date
           LIMIT 1`,
          [Number(employee_id), effFrom, effTo]
        );
        if (overlapRes.rows && overlapRes.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message: `Schedule conflict: Employee is already assigned to shift "${overlapRes.rows[0].shift_name}" during this date range.`,
          });
        }

        const ins = await client.query(
          `INSERT INTO employee_shift_assignments
           (employee_id, shift_id, effective_from, effective_to, is_active, assigned_by, notes, created_at, updated_at)
           VALUES ($1, $2, $3::date, $4::date, TRUE, $5, $6, NOW(), NOW())
           RETURNING *`,
          [Number(employee_id), shiftId, effFrom, effTo, req.user!.email, String(notes || '').trim()]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'EmployeeShiftAssignment',
          entityId: ins.rows[0].id,
          action: 'SHIFT_EMPLOYEE_ASSIGNED',
          afterValues: ins.rows[0],
        });

        await client.query('COMMIT');
        return res.status(201).json({ success: true, message: 'Employee assigned to shift.', data: ins.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to assign employee to shift.');
      } finally {
        client.release();
      }
    }
  );

  router.delete(
    '/shifts/employee-assignments/:id',
    requireAnyPermission(['operations.shifts.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        await client.query('BEGIN');
        const prev = await client.query(`SELECT * FROM employee_shift_assignments WHERE id = $1 FOR UPDATE`, [id]);
        if (!prev.rows || prev.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Employee shift assignment not found.' });
        }
        const upd = await client.query(
          `UPDATE employee_shift_assignments SET is_active = FALSE, effective_to = COALESCE(effective_to, CURRENT_DATE), updated_at = NOW() WHERE id = $1 RETURNING *`,
          [id]
        );
        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'EmployeeShiftAssignment',
          entityId: id,
          action: 'SHIFT_EMPLOYEE_REMOVED',
          beforeValues: prev.rows[0],
          afterValues: upd.rows[0],
        });
        await client.query('COMMIT');
        return res.json({ success: true, message: 'Employee shift assignment ended.', data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to end employee shift assignment.');
      } finally {
        client.release();
      }
    }
  );

  // =========================================================================
  // 2. ASSIGNMENT HISTORY
  // =========================================================================
  router.get('/assignments/:id/history', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const id = Number(req.params.id);
      const rows = await db.query(
        `SELECT * FROM employee_assignment_history
         WHERE assignment_id = $1 OR previous_assignment_id = $1
         ORDER BY created_at DESC, id DESC LIMIT 100`,
        [id]
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch assignment history.');
    }
  });

  // =========================================================================
  // 3. HARDWARE MAPPINGS, EXCEPTION RETRY, HISTORY & SOFTWARE SIMULATOR
  // =========================================================================
  router.get('/hardware/mappings', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const scopeCheck = await enforceOperationsScope(db, access);
      if (!scopeCheck.allowed) {
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }
      const params: any[] = [];
      let where = 'WHERE 1=1';
      if (scopeCheck.employeeId) {
        params.push(scopeCheck.employeeId);
        where += ` AND hm.employee_id = $${params.length}`;
      } else if (scopeCheck.departmentId) {
        params.push(scopeCheck.departmentId);
        where += ` AND pe.department_id = $${params.length}`;
      }
      const rows = await db.query(
        `SELECT hm.*, pe.emp_id, pe.first_name, pe.last_name, pe.department, pe.is_active AS employee_active,
                mo.operation_code, mo.name AS operation_name,
                COALESCE(p.name, p.product_name, '') AS product_name,
                COALESCE(wo.wo_number, wo.work_order_number) AS production_order_number
         FROM hardware_device_mappings hm
         LEFT JOIN performance_employees pe ON pe.id = hm.employee_id
         LEFT JOIN manufacturing_operations mo ON mo.id = hm.operation_id
         LEFT JOIN products p ON p.id = hm.product_id
         LEFT JOIN work_orders wo ON wo.id = hm.production_order_id
         ${where}
         ORDER BY hm.is_active DESC, hm.hardware_id ASC`,
        params
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch hardware device mappings.');
    }
  });

  router.post(
    '/hardware/mappings',
    requireAnyPermission(['performance.hardware_config', 'operations.production.correct', 'operations.assignments.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const { hardware_id, device_label, device_type, employee_id, operation_id, product_id, production_order_id, workstation, is_active, notes } = req.body || {};
        const cleanHw = String(hardware_id || '').trim().toUpperCase();
        if (!cleanHw) {
          client.release();
          return res.status(400).json({ success: false, message: 'Hardware ID is required.' });
        }

        await client.query('BEGIN');
        const dup = await client.query(`SELECT id FROM hardware_device_mappings WHERE UPPER(TRIM(hardware_id)) = $1 LIMIT 1`, [cleanHw]);
        if (dup.rows && dup.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({ success: false, message: `Hardware ID "${cleanHw}" is already registered.` });
        }

        if (is_active !== false) {
          const activeHolder = await client.query(
            `SELECT id, emp_id, hardware_id, is_active FROM performance_employees
             WHERE UPPER(TRIM(hardware_id)) = $1 AND is_active = TRUE`,
            [cleanHw]
          );
          const holderConflict = (activeHolder.rows || []).find(
            (r: any) =>
              String(r.hardware_id || '').trim().toUpperCase() === cleanHw &&
              r.is_active !== false &&
              (!employee_id || Number(r.id) !== Number(employee_id))
          );
          if (holderConflict) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Hardware ID "${cleanHw}" is already assigned to active employee ${holderConflict.emp_id}.`,
            });
          }
        }

        if (employee_id) {
          const emp = await client.query(`SELECT id, is_active FROM performance_employees WHERE id = $1 LIMIT 1`, [Number(employee_id)]);
          if (!emp.rows || emp.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Selected employee does not exist.' });
          }
          // Check employee does not already have a different active hardware mapping
          const empDup = await client.query(
            `SELECT hardware_id FROM hardware_device_mappings WHERE employee_id = $1 AND is_active = TRUE LIMIT 1`,
            [Number(employee_id)]
          );
          if (empDup.rows && empDup.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Employee is already mapped to active hardware device "${empDup.rows[0].hardware_id}". Deactivate or reassign it first.`,
            });
          }
        }

        const ins = await client.query(
          `INSERT INTO hardware_device_mappings
           (hardware_id, device_label, employee_id, operation_id, product_id, production_order_id, workstation, is_active, notes, updated_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
           RETURNING *`,
          [
            cleanHw,
            String(device_label || '').trim(),
            employee_id ? Number(employee_id) : null,
            operation_id ? Number(operation_id) : null,
            product_id ? Number(product_id) : null,
            production_order_id ? Number(production_order_id) : null,
            String(workstation || '').trim(),
            is_active !== false,
            String(notes || '').trim(),
            req.user!.email,
          ]
        );
        let mappedRow = ins.rows[0];
        if (device_type) {
          try {
            await client.query(`SAVEPOINT sp_hw_map_dtype`);
            const dUpd = await client.query(
              `UPDATE hardware_device_mappings SET device_type = $1 WHERE id = $2 RETURNING *`,
              [String(device_type).trim(), mappedRow.id]
            );
            await client.query(`RELEASE SAVEPOINT sp_hw_map_dtype`);
            if (dUpd.rows?.[0]) mappedRow = dUpd.rows[0];
          } catch {
            await client.query(`ROLLBACK TO SAVEPOINT sp_hw_map_dtype`).catch(() => {});
            await client.query(`RELEASE SAVEPOINT sp_hw_map_dtype`).catch(() => {});
          }
        }

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'HardwareDeviceMapping',
          entityId: cleanHw,
          action: 'HARDWARE_MAPPING_CREATED',
          afterValues: mappedRow,
        });

        await client.query('COMMIT');
        return res.status(201).json({ success: true, message: `Hardware device "${cleanHw}" mapped.`, data: mappedRow });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to register hardware mapping.');
      } finally {
        client.release();
      }
    }
  );

  router.put(
    '/hardware/mappings/:id',
    requireAnyPermission(['performance.hardware_config', 'operations.production.correct', 'operations.assignments.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const { device_label, device_type, employee_id, operation_id, product_id, production_order_id, workstation, is_active, notes } = req.body || {};
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM hardware_device_mappings WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Hardware mapping not found.' });
        }
        const prev = prevRes.rows[0];
        const nextEmpId = employee_id !== undefined ? (employee_id ? Number(employee_id) : null) : prev.employee_id;
        const nextOpId = operation_id !== undefined ? (operation_id ? Number(operation_id) : null) : prev.operation_id || null;
        const nextProdId = product_id !== undefined ? (product_id ? Number(product_id) : null) : prev.product_id || null;
        const nextOrderId = production_order_id !== undefined ? (production_order_id ? Number(production_order_id) : null) : prev.production_order_id || null;
        const nextActive = is_active !== undefined ? Boolean(is_active) : Boolean(prev.is_active);

        if (nextEmpId && nextActive) {
          const conflict = await client.query(
            `SELECT hardware_id FROM hardware_device_mappings WHERE employee_id = $1 AND is_active = TRUE AND id <> $2 LIMIT 1`,
            [nextEmpId, id]
          );
          if (conflict.rows && conflict.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Employee is already linked to active device "${conflict.rows[0].hardware_id}".`,
            });
          }
        }

        if (nextActive && prev.hardware_id) {
          const prevHwUpper = String(prev.hardware_id || '').trim().toUpperCase();
          const activeHolder = await client.query(
            `SELECT id, emp_id, hardware_id, is_active FROM performance_employees
             WHERE UPPER(TRIM(hardware_id)) = $1 AND is_active = TRUE`,
            [prevHwUpper]
          );
          const holderConflict = (activeHolder.rows || []).find(
            (r: any) =>
              String(r.hardware_id || '').trim().toUpperCase() === prevHwUpper &&
              r.is_active !== false &&
              (!nextEmpId || Number(r.id) !== Number(nextEmpId))
          );
          if (holderConflict) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              success: false,
              message: `Hardware ID "${prev.hardware_id}" is already assigned to active employee ${holderConflict.emp_id}.`,
            });
          }
        }

        const upd = await client.query(
          `UPDATE hardware_device_mappings
           SET device_label = $1, employee_id = $2, operation_id = $3, product_id = $4, production_order_id = $5,
               workstation = $6, is_active = $7, notes = $8, updated_by = $9, updated_at = NOW()
           WHERE id = $10 RETURNING *`,
          [
            device_label !== undefined ? String(device_label || '').trim() : prev.device_label,
            nextEmpId,
            nextOpId,
            nextProdId,
            nextOrderId,
            workstation !== undefined ? String(workstation || '').trim() : prev.workstation,
            nextActive,
            notes !== undefined ? String(notes || '').trim() : prev.notes,
            req.user!.email,
            id,
          ]
        );
        let updatedRow = upd.rows[0];
        if (device_type !== undefined) {
          try {
            await client.query(`SAVEPOINT sp_hw_upd_dtype`);
            const dUpd = await client.query(
              `UPDATE hardware_device_mappings SET device_type = $1 WHERE id = $2 RETURNING *`,
              [String(device_type || '').trim(), id]
            );
            await client.query(`RELEASE SAVEPOINT sp_hw_upd_dtype`);
            if (dUpd.rows?.[0]) updatedRow = dUpd.rows[0];
          } catch {
            await client.query(`ROLLBACK TO SAVEPOINT sp_hw_upd_dtype`).catch(() => {});
            await client.query(`RELEASE SAVEPOINT sp_hw_upd_dtype`).catch(() => {});
          }
        }

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'HardwareDeviceMapping',
          entityId: prev.hardware_id,
          action: nextActive !== Boolean(prev.is_active) ? (nextActive ? 'HARDWARE_ACTIVATED' : 'HARDWARE_DEACTIVATED') : 'HARDWARE_MAPPING_UPDATED',
          beforeValues: prev,
          afterValues: updatedRow,
        });

        await client.query('COMMIT');
        return res.json({ success: true, message: `Hardware mapping "${prev.hardware_id}" updated.`, data: updatedRow });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to update hardware mapping.');
      } finally {
        client.release();
      }
    }
  );

  router.get('/hardware/exceptions/:id/history', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const evId = Number(req.params.id);
      const access = resolveOperationsAccess(req);
      if (access.scope !== 'company') {
        const evRes = await db.query(
          `SELECT department_id, employee_id FROM hardware_production_events WHERE id = $1 LIMIT 1`,
          [evId]
        );
        const ev = evRes.rows?.[0];
        const scopeCheck = await enforceOperationsScope(
          db,
          access,
          ev?.department_id ? Number(ev.department_id) : undefined,
          ev?.employee_id ? Number(ev.employee_id) : undefined
        );
        if (!scopeCheck.allowed) {
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }
      }
      const rows = await db.query(
        `SELECT * FROM hardware_exception_resolution_history WHERE event_id = $1 ORDER BY created_at DESC, id DESC`,
        [evId]
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch exception resolution history.');
    }
  });

  // Re-evaluate an unresolved hardware exception against current active mappings & historical assignments
  router.post(
    '/hardware/exceptions/:id/retry',
    requirePermission('operations.production.correct'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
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
            message: `Event ${ev.event_uid} is already finalized (${ev.processing_status}) and cannot be retried.`,
          });
        }

        // Check device mapping status
        const hwUpper = String(ev.hardware_id || '').trim().toUpperCase();
        const mapRes = await client
          .query(`SELECT * FROM hardware_device_mappings WHERE UPPER(TRIM(hardware_id)) = $1 LIMIT 1`, [hwUpper])
          .catch(() => ({ rows: [] }));
        if (mapRes.rows?.[0] && mapRes.rows[0].is_active === false) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: `Hardware device "${hwUpper}" is still inactive.` });
        }

        // Resolve employee
        let empId = ev.employee_id || mapRes.rows?.[0]?.employee_id || null;
        if (!empId && hwUpper) {
          const eRes = await client.query(
            `SELECT id, emp_id, department_id, is_active FROM performance_employees WHERE UPPER(TRIM(hardware_id)) = $1 ORDER BY is_active DESC, id DESC LIMIT 1`,
            [hwUpper]
          );
          if (eRes.rows?.[0]) empId = eRes.rows[0].id;
        }
        if (!empId) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: `Retry failed: Hardware "${hwUpper}" is still not mapped to any employee.` });
        }

        const empCheck = await client.query(`SELECT * FROM performance_employees WHERE id = $1 LIMIT 1`, [empId]);
        if (!empCheck.rows?.[0] || empCheck.rows[0].is_active === false) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Retry failed: Employee is inactive.' });
        }
        const emp = empCheck.rows[0];

        // Look up assignment active at event_timestamp
        const assignRes = await client.query(
          `SELECT a.*, mo.standard_time_minutes AS op_standard_time
           FROM employee_operation_assignments a
           JOIN manufacturing_operations mo ON mo.id = a.operation_id
           WHERE a.employee_id = $1
             AND a.start_at <= $2::timestamptz
             AND (a.end_at IS NULL OR a.end_at > $2::timestamptz)
             AND a.status IN ('active', 'transferred', 'completed')
           ORDER BY a.start_at DESC`,
          [emp.id, ev.event_timestamp]
        );
        const matches = assignRes.rows || [];
        if (matches.length !== 1) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message:
              matches.length === 0
                ? 'Retry failed: Still no valid operation assignment covering event timestamp. Resolve manually instead.'
                : `Retry failed: ${matches.length} overlapping assignments found at event timestamp. Resolve manually instead.`,
          });
        }

        const assignment = matches[0];
        const histRes = await client.query(
          `SELECT operation_id, product_id, standard_time_minutes, uom, effective_from, effective_to
           FROM operation_standard_history WHERE operation_id = $1`,
          [assignment.operation_id]
        );
        const stdSnap = resolveApplicableStandardTime(
          histRes.rows || [],
          Number(assignment.operation_id),
          assignment.product_id ? Number(assignment.product_id) : null,
          ev.event_timestamp,
          Number(assignment.op_standard_time || 1)
        );

        const upd = await client.query(
          `UPDATE hardware_production_events
           SET employee_id = $1, emp_id = $2, department_id = $3, product_id = $4, operation_id = $5,
               production_order_id = COALESCE($6, production_order_id), assignment_id = $7, shift_id = $8,
               workstation = COALESCE(NULLIF($9, ''), workstation), standard_time_snapshot_minutes = $10,
               processing_status = 'resolved_accepted', resolved_by = $11, resolved_at = NOW(),
               resolution_notes = 'Retried and matched to valid assignment'
           WHERE id = $12 RETURNING *`,
          [
            emp.id,
            emp.emp_id,
            assignment.department_id || emp.department_id || null,
            assignment.product_id || null,
            assignment.operation_id,
            assignment.production_order_id || null,
            assignment.id,
            assignment.shift_id || null,
            assignment.workstation || '',
            stdSnap,
            req.user!.email,
            id,
          ]
        );

        const ordId = upd.rows[0].production_order_id;
        if (ordId) {
          const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
          await client.query(
            `INSERT INTO wip_quantity_transactions
             (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, source_event_id, reference_id, performed_by, notes, created_at)
             VALUES ($1, $2, $3, $4, $5, 'component_completed', $6, $7, $8, $9, $10, NOW())`,
            [txCode, ordId, assignment.product_id, assignment.operation_id, emp.id, Number(ev.quantity || 1), ev.id, ev.event_uid, req.user!.email, 'Retried hardware exception']
          );
        }

        await client
          .query(
            `INSERT INTO hardware_exception_resolution_history
             (event_id, event_uid, action, previous_status, new_status, resolution_notes, before_snapshot, after_snapshot, resolved_by, created_at)
             VALUES ($1, $2, 'retried', $3, 'resolved_accepted', $4, $5::jsonb, $6::jsonb, $7, NOW())`,
            [ev.id, ev.event_uid, ev.processing_status, 'Retried and matched to valid assignment', JSON.stringify(ev), JSON.stringify(upd.rows[0]), req.user!.email]
          )
          .catch(() => {});

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'HardwareEventException',
          entityId: ev.event_uid,
          action: 'EXCEPTION_RETRIED_ACCEPTED',
          beforeValues: ev,
          afterValues: upd.rows[0],
        });

        await client.query('COMMIT');
        return res.json({ success: true, message: `Exception ${ev.event_uid} retried and accepted.`, data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to retry hardware exception.');
      } finally {
        client.release();
      }
    }
  );

  // Software-only Hardware Event Simulator (physical hardware installation postponed)
  router.post(
    '/hardware/simulate',
    requireAnyPermission(['performance.hardware_test', 'performance.simulate']),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = req.body || {};
        const db = await getDb();
        const access = resolveOperationsAccess(req);
        if (!access.hasActiveRole) {
          return res.status(403).json({ success: false, message: 'Forbidden: No active role assigned.' });
        }
        if (access.scope !== 'company') {
          let reqEmpId = body.employee_id ? Number(body.employee_id) : undefined;
          if (!reqEmpId && body.emp_id) {
            const eRow = await db.query(`SELECT id FROM performance_employees WHERE UPPER(TRIM(emp_id)) = UPPER(TRIM($1)) LIMIT 1`, [String(body.emp_id)]);
            if (eRow.rows?.[0]?.id) reqEmpId = Number(eRow.rows[0].id);
          }
          const scopeCheck = await enforceOperationsScope(
            db,
            access,
            body.department_id ? Number(body.department_id) : undefined,
            reqEmpId
          );
          if (!scopeCheck.allowed) {
            return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
          }
        }
        const result = await processHardwareButtonEvent({
          ...body,
          source: body.test_mode ? 'TEST_MODE' : 'SIMULATOR',
          test_mode: Boolean(body.test_mode),
          notes: body.notes || `Simulated by ${req.user!.email}`,
        });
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
        return sendApiError(res, err, 'Failed to simulate hardware event.');
      }
    }
  );

  // =========================================================================
  // 4. DOWNTIME LIFECYCLE — START, END, EDIT, APPROVE (Employee / Shared Resource)
  // =========================================================================
  const checkDowntimeOverlap = async (
    client: DbClientLike,
    params: {
      excludeId?: number;
      scopeType: string;
      employeeId: number | null;
      workstation: string | null;
      departmentId: number | null;
      startIso: string;
      endIso: string | null;
    }
  ): Promise<string | null> => {
    const conds: string[] = [
      `status IN ('active', 'pending_approval', 'approved')`,
      `start_at < COALESCE($1::timestamptz, 'infinity'::timestamptz)`,
      `COALESCE(end_at, 'infinity'::timestamptz) > $2::timestamptz`,
    ];
    const qParams: any[] = [params.endIso, params.startIso];
    if (params.excludeId) {
      qParams.push(params.excludeId);
      conds.push(`id <> $${qParams.length}`);
    }
    if (params.scopeType === 'employee' && params.employeeId) {
      qParams.push(params.employeeId);
      conds.push(`scope_type = 'employee' AND employee_id = $${qParams.length}`);
    } else if (params.scopeType === 'workstation' && params.workstation) {
      qParams.push(params.workstation);
      conds.push(`scope_type = 'workstation' AND UPPER(TRIM(workstation)) = UPPER(TRIM($${qParams.length}))`);
    } else if (params.scopeType === 'department' && params.departmentId) {
      qParams.push(params.departmentId);
      conds.push(`scope_type = 'department' AND department_id = $${qParams.length}`);
    } else {
      return null;
    }

    const res = await client.query(
      `SELECT downtime_code, downtime_type, start_at, end_at FROM production_downtime_logs WHERE ${conds.join(' AND ')} LIMIT 1`,
      qParams
    );
    if (res.rows && res.rows.length > 0) {
      return `Overlapping downtime conflict: ${res.rows[0].downtime_code} (${res.rows[0].downtime_type}) already covers this time window for the same resource.`;
    }
    return null;
  };

  router.post(
    '/downtime/start',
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
          reason,
        } = req.body || {};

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
        const startDt = start_at ? new Date(start_at) : new Date();
        if (Number.isNaN(startDt.getTime())) {
          client.release();
          return res.status(400).json({ success: false, message: 'Invalid start_at timestamp.' });
        }

        await client.query('BEGIN');
        const overlapMsg = await checkDowntimeOverlap(client, {
          scopeType: resolvedScope,
          employeeId: employee_id ? Number(employee_id) : null,
          workstation: workstation ? String(workstation).trim() : null,
          departmentId: department_id ? Number(department_id) : null,
          startIso: startDt.toISOString(),
          endIso: null,
        });
        if (overlapMsg) {
          await client.query('ROLLBACK');
          return res.status(409).json({ success: false, message: overlapMsg });
        }

        const affIds = Array.isArray(affected_employee_ids)
          ? affected_employee_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
          : employee_id
          ? [Number(employee_id)]
          : [];

        const code = await generateAutoCode(client, 78201005, 'production_downtime_logs', 'downtime_code', 'DT', 5);
        const ins = await client.query(
          `INSERT INTO production_downtime_logs
           (downtime_code, employee_id, department_id, production_order_id, operation_id, downtime_type, downtime_category,
            scope_type, workstation, affected_employee_ids, status, start_at, end_at, duration_minutes,
            is_approved, reported_by, reason, created_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::int[], 'active', $11, NULL, NULL, FALSE, $12, $13, $12, NOW())
           RETURNING *`,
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
            startDt.toISOString(),
            req.user!.email,
            String(reason || '').trim(),
          ]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'ProductionDowntime',
          entityId: code,
          action: 'DOWNTIME_STARTED',
          afterValues: ins.rows[0],
        });

        await client.query('COMMIT');
        return res.status(201).json({ success: true, message: `Active downtime ${code} started.`, data: ins.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to start downtime.');
      } finally {
        client.release();
      }
    }
  );

  router.post(
    '/downtime/:id/end',
    requireAnyPermission(['operations.downtime.record', 'operations.downtime.approve', 'operations.assignments.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const { end_at, reason, auto_approve } = req.body || {};
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM production_downtime_logs WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Downtime record not found.' });
        }
        const prev = prevRes.rows[0];
        if (prev.status !== 'active' && prev.end_at) {
          await client.query('ROLLBACK');
          return res.status(409).json({ success: false, message: `Downtime ${prev.downtime_code} is already closed.` });
        }

        const startMs = new Date(prev.start_at).getTime();
        const endDt = end_at ? new Date(end_at) : new Date();
        if (Number.isNaN(endDt.getTime()) || endDt.getTime() <= startMs) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'End timestamp must be after downtime start time.' });
        }
        const durMins = round2((endDt.getTime() - startMs) / 60_000);
        const actorUser = req.user?.id ? store.findUserById(req.user.id) : undefined;
        const actorActiveRoles = actorUser
          ? store.getUserActiveRoles(actorUser)
          : (req.user?.role && store.getRoleByCode(req.user.role)?.is_active ? [req.user.role] : []);
        const actorPerms = actorUser
          ? store.getUserEffectivePermissions(actorUser)
          : (actorActiveRoles[0] ? store.getRolePermissions(actorActiveRoles[0]) : []);
        const canApprove =
          actorActiveRoles.includes('super_admin') ||
          actorActiveRoles.includes('admin') ||
          actorPerms.includes('*') ||
          actorPerms.some((p: string) => ['operations.downtime.approve', 'operations.assignments.manage', 'operations.manage'].includes(p));
        const shouldApprove = Boolean(auto_approve) && canApprove;

        const upd = await client.query(
          `UPDATE production_downtime_logs
           SET end_at = $1, duration_minutes = $2,
               status = $3, is_approved = $4,
               approved_by = CASE WHEN $4 THEN $5 ELSE approved_by END,
               approved_at = CASE WHEN $4 THEN NOW() ELSE approved_at END,
               reason = COALESCE(NULLIF($6, ''), reason),
               updated_by = $5, updated_at = NOW()
           WHERE id = $7 RETURNING *`,
          [
            endDt.toISOString(),
            durMins,
            shouldApprove ? 'approved' : 'pending_approval',
            shouldApprove,
            req.user!.email,
            String(reason || '').trim(),
            id,
          ]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'ProductionDowntime',
          entityId: prev.downtime_code,
          action: shouldApprove ? 'DOWNTIME_ENDED_AND_APPROVED' : 'DOWNTIME_ENDED',
          beforeValues: prev,
          afterValues: upd.rows[0],
        });

        await client.query('COMMIT');
        return res.json({
          success: true,
          message: `Downtime ${prev.downtime_code} ended (${durMins} min).`,
          data: upd.rows[0],
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to end active downtime.');
      } finally {
        client.release();
      }
    }
  );

  router.put(
    '/downtime/:id',
    requireAnyPermission(['operations.downtime.record', 'operations.downtime.approve', 'operations.assignments.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const { downtime_type, downtime_category, start_at, end_at, duration_minutes, workstation, affected_employee_ids, reason, edit_reason } = req.body || {};
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM production_downtime_logs WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Downtime record not found.' });
        }
        const prev = prevRes.rows[0];
        const nextStart = start_at ? new Date(start_at) : new Date(prev.start_at);
        const nextEnd = end_at !== undefined ? (end_at ? new Date(end_at) : null) : prev.end_at ? new Date(prev.end_at) : null;
        if (Number.isNaN(nextStart.getTime()) || (nextEnd && Number.isNaN(nextEnd.getTime()))) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Invalid downtime start or end timestamp.' });
        }
        if (nextEnd && nextEnd.getTime() <= nextStart.getTime()) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'End time must be after start time.' });
        }
        const nextDur =
          nextEnd
            ? round2((nextEnd.getTime() - nextStart.getTime()) / 60_000)
            : duration_minutes !== undefined
            ? Number(duration_minutes)
            : prev.duration_minutes;
        const nextWs = workstation !== undefined ? String(workstation || '').trim() || null : prev.workstation;
        const nextAffected = Array.isArray(affected_employee_ids)
          ? affected_employee_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
          : Array.isArray(prev.affected_employee_ids)
          ? prev.affected_employee_ids
          : [];

        // Overlap guard when editing time or resource
        if (['active', 'pending_approval', 'approved'].includes(String(prev.status || 'approved'))) {
          const overlapErr = await checkDowntimeOverlap(client, {
            excludeId: id,
            scopeType: String(prev.scope_type || 'employee'),
            employeeId: prev.employee_id ? Number(prev.employee_id) : null,
            workstation: nextWs,
            departmentId: prev.department_id ? Number(prev.department_id) : null,
            startIso: nextStart.toISOString(),
            endIso: nextEnd ? nextEnd.toISOString() : null,
          });
          if (overlapErr) {
            await client.query('ROLLBACK');
            return res.status(409).json({ success: false, message: overlapErr });
          }
        }

        const upd = await client.query(
          `UPDATE production_downtime_logs
           SET downtime_type = $1, downtime_category = $2, start_at = $3, end_at = $4,
               duration_minutes = $5, workstation = $6, affected_employee_ids = $7::int[], reason = $8, updated_by = $9, updated_at = NOW()
           WHERE id = $10 RETURNING *`,
          [
            downtime_type !== undefined ? String(downtime_type) : prev.downtime_type,
            downtime_category !== undefined ? String(downtime_category) : prev.downtime_category || 'unplanned',
            nextStart.toISOString(),
            nextEnd ? nextEnd.toISOString() : null,
            nextDur,
            nextWs,
            nextAffected,
            reason !== undefined ? String(reason || '').trim() : prev.reason,
            req.user!.email,
            id,
          ]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'ProductionDowntime',
          entityId: prev.downtime_code,
          action: 'DOWNTIME_UPDATED',
          beforeValues: prev,
          afterValues: upd.rows[0],
          reason: String(edit_reason || reason || 'Downtime record edited'),
        });

        await client.query('COMMIT');
        return res.json({ success: true, message: `Downtime ${prev.downtime_code} updated.`, data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to update downtime record.');
      } finally {
        client.release();
      }
    }
  );

  router.post(
    '/downtime/:id/approve',
    requireAnyPermission(['operations.downtime.approve', 'operations.assignments.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const decision = req.body?.decision === 'reject' ? 'rejected' : 'approved';
        const remarks = String(req.body?.remarks || '').trim();
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM production_downtime_logs WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Downtime record not found.' });
        }
        const prev = prevRes.rows[0];
        if (prev.status === 'active' && !prev.end_at && decision === 'approved') {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'End the active downtime before approving it.' });
        }

        const isApproved = decision === 'approved';
        const upd = await client.query(
          `UPDATE production_downtime_logs
           SET status = $1, is_approved = $2, approved_by = $3, approved_at = NOW(),
               reason = CASE WHEN $4 <> '' THEN CONCAT(COALESCE(reason, ''), CASE WHEN COALESCE(reason, '') = '' THEN '' ELSE ' | ' END, $4) ELSE reason END,
               updated_by = $3, updated_at = NOW()
           WHERE id = $5 RETURNING *`,
          [decision, isApproved, req.user!.email, remarks, id]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'ProductionDowntime',
          entityId: prev.downtime_code,
          action: isApproved ? 'DOWNTIME_APPROVED' : 'DOWNTIME_REJECTED',
          beforeValues: prev,
          afterValues: upd.rows[0],
          reason: remarks,
        });

        await client.query('COMMIT');
        return res.json({
          success: true,
          message: `Downtime ${prev.downtime_code} ${decision}.`,
          data: upd.rows[0],
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to process downtime approval.');
      } finally {
        client.release();
      }
    }
  );

  // =========================================================================
  // 5. QUALITY INSPECTION LIFECYCLE — EDIT, REWORK COMPLETION, FINAL APPROVAL & FINAL QC QUEUE
  // =========================================================================
  router.get('/quality-inspections/final-qc-queue', requireAnyPermission(READ_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT fa.*,
                COALESCE(p.name, p.product_name, '') AS product_name,
                COALESCE(wo.wo_number, wo.work_order_number) AS production_order_number
         FROM production_assembly_records fa
         LEFT JOIN products p ON p.id = fa.product_id
         LEFT JOIN work_orders wo ON wo.id = fa.production_order_id
         ORDER BY CASE WHEN fa.status = 'awaiting_final_qc' THEN 0 WHEN fa.status = 'rework_required' THEN 1 ELSE 2 END, fa.assembled_at DESC, fa.id DESC
         LIMIT 150`
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load Final Assembly QC queue.');
    }
  });

  router.get('/quality-inspections/:id/history', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const id = Number(req.params.id);
      const qRes = await db.query(`SELECT inspection_code FROM operation_quality_inspections WHERE id = $1 LIMIT 1`, [id]);
      const code = qRes.rows?.[0]?.inspection_code || String(id);
      const rows = await db.query(
        `SELECT * FROM manufacturing_audit_logs
         WHERE entity_type = 'QualityInspection' AND (entity_id = $1 OR entity_id = $2)
         ORDER BY created_at DESC, id DESC LIMIT 100`,
        [String(id), String(code)]
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch quality inspection history.');
    }
  });

  router.put(
    '/quality-inspections/:id',
    requireAnyPermission(['operations.quality.edit', 'operations.quality.inspect', 'operations.quality.approve']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const access = resolveOperationsAccess(req);
        const id = Number(req.params.id);
        const {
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
          inspected_at,
          remarks,
        } = req.body || {};

        let inspectedAtIso: string | null = null;
        if (inspected_at) {
          const parsedInsp = new Date(inspected_at);
          if (Number.isNaN(parsedInsp.getTime())) {
            client.release();
            return res.status(400).json({ success: false, message: 'Invalid inspection date/time.' });
          }
          inspectedAtIso = parsedInsp.toISOString();
        }

        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM operation_quality_inspections WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
        }
        const prev = prevRes.rows[0];
        const scopeCheck = await enforceOperationsScope(client, access, undefined, Number(prev.employee_id));
        if (!scopeCheck.allowed) {
          await client.query('ROLLBACK');
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }
        if (prev.workflow_status === 'completed' && prev.final_approved_at) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message: `Inspection ${prev.inspection_code} is already final-approved and locked.`,
          });
        }

        const calc = calculateQualityMetrics({
          submitted_qty: submitted_qty !== undefined ? Number(submitted_qty) : Number(prev.submitted_qty),
          inspected_qty: inspected_qty !== undefined ? Number(inspected_qty) : Number(prev.inspected_qty),
          first_pass_accepted_qty: first_pass_accepted_qty !== undefined ? Number(first_pass_accepted_qty) : Number(prev.first_pass_accepted_qty),
          rejected_qty: rejected_qty !== undefined ? Number(rejected_qty) : Number(prev.rejected_qty),
          rework_qty: rework_qty !== undefined ? Number(rework_qty) : Number(prev.rework_qty),
          accepted_after_rework_qty: accepted_after_rework_qty !== undefined ? Number(accepted_after_rework_qty) : Number(prev.accepted_after_rework_qty),
        });
        if (!calc.valid) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: calc.error });
        }

        const nextReworkStatus =
          calc.rework_qty === 0
            ? 'none'
            : calc.accepted_after_rework_qty >= calc.rework_qty
            ? 'rework_completed'
            : 'pending_rework';
        const nextWorkflowStatus =
          calc.pending_inspection_qty > 0
            ? 'pending'
            : calc.rework_qty > 0 && calc.accepted_after_rework_qty < calc.rework_qty
            ? 'rework'
            : calc.rejected_qty > 0 && calc.final_accepted_qty === 0
            ? 'rejected'
            : 'accepted';

        const upd = await client.query(
          `UPDATE operation_quality_inspections
           SET submitted_qty = $1, inspected_qty = $2, first_pass_accepted_qty = $3, rejected_qty = $4,
               rework_qty = $5, accepted_after_rework_qty = $6, pending_inspection_qty = $7,
               rework_minutes = $8, defect_reason = $9, defect_reason_id = $10, defect_category = $11,
               rework_status = $12, workflow_status = $13, remarks = $14,
               inspected_at = COALESCE($15::timestamptz, inspected_at), updated_at = NOW()
           WHERE id = $16 RETURNING *`,
          [
            calc.submitted_qty,
            calc.inspected_qty,
            calc.first_pass_accepted_qty,
            calc.rejected_qty,
            calc.rework_qty,
            calc.accepted_after_rework_qty,
            calc.pending_inspection_qty,
            rework_minutes !== undefined ? round2(Math.max(0, Number(rework_minutes))) : Number(prev.rework_minutes || 0),
            defect_reason !== undefined ? String(defect_reason || '').trim() : prev.defect_reason,
            defect_reason_id !== undefined ? (defect_reason_id ? Number(defect_reason_id) : null) : prev.defect_reason_id,
            defect_category !== undefined ? String(defect_category || '').trim() || null : prev.defect_category,
            nextReworkStatus,
            nextWorkflowStatus,
            remarks !== undefined ? String(remarks || '').trim() : prev.remarks,
            inspectedAtIso,
            id,
          ]
        );

        // Post strictly incremental WIP delta transactions if linked to a production order (zero double-counting)
        if (prev.production_order_id && prev.inspection_scope !== 'final_product') {
          const postDelta = async (txType: string, delta: number, label: string) => {
            if (Math.abs(delta) < 0.0001) return;
            const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
            await client.query(
              `INSERT INTO wip_quantity_transactions
               (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
              [txCode, prev.production_order_id, prev.product_id, prev.operation_id, prev.employee_id, txType, round4(delta), prev.inspection_code, req.user!.email, `Inspection edit delta (${label})`]
            );
          };
          await postDelta('component_qc_accepted', calc.first_pass_accepted_qty - Number(prev.first_pass_accepted_qty || 0), 'first_pass_accepted');
          await postDelta('component_qc_rejected', calc.rejected_qty - Number(prev.rejected_qty || 0), 'rejected');
          await postDelta('component_rework_started', calc.rework_qty - Number(prev.rework_qty || 0), 'rework');
          await postDelta('component_rework_accepted', calc.accepted_after_rework_qty - Number(prev.accepted_after_rework_qty || 0), 'accepted_after_rework');
        }

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'QualityInspection',
          entityId: prev.inspection_code,
          action: 'QUALITY_INSPECTION_EDITED',
          beforeValues: prev,
          afterValues: upd.rows[0],
        });

        await client.query('COMMIT');
        return res.json({
          success: true,
          message: `Inspection ${prev.inspection_code} updated.`,
          data: {
            ...upd.rows[0],
            final_accepted_qty: calc.final_accepted_qty,
            first_pass_quality_pct: calc.first_pass_quality_pct,
            final_acceptance_pct: calc.final_acceptance_pct,
          },
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to update quality inspection.');
      } finally {
        client.release();
      }
    }
  );

  // Explicit rework completion + reinspection outcome (zero double counting)
  router.post(
    '/quality-inspections/:id/rework-complete',
    requireAnyPermission(['operations.quality.edit', 'operations.quality.close', 'operations.quality.inspect', 'operations.quality.approve']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const access = resolveOperationsAccess(req);
        const id = Number(req.params.id);
        const { rework_completed_qty, accepted_after_rework_qty, rejected_after_rework_qty, rework_minutes, remarks } = req.body || {};

        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM operation_quality_inspections WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
        }
        const prev = prevRes.rows[0];
        const scopeCheck = await enforceOperationsScope(client, access, undefined, Number(prev.employee_id));
        if (!scopeCheck.allowed) {
          await client.query('ROLLBACK');
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }
        const totalRework = Number(prev.rework_qty || 0);
        if (totalRework <= 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'This inspection has no rework units to complete.' });
        }

        const nextAccepted = Number(accepted_after_rework_qty ?? 0);
        const nextRejAfterRework = Number(rejected_after_rework_qty ?? 0);
        const nextCompleted = rework_completed_qty !== undefined ? Number(rework_completed_qty) : nextAccepted + nextRejAfterRework;

        if (!Number.isFinite(nextAccepted) || !Number.isFinite(nextRejAfterRework) || nextAccepted < 0 || nextRejAfterRework < 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Rework acceptance and rejection quantities must be non-negative.' });
        }
        if (nextAccepted + nextRejAfterRework > totalRework + 0.0001 || nextCompleted > totalRework + 0.0001) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: `Reinspected rework total (${nextAccepted + nextRejAfterRework}) cannot exceed original rework quantity (${totalRework}).`,
          });
        }

        const deltaAccepted = round4(nextAccepted - Number(prev.accepted_after_rework_qty || 0));
        const deltaRejAfterRework = round4(nextRejAfterRework - Number(prev.rejected_after_rework_qty || 0));
        const nextReworkStatus = nextAccepted + nextRejAfterRework >= totalRework ? (nextAccepted === 0 && nextRejAfterRework > 0 ? 'scrapped' : 'rework_completed') : 'in_rework';
        const nextWorkflowStatus = nextReworkStatus === 'rework_completed' || nextReworkStatus === 'scrapped' ? 'reinspected' : 'rework';
        const nextReworkMins =
          rework_minutes !== undefined && rework_minutes !== '' ? round2(Math.max(0, Number(rework_minutes))) : Number(prev.rework_minutes || 0);

        const upd = await client.query(
          `UPDATE operation_quality_inspections
           SET rework_completed_qty = $1,
               accepted_after_rework_qty = $2,
               rejected_after_rework_qty = $3,
               rework_minutes = $4,
               rework_status = $5,
               workflow_status = $6,
               rework_completed_at = NOW(),
               reinspected_at = NOW(),
               remarks = COALESCE(NULLIF($7, ''), remarks),
               updated_at = NOW()
           WHERE id = $8 RETURNING *`,
          [nextCompleted, nextAccepted, nextRejAfterRework, nextReworkMins, nextReworkStatus, nextWorkflowStatus, String(remarks || '').trim(), id]
        );

        // Credit only the incremental newly-accepted/rejected rework delta to WIP
        if (prev.production_order_id && deltaAccepted > 0 && prev.inspection_scope !== 'final_product') {
          const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
          await client.query(
            `INSERT INTO wip_quantity_transactions
             (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
             VALUES ($1, $2, $3, $4, $5, 'component_rework_accepted', $6, $7, $8, $9, NOW())`,
            [txCode, prev.production_order_id, prev.product_id, prev.operation_id, prev.employee_id, deltaAccepted, prev.inspection_code, req.user!.email, 'Rework completed & reinspected']
          );
        }
        if (prev.production_order_id && deltaRejAfterRework > 0 && prev.inspection_scope !== 'final_product') {
          const txCode = await generateAutoCode(client, 78201009, 'wip_quantity_transactions', 'tx_code', 'WIP', 5);
          await client.query(
            `INSERT INTO wip_quantity_transactions
             (tx_code, production_order_id, product_id, operation_id, employee_id, tx_type, quantity, reference_id, performed_by, notes, created_at)
             VALUES ($1, $2, $3, $4, $5, 'component_qc_rejected', $6, $7, $8, $9, NOW())`,
            [txCode, prev.production_order_id, prev.product_id, prev.operation_id, prev.employee_id, deltaRejAfterRework, prev.inspection_code, req.user!.email, 'Rejected after rework reinspection']
          );
        }

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'QualityInspection',
          entityId: prev.inspection_code,
          action: 'REWORK_REINSPECTED',
          beforeValues: {
            accepted_after_rework_qty: prev.accepted_after_rework_qty,
            rework_completed_qty: prev.rework_completed_qty,
            rework_status: prev.rework_status,
          },
          afterValues: {
            accepted_after_rework_qty: nextAccepted,
            rework_completed_qty: nextCompleted,
            rejected_after_rework_qty: nextRejAfterRework,
            rework_status: nextReworkStatus,
          },
          reason: String(remarks || 'Rework completed & reinspected'),
        });

        await client.query('COMMIT');
        const calc = calculateQualityMetrics({
          submitted_qty: Number(upd.rows[0].submitted_qty),
          inspected_qty: Number(upd.rows[0].inspected_qty),
          first_pass_accepted_qty: Number(upd.rows[0].first_pass_accepted_qty),
          rejected_qty: Number(upd.rows[0].rejected_qty),
          rework_qty: Number(upd.rows[0].rework_qty),
          accepted_after_rework_qty: Number(upd.rows[0].accepted_after_rework_qty),
        });
        return res.json({
          success: true,
          message: `Rework reinspection recorded for ${prev.inspection_code} (Final Accepted: ${calc.final_accepted_qty}).`,
          data: {
            ...upd.rows[0],
            final_accepted_qty: calc.final_accepted_qty,
            first_pass_quality_pct: calc.first_pass_quality_pct,
            final_acceptance_pct: calc.final_acceptance_pct,
          },
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to record rework reinspection.');
      } finally {
        client.release();
      }
    }
  );

  router.post(
    '/quality-inspections/:id/approve',
    requireAnyPermission(['operations.quality.final_approve', 'operations.quality.approve']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const access = resolveOperationsAccess(req);
        const id = Number(req.params.id);
        const remarks = String(req.body?.remarks || 'Final QC approved').trim();
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM operation_quality_inspections WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
        }
        const prev = prevRes.rows[0];
        const scopeCheck = await enforceOperationsScope(client, access, undefined, Number(prev.employee_id));
        if (!scopeCheck.allowed) {
          await client.query('ROLLBACK');
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }
        if (prev.qc_hold_status === 'on_hold') {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Release the QC hold before final approval.' });
        }
        if (Number(prev.pending_inspection_qty || 0) > 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: `${prev.pending_inspection_qty} unit(s) are still pending inspection. Inspect all units before final approval.`,
          });
        }

        const upd = await client.query(
          `UPDATE operation_quality_inspections
           SET workflow_status = 'completed', final_approved_by = $1, final_approved_at = NOW(),
               remarks = COALESCE(NULLIF($2, ''), remarks), updated_at = NOW()
           WHERE id = $3 RETURNING *`,
          [req.user!.email, remarks, id]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'QualityInspection',
          entityId: prev.inspection_code,
          action: 'QUALITY_FINAL_APPROVED',
          beforeValues: { workflow_status: prev.workflow_status },
          afterValues: { workflow_status: 'completed', final_approved_by: req.user!.email },
          reason: remarks,
        });

        await client.query('COMMIT');
        return res.json({ success: true, message: `Quality inspection ${prev.inspection_code} final-approved.`, data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to finalize quality inspection.');
      } finally {
        client.release();
      }
    }
  );

  // =========================================================================
  // 6. OVERTIME MANAGEMENT (Section 13 — Configurable Policies, Workflow, Reporting & Export)
  // =========================================================================
  router.get(
    '/overtime/policies',
    requireAnyPermission(['operations.overtime.view', 'operations.overtime.manage', ...READ_SCOPED_PERMS]),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const rows = await db.query(`SELECT * FROM overtime_policies ORDER BY is_active DESC, id DESC`);
        return res.json({ success: true, data: rows.rows || [] });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to fetch overtime policies.');
      }
    }
  );

  router.post(
    '/overtime/policies',
    requireAnyPermission(['operations.overtime.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const {
          policy_name,
          description,
          require_pre_approval,
          allow_emergency_post_approval,
          min_overtime_minutes,
          max_daily_overtime_minutes,
          max_weekly_overtime_minutes,
          eligible_employee_types,
          eligible_department_ids,
          default_incentive_multiplier,
          include_in_normal_score,
          is_active,
        } = req.body || {};

        const cleanName = String(policy_name || '').trim();
        if (!cleanName) {
          client.release();
          return res.status(400).json({ success: false, message: 'Overtime policy name is required.' });
        }
        const minMins = Math.max(0, Number(min_overtime_minutes || 0));
        const maxDaily = max_daily_overtime_minutes ? Number(max_daily_overtime_minutes) : null;
        const maxWeekly = max_weekly_overtime_minutes ? Number(max_weekly_overtime_minutes) : null;
        if (maxDaily !== null && (!Number.isFinite(maxDaily) || maxDaily <= 0)) {
          client.release();
          return res.status(400).json({ success: false, message: 'Max daily overtime minutes must be a positive number.' });
        }
        if (maxWeekly !== null && (!Number.isFinite(maxWeekly) || maxWeekly <= 0)) {
          client.release();
          return res.status(400).json({ success: false, message: 'Max weekly overtime minutes must be a positive number.' });
        }
        const mult = default_incentive_multiplier !== undefined && default_incentive_multiplier !== '' && default_incentive_multiplier !== null
          ? Number(default_incentive_multiplier)
          : null;
        if (mult !== null && (!Number.isFinite(mult) || mult <= 0)) {
          client.release();
          return res.status(400).json({ success: false, message: 'Incentive multiplier must be a positive number.' });
        }

        await client.query('BEGIN');
        const code = await generateAutoCode(client, 78201021, 'overtime_policies', 'policy_code', 'OTP', 3);
        const ins = await client.query(
          `INSERT INTO overtime_policies
           (policy_code, policy_name, description, require_pre_approval, allow_emergency_post_approval,
            min_overtime_minutes, max_daily_overtime_minutes, max_weekly_overtime_minutes,
            eligible_employee_types, eligible_department_ids, default_incentive_multiplier,
            include_in_normal_score, is_active, created_by, updated_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::int[], $11, $12, $13, $14, $14, NOW(), NOW())
           RETURNING *`,
          [
            code,
            cleanName,
            String(description || '').trim(),
            require_pre_approval !== false,
            allow_emergency_post_approval !== false,
            minMins,
            maxDaily,
            maxWeekly,
            JSON.stringify(Array.isArray(eligible_employee_types) ? eligible_employee_types : []),
            Array.isArray(eligible_department_ids) ? eligible_department_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [],
            mult,
            Boolean(include_in_normal_score),
            is_active !== false,
            req.user!.email,
          ]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'OvertimePolicy',
          entityId: code,
          action: 'OVERTIME_POLICY_CREATED',
          afterValues: ins.rows[0],
        });

        await client.query('COMMIT');
        return res.status(201).json({ success: true, message: `Overtime policy "${cleanName}" created.`, data: ins.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to create overtime policy.');
      } finally {
        client.release();
      }
    }
  );

  router.put(
    '/overtime/policies/:id',
    requireAnyPermission(['operations.overtime.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const body = req.body || {};
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM overtime_policies WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Overtime policy not found.' });
        }
        const prev = prevRes.rows[0];
        const upd = await client.query(
          `UPDATE overtime_policies
           SET policy_name = $1, description = $2, require_pre_approval = $3, allow_emergency_post_approval = $4,
               min_overtime_minutes = $5, max_daily_overtime_minutes = $6, max_weekly_overtime_minutes = $7,
               eligible_employee_types = $8::jsonb, eligible_department_ids = $9::int[],
               default_incentive_multiplier = $10, include_in_normal_score = $11, is_active = $12,
               updated_by = $13, updated_at = NOW()
           WHERE id = $14 RETURNING *`,
          [
            body.policy_name !== undefined ? String(body.policy_name).trim() : prev.policy_name,
            body.description !== undefined ? String(body.description || '').trim() : prev.description,
            body.require_pre_approval !== undefined ? Boolean(body.require_pre_approval) : Boolean(prev.require_pre_approval),
            body.allow_emergency_post_approval !== undefined ? Boolean(body.allow_emergency_post_approval) : Boolean(prev.allow_emergency_post_approval),
            body.min_overtime_minutes !== undefined ? Math.max(0, Number(body.min_overtime_minutes)) : Number(prev.min_overtime_minutes || 0),
            body.max_daily_overtime_minutes !== undefined ? (body.max_daily_overtime_minutes ? Number(body.max_daily_overtime_minutes) : null) : prev.max_daily_overtime_minutes,
            body.max_weekly_overtime_minutes !== undefined ? (body.max_weekly_overtime_minutes ? Number(body.max_weekly_overtime_minutes) : null) : prev.max_weekly_overtime_minutes,
            JSON.stringify(body.eligible_employee_types !== undefined ? body.eligible_employee_types : prev.eligible_employee_types || []),
            body.eligible_department_ids !== undefined ? body.eligible_department_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : prev.eligible_department_ids || [],
            body.default_incentive_multiplier !== undefined ? (body.default_incentive_multiplier ? Number(body.default_incentive_multiplier) : null) : prev.default_incentive_multiplier,
            body.include_in_normal_score !== undefined ? Boolean(body.include_in_normal_score) : Boolean(prev.include_in_normal_score),
            body.is_active !== undefined ? Boolean(body.is_active) : Boolean(prev.is_active),
            req.user!.email,
            id,
          ]
        );
        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'OvertimePolicy',
          entityId: prev.policy_code,
          action: 'OVERTIME_POLICY_UPDATED',
          beforeValues: prev,
          afterValues: upd.rows[0],
        });
        await client.query('COMMIT');
        return res.json({ success: true, message: `Overtime policy "${upd.rows[0].policy_name}" updated.`, data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to update overtime policy.');
      } finally {
        client.release();
      }
    }
  );

  router.get(
    '/overtime/records',
    requireAnyPermission(['operations.overtime.view', 'operations.overtime.request', 'operations.overtime.approve', 'operations.overtime.manage', ...READ_SCOPED_PERMS]),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = resolveOperationsAccess(req);
        const { status, employee_id, department_id, overtime_type, start_date, end_date } = req.query;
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
          SELECT ot.*,
                 pe.emp_id, pe.first_name, pe.last_name, pe.hardware_id,
                 COALESCE(d.name, pe.department, '') AS department_name,
                 ms.shift_code, ms.name AS shift_name,
                 mo.operation_code, mo.name AS operation_name,
                 COALESCE(p.name, p.product_name, '') AS product_name,
                 COALESCE(wo.wo_number, wo.work_order_number) AS production_order_number,
                 op.policy_name
          FROM employee_overtime_records ot
          JOIN performance_employees pe ON pe.id = ot.employee_id
          LEFT JOIN departments d ON d.id = COALESCE(ot.department_id, pe.department_id)
          LEFT JOIN manufacturing_shifts ms ON ms.id = ot.shift_id
          LEFT JOIN manufacturing_operations mo ON mo.id = ot.operation_id
          LEFT JOIN products p ON p.id = ot.product_id
          LEFT JOIN work_orders wo ON wo.id = ot.production_order_id
          LEFT JOIN overtime_policies op ON op.id = ot.policy_id
          WHERE 1=1
        `;
        if (scopeCheck.departmentId) {
          params.push(scopeCheck.departmentId);
          sql += ` AND COALESCE(ot.department_id, pe.department_id) = $${params.length}`;
        }
        if (scopeCheck.employeeId) {
          params.push(scopeCheck.employeeId);
          sql += ` AND ot.employee_id = $${params.length}`;
        }
        if (status && status !== 'all') {
          params.push(String(status));
          sql += ` AND ot.status = $${params.length}`;
        }
        if (overtime_type && overtime_type !== 'all') {
          params.push(String(overtime_type));
          sql += ` AND ot.overtime_type = $${params.length}`;
        }
        if (start_date) {
          params.push(String(start_date).slice(0, 10));
          sql += ` AND ot.overtime_date >= $${params.length}::date`;
        }
        if (end_date) {
          params.push(String(end_date).slice(0, 10));
          sql += ` AND ot.overtime_date <= $${params.length}::date`;
        }
        sql += ` ORDER BY ot.overtime_date DESC, ot.planned_start_at DESC, ot.id DESC LIMIT 200`;
        const rows = await db.query(sql, params);
        return res.json({ success: true, data: rows.rows || [] });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to fetch overtime records.');
      }
    }
  );

  router.post(
    '/overtime/records',
    requireAnyPermission(['operations.overtime.request', 'operations.overtime.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const {
          employee_id,
          department_id,
          shift_id,
          operation_id,
          product_id,
          production_order_id,
          workstation,
          policy_id,
          overtime_date,
          overtime_type,
          timing_category,
          planned_start_at,
          planned_end_at,
          actual_start_at,
          actual_end_at,
          overtime_downtime_minutes,
          incentive_multiplier,
          is_post_work_emergency,
          status,
          reason,
        } = req.body || {};

        if (!employee_id || !planned_start_at || !planned_end_at) {
          client.release();
          return res.status(400).json({ success: false, message: 'Employee, planned start time, and planned end time are required.' });
        }

        const startDt = new Date(planned_start_at);
        const endDt = new Date(planned_end_at);
        if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime()) || endDt.getTime() <= startDt.getTime()) {
          client.release();
          return res.status(400).json({ success: false, message: 'Overtime end time must be after start time.' });
        }

        const otType = overtime_type === 'emergency' ? 'emergency' : 'planned';
        const validTimings = ['before_shift', 'after_shift', 'overnight', 'non_working_day'];
        const timingCat = validTimings.includes(String(timing_category || '')) ? String(timing_category) : 'after_shift';
        const otDate = overtime_date ? String(overtime_date).slice(0, 10) : startDt.toISOString().slice(0, 10);

        await client.query('BEGIN');

        // 1. Validate active employee
        const empRes = await client.query(`SELECT * FROM performance_employees WHERE id = $1 LIMIT 1`, [Number(employee_id)]);
        if (!empRes.rows || empRes.rows.length === 0 || empRes.rows[0].is_active === false) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Active registered Performance Employee is required for overtime.' });
        }
        const emp = empRes.rows[0];
        const resolvedDeptId = department_id ? Number(department_id) : emp.department_id || null;

        // 2. Load overtime policy (explicit or active default if configured)
        let policy: any = null;
        if (policy_id) {
          const pRes = await client.query(`SELECT * FROM overtime_policies WHERE id = $1 LIMIT 1`, [Number(policy_id)]);
          policy = pRes.rows?.[0] || null;
        } else {
          const pRes = await client.query(`SELECT * FROM overtime_policies WHERE is_active = TRUE ORDER BY id DESC LIMIT 1`).catch(() => ({ rows: [] }));
          policy = pRes.rows?.[0] || null;
        }

        // 3. Check normal-shift boundary so normal working hours are NOT double-counted as overtime
        let normalWindow: { start_at: string; end_at: string } | null = null;
        if (shift_id && timingCat !== 'non_working_day') {
          const shRes = await client.query(`SELECT start_time, end_time, is_overnight, working_days FROM manufacturing_shifts WHERE id = $1 LIMIT 1`, [Number(shift_id)]);
          const sh = shRes.rows?.[0];
          if (sh && sh.start_time && sh.end_time) {
            const dow = new Date(`${otDate}T00:00:00.000Z`).getUTCDay();
            const wDays: number[] = Array.isArray(sh.working_days) ? sh.working_days.map(Number) : [1, 2, 3, 4, 5, 6];
            if (wDays.includes(dow)) {
              const ns = new Date(`${otDate}T${String(sh.start_time).slice(0, 5)}:00.000Z`);
              let ne = new Date(`${otDate}T${String(sh.end_time).slice(0, 5)}:00.000Z`);
              if (sh.is_overnight || ne.getTime() <= ns.getTime()) {
                ne = new Date(ne.getTime() + 86_400_000);
              }
              normalWindow = { start_at: ns.toISOString(), end_at: ne.toISOString() };
            }
          }
        }

        const boundary = splitOvertimeBoundaryMinutes({ start_at: startDt, end_at: endDt }, normalWindow);
        if (boundary.net_overtime_minutes <= 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: 'Overtime window falls entirely inside normal shift hours. Overtime must be outside normal shift boundaries.',
          });
        }

        // 4. Policy eligibility & daily/weekly limits validation
        if (policy) {
          const eligTypes = Array.isArray(policy.eligible_employee_types) ? policy.eligible_employee_types : [];
          if (eligTypes.length > 0 && emp.employee_type && !eligTypes.includes(emp.employee_type)) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              success: false,
              message: `Employee type "${emp.employee_type}" is not eligible under overtime policy "${policy.policy_name}".`,
            });
          }
          const eligDepts = Array.isArray(policy.eligible_department_ids) ? policy.eligible_department_ids.map(Number) : [];
          if (eligDepts.length > 0 && resolvedDeptId && !eligDepts.includes(Number(resolvedDeptId))) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              success: false,
              message: `Employee's department is not eligible under overtime policy "${policy.policy_name}".`,
            });
          }
          if (is_post_work_emergency && !policy.allow_emergency_post_approval) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              success: false,
              message: `Policy "${policy.policy_name}" does not allow post-work emergency overtime submissions.`,
            });
          }
          if (policy.min_overtime_minutes && boundary.net_overtime_minutes < Number(policy.min_overtime_minutes)) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              success: false,
              message: `Overtime duration (${boundary.net_overtime_minutes} min) is below policy minimum (${policy.min_overtime_minutes} min).`,
            });
          }
          if (policy.max_daily_overtime_minutes) {
            const daySumRes = await client.query(
              `SELECT COALESCE(SUM(planned_minutes), 0)::numeric AS mins
               FROM employee_overtime_records
               WHERE employee_id = $1 AND overtime_date = $2::date AND status NOT IN ('rejected', 'cancelled')`,
              [emp.id, otDate]
            );
            const existingDayMins = Number(daySumRes.rows?.[0]?.mins || 0);
            if (existingDayMins + boundary.net_overtime_minutes > Number(policy.max_daily_overtime_minutes)) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                success: false,
                message: `Daily overtime limit exceeded (${existingDayMins + boundary.net_overtime_minutes} > ${policy.max_daily_overtime_minutes} min under "${policy.policy_name}").`,
              });
            }
          }
          if (policy.max_weekly_overtime_minutes) {
            const wkSumRes = await client.query(
              `SELECT COALESCE(SUM(planned_minutes), 0)::numeric AS mins
               FROM employee_overtime_records
               WHERE employee_id = $1
                 AND overtime_date >= ($2::date - INTERVAL '6 days')
                 AND overtime_date <= $2::date
                 AND status NOT IN ('rejected', 'cancelled')`,
              [emp.id, otDate]
            );
            const existingWkMins = Number(wkSumRes.rows?.[0]?.mins || 0);
            if (existingWkMins + boundary.net_overtime_minutes > Number(policy.max_weekly_overtime_minutes)) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                success: false,
                message: `Weekly overtime limit exceeded (${existingWkMins + boundary.net_overtime_minutes} > ${policy.max_weekly_overtime_minutes} min under "${policy.policy_name}").`,
              });
            }
          }
        }

        // 5. Duplicate / overlapping overtime guard for the same employee
        const overlapRes = await client.query(
          `SELECT overtime_code, planned_start_at, planned_end_at
           FROM employee_overtime_records
           WHERE employee_id = $1
             AND status NOT IN ('rejected', 'cancelled')
             AND planned_start_at < $3::timestamptz
             AND planned_end_at > $2::timestamptz
           LIMIT 1`,
          [emp.id, startDt.toISOString(), endDt.toISOString()]
        );
        if (overlapRes.rows && overlapRes.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message: `Overlapping overtime conflict: Employee already has overtime record ${overlapRes.rows[0].overtime_code} during this time window.`,
          });
        }

        const initialStatus = status === 'draft' ? 'draft' : 'requested';
        const resolvedMult =
          incentive_multiplier !== undefined && incentive_multiplier !== '' && incentive_multiplier !== null
            ? Number(incentive_multiplier)
            : policy?.default_incentive_multiplier
            ? Number(policy.default_incentive_multiplier)
            : null;
        const otDowntime = Math.max(0, Number(overtime_downtime_minutes || 0));

        let actualMins: number | null = null;
        let actStartIso: string | null = null;
        let actEndIso: string | null = null;
        if (actual_start_at && actual_end_at) {
          const asDt = new Date(actual_start_at);
          const aeDt = new Date(actual_end_at);
          if (aeDt.getTime() > asDt.getTime()) {
            actStartIso = asDt.toISOString();
            actEndIso = aeDt.toISOString();
            const actBoundary = splitOvertimeBoundaryMinutes({ start_at: asDt, end_at: aeDt }, normalWindow);
            actualMins = actBoundary.net_overtime_minutes;
          }
        }

        const code = await generateAutoCode(client, 78201022, 'employee_overtime_records', 'overtime_code', 'OT', 5);
        const ins = await client.query(
          `INSERT INTO employee_overtime_records
           (overtime_code, employee_id, department_id, shift_id, operation_id, product_id, production_order_id,
            workstation, policy_id, overtime_date, overtime_type, timing_category,
            planned_start_at, planned_end_at, planned_minutes,
            actual_start_at, actual_end_at, actual_minutes, overtime_downtime_minutes,
            incentive_multiplier, status, is_post_work_emergency, reason, requested_by, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,NOW(),NOW())
           RETURNING *`,
          [
            code,
            emp.id,
            resolvedDeptId,
            shift_id ? Number(shift_id) : null,
            operation_id ? Number(operation_id) : null,
            product_id ? Number(product_id) : null,
            production_order_id ? Number(production_order_id) : null,
            String(workstation || '').trim(),
            policy?.id || null,
            otDate,
            otType,
            timingCat,
            startDt.toISOString(),
            endDt.toISOString(),
            boundary.net_overtime_minutes,
            actStartIso,
            actEndIso,
            actualMins,
            otDowntime,
            resolvedMult,
            initialStatus,
            Boolean(is_post_work_emergency),
            String(reason || '').trim(),
            req.user!.email,
          ]
        );
        const created = ins.rows[0];

        await client
          .query(
            `INSERT INTO overtime_audit_history
             (overtime_record_id, overtime_code, action, previous_status, new_status, reason, after_snapshot, performed_by, created_at)
             VALUES ($1, $2, 'created', NULL, $3, $4, $5::jsonb, $6, NOW())`,
            [created.id, code, initialStatus, String(reason || 'Overtime requested').trim(), JSON.stringify(created), req.user!.email]
          )
          .catch(() => {});

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'EmployeeOvertime',
          entityId: code,
          action: 'OVERTIME_REQUESTED',
          afterValues: { ...created, normal_overlap_removed_minutes: boundary.overlap_removed_minutes },
        });

        await client.query('COMMIT');
        return res.status(201).json({
          success: true,
          message: `Overtime ${code} created (${boundary.net_overtime_minutes} net OT min${boundary.overlap_removed_minutes > 0 ? `, ${boundary.overlap_removed_minutes} min normal-shift overlap excluded` : ''}).`,
          data: { ...created, boundary_split: boundary },
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to create overtime record.');
      } finally {
        client.release();
      }
    }
  );

  router.put(
    '/overtime/records/:id',
    requireAnyPermission(['operations.overtime.request', 'operations.overtime.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const body = req.body || {};
        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM employee_overtime_records WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Overtime record not found.' });
        }
        const prev = prevRes.rows[0];
        if (['completed', 'cancelled', 'rejected'].includes(prev.status)) {
          await client.query('ROLLBACK');
          return res.status(409).json({ success: false, message: `Overtime ${prev.overtime_code} is ${prev.status} and cannot be edited.` });
        }

        const nextStart = body.planned_start_at ? new Date(body.planned_start_at) : new Date(prev.planned_start_at);
        const nextEnd = body.planned_end_at ? new Date(body.planned_end_at) : new Date(prev.planned_end_at);
        if (nextEnd.getTime() <= nextStart.getTime()) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Planned end time must be after planned start time.' });
        }
        const nextPlannedMins = round2((nextEnd.getTime() - nextStart.getTime()) / 60_000);

        const upd = await client.query(
          `UPDATE employee_overtime_records
           SET operation_id = $1, product_id = $2, production_order_id = $3, workstation = $4,
               timing_category = $5, planned_start_at = $6, planned_end_at = $7, planned_minutes = $8,
               incentive_multiplier = $9, reason = $10, updated_at = NOW()
           WHERE id = $11 RETURNING *`,
          [
            body.operation_id !== undefined ? (body.operation_id ? Number(body.operation_id) : null) : prev.operation_id,
            body.product_id !== undefined ? (body.product_id ? Number(body.product_id) : null) : prev.product_id,
            body.production_order_id !== undefined ? (body.production_order_id ? Number(body.production_order_id) : null) : prev.production_order_id,
            body.workstation !== undefined ? String(body.workstation || '').trim() : prev.workstation,
            body.timing_category !== undefined ? String(body.timing_category) : prev.timing_category,
            nextStart.toISOString(),
            nextEnd.toISOString(),
            nextPlannedMins,
            body.incentive_multiplier !== undefined ? (body.incentive_multiplier ? Number(body.incentive_multiplier) : null) : prev.incentive_multiplier,
            body.reason !== undefined ? String(body.reason || '').trim() : prev.reason,
            id,
          ]
        );

        await client
          .query(
            `INSERT INTO overtime_audit_history
             (overtime_record_id, overtime_code, action, previous_status, new_status, reason, before_snapshot, after_snapshot, performed_by, created_at)
             VALUES ($1, $2, 'updated', $3, $3, $4, $5::jsonb, $6::jsonb, $7, NOW())`,
            [id, prev.overtime_code, prev.status, String(body.reason || 'Updated overtime record'), JSON.stringify(prev), JSON.stringify(upd.rows[0]), req.user!.email]
          )
          .catch(() => {});

        await client.query('COMMIT');
        return res.json({ success: true, message: `Overtime ${prev.overtime_code} updated.`, data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to update overtime record.');
      } finally {
        client.release();
      }
    }
  );

  router.post(
    '/overtime/records/:id/decision',
    requireAnyPermission(['operations.overtime.approve', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const { decision, decision_notes } = req.body || {};
        const cleanDecision = String(decision || '').toLowerCase();
        if (!['approve', 'reject', 'cancel'].includes(cleanDecision)) {
          client.release();
          return res.status(400).json({ success: false, message: 'Decision must be approve, reject, or cancel.' });
        }

        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM employee_overtime_records WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Overtime record not found.' });
        }
        const prev = prevRes.rows[0];
        if (['cancelled', 'rejected'].includes(prev.status)) {
          await client.query('ROLLBACK');
          return res.status(409).json({ success: false, message: `Overtime ${prev.overtime_code} is already ${prev.status}.` });
        }

        const nextStatus =
          cleanDecision === 'approve'
            ? prev.is_post_work_emergency && prev.actual_end_at
              ? 'completed'
              : 'approved'
            : cleanDecision === 'reject'
            ? 'rejected'
            : 'cancelled';

        const upd = await client.query(
          `UPDATE employee_overtime_records
           SET status = $1, approved_by = $2, approved_at = NOW(), decision_notes = $3, updated_at = NOW()
           WHERE id = $4 RETURNING *`,
          [nextStatus, req.user!.email, String(decision_notes || '').trim(), id]
        );

        await client
          .query(
            `INSERT INTO overtime_audit_history
             (overtime_record_id, overtime_code, action, previous_status, new_status, reason, before_snapshot, after_snapshot, performed_by, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, NOW())`,
            [id, prev.overtime_code, cleanDecision, prev.status, nextStatus, String(decision_notes || '').trim(), JSON.stringify(prev), JSON.stringify(upd.rows[0]), req.user!.email]
          )
          .catch(() => {});

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'EmployeeOvertime',
          entityId: prev.overtime_code,
          action: `OVERTIME_${nextStatus.toUpperCase()}`,
          beforeValues: { status: prev.status },
          afterValues: { status: nextStatus, approved_by: req.user!.email },
          reason: String(decision_notes || ''),
        });

        await client.query('COMMIT');
        return res.json({ success: true, message: `Overtime ${prev.overtime_code} marked as ${nextStatus}.`, data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to process overtime approval decision.');
      } finally {
        client.release();
      }
    }
  );

  router.post(
    '/overtime/records/:id/actual',
    requireAnyPermission(['operations.overtime.request', 'operations.overtime.approve', 'operations.overtime.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const id = Number(req.params.id);
        const { actual_start_at, actual_end_at, overtime_downtime_minutes, mark_completed, notes } = req.body || {};

        await client.query('BEGIN');
        const prevRes = await client.query(`SELECT * FROM employee_overtime_records WHERE id = $1 FOR UPDATE`, [id]);
        if (!prevRes.rows || prevRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Overtime record not found.' });
        }
        const prev = prevRes.rows[0];
        if (!['approved', 'in_progress', 'requested'].includes(prev.status)) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message: `Cannot record actuals for overtime ${prev.overtime_code} in status "${prev.status}".`,
          });
        }
        if (prev.status === 'requested' && !prev.is_post_work_emergency) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: 'Planned overtime must be approved before recording actual execution.',
          });
        }

        const actStart = actual_start_at ? new Date(actual_start_at) : prev.actual_start_at ? new Date(prev.actual_start_at) : new Date(prev.planned_start_at);
        const actEnd = actual_end_at ? new Date(actual_end_at) : mark_completed ? new Date() : prev.actual_end_at ? new Date(prev.actual_end_at) : null;
        if (actEnd && actEnd.getTime() <= actStart.getTime()) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Actual overtime end time must be after actual start time.' });
        }

        const actualMins = actEnd ? round2((actEnd.getTime() - actStart.getTime()) / 60_000) : prev.actual_minutes;
        const dtMins = overtime_downtime_minutes !== undefined ? Math.max(0, Number(overtime_downtime_minutes)) : Number(prev.overtime_downtime_minutes || 0);
        const nextStatus =
          prev.status === 'requested'
            ? 'requested'
            : actEnd || mark_completed
            ? 'completed'
            : 'in_progress';

        const upd = await client.query(
          `UPDATE employee_overtime_records
           SET actual_start_at = $1, actual_end_at = $2, actual_minutes = $3,
               overtime_downtime_minutes = $4, status = $5,
               decision_notes = COALESCE(NULLIF($6, ''), decision_notes), updated_at = NOW()
           WHERE id = $7 RETURNING *`,
          [actStart.toISOString(), actEnd ? actEnd.toISOString() : null, actualMins, round2(dtMins), nextStatus, String(notes || '').trim(), id]
        );

        await client
          .query(
            `INSERT INTO overtime_audit_history
             (overtime_record_id, overtime_code, action, previous_status, new_status, reason, before_snapshot, after_snapshot, performed_by, created_at)
             VALUES ($1, $2, 'actual_recorded', $3, $4, $5, $6::jsonb, $7::jsonb, $8, NOW())`,
            [id, prev.overtime_code, prev.status, nextStatus, String(notes || 'Recorded actual overtime execution'), JSON.stringify(prev), JSON.stringify(upd.rows[0]), req.user!.email]
          )
          .catch(() => {});

        await client.query('COMMIT');
        return res.json({
          success: true,
          message: `Actual overtime recorded for ${prev.overtime_code} (${actualMins ?? 0} min, status: ${nextStatus}).`,
          data: upd.rows[0],
        });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to record actual overtime.');
      } finally {
        client.release();
      }
    }
  );

  router.get('/overtime/records/:id/history', requireAnyPermission(['operations.overtime.view', ...READ_SCOPED_PERMS]), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT * FROM overtime_audit_history WHERE overtime_record_id = $1 ORDER BY created_at DESC, id DESC`,
        [Number(req.params.id)]
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch overtime audit history.');
    }
  });

  // Helper to evaluate Overtime Analytics Report (separate Normal vs Overtime performance & quality)
  const buildOvertimeReportData = async (
    db: { query: DbClientLike['query'] },
    filters: { startDate: string; endDate: string; departmentId?: number; employeeId?: number; shiftId?: number; operationId?: number }
  ) => {
    const policy = await loadActiveScoringPolicy(db);
    const startIso = `${filters.startDate}T00:00:00.000Z`;
    const endIso = `${filters.endDate}T23:59:59.999Z`;

    const otParams: any[] = [filters.startDate, filters.endDate];
    let otSql = `
      SELECT ot.*,
             pe.emp_id, pe.first_name, pe.last_name,
             COALESCE(d.name, pe.department, '') AS department_name,
             ms.name AS shift_name,
             mo.operation_code, mo.name AS operation_name
      FROM employee_overtime_records ot
      JOIN performance_employees pe ON pe.id = ot.employee_id
      LEFT JOIN departments d ON d.id = COALESCE(ot.department_id, pe.department_id)
      LEFT JOIN manufacturing_shifts ms ON ms.id = ot.shift_id
      LEFT JOIN manufacturing_operations mo ON mo.id = ot.operation_id
      WHERE ot.overtime_date >= $1::date AND ot.overtime_date <= $2::date
    `;
    if (filters.departmentId) {
      otParams.push(filters.departmentId);
      otSql += ` AND COALESCE(ot.department_id, pe.department_id) = $${otParams.length}`;
    }
    if (filters.employeeId) {
      otParams.push(filters.employeeId);
      otSql += ` AND ot.employee_id = $${otParams.length}`;
    }
    if (filters.shiftId) {
      otParams.push(filters.shiftId);
      otSql += ` AND ot.shift_id = $${otParams.length}`;
    }
    if (filters.operationId) {
      otParams.push(filters.operationId);
      otSql += ` AND ot.operation_id = $${otParams.length}`;
    }
    otSql += ` ORDER BY ot.overtime_date DESC, ot.id DESC`;

    const [otRes, evRes, dtRes, qcRes] = await Promise.all([
      db.query(otSql, otParams),
      db
        .query(
          `SELECT e.employee_id, e.operation_id, e.quantity, e.standard_time_snapshot_minutes,
                  e.event_timestamp, e.overtime_record_id
           FROM hardware_production_events e
           WHERE e.processing_status IN ('accepted', 'resolved_accepted')
             AND e.event_timestamp >= $1::timestamptz AND e.event_timestamp <= $2::timestamptz`,
          [startIso, endIso]
        )
        .catch(() => ({ rows: [] })),
      db
        .query(
          `SELECT employee_id, department_id, workstation, scope_type, affected_employee_ids, start_at, end_at, duration_minutes
           FROM production_downtime_logs
           WHERE is_approved = TRUE AND start_at <= $2::timestamptz AND COALESCE(end_at, start_at) >= $1::timestamptz`,
          [startIso, endIso]
        )
        .catch(() => ({ rows: [] })),
      db
        .query(
          `SELECT employee_id, operation_id, first_pass_accepted_qty, accepted_after_rework_qty, rejected_qty, rework_qty, inspected_at
           FROM operation_quality_inspections
           WHERE inspected_at >= $1::timestamptz AND inspected_at <= $2::timestamptz`,
          [startIso, endIso]
        )
        .catch(() => ({ rows: [] })),
    ]);

    const otRecords = otRes.rows || [];
    const events = evRes.rows || [];
    const downtimes = dtRes.rows || [];
    const inspections = qcRes.rows || [];

    const approvedOt = otRecords.filter((r: any) => ['approved', 'in_progress', 'completed'].includes(r.status));
    const byEmployee = new Map<number, any>();

    for (const ot of approvedOt) {
      const empId = Number(ot.employee_id);
      const winStart = new Date(ot.actual_start_at || ot.planned_start_at).getTime();
      const winEnd = new Date(ot.actual_end_at || ot.planned_end_at).getTime();
      const grossOtMin = Number(ot.actual_minutes || ot.planned_minutes || 0);

      // Merge any logged approved downtime overlapping this overtime window + explicit overtime_downtime_minutes
      const empDtIntervals = downtimes.filter((d: any) => {
        if (Number(d.employee_id) === empId) return true;
        if (Array.isArray(d.affected_employee_ids) && d.affected_employee_ids.map(Number).includes(empId)) return true;
        if (d.scope_type === 'workstation' && ot.workstation && String(d.workstation).toUpperCase() === String(ot.workstation).toUpperCase()) return true;
        if (d.scope_type === 'department' && ot.department_id && Number(d.department_id) === Number(ot.department_id)) return true;
        return false;
      });
      const mergedDt = computeNonOverlappingDowntimeMinutes(empDtIntervals, winStart, winEnd);
      const totalOtDt = round2(Math.max(Number(ot.overtime_downtime_minutes || 0), mergedDt.total_minutes));

      // Attribute production events strictly inside this overtime record
      const otEvents = events.filter((e: any) => {
        if (Number(e.employee_id) !== empId) return false;
        if (e.overtime_record_id && Number(e.overtime_record_id) === Number(ot.id)) return true;
        const ts = new Date(e.event_timestamp).getTime();
        return ts >= winStart && ts <= winEnd;
      });
      const otQty = otEvents.reduce((s: number, e: any) => s + Number(e.quantity || 0), 0);
      const otStdGross = otEvents.reduce((s: number, e: any) => s + Number(e.quantity || 0) * Number(e.standard_time_snapshot_minutes || 0), 0);

      // Attribute QC inspections overlapping the overtime window
      const otQc = inspections.filter((q: any) => {
        if (Number(q.employee_id) !== empId) return false;
        const ts = new Date(q.inspected_at).getTime();
        return ts >= winStart && ts <= winEnd + 3_600_000;
      });
      const otAcc = otQc.reduce((s: number, q: any) => s + Number(q.first_pass_accepted_qty || 0) + Number(q.accepted_after_rework_qty || 0), 0);
      const otRej = otQc.reduce((s: number, q: any) => s + Number(q.rejected_qty || 0), 0);
      const otRew = otQc.reduce((s: number, q: any) => s + Number(q.rework_qty || 0), 0);

      let bucket = byEmployee.get(empId);
      if (!bucket) {
        bucket = {
          employee_id: empId,
          emp_id: ot.emp_id,
          employee_name: `${ot.first_name || ''} ${ot.last_name || ''}`.trim(),
          department_name: ot.department_name || '',
          overtime_sessions: 0,
          planned_overtime_minutes: 0,
          actual_overtime_minutes: 0,
          overtime_downtime_minutes: 0,
          overtime_output_qty: 0,
          overtime_accepted_qty: 0,
          overtime_rejected_qty: 0,
          overtime_rework_qty: 0,
          overtime_std_minutes_gross: 0,
          incentive_multiplier: ot.incentive_multiplier ? Number(ot.incentive_multiplier) : null,
        };
        byEmployee.set(empId, bucket);
      }
      bucket.overtime_sessions += 1;
      bucket.planned_overtime_minutes = round2(bucket.planned_overtime_minutes + Number(ot.planned_minutes || 0));
      bucket.actual_overtime_minutes = round2(bucket.actual_overtime_minutes + grossOtMin);
      bucket.overtime_downtime_minutes = round2(bucket.overtime_downtime_minutes + totalOtDt);
      bucket.overtime_output_qty = round2(bucket.overtime_output_qty + otQty);
      bucket.overtime_accepted_qty = round2(bucket.overtime_accepted_qty + otAcc);
      bucket.overtime_rejected_qty = round2(bucket.overtime_rejected_qty + otRej);
      bucket.overtime_rework_qty = round2(bucket.overtime_rework_qty + otRew);
      bucket.overtime_std_minutes_gross = round2(bucket.overtime_std_minutes_gross + otStdGross);
    }

    const employeeRows = Array.from(byEmployee.values()).map((b) => {
      // Normal output for comparison (events NOT linked to overtime)
      const empNormalEvents = events.filter((e: any) => Number(e.employee_id) === b.employee_id && !e.overtime_record_id);
      const normalQty = empNormalEvents.reduce((s: number, e: any) => s + Number(e.quantity || 0), 0);
      const normalStd = empNormalEvents.reduce((s: number, e: any) => s + Number(e.quantity || 0) * Number(e.standard_time_snapshot_minutes || 0), 0);
      const summary = calculateOvertimePerformanceSummary({
        normal_submitted_qty: normalQty,
        normal_accepted_qty: normalQty,
        normal_std_minutes_gross: normalStd,
        normal_std_minutes_accepted: normalStd,
        normal_available_minutes: 480,
        overtime_submitted_qty: b.overtime_output_qty,
        overtime_accepted_qty: b.overtime_accepted_qty,
        overtime_rejected_qty: b.overtime_rejected_qty,
        overtime_rework_qty: b.overtime_rework_qty,
        overtime_std_minutes_gross: b.overtime_std_minutes_gross,
        overtime_std_minutes_accepted: b.overtime_std_minutes_gross,
        overtime_gross_minutes: b.actual_overtime_minutes,
        overtime_downtime_minutes: b.overtime_downtime_minutes,
        productivity_metric_mode: policy.productivity_metric_mode,
      });

      return {
        ...b,
        planned_overtime_hours: round2(b.planned_overtime_minutes / 60),
        actual_overtime_hours: round2(b.actual_overtime_minutes / 60),
        eligible_overtime_minutes: summary.overtime_eligible_productive_minutes,
        eligible_overtime_hours: round2(summary.overtime_eligible_productive_minutes / 60),
        overtime_productivity_pct: summary.overtime_productivity_pct,
        overtime_quality_pct: summary.overtime_quality_pct,
        normal_output_qty: summary.normal_output_qty,
        combined_output_qty: summary.combined_output_qty,
      };
    });

    const totals = {
      total_records: otRecords.length,
      approved_or_completed_count: approvedOt.length,
      pending_approval_count: otRecords.filter((r: any) => r.status === 'requested').length,
      rejected_count: otRecords.filter((r: any) => r.status === 'rejected').length,
      total_planned_hours: round2(approvedOt.reduce((s: number, r: any) => s + Number(r.planned_minutes || 0), 0) / 60),
      total_actual_hours: round2(employeeRows.reduce((s, r) => s + r.actual_overtime_hours, 0)),
      total_overtime_output_qty: round2(employeeRows.reduce((s, r) => s + r.overtime_output_qty, 0)),
    };

    return { start_date: filters.startDate, end_date: filters.endDate, totals, employees: employeeRows, records: otRecords };
  };

  router.get(
    '/overtime/reports',
    requireAnyPermission(['operations.overtime.view', 'operations.overtime.manage', ...READ_SCOPED_PERMS]),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const access = resolveOperationsAccess(req);
        const today = new Date().toISOString().slice(0, 10);
        const startDate = typeof req.query.start_date === 'string' && req.query.start_date ? req.query.start_date.slice(0, 10) : today;
        const endDate = typeof req.query.end_date === 'string' && req.query.end_date ? req.query.end_date.slice(0, 10) : today;
        const scopeCheck = await enforceOperationsScope(
          db,
          access,
          req.query.department_id ? Number(req.query.department_id) : undefined,
          req.query.employee_id ? Number(req.query.employee_id) : undefined
        );
        if (!scopeCheck.allowed) {
          return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
        }
        const report = await buildOvertimeReportData(db, {
          startDate,
          endDate,
          departmentId: scopeCheck.departmentId,
          employeeId: scopeCheck.employeeId,
          shiftId: req.query.shift_id ? Number(req.query.shift_id) : undefined,
          operationId: req.query.operation_id ? Number(req.query.operation_id) : undefined,
        });
        return res.json({ success: true, data: report });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to generate overtime report.');
      }
    }
  );

  router.get(
    '/overtime/reports/export',
    requirePermission('operations.reports.export'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const db = await getDb();
        const format = String(req.query.format || 'xlsx').toLowerCase();
        const today = new Date().toISOString().slice(0, 10);
        const startDate = typeof req.query.start_date === 'string' && req.query.start_date ? req.query.start_date.slice(0, 10) : today;
        const endDate = typeof req.query.end_date === 'string' && req.query.end_date ? req.query.end_date.slice(0, 10) : today;

        const report = await buildOvertimeReportData(db, {
          startDate,
          endDate,
          departmentId: req.query.department_id ? Number(req.query.department_id) : undefined,
          employeeId: req.query.employee_id ? Number(req.query.employee_id) : undefined,
        });

        if (format === 'pdf') {
          const lines: string[] = [
            `Period: ${startDate} to ${endDate} | Approved/Completed Sessions: ${report.totals.approved_or_completed_count}`,
            `Planned OT Hours: ${report.totals.total_planned_hours}h | Actual OT Hours: ${report.totals.total_actual_hours}h | OT Output: ${report.totals.total_overtime_output_qty}`,
            '----------------------------------------------------------------------------------------------------',
            'Emp ID | Employee | Dept | Actual OT (h) | OT Output | OT Prod % | OT Qual % | Multiplier',
          ];
          for (const r of report.employees) {
            lines.push(
              `${r.emp_id} | ${r.employee_name} | ${r.department_name || '-'} | ${r.actual_overtime_hours}h | ${r.overtime_output_qty} | ${r.overtime_productivity_pct}% | ${r.overtime_quality_pct !== null ? `${r.overtime_quality_pct}%` : 'Pending'} | ${r.incentive_multiplier ?? '-'}`
            );
          }
          const pdfBuf = buildSimplePdfBuffer(`NEXORA Overtime Performance Report (${startDate} - ${endDate})`, lines);
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `attachment; filename="nexora-overtime-report-${startDate}.pdf"`);
          return res.send(pdfBuf);
        }

        const wb = XLSX.utils.book_new();
        const empSheet = XLSX.utils.json_to_sheet(
          report.employees.map((r) => ({
            'Employee ID': r.emp_id,
            'Employee Name': r.employee_name,
            Department: r.department_name,
            'OT Sessions': r.overtime_sessions,
            'Planned OT (hrs)': r.planned_overtime_hours,
            'Actual OT (hrs)': r.actual_overtime_hours,
            'OT Downtime (min)': r.overtime_downtime_minutes,
            'Eligible OT (hrs)': r.eligible_overtime_hours,
            'Normal Output Qty': r.normal_output_qty,
            'Overtime Output Qty': r.overtime_output_qty,
            'OT Productivity %': r.overtime_productivity_pct,
            'OT Quality %': r.overtime_quality_pct ?? 'Pending',
            'Incentive Multiplier': r.incentive_multiplier ?? '',
          }))
        );
        XLSX.utils.book_append_sheet(wb, empSheet, 'Overtime Summary');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="nexora-overtime-report-${startDate}.xlsx"`);
        return res.send(buf);
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to export overtime report.');
      }
    }
  );
}
