/**
 * NEXORA ERP — Phase 1 Completion Automated Verification Suite
 * Covers:
 *  1. SQL Schema Contract Validator (zero fictional tables, zero silent 42P01/42703 suppression, zero-seed Migration 007)
 *  2. Operations & BOM extensions (Shift edit/toggle, BOM predecessor/parallel edit & revision history)
 *  3. Assignments & Quality extensions (Edit, cancel, bulk shift assignment, roster calendar, Defect Reason Master,
 *     Defect Pareto, Batch QC Hold/Release, Secure QC Image Upload/Download with MIME & traversal protection)
 *  4. Readiness & WIP extensions (Manual WIP adjustment non-negative guard, WIP ageing/stuck queue, Assembly Traveler)
 *  5. Forecasting extensions (Configurable calendar & holidays, What-If simulator, Forecast snapshot/history, Excel/PDF RBAC)
 *  6. Rewards extensions (Rule edit/toggle, Disbursement approval guard, Payout summary, Printable certificate)
 *  7. Self-Service Scorecard strict self-isolation + Production Summary Report + Scheduled Reports (honest skipped_no_smtp)
 *  8. Hardware Event API regression verification (deferred physical hardware, API remains active & validated)
 */

process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express, { Response, NextFunction } from 'express';
import { setTestDbProvider, DbPoolHandle, DbClientLike } from '../server/db';
import { createOperationsPerformanceRouter } from '../server/operationsPerformanceRoutes';
import { NEXORA_MIGRATIONS } from '../server/migrations/migrations';
import { store } from '../server/store';

interface Phase1MockState {
  departments: any[];
  performance_employees: any[];
  manufacturing_operations: any[];
  manufacturing_shifts: any[];
  products: any[];
  work_orders: any[];
  product_operation_structures: any[];
  product_bom_revision_history: any[];
  employee_operation_assignments: any[];
  quality_defect_reasons: any[];
  operation_quality_inspections: any[];
  quality_inspection_attachments: any[];
  wip_quantity_transactions: any[];
  production_assembly_records: any[];
  hardware_production_events: any[];
  production_downtime_logs: any[];
  manufacturing_calendar_settings: any[];
  manufacturing_holidays: any[];
  production_forecast_history: any[];
  employee_reward_rules: any[];
  employee_reward_records: any[];
  scheduled_report_configs: any[];
  scheduled_report_runs: any[];
  dashboard_notifications: any[];
  manufacturing_audit_logs: any[];
  performance_scoring_policies: any[];
}

function createPhase1MockState(): Phase1MockState {
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();
  return {
    departments: [{ id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' }],
    performance_employees: [
      { id: 11, emp_id: 'EMP-0011', first_name: 'Asha', last_name: 'Stitcher', department_id: 1, department: 'Stitching', designation: 'Tailor', hardware_id: 'HW-11', is_active: true },
      { id: 12, emp_id: 'EMP-0012', first_name: 'Ravi', last_name: 'Cutter', department_id: 1, department: 'Stitching', designation: 'Cutter', hardware_id: 'HW-12', is_active: true },
    ],
    manufacturing_operations: [
      { id: 1, operation_code: 'OP-CUT', name: 'Fabric Cutting', department_id: 1, uom: 'Piece', standard_time_minutes: 4, status: 'active' },
      { id: 2, operation_code: 'OP-STITCH', name: 'Body Stitching', department_id: 1, uom: 'Piece', standard_time_minutes: 6, status: 'active' },
      { id: 3, operation_code: 'OP-ASM', name: 'Final Assembly', department_id: 1, uom: 'Toy', standard_time_minutes: 10, status: 'active' },
    ],
    manufacturing_shifts: [
      { id: 1, shift_code: 'DAY-A', name: 'Day Shift A', start_time: '08:00', end_time: '16:30', gross_minutes: 510, break_minutes: 30, available_productive_minutes: 480, working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], is_active: true },
    ],
    products: [{ id: 1, product_code: 'PRD-BEAR', sku: 'TOY-BEAR', name: 'Plush Teddy Bear', status: 'active' }],
    work_orders: [
      { id: 1, wo_number: 'WO-2026-100', product_id: 1, planned_quantity: 100, completed_quantity: 10, status: 'in_progress', planned_end_date: '2026-12-31' },
    ],
    product_operation_structures: [
      { id: 1, product_id: 1, operation_id: 1, component_name: 'Fabric Panel', required_qty_per_unit: 1, standard_time_override_minutes: 4, sequence_order: 1, predecessor_operation_id: null, parallel_group: null, is_mandatory: true, is_assembly_stage: false, is_active: true, bom_version: 1, notes: '' },
      { id: 2, product_id: 1, operation_id: 2, component_name: 'Teddy Body', required_qty_per_unit: 1, standard_time_override_minutes: 6, sequence_order: 2, predecessor_operation_id: 1, parallel_group: null, is_mandatory: true, is_assembly_stage: false, is_active: true, bom_version: 1, notes: '' },
      { id: 3, product_id: 1, operation_id: 3, component_name: 'Finished Bear', required_qty_per_unit: 1, standard_time_override_minutes: 10, sequence_order: 3, predecessor_operation_id: 2, parallel_group: null, is_mandatory: true, is_assembly_stage: true, is_active: true, bom_version: 1, notes: '' },
    ],
    product_bom_revision_history: [],
    employee_operation_assignments: [
      { id: 1, employee_id: 11, operation_id: 1, product_id: 1, production_order_id: 1, shift_id: 1, workstation_code: 'WS-01', daily_target_qty: 120, status: 'active', start_at: `${today}T08:00:00Z`, end_at: null, notes: '' },
      { id: 2, employee_id: 12, operation_id: 2, product_id: 1, production_order_id: 1, shift_id: 1, workstation_code: 'WS-02', daily_target_qty: 80, status: 'active', start_at: `${today}T08:00:00Z`, end_at: null, notes: '' },
    ],
    quality_defect_reasons: [],
    operation_quality_inspections: [
      {
        id: 1,
        inspection_code: 'QC-001',
        inspection_scope: 'component',
        employee_id: 11,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        submitted_qty: 100,
        inspected_qty: 100,
        first_pass_accepted_qty: 85,
        rejected_qty: 10,
        rework_qty: 5,
        accepted_after_rework_qty: 3,
        pending_inspection_qty: 0,
        defect_reason: 'Loose Seam',
        defect_category: 'Workmanship',
        qc_hold_status: 'released',
        inspected_at: nowIso,
      },
    ],
    quality_inspection_attachments: [],
    wip_quantity_transactions: [
      { id: 1, tx_code: 'WIP-1', production_order_id: 1, product_id: 1, operation_id: 1, tx_type: 'component_completed', quantity: 50, created_at: new Date(Date.now() - 48 * 3600_000).toISOString() },
      { id: 2, tx_code: 'WIP-2', production_order_id: 1, product_id: 1, operation_id: 1, tx_type: 'component_qc_accepted', quantity: 50, created_at: new Date(Date.now() - 48 * 3600_000).toISOString() },
      { id: 3, tx_code: 'WIP-3', production_order_id: 1, product_id: 1, operation_id: 2, tx_type: 'component_completed', quantity: 30, created_at: new Date(Date.now() - 24 * 3600_000).toISOString() },
      { id: 4, tx_code: 'WIP-4', production_order_id: 1, product_id: 1, operation_id: 2, tx_type: 'component_qc_accepted', quantity: 30, created_at: new Date(Date.now() - 24 * 3600_000).toISOString() },
    ],
    production_assembly_records: [
      { id: 1, assembly_code: 'ASM-1', production_order_id: 1, product_id: 1, assembled_qty: 15, final_approved_qty: 10, final_rejected_qty: 2, rework_required_qty: 1, status: 'approved', assembled_at: nowIso },
    ],
    hardware_production_events: [
      { id: 1, employee_id: 11, department_id: 1, operation_id: 1, product_id: 1, production_order_id: 1, shift_id: 1, quantity: 100, standard_time_snapshot_minutes: 4, processing_status: 'accepted', event_timestamp: nowIso },
    ],
    production_downtime_logs: [],
    manufacturing_calendar_settings: [],
    manufacturing_holidays: [],
    production_forecast_history: [],
    employee_reward_rules: [
      { id: 1, rule_name: 'Weekly Top Performer', category: 'best_employee_week', period_type: 'weekly', min_productivity_pct: 90, min_quality_pct: 95, min_working_days: 5, reward_type: 'monetary', reward_amount: 1500, is_active: true },
    ],
    employee_reward_records: [
      { id: 1, award_code: 'RWD-001', employee_id: 11, category: 'best_employee_week', period_type: 'weekly', period_start: today, period_end: today, productivity_score: 100, quality_score: 98, consistency_score: 95, final_score: 98.5, reward_type: 'monetary', reward_amount: 1500, approval_status: 'pending_approval', created_at: nowIso },
      { id: 2, award_code: 'RWD-002', employee_id: 11, category: 'best_employee_month', period_type: 'monthly', period_start: today, period_end: today, productivity_score: 102, quality_score: 99, consistency_score: 96, final_score: 99.1, reward_type: 'monetary', reward_amount: 3000, approval_status: 'approved', approved_by: 'admin@nexora.test', approved_at: nowIso, created_at: nowIso },
    ],
    scheduled_report_configs: [],
    scheduled_report_runs: [],
    dashboard_notifications: [],
    manufacturing_audit_logs: [],
    performance_scoring_policies: [],
  };
}

function createPhase1MockPool(state: Phase1MockState): DbPoolHandle {
  let seq = 100;

  const execQuery = async (rawSql: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const upper = sql.toUpperCase();

    if (
      upper === 'BEGIN' ||
      upper === 'COMMIT' ||
      upper === 'ROLLBACK' ||
      upper.startsWith('SAVEPOINT ') ||
      upper.startsWith('RELEASE SAVEPOINT ') ||
      upper.startsWith('ROLLBACK TO SAVEPOINT ') ||
      upper.startsWith('SELECT PG_ADVISORY_XACT_LOCK')
    ) {
      return { rows: [] };
    }

    // Audit logs & notifications
    if (upper.startsWith('INSERT INTO MANUFACTURING_AUDIT_LOGS')) {
      state.manufacturing_audit_logs.push({ id: ++seq, params });
      return { rows: [] };
    }
    if (upper.startsWith('INSERT INTO DASHBOARD_NOTIFICATIONS')) {
      state.dashboard_notifications.push({ id: ++seq, notification_uid: params[0], title: params[3] });
      return { rows: [] };
    }

    // Shifts
    if (upper.startsWith('SELECT * FROM MANUFACTURING_SHIFTS WHERE ID = $1')) {
      return { rows: state.manufacturing_shifts.filter((s) => s.id === Number(params[0])) };
    }
    if (upper.startsWith('UPDATE MANUFACTURING_SHIFTS')) {
      const id = Number(params[params.length - 1]);
      const s = state.manufacturing_shifts.find((x) => x.id === id);
      if (!s) return { rows: [] };
      s.name = params[0];
      s.description = params[1];
      s.start_time = params[2];
      s.end_time = params[3];
      s.gross_minutes = params[4];
      s.total_shift_minutes = params[4];
      s.break_minutes = params[5];
      s.available_productive_minutes = params[6];
      s.working_days = Array.isArray(params[7]) ? params[7] : JSON.parse(params[7]);
      s.is_overnight = params[8];
      s.breaks = typeof params[9] === 'string' ? JSON.parse(params[9]) : params[9];
      s.effective_from = params[10];
      s.effective_to = params[11];
      s.is_active = params[12];
      return { rows: [s] };
    }
    if (upper.includes('FROM MANUFACTURING_SHIFTS')) {
      return { rows: state.manufacturing_shifts.filter((s) => s.is_active !== false) };
    }

    // Product operation structures & BOM history
    if (upper.startsWith('SELECT * FROM PRODUCT_OPERATION_STRUCTURES WHERE ID = $1')) {
      return { rows: state.product_operation_structures.filter((s) => s.id === Number(params[0])) };
    }
    if (upper.startsWith('UPDATE PRODUCT_OPERATION_STRUCTURES')) {
      const id = Number(params[11]);
      const st = state.product_operation_structures.find((x) => x.id === id);
      if (!st) return { rows: [] };
      st.component_name = params[0];
      st.required_qty_per_unit = params[1];
      st.standard_time_override_minutes = params[2];
      st.sequence_order = params[3];
      st.predecessor_operation_id = params[4];
      st.parallel_group = params[5];
      st.is_mandatory = params[6];
      st.is_assembly_stage = params[7];
      st.is_active = params[8];
      st.notes = params[9];
      st.bom_version = params[10];
      return { rows: [st] };
    }
    if (upper.includes('FROM PRODUCT_OPERATION_STRUCTURES')) {
      const pid = Number(params[0]);
      return {
        rows: state.product_operation_structures
          .filter((s) => s.product_id === pid && s.is_active !== false)
          .map((s) => {
            const op = state.manufacturing_operations.find((o) => o.id === s.operation_id);
            return {
              ...s,
              operation_code: op?.operation_code || '',
              operation_name: op?.name || '',
              standard_time_minutes: s.standard_time_override_minutes ?? op?.standard_time_minutes ?? 1,
            };
          }),
      };
    }
    if (upper.startsWith('INSERT INTO PRODUCT_BOM_REVISION_HISTORY')) {
      const rec = {
        id: ++seq,
        product_id: params[0],
        structure_id: params[1],
        revision_number: params[2],
        action: 'updated',
        change_reason: params[3],
        before_snapshot: JSON.parse(params[4]),
        after_snapshot: JSON.parse(params[5]),
        changed_by: params[6],
        created_at: new Date().toISOString(),
      };
      state.product_bom_revision_history.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM PRODUCT_BOM_REVISION_HISTORY')) {
      return { rows: state.product_bom_revision_history.filter((h) => h.product_id === Number(params[0])) };
    }

    // Assignments
    if (upper.startsWith('SELECT * FROM EMPLOYEE_OPERATION_ASSIGNMENTS WHERE ID = $1')) {
      return { rows: state.employee_operation_assignments.filter((a) => a.id === Number(params[0])) };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS') && (upper.includes("STATUS = 'INACTIVE'") || upper.includes('CLOSED: '))) {
      const id = Number(params[params.length - 1]);
      const a = state.employee_operation_assignments.find((x) => x.id === id);
      if (!a) return { rows: [] };
      a.status = params.length >= 3 ? params[0] : 'inactive';
      a.end_at = a.end_at || new Date().toISOString();
      a.notes = params.length >= 3 ? params[1] : params[0];
      return { rows: [a] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS') && upper.includes("STATUS = 'COMPLETED'")) {
      const empId = Number(params[0]);
      const endAt = params[1];
      for (const a of state.employee_operation_assignments) {
        if (a.employee_id === empId && a.status === 'active' && !a.end_at) {
          a.status = 'completed';
          a.end_at = endAt;
        }
      }
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      const id = Number(params[params.length - 1]);
      const a = state.employee_operation_assignments.find((x) => x.id === id);
      if (!a) return { rows: [] };
      const hasShiftName = upper.includes('SHIFT_NAME = $5');
      const o = hasShiftName ? 1 : 0;
      a.operation_id = params[0];
      a.product_id = params[1];
      a.production_order_id = params[2];
      a.shift_id = params[3];
      if (hasShiftName) a.shift_name = params[4];
      a.workstation = params[4 + o];
      a.workstation_code = params[4 + o];
      a.daily_target = params[5 + o];
      a.daily_target_qty = params[5 + o];
      a.supervisor_name = params[6 + o];
      a.hardware_id = params[7 + o];
      a.start_at = params[8 + o];
      a.end_at = params[9 + o];
      a.notes = params[10 + o];
      return { rows: [a] };
    }
    if (upper.startsWith('INSERT INTO EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      const rec = {
        id: ++seq,
        assignment_code: params[0],
        employee_id: params[1],
        emp_id: params[2],
        department_id: params[3],
        hardware_id: params[4],
        operation_id: params[5],
        product_id: params[6],
        production_order_id: params[7],
        shift_id: params[8],
        workstation: params[9],
        workstation_code: params[9],
        daily_target: params[10],
        daily_target_qty: params[10],
        status: 'active',
        start_at: params[11] || new Date().toISOString(),
        end_at: null,
        assigned_by: params[12],
        notes: params[13],
      };
      state.employee_operation_assignments.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      if (upper.includes('WHERE EMPLOYEE_ID = $1 AND ID <> $2')) {
        const empId = Number(params[0]);
        const excludeId = Number(params[1]);
        return {
          rows: state.employee_operation_assignments.filter(
            (a) => a.employee_id === empId && a.id !== excludeId && a.status === 'active'
          ),
        };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1 AND OPERATION_ID = $2')) {
        const empId = Number(params[0]);
        const opId = Number(params[1]);
        return {
          rows: state.employee_operation_assignments.filter(
            (a) => a.employee_id === empId && a.operation_id === opId && a.status === 'active' && !a.end_at
          ),
        };
      }
      if (upper.includes('COUNT(DISTINCT A.EMPLOYEE_ID)') || upper.includes('COUNT(DISTINCT EMPLOYEE_ID)')) {
        const pid = Number(params[0]);
        const byOp = new Map<number, Set<number>>();
        for (const a of state.employee_operation_assignments) {
          if (a.status === 'active' && !a.end_at && (a.product_id === pid || a.product_id == null)) {
            if (!byOp.has(a.operation_id)) byOp.set(a.operation_id, new Set());
            byOp.get(a.operation_id)!.add(a.employee_id);
          }
        }
        return {
          rows: Array.from(byOp.entries()).map(([operation_id, s]) => ({
            operation_id,
            assigned_count: s.size,
            emp_count: s.size,
            avg_shift_mins: 480,
          })),
        };
      }
      return {
        rows: state.employee_operation_assignments
          .filter((a) => a.status !== 'cancelled')
          .map((a) => {
            const emp = state.performance_employees.find((e) => e.id === a.employee_id);
            const op = state.manufacturing_operations.find((o) => o.id === a.operation_id);
            const sh = state.manufacturing_shifts.find((s) => s.id === a.shift_id);
            const pr = state.products.find((p) => p.id === a.product_id);
            return {
              ...a,
              emp_id: emp?.emp_id,
              employee_name: emp ? `${emp.first_name} ${emp.last_name}` : '',
              department: emp?.department || '',
              operation_code: op?.operation_code || '',
              operation_name: op?.name || '',
              shift_name: sh?.name || 'Unassigned Shift',
              start_time: sh?.start_time || '',
              end_time: sh?.end_time || '',
              product_name: pr?.name || '',
            };
          }),
      };
    }

    // Defect reasons
    if (upper.startsWith('INSERT INTO QUALITY_DEFECT_REASONS')) {
      const rec = {
        id: ++seq,
        reason_code: params[0],
        reason_name: params[1],
        category: params[2],
        severity: params[3],
        default_operation_id: params[4],
        description: params[5],
        is_active: true,
        created_by: params[6],
      };
      state.quality_defect_reasons.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE QUALITY_DEFECT_REASONS')) {
      const id = Number(params[6]);
      const r = state.quality_defect_reasons.find((x) => x.id === id);
      if (!r) return { rows: [] };
      r.reason_name = params[0];
      r.category = params[1];
      r.severity = params[2];
      r.default_operation_id = params[3];
      r.description = params[4];
      r.is_active = params[5];
      return { rows: [r] };
    }
    if (upper.includes('FROM QUALITY_DEFECT_REASONS')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.quality_defect_reasons.filter((r) => r.id === Number(params[0])) };
      }
      return { rows: state.quality_defect_reasons };
    }

    // QC inspections, hold/release, pareto, attachments
    if (upper.startsWith('UPDATE OPERATION_QUALITY_INSPECTIONS')) {
      const id = Number(params[1]);
      const q = state.operation_quality_inspections.find((x) => x.id === id);
      if (!q) return { rows: [] };
      if (upper.includes("QC_HOLD_STATUS = 'ON_HOLD'")) {
        q.qc_hold_status = 'on_hold';
        q.hold_reason = params[0];
        q.released_by = null;
      } else {
        q.qc_hold_status = 'released';
        q.released_by = params[0];
        q.released_at = new Date().toISOString();
      }
      return { rows: [q] };
    }
    if (upper.includes('FROM OPERATION_QUALITY_INSPECTIONS')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.operation_quality_inspections.filter((q) => q.id === Number(params[0])) };
      }
      if (upper.includes('GROUP BY REASON_LABEL')) {
        return {
          rows: state.operation_quality_inspections.map((q) => ({
            reason_label: q.defect_reason || 'Unspecified',
            category: q.defect_category || 'General',
            defect_qty: Number(q.rejected_qty || 0) + Number(q.rework_qty || 0),
            rejected_qty: Number(q.rejected_qty || 0),
            rework_qty: Number(q.rework_qty || 0),
            incident_count: 1,
          })),
        };
      }
      if (upper.includes('GROUP BY Q.OPERATION_ID') && upper.includes('DEFECT_QTY')) {
        return {
          rows: state.operation_quality_inspections.map((q) => ({
            operation_id: q.operation_id,
            operation_name: state.manufacturing_operations.find((o) => o.id === q.operation_id)?.name || '',
            defect_qty: Number(q.rejected_qty || 0) + Number(q.rework_qty || 0),
            rejected_qty: Number(q.rejected_qty || 0),
            rework_qty: Number(q.rework_qty || 0),
            inspected_qty: Number(q.inspected_qty || 0),
          })),
        };
      }
      if (upper.includes('GROUP BY OPERATION_ID')) {
        return {
          rows: state.operation_quality_inspections.map((q) => ({
            operation_id: q.operation_id,
            pending_qty: q.pending_inspection_qty || 0,
            rejected_qty: q.rejected_qty || 0,
            rework_qty: q.rework_qty || 0,
            acc_qty: (q.first_pass_accepted_qty || 0) + (q.accepted_after_rework_qty || 0),
            insp_qty: (q.first_pass_accepted_qty || 0) + (q.rejected_qty || 0) + (q.rework_qty || 0),
          })),
        };
      }
      return { rows: state.operation_quality_inspections };
    }

    if (upper.startsWith('INSERT INTO QUALITY_INSPECTION_ATTACHMENTS')) {
      const rec = {
        id: ++seq,
        inspection_id: params[0],
        file_uid: params[1],
        original_filename: params[2],
        stored_filename: params[3],
        mime_type: params[4],
        file_size_bytes: params[5],
        caption: params[6],
        uploaded_by: params[7],
        created_at: new Date().toISOString(),
      };
      state.quality_inspection_attachments.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM QUALITY_INSPECTION_ATTACHMENTS')) {
      if (upper.includes('WHERE FILE_UID = $1')) {
        return { rows: state.quality_inspection_attachments.filter((a) => a.file_uid === params[0]) };
      }
      return { rows: state.quality_inspection_attachments.filter((a) => a.inspection_id === Number(params[0])) };
    }

    // WIP transactions & ageing
    if (upper.startsWith('INSERT INTO WIP_QUANTITY_TRANSACTIONS')) {
      const rec = {
        id: ++seq,
        tx_code: params[0],
        production_order_id: params[1],
        product_id: params[2],
        operation_id: params[3],
        tx_type: 'manual_correction',
        quantity: Number(params[4]),
        performed_by: params[5],
        reason: params[6],
        notes: params[7],
        created_at: new Date().toISOString(),
      };
      state.wip_quantity_transactions.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM WIP_QUANTITY_TRANSACTIONS')) {
      if (upper.includes('SUM(CASE WHEN TX_TYPE IN')) {
        const oid = Number(params[0]);
        const opId = Number(params[1]);
        const net = state.wip_quantity_transactions
          .filter((t) => t.production_order_id === oid && t.operation_id === opId)
          .reduce((acc, t) => {
            if (['component_qc_accepted', 'component_rework_accepted', 'manual_correction'].includes(t.tx_type)) return acc + Number(t.quantity);
            if (['consumed_in_assembly', 'transferred_next'].includes(t.tx_type)) return acc - Number(t.quantity);
            return acc;
          }, 0);
        return { rows: [{ net_available: net }] };
      }
      if (upper.includes('GROUP BY W.PRODUCTION_ORDER_ID')) {
        return {
          rows: [
            {
              production_order_id: 1,
              order_number: 'WO-2026-100',
              product_name: 'Plush Teddy Bear',
              operation_id: 1,
              operation_code: 'OP-CUT',
              operation_name: 'Fabric Cutting',
              approved_qty: 50,
              moved_qty: 0,
              oldest_tx_at: new Date(Date.now() - 48 * 3600_000).toISOString(),
              latest_tx_at: new Date(Date.now() - 48 * 3600_000).toISOString(),
            },
          ],
        };
      }
      const oid = Number(params[0]);
      const grouped = new Map<string, any>();
      for (const t of state.wip_quantity_transactions) {
        if (t.production_order_id === oid) {
          const k = `${t.operation_id}:${t.tx_type}`;
          const cur = grouped.get(k) || { operation_id: t.operation_id, tx_type: t.tx_type, total_qty: 0 };
          cur.total_qty += Number(t.quantity || 0);
          grouped.set(k, cur);
        }
      }
      return { rows: Array.from(grouped.values()) };
    }

    // Work orders, assembly records, hardware events
    if (upper.includes('FROM WORK_ORDERS')) {
      if (upper.includes('WHERE WO.ID = $1') || upper.includes('WHERE ID = $1')) {
        return {
          rows: state.work_orders
            .filter((o) => o.id === Number(params[0]))
            .map((o) => ({
              ...o,
              order_number: o.wo_number,
              product_name: state.products.find((p) => p.id === o.product_id)?.name || '',
              target_qty: o.planned_quantity,
            })),
        };
      }
      return {
        rows: state.work_orders.map((o) => ({
          ...o,
          order_number: o.wo_number,
          product_name: state.products.find((p) => p.id === o.product_id)?.name || '',
          target_qty: o.planned_quantity,
        })),
      };
    }
    if (upper.includes('FROM PRODUCTION_ASSEMBLY_RECORDS')) {
      if (upper.includes('ACTUAL_TODAY')) return { rows: [{ actual_today: 10 }] };
      if (upper.includes('GROUP BY ASSEMBLED_AT::DATE')) return { rows: [] };
      const list = state.production_assembly_records.filter((a) => !params[0] || a.production_order_id === Number(params[0]));
      return {
        rows: [
          {
            assembled_qty: list.reduce((s, a) => s + Number(a.assembled_qty || 0), 0),
            final_approved_qty: list.reduce((s, a) => s + Number(a.final_approved_qty || 0), 0),
            final_rejected_qty: list.reduce((s, a) => s + Number(a.final_rejected_qty || 0), 0),
            rework_required_qty: list.reduce((s, a) => s + Number(a.rework_required_qty || 0), 0),
          },
        ],
      };
    }
    if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS')) {
      if (upper.includes('GROUP BY H.EVENT_TIMESTAMP::DATE')) {
        return {
          rows: [
            {
              work_date: new Date().toISOString().slice(0, 10),
              submitted_qty: 100,
              active_employees: 1,
              event_count: 1,
            },
          ],
        };
      }
      return { rows: state.hardware_production_events };
    }

    // Calendar settings & holidays
    if (upper.startsWith('UPDATE MANUFACTURING_CALENDAR_SETTINGS')) {
      state.manufacturing_calendar_settings.forEach((c) => (c.is_active = false));
      return { rows: [] };
    }
    if (upper.startsWith('INSERT INTO MANUFACTURING_CALENDAR_SETTINGS')) {
      const rec = {
        id: ++seq,
        setting_name: params[0],
        working_days_per_week: params[1],
        working_days_per_month: params[2],
        default_shift_minutes: params[3],
        planned_break_minutes: params[4],
        approved_downtime_minutes: params[5],
        working_weekdays: JSON.parse(params[6]),
        is_active: true,
        updated_by: params[7],
      };
      state.manufacturing_calendar_settings.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM MANUFACTURING_CALENDAR_SETTINGS')) {
      return { rows: state.manufacturing_calendar_settings.filter((c) => c.is_active) };
    }
    if (upper.startsWith('INSERT INTO MANUFACTURING_HOLIDAYS')) {
      const rec = { id: ++seq, holiday_date: params[0], name: params[1], is_planned_shutdown: params[2], notes: params[3], created_by: params[4] };
      state.manufacturing_holidays.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('DELETE FROM MANUFACTURING_HOLIDAYS')) {
      const id = Number(params[0]);
      const existed = state.manufacturing_holidays.some((h) => h.id === id);
      state.manufacturing_holidays = state.manufacturing_holidays.filter((h) => h.id !== id);
      return { rows: existed ? [{ id }] : [] };
    }
    if (upper.includes('FROM MANUFACTURING_HOLIDAYS')) {
      return { rows: state.manufacturing_holidays };
    }

    // Forecast history
    if (upper.startsWith('INSERT INTO PRODUCTION_FORECAST_HISTORY')) {
      const rec = {
        id: ++seq,
        production_order_id: params[0],
        product_id: params[1],
        forecast_date: new Date().toISOString().slice(0, 10),
        forecasted_daily_output: params[2],
        forecasted_weekly_output: params[3],
        forecasted_monthly_output: params[4],
        actual_daily_output: params[5],
        accuracy_pct: params[6],
        bottleneck_operation_name: params[7],
        estimated_days_remaining: params[8],
        created_by: params[9],
      };
      state.production_forecast_history.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM PRODUCTION_FORECAST_HISTORY')) {
      return { rows: state.production_forecast_history };
    }

    // Rewards rules & records
    if (upper.startsWith('SELECT * FROM EMPLOYEE_REWARD_RULES WHERE ID = $1')) {
      return { rows: state.employee_reward_rules.filter((r) => r.id === Number(params[0])) };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_REWARD_RULES')) {
      const id = Number(params[9]);
      const r = state.employee_reward_rules.find((x) => x.id === id);
      if (!r) return { rows: [] };
      r.rule_name = params[0];
      r.frequency = params[1];
      r.min_productivity_pct = params[2];
      r.min_quality_pct = params[3];
      r.min_working_days = params[4];
      r.reward_type = params[5];
      r.reward_amount = params[6];
      r.approval_authority = params[7];
      r.is_active = params[8];
      return { rows: [r] };
    }
    if (upper.startsWith('SELECT * FROM EMPLOYEE_REWARD_RECORDS WHERE ID = $1')) {
      return { rows: state.employee_reward_records.filter((r) => r.id === Number(params[0])) };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_REWARD_RECORDS')) {
      const id = Number(params[3]);
      const r = state.employee_reward_records.find((x) => x.id === id);
      if (!r) return { rows: [] };
      r.approval_status = 'disbursed';
      r.disbursed_by = params[0];
      r.payout_reference = params[1];
      r.payout_notes = params[2];
      r.disbursed_at = new Date().toISOString();
      return { rows: [r] };
    }
    if (upper.includes('FROM EMPLOYEE_REWARD_RECORDS')) {
      if (upper.includes('WHERE R.ID = $1')) {
        const rec = state.employee_reward_records.find((r) => r.id === Number(params[0]));
        if (!rec) return { rows: [] };
        const emp = state.performance_employees.find((e) => e.id === rec.employee_id);
        return { rows: [{ ...rec, emp_id: emp?.emp_id, first_name: emp?.first_name, last_name: emp?.last_name, department: emp?.department }] };
      }
      if (upper.includes('GROUP BY APPROVAL_STATUS')) {
        const m = new Map<string, { approval_status: string; count: number; total_amount: number }>();
        for (const r of state.employee_reward_records) {
          const cur = m.get(r.approval_status) || { approval_status: r.approval_status, count: 0, total_amount: 0 };
          cur.count += 1;
          cur.total_amount += Number(r.reward_amount || 0);
          m.set(r.approval_status, cur);
        }
        return { rows: Array.from(m.values()) };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1')) {
        return { rows: state.employee_reward_records.filter((r) => r.employee_id === Number(params[0])) };
      }
      return { rows: state.employee_reward_records };
    }

    // Scheduled reports
    if (upper.startsWith('INSERT INTO SCHEDULED_REPORT_CONFIGS')) {
      const rec = {
        id: ++seq,
        schedule_name: params[0],
        report_type: params[1],
        frequency: params[2],
        format: params[3],
        recipients: JSON.parse(params[4]),
        department_scope: params[5],
        filter_json: JSON.parse(params[6]),
        is_active: true,
        created_by: params[7],
        created_at: new Date().toISOString(),
      };
      state.scheduled_report_configs.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE SCHEDULED_REPORT_CONFIGS SET LAST_RUN_AT')) {
      const c = state.scheduled_report_configs.find((x) => x.id === Number(params[0]));
      if (c) c.last_run_at = new Date().toISOString();
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE SCHEDULED_REPORT_CONFIGS')) {
      const c = state.scheduled_report_configs.find((x) => x.id === Number(params[5]));
      if (!c) return { rows: [] };
      c.schedule_name = params[0];
      c.frequency = params[1];
      c.format = params[2];
      c.recipients = JSON.parse(params[3]);
      c.is_active = params[4];
      return { rows: [c] };
    }
    if (upper.startsWith('DELETE FROM SCHEDULED_REPORT_CONFIGS')) {
      const id = Number(params[0]);
      const existed = state.scheduled_report_configs.some((c) => c.id === id);
      state.scheduled_report_configs = state.scheduled_report_configs.filter((c) => c.id !== id);
      return { rows: existed ? [{ id }] : [] };
    }
    if (upper.includes('FROM SCHEDULED_REPORT_CONFIGS')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.scheduled_report_configs.filter((c) => c.id === Number(params[0])) };
      }
      return { rows: state.scheduled_report_configs };
    }
    if (upper.startsWith('INSERT INTO SCHEDULED_REPORT_RUNS')) {
      const rec = {
        id: ++seq,
        schedule_id: params[0],
        trigger_type: 'manual',
        period_start: params[1],
        period_end: params[2],
        row_count: params[3],
        delivery_status: params[4],
        recipients_json: JSON.parse(params[5]),
        error_message: params[6],
        triggered_by: params[7],
        executed_at: new Date().toISOString(),
      };
      state.scheduled_report_runs.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM SCHEDULED_REPORT_RUNS')) {
      return {
        rows: state.scheduled_report_runs.map((r) => {
          const cfg = state.scheduled_report_configs.find((c) => c.id === r.schedule_id);
          return { ...r, schedule_name: cfg?.schedule_name || '', report_type: cfg?.report_type || '', frequency: cfg?.frequency || '', format: cfg?.format || 'xlsx' };
        }),
      };
    }

    // Employees / departments / operations / scoring policies
    if (upper.includes('FROM PERFORMANCE_EMPLOYEES')) {
      if (upper.includes('UPPER(TRIM(EMP_ID)) = UPPER(TRIM($1))')) {
        return { rows: state.performance_employees.filter((e) => e.emp_id.toUpperCase() === String(params[0]).toUpperCase()) };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.performance_employees.filter((e) => e.id === Number(params[0])) };
      }
      return { rows: state.performance_employees };
    }
    if (upper.includes('FROM DEPARTMENTS')) {
      return { rows: state.departments };
    }
    if (upper.includes('FROM MANUFACTURING_OPERATIONS')) {
      return { rows: state.manufacturing_operations };
    }
    if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) {
      return { rows: state.performance_scoring_policies };
    }

    return { rows: [] };
  };

  const client: DbClientLike = { query: execQuery as any, release: () => {} };
  return { query: execQuery as any, connect: async () => client };
}

async function apiCall(baseUrl: string, p: string, opts: { method?: string; token?: string; body?: any } = {}) {
  const res = await fetch(`${baseUrl}${p}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return { status: res.status, json: await res.json(), contentType };
  }
  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), contentType };
}

// ============================================================================
// TEST 1: SQL SCHEMA CONTRACT VALIDATOR & MIGRATION 007 ZERO-SEED GUARD
// ============================================================================
test('Phase 1 Contract: Zero fictional PG tables, zero silent 42P01/42703 suppression in dashboardRoutes, and zero-seed idempotent Migration 007', () => {
  const fictionalTables = [
    'employee_operation_work_logs',
    'production_orders',
    'product_operation_mappings',
    'production_order_operation_wip',
    'finished_product_assemblies',
    'employee_reward_nominations',
  ];

  const dashboardSrc = fs.readFileSync(path.resolve(process.cwd(), 'server', 'dashboardRoutes.ts'), 'utf8');
  const extSrc = fs.readFileSync(path.resolve(process.cwd(), 'server', 'operationsPhase1Extensions.ts'), 'utf8');

  for (const tbl of fictionalTables) {
    const regex = new RegExp(`\\b(?:FROM|JOIN|INTO|UPDATE)\\s+${tbl}\\b`, 'i');
    assert.equal(regex.test(dashboardSrc), false, `server/dashboardRoutes.ts must NOT query fictional table "${tbl}"`);
    assert.equal(regex.test(extSrc), false, `server/operationsPhase1Extensions.ts must NOT query fictional table "${tbl}"`);
  }

  // Ensure dashboardRoutes no longer silently swallows 42P01/42703 with safeQuery
  assert.equal(dashboardSrc.includes('function safeQuery'), false, 'dashboardRoutes must not define silent safeQuery helper');
  assert.ok(dashboardSrc.includes('function execDashboardQuery'), 'dashboardRoutes must propagate schema errors via execDashboardQuery');
  assert.ok(dashboardSrc.includes("code === '42P01' || code === '42703'"), 'dashboardRoutes must return explicit 500 on 42P01/42703');

  // Migration 007 exists, is strictly additive/idempotent, and inserts ZERO seed rows
  const m007 = NEXORA_MIGRATIONS.find((m) => m.version === '007_phase1_completion');
  assert.ok(m007, 'Migration 007_phase1_completion must exist in NEXORA_MIGRATIONS');
  const joined = m007.statements.join('\n').toUpperCase();
  assert.equal(joined.includes('INSERT INTO'), false, 'Migration 007 must contain ZERO INSERT INTO seed statements');
  for (const stmt of m007.statements) {
    assert.ok(
      /IF NOT EXISTS/i.test(stmt),
      `Every Migration 007 DDL statement must be idempotent (IF NOT EXISTS): ${stmt.slice(0, 80)}`
    );
  }
});

// ============================================================================
// TEST 2: PHASE 1 OPERATIONS EXTENSIONS END-TO-END INTEGRATION SUITE
// ============================================================================
test('Phase 1 Extensions: Shifts, BOM history, Assignments, QC Defect Master/Pareto/Hold/Uploads, WIP Adjust/Ageing/Traveler, Forecasting, Rewards, Self-Scorecard, Reports & Hardware API', async () => {
  const state = createPhase1MockState();
  const pool = createPhase1MockPool(state);
  setTestDbProvider(async () => pool);

  const users: Record<string, any> = {
    admin: { id: 1, email: 'admin@nexora.test', role: 'super_admin', roles: ['super_admin'], permissions: ['*'] },
    excel_only: {
      id: 2,
      email: 'pm@nexora.test',
      role: 'production_manager',
      roles: ['production_manager'],
      permissions: ['operations.view', 'operations.forecasts.view', 'reports.export.excel'],
    },
    self_emp: {
      id: 3,
      email: 'asha@nexora.test',
      role: 'user',
      roles: ['user'],
      department: 'Stitching',
      employee_id: 'EMP-0011',
      permissions: ['performance.view_self', 'dashboard.view'],
    },
  };
  const byId = new Map<number, any>(Object.values(users).map((u) => [u.id, u]));

  const origFind = store.findUserById.bind(store);
  const origEff = store.getUserEffectivePermissions.bind(store);
  const origRole = store.getRolePermissions.bind(store);
  const origActive = store.getUserActiveRoles.bind(store);
  const origRoleByCode = store.getRoleByCode.bind(store);
  (store as any).findUserById = (id: number) => byId.get(id) || origFind(id);
  (store as any).getUserEffectivePermissions = (u: any) => byId.get(u?.id)?.permissions || origEff(u);
  (store as any).getRolePermissions = (role: string) => Object.values(users).find((u) => u.role === role)?.permissions || origRole(role);
  (store as any).getUserActiveRoles = (u: any) => byId.get(u?.id)?.roles || origActive(u);
  (store as any).getRoleByCode = (role: string) => {
    const match = Object.values(users).find((u) => u.role === role);
    if (match) return { code: role, name: role, is_active: true, is_system: role === 'super_admin' };
    return origRoleByCode(role);
  };

  const authenticateToken = (req: any, res: Response, next: NextFunction) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const u = users[token];
    if (!u) return res.status(401).json({ success: false, message: 'Unauthorized' });
    req.user = { id: u.id, email: u.email, username: u.email, role: u.role };
    next();
  };

  const requirePermission = (perm: string) => (req: any, res: Response, next: NextFunction) => {
    const u = byId.get(req.user?.id);
    if (!u) return res.status(401).json({ success: false, message: 'Unauthorized' });
    if (u.permissions.includes('*') || u.permissions.includes(perm)) return next();
    return res.status(403).json({ success: false, message: `Forbidden: Missing [${perm}]` });
  };

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/operations-engine', createOperationsPerformanceRouter({ authenticateToken, requirePermission }));

  const server = http.createServer(app);
  const baseUrl = await new Promise<string>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });

  const uploadedFilesToCleanup: string[] = [];

  try {
    // 1. Shift Edit & Activate/Deactivate
    const shiftUpd = await apiCall(baseUrl, '/api/operations-engine/shifts/1', {
      method: 'PUT',
      token: 'admin',
      body: { name: 'Day Shift A Updated', gross_minutes: 510, break_minutes: 30, is_active: true },
    });
    assert.equal(shiftUpd.status, 200);
    assert.equal(shiftUpd.json.data.name, 'Day Shift A Updated');

    // 2. BOM Stage Edit (predecessor + parallel group) & BOM Revision History
    const bomUpd = await apiCall(baseUrl, '/api/operations-engine/structure/2', {
      method: 'PUT',
      token: 'admin',
      body: { predecessor_operation_id: 1, parallel_group: 'GRP-A', sequence_order: 2, change_reason: 'Parallelize seam line' },
    });
    assert.equal(bomUpd.status, 200);
    assert.equal(bomUpd.json.data.parallel_group, 'GRP-A');
    assert.equal(bomUpd.json.data.bom_version, 2);

    const bomHist = await apiCall(baseUrl, '/api/operations-engine/products/1/bom-history', { token: 'admin' });
    assert.equal(bomHist.status, 200);
    assert.equal(bomHist.json.data.length, 1);

    // 3. Assignment Edit, Cancel, Bulk Shift Assignment & Roster Calendar
    const asgnEdit = await apiCall(baseUrl, '/api/operations-engine/assignments/1', {
      method: 'PUT',
      token: 'admin',
      body: { workstation_code: 'WS-10', daily_target_qty: 130 },
    });
    assert.equal(asgnEdit.status, 200);
    assert.equal(asgnEdit.json.data.workstation_code, 'WS-10');

    const bulkAsgn = await apiCall(baseUrl, '/api/operations-engine/assignments/bulk', {
      method: 'POST',
      token: 'admin',
      body: { employee_ids: [11, 12], operation_id: 3, product_id: 1, production_order_id: 1, shift_id: 1, workstation_prefix: 'ASM' },
    });
    assert.equal(bulkAsgn.status, 201);
    assert.equal(bulkAsgn.json.data.created.length, 2);

    const rosterCal = await apiCall(baseUrl, '/api/operations-engine/assignments/roster-calendar', { token: 'admin' });
    assert.equal(rosterCal.status, 200);
    assert.ok(rosterCal.json.data.total_active_allocations >= 2);

    const completedCancelBlocked = await apiCall(baseUrl, '/api/operations-engine/assignments/2/cancel', {
      method: 'POST',
      token: 'admin',
      body: { reason: 'Already completed by bulk assign' },
    });
    assert.equal(completedCancelBlocked.status, 409);

    const activeBulkId = bulkAsgn.json.data.created[1].id;
    const asgnCancel = await apiCall(baseUrl, `/api/operations-engine/assignments/${activeBulkId}/cancel`, {
      method: 'POST',
      token: 'admin',
      body: { reason: 'Reassigned to assembly' },
    });
    assert.equal(asgnCancel.status, 200);
    assert.equal(asgnCancel.json.data.status, 'inactive');

    // 4. Defect Reason Master CRUD, Pareto, Batch QC Hold/Release, Secure Image Attachments
    const defCreate = await apiCall(baseUrl, '/api/operations-engine/quality/defect-reasons', {
      method: 'POST',
      token: 'admin',
      body: { reason_code: 'SEAM-01', reason_name: 'Loose Seam', category: 'Workmanship', severity: 'major' },
    });
    assert.equal(defCreate.status, 201);
    const defId = defCreate.json.data.id;

    const defUpd = await apiCall(baseUrl, `/api/operations-engine/quality/defect-reasons/${defId}`, {
      method: 'PUT',
      token: 'admin',
      body: { severity: 'critical' },
    });
    assert.equal(defUpd.status, 200);
    assert.equal(defUpd.json.data.severity, 'critical');

    const pareto = await apiCall(baseUrl, '/api/operations-engine/quality/pareto?days=30', { token: 'admin' });
    assert.equal(pareto.status, 200);
    assert.ok(pareto.json.data.pareto.length >= 1);

    const qcHold = await apiCall(baseUrl, '/api/operations-engine/quality-inspections/1/hold', {
      method: 'POST',
      token: 'admin',
      body: { hold_reason: 'Stitch density review' },
    });
    assert.equal(qcHold.status, 200);
    assert.equal(qcHold.json.data.qc_hold_status, 'on_hold');

    const qcRelease = await apiCall(baseUrl, '/api/operations-engine/quality-inspections/1/release', {
      method: 'POST',
      token: 'admin',
      body: { release_notes: 'Cleared after re-audit' },
    });
    assert.equal(qcRelease.status, 200);
    assert.equal(qcRelease.json.data.qc_hold_status, 'released');

    // Reject invalid MIME type (e.g. executable/script)
    const badUpload = await apiCall(baseUrl, '/api/operations-engine/quality-inspections/1/attachments', {
      method: 'POST',
      token: 'admin',
      body: { filename: 'evil.svg', mime_type: 'image/svg+xml', data_base64: Buffer.from('<svg/>').toString('base64') },
    });
    assert.equal(badUpload.status, 400);

    // Accept valid 1x1 PNG upload and serve authorized download
    const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const goodUpload = await apiCall(baseUrl, '/api/operations-engine/quality-inspections/1/attachments', {
      method: 'POST',
      token: 'admin',
      body: { filename: '../../defect.png', mime_type: 'image/png', data_base64: tinyPngBase64, caption: 'Seam photo' },
    });
    assert.equal(goodUpload.status, 201);
    const fileUid = goodUpload.json.data.file_uid;
    uploadedFilesToCleanup.push(path.resolve(process.cwd(), 'uploads', 'qc_evidence', `${fileUid}.png`));

    const dlGood = await apiCall(baseUrl, `/api/operations-engine/quality/attachments/${fileUid}`, { token: 'admin' });
    assert.equal(dlGood.status, 200);
    assert.equal(dlGood.contentType, 'image/png');

    // Path traversal / invalid fileUid rejected with 400
    const dlBad = await apiCall(baseUrl, '/api/operations-engine/quality/attachments/..%2F..%2Fetc%2Fpasswd', { token: 'admin' });
    assert.equal(dlBad.status, 400);

    // 5. WIP Manual Adjustment (rejects negative balance, accepts valid), WIP Ageing & Traveler
    const negWip = await apiCall(baseUrl, '/api/operations-engine/readiness/orders/1/wip-adjust', {
      method: 'POST',
      token: 'admin',
      body: { operation_id: 1, quantity_delta: -999, reason: 'Invalid over-deduction' },
    });
    assert.equal(negWip.status, 400);

    const posWip = await apiCall(baseUrl, '/api/operations-engine/readiness/orders/1/wip-adjust', {
      method: 'POST',
      token: 'admin',
      body: { operation_id: 1, quantity_delta: 5, reason: 'Physical cycle count reconciliation' },
    });
    assert.equal(posWip.status, 201);

    const aging = await apiCall(baseUrl, '/api/operations-engine/readiness/wip-aging', { token: 'admin' });
    assert.equal(aging.status, 200);
    assert.ok(aging.json.data.items.length >= 1);

    const traveler = await apiCall(baseUrl, '/api/operations-engine/readiness/orders/1/traveler', { token: 'admin' });
    assert.equal(traveler.status, 200);
    assert.equal(traveler.json.data.readiness.order_number, 'WO-2026-100');
    assert.equal(traveler.json.data.traveler_code, 'TRV-WO-2026-100');

    // 6. Calendar Settings & Holidays, What-If Simulator, Forecast Snapshot/History & Export RBAC
    const calSave = await apiCall(baseUrl, '/api/operations-engine/forecasting/calendar-settings', {
      method: 'PUT',
      token: 'admin',
      body: { setting_name: '5-Day Plant Schedule', working_days_per_week: 5, working_days_per_month: 22, default_shift_minutes: 480, planned_break_minutes: 30, approved_downtime_minutes: 15 },
    });
    assert.equal(calSave.status, 200);
    assert.equal(calSave.json.data.working_days_per_week, 5);

    const holSave = await apiCall(baseUrl, '/api/operations-engine/forecasting/holidays', {
      method: 'POST',
      token: 'admin',
      body: { holiday_date: '2026-12-25', name: 'Year End Shutdown', is_planned_shutdown: true },
    });
    assert.equal(holSave.status, 201);

    const simRes = await apiCall(baseUrl, '/api/operations-engine/forecasting/simulate', {
      method: 'POST',
      token: 'admin',
      body: { production_order_id: 1, staffing_overrides: { '3': 2 }, working_days_per_week: 5, working_days_per_month: 22 },
    });
    assert.equal(simRes.status, 200);
    assert.equal(simRes.json.data.is_simulation, true);

    const snapRes = await apiCall(baseUrl, '/api/operations-engine/forecasting/snapshot', {
      method: 'POST',
      token: 'admin',
      body: { production_order_id: 1 },
    });
    assert.equal(snapRes.status, 201);

    const fcHist = await apiCall(baseUrl, '/api/operations-engine/forecasting/history?production_order_id=1', { token: 'admin' });
    assert.equal(fcHist.status, 200);
    assert.equal(fcHist.json.data.length, 1);

    // Forecast export RBAC: excel_only allowed XLSX, denied PDF
    const fcXlsx = await apiCall(baseUrl, '/api/operations-engine/forecasting/export?format=xlsx&production_order_id=1', { token: 'excel_only' });
    assert.equal(fcXlsx.status, 200);
    assert.ok(fcXlsx.contentType.includes('spreadsheetml'));

    const fcPdfDenied = await apiCall(baseUrl, '/api/operations-engine/forecasting/export?format=pdf&production_order_id=1', { token: 'excel_only' });
    assert.equal(fcPdfDenied.status, 403);

    const fcPdfOk = await apiCall(baseUrl, '/api/operations-engine/forecasting/export?format=pdf&production_order_id=1', { token: 'admin' });
    assert.equal(fcPdfOk.status, 200);
    assert.ok(fcPdfOk.contentType.includes('application/pdf'));

    // 7. Reward Rule Edit, Disbursement Approval Guard, Payout Summary & Certificate
    const ruleEdit = await apiCall(baseUrl, '/api/operations-engine/rewards/rules/1', {
      method: 'PUT',
      token: 'admin',
      body: { reward_amount: 2000, is_active: true },
    });
    assert.equal(ruleEdit.status, 200);
    assert.equal(ruleEdit.json.data.reward_amount, 2000);

    // Reject disbursement of pending_approval reward (id=1)
    const badDisb = await apiCall(baseUrl, '/api/operations-engine/rewards/1/disburse', {
      method: 'POST',
      token: 'admin',
      body: { payout_reference: 'PAY-BAD' },
    });
    assert.equal(badDisb.status, 400);

    // Allow disbursement of approved reward (id=2)
    const okDisb = await apiCall(baseUrl, '/api/operations-engine/rewards/2/disburse', {
      method: 'POST',
      token: 'admin',
      body: { payout_reference: 'PAY-2026-88', payout_notes: 'Payroll batch #4' },
    });
    assert.equal(okDisb.status, 200);
    assert.equal(okDisb.json.data.approval_status, 'disbursed');

    const payoutSum = await apiCall(baseUrl, '/api/operations-engine/rewards/payout-summary', { token: 'admin' });
    assert.equal(payoutSum.status, 200);
    const disbursedRow = (payoutSum.json.data.by_status || []).find((r: any) => r.approval_status === 'disbursed');
    assert.ok(disbursedRow && Number(disbursedRow.total_amount) >= 3000);

    const cert = await apiCall(baseUrl, '/api/operations-engine/rewards/2/certificate', { token: 'admin' });
    assert.equal(cert.status, 200);
    assert.equal(cert.json.data.award_code, 'RWD-002');

    // 8. Employee Self-Service Scorecard strict self-isolation
    const otherEmpDenied = await apiCall(baseUrl, '/api/operations-engine/performance/self-scorecard?employee_id=12', { token: 'self_emp' });
    assert.equal(otherEmpDenied.status, 403);

    const ownCard = await apiCall(baseUrl, '/api/operations-engine/performance/self-scorecard', { token: 'self_emp' });
    assert.equal(ownCard.status, 200);
    assert.equal(ownCard.json.data.employee.emp_id, 'EMP-0011');

    // 9. Production Summary Report & Scheduled Reports (honest skipped_no_smtp)
    const prodRep = await apiCall(baseUrl, '/api/operations-engine/reports/production-summary?period=monthly', { token: 'admin' });
    assert.equal(prodRep.status, 200);
    assert.ok(prodRep.json.data.quality_summary.submitted_qty >= 100);

    const schedCreate = await apiCall(baseUrl, '/api/operations-engine/reports/schedules', {
      method: 'POST',
      token: 'admin',
      body: { schedule_name: 'Weekly Ops Digest', report_type: 'performance', frequency: 'weekly', format: 'xlsx', recipients: ['ops@nexora.test'] },
    });
    assert.equal(schedCreate.status, 201);
    const schedId = schedCreate.json.data.id;

    // Run without SMTP configured -> must honestly log skipped_no_smtp (never fake emailed)
    const prevSmtpHost = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    const runRes = await apiCall(baseUrl, `/api/operations-engine/reports/schedules/${schedId}/run`, {
      method: 'POST',
      token: 'admin',
    });
    if (prevSmtpHost !== undefined) process.env.SMTP_HOST = prevSmtpHost;
    assert.equal(runRes.status, 201);
    assert.equal(runRes.json.data.delivery_status, 'skipped_no_smtp');

    const runsList = await apiCall(baseUrl, '/api/operations-engine/reports/schedules/runs', { token: 'admin' });
    assert.equal(runsList.status, 200);
    assert.equal(runsList.json.data.length, 1);

    // 10. Hardware Event API remains active & enforces validation (hardware deployment deferred, API intact)
    const hwBad = await apiCall(baseUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      token: 'admin',
      body: {},
    });
    assert.ok([400, 401, 403].includes(hwBad.status), `Hardware event endpoint must actively validate payloads (got ${hwBad.status})`);
  } finally {
    setTestDbProvider(null);
    (store as any).findUserById = origFind;
    (store as any).getUserEffectivePermissions = origEff;
    (store as any).getRolePermissions = origRole;
    (store as any).getUserActiveRoles = origActive;
    (store as any).getRoleByCode = origRoleByCode;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const f of uploadedFilesToCleanup) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
  }
});
