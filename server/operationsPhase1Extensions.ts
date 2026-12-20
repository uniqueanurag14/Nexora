/**
 * NEXORA ERP — Phase 1 Completion Extensions for Operations Performance Engine
 *
 * Modular extension routes mounted under /api/operations-engine:
 * - Shift editing & activation, BOM predecessor/parallel stage edit & revision history
 * - Assignment edit, cancellation, bulk shift assignment, visual shift roster & workstation calendar
 * - Defect Reason Master, Defect Pareto analytics, batch QC hold/release, secure QC photo attachments
 * - WIP manual adjustment, WIP ageing & stuck-between-operations queue, printable assembly traveler
 * - Configurable manufacturing calendar & holidays, What-If staffing simulator,
 *   forecast-vs-actual history, automated bottleneck escalation alerts, Excel/PDF forecast exports
 * - Reward rule edit/toggle, authorized payout disbursement, payout summary, printable certificate
 * - Strictly self-scoped Employee Self-Service Scorecard
 * - Production Reporting (daily/weekly/monthly) & Scheduled Reporting with delivery history
 */

import { Router, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { getDb, DbClientLike } from './db';
import {
  calculateForecastAndBottlenecks,
  calculateShiftDurationMinutes,
  ForecastOperationInput,
  round2,
} from './services/manufacturingEngine';
import { emailService } from './emailService';
import type { AuthenticatedRequest } from '../server';
import type { OperationsAccessContext } from './operationsPerformanceRoutes';

export interface Phase1ExtensionDeps {
  requirePermission: (code: string) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requireAnyPermission: (codes: string[]) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  READ_SCOPED_PERMS: string[];
  PERFORMANCE_REPORTS_VIEW_PERMS: string[];
  REWARDS_VIEW_PERMS: string[];
  sendApiError: (res: Response, err: any, fallbackMessage: string) => any;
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
  loadProductionOrderReadiness: (db: { query: DbClientLike['query'] }, orderId: number) => Promise<any>;
  buildOrderForecast: (db: { query: DbClientLike['query'] }, orderId: number) => Promise<any>;
  evaluateEmployeePerformanceReport: (
    db: { query: DbClientLike['query'] },
    filters: any
  ) => Promise<any>;
  loadActiveScoringPolicy: (db: { query: DbClientLike['query'] }) => Promise<any>;
  resolveOperationsAccess: (req: AuthenticatedRequest) => OperationsAccessContext;
  enforceOperationsScope: (
    db: { query: DbClientLike['query'] },
    access: OperationsAccessContext,
    requestedDepartmentId?: number,
    requestedEmployeeId?: number
  ) => Promise<{ allowed: boolean; denyMessage?: string; departmentId?: number; employeeId?: number }>;
}

const QC_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'qc_evidence');
const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};
const MAX_QC_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

function ensureQcUploadDir(): string {
  if (!fs.existsSync(QC_UPLOAD_DIR)) {
    fs.mkdirSync(QC_UPLOAD_DIR, { recursive: true });
  }
  return QC_UPLOAD_DIR;
}

function buildSimplePdfBuffer(title: string, lines: string[]): Buffer {
  const safePdfText = (s: string) =>
    String(s || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const maxLines = lines.slice(0, 46);
  const contentParts: string[] = [
    'BT',
    '/F1 14 Tf',
    '42 790 Td',
    `(${safePdfText(title)}) Tj`,
    '/F1 9 Tf',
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

async function emitDashboardNotification(
  db: { query: DbClientLike['query'] },
  params: {
    uid: string;
    type: string;
    severity: 'info' | 'warning' | 'critical' | 'success';
    title: string;
    message: string;
    targetPermission: string;
    departmentName?: string | null;
    actionRoute: string;
    metadata?: Record<string, any>;
  }
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO dashboard_notifications
       (notification_uid, notification_type, severity, title, message, target_permission, department_name, action_route, metadata_json, is_read, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, FALSE, NOW())
       ON CONFLICT (notification_uid) DO UPDATE
       SET severity = EXCLUDED.severity,
           title = EXCLUDED.title,
           message = EXCLUDED.message,
           metadata_json = EXCLUDED.metadata_json,
           is_read = FALSE,
           created_at = NOW()`,
      [
        params.uid,
        params.type,
        params.severity,
        params.title,
        params.message,
        params.targetPermission,
        params.departmentName || null,
        params.actionRoute,
        JSON.stringify(params.metadata || {}),
      ]
    );
  } catch {
    // Non-fatal if notifications table isn't migrated yet
  }
}

export async function loadCalendarSettings(db: { query: DbClientLike['query'] }) {
  try {
    const res = await db.query(
      `SELECT * FROM manufacturing_calendar_settings WHERE is_active = TRUE ORDER BY id DESC LIMIT 1`
    );
    if (res.rows && res.rows.length > 0) {
      const r = res.rows[0];
      return {
        id: Number(r.id),
        setting_name: String(r.setting_name || 'Standard Plant Calendar'),
        working_days_per_week: Number(r.working_days_per_week || 6),
        working_days_per_month: Number(r.working_days_per_month || 26),
        default_shift_minutes: Number(r.default_shift_minutes || 480),
        planned_break_minutes: Number(r.planned_break_minutes || 30),
        approved_downtime_minutes: Number(r.approved_downtime_minutes || 0),
        working_weekdays: Array.isArray(r.working_weekdays) ? r.working_weekdays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        updated_by: r.updated_by || null,
        updated_at: r.updated_at || null,
        persisted: true,
      };
    }
  } catch {}

  // Derive defaults from active shifts if calendar table has no row yet
  try {
    const shiftRes = await db.query(
      `SELECT available_productive_minutes, break_minutes, working_days FROM manufacturing_shifts WHERE is_active = TRUE ORDER BY id ASC LIMIT 1`
    );
    const s = shiftRes.rows?.[0];
    if (s) {
      const weekdays = Array.isArray(s.working_days) && s.working_days.length > 0 ? s.working_days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const wpw = weekdays.length;
      return {
        id: null,
        setting_name: 'Derived From Active Shift',
        working_days_per_week: wpw,
        working_days_per_month: Math.round((wpw / 7) * 30),
        default_shift_minutes: Number(s.available_productive_minutes || 480),
        planned_break_minutes: Number(s.break_minutes || 30),
        approved_downtime_minutes: 0,
        working_weekdays: weekdays,
        updated_by: null,
        updated_at: null,
        persisted: false,
      };
    }
  } catch {}

  return {
    id: null,
    setting_name: 'System Default (Not Yet Configured)',
    working_days_per_week: 6,
    working_days_per_month: 26,
    default_shift_minutes: 480,
    planned_break_minutes: 30,
    approved_downtime_minutes: 0,
    working_weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    updated_by: null,
    updated_at: null,
    persisted: false,
  };
}

export function registerOperationsPhase1Extensions(router: Router, deps: Phase1ExtensionDeps): void {
  const {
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
    resolveOperationsAccess,
    enforceOperationsScope,
  } = deps;

  // =========================================================================
  // A. SHIFT EDIT & ACTIVATE/DEACTIVATE + BOM STAGE EDIT & REVISION HISTORY
  // =========================================================================
  const normalizeWorkingDaysArray = (raw: any, fallback: number[] = [1, 2, 3, 4, 5, 6]): number[] => {
    if (!Array.isArray(raw) || raw.length === 0) return fallback;
    const mapStr: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
    const parsed = raw
      .map((item: any) => {
        if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6) return item;
        const s = String(item || '').trim().toLowerCase().slice(0, 3);
        if (s in mapStr) return mapStr[s];
        const n = Number(item);
        return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
      })
      .filter((n): n is number => n !== null);
    return parsed.length > 0 ? Array.from(new Set(parsed)).sort((a, b) => a - b) : fallback;
  };

  router.put(
    '/shifts/:id',
    requireAnyPermission(['operations.shifts.manage', 'operations.manage']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      const client = await db.connect();
      try {
        const shiftId = Number(req.params.id);
        if (!Number.isInteger(shiftId) || shiftId <= 0) {
          client.release();
          return res.status(400).json({ success: false, message: 'Valid shift ID is required.' });
        }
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
          is_active,
        } = req.body || {};

        await client.query('BEGIN');
        const existingRes = await client.query(`SELECT * FROM manufacturing_shifts WHERE id = $1 FOR UPDATE`, [shiftId]);
        if (!existingRes.rows || existingRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Shift not found.' });
        }
        const prev = existingRes.rows[0];
        const nextName = name !== undefined ? String(name).trim() : prev.name;
        const nextDesc = description !== undefined ? String(description || '').trim() : String(prev.description || '');
        const nextStart = start_time !== undefined ? String(start_time).trim() : prev.start_time;
        const nextEnd = end_time !== undefined ? String(end_time).trim() : prev.end_time;
        const nextBreaksInput = breaks !== undefined ? breaks : Array.isArray(prev.breaks) ? prev.breaks : null;

        const computed = calculateShiftDurationMinutes(
          nextStart,
          nextEnd,
          Array.isArray(nextBreaksInput) && nextBreaksInput.length > 0 ? nextBreaksInput : null,
          gross_minutes !== undefined ? Number(gross_minutes) : Number(prev.gross_minutes),
          break_minutes !== undefined ? Number(break_minutes) : Number(prev.break_minutes)
        );

        const nextGross =
          gross_minutes !== undefined && Number.isFinite(Number(gross_minutes)) && Number(gross_minutes) > 0
            ? Math.round(Number(gross_minutes))
            : computed.gross_minutes;
        const nextBreak =
          Array.isArray(nextBreaksInput) && nextBreaksInput.length > 0
            ? computed.total_break_minutes
            : break_minutes !== undefined && Number.isFinite(Number(break_minutes))
            ? Math.max(0, Math.round(Number(break_minutes)))
            : computed.total_break_minutes;
        const productiveDeducted =
          Array.isArray(nextBreaksInput) && nextBreaksInput.length > 0
            ? computed.breaks.reduce((sum, b) => sum + (b.deduct_from_productive ? b.duration_minutes : 0), 0)
            : nextBreak;
        const nextAvail = nextGross - productiveDeducted;

        if (!nextName || !Number.isFinite(nextGross) || !Number.isFinite(nextBreak) || nextAvail <= 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: 'Shift name and valid duration (gross_minutes > break_minutes) are required.',
          });
        }

        const nextEffFrom = effective_from !== undefined ? effective_from || null : prev.effective_from || null;
        const nextEffTo = effective_to !== undefined ? effective_to || null : prev.effective_to || null;
        if (nextEffFrom && nextEffTo && new Date(nextEffTo).getTime() < new Date(nextEffFrom).getTime()) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Effective end date must be on or after effective start date.' });
        }

        const prevDays = normalizeWorkingDaysArray(prev.working_days, [1, 2, 3, 4, 5, 6]);
        const nextWorkingDays = working_days !== undefined ? normalizeWorkingDaysArray(working_days, prevDays) : prevDays;
        const nextOvernight = is_overnight !== undefined ? Boolean(is_overnight) : computed.is_overnight;
        const nextActive = is_active !== undefined ? Boolean(is_active) : Boolean(prev.is_active);
        const storedBreaks = Array.isArray(nextBreaksInput) && nextBreaksInput.length > 0 ? computed.breaks : [];

        const upd = await client.query(
          `UPDATE manufacturing_shifts
           SET name = $1, description = $2, start_time = $3, end_time = $4, gross_minutes = $5, break_minutes = $6,
               available_productive_minutes = $7, working_days = $8::int[], is_overnight = $9,
               breaks = $10::jsonb, effective_from = $11, effective_to = $12, is_active = $13, updated_at = NOW()
           WHERE id = $14
           RETURNING *`,
          [
            nextName,
            nextDesc,
            nextStart,
            nextEnd,
            nextGross,
            nextBreak,
            nextAvail,
            nextWorkingDays,
            nextOvernight,
            JSON.stringify(storedBreaks),
            nextEffFrom,
            nextEffTo,
            nextActive,
            shiftId,
          ]
        );

        await logManufacturingAudit(client, {
          req,
          actorEmail: req.user!.email,
          entityType: 'ManufacturingShift',
          entityId: shiftId,
          action: nextActive !== Boolean(prev.is_active) ? (nextActive ? 'SHIFT_ACTIVATED' : 'SHIFT_DEACTIVATED') : 'SHIFT_UPDATED',
          beforeValues: prev,
          afterValues: upd.rows[0],
        });

        await client.query('COMMIT');
        return res.json({ success: true, message: `Shift "${nextName}" updated successfully.`, data: upd.rows[0] });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => {});
        return sendApiError(res, err, 'Failed to update shift.');
      } finally {
        client.release();
      }
    }
  );

  router.put('/structure/:stageId', requirePermission('operations.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const stageId = Number(req.params.stageId);
      const {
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
        change_reason,
      } = req.body || {};

      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM product_operation_structures WHERE id = $1 FOR UPDATE`, [stageId]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Product BOM operation stage not found.' });
      }
      const prev = prevRes.rows[0];
      const nextComp = component_name !== undefined ? String(component_name).trim() : prev.component_name;
      const nextQty = required_qty_per_unit !== undefined ? Number(required_qty_per_unit) : Number(prev.required_qty_per_unit);
      if (!nextComp || !Number.isFinite(nextQty) || nextQty <= 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Component name and positive required quantity are required.' });
      }

      const nextOverride =
        standard_time_override_minutes === undefined
          ? prev.standard_time_override_minutes
          : standard_time_override_minutes === null || standard_time_override_minutes === ''
          ? null
          : Number(standard_time_override_minutes);
      if (nextOverride !== null && (!Number.isFinite(nextOverride) || nextOverride <= 0)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Standard time override must be a positive number.' });
      }

      const nextPred =
        predecessor_operation_id === undefined
          ? prev.predecessor_operation_id || null
          : predecessor_operation_id === null || predecessor_operation_id === ''
          ? null
          : Number(predecessor_operation_id);
      if (nextPred !== null && nextPred === Number(prev.operation_id)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'An operation cannot be its own predecessor.' });
      }

      const nextParallel = parallel_group !== undefined ? String(parallel_group || '').trim() || null : prev.parallel_group || null;
      const nextSeq = sequence_order !== undefined ? Math.max(1, Number(sequence_order) || 1) : Number(prev.sequence_order || 1);
      const nextMand = is_mandatory !== undefined ? Boolean(is_mandatory) : Boolean(prev.is_mandatory);
      const nextAsm = is_assembly_stage !== undefined ? Boolean(is_assembly_stage) : Boolean(prev.is_assembly_stage);
      const nextActive = is_active !== undefined ? Boolean(is_active) : Boolean(prev.is_active);
      const nextNotes = notes !== undefined ? String(notes || '').trim() : prev.notes || '';
      const nextVersion = Number(prev.bom_version || 1) + 1;

      const upd = await client.query(
        `UPDATE product_operation_structures
         SET component_name = $1, required_qty_per_unit = $2, standard_time_override_minutes = $3,
             sequence_order = $4, predecessor_operation_id = $5, parallel_group = $6,
             is_mandatory = $7, is_assembly_stage = $8, is_active = $9, notes = $10,
             bom_version = $11, updated_at = NOW()
         WHERE id = $12
         RETURNING *`,
        [nextComp, nextQty, nextOverride, nextSeq, nextPred, nextParallel, nextMand, nextAsm, nextActive, nextNotes, nextVersion, stageId]
      );

      // Write BOM revision history
      await client.query(
        `INSERT INTO product_bom_revision_history
         (product_id, structure_id, revision_number, action, change_reason, before_snapshot, after_snapshot, changed_by, created_at)
         VALUES ($1, $2, $3, 'updated', $4, $5::jsonb, $6::jsonb, $7, NOW())`,
        [
          prev.product_id,
          stageId,
          nextVersion,
          String(change_reason || 'Updated BOM stage configuration').trim(),
          JSON.stringify(prev),
          JSON.stringify(upd.rows[0]),
          req.user!.email,
        ]
      ).catch(() => {});

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'ProductOperationStructure',
        entityId: stageId,
        action: 'PRODUCT_BOM_UPDATED',
        beforeValues: prev,
        afterValues: upd.rows[0],
        reason: String(change_reason || ''),
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: `BOM stage updated (Revision v${nextVersion}).`, data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to update product BOM stage.');
    } finally {
      client.release();
    }
  });

  router.get('/products/:productId/bom-history', requirePermission('operations.view'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT * FROM product_bom_revision_history WHERE product_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`,
        [Number(req.params.productId)]
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch product BOM revision history.');
    }
  });

  // =========================================================================
  // B. ASSIGNMENT EDIT, CANCEL, BULK SHIFT ASSIGNMENT & ROSTER CALENDAR
  // =========================================================================
  router.put('/assignments/:id', requireAnyPermission(['operations.assignments.edit', 'operations.assignments.manage', 'operations.assignments.close', 'operations.assignments.reopen']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      const id = Number(req.params.id);
      const {
        department_id,
        operation_id,
        product_id,
        production_order_id,
        shift_id,
        workstation,
        workstation_code,
        daily_target,
        daily_target_qty,
        supervisor_name,
        hardware_id,
        start_at,
        end_at,
        priority,
        assignment_date,
        notes,
        remarks,
        change_reason,
      } = req.body || {};
      if (priority !== undefined && !['low', 'medium', 'high', 'urgent'].includes(String(priority).trim().toLowerCase())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Priority must be low, medium, high, or urgent.' });
      }
      if (assignment_date !== undefined && assignment_date !== null && assignment_date !== '' && Number.isNaN(new Date(`${String(assignment_date).trim().slice(0, 10)}T00:00:00Z`).getTime())) {
        client.release();
        return res.status(400).json({ success: false, message: 'Invalid assignment_date.' });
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
        department_id ? Number(department_id) : (prev.department_id ? Number(prev.department_id) : undefined),
        Number(prev.employee_id)
      );
      if (!scopeCheck.allowed) {
        await client.query('ROLLBACK');
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }
      if (prev.status === 'completed' || prev.status === 'inactive' || prev.status === 'transferred') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Cannot edit assignment ${prev.assignment_code || `#${id}`} because its status is "${prev.status}". Only active assignments can be modified.`,
        });
      }

      const nextOp = operation_id !== undefined ? Number(operation_id) : Number(prev.operation_id);
      const nextProd = product_id !== undefined ? (product_id ? Number(product_id) : null) : prev.product_id;
      const nextOrder = production_order_id !== undefined ? (production_order_id ? Number(production_order_id) : null) : prev.production_order_id;
      const nextShift = shift_id !== undefined ? (shift_id ? Number(shift_id) : null) : prev.shift_id;
      const rawWs = workstation !== undefined ? workstation : workstation_code;
      const nextWs = rawWs !== undefined ? String(rawWs || '').trim() : String(prev.workstation ?? prev.workstation_code ?? '');
      const rawTarget = daily_target !== undefined ? daily_target : daily_target_qty;
      const nextTarget =
        rawTarget !== undefined
          ? rawTarget !== null && rawTarget !== ''
            ? Number(rawTarget)
            : null
          : prev.daily_target ?? prev.daily_target_qty ?? null;
      const nextSup = supervisor_name !== undefined ? String(supervisor_name || '').trim() : String(prev.supervisor_name || '');
      const nextHw = hardware_id !== undefined ? String(hardware_id || '').trim().toUpperCase() : String(prev.hardware_id || '');
      const nextStart = start_at || prev.start_at;
      const nextEnd = end_at !== undefined ? end_at || null : prev.end_at;
      const rawNotes = notes !== undefined ? notes : remarks;
      const nextNotes = rawNotes !== undefined ? String(rawNotes || '').trim() : prev.notes || '';
      const nextPriority = priority !== undefined ? String(priority).trim().toLowerCase() : (prev.priority || 'medium');
      const nextAssignDate =
        assignment_date !== undefined
          ? assignment_date
            ? String(assignment_date).trim().slice(0, 10)
            : null
          : prev.assignment_date || null;

      if (nextEnd && new Date(nextEnd).getTime() <= new Date(nextStart).getTime()) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Assignment end time must be after start time.' });
      }

      // Validate active operation, approved standard time & department compatibility if operation or department changed
      if ((operation_id !== undefined && Number(operation_id) !== Number(prev.operation_id)) || department_id !== undefined) {
        const opCheck = await client.query(
          `SELECT id, status, department_id, standard_time_minutes, standard_time_seconds FROM manufacturing_operations WHERE id = $1 LIMIT 1`,
          [nextOp]
        );
        if (!opCheck.rows || opCheck.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ success: false, message: 'Selected operation was not found.' });
        }
        const opRow = opCheck.rows[0];
        if (opRow.status === 'inactive') {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Cannot assign an inactive operation.' });
        }
        if (
          !(Number(opRow.standard_time_minutes) > 0) ||
          (opRow.standard_time_seconds != null && !(Number(opRow.standard_time_seconds) > 0))
        ) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: 'Cannot assign an operation without an approved positive standard time.',
          });
        }
        const effectiveDept = department_id ? Number(department_id) : (prev.department_id ? Number(prev.department_id) : null);
        if (effectiveDept && opRow.department_id && effectiveDept !== Number(opRow.department_id)) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: 'Operation department does not match employee department.' });
        }
      }

      // Validate hardware device is not inactive if changed
      if (hardware_id !== undefined && nextHw) {
        const hwCheck = await client
          .query(`SELECT hardware_id, is_active FROM hardware_device_mappings WHERE UPPER(TRIM(hardware_id)) = $1 LIMIT 1`, [nextHw])
          .catch(() => ({ rows: [] }));
        if (hwCheck.rows?.[0] && hwCheck.rows[0].is_active === false) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: `Hardware device "${nextHw}" is inactive.` });
        }
      }

      // Validate shift and resolve updated shift_name if shift_id changed
      let nextShiftName = String(prev.shift_name || '');
      if (shift_id !== undefined) {
        if (nextShift) {
          const sRes = await client.query(`SELECT name, is_active FROM manufacturing_shifts WHERE id = $1 LIMIT 1`, [nextShift]);
          if (!sRes.rows || sRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Selected shift was not found.' });
          }
          if (sRes.rows[0].is_active === false) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'Cannot assign an inactive shift.' });
          }
          nextShiftName = sRes.rows[0].name || '';
        } else {
          nextShiftName = '';
        }
      }

      // Check overlapping active assignments on the same employee & time window
      if (prev.status === 'active') {
        const overlapRes = await client.query(
          `SELECT id, operation_id FROM employee_operation_assignments
           WHERE employee_id = $1 AND id <> $2 AND status = 'active'
             AND (end_at IS NULL OR end_at > $3::timestamptz)
             AND ($4::timestamptz IS NULL OR start_at < $4::timestamptz)
           LIMIT 1`,
          [prev.employee_id, id, nextStart, nextEnd]
        );
        if (overlapRes.rows && overlapRes.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            success: false,
            message: `Overlap conflict: Employee already has an active assignment (#${overlapRes.rows[0].id}) in the same time window.`,
          });
        }
      }

      const upd = await client.query(
        `UPDATE employee_operation_assignments
         SET operation_id = $1, product_id = $2, production_order_id = $3, shift_id = $4, shift_name = $5,
             workstation = $6, daily_target = $7, supervisor_name = $8, hardware_id = $9,
             start_at = $10, end_at = $11, notes = $12, priority = $13, assignment_date = $14, updated_at = NOW()
         WHERE id = $15
         RETURNING *`,
        [nextOp, nextProd, nextOrder, nextShift, nextShiftName, nextWs, nextTarget, nextSup, nextHw, nextStart, nextEnd, nextNotes, nextPriority, nextAssignDate, id]
      );
      try {
        await client.query(`SAVEPOINT sp_assign_edit_qty`);
        const qtySync = await client.query(
          `WITH qty_upd AS (
             UPDATE employee_operation_assignments
             SET assigned_qty = $1,
                 remaining_qty = CASE WHEN $1::numeric IS NULL THEN NULL ELSE GREATEST(0, $1::numeric - COALESCE(completed_qty, 0)) END
             WHERE id = $2
             RETURNING *
           )
           SELECT * FROM qty_upd`,
          [nextTarget, id]
        );
        await client.query(`RELEASE SAVEPOINT sp_assign_edit_qty`);
        if (qtySync.rows?.[0]) upd.rows[0] = qtySync.rows[0];
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT sp_assign_edit_qty`).catch(() => {});
        await client.query(`RELEASE SAVEPOINT sp_assign_edit_qty`).catch(() => {});
      }

      await client
        .query(
          `INSERT INTO employee_assignment_history
           (assignment_id, employee_id, action, reason, before_snapshot, after_snapshot, changed_by, created_at)
           VALUES ($1, $2, 'updated', $3, $4::jsonb, $5::jsonb, $6, NOW())`,
          [id, prev.employee_id, String(change_reason || 'Assignment updated').trim(), JSON.stringify(prev), JSON.stringify(upd.rows[0]), req.user!.email]
        )
        .catch(() => {});

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeOperationAssignment',
        entityId: id,
        action: 'ASSIGNMENT_UPDATED',
        beforeValues: prev,
        afterValues: upd.rows[0],
      });

      await client.query('COMMIT');
      return res.json({ success: true, message: 'Assignment updated successfully.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to update assignment.');
    } finally {
      client.release();
    }
  });

  router.post('/assignments/:id/cancel', requireAnyPermission(['operations.assignments.delete', 'operations.assignments.close', 'operations.assignments.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      const id = Number(req.params.id);
      const reason = String(req.body?.reason || 'Cancelled by supervisor').trim();
      const closeStatus = req.body?.status === 'completed' || req.body?.close_mode === 'completed' ? 'completed' : 'inactive';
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
        Number(prev.employee_id)
      );
      if (!scopeCheck.allowed) {
        await client.query('ROLLBACK');
        return res.status(403).json({ success: false, message: scopeCheck.denyMessage });
      }
      if (prev.status === 'completed' || prev.status === 'inactive') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          message: `Assignment ${prev.assignment_code || `#${id}`} is already ${prev.status} and cannot be modified.`,
        });
      }

      const upd = await client.query(
        `UPDATE employee_operation_assignments
         SET status = $1, end_at = COALESCE(end_at, NOW()), notes = TRIM(CONCAT(COALESCE(notes, ''), CASE WHEN COALESCE(notes, '') = '' THEN '' ELSE ' | ' END, 'Closed: ', $2)), updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [closeStatus, reason, id]
      );
      await client
        .query(
          `INSERT INTO employee_assignment_history
           (assignment_id, employee_id, action, reason, before_snapshot, after_snapshot, changed_by, created_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, NOW())`,
          [id, prev.employee_id, closeStatus === 'completed' ? 'closed' : 'cancelled', reason, JSON.stringify(prev), JSON.stringify(upd.rows[0]), req.user!.email]
        )
        .catch(() => {});
      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeOperationAssignment',
        entityId: id,
        action: closeStatus === 'completed' ? 'ASSIGNMENT_CLOSED' : 'ASSIGNMENT_CANCELLED',
        beforeValues: prev,
        afterValues: upd.rows[0],
        reason,
      });
      await client.query('COMMIT');
      return res.json({
        success: true,
        message: closeStatus === 'completed' ? 'Operation assignment closed.' : 'Operation assignment cancelled.',
        data: upd.rows[0],
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to cancel assignment.');
    } finally {
      client.release();
    }
  });

  router.post('/assignments/bulk', requireAnyPermission(['operations.assignments.create', 'operations.assignments.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const access = resolveOperationsAccess(req);
      const {
        employee_ids,
        department_id,
        operation_id,
        product_id,
        production_order_id,
        shift_id,
        workstation_prefix,
        daily_target,
        daily_target_qty,
        start_at,
        priority,
        assignment_date,
        close_previous_active,
        notes,
        remarks,
      } = req.body || {};

      if (!Array.isArray(employee_ids) || employee_ids.length === 0 || !operation_id) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'Select at least one employee and an operation for bulk shift assignment.',
        });
      }

      const normalizedPriority = priority ? String(priority).trim().toLowerCase() : 'medium';
      if (!['low', 'medium', 'high', 'urgent'].includes(normalizedPriority)) {
        client.release();
        return res.status(400).json({ success: false, message: 'Priority must be low, medium, high, or urgent.' });
      }

      const deptScope = await enforceOperationsScope(client, access, department_id ? Number(department_id) : undefined);
      if (!deptScope.allowed) {
        client.release();
        return res.status(403).json({ success: false, message: deptScope.denyMessage });
      }

      const uniqueEmpIds = Array.from(new Set(employee_ids.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)));
      if (uniqueEmpIds.length === 0) {
        client.release();
        return res.status(400).json({ success: false, message: 'No valid employee IDs provided.' });
      }

      const effectiveStart = start_at || new Date().toISOString();
      const assignDateStr = assignment_date ? String(assignment_date).trim().slice(0, 10) : effectiveStart.slice(0, 10);
      const rawBulkTarget = req.body?.assigned_qty !== undefined && req.body?.assigned_qty !== null && req.body?.assigned_qty !== ''
        ? Number(req.body.assigned_qty)
        : daily_target !== undefined && daily_target !== null && daily_target !== ''
        ? Number(daily_target)
        : daily_target_qty
        ? Number(daily_target_qty)
        : null;
      const resolvedTarget = rawBulkTarget;
      const notesVal = String(notes ?? remarks ?? 'Bulk shift assignment').trim();
      const created: any[] = [];
      const skipped: Array<{ employee_id: number; reason: string }> = [];

      await client.query('BEGIN');
      const opCheck = await client
        .query(`SELECT id, status, department_id, standard_time_minutes, standard_time_seconds FROM manufacturing_operations WHERE id = $1 LIMIT 1`, [Number(operation_id)])
        .catch(() => ({ rows: [] }));
      if (!opCheck.rows || opCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Selected operation was not found.' });
      }
      const bulkOp = opCheck.rows[0];
      if (bulkOp.status === 'inactive') {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Cannot bulk assign an inactive operation.' });
      }
      if (
        !(Number(bulkOp.standard_time_minutes) > 0) ||
        (bulkOp.standard_time_seconds != null && !(Number(bulkOp.standard_time_seconds) > 0))
      ) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Cannot bulk assign an operation without an approved positive standard time.',
        });
      }
      const opDeptId = bulkOp.department_id ? Number(bulkOp.department_id) : null;

      for (let i = 0; i < uniqueEmpIds.length; i++) {
        const empId = uniqueEmpIds[i];
        const sp = `sp_bulk_assign_${i}`;
        await client.query(`SAVEPOINT ${sp}`);
        try {
          const empScope = await enforceOperationsScope(client, access, undefined, empId);
          if (!empScope.allowed) {
            await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
            await client.query(`RELEASE SAVEPOINT ${sp}`);
            skipped.push({ employee_id: empId, reason: empScope.denyMessage || 'Employee outside department scope.' });
            continue;
          }

          const empInfoRes = await client
            .query(`SELECT id, emp_id, hardware_id, department_id, is_active FROM performance_employees WHERE id = $1 LIMIT 1`, [empId])
            .catch(() => ({ rows: [] }));
          const empInfo = empInfoRes.rows?.[0];
          if (empInfo && empInfo.is_active === false) {
            await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
            await client.query(`RELEASE SAVEPOINT ${sp}`);
            skipped.push({ employee_id: empId, reason: 'Employee is inactive.' });
            continue;
          }
          if (empInfo?.department_id && opDeptId && Number(empInfo.department_id) !== opDeptId) {
            await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
            await client.query(`RELEASE SAVEPOINT ${sp}`);
            skipped.push({ employee_id: empId, reason: 'Operation department does not match employee department.' });
            continue;
          }

          if (close_previous_active !== false) {
            await client.query(
              `UPDATE employee_operation_assignments
               SET status = 'completed', end_at = $2::timestamptz, updated_at = NOW()
               WHERE employee_id = $1 AND status = 'active' AND end_at IS NULL`,
              [empId, effectiveStart]
            );
          } else {
            const overlap = await client.query(
              `SELECT id FROM employee_operation_assignments
               WHERE employee_id = $1 AND status = 'active' AND end_at IS NULL LIMIT 1`,
              [empId]
            );
            if (overlap.rows && overlap.rows.length > 0) {
              await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
              await client.query(`RELEASE SAVEPOINT ${sp}`);
              skipped.push({ employee_id: empId, reason: 'Already has an active operation assignment.' });
              continue;
            }
          }

          const wsCode = workstation_prefix ? `${String(workstation_prefix).trim()}-${String(i + 1).padStart(2, '0')}` : '';
          const assignCode = `ASN-B${Date.now().toString().slice(-6)}-${String(i + 1).padStart(2, '0')}`;
          const empCode = empInfo?.emp_id || `EMP-${empId}`;
          const hwId = String(empInfo?.hardware_id || `HW-${empId}`).trim().toUpperCase();
          const deptId = empInfo?.department_id || (department_id ? Number(department_id) : null);

          const ins = await client.query(
            `INSERT INTO employee_operation_assignments
             (assignment_code, employee_id, emp_id, department_id, hardware_id, operation_id, product_id, production_order_id, shift_id, workstation, daily_target, start_at, status, assigned_by, notes, priority, assignment_date, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, 'active', $13, $14, $15, $16, NOW(), NOW())
             RETURNING *`,
            [
              assignCode,
              empId,
              empCode,
              deptId,
              hwId,
              Number(operation_id),
              product_id ? Number(product_id) : null,
              production_order_id ? Number(production_order_id) : null,
              shift_id ? Number(shift_id) : null,
              wsCode,
              resolvedTarget,
              effectiveStart,
              req.user!.email,
              notesVal,
              normalizedPriority,
              assignDateStr,
            ]
          );
          if (ins.rows?.[0]?.id) {
            try {
              await client.query(`SAVEPOINT sp_bulk_qty_init`);
              const qSync = await client.query(
                `WITH qty_upd AS (
                   UPDATE employee_operation_assignments
                   SET assigned_qty = $1, completed_qty = 0, remaining_qty = $1
                   WHERE id = $2
                   RETURNING *
                 )
                 SELECT * FROM qty_upd`,
                [resolvedTarget, ins.rows[0].id]
              );
              await client.query(`RELEASE SAVEPOINT sp_bulk_qty_init`);
              if (qSync.rows?.[0]) ins.rows[0] = qSync.rows[0];
            } catch {
              await client.query(`ROLLBACK TO SAVEPOINT sp_bulk_qty_init`).catch(() => {});
              await client.query(`RELEASE SAVEPOINT sp_bulk_qty_init`).catch(() => {});
            }
            await client
              .query(
                `INSERT INTO employee_assignment_history
                 (assignment_id, employee_id, action, reason, after_snapshot, changed_by, created_at)
                 VALUES ($1, $2, 'created', 'Bulk shift assignment', $3::jsonb, $4, NOW())`,
                [ins.rows[0].id, empId, JSON.stringify(ins.rows[0]), req.user!.email]
              )
              .catch(() => {});
          }
          await client.query(`RELEASE SAVEPOINT ${sp}`);
          created.push(ins.rows[0]);
        } catch (rowErr: any) {
          await client.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
          await client.query(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
          skipped.push({ employee_id: empId, reason: rowErr?.message || 'Failed to assign employee.' });
        }
      }

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeOperationAssignment',
        entityId: `BULK-${operation_id}`,
        action: 'BULK_ASSIGNMENT_CREATED',
        afterValues: { operation_id: Number(operation_id), shift_id: shift_id || null, created_count: created.length, skipped_count: skipped.length },
      });

      await client.query('COMMIT');
      return res.status(201).json({
        success: true,
        message: `Bulk assignment complete: ${created.length} assigned, ${skipped.length} skipped.`,
        data: { created, skipped },
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to process bulk shift assignment.');
    } finally {
      client.release();
    }
  });

  router.get('/assignments/roster-calendar', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const targetDate = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : new Date().toISOString().slice(0, 10);

      const shiftsRes = await db.query(`SELECT * FROM manufacturing_shifts WHERE is_active = TRUE ORDER BY start_time ASC, id ASC`);
      const assignRes = await db.query(
        `SELECT a.*, pe.emp_id, pe.first_name, pe.last_name, pe.hardware_id, pe.department,
                mo.operation_code, mo.name AS operation_name,
                ms.name AS shift_name, ms.start_time, ms.end_time,
                pr.name AS product_name
         FROM employee_operation_assignments a
         JOIN performance_employees pe ON pe.id = a.employee_id
         JOIN manufacturing_operations mo ON mo.id = a.operation_id
         LEFT JOIN manufacturing_shifts ms ON ms.id = a.shift_id
         LEFT JOIN products pr ON pr.id = a.product_id
         WHERE a.status = 'active'
           AND a.start_at <= ($1::date + INTERVAL '1 day')
           AND (a.end_at IS NULL OR a.end_at >= $1::date)
         ORDER BY COALESCE(ms.start_time, '00:00') ASC, COALESCE(a.workstation, 'ZZZ') ASC, pe.emp_id ASC`,
        [targetDate]
      );

      const rows = assignRes.rows || [];
      const byShiftMap = new Map<string, any>();
      for (const s of shiftsRes.rows || []) {
        byShiftMap.set(String(s.id), {
          shift_id: Number(s.id),
          shift_name: s.name,
          start_time: s.start_time,
          end_time: s.end_time,
          assignments: [],
        });
      }
      const unassignedShift = { shift_id: null, shift_name: 'Flexible / Unassigned Shift', start_time: '--', end_time: '--', assignments: [] as any[] };

      const workstationMap = new Map<string, any[]>();
      for (const r of rows) {
        const ws = r.workstation || r.workstation_code || 'General Floor';
        const targetVal = r.daily_target ?? r.daily_target_qty;
        const entry = {
          id: r.id,
          employee_id: r.employee_id,
          emp_id: r.emp_id,
          employee_name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
          hardware_id: r.hardware_id,
          department: r.department,
          operation_id: r.operation_id,
          operation_code: r.operation_code,
          operation_name: r.operation_name,
          product_name: r.product_name || null,
          workstation: ws,
          workstation_code: ws,
          daily_target: targetVal ? Number(targetVal) : null,
          daily_target_qty: targetVal ? Number(targetVal) : null,
          start_at: r.start_at,
          end_at: r.end_at,
        };
        const shiftBucket = r.shift_id && byShiftMap.has(String(r.shift_id)) ? byShiftMap.get(String(r.shift_id)) : unassignedShift;
        shiftBucket.assignments.push(entry);

        const wsKey = entry.workstation_code;
        if (!workstationMap.has(wsKey)) workstationMap.set(wsKey, []);
        workstationMap.get(wsKey)!.push(entry);
      }

      const shifts = [...byShiftMap.values()];
      if (unassignedShift.assignments.length > 0) shifts.push(unassignedShift);

      const workstations = Array.from(workstationMap.entries()).map(([workstation_code, allocations]) => ({
        workstation_code,
        allocated_count: allocations.length,
        allocations,
      }));

      return res.json({
        success: true,
        data: {
          date: targetDate,
          total_active_allocations: rows.length,
          shifts,
          workstations,
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load shift roster & workstation allocation calendar.');
    }
  });

  // =========================================================================
  // C. QUALITY DEFECT REASONS, PARETO, BATCH HOLD/RELEASE & SECURE ATTACHMENTS
  // =========================================================================
  router.get('/quality/defect-reasons', requireAnyPermission(READ_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(`SELECT * FROM quality_defect_reasons ORDER BY category ASC, reason_name ASC`);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch defect reason master.');
    }
  });

  router.post(
    '/quality/defect-reasons',
    requireAnyPermission(['operations.quality.defect_reasons.manage', 'operations.quality.approve']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      try {
        const { reason_code, reason_name, category, severity, default_operation_id, description } = req.body || {};
        if (!String(reason_name || '').trim()) {
          return res.status(400).json({ success: false, message: 'Defect reason name is required.' });
        }
        const cleanCode = String(reason_code || `DEF-${Date.now().toString().slice(-5)}`).trim().toUpperCase();
        const sev = ['minor', 'major', 'critical'].includes(String(severity || '').toLowerCase()) ? String(severity).toLowerCase() : 'major';
        const ins = await db.query(
          `INSERT INTO quality_defect_reasons
           (reason_code, reason_name, category, severity, default_operation_id, description, is_active, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, NOW(), NOW())
           RETURNING *`,
          [
            cleanCode,
            String(reason_name).trim(),
            String(category || 'Workmanship').trim(),
            sev,
            default_operation_id ? Number(default_operation_id) : null,
            String(description || '').trim(),
            req.user!.email,
          ]
        );
        return res.status(201).json({ success: true, message: 'Defect reason created.', data: ins.rows[0] });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to create defect reason.');
      }
    }
  );

  router.put(
    '/quality/defect-reasons/:id',
    requireAnyPermission(['operations.quality.defect_reasons.manage', 'operations.quality.approve']),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = await getDb();
      try {
        const id = Number(req.params.id);
        const { reason_name, category, severity, default_operation_id, description, is_active } = req.body || {};
        const prev = await db.query(`SELECT * FROM quality_defect_reasons WHERE id = $1`, [id]);
        if (!prev.rows || prev.rows.length === 0) {
          return res.status(404).json({ success: false, message: 'Defect reason not found.' });
        }
        const cur = prev.rows[0];
        const upd = await db.query(
          `UPDATE quality_defect_reasons
           SET reason_name = $1, category = $2, severity = $3, default_operation_id = $4, description = $5, is_active = $6, updated_at = NOW()
           WHERE id = $7
           RETURNING *`,
          [
            reason_name !== undefined ? String(reason_name).trim() : cur.reason_name,
            category !== undefined ? String(category).trim() : cur.category,
            severity !== undefined ? String(severity).trim() : cur.severity,
            default_operation_id !== undefined ? (default_operation_id ? Number(default_operation_id) : null) : cur.default_operation_id,
            description !== undefined ? String(description).trim() : cur.description,
            is_active !== undefined ? Boolean(is_active) : Boolean(cur.is_active),
            id,
          ]
        );
        return res.json({ success: true, message: 'Defect reason updated.', data: upd.rows[0] });
      } catch (err: any) {
        return sendApiError(res, err, 'Failed to update defect reason.');
      }
    }
  );

  router.get('/quality/pareto', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const days = Math.min(365, Math.max(1, Number(req.query.days || 30)));
      const byReasonRes = await db.query(
        `SELECT
           COALESCE(qdr.reason_name, NULLIF(TRIM(qi.defect_reason), ''), 'Uncategorized Defect') AS defect_reason,
           COALESCE(qdr.category, NULLIF(TRIM(qi.defect_category), ''), 'General') AS defect_category,
           SUM(qi.rejected_qty)::numeric AS rejected_qty,
           SUM(qi.rework_qty)::numeric AS rework_qty,
           SUM(qi.rejected_qty + qi.rework_qty)::numeric AS total_defect_qty,
           COUNT(*)::int AS incident_count
         FROM operation_quality_inspections qi
         LEFT JOIN quality_defect_reasons qdr ON qdr.id = qi.defect_reason_id
         WHERE qi.inspected_at >= NOW() - ($1::int * INTERVAL '1 day')
           AND (qi.rejected_qty > 0 OR qi.rework_qty > 0)
         GROUP BY 1, 2
         ORDER BY total_defect_qty DESC, incident_count DESC`,
        [days]
      );

      const byOpRes = await db.query(
        `SELECT
           qi.operation_id,
           COALESCE(mo.operation_code, '') AS operation_code,
           COALESCE(mo.name, 'Operation #' || qi.operation_id::text) AS operation_name,
           SUM(qi.submitted_qty)::numeric AS submitted_qty,
           SUM(qi.rejected_qty)::numeric AS rejected_qty,
           SUM(qi.rework_qty)::numeric AS rework_qty,
           SUM(qi.rejected_qty + qi.rework_qty)::numeric AS total_defect_qty
         FROM operation_quality_inspections qi
         LEFT JOIN manufacturing_operations mo ON mo.id = qi.operation_id
         WHERE qi.inspected_at >= NOW() - ($1::int * INTERVAL '1 day')
         GROUP BY qi.operation_id, mo.operation_code, mo.name
         ORDER BY total_defect_qty DESC`,
        [days]
      );

      const reasonRows = byReasonRes.rows || [];
      const grandTotal = reasonRows.reduce((s: number, r: any) => s + Number(r.total_defect_qty || 0), 0);
      let running = 0;
      const pareto = reasonRows.map((r: any) => {
        const qty = Number(r.total_defect_qty || 0);
        running += qty;
        return {
          defect_reason: r.defect_reason,
          defect_category: r.defect_category,
          rejected_qty: round2(Number(r.rejected_qty || 0)),
          rework_qty: round2(Number(r.rework_qty || 0)),
          total_defect_qty: round2(qty),
          incident_count: Number(r.incident_count || 0),
          share_pct: grandTotal > 0 ? round2((qty / grandTotal) * 100) : 0,
          cumulative_pct: grandTotal > 0 ? round2((running / grandTotal) * 100) : 0,
        };
      });

      const byOperation = (byOpRes.rows || []).map((r: any) => {
        const sub = Number(r.submitted_qty || 0);
        const def = Number(r.total_defect_qty || 0);
        return {
          operation_id: Number(r.operation_id),
          operation_code: r.operation_code,
          operation_name: r.operation_name,
          submitted_qty: round2(sub),
          rejected_qty: round2(Number(r.rejected_qty || 0)),
          rework_qty: round2(Number(r.rework_qty || 0)),
          total_defect_qty: round2(def),
          defect_rate_pct: sub > 0 ? round2((def / sub) * 100) : 0,
        };
      });

      return res.json({
        success: true,
        data: {
          window_days: days,
          total_defect_qty: round2(grandTotal),
          pareto,
          by_operation: byOperation,
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to generate defect Pareto analytics.');
    }
  });

  router.post('/quality-inspections/:id/hold', requireAnyPermission(['operations.quality.reject', 'operations.quality.edit', 'operations.quality.approve']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const reason = String(req.body?.hold_reason || 'Placed on QC hold for review').trim();
      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM operation_quality_inspections WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
      }
      const upd = await client.query(
        `UPDATE operation_quality_inspections
         SET qc_hold_status = 'on_hold', hold_reason = $1, released_by = NULL, released_at = NULL, updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [reason, id]
      );
      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'QualityInspection',
        entityId: id,
        action: 'QC_BATCH_HELD',
        beforeValues: { qc_hold_status: prevRes.rows[0].qc_hold_status },
        afterValues: { qc_hold_status: 'on_hold', hold_reason: reason },
        reason,
      });
      await client.query('COMMIT');
      return res.json({ success: true, message: 'QC batch placed on hold.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to place QC batch on hold.');
    } finally {
      client.release();
    }
  });

  router.post('/quality-inspections/:id/release', requireAnyPermission(['operations.quality.approve', 'operations.quality.reopen']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const notes = String(req.body?.release_notes || 'Released by Quality Inspector').trim();
      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM operation_quality_inspections WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
      }
      const upd = await client.query(
        `UPDATE operation_quality_inspections
         SET qc_hold_status = 'released', released_by = $1, released_at = NOW(), updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [req.user!.email, id]
      );
      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'QualityInspection',
        entityId: id,
        action: 'QC_BATCH_RELEASED',
        beforeValues: { qc_hold_status: prevRes.rows[0].qc_hold_status },
        afterValues: { qc_hold_status: 'released', released_by: req.user!.email },
        reason: notes,
      });
      await client.query('COMMIT');
      return res.json({ success: true, message: 'QC batch released.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to release QC batch.');
    } finally {
      client.release();
    }
  });

  router.get('/quality-inspections/:id/attachments', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT id, inspection_id, file_uid, original_filename, mime_type, file_size_bytes, caption, uploaded_by, created_at
         FROM quality_inspection_attachments
         WHERE inspection_id = $1
         ORDER BY created_at DESC`,
        [Number(req.params.id)]
      );
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to fetch QC attachments.');
    }
  });

  router.post('/quality-inspections/:id/attachments', requireAnyPermission(['operations.quality.edit', 'operations.quality.create', 'operations.quality.inspect', 'operations.quality.approve']), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const inspectionId = Number(req.params.id);
      const { filename, mime_type, data_base64, caption } = req.body || {};
      const cleanMime = String(mime_type || '').trim().toLowerCase();
      const ext = ALLOWED_IMAGE_MIME[cleanMime];
      if (!ext) {
        return res.status(400).json({
          success: false,
          message: 'Only JPEG, PNG, and WEBP defect evidence images are allowed.',
        });
      }
      if (!data_base64 || typeof data_base64 !== 'string') {
        return res.status(400).json({ success: false, message: 'Image payload (data_base64) is required.' });
      }
      const stripped = data_base64.includes(',') ? data_base64.split(',').pop()! : data_base64;
      const buf = Buffer.from(stripped, 'base64');
      if (buf.length === 0 || buf.length > MAX_QC_IMAGE_BYTES) {
        return res.status(400).json({ success: false, message: 'Image must be non-empty and under 5 MB.' });
      }

      const db = await getDb();
      const inspCheck = await db.query(`SELECT id FROM operation_quality_inspections WHERE id = $1 LIMIT 1`, [inspectionId]);
      if (!inspCheck.rows || inspCheck.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Quality inspection record not found.' });
      }

      const fileUid = crypto.randomUUID();
      const safeStoredName = `${fileUid}${ext}`;
      const baseDir = ensureQcUploadDir();
      const resolvedPath = path.resolve(baseDir, safeStoredName);
      if (!resolvedPath.startsWith(baseDir + path.sep)) {
        return res.status(400).json({ success: false, message: 'Invalid storage path.' });
      }

      fs.writeFileSync(resolvedPath, buf);
      const safeOriginalName = path.basename(String(filename || `qc-evidence${ext}`)).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180);

      const ins = await db.query(
        `INSERT INTO quality_inspection_attachments
         (inspection_id, file_uid, original_filename, stored_filename, mime_type, file_size_bytes, caption, uploaded_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
         RETURNING id, inspection_id, file_uid, original_filename, mime_type, file_size_bytes, caption, uploaded_by, created_at`,
        [inspectionId, fileUid, safeOriginalName, safeStoredName, cleanMime, buf.length, String(caption || '').trim(), req.user!.email]
      );

      return res.status(201).json({ success: true, message: 'Defect evidence photo uploaded securely.', data: ins.rows[0] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to upload defect evidence image.');
    }
  });

  router.get('/quality/attachments/:fileUid', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const fileUid = String(req.params.fileUid || '').trim();
      if (!/^[0-9a-fA-F-]{16,64}$/.test(fileUid)) {
        return res.status(400).json({ success: false, message: 'Invalid attachment identifier.' });
      }
      const db = await getDb();
      const rowRes = await db.query(
        `SELECT original_filename, stored_filename, mime_type FROM quality_inspection_attachments WHERE file_uid = $1 LIMIT 1`,
        [fileUid]
      );
      if (!rowRes.rows || rowRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Attachment not found.' });
      }
      const att = rowRes.rows[0];
      const baseDir = ensureQcUploadDir();
      const resolvedPath = path.resolve(baseDir, path.basename(String(att.stored_filename || '')));
      if (!resolvedPath.startsWith(baseDir + path.sep) || !fs.existsSync(resolvedPath)) {
        return res.status(404).json({ success: false, message: 'Attachment file is not available on disk.' });
      }
      res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${path.basename(att.original_filename || 'evidence')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.sendFile(resolvedPath);
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to download QC attachment.');
    }
  });

  // =========================================================================
  // D. WIP ADJUSTMENT, WIP AGEING / STUCK QUEUE & PRINTABLE ASSEMBLY TRAVELER
  // =========================================================================
  router.post('/readiness/orders/:orderId/wip-adjust', requireAnyPermission(['operations.readiness.edit', 'operations.readiness.manage']), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const orderId = Number(req.params.orderId);
      const { operation_id, quantity_delta, reason } = req.body || {};
      const delta = Number(quantity_delta);
      if (!operation_id || !Number.isFinite(delta) || delta === 0 || !String(reason || '').trim()) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'operation_id, non-zero quantity_delta, and a mandatory audit reason are required.',
        });
      }

      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [78400000 + (orderId % 100000)]);

      const woRes = await client.query(`SELECT id, product_id FROM work_orders WHERE id = $1 LIMIT 1`, [orderId]);
      if (!woRes.rows || woRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }
      const productId = Number(woRes.rows[0].product_id);

      // Compute current available approved WIP to prevent negative balance
      const balRes = await client.query(
        `SELECT
           COALESCE(SUM(quantity) FILTER (WHERE tx_type IN ('component_qc_accepted', 'component_rework_accepted')), 0)
           + COALESCE(SUM(quantity) FILTER (WHERE tx_type = 'manual_correction'), 0)
           - COALESCE(SUM(quantity) FILTER (WHERE tx_type = 'consumed_in_assembly'), 0) AS current_available
         FROM wip_quantity_transactions
         WHERE production_order_id = $1 AND operation_id = $2`,
        [orderId, Number(operation_id)]
      );
      const currentAvail = Number(balRes.rows[0]?.current_available || 0);
      if (currentAvail + delta < 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: `Adjustment rejected: current available WIP (${currentAvail}) cannot go below zero.`,
        });
      }

      const txCode = `WIP-ADJ-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`;
      const ins = await client.query(
        `INSERT INTO wip_quantity_transactions
         (tx_code, production_order_id, product_id, operation_id, tx_type, quantity, reference_id, performed_by, notes, reason, created_at)
         VALUES ($1, $2, $3, $4, 'manual_correction', $5, 'wip_adjustment', $6, $7, $7, NOW())
         RETURNING *`,
        [txCode, orderId, productId, Number(operation_id), delta, req.user!.email, String(reason).trim()]
      );

      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'WipAdjustment',
        entityId: ins.rows[0].id,
        action: 'WIP_MANUAL_ADJUSTMENT',
        beforeValues: { available_wip: currentAvail },
        afterValues: { available_wip: currentAvail + delta, delta, operation_id: Number(operation_id) },
        reason: String(reason).trim(),
      });

      await client.query('COMMIT');
      return res.status(201).json({
        success: true,
        message: `WIP adjusted by ${delta > 0 ? `+${delta}` : delta} unit(s).`,
        data: { transaction: ins.rows[0], new_available_wip: round2(currentAvail + delta) },
      });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to adjust WIP quantity.');
    } finally {
      client.release();
    }
  });

  router.get('/readiness/wip-aging', requireAnyPermission(READ_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rowsRes = await db.query(
        `SELECT
           w.production_order_id,
           COALESCE(wo.wo_number, wo.work_order_number, 'WO-' || w.production_order_id::text) AS order_number,
           COALESCE(pr.name, 'Product #' || w.product_id::text) AS product_name,
           w.operation_id,
           COALESCE(mo.operation_code, '') AS operation_code,
           COALESCE(mo.name, 'Operation #' || w.operation_id::text) AS operation_name,
           COALESCE(SUM(w.quantity) FILTER (WHERE w.tx_type = 'component_completed'), 0)::numeric AS produced_qty,
           COALESCE(SUM(w.quantity) FILTER (WHERE w.tx_type IN ('component_qc_accepted', 'component_rework_accepted')), 0)::numeric AS approved_qty,
           COALESCE(SUM(w.quantity) FILTER (WHERE w.tx_type = 'transferred_next'), 0)::numeric AS transferred_qty,
           COALESCE(SUM(w.quantity) FILTER (WHERE w.tx_type = 'consumed_in_assembly'), 0)::numeric AS consumed_qty,
           COALESCE(SUM(w.quantity) FILTER (WHERE w.tx_type = 'component_qc_rejected'), 0)::numeric AS rejected_qty,
           MIN(w.created_at) AS oldest_wip_at,
           MAX(w.created_at) AS latest_activity_at,
           ROUND(EXTRACT(EPOCH FROM (NOW() - MIN(w.created_at))) / 3600.0, 1) AS age_hours
         FROM wip_quantity_transactions w
         LEFT JOIN work_orders wo ON wo.id = w.production_order_id
         LEFT JOIN products pr ON pr.id = w.product_id
         LEFT JOIN manufacturing_operations mo ON mo.id = w.operation_id
         GROUP BY w.production_order_id, wo.wo_number, wo.work_order_number, w.product_id, pr.name, w.operation_id, mo.operation_code, mo.name
         ORDER BY age_hours DESC NULLS LAST`
      );

      const items = (rowsRes.rows || []).map((r: any) => {
        const produced = Number(r.produced_qty || 0);
        const approved = Number(r.approved_qty || 0);
        const transferred = Number(r.transferred_qty || 0);
        const consumed = Number(r.consumed_qty || 0);
        const rejected = Number(r.rejected_qty || 0);
        const pendingQc = Math.max(0, produced - approved - rejected);
        const waitingTransfer = Math.max(0, approved - transferred - consumed);
        const ageHours = Number(r.age_hours || 0);
        return {
          production_order_id: Number(r.production_order_id),
          order_number: r.order_number,
          product_name: r.product_name,
          operation_id: Number(r.operation_id),
          operation_code: r.operation_code,
          operation_name: r.operation_name,
          pending_qc_qty: round2(pendingQc),
          waiting_between_ops_qty: round2(waitingTransfer),
          total_stuck_qty: round2(pendingQc + waitingTransfer),
          oldest_wip_at: r.oldest_wip_at,
          latest_activity_at: r.latest_activity_at,
          age_hours: ageHours,
          age_days: round2(ageHours / 24),
          is_stuck: pendingQc + waitingTransfer > 0 && ageHours >= 24,
        };
      });

      const stuckQueue = items.filter((i: any) => i.total_stuck_qty > 0);
      return res.json({
        success: true,
        data: {
          items,
          stuck_queue: stuckQueue,
          summary: {
            total_wip_buckets: items.length,
            stuck_buckets_count: stuckQueue.length,
            total_pending_qc: round2(items.reduce((s: number, i: any) => s + i.pending_qc_qty, 0)),
            total_waiting_transfer: round2(items.reduce((s: number, i: any) => s + i.waiting_between_ops_qty, 0)),
          },
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to calculate WIP ageing report.');
    }
  });

  router.get('/readiness/orders/:orderId/traveler', requireAnyPermission(READ_SCOPED_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const orderId = Number(req.params.orderId);
      const readiness = await loadProductionOrderReadiness(db, orderId);
      if (!readiness) {
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }
      const bomRes = await db.query(
        `SELECT pos.*, mo.operation_code, mo.name AS operation_name,
                pred.operation_code AS predecessor_code, pred.name AS predecessor_name
         FROM product_operation_structures pos
         JOIN manufacturing_operations mo ON mo.id = pos.operation_id
         LEFT JOIN manufacturing_operations pred ON pred.id = pos.predecessor_operation_id
         WHERE pos.product_id = $1 AND pos.is_active = TRUE
         ORDER BY pos.sequence_order ASC, pos.id ASC`,
        [readiness.product_id]
      );
      const assembliesRes = await db.query(
        `SELECT * FROM production_assembly_records WHERE production_order_id = $1 ORDER BY assembled_at DESC LIMIT 50`,
        [orderId]
      );
      return res.json({
        success: true,
        data: {
          generated_at: new Date().toISOString(),
          traveler_code: `TRV-${readiness.order_number}`,
          readiness,
          routing_stages: bomRes.rows || [],
          assemblies: assembliesRes.rows || [],
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to generate assembly traveler.');
    }
  });

  // =========================================================================
  // E. CONFIGURABLE CALENDAR, HOLIDAYS, WHAT-IF SIMULATOR, HISTORY & EXPORTS
  // =========================================================================
  router.get('/forecasting/calendar-settings', requireAnyPermission(READ_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const settings = await loadCalendarSettings(db);
      return res.json({ success: true, data: settings });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load manufacturing calendar settings.');
    }
  });

  router.put('/forecasting/calendar-settings', requirePermission('operations.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const {
        setting_name,
        working_days_per_week,
        working_days_per_month,
        default_shift_minutes,
        planned_break_minutes,
        approved_downtime_minutes,
        working_weekdays,
      } = req.body || {};

      const wpw = Number(working_days_per_week);
      const wpm = Number(working_days_per_month);
      const shiftMin = Number(default_shift_minutes);
      const breakMin = Number(planned_break_minutes ?? 0);
      const dtMin = Number(approved_downtime_minutes ?? 0);

      if (!Number.isInteger(wpw) || wpw < 1 || wpw > 7 || !Number.isInteger(wpm) || wpm < 1 || wpm > 31 || !Number.isFinite(shiftMin) || shiftMin <= 0) {
        client.release();
        return res.status(400).json({
          success: false,
          message: 'Provide valid working_days_per_week (1-7), working_days_per_month (1-31), and positive default_shift_minutes.',
        });
      }

      const weekdays = Array.isArray(working_weekdays) && working_weekdays.length > 0 ? working_weekdays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].slice(0, wpw);

      await client.query('BEGIN');
      await client.query(`UPDATE manufacturing_calendar_settings SET is_active = FALSE WHERE is_active = TRUE`);
      const ins = await client.query(
        `INSERT INTO manufacturing_calendar_settings
         (setting_name, working_days_per_week, working_days_per_month, default_shift_minutes, planned_break_minutes, approved_downtime_minutes, working_weekdays, is_active, updated_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, TRUE, $8, NOW(), NOW())
         RETURNING *`,
        [
          String(setting_name || 'Plant Calendar').trim(),
          wpw,
          wpm,
          shiftMin,
          Math.max(0, breakMin),
          Math.max(0, dtMin),
          JSON.stringify(weekdays),
          req.user!.email,
        ]
      );
      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'ManufacturingCalendar',
        entityId: ins.rows[0].id,
        action: 'CALENDAR_SETTINGS_UPDATED',
        afterValues: ins.rows[0],
      });
      await client.query('COMMIT');
      return res.json({ success: true, message: 'Manufacturing calendar settings saved.', data: ins.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to save manufacturing calendar settings.');
    } finally {
      client.release();
    }
  });

  router.get('/forecasting/holidays', requireAnyPermission(READ_SCOPED_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(`SELECT * FROM manufacturing_holidays ORDER BY holiday_date ASC`);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load manufacturing holidays.');
    }
  });

  router.post('/forecasting/holidays', requirePermission('operations.manage'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const { holiday_date, name, is_planned_shutdown, notes } = req.body || {};
      if (!holiday_date || !/^\d{4}-\d{2}-\d{2}$/.test(String(holiday_date)) || !String(name || '').trim()) {
        return res.status(400).json({ success: false, message: 'Valid holiday_date (YYYY-MM-DD) and name are required.' });
      }
      const ins = await db.query(
        `INSERT INTO manufacturing_holidays (holiday_date, name, is_planned_shutdown, notes, created_by, created_at)
         VALUES ($1::date, $2, $3, $4, $5, NOW())
         ON CONFLICT (holiday_date) DO UPDATE SET name = EXCLUDED.name, is_planned_shutdown = EXCLUDED.is_planned_shutdown, notes = EXCLUDED.notes
         RETURNING *`,
        [holiday_date, String(name).trim(), Boolean(is_planned_shutdown), String(notes || '').trim(), req.user!.email]
      );
      return res.status(201).json({ success: true, message: 'Holiday saved.', data: ins.rows[0] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to save holiday.');
    }
  });

  router.delete('/forecasting/holidays/:id', requirePermission('operations.manage'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const del = await db.query(`DELETE FROM manufacturing_holidays WHERE id = $1 RETURNING id`, [Number(req.params.id)]);
      if (!del.rows || del.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Holiday not found.' });
      }
      return res.json({ success: true, message: 'Holiday removed.' });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to delete holiday.');
    }
  });

  router.post('/forecasting/simulate', requirePermission('operations.forecasts.view'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const { production_order_id, staffing_overrides, staff_overrides, working_days_per_week, working_days_per_month, shift_minutes_override } = req.body || {};
      const orderId = Number(production_order_id);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ success: false, message: 'Valid production_order_id is required.' });
      }

      const baseline = await buildOrderForecast(db, orderId);
      if (!baseline) {
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }

      const calendar = await loadCalendarSettings(db);
      const rawOverrides = staffing_overrides && typeof staffing_overrides === 'object'
        ? staffing_overrides
        : (staff_overrides && typeof staff_overrides === 'object' ? staff_overrides : {});
      const overrides: Record<string, number> = rawOverrides;
      const baseStages = baseline.forecast.stages || [];

      const simStageInputs: ForecastOperationInput[] = baseStages.map((s) => {
        const overrideStaff = overrides[String(s.operation_id)];
        const staffCount = overrideStaff !== undefined && Number.isFinite(Number(overrideStaff))
          ? Math.max(0, Number(overrideStaff))
          : Number(s.assigned_employees || 0);
        const shiftMins = shift_minutes_override && Number(shift_minutes_override) > 0
          ? Number(shift_minutes_override)
          : Number(calendar.default_shift_minutes || 480);

        return {
          operation_id: Number(s.operation_id),
          operation_code: String(s.operation_code),
          operation_name: String(s.operation_name),
          component_name: String(s.component_name),
          required_qty_per_unit: Number(s.required_qty_per_unit),
          standard_time_minutes: Number(s.standard_time_minutes || 1),
          is_mandatory: true,
          is_assembly_stage: Boolean(s.is_assembly_stage),
          assigned_employees_count: staffCount,
          shift_available_productive_minutes: shiftMins,
          approved_downtime_minutes_per_shift: Number(calendar.approved_downtime_minutes || 0),
          historical_efficiency_ratio: null,
          historical_quality_yield_ratio: s.quality_yield_pct ? Number(s.quality_yield_pct) / 100 : null,
          available_wip_qty: Number(s.available_wip_qty || 0),
          waiting_between_ops_qty: Number(s.waiting_between_ops_qty || 0),
        };
      });

      const simulated = calculateForecastAndBottlenecks({
        target_qty: baseline.readiness_summary.target_qty,
        already_finished_approved_qty: baseline.readiness_summary.final_approved_finished_qty,
        working_days_per_week: Number(working_days_per_week || calendar.working_days_per_week || 6),
        working_days_per_month: Number(working_days_per_month || calendar.working_days_per_month || 26),
        stages: simStageInputs,
      });

      return res.json({
        success: true,
        data: {
          is_simulation: true,
          production_order_id: orderId,
          order_number: baseline.order_number,
          product_name: baseline.product_name,
          baseline: baseline.forecast,
          simulated,
          delta: {
            daily_capacity_delta: round2(simulated.expected_daily_finished_toys - baseline.forecast.expected_daily_finished_toys),
            weekly_capacity_delta: round2(simulated.expected_weekly_finished_toys - baseline.forecast.expected_weekly_finished_toys),
            monthly_capacity_delta: round2(simulated.expected_monthly_finished_toys - baseline.forecast.expected_monthly_finished_toys),
            completion_days_delta:
              simulated.estimated_completion_days !== null && baseline.forecast.estimated_completion_days !== null
                ? round2(simulated.estimated_completion_days - baseline.forecast.estimated_completion_days)
                : null,
          },
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to run What-If staffing simulation.');
    }
  });

  router.get('/forecasting/history', requirePermission('operations.forecasts.view'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const orderId = req.query.production_order_id ? Number(req.query.production_order_id) : null;
      const params: any[] = [];
      let sql = `
        SELECT h.*, COALESCE(wo.wo_number, wo.work_order_number, 'WO-' || h.production_order_id::text) AS order_number,
               COALESCE(pr.name, '') AS product_name
        FROM production_forecast_history h
        LEFT JOIN work_orders wo ON wo.id = h.production_order_id
        LEFT JOIN products pr ON pr.id = h.product_id
        WHERE 1=1
      `;
      if (orderId) {
        params.push(orderId);
        sql += ` AND h.production_order_id = $${params.length}`;
      }
      sql += ` ORDER BY h.forecast_date DESC, h.id DESC LIMIT 100`;
      const rows = await db.query(sql, params);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load forecast accuracy history.');
    }
  });

  router.post('/forecasting/snapshot', requirePermission('operations.forecasts.view'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const orderId = Number(req.body?.production_order_id);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ success: false, message: 'Valid production_order_id is required.' });
      }
      const result = await buildOrderForecast(db, orderId);
      if (!result) {
        return res.status(404).json({ success: false, message: 'Production order not found.' });
      }
      const f = result.forecast;
      const bottleneckStage = (f.stages || []).find((s) => s.is_bottleneck) || null;
      const actualRes = await db.query(
        `SELECT COALESCE(SUM(final_approved_qty), 0)::numeric AS actual_today
         FROM production_assembly_records
         WHERE production_order_id = $1 AND assembled_at >= CURRENT_DATE`,
        [orderId]
      ).catch(() => ({ rows: [{ actual_today: 0 }] }));
      const actualDaily = Number(actualRes.rows[0]?.actual_today || 0);
      const forecastedDaily = Number(f.expected_daily_finished_toys || 0);
      const accuracyPct = forecastedDaily > 0 ? round2(Math.max(0, 100 - (Math.abs(actualDaily - forecastedDaily) / forecastedDaily) * 100)) : null;

      const ins = await db.query(
        `INSERT INTO production_forecast_history
         (production_order_id, product_id, forecast_date, forecasted_daily_output, forecasted_weekly_output, forecasted_monthly_output,
          actual_daily_output, accuracy_pct, bottleneck_operation_name, estimated_days_remaining, created_by, created_at)
         VALUES ($1, $2, CURRENT_DATE, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
         RETURNING *`,
        [
          orderId,
          result.product_id,
          forecastedDaily,
          Number(f.expected_weekly_finished_toys || 0),
          Number(f.expected_monthly_finished_toys || 0),
          actualDaily,
          accuracyPct,
          f.bottleneck_operation || bottleneckStage?.operation_name || null,
          f.estimated_completion_days,
          req.user!.email,
        ]
      );

      // Automated bottleneck escalation notification if bottleneck detected with shortfall/zero capacity
      if (bottleneckStage && (bottleneckStage.additional_employees_needed > 0 || bottleneckStage.available_daily_toy_capacity <= 0)) {
        await emitDashboardNotification(db, {
          uid: `bottleneck-wo-${orderId}-${new Date().toISOString().slice(0, 10)}`,
          type: 'bottleneck_escalation',
          severity: bottleneckStage.available_daily_toy_capacity <= 0 ? 'critical' : 'warning',
          title: `Bottleneck Escalation: ${bottleneckStage.operation_name}`,
          message: `Order ${result.order_number} (${result.product_name}) is constrained at ${bottleneckStage.operation_name} (${bottleneckStage.available_daily_toy_capacity} units/day). Recommended +${bottleneckStage.additional_employees_needed || 1} operator(s).`,
          targetPermission: 'operations.forecasts.view',
          actionRoute: '/operations-engine?tab=forecasting',
          metadata: { order_id: orderId, operation_id: bottleneckStage.operation_id },
        });
      }

      return res.status(201).json({ success: true, message: 'Forecast snapshot recorded.', data: ins.rows[0] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to record forecast snapshot.');
    }
  });

  router.get('/forecasting/export', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const format = String(req.query.format || 'xlsx').toLowerCase();
      const access = resolveOperationsAccess(req);
      const hasExcelPerm = access.isSuperAdmin || access.permissions.has('*') || access.permissions.has('reports.export.excel') || access.permissions.has('operations.reports.export');
      const hasPdfPerm = access.isSuperAdmin || access.permissions.has('*') || access.permissions.has('reports.export.pdf') || access.permissions.has('operations.reports.export');

      if (format === 'pdf' && !hasPdfPerm) {
        return res.status(403).json({ success: false, message: 'Forbidden: Missing PDF export permission.' });
      }
      if (format !== 'pdf' && !hasExcelPerm) {
        return res.status(403).json({ success: false, message: 'Forbidden: Missing Excel export permission.' });
      }

      const db = await getDb();
      const orderId = req.query.order_id ? Number(req.query.order_id) : (req.query.production_order_id ? Number(req.query.production_order_id) : null);
      const forecasts: any[] = [];
      if (orderId) {
        const one = await buildOrderForecast(db, orderId);
        if (one) forecasts.push(one);
      } else {
        const woRes = await db.query(
          `SELECT id FROM work_orders WHERE LOWER(COALESCE(status, '')) NOT IN ('completed', 'cancelled') ORDER BY id DESC LIMIT 20`
        );
        for (const r of woRes.rows || []) {
          const f = await buildOrderForecast(db, Number(r.id));
          if (f) forecasts.push(f);
        }
      }

      if (format === 'pdf') {
        const lines: string[] = [
          `Generated: ${new Date().toISOString()}`,
          `Active Orders Analyzed: ${forecasts.length}`,
          '--------------------------------------------------------------------------',
        ];
        for (const item of forecasts) {
          const f = item.forecast;
          const bStage = (f.stages || []).find((s: any) => s.is_bottleneck) || null;
          lines.push(
            `Order ${item.order_number} | ${item.product_name} | Target: ${item.readiness_summary.target_qty} | Daily: ${f.expected_daily_finished_toys}/d | Weekly: ${f.expected_weekly_finished_toys}/w | Monthly: ${f.expected_monthly_finished_toys}/m`
          );
          if (bStage) {
            lines.push(
              `  Bottleneck: ${bStage.operation_name} (${bStage.available_daily_toy_capacity}/day, Rec +${bStage.additional_employees_needed || 0} staff)`
            );
          }
        }
        const pdfBuf = buildSimplePdfBuffer('NEXORA Production Forecast & Bottleneck Report', lines);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="nexora_forecast_report_${new Date().toISOString().slice(0, 10)}.pdf"`);
        return res.send(pdfBuf);
      }

      const wb = XLSX.utils.book_new();
      const summaryRows = forecasts.map((item) => ({
        OrderNumber: item.order_number,
        Product: item.product_name,
        TargetQty: item.readiness_summary.target_qty,
        ApprovedFinishedQty: item.readiness_summary.final_approved_finished_qty,
        DailyForecast: item.forecast.expected_daily_finished_toys,
        WeeklyForecast: item.forecast.expected_weekly_finished_toys,
        MonthlyForecast: item.forecast.expected_monthly_finished_toys,
        EstDaysRemaining: item.forecast.estimated_completion_days ?? 'N/A',
        BottleneckOperation: item.forecast.bottleneck_operation || 'None',
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows.length ? summaryRows : [{ Notice: 'No active production orders.' }]), 'Forecast Summary');

      const stageRows: any[] = [];
      for (const item of forecasts) {
        for (const s of item.forecast.stages || []) {
          stageRows.push({
            OrderNumber: item.order_number,
            Product: item.product_name,
            Operation: s.operation_name,
            Component: s.component_name,
            AssignedStaff: s.assigned_employees,
            DailyToyCapacity: s.available_daily_toy_capacity,
            IsBottleneck: s.is_bottleneck ? 'YES' : 'NO',
          });
        }
      }
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stageRows.length ? stageRows : [{ Notice: 'No stage capacity rows.' }]), 'Stage Capacities');

      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="nexora_forecast_report_${new Date().toISOString().slice(0, 10)}.xlsx"`);
      return res.send(buf);
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to export production forecast.');
    }
  });

  // =========================================================================
  // F. REWARD RULE EDIT/TOGGLE, PAYOUT DISBURSEMENT, SUMMARY & CERTIFICATE
  // =========================================================================
  router.put('/rewards/rules/:id', requirePermission('operations.rewards.manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { rule_name, frequency, min_productivity_pct, min_quality_pct, min_working_days, reward_type, reward_amount, approval_authority, is_active } = req.body || {};
      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM employee_reward_rules WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Reward rule not found.' });
      }
      const prev = prevRes.rows[0];
      const upd = await client.query(
        `UPDATE employee_reward_rules
         SET rule_name = $1, frequency = $2, min_productivity_pct = $3, min_quality_pct = $4,
             min_working_days = $5, reward_type = $6, reward_amount = $7, approval_authority = $8,
             is_active = $9, updated_at = NOW()
         WHERE id = $10
         RETURNING *`,
        [
          rule_name !== undefined ? String(rule_name).trim() : prev.rule_name,
          frequency !== undefined ? String(frequency).trim() : prev.frequency,
          min_productivity_pct !== undefined ? Number(min_productivity_pct) : Number(prev.min_productivity_pct),
          min_quality_pct !== undefined ? Number(min_quality_pct) : Number(prev.min_quality_pct),
          min_working_days !== undefined ? Math.max(1, Number(min_working_days)) : Number(prev.min_working_days),
          reward_type !== undefined ? String(reward_type).trim() : prev.reward_type,
          reward_amount !== undefined ? Math.max(0, Number(reward_amount)) : Number(prev.reward_amount),
          approval_authority !== undefined ? String(approval_authority).trim() : prev.approval_authority,
          is_active !== undefined ? Boolean(is_active) : Boolean(prev.is_active),
          id,
        ]
      );
      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeRewardRule',
        entityId: id,
        action: 'REWARD_RULE_UPDATED',
        beforeValues: prev,
        afterValues: upd.rows[0],
      });
      await client.query('COMMIT');
      return res.json({ success: true, message: 'Reward rule updated.', data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to update reward rule.');
    } finally {
      client.release();
    }
  });

  router.post('/rewards/:id/disburse', requirePermission('operations.rewards.approve'), async (req: AuthenticatedRequest, res: Response) => {
    const db = await getDb();
    const client = await db.connect();
    try {
      const id = Number(req.params.id);
      const { payout_reference, payout_notes } = req.body || {};
      if (!String(payout_reference || '').trim()) {
        client.release();
        return res.status(400).json({ success: false, message: 'A payout reference (e.g. payroll batch or transaction ref) is required.' });
      }
      await client.query('BEGIN');
      const prevRes = await client.query(`SELECT * FROM employee_reward_records WHERE id = $1 FOR UPDATE`, [id]);
      if (!prevRes.rows || prevRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'Reward record not found.' });
      }
      const prev = prevRes.rows[0];
      if (prev.approval_status !== 'approved') {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: `Only approved rewards can be disbursed (current status: ${prev.approval_status}).`,
        });
      }
      const upd = await client.query(
        `UPDATE employee_reward_records
         SET approval_status = 'disbursed', disbursed_by = $1, disbursed_at = NOW(),
             payout_reference = $2, payout_notes = $3, updated_at = NOW()
         WHERE id = $4 RETURNING *`,
        [req.user!.email, String(payout_reference).trim(), String(payout_notes || '').trim(), id]
      );
      await logManufacturingAudit(client, {
        req,
        actorEmail: req.user!.email,
        entityType: 'EmployeeReward',
        entityId: prev.award_code,
        action: 'REWARD_DISBURSED',
        beforeValues: { approval_status: prev.approval_status },
        afterValues: { approval_status: 'disbursed', payout_reference: String(payout_reference).trim(), disbursed_by: req.user!.email },
        reason: String(payout_notes || ''),
      });
      await client.query('COMMIT');
      return res.json({ success: true, message: `Reward ${prev.award_code} marked as disbursed.`, data: upd.rows[0] });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return sendApiError(res, err, 'Failed to disburse reward payout.');
    } finally {
      client.release();
    }
  });

  router.get('/rewards/payout-summary', requireAnyPermission(REWARDS_VIEW_PERMS), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const summaryRes = await db.query(
        `SELECT
           approval_status,
           COUNT(*)::int AS award_count,
           COALESCE(SUM(reward_amount), 0)::numeric AS total_amount
         FROM employee_reward_records
         GROUP BY approval_status`
      );
      const byCategoryRes = await db.query(
        `SELECT
           category,
           COUNT(*)::int AS award_count,
           COALESCE(SUM(reward_amount) FILTER (WHERE approval_status IN ('approved', 'disbursed')), 0)::numeric AS approved_amount,
           COALESCE(SUM(reward_amount) FILTER (WHERE approval_status = 'disbursed'), 0)::numeric AS disbursed_amount
         FROM employee_reward_records
         GROUP BY category
         ORDER BY approved_amount DESC`
      );
      return res.json({
        success: true,
        data: {
          by_status: summaryRes.rows || [],
          by_category: byCategoryRes.rows || [],
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load reward payout summary.');
    }
  });

  router.get('/rewards/:id/certificate', requireAnyPermission(REWARDS_VIEW_PERMS), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const id = Number(req.params.id);
      const recRes = await db.query(
        `SELECT r.*, pe.emp_id, pe.first_name, pe.last_name, pe.department, pe.designation
         FROM employee_reward_records r
         JOIN performance_employees pe ON pe.id = r.employee_id
         WHERE r.id = $1 LIMIT 1`,
        [id]
      );
      if (!recRes.rows || recRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Reward record not found.' });
      }
      const r = recRes.rows[0];
      if (!['approved', 'disbursed'].includes(String(r.approval_status || ''))) {
        return res.status(400).json({ success: false, message: 'Award certificate is only available for approved or disbursed rewards.' });
      }
      return res.json({
        success: true,
        data: {
          certificate_number: `CERT-${r.award_code}`,
          award_code: r.award_code,
          employee_name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
          emp_id: r.emp_id,
          department: r.department || '',
          designation: r.designation || '',
          category: r.category,
          period_start: r.period_start,
          period_end: r.period_end,
          productivity_score: Number(r.productivity_score || 0),
          quality_score: Number(r.quality_score || 0),
          consistency_score: Number(r.consistency_score || 0),
          final_score: Number(r.final_score || 0),
          reward_type: r.reward_type,
          reward_amount: Number(r.reward_amount || 0),
          approval_status: r.approval_status,
          approved_by: r.approved_by,
          approved_at: r.approved_at,
          disbursed_at: r.disbursed_at || null,
          issued_at: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to generate award certificate.');
    }
  });

  // =========================================================================
  // G. STRICTLY SELF-SCOPED EMPLOYEE SELF-SERVICE SCORECARD
  // =========================================================================
  router.get('/performance/self-scorecard', requireAnyPermission([...PERFORMANCE_REPORTS_VIEW_PERMS, 'performance.view_self']), async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
      }
      const db = await getDb();
      const access = resolveOperationsAccess(req);
      const canViewRewards =
        access.isSuperAdmin ||
        access.permissions.has('*') ||
        REWARDS_VIEW_PERMS.some((p) => access.permissions.has(p));

      // Strictly reject any non-elevated user trying to pass another employee_id
      const requestedEmpId = req.query.employee_id ? Number(req.query.employee_id) : undefined;

      let resolvedEmp: any = null;
      if (access.employeeId) {
        const r1 = await db.query(
          `SELECT * FROM performance_employees WHERE UPPER(TRIM(emp_id)) = UPPER(TRIM($1)) LIMIT 1`,
          [access.employeeId]
        ).catch(() => ({ rows: [] }));
        resolvedEmp = r1.rows?.[0] || null;
      }
      if (!resolvedEmp) {
        const r2 = await db.query(
          `SELECT * FROM performance_employees WHERE LOWER(TRIM(COALESCE(email, ''))) = LOWER(TRIM($1)) LIMIT 1`,
          [access.email]
        ).catch(() => ({ rows: [] }));
        resolvedEmp = r2.rows?.[0] || null;
      }
      if (!resolvedEmp) {
        const r3 = await db.query(`SELECT * FROM performance_employees WHERE id = $1 LIMIT 1`, [access.userId]).catch(() => ({ rows: [] }));
        resolvedEmp = r3.rows?.[0] || null;
      }

      if (requestedEmpId && (!resolvedEmp || Number(resolvedEmp.id) !== requestedEmpId)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Employee Self-Service Scorecard is strictly restricted to your own performance profile.',
        });
      }

      if (!resolvedEmp) {
        return res.json({
          success: true,
          data: {
            linked: false,
            message: 'Your user account is not linked to a registered Performance Employee record yet.',
            employee: null,
            daily: null,
            weekly: null,
            monthly: null,
            rewards: [],
          },
        });
      }

      const todayStr = new Date().toISOString().slice(0, 10);
      const weekStartStr = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
      const monthStartStr = `${todayStr.slice(0, 7)}-01`;

      const [dailyEval, weeklyEval, monthlyEval, rewardsRes] = await Promise.all([
        evaluateEmployeePerformanceReport(db, { period: 'daily', startDate: todayStr, endDate: todayStr, employeeId: Number(resolvedEmp.id) }),
        evaluateEmployeePerformanceReport(db, { period: 'weekly', startDate: weekStartStr, endDate: todayStr, employeeId: Number(resolvedEmp.id) }),
        evaluateEmployeePerformanceReport(db, { period: 'monthly', startDate: monthStartStr, endDate: todayStr, employeeId: Number(resolvedEmp.id) }),
        canViewRewards
          ? db.query(
              `SELECT id, award_code, category, period_start, period_end, final_score, reward_type, reward_amount, approval_status, approved_at, disbursed_at
               FROM employee_reward_records
               WHERE employee_id = $1
               ORDER BY created_at DESC LIMIT 20`,
              [Number(resolvedEmp.id)]
            ).catch(() => ({ rows: [] }))
          : Promise.resolve({ rows: [] }),
      ]);

      return res.json({
        success: true,
        data: {
          linked: true,
          employee: {
            id: resolvedEmp.id,
            emp_id: resolvedEmp.emp_id,
            name: `${resolvedEmp.first_name || ''} ${resolvedEmp.last_name || ''}`.trim(),
            department: resolvedEmp.department || '',
            designation: resolvedEmp.designation || '',
            hardware_id: resolvedEmp.hardware_id || '',
          },
          scoring_policy: monthlyEval.policy,
          daily: dailyEval.records?.[0] || null,
          weekly: weeklyEval.records?.[0] || null,
          monthly: monthlyEval.records?.[0] || null,
          rewards: rewardsRes.rows || [],
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load employee self-service scorecard.');
    }
  });

  // =========================================================================
  // H. PRODUCTION REPORTING (DAILY/WEEKLY/MONTHLY) & SCHEDULED REPORTING
  // =========================================================================
  router.get('/reports/production-summary', requireAnyPermission([...PERFORMANCE_REPORTS_VIEW_PERMS, 'reports.production.view', 'production.view', 'operations.readiness.view']), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const period = String(req.query.period || 'monthly').toLowerCase();
      const today = new Date().toISOString().slice(0, 10);
      const startDate =
        typeof req.query.start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.start_date)
          ? req.query.start_date
          : period === 'daily'
          ? today
          : period === 'weekly'
          ? new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)
          : `${today.slice(0, 7)}-01`;
      const endDate =
        typeof req.query.end_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.end_date)
          ? req.query.end_date
          : today;

      const startIso = `${startDate}T00:00:00.000Z`;
      const endIso = `${endDate}T23:59:59.999Z`;

      const [byProductRes, byOpRes, byOrderRes, qcRes, wipRes] = await Promise.all([
        db.query(
          `SELECT COALESCE(pr.id, 0) AS product_id, COALESCE(pr.sku, '') AS sku, COALESCE(pr.name, 'Unassigned Product') AS product_name,
                  COALESCE(SUM(h.quantity), 0)::numeric AS component_output,
                  COUNT(DISTINCT h.employee_id)::int AS active_operators
           FROM hardware_production_events h
           LEFT JOIN products pr ON pr.id = h.product_id
           WHERE h.processing_status IN ('accepted', 'resolved_accepted')
             AND h.event_timestamp >= $1::timestamptz AND h.event_timestamp <= $2::timestamptz
           GROUP BY pr.id, pr.sku, pr.name
           ORDER BY component_output DESC`,
          [startIso, endIso]
        ),
        db.query(
          `SELECT h.operation_id, COALESCE(mo.operation_code, '') AS operation_code,
                  COALESCE(mo.name, 'Operation #' || h.operation_id::text) AS operation_name,
                  COALESCE(SUM(h.quantity), 0)::numeric AS produced_qty,
                  COUNT(DISTINCT h.employee_id)::int AS operator_count
           FROM hardware_production_events h
           LEFT JOIN manufacturing_operations mo ON mo.id = h.operation_id
           WHERE h.processing_status IN ('accepted', 'resolved_accepted')
             AND h.event_timestamp >= $1::timestamptz AND h.event_timestamp <= $2::timestamptz
           GROUP BY h.operation_id, mo.operation_code, mo.name
           ORDER BY produced_qty DESC`,
          [startIso, endIso]
        ),
        db.query(
          `SELECT wo.id AS order_id, COALESCE(wo.wo_number, wo.work_order_number, 'WO-' || wo.id::text) AS order_number,
                  COALESCE(pr.name, '') AS product_name,
                  COALESCE(wo.planned_quantity, wo.planned_qty, 0)::numeric AS planned_qty,
                  COALESCE(wo.completed_quantity, wo.completed_qty, 0)::numeric AS completed_qty,
                  COALESCE(wo.status, 'planned') AS status
           FROM work_orders wo
           LEFT JOIN products pr ON pr.id = wo.product_id
           ORDER BY wo.id DESC LIMIT 30`
        ),
        db.query(
          `SELECT
             COALESCE(SUM(submitted_qty), 0)::numeric AS submitted_qty,
             COALESCE(SUM(first_pass_accepted_qty), 0)::numeric AS first_pass_qty,
             COALESCE(SUM(accepted_after_rework_qty), 0)::numeric AS rework_accepted_qty,
             COALESCE(SUM(rejected_qty), 0)::numeric AS rejected_qty,
             COALESCE(SUM(rework_qty), 0)::numeric AS rework_qty
           FROM operation_quality_inspections
           WHERE inspected_at >= $1::timestamptz AND inspected_at <= $2::timestamptz`,
          [startIso, endIso]
        ),
        db.query(
          `SELECT
             COALESCE(SUM(quantity) FILTER (WHERE tx_type = 'component_completed'), 0)::numeric AS produced_wip,
             COALESCE(SUM(quantity) FILTER (WHERE tx_type IN ('component_qc_accepted', 'component_rework_accepted')), 0)::numeric AS approved_wip,
             COALESCE(SUM(quantity) FILTER (WHERE tx_type = 'consumed_in_assembly'), 0)::numeric AS consumed_wip
           FROM wip_quantity_transactions
           WHERE created_at >= $1::timestamptz AND created_at <= $2::timestamptz`,
          [startIso, endIso]
        ),
      ]);

      const qc = qcRes.rows[0] || {};
      const submitted = Number(qc.submitted_qty || 0);
      const accepted = Number(qc.first_pass_qty || 0) + Number(qc.rework_accepted_qty || 0);

      return res.json({
        success: true,
        data: {
          period,
          date_range: { start: startDate, end: endDate },
          by_product: byProductRes.rows || [],
          by_operation: byOpRes.rows || [],
          work_orders: byOrderRes.rows || [],
          quality_summary: {
            submitted_qty: round2(submitted),
            accepted_qty: round2(accepted),
            rejected_qty: round2(Number(qc.rejected_qty || 0)),
            rework_qty: round2(Number(qc.rework_qty || 0)),
            acceptance_rate_pct: submitted > 0 ? round2((Math.min(submitted, accepted) / submitted) * 100) : null,
          },
          wip_summary: {
            produced_wip: round2(Number(wipRes.rows[0]?.produced_wip || 0)),
            approved_wip: round2(Number(wipRes.rows[0]?.approved_wip || 0)),
            consumed_wip: round2(Number(wipRes.rows[0]?.consumed_wip || 0)),
          },
        },
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to generate production summary report.');
    }
  });

  router.get('/reports/schedules', requireAnyPermission([...PERFORMANCE_REPORTS_VIEW_PERMS, 'reports.production.view', 'operations.reports.export']), async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(`SELECT * FROM scheduled_report_configs ORDER BY created_at DESC`);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load scheduled report configurations.');
    }
  });

  router.post('/reports/schedules', requirePermission('operations.reports.export'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const { schedule_name, report_type, frequency, format, recipients, department_scope, filter_json } = req.body || {};
      const validTypes = ['performance', 'production', 'readiness', 'forecast', 'quality', 'rewards'];
      const validFreq = ['daily', 'weekly', 'monthly'];
      if (!String(schedule_name || '').trim() || !validTypes.includes(String(report_type)) || !validFreq.includes(String(frequency))) {
        return res.status(400).json({
          success: false,
          message: 'Valid schedule_name, report_type, and frequency (daily/weekly/monthly) are required.',
        });
      }
      const recipList = Array.isArray(recipients)
        ? recipients.map((e: any) => String(e).trim()).filter((e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
        : String(recipients || '')
            .split(/[,;\s]+/)
            .map((e) => e.trim())
            .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));

      const ins = await db.query(
        `INSERT INTO scheduled_report_configs
         (schedule_name, report_type, frequency, format, recipients, department_scope, required_permission, filter_json, is_active, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'operations.reports.export', $7::jsonb, TRUE, $8, NOW(), NOW())
         RETURNING *`,
        [
          String(schedule_name).trim(),
          String(report_type),
          String(frequency),
          String(format || 'xlsx').toLowerCase() === 'pdf' ? 'pdf' : 'xlsx',
          JSON.stringify(recipList),
          department_scope ? String(department_scope).trim() : null,
          JSON.stringify(filter_json || {}),
          req.user!.email,
        ]
      );
      return res.status(201).json({ success: true, message: 'Scheduled report created.', data: ins.rows[0] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to create scheduled report.');
    }
  });

  router.put('/reports/schedules/:id', requirePermission('operations.reports.export'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const id = Number(req.params.id);
      const prev = await db.query(`SELECT * FROM scheduled_report_configs WHERE id = $1`, [id]);
      if (!prev.rows || prev.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Scheduled report not found.' });
      }
      const cur = prev.rows[0];
      const { schedule_name, frequency, format, recipients, is_active } = req.body || {};
      const nextRecip =
        recipients !== undefined
          ? Array.isArray(recipients)
            ? recipients
            : String(recipients).split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
          : cur.recipients;
      const upd = await db.query(
        `UPDATE scheduled_report_configs
         SET schedule_name = $1, frequency = $2, format = $3, recipients = $4::jsonb, is_active = $5, updated_at = NOW()
         WHERE id = $6 RETURNING *`,
        [
          schedule_name !== undefined ? String(schedule_name).trim() : cur.schedule_name,
          frequency !== undefined ? String(frequency) : cur.frequency,
          format !== undefined ? String(format) : cur.format,
          JSON.stringify(nextRecip || []),
          is_active !== undefined ? Boolean(is_active) : Boolean(cur.is_active),
          id,
        ]
      );
      return res.json({ success: true, message: 'Scheduled report updated.', data: upd.rows[0] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to update scheduled report.');
    }
  });

  router.delete('/reports/schedules/:id', requirePermission('operations.reports.export'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const del = await db.query(`DELETE FROM scheduled_report_configs WHERE id = $1 RETURNING id`, [Number(req.params.id)]);
      if (!del.rows || del.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Scheduled report not found.' });
      }
      return res.json({ success: true, message: 'Scheduled report deleted.' });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to delete scheduled report.');
    }
  });

  router.post('/reports/schedules/:id/run', requirePermission('operations.reports.export'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const id = Number(req.params.id);
      const cfgRes = await db.query(`SELECT * FROM scheduled_report_configs WHERE id = $1 LIMIT 1`, [id]);
      if (!cfgRes.rows || cfgRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Scheduled report not found.' });
      }
      const cfg = cfgRes.rows[0];
      const todayStr = new Date().toISOString().slice(0, 10);
      const startStr =
        cfg.frequency === 'daily'
          ? todayStr
          : cfg.frequency === 'weekly'
          ? new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)
          : `${todayStr.slice(0, 7)}-01`;

      // Respect department scope when generating report data (never expose unauthorized departments)
      let deptId: number | undefined;
      if (cfg.department_scope) {
        const dRes = await db.query(`SELECT id FROM departments WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1`, [cfg.department_scope]).catch(() => ({ rows: [] }));
        if (dRes.rows?.[0]?.id) deptId = Number(dRes.rows[0].id);
      }

      const evalData = await evaluateEmployeePerformanceReport(db, {
        period: cfg.frequency,
        startDate: startStr,
        endDate: todayStr,
        departmentId: deptId,
      });

      const recipients: string[] = Array.isArray(cfg.recipients) ? cfg.recipients : [];
      const rowCount = evalData.records?.length || 0;
      let deliveryStatus = 'generated';
      let errorMsg: string | null = null;

      // Attempt real SMTP delivery ONLY if SMTP credentials are configured and recipients exist
      const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
      if (recipients.length > 0) {
        if (!smtpConfigured) {
          deliveryStatus = 'skipped_no_smtp';
          errorMsg = 'Report generated successfully; email skipped because SMTP is not configured in environment.';
        } else {
          try {
            const anyEmailSvc: any = emailService;
            if (typeof anyEmailSvc.sendMail === 'function') {
              await anyEmailSvc.sendMail({
                to: recipients.join(','),
                subject: `[NEXORA] Scheduled ${cfg.frequency} ${cfg.report_type} Report (${startStr} to ${todayStr})`,
                text: `Schedule: ${cfg.schedule_name}\nRecords included: ${rowCount}\nScope: ${cfg.department_scope || 'Company-Wide'}`,
              });
              deliveryStatus = 'sent';
            } else {
              deliveryStatus = 'skipped_no_smtp';
              errorMsg = 'SMTP transport sendMail unavailable; report logged in delivery history.';
            }
          } catch (mailErr: any) {
            deliveryStatus = 'failed';
            errorMsg = mailErr?.message || 'SMTP delivery failed.';
          }
        }
      }

      const runIns = await db.query(
        `INSERT INTO scheduled_report_runs
         (schedule_id, trigger_type, period_start, period_end, row_count, delivery_status, recipients_json, error_message, triggered_by, executed_at)
         VALUES ($1, 'manual', $2::date, $3::date, $4, $5, $6::jsonb, $7, $8, NOW())
         RETURNING *`,
        [id, startStr, todayStr, rowCount, deliveryStatus, JSON.stringify(recipients), errorMsg, req.user!.email]
      );

      await db.query(`UPDATE scheduled_report_configs SET last_run_at = NOW(), updated_at = NOW() WHERE id = $1`, [id]);

      await emitDashboardNotification(db, {
        uid: `sched-report-${id}-${Date.now()}`,
        type: 'scheduled_report',
        severity: deliveryStatus === 'failed' ? 'warning' : 'info',
        title: `Scheduled Report Executed: ${cfg.schedule_name}`,
        message: `${cfg.report_type} (${cfg.frequency}) generated ${rowCount} record(s). Delivery status: ${deliveryStatus}.`,
        targetPermission: 'operations.reports.export',
        departmentName: cfg.department_scope || null,
        actionRoute: '/workforce/operations-engine',
        metadata: { schedule_id: id, run_id: runIns.rows[0]?.id, delivery_status: deliveryStatus },
      });

      return res.status(201).json({
        success: true,
        message: `Scheduled report "${cfg.schedule_name}" executed (${rowCount} records, status: ${deliveryStatus}).`,
        data: runIns.rows[0],
      });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to execute scheduled report.');
    }
  });

  router.get('/reports/schedules/runs', requireAnyPermission([...PERFORMANCE_REPORTS_VIEW_PERMS, 'reports.production.view', 'operations.reports.export']), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = await getDb();
      const scheduleId = req.query.schedule_id ? Number(req.query.schedule_id) : null;
      const params: any[] = [];
      let sql = `
        SELECT r.*, c.schedule_name, c.report_type, c.frequency, c.format
        FROM scheduled_report_runs r
        JOIN scheduled_report_configs c ON c.id = r.schedule_id
        WHERE 1=1
      `;
      if (scheduleId) {
        params.push(scheduleId);
        sql += ` AND r.schedule_id = $${params.length}`;
      }
      sql += ` ORDER BY r.executed_at DESC LIMIT 100`;
      const rows = await db.query(sql, params);
      return res.json({ success: true, data: rows.rows || [] });
    } catch (err: any) {
      return sendApiError(res, err, 'Failed to load scheduled report delivery history.');
    }
  });
}
