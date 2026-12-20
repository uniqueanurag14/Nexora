/**
 * NEXORA ERP — Comprehensive Automated Verification Suite:
 * Shifts & Working Time, Employee Operation Assignments, Mid-Shift Transfers,
 * Hardware Mappings & Exception Resolution (Software-Only Simulator),
 * Downtime Tracking, Quality Inspection Workflow & Overtime Management (Section 13).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DISABLE_PG_FOR_TESTS = 'true';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express, { Response, NextFunction } from 'express';
import { setTestDbProvider, DbPoolHandle, DbClientLike } from '../server/db';
import { createOperationsPerformanceRouter } from '../server/operationsPerformanceRoutes';
import { NEXORA_MIGRATIONS } from '../server/migrations/migrations';
import { store } from '../server/store';
import {
  calculateShiftDurationMinutes,
  computeNonOverlappingDowntimeMinutes,
  splitOvertimeBoundaryMinutes,
  calculateOvertimePerformanceSummary,
  calculateQualityMetrics,
} from '../server/services/manufacturingEngine';

interface WorkforceMockState {
  departments: any[];
  performance_employees: any[];
  manufacturing_operations: any[];
  operation_standard_history: any[];
  manufacturing_shifts: any[];
  employee_shift_assignments: any[];
  products: any[];
  work_orders: any[];
  employee_operation_assignments: any[];
  employee_assignment_history: any[];
  hardware_device_mappings: any[];
  hardware_production_events: any[];
  hardware_exception_resolution_history: any[];
  production_downtime_logs: any[];
  operation_quality_inspections: any[];
  production_assembly_records: any[];
  wip_quantity_transactions: any[];
  overtime_policies: any[];
  employee_overtime_records: any[];
  overtime_audit_history: any[];
  performance_scoring_policies: any[];
  manufacturing_holidays: any[];
  manufacturing_audit_logs: any[];
}

function createWorkforceMockState(): WorkforceMockState {
  return {
    departments: [
      { id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' },
      { id: 2, code: 'PACK', name: 'Packing', is_active: true, status: 'active' },
    ],
    performance_employees: [
      {
        id: 11,
        emp_id: 'EMP-0011',
        first_name: 'Asha',
        last_name: 'Stitcher',
        employee_type: 'Permanent',
        department_id: 1,
        department: 'Stitching',
        designation: 'Tailor',
        hardware_id: 'HW-11',
        is_active: true,
      },
      {
        id: 12,
        emp_id: 'EMP-0012',
        first_name: 'Ravi',
        last_name: 'Operator',
        employee_type: 'Contract',
        department_id: 1,
        department: 'Stitching',
        designation: 'Operator',
        hardware_id: 'HW-12',
        is_active: true,
      },
      {
        id: 13,
        emp_id: 'EMP-0013',
        first_name: 'Nadia',
        last_name: 'Inactive',
        employee_type: 'Permanent',
        department_id: 1,
        department: 'Stitching',
        designation: 'Helper',
        hardware_id: 'HW-13',
        is_active: false,
      },
    ],
    manufacturing_operations: [
      { id: 1, operation_code: 'OP-CUT', name: 'Fabric Cutting', department_id: 1, uom: 'Piece', standard_time_minutes: 4, status: 'active' },
      { id: 2, operation_code: 'OP-STITCH', name: 'Body Stitching', department_id: 1, uom: 'Piece', standard_time_minutes: 6, status: 'active' },
      { id: 3, operation_code: 'OP-INACTIVE', name: 'Retired Op', department_id: 1, uom: 'Piece', standard_time_minutes: 5, status: 'inactive' },
    ],
    operation_standard_history: [],
    manufacturing_shifts: [
      {
        id: 1,
        shift_code: 'DAY-A',
        name: 'Day Shift A',
        description: 'Standard morning shift',
        start_time: '08:00',
        end_time: '16:30',
        gross_minutes: 510,
        break_minutes: 30,
        available_productive_minutes: 480,
        is_overnight: false,
        working_days: [1, 2, 3, 4, 5, 6],
        breaks: [{ name: 'Lunch', duration_minutes: 30, is_paid: false }],
        is_active: true,
      },
    ],
    employee_shift_assignments: [],
    products: [{ id: 1, product_code: 'PRD-BEAR', sku: 'TOY-BEAR', name: 'Plush Teddy Bear', status: 'active' }],
    work_orders: [{ id: 1, wo_number: 'WO-2026-100', product_id: 1, planned_quantity: 200, completed_quantity: 20, status: 'in_progress' }],
    employee_operation_assignments: [],
    employee_assignment_history: [],
    hardware_device_mappings: [
      { id: 1, hardware_id: 'HW-11', device_label: 'Station 11 Counter', employee_id: 11, workstation: 'WS-11', is_active: true, notes: '' },
      { id: 2, hardware_id: 'HW-OFF', device_label: 'Deactivated Bench', employee_id: 12, workstation: 'WS-12', is_active: false, notes: 'Under repair' },
    ],
    hardware_production_events: [],
    hardware_exception_resolution_history: [],
    production_downtime_logs: [],
    operation_quality_inspections: [],
    production_assembly_records: [
      {
        id: 50,
        assembly_code: 'ASM-00050',
        production_order_id: 1,
        product_id: 1,
        assembled_qty: 25,
        final_approved_qty: 0,
        final_rejected_qty: 0,
        rework_required_qty: 0,
        status: 'awaiting_final_qc',
        assembled_at: '2026-11-26T09:00:00.000Z',
      },
    ],
    wip_quantity_transactions: [],
    overtime_policies: [],
    employee_overtime_records: [],
    overtime_audit_history: [],
    performance_scoring_policies: [],
    manufacturing_holidays: [],
    manufacturing_audit_logs: [],
  };
}

function createWorkforceMockPool(state: WorkforceMockState): DbPoolHandle {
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

    // Auto-code generator
    if (upper.startsWith('SELECT COALESCE(MAX(NULLIF(REGEXP_REPLACE(')) {
      return { rows: [{ max_num: ++seq }] };
    }

    // Audit logs
    if (upper.startsWith('INSERT INTO MANUFACTURING_AUDIT_LOGS')) {
      const rec = {
        id: ++seq,
        actor_id: params[0],
        actor_email: params[1],
        actor_role: params[2],
        entity_type: params[3],
        entity_id: String(params[4]),
        action: params[5],
        before_values: params[6],
        after_values: params[7],
        reason: params[8],
        created_at: new Date().toISOString(),
      };
      state.manufacturing_audit_logs.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM MANUFACTURING_AUDIT_LOGS')) {
      if (upper.includes("ENTITY_TYPE = 'QUALITYINSPECTION'")) {
        return {
          rows: state.manufacturing_audit_logs.filter(
            (l) => l.entity_type === 'QualityInspection' && (l.entity_id === String(params[0]) || l.entity_id === String(params[1]))
          ),
        };
      }
      return { rows: state.manufacturing_audit_logs };
    }

    // -----------------------------------------------------------------------
    // SHIFTS & EMPLOYEE SHIFT ASSIGNMENTS
    // -----------------------------------------------------------------------
    if (upper.startsWith('INSERT INTO MANUFACTURING_SHIFTS')) {
      const rec = {
        id: ++seq,
        shift_code: params[0],
        name: params[1],
        description: params[2] ?? '',
        start_time: params[3],
        end_time: params[4],
        gross_minutes: params[5],
        break_minutes: params[6],
        available_productive_minutes: params[7],
        working_days: params[8],
        is_overnight: Boolean(params[9]),
        breaks: typeof params[10] === 'string' ? JSON.parse(params[10]) : params[10] || [],
        effective_from: params[11] ?? null,
        effective_to: params[12] ?? null,
        is_active: true,
      };
      state.manufacturing_shifts.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE MANUFACTURING_SHIFTS')) {
      const id = Number(params[params.length - 1]);
      const sh = state.manufacturing_shifts.find((s) => s.id === id);
      if (!sh) return { rows: [] };
      sh.name = params[0];
      sh.start_time = params[1];
      sh.end_time = params[2];
      sh.gross_minutes = params[3];
      sh.break_minutes = params[4];
      sh.available_productive_minutes = params[5];
      sh.working_days = params[6];
      sh.is_active = params[7];
      return { rows: [sh] };
    }
    if (upper.includes('FROM MANUFACTURING_SHIFTS') && !upper.includes('FROM EMPLOYEE_SHIFT_ASSIGNMENTS')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.manufacturing_shifts.filter((s) => s.id === Number(params[0])) };
      }
      return { rows: state.manufacturing_shifts };
    }

    if (upper.startsWith('INSERT INTO EMPLOYEE_SHIFT_ASSIGNMENTS')) {
      const rec = {
        id: ++seq,
        employee_id: Number(params[0]),
        shift_id: Number(params[1]),
        effective_from: params[2],
        effective_to: params[3] || null,
        is_active: true,
        assigned_by: params[4],
        notes: params[5] || '',
        created_at: new Date().toISOString(),
      };
      state.employee_shift_assignments.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_SHIFT_ASSIGNMENTS')) {
      const id = Number(params[0]);
      const rec = state.employee_shift_assignments.find((x) => x.id === id);
      if (!rec) return { rows: [] };
      rec.is_active = false;
      rec.effective_to = rec.effective_to || new Date().toISOString().slice(0, 10);
      return { rows: [rec] };
    }
    if (upper.includes('FROM EMPLOYEE_SHIFT_ASSIGNMENTS')) {
      if (upper.includes('COUNT(DISTINCT EMPLOYEE_ID)')) {
        const uniq = new Set(state.employee_shift_assignments.filter((a) => a.is_active).map((a) => a.employee_id));
        return { rows: [{ cnt: uniq.size }] };
      }
      if (upper.includes('WHERE ESA.EMPLOYEE_ID = $1') && upper.includes('ESA.IS_ACTIVE = TRUE')) {
        const empId = Number(params[0]);
        const effFrom = String(params[1]);
        const effTo = params[2] ? String(params[2]) : '9999-12-31';
        const matches = state.employee_shift_assignments
          .filter((a) => a.employee_id === empId && a.is_active && a.effective_from <= effTo && (a.effective_to || '9999-12-31') >= effFrom)
          .map((a) => {
            const sh = state.manufacturing_shifts.find((s) => s.id === a.shift_id);
            return { ...a, shift_name: sh?.name || '' };
          });
        return { rows: matches };
      }
      if (upper.includes('WHERE ESA.SHIFT_ID = $1')) {
        const sid = Number(params[0]);
        return {
          rows: state.employee_shift_assignments
            .filter((a) => a.shift_id === sid)
            .map((a) => {
              const emp = state.performance_employees.find((e) => e.id === a.employee_id);
              const sh = state.manufacturing_shifts.find((s) => s.id === a.shift_id);
              return {
                ...a,
                emp_id: emp?.emp_id,
                first_name: emp?.first_name,
                last_name: emp?.last_name,
                shift_name: sh?.name,
              };
            }),
        };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.employee_shift_assignments.filter((a) => a.id === Number(params[0])) };
      }
      return { rows: state.employee_shift_assignments };
    }

    // -----------------------------------------------------------------------
    // ASSIGNMENTS & ASSIGNMENT HISTORY
    // -----------------------------------------------------------------------
    if (upper.startsWith('INSERT INTO EMPLOYEE_ASSIGNMENT_HISTORY')) {
      const action = upper.includes("'TRANSFERRED'")
        ? 'transferred'
        : upper.includes("'CREATED'")
        ? 'created'
        : upper.includes("'CANCELLED'")
        ? 'cancelled'
        : 'updated';
      const rec = {
        id: ++seq,
        assignment_id: Number(params[0]),
        previous_assignment_id: action === 'transferred' ? Number(params[1]) : null,
        employee_id: action === 'transferred' ? Number(params[2]) : Number(params[1]),
        action,
        reason: action === 'transferred' ? params[3] : params[2],
        created_at: new Date().toISOString(),
      };
      state.employee_assignment_history.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM EMPLOYEE_ASSIGNMENT_HISTORY')) {
      const id = Number(params[0]);
      return {
        rows: state.employee_assignment_history.filter((h) => h.assignment_id === id || h.previous_assignment_id === id),
      };
    }

    if (upper.startsWith('INSERT INTO EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      const isTransferInsert = upper.includes('NULL, $15');
      const rec: any = {
        id: ++seq,
        assignment_code: params[0],
        employee_id: Number(params[1]),
        emp_id: params[2],
        department_id: params[3] ? Number(params[3]) : null,
        product_id: params[4] ? Number(params[4]) : null,
        operation_id: Number(params[5]),
        standard_time_version_id: params[6] ? Number(params[6]) : null,
        hardware_id: params[7],
        production_order_id: params[8] ? Number(params[8]) : null,
        workstation: params[9] || '',
        shift_id: params[10] ? Number(params[10]) : null,
        shift_name: params[11] || '',
        supervisor_name: params[12] || '',
        start_at: params[13],
        end_at: isTransferInsert ? null : params[14] || null,
        daily_target: isTransferInsert ? params[14] : params[15],
        status: 'active',
        notes: isTransferInsert ? params[15] : params[16],
        assigned_by: isTransferInsert ? params[16] : params[17],
        priority: isTransferInsert ? (params[17] || 'medium') : (params[18] || 'medium'),
        assignment_date: isTransferInsert ? (params[18] || null) : (params[19] || null),
      };
      state.employee_operation_assignments.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      if (upper.includes("SET STATUS = 'TRANSFERRED'") && upper.includes('WHERE ID = $2')) {
        const id = Number(params[1]);
        const a = state.employee_operation_assignments.find((x) => x.id === id);
        if (a) {
          a.status = 'transferred';
          a.end_at = params[0];
        }
        return { rows: a ? [a] : [] };
      }
      if (upper.includes("SET STATUS = 'TRANSFERRED'") && upper.includes('WHERE EMPLOYEE_ID = $2')) {
        const empId = Number(params[1]);
        const updated: any[] = [];
        for (const a of state.employee_operation_assignments) {
          if (a.employee_id === empId && a.status === 'active' && !a.end_at) {
            a.status = 'transferred';
            a.end_at = params[0];
            updated.push(a);
          }
        }
        return { rows: updated };
      }
      if (upper.includes('SET OPERATION_ID = $1, PRODUCT_ID = $2')) {
        const id = Number(params[14]);
        const a = state.employee_operation_assignments.find((x) => x.id === id);
        if (a) {
          a.operation_id = Number(params[0]);
          a.product_id = params[1] ? Number(params[1]) : null;
          a.production_order_id = params[2] ? Number(params[2]) : null;
          a.shift_id = params[3] ? Number(params[3]) : null;
          a.shift_name = params[4] || '';
          a.workstation = params[5] || '';
          a.daily_target = params[6];
          a.supervisor_name = params[7] || '';
          a.hardware_id = params[8] || '';
          a.start_at = params[9];
          a.end_at = params[10] || null;
          a.notes = params[11] || '';
          a.priority = params[12] || 'medium';
          a.assignment_date = params[13] || null;
        }
        return { rows: a ? [a] : [] };
      }
      if (upper.includes('SET STATUS = $1, END_AT = COALESCE')) {
        const id = Number(params[2]);
        const a = state.employee_operation_assignments.find((x) => x.id === id);
        if (a) {
          a.status = params[0];
          a.end_at = a.end_at || new Date().toISOString();
          a.notes = [a.notes, `Closed: ${params[1]}`].filter(Boolean).join(' | ');
        }
        return { rows: a ? [a] : [] };
      }
      if (upper.includes('SET STATUS = $1, END_AT =')) {
        const id = Number(params[3]);
        const a = state.employee_operation_assignments.find((x) => x.id === id);
        if (a) {
          a.status = params[0];
          a.end_at = params[1];
          a.notes = params[2];
        }
        return { rows: a ? [a] : [] };
      }
      return { rows: [] };
    }
    if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      if (upper.includes('A.START_AT <= $2::TIMESTAMPTZ') && upper.includes('A.EMPLOYEE_ID = $1')) {
        const empId = Number(params[0]);
        const ts = new Date(params[1]).getTime();
        const rows = state.employee_operation_assignments
          .filter((a) => {
            if (a.employee_id !== empId) return false;
            if (!['active', 'transferred', 'completed'].includes(a.status)) return false;
            const s = new Date(a.start_at).getTime();
            const e = a.end_at ? new Date(a.end_at).getTime() : Infinity;
            return s <= ts && ts < e;
          })
          .map((a) => {
            const op = state.manufacturing_operations.find((o) => o.id === a.operation_id);
            return { ...a, op_standard_time: op?.standard_time_minutes || 4, op_status: op?.status || 'active' };
          });
        return { rows };
      }
      if (upper.includes("WHERE EMPLOYEE_ID = $1 AND ID <> $2 AND STATUS = 'ACTIVE'")) {
        const empId = Number(params[0]);
        const excludeId = Number(params[1]);
        const transferTs = new Date(params[2]).getTime();
        return {
          rows: state.employee_operation_assignments.filter((a) => {
            if (a.employee_id !== empId || a.id === excludeId || a.status !== 'active') return false;
            const ae = a.end_at ? new Date(a.end_at).getTime() : Infinity;
            return ae > transferTs;
          }),
        };
      }
      if (upper.includes("WHERE EMPLOYEE_ID = $1 AND STATUS = 'ACTIVE' AND END_AT IS NULL")) {
        return {
          rows: state.employee_operation_assignments.filter((a) => a.employee_id === Number(params[0]) && a.status === 'active' && !a.end_at),
        };
      }
      if (upper.includes("WHERE EMPLOYEE_ID = $1 AND STATUS = 'ACTIVE'") && upper.includes('COALESCE($3::TIMESTAMPTZ')) {
        const empId = Number(params[0]);
        const st = new Date(params[1]).getTime();
        const en = params[2] ? new Date(params[2]).getTime() : Infinity;
        return {
          rows: state.employee_operation_assignments.filter((a) => {
            if (a.employee_id !== empId || a.status !== 'active') return false;
            const as = new Date(a.start_at).getTime();
            const ae = a.end_at ? new Date(a.end_at).getTime() : Infinity;
            return as < en && ae > st;
          }),
        };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1') && upper.includes('END_AT IS NOT NULL') && upper.includes('END_AT <= $2::TIMESTAMPTZ')) {
        const empId = Number(params[0]);
        const ts = new Date(params[1]).getTime();
        return {
          rows: state.employee_operation_assignments.filter(
            (a) => a.employee_id === empId && a.end_at && new Date(a.end_at).getTime() <= ts
          ),
        };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.employee_operation_assignments.filter((a) => a.id === Number(params[0])) };
      }
      return { rows: state.employee_operation_assignments };
    }

    // -----------------------------------------------------------------------
    // HARDWARE DEVICE MAPPINGS, EVENTS & EXCEPTION HISTORY
    // -----------------------------------------------------------------------
    if (upper.startsWith('INSERT INTO HARDWARE_DEVICE_MAPPINGS')) {
      if (upper.includes('ON CONFLICT (HARDWARE_ID)')) {
        const hw = String(params[0]).trim().toUpperCase();
        const existing = state.hardware_device_mappings.find((m) => m.hardware_id.toUpperCase() === hw);
        if (existing) {
          existing.employee_id = params[1];
          existing.operation_id = params[2];
          if (params[3]) existing.workstation = params[3];
          existing.product_id = params[4];
          existing.production_order_id = params[5];
          existing.is_active = true;
          existing.updated_by = params[7];
          return { rows: [existing] };
        }
        const rec = {
          id: ++seq,
          hardware_id: hw,
          device_label: '',
          employee_id: params[1],
          operation_id: params[2],
          workstation: params[3] || '',
          product_id: params[4],
          production_order_id: params[5],
          is_active: true,
          notes: params[6] || '',
          updated_by: params[7],
        };
        state.hardware_device_mappings.push(rec);
        return { rows: [rec] };
      }
      const rec = {
        id: ++seq,
        hardware_id: params[0],
        device_label: params[1],
        employee_id: params[2],
        operation_id: params[3],
        product_id: params[4],
        production_order_id: params[5],
        workstation: params[6],
        is_active: params[7],
        notes: params[8],
        updated_by: params[9],
      };
      state.hardware_device_mappings.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE HARDWARE_DEVICE_MAPPINGS')) {
      const id = Number(params[params.length - 1]);
      const rec = state.hardware_device_mappings.find((m) => m.id === id);
      if (!rec) return { rows: [] };
      rec.device_label = params[0];
      rec.employee_id = params[1];
      rec.operation_id = params[2];
      rec.product_id = params[3];
      rec.production_order_id = params[4];
      rec.workstation = params[5];
      rec.is_active = params[6];
      rec.notes = params[7];
      rec.updated_by = params[8];
      return { rows: [rec] };
    }
    if (upper.includes('FROM HARDWARE_DEVICE_MAPPINGS')) {
      if (upper.includes('WHERE UPPER(TRIM(HARDWARE_ID)) = $1')) {
        const hw = String(params[0]).trim().toUpperCase();
        return { rows: state.hardware_device_mappings.filter((m) => m.hardware_id.toUpperCase() === hw) };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1 AND IS_ACTIVE = TRUE AND ID <> $2')) {
        return {
          rows: state.hardware_device_mappings.filter(
            (m) => m.employee_id === Number(params[0]) && m.is_active && m.id !== Number(params[1])
          ),
        };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1 AND IS_ACTIVE = TRUE')) {
        return {
          rows: state.hardware_device_mappings.filter((m) => m.employee_id === Number(params[0]) && m.is_active),
        };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.hardware_device_mappings.filter((m) => m.id === Number(params[0])) };
      }
      return { rows: state.hardware_device_mappings };
    }

    if (upper.startsWith('INSERT INTO HARDWARE_EXCEPTION_RESOLUTION_HISTORY')) {
      const action = upper.includes("'RETRIED'")
        ? 'retried'
        : upper.includes("'DISCARDED'")
        ? 'discarded'
        : upper.includes("'RESOLVED_ACCEPTED'")
        ? 'resolved_accepted'
        : params[2];
      const hasLiteralAction = upper.includes("'RETRIED'") || upper.includes("'DISCARDED'") || upper.includes("'RESOLVED_ACCEPTED'");
      const rec = {
        id: ++seq,
        event_id: Number(params[0]),
        event_uid: params[1],
        action,
        previous_status: hasLiteralAction ? params[2] : params[3],
        new_status: upper.includes("'DISCARDED'") ? 'resolved_discarded' : 'resolved_accepted',
        resolution_notes: hasLiteralAction ? params[3] : params[5],
        before_snapshot: hasLiteralAction ? params[4] : null,
        after_snapshot: hasLiteralAction ? params[5] : null,
        resolved_by: hasLiteralAction ? params[6] : params[7],
        created_at: new Date().toISOString(),
      };
      state.hardware_exception_resolution_history.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM HARDWARE_EXCEPTION_RESOLUTION_HISTORY')) {
      return {
        rows: state.hardware_exception_resolution_history.filter((h) => h.event_id === Number(params[0])),
      };
    }

    if (upper.startsWith('INSERT INTO HARDWARE_PRODUCTION_EVENTS')) {
      let rec: any;
      if (upper.includes("'EXCEPTION_INVALID_TIMESTAMP'")) {
        rec = {
          id: ++seq,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          quantity: Number(params[3] || 1),
          event_timestamp: new Date().toISOString(),
          source: params[4],
          processing_status: 'exception_invalid_timestamp',
          exception_reason: params[5],
          raw_payload: params[6],
        };
      } else if (upper.includes("'EXCEPTION_INVALID_OPERATION'")) {
        rec = {
          id: ++seq,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          emp_id: params[4],
          department_id: params[5],
          operation_id: params[6],
          quantity: Number(params[7] || 1),
          event_timestamp: params[8],
          source: params[9],
          processing_status: 'exception_invalid_operation',
          exception_reason: params[10],
          raw_payload: params[11],
        };
      } else if (upper.includes("'INACTIVE_HARDWARE'")) {
        rec = {
          id: ++seq,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          workstation: params[4],
          quantity: Number(params[5] || 1),
          event_timestamp: params[6],
          source: params[7],
          processing_status: 'inactive_hardware',
          exception_reason: params[8],
          raw_payload: params[9],
        };
      } else if (upper.includes("'INVALID_HARDWARE'")) {
        rec = {
          id: ++seq,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          quantity: Number(params[3] || 1),
          event_timestamp: params[4],
          source: params[5],
          processing_status: 'invalid_hardware',
          exception_reason: params[6],
          raw_payload: params[7],
        };
      } else if (upper.includes("'REJECTED_INACTIVE'") || upper.includes("'DUPLICATE_DEBOUNCE'")) {
        rec = {
          id: ++seq,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          emp_id: params[4],
          department_id: params[5],
          quantity: Number(params[6] || 1),
          event_timestamp: params[7],
          source: params[8],
          processing_status: upper.includes("'REJECTED_INACTIVE'") ? 'rejected_inactive' : 'duplicate_debounce',
          exception_reason: params[9],
          raw_payload: params[10],
        };
      } else if (upper.includes("'ACCEPTED'")) {
        rec = {
          id: ++seq,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          emp_id: params[4],
          department_id: params[5],
          product_id: params[6],
          operation_id: params[7],
          production_order_id: params[8],
          assignment_id: params[9],
          workstation: params[10],
          shift_id: params[11],
          overtime_record_id: params[12] ?? null,
          quantity: Number(params[13] || 1),
          standard_time_snapshot_minutes: Number(params[14] || 0),
          event_timestamp: params[15],
          source: params[16],
          processing_status: 'accepted',
          raw_payload: params[17],
        };
      } else {
        rec = {
          id: ++seq,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          emp_id: params[4],
          department_id: params[5],
          workstation: params[6],
          quantity: Number(params[7] || 1),
          event_timestamp: params[8],
          processing_status: params[9],
          source: params[10],
          exception_reason: params[11],
          raw_payload: params[12],
        };
      }
      state.hardware_production_events.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE HARDWARE_PRODUCTION_EVENTS')) {
      const id = Number(params[params.length - 1]);
      const ev = state.hardware_production_events.find((x) => x.id === id);
      if (!ev) return { rows: [] };
      if (upper.includes("PROCESSING_STATUS = 'RESOLVED_DISCARDED'")) {
        ev.processing_status = 'resolved_discarded';
        ev.resolved_by = params[0];
        ev.resolution_notes = params[1];
      } else if (upper.includes("PROCESSING_STATUS = 'RESOLVED_ACCEPTED'") && upper.includes('ASSIGNMENT_ID = $7')) {
        ev.employee_id = params[0];
        ev.emp_id = params[1];
        ev.department_id = params[2];
        ev.product_id = params[3];
        ev.operation_id = params[4];
        ev.production_order_id = params[5] ?? ev.production_order_id;
        ev.assignment_id = params[6];
        ev.shift_id = params[7];
        ev.workstation = params[8] || ev.workstation;
        ev.standard_time_snapshot_minutes = params[9];
        ev.processing_status = 'resolved_accepted';
        ev.resolved_by = params[10];
      } else if (upper.includes("PROCESSING_STATUS = 'RESOLVED_ACCEPTED'")) {
        ev.employee_id = params[0];
        ev.emp_id = params[1];
        ev.department_id = params[2];
        ev.product_id = params[3];
        ev.operation_id = params[4];
        ev.production_order_id = params[5] ?? ev.production_order_id;
        ev.workstation = params[6] || ev.workstation;
        ev.standard_time_snapshot_minutes = params[7];
        ev.processing_status = 'resolved_accepted';
        ev.resolved_by = params[8];
        ev.resolution_notes = params[9];
      }
      return { rows: [ev] };
    }
    if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS')) {
      if (upper.includes('IDEMPOTENCY_KEY = $2') || upper.includes('WHERE EVENT_UID = $1')) {
        return {
          rows: state.hardware_production_events.filter(
            (e) => e.event_uid === String(params[0]) || (params[1] && e.idempotency_key === String(params[1]))
          ),
        };
      }
      if (upper.includes('ABS(EXTRACT(EPOCH')) {
        return { rows: [] };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.hardware_production_events.filter((e) => e.id === Number(params[0])) };
      }
      if (upper.includes('COUNT(*)::INT AS CNT')) {
        const excStatuses = new Set([
          'exception_unassigned',
          'exception_ambiguous',
          'exception_expired_assignment',
          'exception_invalid_operation',
          'exception_invalid_timestamp',
          'exception_missing_reference',
          'exception_validation_error',
          'invalid_hardware',
          'inactive_hardware',
          'rejected_inactive',
          'invalid_operation',
          'invalid_timestamp',
          'missing_production_ref',
        ]);
        return { rows: [{ cnt: state.hardware_production_events.filter((e) => excStatuses.has(e.processing_status)).length }] };
      }
      if (upper.includes("PROCESSING_STATUS IN ('ACCEPTED', 'RESOLVED_ACCEPTED')")) {
        const startMs = params[0] ? new Date(params[0]).getTime() : -Infinity;
        const endMs = params[1] ? new Date(params[1]).getTime() : Infinity;
        return {
          rows: state.hardware_production_events
            .filter((e) => {
              if (!['accepted', 'resolved_accepted'].includes(e.processing_status)) return false;
              const ts = new Date(e.event_timestamp).getTime();
              if (Number.isFinite(startMs) && ts < startMs) return false;
              if (Number.isFinite(endMs) && ts > endMs) return false;
              return true;
            })
            .map((e) => {
              const emp = state.performance_employees.find((p) => p.id === e.employee_id);
              const op = state.manufacturing_operations.find((o) => o.id === e.operation_id);
              const prod = state.products.find((p) => p.id === e.product_id);
              return {
                ...e,
                emp_id: e.emp_id || emp?.emp_id,
                first_name: emp?.first_name || '',
                last_name: emp?.last_name || '',
                department_name: emp?.department || '',
                operation_code: op?.operation_code || '',
                operation_name: op?.name || '',
                op_standard_time: op?.standard_time_minutes || 4,
                product_name: prod?.name || '',
              };
            }),
        };
      }
      return { rows: state.hardware_production_events };
    }

    // -----------------------------------------------------------------------
    // DOWNTIME LOGS
    // -----------------------------------------------------------------------
    if (upper.startsWith('INSERT INTO PRODUCTION_DOWNTIME_LOGS')) {
      const isStart = upper.includes("'ACTIVE'");
      const rec: any = isStart
        ? {
            id: ++seq,
            downtime_code: params[0],
            employee_id: params[1],
            department_id: params[2],
            production_order_id: params[3],
            operation_id: params[4],
            downtime_type: params[5],
            downtime_category: params[6],
            scope_type: params[7],
            workstation: params[8],
            affected_employee_ids: params[9],
            status: 'active',
            start_at: params[10],
            end_at: null,
            duration_minutes: null,
            is_approved: false,
            reported_by: params[11],
            reason: params[12],
          }
        : {
            id: ++seq,
            downtime_code: params[0],
            employee_id: params[1],
            department_id: params[2],
            production_order_id: params[3],
            operation_id: params[4],
            downtime_type: params[5],
            downtime_category: params[6] || 'unplanned',
            scope_type: params[7] || 'employee',
            workstation: params[8] || null,
            affected_employee_ids: params[9] || [],
            status: params[10] || (params[14] ? 'approved' : 'pending_approval'),
            start_at: params[11],
            end_at: params[12],
            duration_minutes: params[13],
            is_approved: Boolean(params[14]),
            approved_by: params[15] || null,
            approved_at: params[16] || null,
            reported_by: params[17] || null,
            reason: params[18] || '',
          };
      state.production_downtime_logs.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE PRODUCTION_DOWNTIME_LOGS')) {
      const id = Number(params[params.length - 1]);
      const rec = state.production_downtime_logs.find((d) => d.id === id);
      if (!rec) return { rows: [] };
      if (upper.includes('SET END_AT = $1, DURATION_MINUTES = $2')) {
        rec.end_at = params[0];
        rec.duration_minutes = params[1];
        rec.status = params[2];
        rec.is_approved = params[3];
        if (params[3]) rec.approved_by = params[4];
      } else if (upper.includes('SET STATUS = $1, IS_APPROVED = $2')) {
        rec.status = params[0];
        rec.is_approved = params[1];
        rec.approved_by = params[2];
      } else if (upper.includes('SET DOWNTIME_TYPE = $1')) {
        rec.downtime_type = params[0];
        rec.downtime_category = params[1];
        rec.start_at = params[2];
        rec.end_at = params[3];
        rec.duration_minutes = params[4];
        rec.workstation = params[5];
        if (upper.includes('AFFECTED_EMPLOYEE_IDS = $7')) {
          rec.affected_employee_ids = params[6];
          rec.reason = params[7];
        } else {
          rec.reason = params[6];
        }
      }
      return { rows: [rec] };
    }
    if (upper.includes('FROM PRODUCTION_DOWNTIME_LOGS')) {
      if (upper.includes('ACTIVE_COUNT')) {
        const active = state.production_downtime_logs.filter((d) => d.status === 'active').length;
        const mins = state.production_downtime_logs
          .filter((d) => d.status !== 'rejected')
          .reduce((s, d) => s + Number(d.duration_minutes || 0), 0);
        return { rows: [{ active_count: active, today_minutes: mins }] };
      }
      if (upper.includes("STATUS IN ('ACTIVE', 'PENDING_APPROVAL', 'APPROVED')")) {
        const isManualPostOrder = upper.includes('START_AT < $3');
        const endIso = isManualPostOrder
          ? (params[2] ? new Date(params[2]).getTime() : Infinity)
          : (params[0] ? new Date(params[0]).getTime() : Infinity);
        const startIso = isManualPostOrder
          ? new Date(params[1]).getTime()
          : new Date(params[1]).getTime();
        const excludeId = !isManualPostOrder && upper.includes('ID <> $3') ? Number(params[2]) : null;
        const resourceVal = isManualPostOrder ? params[0] : params[params.length - 1];
        const matches = state.production_downtime_logs.filter((d) => {
          if (excludeId !== null && d.id === excludeId) return false;
          if (!['active', 'pending_approval', 'approved'].includes(d.status)) return false;
          const ds = new Date(d.start_at).getTime();
          const de = d.end_at ? new Date(d.end_at).getTime() : Infinity;
          if (!(ds < endIso && de > startIso)) return false;
          if (upper.includes("SCOPE_TYPE = 'EMPLOYEE'")) {
            return d.scope_type === 'employee' && d.employee_id === Number(resourceVal);
          }
          if (upper.includes("SCOPE_TYPE = 'WORKSTATION'")) {
            return d.scope_type === 'workstation' && String(d.workstation || '').toUpperCase() === String(resourceVal).toUpperCase();
          }
          if (upper.includes("SCOPE_TYPE = 'DEPARTMENT'")) {
            return d.scope_type === 'department' && d.department_id === Number(resourceVal);
          }
          return false;
        });
        return { rows: matches };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.production_downtime_logs.filter((d) => d.id === Number(params[0])) };
      }
      if (upper.includes('WHERE IS_APPROVED = TRUE')) {
        return { rows: state.production_downtime_logs.filter((d) => d.is_approved) };
      }
      return { rows: state.production_downtime_logs };
    }

    // -----------------------------------------------------------------------
    // QUALITY INSPECTIONS, FINAL ASSEMBLY QUEUE & WIP
    // -----------------------------------------------------------------------
    if (upper.startsWith('INSERT INTO OPERATION_QUALITY_INSPECTIONS')) {
      const rec: any = {
        id: ++seq,
        inspection_code: params[0],
        employee_id: params[1],
        product_id: params[2],
        operation_id: params[3],
        responsible_operation_id: params[4],
        production_order_id: params[5],
        assignment_id: params[6],
        inspection_scope: params[7],
        submitted_qty: Number(params[8]),
        inspected_qty: Number(params[9]),
        first_pass_accepted_qty: Number(params[10]),
        rejected_qty: Number(params[11]),
        rework_qty: Number(params[12]),
        accepted_after_rework_qty: Number(params[13]),
        pending_inspection_qty: Number(params[14]),
        rework_minutes: Number(params[15] || 0),
        defect_reason: params[16] || '',
        defect_reason_id: params[17] || null,
        defect_category: params[18] || null,
        rework_status: params[19] || 'none',
        workflow_status: params[20] || 'pending',
        idempotency_key: params[21] || null,
        inspector_id: params[22],
        inspector_name: params[23],
        remarks: params[24] || '',
        qc_hold_status: 'released',
        rework_completed_qty: 0,
        final_approved_by: null,
        final_approved_at: null,
        inspected_at: params[25] || new Date().toISOString(),
      };
      state.operation_quality_inspections.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE OPERATION_QUALITY_INSPECTIONS')) {
      const id = Number(params[params.length - 1]);
      const rec = state.operation_quality_inspections.find((q) => q.id === id);
      if (!rec) return { rows: [] };
      if (upper.includes('SET REWORK_COMPLETED_QTY = $1')) {
        rec.rework_completed_qty = params[0];
        rec.accepted_after_rework_qty = params[1];
        if (upper.includes('REJECTED_AFTER_REWORK_QTY = $3')) {
          rec.rejected_after_rework_qty = params[2];
          rec.rework_minutes = params[3];
          rec.rework_status = params[4];
          rec.workflow_status = params[5];
        } else {
          rec.rework_minutes = params[2];
          rec.rework_status = params[3];
          rec.workflow_status = params[4];
        }
        rec.rework_completed_at = new Date().toISOString();
        rec.reinspected_at = new Date().toISOString();
      } else if (upper.includes("SET WORKFLOW_STATUS = 'COMPLETED'")) {
        rec.workflow_status = 'completed';
        rec.final_approved_by = params[0];
        rec.final_approved_at = new Date().toISOString();
      } else if (upper.includes('SET SUBMITTED_QTY = $1')) {
        rec.submitted_qty = params[0];
        rec.inspected_qty = params[1];
        rec.first_pass_accepted_qty = params[2];
        rec.rejected_qty = params[3];
        rec.rework_qty = params[4];
        rec.accepted_after_rework_qty = params[5];
        rec.pending_inspection_qty = params[6];
        rec.rework_minutes = params[7];
        rec.defect_reason = params[8];
        rec.defect_reason_id = params[9];
        rec.defect_category = params[10];
        rec.rework_status = params[11];
        rec.workflow_status = params[12];
        rec.remarks = params[13];
        if (params[14]) rec.inspected_at = params[14];
      }
      return { rows: [rec] };
    }
    if (upper.includes('FROM OPERATION_QUALITY_INSPECTIONS')) {
      if (upper.includes('WHERE IDEMPOTENCY_KEY = $1')) {
        return { rows: state.operation_quality_inspections.filter((q) => q.idempotency_key && q.idempotency_key === params[0]) };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.operation_quality_inspections.filter((q) => q.id === Number(params[0])) };
      }
      return { rows: state.operation_quality_inspections };
    }
    if (upper.includes('FROM PRODUCTION_ASSEMBLY_RECORDS')) {
      return {
        rows: state.production_assembly_records.map((fa) => ({
          ...fa,
          product_name: state.products.find((p) => p.id === fa.product_id)?.name || '',
          production_order_number: state.work_orders.find((w) => w.id === fa.production_order_id)?.wo_number || '',
        })),
      };
    }
    if (upper.startsWith('INSERT INTO WIP_QUANTITY_TRANSACTIONS')) {
      const tx = {
        id: ++seq,
        tx_code: params[0],
        production_order_id: params[1],
        product_id: params[2],
        operation_id: params[3],
        employee_id: params[4],
        tx_type: upper.includes("'COMPONENT_REWORK_ACCEPTED'")
          ? 'component_rework_accepted'
          : upper.includes("'COMPONENT_QC_REJECTED'")
          ? 'component_qc_rejected'
          : upper.includes("'COMPONENT_QC_ACCEPTED'")
          ? 'component_qc_accepted'
          : 'component_completed',
        quantity: Number(params[5]),
        reference_id: params[6],
        created_at: new Date().toISOString(),
      };
      state.wip_quantity_transactions.push(tx);
      return { rows: [tx] };
    }

    // -----------------------------------------------------------------------
    // OVERTIME POLICIES, RECORDS & AUDIT HISTORY
    // -----------------------------------------------------------------------
    if (upper.startsWith('INSERT INTO OVERTIME_POLICIES')) {
      const rec = {
        id: ++seq,
        policy_code: params[0],
        policy_name: params[1],
        description: params[2],
        require_pre_approval: params[3],
        allow_emergency_post_approval: params[4],
        min_overtime_minutes: params[5],
        max_daily_overtime_minutes: params[6],
        max_weekly_overtime_minutes: params[7],
        eligible_employee_types: JSON.parse(params[8]),
        eligible_department_ids: params[9],
        default_incentive_multiplier: params[10],
        include_in_normal_score: params[11],
        is_active: params[12],
        created_by: params[13],
      };
      state.overtime_policies.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE OVERTIME_POLICIES')) {
      const id = Number(params[13]);
      const p = state.overtime_policies.find((x) => x.id === id);
      if (!p) return { rows: [] };
      p.policy_name = params[0];
      p.description = params[1];
      p.require_pre_approval = params[2];
      p.allow_emergency_post_approval = params[3];
      p.min_overtime_minutes = params[4];
      p.max_daily_overtime_minutes = params[5];
      p.max_weekly_overtime_minutes = params[6];
      p.eligible_employee_types = JSON.parse(params[7]);
      p.eligible_department_ids = params[8];
      p.default_incentive_multiplier = params[9];
      p.include_in_normal_score = params[10];
      p.is_active = params[11];
      return { rows: [p] };
    }
    if (upper.includes('FROM OVERTIME_POLICIES')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.overtime_policies.filter((p) => p.id === Number(params[0])) };
      }
      if (upper.includes('WHERE IS_ACTIVE = TRUE')) {
        return { rows: state.overtime_policies.filter((p) => p.is_active).slice(-1) };
      }
      return { rows: state.overtime_policies };
    }

    if (upper.startsWith('INSERT INTO EMPLOYEE_OVERTIME_RECORDS')) {
      const rec = {
        id: ++seq,
        overtime_code: params[0],
        employee_id: Number(params[1]),
        department_id: params[2],
        shift_id: params[3],
        operation_id: params[4],
        product_id: params[5],
        production_order_id: params[6],
        workstation: params[7],
        policy_id: params[8],
        overtime_date: params[9],
        overtime_type: params[10],
        timing_category: params[11],
        planned_start_at: params[12],
        planned_end_at: params[13],
        planned_minutes: Number(params[14]),
        actual_start_at: params[15],
        actual_end_at: params[16],
        actual_minutes: params[17],
        overtime_downtime_minutes: Number(params[18] || 0),
        incentive_multiplier: params[19],
        status: params[20],
        is_post_work_emergency: params[21],
        reason: params[22],
        requested_by: params[23],
      };
      state.employee_overtime_records.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OVERTIME_RECORDS')) {
      const id = Number(params[params.length - 1]);
      const rec = state.employee_overtime_records.find((r) => r.id === id);
      if (!rec) return { rows: [] };
      if (upper.includes('SET STATUS = $1, APPROVED_BY = $2')) {
        rec.status = params[0];
        rec.approved_by = params[1];
        rec.decision_notes = params[2];
      } else if (upper.includes('SET ACTUAL_START_AT = $1')) {
        rec.actual_start_at = params[0];
        rec.actual_end_at = params[1];
        rec.actual_minutes = params[2];
        rec.overtime_downtime_minutes = params[3];
        rec.status = params[4];
        rec.decision_notes = params[5] || rec.decision_notes;
      }
      return { rows: [rec] };
    }
    if (upper.includes('FROM EMPLOYEE_OVERTIME_RECORDS')) {
      if (upper.includes('TODAY_COUNT')) {
        return {
          rows: [
            {
              today_count: state.employee_overtime_records.length,
              pending_count: state.employee_overtime_records.filter((r) => r.status === 'requested').length,
            },
          ],
        };
      }
      if (upper.includes('COALESCE(SUM(PLANNED_MINUTES), 0)')) {
        const empId = Number(params[0]);
        const targetDate = String(params[1]);
        const isWeekly = upper.includes("INTERVAL '6 DAYS'");
        const mins = state.employee_overtime_records
          .filter((r) => {
            if (r.employee_id !== empId) return false;
            if (['rejected', 'cancelled'].includes(r.status)) return false;
            return isWeekly ? r.overtime_date <= targetDate : r.overtime_date === targetDate;
          })
          .reduce((s, r) => s + Number(r.planned_minutes || 0), 0);
        return { rows: [{ mins }] };
      }
      if (upper.includes('PLANNED_START_AT < $3::TIMESTAMPTZ') && upper.includes('PLANNED_END_AT > $2::TIMESTAMPTZ')) {
        const empId = Number(params[0]);
        const st = new Date(params[1]).getTime();
        const en = new Date(params[2]).getTime();
        return {
          rows: state.employee_overtime_records.filter(
            (r) =>
              r.employee_id === empId &&
              !['rejected', 'cancelled'].includes(r.status) &&
              new Date(r.planned_start_at).getTime() < en &&
              new Date(r.planned_end_at).getTime() > st
          ),
        };
      }
      if (upper.includes("STATUS IN ('APPROVED', 'IN_PROGRESS', 'COMPLETED')") && upper.includes('EMPLOYEE_ID = $1')) {
        const empId = Number(params[0]);
        const ts = new Date(params[1]).getTime();
        return {
          rows: state.employee_overtime_records.filter((r) => {
            if (r.employee_id !== empId || !['approved', 'in_progress', 'completed'].includes(r.status)) return false;
            const ws = new Date(r.actual_start_at || r.planned_start_at).getTime();
            const we = new Date(r.actual_end_at || r.planned_end_at).getTime();
            return ts >= ws && ts <= we;
          }),
        };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.employee_overtime_records.filter((r) => r.id === Number(params[0])) };
      }
      // Report or list join
      return {
        rows: state.employee_overtime_records.map((ot) => {
          const emp = state.performance_employees.find((e) => e.id === ot.employee_id);
          const dept = state.departments.find((d) => d.id === (ot.department_id || emp?.department_id));
          const sh = state.manufacturing_shifts.find((s) => s.id === ot.shift_id);
          const op = state.manufacturing_operations.find((o) => o.id === ot.operation_id);
          return {
            ...ot,
            emp_id: emp?.emp_id,
            first_name: emp?.first_name,
            last_name: emp?.last_name,
            hardware_id: emp?.hardware_id,
            department_name: dept?.name || emp?.department || '',
            shift_name: sh?.name || '',
            operation_code: op?.operation_code || '',
            operation_name: op?.name || '',
          };
        }),
      };
    }

    if (upper.startsWith('INSERT INTO OVERTIME_AUDIT_HISTORY')) {
      const rec = {
        id: ++seq,
        overtime_record_id: Number(params[0]),
        overtime_code: params[1],
        action: upper.includes("'CREATED'")
          ? 'created'
          : upper.includes("'UPDATED'")
          ? 'updated'
          : upper.includes("'ACTUAL_RECORDED'")
          ? 'actual_recorded'
          : params[2],
        created_at: new Date().toISOString(),
      };
      state.overtime_audit_history.push(rec);
      return { rows: [rec] };
    }
    if (upper.includes('FROM OVERTIME_AUDIT_HISTORY')) {
      return { rows: state.overtime_audit_history.filter((h) => h.overtime_record_id === Number(params[0])) };
    }

    // -----------------------------------------------------------------------
    // MASTER TABLES
    // -----------------------------------------------------------------------
    if (upper.includes('FROM PERFORMANCE_EMPLOYEES')) {
      if (upper.includes('UPPER(TRIM(HARDWARE_ID)) = $1')) {
        const hw = String(params[0]).trim().toUpperCase();
        return { rows: state.performance_employees.filter((e) => String(e.hardware_id || '').toUpperCase() === hw) };
      }
      if (upper.includes('WHERE ID = $1 AND IS_ACTIVE = TRUE')) {
        return { rows: state.performance_employees.filter((e) => e.id === Number(params[0]) && e.is_active === true) };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.performance_employees.filter((e) => e.id === Number(params[0])) };
      }
      return { rows: state.performance_employees };
    }
    if (upper.includes('FROM MANUFACTURING_OPERATIONS')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.manufacturing_operations.filter((o) => o.id === Number(params[0])) };
      }
      return { rows: state.manufacturing_operations };
    }
    if (upper.includes('FROM OPERATION_STANDARD_HISTORY')) {
      return { rows: state.operation_standard_history };
    }
    if (upper.includes('FROM DEPARTMENTS')) {
      if (upper.includes('LOWER(TRIM(NAME)) = LOWER(TRIM($1))')) {
        const needle = String(params[0] || '').trim().toLowerCase();
        return { rows: state.departments.filter((d) => String(d.name || '').trim().toLowerCase() === needle) };
      }
      return { rows: state.departments };
    }
    if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) {
      return { rows: state.performance_scoring_policies };
    }
    if (upper.includes('FROM MANUFACTURING_HOLIDAYS')) {
      return { rows: state.manufacturing_holidays };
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
// TEST 1: MIGRATION 008 ZERO-SEED & IDEMPOTENT CONTRACT + REAL PG TABLES ONLY
// ============================================================================
test('Migration 008 Contract: Strictly idempotent DDL, zero INSERT INTO seed rows, and zero fictional tables in operationsWorkforceRoutes', () => {
  const m008 = NEXORA_MIGRATIONS.find((m) => m.version === '008_workforce_shifts_overtime_downtime_quality');
  assert.ok(m008, 'Migration 008_workforce_shifts_overtime_downtime_quality must exist');
  const joined = m008.statements.join('\n').toUpperCase();
  assert.equal(joined.includes('INSERT INTO'), false, 'Migration 008 must contain ZERO INSERT INTO seed statements');
  for (const stmt of m008.statements) {
    assert.ok(
      /IF NOT EXISTS|^DO \$\$|DROP NOT NULL/i.test(stmt.trim()),
      `Migration 008 DDL statement must be idempotent (IF NOT EXISTS, DO $$, or DROP NOT NULL): ${stmt.slice(0, 90)}`
    );
  }

  const wfSrc = fs.readFileSync(path.resolve(process.cwd(), 'server', 'operationsWorkforceRoutes.ts'), 'utf8');
  assert.equal(/\bfinished_product_assemblies\b/i.test(wfSrc), false, 'Must use real table production_assembly_records, not fictional finished_product_assemblies');
  assert.ok(/\bproduction_assembly_records\b/i.test(wfSrc), 'Final QC queue must query production_assembly_records');

  // Also verify Migration 009 is strictly idempotent and contains ZERO seed statements
  const m009 = NEXORA_MIGRATIONS.find((m) => m.version === '009_workforce_workflow_completeness');
  assert.ok(m009, 'Migration 009_workforce_workflow_completeness must exist');
  const joined009 = m009.statements.join('\n').toUpperCase();
  assert.equal(joined009.includes('INSERT INTO'), false, 'Migration 009 must contain ZERO INSERT INTO seed statements');
  for (const stmt of m009.statements) {
    assert.ok(
      /IF NOT EXISTS/i.test(stmt.trim()),
      `Migration 009 DDL statement must be idempotent (IF NOT EXISTS): ${stmt.slice(0, 90)}`
    );
  }
});

// ============================================================================
// TEST 2: PURE CALCULATION ENGINE UNIT TESTS (SHIFTS, DOWNTIME, OVERTIME)
// ============================================================================
test('Manufacturing Engine: Overnight shifts, multi-breaks, non-overlapping downtime merge, overtime boundary split & separate OT summary', () => {
  // 2a. Overnight shift (22:00 -> 06:00 = 480 gross) with 30m unpaid lunch + 15m paid tea break
  const night = calculateShiftDurationMinutes('22:00', '06:00', [
    { name: 'Midnight Meal', duration_minutes: 30, is_paid: false },
    { name: 'Tea Break', duration_minutes: 15, is_paid: true },
  ]);
  assert.equal(night.is_overnight, true);
  assert.equal(night.gross_minutes, 480);
  assert.equal(night.unpaid_break_minutes, 30);
  assert.equal(night.paid_break_minutes, 15);
  assert.equal(night.paid_working_minutes, 450);
  assert.equal(night.available_productive_minutes, 435);

  // 2b. Non-overlapping downtime merge: employee downtime 10:00-10:30 + overlapping workstation downtime 10:15-10:45 + separate 14:00-14:15
  // Union = 45m + 15m = 60m (NEVER 30+30+15 = 75m!)
  const merged = computeNonOverlappingDowntimeMinutes(
    [
      { start_at: '2026-11-26T10:00:00.000Z', end_at: '2026-11-26T10:30:00.000Z' },
      { start_at: '2026-11-26T10:15:00.000Z', end_at: '2026-11-26T10:45:00.000Z' },
      { start_at: '2026-11-26T14:00:00.000Z', end_at: '2026-11-26T14:15:00.000Z' },
    ],
    new Date('2026-11-26T08:00:00.000Z').getTime(),
    new Date('2026-11-26T16:30:00.000Z').getTime()
  );
  assert.equal(merged.total_minutes, 60);
  assert.equal(merged.merged_intervals.length, 2);

  // 2c. Overtime boundary split: normal shift 08:00-16:30, OT request 16:00-18:30 => 30m normal overlap removed, 120m net OT
  const split = splitOvertimeBoundaryMinutes(
    { start_at: '2026-11-25T16:00:00.000Z', end_at: '2026-11-25T18:30:00.000Z' },
    { start_at: '2026-11-25T08:00:00.000Z', end_at: '2026-11-25T16:30:00.000Z' }
  );
  assert.equal(split.gross_overtime_minutes, 150);
  assert.equal(split.overlap_removed_minutes, 30);
  assert.equal(split.net_overtime_minutes, 120);
  assert.equal(split.crosses_midnight, false);

  // Overnight overtime crossing midnight (23:00 -> 01:30 next day)
  const midnightSplit = splitOvertimeBoundaryMinutes(
    { start_at: '2026-11-25T23:00:00.000Z', end_at: '2026-11-26T01:30:00.000Z' },
    null
  );
  assert.equal(midnightSplit.crosses_midnight, true);
  assert.equal(midnightSplit.net_overtime_minutes, 150);

  // 2d. Separate normal vs. overtime productivity & quality summary (OT downtime deducted from OT eligible minutes)
  const otPerf = calculateOvertimePerformanceSummary({
    normal_submitted_qty: 120,
    normal_accepted_qty: 115,
    normal_std_minutes_gross: 480,
    normal_std_minutes_accepted: 460,
    normal_available_minutes: 480,
    overtime_submitted_qty: 25,
    overtime_accepted_qty: 23,
    overtime_rejected_qty: 1,
    overtime_rework_qty: 1,
    overtime_std_minutes_gross: 100,
    overtime_std_minutes_accepted: 92,
    overtime_gross_minutes: 120,
    overtime_downtime_minutes: 20,
    productivity_metric_mode: 'gross_output',
  });
  assert.equal(otPerf.normal_productivity_pct, 100);
  assert.equal(otPerf.overtime_eligible_productive_minutes, 100);
  assert.equal(otPerf.overtime_productivity_pct, 100);
  assert.equal(otPerf.overtime_quality_pct, 92);
  assert.equal(otPerf.combined_output_qty, 145);

  // 2e. Quality metrics: pending inspection is NOT counted as rejected
  const qm = calculateQualityMetrics({
    submitted_qty: 50,
    inspected_qty: 30,
    first_pass_accepted_qty: 28,
    rejected_qty: 2,
    rework_qty: 0,
    accepted_after_rework_qty: 0,
  });
  assert.equal(qm.valid, true);
  assert.equal(qm.pending_inspection_qty, 20);
  assert.equal(qm.rejected_qty, 2);
});

// ============================================================================
// TEST 3: FULL END-TO-END WORKFLOWS & RBAC INTEGRATION SUITE
// ============================================================================
test('Workforce Workflows: Shifts, Assignments, Mid-Shift Transfers, Hardware Simulator/Exceptions, Downtime, Quality Rework/Final QC, Overtime & RBAC', async () => {
  const state = createWorkforceMockState();
  const pool = createWorkforceMockPool(state);
  setTestDbProvider(async () => pool);

  const users: Record<string, any> = {
    admin: { id: 1, email: 'admin@nexora.test', role: 'admin', roles: ['admin'], permissions: ['*'] },
    viewer: {
      id: 2,
      email: 'viewer@nexora.test',
      role: 'viewer',
      roles: ['viewer'],
      permissions: ['operations.view', 'operations.shifts.view', 'operations.overtime.view'],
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
    req.user = { id: u.id, email: u.email, username: u.email, role: u.role, permissions: u.permissions };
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
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/operations-engine`;

  try {
    // -----------------------------------------------------------------------
    // A. SHIFTS & WORKING TIME + EMPLOYEE SHIFT ASSIGNMENTS
    // -----------------------------------------------------------------------
    const nightShiftRes = await apiCall(baseUrl, '/shifts', {
      method: 'POST',
      token: 'admin',
      body: {
        shift_code: 'NIGHT-C',
        name: 'Night Shift C',
        description: 'Overnight factory shift',
        start_time: '22:00',
        end_time: '06:00',
        working_days: [1, 2, 3, 4, 5],
        breaks: [
          { name: 'Midnight Meal', duration_minutes: 30, is_paid: false },
          { name: 'Tea Break', duration_minutes: 15, is_paid: true },
        ],
      },
    });
    assert.equal(nightShiftRes.status, 201, `Create overnight shift failed: ${JSON.stringify(nightShiftRes.json)}`);
    assert.equal(nightShiftRes.json.data.is_overnight, true);
    assert.equal(nightShiftRes.json.data.available_productive_minutes, 435);

    const assignShift1 = await apiCall(baseUrl, '/shifts/1/employees', {
      method: 'POST',
      token: 'admin',
      body: { employee_id: 11, effective_from: '2026-11-01', effective_to: '2026-12-31' },
    });
    assert.equal(assignShift1.status, 201);

    // Overlap guard: same employee cannot be assigned to another shift overlapping Nov-Dec
    const assignShiftConflict = await apiCall(baseUrl, `/shifts/${nightShiftRes.json.data.id}/employees`, {
      method: 'POST',
      token: 'admin',
      body: { employee_id: 11, effective_from: '2026-11-15', effective_to: '2026-12-15' },
    });
    assert.equal(assignShiftConflict.status, 409, 'Overlapping employee shift assignment must be rejected with 409');

    const wtSummary = await apiCall(baseUrl, '/shifts/working-time-summary', { token: 'admin' });
    assert.equal(wtSummary.status, 200);
    assert.equal(wtSummary.json.data.active_shifts_count, 2);
    assert.equal(wtSummary.json.data.employees_assigned_to_shifts, 1);

    const removeShiftAssign = await apiCall(baseUrl, `/shifts/employee-assignments/${assignShift1.json.data.id}`, {
      method: 'DELETE',
      token: 'admin',
    });
    assert.equal(removeShiftAssign.status, 200);

    // -----------------------------------------------------------------------
    // B. EMPLOYEE OPERATION ASSIGNMENTS & MID-SHIFT TRANSFERS
    // -----------------------------------------------------------------------
    // Reject inactive employee (404 Active registered Performance Employee not found)
    const inactiveEmpAssign = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'admin',
      body: { employee_id: 13, operation_id: 1, product_id: 1, production_order_id: 1, shift_id: 1 },
    });
    assert.ok([400, 404].includes(inactiveEmpAssign.status), `Inactive employee assignment must be rejected, got ${inactiveEmpAssign.status}`);

    // Create initial active assignment (08:00 on Op 1)
    const a1Res = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        shift_id: 1,
        workstation: 'WS-11',
        daily_target: 100,
        start_at: '2026-11-25T08:00:00.000Z',
      },
    });
    assert.equal(a1Res.status, 201);
    const a1Id = a1Res.json.data.id;

    // Conflict guard when close_previous_active = false
    const aConflict = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        operation_id: 2,
        product_id: 1,
        production_order_id: 1,
        shift_id: 1,
        close_previous_active: false,
      },
    });
    assert.equal(aConflict.status, 409, 'Conflicting active assignment must be rejected with 409 when close_previous_active=false');

    // Mid-shift transfer at 12:00 from Op 1 -> Op 2
    const transferRes = await apiCall(baseUrl, `/assignments/${a1Id}/transfer`, {
      method: 'POST',
      token: 'admin',
      body: {
        operation_id: 2,
        product_id: 1,
        production_order_id: 1,
        shift_id: 1,
        workstation: 'WS-11B',
        transfer_at: '2026-11-25T12:00:00.000Z',
        transfer_reason: 'Mid-shift bottleneck balancing',
      },
    });
    assert.equal(transferRes.status, 201, `Mid-shift transfer failed: ${JSON.stringify(transferRes.json)}`);
    const a2Id = transferRes.json.data.id;
    assert.equal(state.employee_operation_assignments.find((a) => a.id === a1Id)?.status, 'transferred');
    assert.equal(state.employee_operation_assignments.find((a) => a.id === a2Id)?.status, 'active');

    // Assignment history preserves transfer audit
    const aHistRes = await apiCall(baseUrl, `/assignments/${a2Id}/history`, { token: 'admin' });
    assert.equal(aHistRes.status, 200);
    assert.ok(aHistRes.json.data.some((h: any) => h.action === 'transferred'), 'Assignment history must log mid-shift transfer');

    // Delayed event at 10:30 (BEFORE 12:00 transfer) must credit Op 1 (A1)
    const evBeforeTransfer = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-DELAYED-BEFORE-TRANSFER',
        hardware_id: 'HW-11',
        quantity: 5,
        event_timestamp: '2026-11-25T10:30:00.000Z',
      },
    });
    assert.equal(evBeforeTransfer.status, 201, `Delayed pre-transfer event failed: ${JSON.stringify(evBeforeTransfer.json)}`);
    assert.equal(evBeforeTransfer.json.data.operation_id, 1, 'Delayed pre-transfer event must attribute to previous Op 1');

    // Event at 13:30 (AFTER 12:00 transfer) must credit Op 2 (A2)
    const evAfterTransfer = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-AFTER-TRANSFER',
        hardware_id: 'HW-11',
        quantity: 7,
        event_timestamp: '2026-11-25T13:30:00.000Z',
      },
    });
    assert.equal(evAfterTransfer.status, 201);
    assert.equal(evAfterTransfer.json.data.operation_id, 2, 'Post-transfer event must attribute to new Op 2');

    // Idempotency duplicate check (same event_uid must NOT double quantity)
    const evDup = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-AFTER-TRANSFER',
        hardware_id: 'HW-11',
        quantity: 7,
        event_timestamp: '2026-11-25T13:30:00.000Z',
      },
    });
    assert.equal(evDup.json.is_duplicate, true, 'Duplicate event_uid must be detected idempotently');

    // -----------------------------------------------------------------------
    // C. HARDWARE MAPPINGS & EXCEPTION RESOLUTION (SOFTWARE-ONLY)
    // -----------------------------------------------------------------------
    // Duplicate hardware ID rejected
    const dupHwMap = await apiCall(baseUrl, '/hardware/mappings', {
      method: 'POST',
      token: 'admin',
      body: { hardware_id: 'HW-11', device_label: 'Duplicate' },
    });
    assert.equal(dupHwMap.status, 409, 'Duplicate hardware_id mapping must be rejected with 409');

    // Unknown hardware event -> invalid_hardware exception
    const unknownHwEv = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-UNKNOWN-HW',
        hardware_id: 'HW-UNKNOWN-99',
        quantity: 3,
        event_timestamp: '2026-11-25T14:00:00.000Z',
      },
    });
    assert.equal(unknownHwEv.json.exception_queued, true);
    assert.equal(unknownHwEv.json.data.processing_status, 'invalid_hardware');

    // Inactive hardware mapping event -> inactive_hardware exception
    const inactiveHwEv = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-INACTIVE-HW',
        hardware_id: 'HW-OFF',
        quantity: 2,
        event_timestamp: '2026-11-25T14:05:00.000Z',
      },
    });
    assert.equal(inactiveHwEv.json.exception_queued, true);
    assert.equal(inactiveHwEv.json.data.processing_status, 'inactive_hardware');

    // Activate HW-OFF and assign employee 12 to Op 2, then RETRY the exception -> resolved_accepted
    const actHw = await apiCall(baseUrl, '/hardware/mappings/2', {
      method: 'PUT',
      token: 'admin',
      body: { is_active: true, employee_id: 12 },
    });
    assert.equal(actHw.status, 200);

    const aEmp12 = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 12,
        operation_id: 2,
        product_id: 1,
        production_order_id: 1,
        shift_id: 1,
        start_at: '2026-11-25T08:00:00.000Z',
      },
    });
    assert.equal(aEmp12.status, 201);

    const retryExc = await apiCall(baseUrl, `/hardware/exceptions/${inactiveHwEv.json.data.id}/retry`, {
      method: 'POST',
      token: 'admin',
    });
    assert.equal(retryExc.status, 200, `Retry hardware exception failed: ${JSON.stringify(retryExc.json)}`);
    assert.equal(retryExc.json.data.processing_status, 'resolved_accepted');

    const excHist = await apiCall(baseUrl, `/hardware/exceptions/${inactiveHwEv.json.data.id}/history`, { token: 'admin' });
    assert.equal(excHist.status, 200);
    assert.equal(excHist.json.data.length, 1);
    assert.equal(excHist.json.data[0].action, 'retried');

    // -----------------------------------------------------------------------
    // D. DOWNTIME TRACKING LIFECYCLE (ACTIVE START/END, OVERLAP, EDIT, APPROVE)
    // -----------------------------------------------------------------------
    const dtStart = await apiCall(baseUrl, '/downtime/start', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        scope_type: 'employee',
        downtime_category: 'unplanned',
        downtime_type: 'machine_breakdown',
        start_at: '2026-11-25T10:00:00.000Z',
        reason: 'Needle bar jammed',
      },
    });
    assert.equal(dtStart.status, 201);
    const dtId = dtStart.json.data.id;

    // Overlapping active downtime on same employee rejected with 409
    const dtOverlap = await apiCall(baseUrl, '/downtime/start', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        scope_type: 'employee',
        downtime_category: 'unplanned',
        downtime_type: 'material_shortage',
        start_at: '2026-11-25T10:15:00.000Z',
      },
    });
    assert.equal(dtOverlap.status, 409, 'Overlapping active downtime for same employee must be rejected with 409');

    // Cannot approve still-active downtime before ending it
    const dtApproveEarly = await apiCall(baseUrl, `/downtime/${dtId}/approve`, {
      method: 'POST',
      token: 'admin',
      body: { decision: 'approve' },
    });
    assert.equal(dtApproveEarly.status, 400);

    // End active downtime (30 minutes)
    const dtEnd = await apiCall(baseUrl, `/downtime/${dtId}/end`, {
      method: 'POST',
      token: 'admin',
      body: { end_at: '2026-11-25T10:30:00.000Z', auto_approve: false },
    });
    assert.equal(dtEnd.status, 200);
    assert.equal(dtEnd.json.data.duration_minutes, 30);
    assert.equal(dtEnd.json.data.status, 'pending_approval');

    // Edit & Approve downtime
    const dtEdit = await apiCall(baseUrl, `/downtime/${dtId}`, {
      method: 'PUT',
      token: 'admin',
      body: { reason: 'Needle bar jammed and replaced', edit_reason: 'Supervisor correction' },
    });
    assert.equal(dtEdit.status, 200);

    const dtApprove = await apiCall(baseUrl, `/downtime/${dtId}/approve`, {
      method: 'POST',
      token: 'admin',
      body: { decision: 'approve', remarks: 'Verified with maintenance' },
    });
    assert.equal(dtApprove.status, 200);
    assert.equal(dtApprove.json.data.is_approved, true);

    // -----------------------------------------------------------------------
    // E. QUALITY INSPECTION WORKFLOW (IDEMPOTENCY, EDIT, REWORK, FINAL APPROVE, FINAL QC QUEUE)
    // -----------------------------------------------------------------------
    const qcCreate = await apiCall(baseUrl, '/quality-inspections', {
      method: 'POST',
      token: 'admin',
      body: {
        inspection_scope: 'component',
        employee_id: 11,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        submitted_qty: 20,
        inspected_qty: 15,
        first_pass_accepted_qty: 10,
        rejected_qty: 1,
        rework_qty: 4,
        accepted_after_rework_qty: 0,
        defect_reason: 'Uneven Stitch',
        idempotency_key: 'QC-IDEMP-001',
      },
    });
    assert.equal(qcCreate.status, 201, `Create QC inspection failed: ${JSON.stringify(qcCreate.json)}`);
    const qcId = qcCreate.json.data.id;
    assert.equal(qcCreate.json.data.pending_inspection_qty, 5, 'Pending inspection must stay separate from rejected');

    // Duplicate idempotency_key rejected with 409
    const qcDup = await apiCall(baseUrl, '/quality-inspections', {
      method: 'POST',
      token: 'admin',
      body: {
        inspection_scope: 'component',
        employee_id: 11,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        submitted_qty: 20,
        inspected_qty: 15,
        first_pass_accepted_qty: 10,
        rejected_qty: 1,
        rework_qty: 4,
        idempotency_key: 'QC-IDEMP-001',
      },
    });
    assert.equal(qcDup.status, 409, 'Duplicate quality inspection idempotency key must be rejected');

    // Final approve rejected while 5 units are still pending inspection
    const qcEarlyApprove = await apiCall(baseUrl, `/quality-inspections/${qcId}/approve`, {
      method: 'POST',
      token: 'admin',
      body: {},
    });
    assert.equal(qcEarlyApprove.status, 400);

    // Edit inspection to finish inspecting remaining 5 units (all 5 first-pass accepted => pending = 0)
    const qcEdit = await apiCall(baseUrl, `/quality-inspections/${qcId}`, {
      method: 'PUT',
      token: 'admin',
      body: {
        submitted_qty: 20,
        inspected_qty: 20,
        first_pass_accepted_qty: 15,
        rejected_qty: 1,
        rework_qty: 4,
        accepted_after_rework_qty: 0,
      },
    });
    assert.equal(qcEdit.status, 200);
    assert.equal(qcEdit.json.data.pending_inspection_qty, 0);

    // Rework completion + reinspection: 3 of 4 accepted after rework, 1 rejected
    const wipBeforeRework = state.wip_quantity_transactions.filter((w) => w.tx_type === 'component_rework_accepted').length;
    const reworkDone = await apiCall(baseUrl, `/quality-inspections/${qcId}/rework-complete`, {
      method: 'POST',
      token: 'admin',
      body: {
        accepted_after_rework_qty: 3,
        rejected_after_rework_qty: 1,
        rework_minutes: 12,
        remarks: '3 panels repaired and passed reinspection',
      },
    });
    assert.equal(reworkDone.status, 200);
    assert.equal(reworkDone.json.data.final_accepted_qty, 18); // 15 first-pass + 3 rework
    const reworkWip1 = state.wip_quantity_transactions.filter((w) => w.tx_type === 'component_rework_accepted');
    assert.equal(reworkWip1.length, wipBeforeRework + 1);
    assert.equal(reworkWip1[reworkWip1.length - 1].quantity, 3);

    // Re-submitting identical rework outcome must add ZERO extra WIP (zero double counting)
    const reworkRepeat = await apiCall(baseUrl, `/quality-inspections/${qcId}/rework-complete`, {
      method: 'POST',
      token: 'admin',
      body: { accepted_after_rework_qty: 3, rejected_after_rework_qty: 1 },
    });
    assert.equal(reworkRepeat.status, 200);
    assert.equal(state.wip_quantity_transactions.filter((w) => w.tx_type === 'component_rework_accepted').length, wipBeforeRework + 1);

    // Final approve locks the inspection
    const qcFinal = await apiCall(baseUrl, `/quality-inspections/${qcId}/approve`, {
      method: 'POST',
      token: 'admin',
      body: { remarks: 'QA Lead sign-off' },
    });
    assert.equal(qcFinal.status, 200);
    assert.equal(qcFinal.json.data.workflow_status, 'completed');

    // Editing a final-approved inspection returns 409
    const qcEditLocked = await apiCall(baseUrl, `/quality-inspections/${qcId}`, {
      method: 'PUT',
      token: 'admin',
      body: { remarks: 'Attempt post-lock edit' },
    });
    assert.equal(qcEditLocked.status, 409);

    // Quality inspection history & Final Assembly QC queue
    const qcHist = await apiCall(baseUrl, `/quality-inspections/${qcId}/history`, { token: 'admin' });
    assert.equal(qcHist.status, 200);
    assert.ok(qcHist.json.data.length >= 3, 'Quality inspection history must record edit, rework reinspection, and final approval');

    const finalQcQueue = await apiCall(baseUrl, '/quality-inspections/final-qc-queue', { token: 'admin' });
    assert.equal(finalQcQueue.status, 200);
    assert.equal(finalQcQueue.json.data.length, 1);
    assert.equal(finalQcQueue.json.data[0].assembly_code, 'ASM-00050');

    // -----------------------------------------------------------------------
    // F. OVERTIME MANAGEMENT (SECTION 13) — POLICIES, BOUNDARY SPLIT, APPROVAL, ACTUALS, HARDWARE LINK, REPORTS & EXPORTS
    // -----------------------------------------------------------------------
    const otPolicyRes = await apiCall(baseUrl, '/overtime/policies', {
      method: 'POST',
      token: 'admin',
      body: {
        policy_name: 'Factory Production OT Policy',
        require_pre_approval: true,
        allow_emergency_post_approval: true,
        min_overtime_minutes: 30,
        max_daily_overtime_minutes: 240,
        max_weekly_overtime_minutes: 600,
        default_incentive_multiplier: 1.5,
      },
    });
    assert.equal(otPolicyRes.status, 201);
    const policyId = otPolicyRes.json.data.id;

    // Guard: OT entirely inside normal shift (08:00-16:30) rejected with 400
    const otInsideShift = await apiCall(baseUrl, '/overtime/records', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        shift_id: 1,
        policy_id: policyId,
        overtime_date: '2026-11-25',
        overtime_type: 'planned',
        timing_category: 'after_shift',
        planned_start_at: '2026-11-25T14:00:00.000Z',
        planned_end_at: '2026-11-25T15:30:00.000Z',
      },
    });
    assert.equal(otInsideShift.status, 400, 'Overtime entirely inside normal shift must be rejected');

    // Guard: OT below policy minimum (15m < 30m) rejected with 400
    const otTooShort = await apiCall(baseUrl, '/overtime/records', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        shift_id: 1,
        policy_id: policyId,
        overtime_date: '2026-11-25',
        overtime_type: 'planned',
        timing_category: 'after_shift',
        planned_start_at: '2026-11-25T16:30:00.000Z',
        planned_end_at: '2026-11-25T16:45:00.000Z',
      },
    });
    assert.equal(otTooShort.status, 400, 'Overtime below policy min_overtime_minutes must be rejected');

    // Planned OT 16:00-18:30 with Shift 1 (08:00-16:30) => 30m normal overlap excluded, 120m net OT
    const otCreate = await apiCall(baseUrl, '/overtime/records', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        shift_id: 1,
        operation_id: 2,
        product_id: 1,
        production_order_id: 1,
        workstation: 'WS-11B',
        policy_id: policyId,
        overtime_date: '2026-11-25',
        overtime_type: 'planned',
        timing_category: 'after_shift',
        planned_start_at: '2026-11-25T16:00:00.000Z',
        planned_end_at: '2026-11-25T18:30:00.000Z',
        reason: 'Urgent shipment deadline',
      },
    });
    assert.equal(otCreate.status, 201, `Create OT failed: ${JSON.stringify(otCreate.json)}`);
    const otId = otCreate.json.data.id;
    assert.equal(otCreate.json.data.planned_minutes, 120, 'Normal shift overlap (30m) must be excluded from net OT minutes');

    // Duplicate/overlapping OT rejected with 409
    const otOverlap = await apiCall(baseUrl, '/overtime/records', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 11,
        shift_id: 1,
        policy_id: policyId,
        overtime_date: '2026-11-25',
        overtime_type: 'planned',
        timing_category: 'after_shift',
        planned_start_at: '2026-11-25T17:30:00.000Z',
        planned_end_at: '2026-11-25T19:00:00.000Z',
      },
    });
    assert.equal(otOverlap.status, 409, 'Overlapping overtime for same employee must be rejected with 409');

    // Cannot record actuals on unapproved planned OT
    const otActualBeforeApprove = await apiCall(baseUrl, `/overtime/records/${otId}/actual`, {
      method: 'POST',
      token: 'admin',
      body: { actual_start_at: '2026-11-25T16:30:00.000Z', actual_end_at: '2026-11-25T18:30:00.000Z' },
    });
    assert.equal(otActualBeforeApprove.status, 400);

    // Approve OT
    const otApprove = await apiCall(baseUrl, `/overtime/records/${otId}/decision`, {
      method: 'POST',
      token: 'admin',
      body: { decision: 'approve', decision_notes: 'Approved by floor manager' },
    });
    assert.equal(otApprove.status, 200);
    assert.equal(otApprove.json.data.status, 'approved');

    // Simulated hardware event inside approved OT window (17:15) must tag overtime_record_id
    const evDuringOt = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-DURING-OVERTIME',
        hardware_id: 'HW-11',
        quantity: 10,
        event_timestamp: '2026-11-25T17:15:00.000Z',
      },
    });
    assert.equal(evDuringOt.status, 201);
    assert.equal(evDuringOt.json.data.overtime_record_id, otId, 'Hardware event inside approved OT window must link to overtime_record_id');

    // Record actual OT execution with 15m OT downtime
    const otActual = await apiCall(baseUrl, `/overtime/records/${otId}/actual`, {
      method: 'POST',
      token: 'admin',
      body: {
        actual_start_at: '2026-11-25T16:30:00.000Z',
        actual_end_at: '2026-11-25T18:30:00.000Z',
        overtime_downtime_minutes: 15,
        mark_completed: true,
      },
    });
    assert.equal(otActual.status, 200);
    assert.equal(otActual.json.data.status, 'completed');
    assert.equal(otActual.json.data.actual_minutes, 120);

    // Post-work emergency OT (overnight crossing midnight) approved directly to completed
    const otEmergency = await apiCall(baseUrl, '/overtime/records', {
      method: 'POST',
      token: 'admin',
      body: {
        employee_id: 12,
        policy_id: policyId,
        overtime_date: '2026-11-25',
        overtime_type: 'emergency',
        timing_category: 'overnight',
        planned_start_at: '2026-11-25T23:00:00.000Z',
        planned_end_at: '2026-11-26T01:00:00.000Z',
        actual_start_at: '2026-11-25T23:00:00.000Z',
        actual_end_at: '2026-11-26T01:00:00.000Z',
        is_post_work_emergency: true,
        reason: 'Emergency chiller restart',
      },
    });
    assert.equal(otEmergency.status, 201);
    const otEmergApprove = await apiCall(baseUrl, `/overtime/records/${otEmergency.json.data.id}/decision`, {
      method: 'POST',
      token: 'admin',
      body: { decision: 'approve', decision_notes: 'Post-work emergency verified' },
    });
    assert.equal(otEmergApprove.status, 200);
    assert.equal(otEmergApprove.json.data.status, 'completed');

    // Overtime audit history, analytics report & Excel/PDF exports
    const otHist = await apiCall(baseUrl, `/overtime/records/${otId}/history`, { token: 'admin' });
    assert.equal(otHist.status, 200);
    assert.ok(otHist.json.data.length >= 3, 'Overtime history must record creation, approval, and actual execution');

    const otReport = await apiCall(baseUrl, '/overtime/reports?start_date=2026-11-25&end_date=2026-11-25', { token: 'admin' });
    assert.equal(otReport.status, 200);
    const emp11Row = otReport.json.data.employees.find((e: any) => e.employee_id === 11);
    assert.ok(emp11Row, 'Overtime report must include Employee 11');
    assert.equal(emp11Row.overtime_output_qty, 10);
    assert.equal(emp11Row.overtime_downtime_minutes, 15);
    assert.equal(emp11Row.eligible_overtime_minutes, 105);

    const otXlsx = await apiCall(baseUrl, '/overtime/reports/export?format=xlsx&start_date=2026-11-25&end_date=2026-11-25', { token: 'admin' });
    assert.equal(otXlsx.status, 200);
    assert.ok(otXlsx.contentType.includes('spreadsheetml'), 'XLSX export must return spreadsheet content type');
    assert.ok(otXlsx.buffer && otXlsx.buffer.length > 100);

    const otPdf = await apiCall(baseUrl, '/overtime/reports/export?format=pdf&start_date=2026-11-25&end_date=2026-11-25', { token: 'admin' });
    assert.equal(otPdf.status, 200);
    assert.ok(otPdf.contentType.includes('application/pdf'), 'PDF export must return application/pdf');
    assert.ok(otPdf.buffer && otPdf.buffer.toString('utf8', 0, 5) === '%PDF-');

    // -----------------------------------------------------------------------
    // G. ADDITIONAL SECTION 10 EDGE CASES:
    //    - Transfer non-active (409) & inactive operation (400)
    //    - Invalid/Future timestamp & Inactive operation exceptions
    //    - Manual exception resolution with update_hardware_mapping + history + discard lock (409)
    //    - Shared workstation downtime & department overlap (409) & PUT downtime overlap (409)
    //    - Performance evaluation: gross_output vs accepted_output + shared workstation deduplication + shift breakdown
    // -----------------------------------------------------------------------
    // Transfer already-transferred assignment rejected with 409
    const reTransferBlocked = await apiCall(baseUrl, `/assignments/${a1Id}/transfer`, {
      method: 'POST',
      token: 'admin',
      body: { operation_id: 2 },
    });
    assert.equal(reTransferBlocked.status, 409, 'Re-transferring an already transferred assignment must return 409');

    // Transfer to inactive operation rejected with 400
    const transferToInactiveOp = await apiCall(baseUrl, `/assignments/${a2Id}/transfer`, {
      method: 'POST',
      token: 'admin',
      body: { operation_id: 3 },
    });
    assert.equal(transferToInactiveOp.status, 400, 'Transferring to an inactive operation must return 400');

    // Invalid / future timestamp persisted to exception queue (NOT silently discarded)
    const badTsEv = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-BAD-TIMESTAMP',
        hardware_id: 'HW-11',
        quantity: 2,
        event_timestamp: 'not-a-valid-date',
      },
    });
    assert.equal(badTsEv.json.exception_queued, true, 'Invalid timestamp must be logged to exception queue');
    assert.equal(badTsEv.json.data.processing_status, 'exception_invalid_timestamp');

    const futureTsEv = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-FUTURE-TIMESTAMP',
        hardware_id: 'HW-11',
        quantity: 1,
        event_timestamp: new Date(Date.now() + 3600_000).toISOString(),
      },
    });
    assert.equal(futureTsEv.json.exception_queued, true, 'Future timestamp (>5m ahead) must be logged to exception queue');
    assert.equal(futureTsEv.json.data.processing_status, 'exception_invalid_timestamp');

    // Explicit inactive operation payload -> exception_invalid_operation
    const inactiveOpEv = await apiCall(baseUrl, '/hardware/simulate', {
      method: 'POST',
      token: 'admin',
      body: {
        event_uid: 'SIM-INACTIVE-OP',
        hardware_id: 'HW-11',
        operation_id: 3,
        quantity: 2,
        event_timestamp: '2026-11-25T14:20:00.000Z',
      },
    });
    assert.equal(inactiveOpEv.json.exception_queued, true, 'Inactive operation event must queue exception_invalid_operation');
    assert.equal(inactiveOpEv.json.data.processing_status, 'exception_invalid_operation');

    // Manual resolve of unknown hardware exception with employee_id + operation_id + update_hardware_mapping
    const resolveUnknown = await apiCall(baseUrl, `/hardware/exceptions/${unknownHwEv.json.data.id}/resolve`, {
      method: 'POST',
      token: 'admin',
      body: {
        action: 'resolve_accept',
        employee_id: 11,
        operation_id: 2,
        product_id: 1,
        workstation: 'WS-11B',
        update_hardware_mapping: true,
        resolution_notes: 'Verified spare counter HW-UNKNOWN-99 used by Asha',
      },
    });
    assert.equal(resolveUnknown.status, 200, `Manual resolve failed: ${JSON.stringify(resolveUnknown.json)}`);
    assert.equal(resolveUnknown.json.data.processing_status, 'resolved_accepted');
    assert.ok(
      state.hardware_device_mappings.some((m) => m.hardware_id === 'HW-UNKNOWN-99' && m.employee_id === 11),
      'update_hardware_mapping=true must persist new hardware mapping'
    );
    const resolveHist = await apiCall(baseUrl, `/hardware/exceptions/${unknownHwEv.json.data.id}/history`, { token: 'admin' });
    assert.equal(resolveHist.status, 200);
    assert.equal(resolveHist.json.data.length, 1);
    assert.ok(resolveHist.json.data[0].before_snapshot && resolveHist.json.data[0].after_snapshot, 'Resolution history must capture before & after snapshots');

    // Duplicate resolution rejected with 409
    const dupResolve = await apiCall(baseUrl, `/hardware/exceptions/${unknownHwEv.json.data.id}/resolve`, {
      method: 'POST',
      token: 'admin',
      body: { action: 'resolve_accept', employee_id: 11, operation_id: 2, resolution_notes: 'Duplicate' },
    });
    assert.equal(dupResolve.status, 409, 'Already resolved exception cannot be resolved twice');

    // Discard invalid timestamp event & verify re-resolving discarded returns 409
    const discardBadTs = await apiCall(baseUrl, `/hardware/exceptions/${badTsEv.json.data.id}/resolve`, {
      method: 'POST',
      token: 'admin',
      body: { action: 'discard', resolution_notes: 'Corrupted payload from test bench' },
    });
    assert.equal(discardBadTs.status, 200);
    assert.equal(discardBadTs.json.data.processing_status, 'resolved_discarded');
    const reResolveDiscarded = await apiCall(baseUrl, `/hardware/exceptions/${badTsEv.json.data.id}/resolve`, {
      method: 'POST',
      token: 'admin',
      body: { action: 'resolve_accept', employee_id: 11, operation_id: 2, resolution_notes: 'Try revive' },
    });
    assert.equal(reResolveDiscarded.status, 409, 'Discarded exception cannot be re-resolved');

    // Shared workstation downtime overlapping employee 11's 10:00-10:30 downtime (10:15-10:45 => union 45m, NOT 60m)
    const wsDt = await apiCall(baseUrl, '/downtime', {
      method: 'POST',
      token: 'admin',
      body: {
        scope_type: 'workstation',
        workstation: 'WS-11',
        downtime_category: 'unplanned',
        downtime_type: 'power_outage',
        start_at: '2026-11-25T10:15:00.000Z',
        end_at: '2026-11-25T10:45:00.000Z',
        duration_minutes: 30,
        reason: 'Feeder breaker trip on WS-11',
      },
    });
    assert.equal(wsDt.status, 201, `Shared workstation downtime failed: ${JSON.stringify(wsDt.json)}`);

    // Department downtime + overlap guard on POST /downtime
    const deptDt1 = await apiCall(baseUrl, '/downtime', {
      method: 'POST',
      token: 'admin',
      body: {
        scope_type: 'department',
        department_id: 2,
        downtime_category: 'planned',
        downtime_type: 'meeting_training',
        start_at: '2026-11-25T11:00:00.000Z',
        end_at: '2026-11-25T11:30:00.000Z',
        duration_minutes: 30,
        reason: 'Safety briefing',
      },
    });
    assert.equal(deptDt1.status, 201);
    const deptDtOverlap = await apiCall(baseUrl, '/downtime', {
      method: 'POST',
      token: 'admin',
      body: {
        scope_type: 'department',
        department_id: 2,
        downtime_category: 'planned',
        downtime_type: 'maintenance',
        start_at: '2026-11-25T11:15:00.000Z',
        end_at: '2026-11-25T11:45:00.000Z',
        duration_minutes: 30,
        reason: 'Overlapping dept maintenance',
      },
    });
    assert.equal(deptDtOverlap.status, 409, 'Overlapping department downtime must return 409');

    // PUT /downtime/:id overlap guard: create second non-overlapping employee 11 downtime (14:00-14:20), then try editing it to overlap 10:00-10:30
    const dtEmp2 = await apiCall(baseUrl, '/downtime', {
      method: 'POST',
      token: 'admin',
      body: {
        scope_type: 'employee',
        employee_id: 11,
        downtime_category: 'unplanned',
        downtime_type: 'changeover',
        start_at: '2026-11-25T14:00:00.000Z',
        end_at: '2026-11-25T14:20:00.000Z',
        duration_minutes: 20,
        reason: 'Thread change',
      },
    });
    assert.equal(dtEmp2.status, 201);
    const dtEditOverlap = await apiCall(baseUrl, `/downtime/${dtEmp2.json.data.id}`, {
      method: 'PUT',
      token: 'admin',
      body: {
        start_at: '2026-11-25T10:10:00.000Z',
        end_at: '2026-11-25T10:25:00.000Z',
      },
    });
    assert.equal(dtEditOverlap.status, 409, 'Editing downtime into an overlapping interval must return 409');

    // Verify rework post-rework scrap WIP transaction was logged for the 1 unit rejected after rework
    const scrapWip = state.wip_quantity_transactions.filter((w) => w.tx_type === 'component_qc_rejected');
    assert.equal(scrapWip.length, 1, 'Rejected-after-rework unit must post incremental component_qc_rejected WIP transaction');
    assert.equal(scrapWip[0].quantity, 1);

    // Performance evaluation report: verify BOTH gross_output (default) and accepted_output modes + non-overlapping downtime merge
    const perfGross = await apiCall(baseUrl, '/performance/reports?period=custom&start_date=2026-11-25&end_date=2026-11-25&employee_id=11&include_trends=false', {
      token: 'admin',
    });
    assert.equal(perfGross.status, 200, `Gross performance report failed: ${JSON.stringify(perfGross.json)}`);
    const rowGross = (perfGross.json.data?.records || perfGross.json.data || []).find((r: any) => Number(r.employee_id) === 11);
    assert.ok(rowGross, 'Employee 11 must appear in performance report');
    assert.equal(perfGross.json.data.policy.productivity_metric_mode, 'gross_output', 'Default productivity mode must be gross_output');
    assert.equal(rowGross.actual_productivity_pct, rowGross.gross_productivity_pct, 'gross_output mode must use gross_productivity_pct');
    // Employee 11 has: 10:00-10:30 emp downtime + 10:15-10:45 WS-11 shared downtime = 45m union + 14:00-14:20 emp downtime = 20m => 65m total (NOT 80m!)
    assert.equal(rowGross.approved_downtime_minutes, 65, 'Overlapping employee + shared workstation downtime must merge without double-deduction');
    assert.equal(rowGross.scheduled_working_minutes, 510, 'Scheduled gross shift minutes must be exposed');
    assert.equal(rowGross.scheduled_break_minutes, 30, 'Scheduled break minutes must be exposed');
    assert.equal(rowGross.eligible_available_productive_minutes, 415, 'Eligible productive minutes = 480 shift avail - 65 merged downtime');

    // Switch scoring policy to accepted_output and verify productivity uses accepted units rather than gross
    state.performance_scoring_policies.push({
      id: 1,
      policy_name: 'Accepted Output Mode',
      productivity_metric_mode: 'accepted_output',
      productivity_weight_pct: 60,
      quality_weight_pct: 40,
      min_sample_qty: 1,
      rework_penalty_factor: 0.25,
      is_active: true,
    });
    const perfAccepted = await apiCall(baseUrl, '/performance/reports?period=custom&start_date=2026-11-25&end_date=2026-11-25&employee_id=11&include_trends=false', {
      token: 'admin',
    });
    assert.equal(perfAccepted.status, 200);
    const rowAcc = (perfAccepted.json.data?.records || perfAccepted.json.data || []).find((r: any) => Number(r.employee_id) === 11);
    assert.ok(rowAcc, 'Employee 11 must appear in accepted_output performance report');
    assert.equal(perfAccepted.json.data.policy.productivity_metric_mode, 'accepted_output');
    assert.equal(rowAcc.actual_productivity_pct, rowAcc.accepted_productivity_pct, 'accepted_output mode must use accepted_productivity_pct');

    // -----------------------------------------------------------------------
    // H. GRANULAR RBAC ENFORCEMENT (LOW-PRIVILEGE VIEWER RECEIVES 403)
    // -----------------------------------------------------------------------
    const rbacChecks = await Promise.all([
      apiCall(baseUrl, '/shifts', { method: 'POST', token: 'viewer', body: { name: 'Unauth Shift' } }),
      apiCall(baseUrl, '/shifts/1/employees', { method: 'POST', token: 'viewer', body: { employee_id: 11 } }),
      apiCall(baseUrl, '/assignments', { method: 'POST', token: 'viewer', body: { employee_id: 11, operation_id: 1 } }),
      apiCall(baseUrl, `/assignments/${a2Id}/transfer`, { method: 'POST', token: 'viewer', body: { operation_id: 1 } }),
      apiCall(baseUrl, '/hardware/mappings', { method: 'POST', token: 'viewer', body: { hardware_id: 'HW-UNAUTH' } }),
      apiCall(baseUrl, `/hardware/exceptions/${inactiveOpEv.json.data.id}/resolve`, { method: 'POST', token: 'viewer', body: { action: 'discard' } }),
      apiCall(baseUrl, `/hardware/exceptions/${inactiveOpEv.json.data.id}/retry`, { method: 'POST', token: 'viewer' }),
      apiCall(baseUrl, '/downtime/start', { method: 'POST', token: 'viewer', body: { employee_id: 11 } }),
      apiCall(baseUrl, `/downtime/${dtId}/approve`, { method: 'POST', token: 'viewer', body: { decision: 'approve' } }),
      apiCall(baseUrl, '/quality-inspections', { method: 'POST', token: 'viewer', body: { employee_id: 11, operation_id: 1 } }),
      apiCall(baseUrl, `/quality-inspections/${qcId}/rework-complete`, { method: 'POST', token: 'viewer', body: { accepted_after_rework_qty: 1 } }),
      apiCall(baseUrl, `/quality-inspections/${qcId}/approve`, { method: 'POST', token: 'viewer', body: {} }),
      apiCall(baseUrl, '/overtime/policies', { method: 'POST', token: 'viewer', body: { policy_name: 'Unauth' } }),
      apiCall(baseUrl, `/overtime/records/${otId}/decision`, { method: 'POST', token: 'viewer', body: { decision: 'approve' } }),
      apiCall(baseUrl, '/overtime/reports/export?format=xlsx', { token: 'viewer' }),
    ]);
    for (const r of rbacChecks) {
      assert.equal(r.status, 403, `Viewer must receive 403 Forbidden, got ${r.status}`);
    }
  } finally {
    server.close();
    setTestDbProvider(null);
    (store as any).findUserById = origFind;
    (store as any).getUserEffectivePermissions = origEff;
    (store as any).getRolePermissions = origRole;
    (store as any).getUserActiveRoles = origActive;
    (store as any).getRoleByCode = origRoleByCode;
  }
});

// ============================================================================
// TEST 4: PARTS D-I HARDENING — ASSIGNMENT PRIORITY/DATE, STATUS LOCKS,
//         DEPARTMENT COMPATIBILITY, SUPERVISOR SCOPING & QC INSPECTED_AT
// ============================================================================
test('Parts D-I Hardening: Priority/assignment_date persistence, 409 lock guards, department scope RBAC & inspected_at', async () => {
  const state = createWorkforceMockState();
  state.performance_employees.push({
    id: 14,
    emp_id: 'EMP-0014',
    first_name: 'Vikram',
    last_name: 'Packer',
    employee_type: 'Permanent',
    department_id: 2,
    department: 'Packing',
    designation: 'Packer',
    hardware_id: 'HW-14',
    is_active: true,
  });
  state.manufacturing_operations.push({
    id: 4,
    operation_code: 'OP-PACK',
    name: 'Box Packing',
    department_id: 2,
    uom: 'Piece',
    standard_time_minutes: 3,
    status: 'active',
  });

  const pool = createWorkforceMockPool(state);
  setTestDbProvider(async () => pool);

  const users: Record<string, any> = {
    admin: { id: 1, email: 'admin@nexora.test', role: 'admin', roles: ['admin'], permissions: ['*'] },
    supStitch: {
      id: 3,
      email: 'sup.stitch@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Stitching',
      permissions: ['operations.view', 'operations.assignments.manage', 'operations.quality.inspect'],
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
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const u = users[token];
    if (!u) return res.status(401).json({ success: false, message: 'Unauthorized' });
    req.user = { id: u.id, email: u.email, username: u.email, role: u.role, permissions: u.permissions };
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
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/operations-engine`;

  try {
    // 1. Invalid priority rejected with 400
    const badPriority = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'admin',
      body: { employee_id: 11, operation_id: 1, priority: 'critical' },
    });
    assert.equal(badPriority.status, 400);

    // 2. Department mismatch (Stitching emp 11 -> Packing op 4) rejected with 400
    const deptMismatch = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'admin',
      body: { employee_id: 11, operation_id: 4, department_id: 1 },
    });
    assert.equal(deptMismatch.status, 400);

    // 3. Supervisor cross-department assignment & QC rejected with 403
    const crossDeptAssign = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'supStitch',
      body: { employee_id: 14, operation_id: 4 },
    });
    assert.equal(crossDeptAssign.status, 403, 'Stitching supervisor must be blocked from assigning Packing employee');

    const crossDeptQc = await apiCall(baseUrl, '/quality-inspections', {
      method: 'POST',
      token: 'supStitch',
      body: {
        employee_id: 14,
        operation_id: 4,
        submitted_qty: 10,
        inspected_qty: 10,
        first_pass_accepted_qty: 10,
        rejected_qty: 0,
        rework_qty: 0,
      },
    });
    assert.equal(crossDeptQc.status, 403, 'Stitching supervisor must be blocked from creating QC inspection for Packing employee');

    // 4. Create assignment with priority + assignment_date, edit via PUT, transfer, then close & enforce 409 on locked edit/cancel
    const createAsn = await apiCall(baseUrl, '/assignments', {
      method: 'POST',
      token: 'supStitch',
      body: {
        employee_id: 11,
        department_id: 1,
        operation_id: 1,
        daily_target: 120,
        priority: 'high',
        assignment_date: '2026-12-01',
        start_at: '2026-12-01T08:00:00.000Z',
        remarks: 'Priority rush lot',
      },
    });
    assert.equal(createAsn.status, 201, `Supervisor create assignment failed: ${JSON.stringify(createAsn.json)}`);
    assert.equal(createAsn.json.data.priority, 'high');
    assert.equal(createAsn.json.data.assignment_date, '2026-12-01');
    const aId = createAsn.json.data.id;

    const editAsn = await apiCall(baseUrl, `/assignments/${aId}`, {
      method: 'PUT',
      token: 'supStitch',
      body: {
        priority: 'urgent',
        assignment_date: '2026-12-02',
        daily_target: 140,
      },
    });
    assert.equal(editAsn.status, 200, `Edit assignment failed: ${JSON.stringify(editAsn.json)}`);
    assert.equal(editAsn.json.data.priority, 'urgent');
    assert.equal(editAsn.json.data.assignment_date, '2026-12-02');

    // Transfer preserves/updates priority
    const transferAsn = await apiCall(baseUrl, `/assignments/${aId}/transfer`, {
      method: 'POST',
      token: 'supStitch',
      body: {
        operation_id: 2,
        transfer_at: '2026-12-02T12:00:00.000Z',
        priority: 'medium',
        assignment_date: '2026-12-02',
      },
    });
    assert.equal(transferAsn.status, 201);
    assert.equal(transferAsn.json.data.priority, 'medium');
    const newAsnId = transferAsn.json.data.id;

    // Transferred assignment cannot be edited via PUT (409)
    const editTransferred = await apiCall(baseUrl, `/assignments/${aId}`, {
      method: 'PUT',
      token: 'supStitch',
      body: { priority: 'low' },
    });
    assert.equal(editTransferred.status, 409);

    // Complete new assignment via /cancel with status='completed', then block further edit & cancel (409)
    const completeAsn = await apiCall(baseUrl, `/assignments/${newAsnId}/cancel`, {
      method: 'POST',
      token: 'supStitch',
      body: { status: 'completed', reason: 'Batch finished' },
    });
    assert.equal(completeAsn.status, 200);
    assert.equal(completeAsn.json.data.status, 'completed');

    const editCompleted = await apiCall(baseUrl, `/assignments/${newAsnId}`, {
      method: 'PUT',
      token: 'supStitch',
      body: { priority: 'high' },
    });
    assert.equal(editCompleted.status, 409, 'Completed assignment must reject PUT edits with 409');

    const cancelCompleted = await apiCall(baseUrl, `/assignments/${newAsnId}/cancel`, {
      method: 'POST',
      token: 'supStitch',
      body: { reason: 'Double close' },
    });
    assert.equal(cancelCompleted.status, 409, 'Completed assignment must reject duplicate close/cancel with 409');

    // 5. QC inspected_at persistence on POST & PUT
    const customInspDate = '2026-12-01T10:15:00.000Z';
    const qcCreate = await apiCall(baseUrl, '/quality-inspections', {
      method: 'POST',
      token: 'supStitch',
      body: {
        employee_id: 11,
        department_id: 1,
        operation_id: 1,
        submitted_qty: 30,
        inspected_qty: 30,
        first_pass_accepted_qty: 28,
        rejected_qty: 2,
        rework_qty: 0,
        defect_reason: 'Loose thread',
        inspected_at: customInspDate,
      },
    });
    assert.equal(qcCreate.status, 201);
    assert.equal(qcCreate.json.data.inspected_at, customInspDate);

    const updatedInspDate = '2026-12-02T14:30:00.000Z';
    const qcUpdate = await apiCall(baseUrl, `/quality-inspections/${qcCreate.json.data.id}`, {
      method: 'PUT',
      token: 'supStitch',
      body: {
        inspected_at: updatedInspDate,
        remarks: 'Updated inspection timestamp',
      },
    });
    assert.equal(qcUpdate.status, 200);
    assert.equal(qcUpdate.json.data.inspected_at, updatedInspDate);
  } finally {
    server.close();
    setTestDbProvider(null);
    (store as any).findUserById = origFind;
    (store as any).getUserEffectivePermissions = origEff;
    (store as any).getRolePermissions = origRole;
    (store as any).getUserActiveRoles = origActive;
    (store as any).getRoleByCode = origRoleByCode;
  }
});
