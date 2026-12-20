/**
 * NEXORA ERP — Phase 3 Verification Suite:
 * Hardware Button Integration, Strict Work-Cycle Gating, 1-Press-1-Unit Completion,
 * Double-Touch Bounce Protection, Pause-Excluded Cycle Duration, LED Feedback & Isolated Test Mode.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DISABLE_PG_FOR_TESTS = 'true';

import http from 'node:http';
import express, { Response, NextFunction } from 'express';
import { setTestDbProvider, DbPoolHandle, DbClientLike } from '../server/db';
import { createOperationsPerformanceRouter } from '../server/operationsPerformanceRoutes';
import performanceRouter, { setPerformanceDbProvider } from '../server/performanceRoutes';
import { securityConfig } from '../server/security/config';
import { store } from '../server/store';
import {
  computeCycleTiming,
  parsePauseHistory,
  formatCycleDurationSeconds,
} from '../server/services/hardwareWorkCompletionService';

interface Phase3MockState {
  departments: any[];
  performance_employees: any[];
  manufacturing_operations: any[];
  operation_standard_history: any[];
  manufacturing_shifts: any[];
  products: any[];
  work_orders: any[];
  employee_operation_assignments: any[];
  employee_assignment_history: any[];
  task_time_sessions: any[];
  hardware_device_mappings: any[];
  hardware_production_events: any[];
  employee_performance_events: any[];
  wip_quantity_transactions: any[];
  performance_scoring_policies: any[];
  employee_overtime_records: any[];
  manufacturing_audit_logs: any[];
  failNextCommit?: boolean;
}

function createPhase3State(): Phase3MockState {
  return {
    departments: [{ id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' }],
    performance_employees: [
      {
        id: 21,
        emp_id: 'EMP-0021',
        first_name: 'Meera',
        last_name: 'Patel',
        employee_type: 'full_time',
        department_id: 1,
        department: 'Stitching',
        designation: 'Senior Operator',
        hardware_id: 'BTN-101',
        is_active: true,
      },
      {
        id: 22,
        emp_id: 'EMP-0022',
        first_name: 'Arjun',
        last_name: 'Kumar',
        employee_type: 'full_time',
        department_id: 1,
        department: 'Stitching',
        designation: 'Operator',
        hardware_id: 'BTN-OFFLINE',
        is_active: true,
      },
      {
        id: 23,
        emp_id: 'EMP-0023',
        first_name: 'Kiran',
        last_name: 'Rao',
        employee_type: 'full_time',
        department_id: 1,
        department: 'Stitching',
        designation: 'Operator',
        hardware_id: 'BTN-203',
        is_active: true,
      },
    ],
    manufacturing_operations: [
      {
        id: 1,
        operation_code: 'WORK-A',
        name: 'Work A',
        department_id: 1,
        uom: 'Piece',
        standard_time_minutes: 1.5,
        status: 'active',
      },
    ],
    operation_standard_history: [
      {
        id: 1,
        operation_id: 1,
        product_id: null,
        standard_time_minutes: 1.5,
        uom: 'Piece',
        effective_from: '2025-01-01T00:00:00.000Z',
        effective_to: null,
      },
    ],
    manufacturing_shifts: [
      {
        id: 1,
        shift_code: 'DAY-A',
        name: 'Day Shift A',
        start_time: '08:00',
        end_time: '16:30',
        gross_minutes: 510,
        break_minutes: 30,
        available_productive_minutes: 480,
        is_overnight: false,
        working_days: [1, 2, 3, 4, 5, 6],
        breaks: [],
        is_active: true,
      },
    ],
    products: [{ id: 1, product_code: 'PRD-01', sku: 'PRD-01', name: 'Teddy Bear', status: 'active' }],
    work_orders: [{ id: 1, wo_number: 'WO-300', product_id: 1, planned_quantity: 50, completed_quantity: 0, status: 'in_progress' }],
    employee_operation_assignments: [],
    employee_assignment_history: [],
    task_time_sessions: [],
    hardware_device_mappings: [
      {
        id: 1,
        hardware_id: 'BTN-101',
        device_label: 'Station 101 Button',
        device_type: 'IoT-PushButton-v2',
        employee_id: 21,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        workstation: 'ST-101',
        is_active: true,
        notes: '',
        last_seen_at: null,
        last_sequence_number: null,
      },
      {
        id: 2,
        hardware_id: 'BTN-OFFLINE',
        device_label: 'Disabled Bench Button',
        device_type: 'IoT-PushButton-v2',
        employee_id: 22,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        workstation: 'ST-102',
        is_active: false,
        notes: 'Maintenance',
        last_seen_at: null,
        last_sequence_number: null,
      },
    ],
    hardware_production_events: [],
    employee_performance_events: [],
    wip_quantity_transactions: [],
    performance_scoring_policies: [
      {
        id: 1,
        policy_name: 'Default Policy',
        is_active: true,
        double_touch_protection_seconds: 30,
        hardware_debounce_seconds: 5,
      },
    ],
    employee_overtime_records: [],
    manufacturing_audit_logs: [],
    failNextCommit: false,
  };
}

function cloneStateSnapshot(state: Phase3MockState): string {
  return JSON.stringify({
    employee_operation_assignments: state.employee_operation_assignments,
    employee_assignment_history: state.employee_assignment_history,
    task_time_sessions: state.task_time_sessions,
    hardware_device_mappings: state.hardware_device_mappings,
    hardware_production_events: state.hardware_production_events,
    employee_performance_events: state.employee_performance_events,
    wip_quantity_transactions: state.wip_quantity_transactions,
    manufacturing_audit_logs: state.manufacturing_audit_logs,
  });
}

function restoreStateSnapshot(state: Phase3MockState, snapJson: string): void {
  const snap = JSON.parse(snapJson);
  state.employee_operation_assignments = snap.employee_operation_assignments;
  state.employee_assignment_history = snap.employee_assignment_history;
  state.task_time_sessions = snap.task_time_sessions;
  state.hardware_device_mappings = snap.hardware_device_mappings;
  state.hardware_production_events = snap.hardware_production_events;
  state.employee_performance_events = snap.employee_performance_events;
  state.wip_quantity_transactions = snap.wip_quantity_transactions;
  state.manufacturing_audit_logs = snap.manufacturing_audit_logs;
}

function createPhase3MockPool(state: Phase3MockState): DbPoolHandle {
  let seq = 100;
  let txSnapshot: string | null = null;

  const execQuery = async (rawSql: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const upper = sql.toUpperCase();

    if (upper === 'BEGIN') {
      txSnapshot = cloneStateSnapshot(state);
      return { rows: [] };
    }
    if (upper === 'COMMIT') {
      if (state.failNextCommit) {
        state.failNextCommit = false;
        throw new Error('Simulated PostgreSQL commit serialization failure');
      }
      txSnapshot = null;
      return { rows: [] };
    }
    if (upper === 'ROLLBACK') {
      if (txSnapshot) {
        restoreStateSnapshot(state, txSnapshot);
        txSnapshot = null;
      }
      return { rows: [] };
    }
    if (
      upper.startsWith('SAVEPOINT ') ||
      upper.startsWith('RELEASE SAVEPOINT ') ||
      upper.startsWith('ROLLBACK TO SAVEPOINT ') ||
      upper.startsWith('SELECT PG_ADVISORY_XACT_LOCK')
    ) {
      return { rows: [] };
    }

    // Auto-code max query
    if (upper.includes('AS MAX_NUM')) {
      return { rows: [{ max_num: ++seq }] };
    }

    // Audit log
    if (upper.startsWith('INSERT INTO MANUFACTURING_AUDIT_LOGS')) {
      const row = { id: ++seq, entity_type: params[3], entity_id: params[4], action: params[5], created_at: new Date().toISOString() };
      state.manufacturing_audit_logs.push(row);
      return { rows: [row] };
    }

    // Departments / shifts / operations / products / work_orders lookups
    if (upper.includes('FROM DEPARTMENTS')) {
      return { rows: state.departments };
    }
    if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) {
      return { rows: state.performance_scoring_policies };
    }
    if (upper.includes('FROM MANUFACTURING_CALENDAR_SETTINGS')) {
      return { rows: [] };
    }
    if (upper.includes('FROM MANUFACTURING_SHIFTS')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.manufacturing_shifts.filter((s) => s.id === Number(params[0])) };
      }
      return { rows: state.manufacturing_shifts };
    }
    if (upper.includes('FROM MANUFACTURING_OPERATIONS')) {
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.manufacturing_operations.filter((o) => o.id === Number(params[0])) };
      }
      return { rows: state.manufacturing_operations };
    }
    if (upper.includes('FROM OPERATION_STANDARD_HISTORY')) {
      return { rows: state.operation_standard_history.filter((h) => h.operation_id === Number(params[0])) };
    }
    if (upper.includes('FROM PRODUCTS')) {
      return { rows: state.products.filter((p) => p.id === Number(params[0])) };
    }
    if (upper.includes('FROM WORK_ORDERS')) {
      return { rows: state.work_orders.filter((w) => w.id === Number(params[0])) };
    }
    if (upper.includes('FROM EMPLOYEE_OVERTIME_RECORDS')) {
      return { rows: state.employee_overtime_records };
    }

    // Performance employees
    if (upper.includes('FROM PERFORMANCE_EMPLOYEES') && upper.startsWith('SELECT')) {
      if (upper.includes('COUNT(*)')) {
        return { rows: [{ cnt: state.performance_employees.filter((e) => e.is_active).length }] };
      }
      if (upper.includes('UPPER(TRIM(HARDWARE_ID)) = $1') && upper.includes('ID <> $2')) {
        const hw = String(params[0] || '').trim().toUpperCase();
        const exclId = params[1] ? Number(params[1]) : null;
        return {
          rows: state.performance_employees.filter(
            (e) =>
              String(e.hardware_id || '').trim().toUpperCase() === hw &&
              e.is_active === true &&
              (exclId === null || e.id !== exclId)
          ),
        };
      }
      if (upper.includes('UPPER(TRIM(HARDWARE_ID)) = UPPER(TRIM($1))')) {
        const hw = String(params[0] || '').trim().toUpperCase();
        const exclId = params[1] ? Number(params[1]) : null;
        return {
          rows: state.performance_employees.filter(
            (e) =>
              String(e.hardware_id || '').trim().toUpperCase() === hw &&
              e.is_active === true &&
              (exclId === null || e.id !== exclId)
          ),
        };
      }
      if (upper.includes('UPPER(TRIM(HARDWARE_ID)) = $1')) {
        const hw = String(params[0] || '').trim().toUpperCase();
        let matches = state.performance_employees.filter((e) => String(e.hardware_id || '').trim().toUpperCase() === hw);
        if (upper.includes('IS_ACTIVE = TRUE')) matches = matches.filter((e) => e.is_active === true);
        return { rows: matches };
      }
      if (upper.includes('WHERE EMP_ID = $1 OR ID = $2')) {
        return {
          rows: state.performance_employees.filter((e) => e.emp_id === String(params[0]) || e.id === Number(params[1])),
        };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.performance_employees.filter((e) => e.id === Number(params[0])) };
      }
      if (upper.includes('WHERE IS_ACTIVE = TRUE')) {
        return { rows: state.performance_employees.filter((e) => e.is_active === true) };
      }
      return { rows: state.performance_employees };
    }

    // Hardware device mappings
    if (upper.startsWith('INSERT INTO HARDWARE_DEVICE_MAPPINGS')) {
      const rec = {
        id: ++seq,
        hardware_id: params[0],
        device_label: params[1],
        device_type: 'Button Terminal',
        employee_id: params[2],
        operation_id: params[3],
        product_id: params[4],
        production_order_id: params[5],
        workstation: params[6],
        is_active: params[7],
        notes: params[8],
        updated_by: params[9],
        last_seen_at: null,
        last_sequence_number: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.hardware_device_mappings.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE HARDWARE_DEVICE_MAPPINGS SET DEVICE_TYPE')) {
      const m = state.hardware_device_mappings.find((x) => x.id === Number(params[1]));
      if (m) m.device_type = params[0];
      return { rows: m ? [m] : [] };
    }
    if (upper.startsWith('UPDATE HARDWARE_DEVICE_MAPPINGS SET LAST_SEEN_AT')) {
      const id = Number(params[params.length - 1]);
      const m = state.hardware_device_mappings.find((x) => x.id === id);
      if (m) {
        m.last_seen_at = new Date().toISOString();
        if (params.length === 2 && params[0] !== null && params[0] !== undefined) {
          m.last_sequence_number = Number(params[0]);
        }
      }
      return { rows: m ? [m] : [] };
    }
    if (upper.startsWith('UPDATE HARDWARE_DEVICE_MAPPINGS')) {
      const id = Number(params[9]);
      const m = state.hardware_device_mappings.find((x) => x.id === id);
      if (!m) return { rows: [] };
      m.device_label = params[0];
      m.employee_id = params[1];
      m.operation_id = params[2];
      m.product_id = params[3];
      m.production_order_id = params[4];
      m.workstation = params[5];
      m.is_active = params[6];
      m.notes = params[7];
      m.updated_by = params[8];
      return { rows: [m] };
    }
    if (upper.includes('FROM HARDWARE_DEVICE_MAPPINGS')) {
      if (upper.includes('UPPER(TRIM(HARDWARE_ID)) = $1')) {
        const hw = String(params[0] || '').trim().toUpperCase();
        return { rows: state.hardware_device_mappings.filter((m) => String(m.hardware_id || '').trim().toUpperCase() === hw) };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1 AND IS_ACTIVE = TRUE AND ID <> $2')) {
        return {
          rows: state.hardware_device_mappings.filter((m) => m.employee_id === Number(params[0]) && m.is_active === true && m.id !== Number(params[1])),
        };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1 AND IS_ACTIVE = TRUE')) {
        return { rows: state.hardware_device_mappings.filter((m) => m.employee_id === Number(params[0]) && m.is_active === true) };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.hardware_device_mappings.filter((m) => m.id === Number(params[0])) };
      }
      return { rows: state.hardware_device_mappings };
    }

    // Employee operation assignments
    if (upper.startsWith('INSERT INTO EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      const rec: any = {
        id: ++seq,
        assignment_code: params[0],
        employee_id: params[1],
        emp_id: params[2],
        department_id: params[3],
        product_id: params[4],
        operation_id: params[5],
        standard_time_version_id: params[6],
        hardware_id: params[7],
        production_order_id: params[8],
        workstation: params[9],
        shift_id: params[10],
        shift_name: params[11],
        supervisor_name: params[12],
        start_at: params[13],
        end_at: params[14],
        daily_target: params[15],
        assigned_qty: params[15],
        completed_qty: 0,
        remaining_qty: params[15],
        status: 'active',
        notes: params[16],
        assigned_by: params[17],
        priority: params[18],
        assignment_date: params[19],
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.employee_operation_assignments.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS SET ASSIGNED_QTY = $1')) {
      const a = state.employee_operation_assignments.find((x) => x.id === Number(params[1]));
      if (a) {
        a.assigned_qty = params[0];
        a.completed_qty = 0;
        a.remaining_qty = params[0];
      }
      return { rows: a ? [a] : [] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS SET COMPLETED_QTY = $1')) {
      const a = state.employee_operation_assignments.find((x) => x.id === Number(params[4]));
      if (a) {
        a.completed_qty = params[0];
        a.remaining_qty = params[1];
        if (params[2]) {
          a.status = 'completed';
          a.completed_at = params[3];
          a.end_at = a.end_at || params[3];
        }
        a.updated_at = new Date().toISOString();
      }
      return { rows: a ? [a] : [] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS SET STATUS = \'TRANSFERRED\'')) {
      const empId = Number(params[1]);
      for (const a of state.employee_operation_assignments) {
        if (a.employee_id === empId && a.status === 'active' && !a.end_at) {
          a.status = 'transferred';
          a.end_at = params[0];
        }
      }
      return { rows: [] };
    }
    if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      // Overlap check
      if (upper.includes('COALESCE(END_AT')) {
        const empId = Number(params[0]);
        const sMs = new Date(params[1]).getTime();
        const eMs = params[2] ? new Date(params[2]).getTime() : Infinity;
        return {
          rows: state.employee_operation_assignments.filter((a) => {
            if (a.employee_id !== empId || a.status !== 'active') return false;
            const aS = new Date(a.start_at).getTime();
            const aE = a.end_at ? new Date(a.end_at).getTime() : Infinity;
            return aS < eMs && aE > sMs;
          }),
        };
      }
      // Lock single assignment
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.employee_operation_assignments.filter((a) => a.id === Number(params[0])) };
      }
      // Hardware matching active assignment at eventTime
      if (upper.includes('A.START_AT <= $2::TIMESTAMPTZ')) {
        const empId = Number(params[0]);
        const tMs = new Date(params[1]).getTime();
        const rows = state.employee_operation_assignments
          .filter((a) => {
            if (a.employee_id !== empId) return false;
            if (!['active', 'transferred', 'completed'].includes(a.status)) return false;
            const sMs = new Date(a.start_at).getTime();
            const eMs = a.end_at ? new Date(a.end_at).getTime() : Infinity;
            return sMs <= tMs && eMs > tMs;
          })
          .map((a) => {
            const op = state.manufacturing_operations.find((o) => o.id === a.operation_id);
            return {
              ...a,
              operation_code: op?.operation_code || '',
              operation_name: op?.name || '',
              op_standard_time: op?.standard_time_minutes ?? 1,
              op_uom: op?.uom || 'Piece',
              op_status: op?.status || 'active',
            };
          });
        return { rows };
      }
      // Recent completed fallback check
      if (upper.includes("WHERE A.EMPLOYEE_ID = $1 AND A.STATUS = 'COMPLETED'")) {
        const rows = state.employee_operation_assignments
          .filter((a) => a.employee_id === Number(params[0]) && a.status === 'completed')
          .map((a) => {
            const op = state.manufacturing_operations.find((o) => o.id === a.operation_id);
            return {
              ...a,
              operation_code: op?.operation_code || '',
              operation_name: op?.name || '',
              op_standard_time: op?.standard_time_minutes ?? 1,
              op_uom: op?.uom || 'Piece',
              op_status: op?.status || 'active',
            };
          });
        return { rows: rows.slice(-1) };
      }
      // Live performance employee lookup (ANY($1::int[]))
      if (upper.includes('WHERE A.EMPLOYEE_ID = ANY($1::INT[])')) {
        const ids: number[] = Array.isArray(params[0]) ? params[0].map(Number) : [];
        const rows = state.employee_operation_assignments
          .filter((a) => ids.includes(a.employee_id) && ['active', 'completed'].includes(a.status))
          .sort((a, b) => (a.status === 'active' ? -1 : 1) || b.id - a.id)
          .map((a) => {
            const op = state.manufacturing_operations.find((o) => o.id === a.operation_id);
            return { ...a, operation_code: op?.operation_code, operation_name: op?.name };
          });
        return { rows };
      }
      return { rows: state.employee_operation_assignments };
    }

    if (upper.startsWith('INSERT INTO EMPLOYEE_ASSIGNMENT_HISTORY')) {
      const rec = { id: ++seq, assignment_id: params[0], employee_id: params[1], event_type: params[2] };
      state.employee_assignment_history.push(rec);
      return { rows: [rec] };
    }

    // Task time sessions (Work cycles)
    if (upper.startsWith('INSERT INTO TASK_TIME_SESSIONS')) {
      const isAutoNext = upper.includes('AUTO_STARTED_FROM_SESSION_ID');
      const rec: any = isAutoNext
        ? {
            id: ++seq,
            session_code: params[0],
            employee_id: params[1],
            assignment_id: params[2],
            product_id: params[3],
            operation_id: params[4],
            production_order_id: params[5],
            status: 'running',
            started_at: params[6],
            cycle_number: params[7],
            excluded_pause_seconds: 0,
            accumulated_active_seconds: 0,
            completed_qty: 0,
            auto_started_from_session_id: params[8],
            pause_history: [],
            notes: params[9],
            created_by: params[10],
          }
        : {
            id: ++seq,
            session_code: params[0],
            employee_id: params[1],
            assignment_id: params[2],
            product_id: params[3],
            operation_id: params[4],
            production_order_id: params[5],
            status: 'running',
            started_at: params[6],
            cycle_number: params[7],
            excluded_pause_seconds: 0,
            accumulated_active_seconds: 0,
            completed_qty: 0,
            pause_history: [],
            notes: params[8],
            created_by: params[9],
          };
      state.task_time_sessions.push(rec);
      return { rows: [rec] };
    }
    if (upper.startsWith('UPDATE TASK_TIME_SESSIONS SET STATUS = \'PAUSED\'')) {
      const s = state.task_time_sessions.find((x) => x.id === Number(params[2]));
      if (s) {
        s.status = 'paused';
        s.paused_at = params[0];
        s.pause_history = JSON.parse(params[1]);
      }
      return { rows: s ? [s] : [] };
    }
    if (upper.startsWith('UPDATE TASK_TIME_SESSIONS SET STATUS = \'RUNNING\'')) {
      const s = state.task_time_sessions.find((x) => x.id === Number(params[2]));
      if (s) {
        s.status = 'running';
        s.paused_at = null;
        s.excluded_pause_seconds = params[0];
        s.pause_history = JSON.parse(params[1]);
      }
      return { rows: s ? [s] : [] };
    }
    if (upper.startsWith('UPDATE TASK_TIME_SESSIONS SET STATUS = \'CANCELLED\'')) {
      const s = state.task_time_sessions.find((x) => x.id === Number(params[params.length - 1]));
      if (s) {
        s.status = 'cancelled';
        s.cancelled_at = new Date().toISOString();
      }
      return { rows: s ? [s] : [] };
    }
    if (upper.startsWith('UPDATE TASK_TIME_SESSIONS SET STATUS = \'COMPLETED\'')) {
      const s = state.task_time_sessions.find((x) => x.id === Number(params[7]));
      if (s) {
        s.status = 'completed';
        s.completed_at = params[0];
        s.completed_qty = params[1];
        s.excluded_pause_seconds = params[2];
        s.actual_productive_seconds = params[3];
        s.accumulated_active_seconds = params[4];
        s.completion_event_id = params[5];
        s.assignment_id = s.assignment_id ?? params[6];
      }
      return { rows: s ? [s] : [] };
    }
    if (upper.includes('FROM TASK_TIME_SESSIONS')) {
      if (upper.includes('COALESCE(MAX(CYCLE_NUMBER), 0)')) {
        const assignId = Number(params[0]);
        const maxCycle = state.task_time_sessions
          .filter((s) => s.assignment_id === assignId)
          .reduce((m, s) => Math.max(m, Number(s.cycle_number || 0)), 0);
        return { rows: [{ max_cycle: maxCycle }] };
      }
      if (upper.includes("WHERE ASSIGNMENT_ID = $1 AND STATUS = 'RUNNING'")) {
        return {
          rows: state.task_time_sessions.filter((s) => s.assignment_id === Number(params[0]) && s.status === 'running').slice(-1),
        };
      }
      if (upper.includes("WHERE ASSIGNMENT_ID = $1 AND STATUS = 'PAUSED'")) {
        return {
          rows: state.task_time_sessions.filter((s) => s.assignment_id === Number(params[0]) && s.status === 'paused').slice(-1),
        };
      }
      if (upper.includes("WHERE ASSIGNMENT_ID = $1 AND STATUS IN ('RUNNING', 'PAUSED')")) {
        return {
          rows: state.task_time_sessions
            .filter((s) => s.assignment_id === Number(params[0]) && ['running', 'paused'].includes(s.status))
            .slice(-1),
        };
      }
      if (upper.includes("WHERE EMPLOYEE_ID = $1 AND STATUS = 'RUNNING' AND ID <> $2")) {
        return {
          rows: state.task_time_sessions.filter((s) => s.employee_id === Number(params[0]) && s.status === 'running' && s.id !== Number(params[1])),
        };
      }
      if (upper.includes("WHERE EMPLOYEE_ID = $1 AND STATUS = 'RUNNING'")) {
        return {
          rows: state.task_time_sessions.filter((s) => s.employee_id === Number(params[0]) && s.status === 'running'),
        };
      }
      if (upper.includes('WHERE ID = $1')) {
        return { rows: state.task_time_sessions.filter((s) => s.id === Number(params[0])) };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = ANY($1::INT[])')) {
        const ids: number[] = Array.isArray(params[0]) ? params[0].map(Number) : [];
        return {
          rows: state.task_time_sessions
            .filter((s) => ids.includes(s.employee_id))
            .sort((a, b) => b.id - a.id),
        };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = $1')) {
        const empId = Number(params[0]);
        const assignId = Number(params[1]);
        const opId = Number(params[2]);
        const rank = (s: any) => (s.status === 'running' ? 0 : s.status === 'paused' ? 1 : 2);
        return {
          rows: state.task_time_sessions
            .filter((s) => s.employee_id === empId && (s.assignment_id === assignId || (s.assignment_id == null && s.operation_id === opId)))
            .sort((a, b) => rank(a) - rank(b) || b.id - a.id),
        };
      }
      return { rows: state.task_time_sessions };
    }

    // Hardware production events
    if (upper.startsWith('INSERT INTO HARDWARE_PRODUCTION_EVENTS')) {
      let rec: any = { id: ++seq, received_at: new Date().toISOString() };
      if (upper.includes('STANDARD_TIME_SNAPSHOT_MINUTES')) {
        rec = {
          ...rec,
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
          overtime_record_id: params[12],
          quantity: params[13],
          standard_time_snapshot_minutes: params[14],
          event_timestamp: params[15],
          processing_status: 'accepted',
          duplicate_status: 'unique',
          source: params[16],
        };
      } else if (upper.includes('EMPLOYEE_ID, EMP_ID, DEPARTMENT_ID, WORKSTATION')) {
        rec = {
          ...rec,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          emp_id: params[4],
          department_id: params[5],
          workstation: params[6],
          quantity: params[7],
          event_timestamp: params[8],
          processing_status: params[9],
          duplicate_status: 'unique',
          source: params[10],
          exception_reason: params[11],
        };
      } else if (upper.includes("'DUPLICATE_DEBOUNCE'")) {
        rec = {
          ...rec,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          emp_id: params[4],
          department_id: params[5],
          quantity: params[6],
          event_timestamp: params[7],
          processing_status: 'duplicate_debounce',
          duplicate_status: 'debounce_duplicate',
          source: params[8],
          exception_reason: params[9],
        };
      } else if (upper.includes("'INACTIVE_HARDWARE'")) {
        rec = {
          ...rec,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          employee_id: params[3],
          workstation: params[4],
          quantity: params[5],
          event_timestamp: params[6],
          processing_status: 'inactive_hardware',
          duplicate_status: 'unique',
          source: params[7],
          exception_reason: params[8],
        };
      } else if (upper.includes("'INVALID_HARDWARE'")) {
        rec = {
          ...rec,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          quantity: params[3],
          event_timestamp: params[4],
          processing_status: 'invalid_hardware',
          duplicate_status: 'unique',
          source: params[5],
          exception_reason: params[6],
        };
      } else if (upper.includes("'EXCEPTION_VALIDATION_ERROR'")) {
        rec = {
          ...rec,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          workstation: params[3],
          quantity: params[4],
          event_timestamp: params[5],
          processing_status: 'exception_validation_error',
          duplicate_status: 'unique',
          source: params[6],
          exception_reason: params[7],
        };
      } else {
        rec = {
          ...rec,
          event_uid: params[0],
          idempotency_key: params[1] || null,
          hardware_id: params[2],
          quantity: params[3],
          event_timestamp: params[4],
          processing_status: 'exception_validation_error',
          source: params[5],
          exception_reason: params[6],
        };
      }
      state.hardware_production_events.push(rec);
      return { rows: [rec] };
    }

    if (upper.startsWith('UPDATE HARDWARE_PRODUCTION_EVENTS SET DEVICE_ID =')) {
      const ev = state.hardware_production_events.find((e) => e.id === Number(params[10]));
      if (ev) {
        if (params[0] != null) ev.device_id = params[0];
        if (params[1] != null) ev.sequence_number = params[1];
        if (params[2] != null) ev.work_cycle_id = params[2];
        if (params[3] != null) ev.cycle_started_at = params[3];
        if (params[4] != null) ev.cycle_completed_at = params[4];
        if (params[5] != null) ev.excluded_pause_seconds = params[5];
        if (params[6] != null) ev.actual_duration_seconds = params[6];
        if (params[7] != null) ev.led_indicator = params[7];
        if (params[8] != null) ev.led_reason = params[8];
        ev.is_test_event = Boolean(params[9]);
      }
      return { rows: ev ? [ev] : [] };
    }

    if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS')) {
      if (upper.includes('WHERE EVENT_UID = $1 OR')) {
        const uid = String(params[0] || '');
        const ikey = String(params[1] || '');
        return {
          rows: state.hardware_production_events.filter(
            (e) => e.event_uid === uid || (ikey !== '' && e.idempotency_key === ikey)
          ),
        };
      }
      if (upper.includes('AND SEQUENCE_NUMBER = $2')) {
        const hw = String(params[0] || '').trim().toUpperCase();
        const sNum = Number(params[1]);
        return {
          rows: state.hardware_production_events.filter(
            (e) => String(e.hardware_id || '').trim().toUpperCase() === hw && Number(e.sequence_number) === sNum
          ),
        };
      }
      if (upper.includes('ABS(EXTRACT(EPOCH')) {
        const hw = String(params[0] || '').trim().toUpperCase();
        const tMs = new Date(params[1]).getTime();
        const winSecs = Number(params[2]);
        const hits = state.hardware_production_events
          .filter(
            (e) =>
              String(e.hardware_id || '').trim().toUpperCase() === hw &&
              ['accepted', 'resolved_accepted'].includes(e.processing_status) &&
              !e.is_test_event &&
              Math.abs(tMs - new Date(e.event_timestamp).getTime()) / 1000 < winSecs
          )
          .sort((a, b) => new Date(b.event_timestamp).getTime() - new Date(a.event_timestamp).getTime());
        return { rows: hits.slice(0, 1) };
      }
      if (upper.includes('WHERE EMPLOYEE_ID = ANY($1::INT[])')) {
        const ids: number[] = Array.isArray(params[0]) ? params[0].map(Number) : [];
        const rows = state.hardware_production_events
          .filter((e) => ids.includes(e.employee_id) && ['accepted', 'resolved_accepted'].includes(e.processing_status) && !e.is_test_event)
          .sort((a, b) => new Date(b.event_timestamp).getTime() - new Date(a.event_timestamp).getTime() || b.id - a.id);
        return { rows };
      }
      return { rows: state.hardware_production_events };
    }

    // Employee performance events (Live monitor / summary / simulate)
    if (upper.startsWith('INSERT INTO EMPLOYEE_PERFORMANCE_EVENTS')) {
      if (upper.includes('VALUES ($1, NOW(), NOW()')) {
        const rec = {
          id: ++seq,
          emp_id: params[0],
          event_timestamp: new Date().toISOString(),
          created_at: new Date().toISOString(),
          source: params[1],
          device_id: params[2],
          idempotency_key: params[3],
          recorded_by_user_id: params[4],
          notes: params[5],
        };
        state.employee_performance_events.push(rec);
        return { rows: [rec] };
      }
      const rec = {
        id: ++seq,
        emp_id: params[0],
        event_timestamp: params[1],
        created_at: new Date().toISOString(),
        source: params[2],
        device_id: params[3],
        idempotency_key: params[4],
        notes: params[5],
      };
      if (!state.employee_performance_events.some((e) => e.idempotency_key && e.idempotency_key === rec.idempotency_key)) {
        state.employee_performance_events.push(rec);
      }
      return { rows: [rec] };
    }
    if (upper.includes('FROM EMPLOYEE_PERFORMANCE_EVENTS')) {
      if (upper.includes('WHERE IDEMPOTENCY_KEY = $1')) {
        return { rows: state.employee_performance_events.filter((e) => e.idempotency_key === params[0]) };
      }
      if (upper.includes('GROUP BY EMP_ID')) {
        const byEmp = new Map<string, any>();
        for (const e of state.employee_performance_events) {
          if (String(e.source || '').toUpperCase() === 'TEST_MODE') continue;
          const prev = byEmp.get(e.emp_id) || {
            emp_id: e.emp_id,
            total_count: 0,
            today_count: 0,
            week_count: 0,
            month_count: 0,
            last_event_timestamp: null,
          };
          prev.total_count += 1;
          prev.today_count += 1;
          prev.week_count += 1;
          prev.month_count += 1;
          if (!prev.last_event_timestamp || new Date(e.event_timestamp) > new Date(prev.last_event_timestamp)) {
            prev.last_event_timestamp = e.event_timestamp;
          }
          byEmp.set(e.emp_id, prev);
        }
        return { rows: Array.from(byEmp.values()) };
      }
      if (upper.includes('AS TODAY_EVENTS')) {
        const nonTest = state.employee_performance_events.filter((e) => String(e.source || '').toUpperCase() !== 'TEST_MODE');
        return {
          rows: [
            {
              today_events: nonTest.length,
              today_hardware_events: nonTest.filter((e) => e.source === 'HARDWARE').length,
              today_simulated_events: nonTest.filter((e) => e.source === 'SIMULATED').length,
              active_today_employees: new Set(nonTest.map((e) => e.emp_id)).size,
            },
          ],
        };
      }
      if (upper.includes('LIMIT 1')) {
        const nonTest = state.employee_performance_events
          .filter((e) => String(e.source || '').toUpperCase() !== 'TEST_MODE')
          .sort((a, b) => new Date(b.event_timestamp).getTime() - new Date(a.event_timestamp).getTime());
        const latest = nonTest[0];
        if (!latest) return { rows: [] };
        const emp = state.performance_employees.find((p) => p.emp_id === latest.emp_id);
        return { rows: [{ ...latest, first_name: emp?.first_name || '', last_name: emp?.last_name || '', department: emp?.department || '' }] };
      }
      return { rows: state.employee_performance_events.filter((e) => String(e.source || '').toUpperCase() !== 'TEST_MODE') };
    }

    // WIP ledger transactions
    if (upper.startsWith('INSERT INTO WIP_QUANTITY_TRANSACTIONS')) {
      const rec = {
        id: ++seq,
        tx_code: params[0],
        production_order_id: params[1],
        product_id: params[2],
        operation_id: params[3],
        employee_id: params[4],
        tx_type: 'component_completed',
        quantity: params[5],
        source_event_id: params[6],
        reference_id: params[7],
      };
      state.wip_quantity_transactions.push(rec);
      return { rows: [rec] };
    }

    return { rows: [] };
  };

  return {
    query: execQuery as any,
    connect: async (): Promise<DbClientLike> => ({
      query: execQuery as any,
      release: () => {},
    }),
  };
}

async function startPhase3TestServer(state: Phase3MockState) {
  const pool = createPhase3MockPool(state);
  setTestDbProvider(async () => pool);
  setPerformanceDbProvider(async () => pool);
  securityConfig.hardwareDeviceToken = 'phase3-test-gateway-token-999';

  store.upsertUser?.({
    id: 1,
    email: 'admin@nexora.local',
    username: 'admin',
    name: 'Admin User',
    role: 'super_admin',
    is_active: true,
    permissions: ['*'],
  } as any);

  const authenticateToken = (req: any, res: Response, next: NextFunction) => {
    if (req.headers['x-test-user'] === 'admin' || req.headers['authorization'] === 'Bearer admin') {
      req.user = { id: 1, email: 'admin@nexora.local', role: 'super_admin', username: 'admin' };
      return next();
    }
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  };

  const requirePermission = () => (_req: any, _res: Response, next: NextFunction) => next();

  const app = express();
  app.use(express.json());
  app.use('/api/operations-engine', createOperationsPerformanceRouter({ authenticateToken, requirePermission }));
  app.use('/api/performance', (req: any, _res, next) => {
    if (req.headers['x-test-user'] === 'admin' || req.headers['authorization'] === 'Bearer admin') {
      req.user = { id: 1, email: 'admin@nexora.local', role: 'super_admin', username: 'admin' };
    }
    next();
  }, performanceRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const rootUrl = `http://127.0.0.1:${addr.port}`;

  return {
    rootUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      setTestDbProvider(null);
      setPerformanceDbProvider(null);
    },
  };
}

async function reqJson(rootUrl: string, urlPath: string, opts: { method?: string; headers?: Record<string, string>; body?: any } = {}) {
  const res = await fetch(`${rootUrl}${urlPath}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('Phase 3 Unit: computeCycleTiming & formatCycleDurationSeconds exclude pause duration and reject invalid timing', () => {
  const valid = computeCycleTiming({
    startedAt: '2026-12-01T08:00:00.000Z',
    completedAt: '2026-12-01T08:01:35.000Z', // 95s total
    excludedPauseSeconds: 20,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.totalElapsedSeconds, 95);
  assert.equal(valid.excludedPauseSeconds, 20);
  assert.equal(valid.actualProductiveSeconds, 75);
  assert.equal(formatCycleDurationSeconds(75), '1m 15s');

  const fromHistory = computeCycleTiming({
    startedAt: '2026-12-01T08:00:00.000Z',
    completedAt: '2026-12-01T08:01:00.000Z',
    pauseHistory: [{ paused_at: '2026-12-01T08:00:10.000Z', resumed_at: '2026-12-01T08:00:25.000Z' }],
  });
  assert.equal(fromHistory.valid, true);
  assert.equal(fromHistory.excludedPauseSeconds, 15);
  assert.equal(fromHistory.actualProductiveSeconds, 45);
  assert.equal(parsePauseHistory('[{"paused_at":"2026-01-01T00:00:00Z"}]').length, 1);

  const beforeStart = computeCycleTiming({
    startedAt: '2026-12-01T08:05:00.000Z',
    completedAt: '2026-12-01T08:04:00.000Z',
  });
  assert.equal(beforeStart.valid, false);
  assert.equal(beforeStart.processingStatus, 'rejected_inconsistent_timing');

  const missingStart = computeCycleTiming({
    startedAt: null,
    completedAt: '2026-12-01T08:04:00.000Z',
  });
  assert.equal(missingStart.valid, false);
});

test('Phase 3 E2E: Hardware ID mapping uniqueness, disabled/invalid device guards, work-cycle gating, bounce protection, auto next-cycle, rollback & isolated test mode', async () => {
  const state = createPhase3State();
  const srv = await startPhase3TestServer(state);
  const hwHeaders = { 'x-device-token': 'phase3-test-gateway-token-999' };
  const adminHeaders = { 'x-test-user': 'admin' };

  try {
    // 1. Unauthorized token must return 401 + Red LED
    const unauth = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      body: { hardware_id: 'BTN-101' },
    });
    assert.equal(unauth.status, 401);
    assert.equal(unauth.json.led_indicator, 'red');
    assert.equal(unauth.json.db_committed, false);

    // 2. Hardware ID 1-to-1 cross-table uniqueness check
    const dupHwMap = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/mappings', {
      method: 'POST',
      headers: adminHeaders,
      body: { hardware_id: 'BTN-203', employee_id: 21, device_label: 'Conflict' },
    });
    assert.equal(dupHwMap.status, 409, 'Hardware ID assigned to active employee EMP-0023 must reject mapping to another employee');

    // 3. Invalid / unregistered hardware press -> Red LED + zero unit increment
    const invalidHw = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: { hardware_id: 'BTN-UNKNOWN', event_id: 'evt-invalid-1' },
    });
    assert.equal(invalidHw.status, 404);
    assert.equal(invalidHw.json.led_indicator, 'red');
    assert.equal(state.wip_quantity_transactions.length, 0);

    // 4. Inactive / disabled hardware press -> Red LED + zero unit increment
    const disabledHw = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: { hardware_id: 'BTN-OFFLINE', event_id: 'evt-disabled-1' },
    });
    assert.equal(disabledHw.status, 400);
    assert.equal(disabledHw.json.led_indicator, 'red');
    assert.equal(disabledHw.json.data.processing_status, 'inactive_hardware');

    // 5. Reject quantity != 1 in strict hardware mode (1 press = 1 unit)
    const multiQty = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: { hardware_id: 'BTN-101', quantity: 5, event_id: 'evt-qty-5' },
    });
    assert.equal(multiQty.status, 400);
    assert.equal(multiQty.json.led_indicator, 'red');

    // 6. Create Assignment (assigned_qty = 2, Work A, Order #1) at T0 - 1h
    const t0Ms = Date.now() - 10 * 60 * 1000; // 10 minutes ago
    const isoAt = (offsetSec: number) => new Date(t0Ms + offsetSec * 1000).toISOString();

    const assignRes = await reqJson(srv.rootUrl, '/api/operations-engine/assignments', {
      method: 'POST',
      headers: adminHeaders,
      body: {
        employee_id: 21,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        shift_id: 1,
        start_at: isoAt(-60),
        assigned_qty: 2,
      },
    });
    assert.equal(assignRes.status, 201);
    const assignId = assignRes.json.data.id;
    assert.equal(Number(assignRes.json.data.assigned_qty), 2);

    // 7. Press BEFORE Start Work -> Rejected (not started -> Red LED, completed_qty stays 0)
    const beforeStartPress = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: { hardware_id: 'BTN-101', event_id: 'evt-before-start', timestamp: isoAt(5) },
    });
    assert.equal(beforeStartPress.status, 409);
    assert.equal(beforeStartPress.json.led_indicator, 'red');
    assert.equal(beforeStartPress.json.data.processing_status, 'rejected_no_active_cycle');

    // 8. Start Work -> Pause -> Press while PAUSED -> Rejected
    const start1 = await reqJson(srv.rootUrl, `/api/operations-engine/assignments/${assignId}/start-work`, {
      method: 'POST',
      headers: adminHeaders,
      body: { started_at: isoAt(0) },
    });
    assert.equal(start1.status, 201);

    const pause1 = await reqJson(srv.rootUrl, `/api/operations-engine/assignments/${assignId}/pause-work`, {
      method: 'POST',
      headers: adminHeaders,
      body: { paused_at: isoAt(10), reason: 'Thread change' },
    });
    assert.equal(pause1.status, 200);

    const whilePaused = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: { hardware_id: 'BTN-101', event_id: 'evt-while-paused', timestamp: isoAt(20) },
    });
    assert.equal(whilePaused.status, 409);
    assert.equal(whilePaused.json.led_indicator, 'red');
    assert.equal(whilePaused.json.data.processing_status, 'rejected_paused_cycle');

    // 9. Cancel Check: Resume -> Cancel -> Press after CANCEL -> Rejected
    const resumeTemp = await reqJson(srv.rootUrl, `/api/operations-engine/assignments/${assignId}/resume-work`, {
      method: 'POST',
      headers: adminHeaders,
      body: { resumed_at: isoAt(30) },
    });
    assert.equal(resumeTemp.status, 200);
    const cancelRes = await reqJson(srv.rootUrl, `/api/operations-engine/assignments/${assignId}/cancel-work`, {
      method: 'POST',
      headers: adminHeaders,
      body: { reason: 'Reset cycle check' },
    });
    assert.equal(cancelRes.status, 200);
    const afterCancel = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: { hardware_id: 'BTN-101', event_id: 'evt-after-cancel', timestamp: isoAt(35) },
    });
    assert.equal(afterCancel.status, 409);
    assert.equal(afterCancel.json.led_indicator, 'red');
    assert.equal(afterCancel.json.data.processing_status, 'rejected_cancelled_cycle');

    // 10. Genuine Work Cycle #1: Start (t0+40) -> Pause 20s (t0+50..t0+70) -> Press (t0+135 => 95s - 20s = 75s productive)
    const startGenuine = await reqJson(srv.rootUrl, `/api/operations-engine/assignments/${assignId}/start-work`, {
      method: 'POST',
      headers: adminHeaders,
      body: { started_at: isoAt(40) },
    });
    assert.equal(startGenuine.status, 201);
    await reqJson(srv.rootUrl, `/api/operations-engine/assignments/${assignId}/pause-work`, {
      method: 'POST',
      headers: adminHeaders,
      body: { paused_at: isoAt(50), reason: 'Bobbin swap' },
    });
    await reqJson(srv.rootUrl, `/api/operations-engine/assignments/${assignId}/resume-work`, {
      method: 'POST',
      headers: adminHeaders,
      body: { resumed_at: isoAt(70) },
    });

    const press1 = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: {
        hardware_id: 'BTN-101',
        event_id: 'evt-unit-1',
        sequence_number: 501,
        timestamp: isoAt(135),
      },
    });
    assert.equal(press1.status, 201, `Expected 201, got ${JSON.stringify(press1.json)}`);
    assert.equal(press1.json.led_indicator, 'green');
    assert.equal(press1.json.db_committed, true);
    assert.equal(press1.json.data.assignment_progress.completed_qty, 1);
    assert.equal(press1.json.data.assignment_progress.remaining_qty, 1);
    assert.equal(press1.json.data.assignment_progress.status, 'active');
    assert.equal(press1.json.data.work_cycle.excluded_pause_seconds, 20);
    assert.equal(press1.json.data.work_cycle.actual_duration_seconds, 75);
    assert.ok(press1.json.data.work_cycle.next_cycle_id, 'Next work cycle #2 must start automatically');
    assert.equal(press1.json.data.work_cycle.next_cycle_started_at, isoAt(135));
    assert.equal(state.wip_quantity_transactions.length, 1);

    // 11. Double-touch bounce protection (15s later < 30s default window) -> 429 + Red LED, completed_qty unchanged
    const bouncePress = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: {
        hardware_id: 'BTN-101',
        event_id: 'evt-bounce-1',
        sequence_number: 502,
        timestamp: isoAt(150),
      },
    });
    assert.equal(bouncePress.status, 429);
    assert.equal(bouncePress.json.led_indicator, 'red');
    assert.equal(bouncePress.json.is_duplicate, true);
    assert.equal(state.employee_operation_assignments[0].completed_qty, 1);

    // 12. Idempotent retry by sequence_number / event_id -> returns 200 is_duplicate without double-counting
    const retrySeq = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: {
        hardware_id: 'BTN-101',
        event_id: 'evt-retry-diff-uid',
        sequence_number: 501,
        timestamp: isoAt(135),
      },
    });
    assert.equal(retrySeq.status, 200);
    assert.equal(retrySeq.json.is_duplicate, true);
    assert.equal(retrySeq.json.led_indicator, 'green');
    assert.equal(state.employee_operation_assignments[0].completed_qty, 1);

    // 13. Simulated DB Commit Failure -> Rolls back cleanly, returns 500 + Red LED, db_committed = false
    state.failNextCommit = true;
    const dbFailPress = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: {
        hardware_id: 'BTN-101',
        event_id: 'evt-db-fail',
        sequence_number: 503,
        timestamp: isoAt(200),
      },
    });
    assert.equal(dbFailPress.status, 500);
    assert.equal(dbFailPress.json.led_indicator, 'red');
    assert.equal(dbFailPress.json.db_committed, false);
    assert.equal(state.employee_operation_assignments[0].completed_qty, 1, 'Rollback must preserve completed_qty = 1');

    // 14. Isolated Hardware Test Mode MUST NOT alter real completed_qty or summary counts
    const testPing = await reqJson(srv.rootUrl, '/api/performance/events/simulate', {
      method: 'POST',
      headers: adminHeaders,
      body: { employee_id: 'EMP-0021', test_mode: true, notes: 'Bench button test' },
    });
    assert.equal(testPing.status, 201);
    assert.equal(testPing.json.is_test_event, true);
    assert.equal(testPing.json.led_indicator, 'green');

    const opTestPing = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/simulate', {
      method: 'POST',
      headers: adminHeaders,
      body: { hardware_id: 'BTN-101', test_mode: true },
    });
    assert.equal(opTestPing.status, 200);
    assert.equal(opTestPing.json.led_indicator, 'green');
    assert.equal(opTestPing.json.data.is_test_event, true);
    assert.equal(state.employee_operation_assignments[0].completed_qty, 1, 'Isolated test mode must not change completed_qty');

    const summaryRes = await reqJson(srv.rootUrl, '/api/performance/summary', { headers: adminHeaders });
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.json.data.today_work_events, 1, 'Test mode pings must be excluded from official today_work_events');

    // 15. Complete Final Unit (#2 at t0+210 => 75s after Cycle #2 started at t0+135) -> Completes Assignment
    const press2 = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: {
        hardware_id: 'BTN-101',
        event_id: 'evt-unit-2',
        sequence_number: 504,
        timestamp: isoAt(210),
      },
    });
    assert.equal(press2.status, 201);
    assert.equal(press2.json.led_indicator, 'green');
    assert.equal(press2.json.data.assignment_progress.completed_qty, 2);
    assert.equal(press2.json.data.assignment_progress.remaining_qty, 0);
    assert.equal(press2.json.data.assignment_progress.status, 'completed');
    assert.equal(press2.json.data.assignment_progress.reached_target, true);
    assert.equal(press2.json.data.work_cycle.next_cycle_id, null, 'No Cycle #3 should auto-start after target reached');

    // 16. Press AFTER assignment completed -> Rejected (Red LED)
    const afterDone = await reqJson(srv.rootUrl, '/api/operations-engine/hardware/events', {
      method: 'POST',
      headers: hwHeaders,
      body: {
        hardware_id: 'BTN-101',
        event_id: 'evt-after-done',
        sequence_number: 505,
        timestamp: isoAt(260),
      },
    });
    assert.equal(afterDone.status, 409);
    assert.equal(afterDone.json.led_indicator, 'red');
    assert.equal(afterDone.json.data.processing_status, 'rejected_assignment_completed');

    // 17. Live monitor data shows Phase 3 status, qty, Hardware ID & duration — zero Phase 4 ranking/efficiency
    const liveRes = await reqJson(srv.rootUrl, '/api/performance/employees', { headers: adminHeaders });
    assert.equal(liveRes.status, 200);
    const meera = liveRes.json.data.find((e: any) => e.emp_id === 'EMP-0021');
    assert.ok(meera);
    assert.equal(meera.hardware_id, 'BTN-101');
    assert.equal(meera.assigned_operation_code, 'WORK-A');
    assert.equal(meera.assigned_qty, 2);
    assert.equal(meera.completed_qty, 2);
    assert.equal(meera.remaining_qty, 0);
    assert.equal(meera.work_status, 'completed');
    assert.equal(meera.assignment_status, 'completed');
    assert.equal(meera.latest_cycle_duration_seconds, 75);
    assert.equal((meera as any).efficiency_pct, undefined, 'Phase 4 efficiency ranking must NOT be returned');
  } finally {
    await srv.close();
  }
});
