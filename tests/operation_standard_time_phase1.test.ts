process.env.NODE_ENV = 'test';
process.env.NEXORA_TEST_IMPORT = 'true';
process.env.DISABLE_PG_FOR_TESTS = 'true';

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { Response, NextFunction } from 'express';
import { setTestDbProvider, DbPoolHandle, DbClientLike } from '../server/db';
import { createOperationsPerformanceRouter } from '../server/operationsPerformanceRoutes';
import { store } from '../server/store';
import {
  convertStandardTimeToSeconds,
  convertStandardTimeToMinutes,
  formatStandardTimeDisplay,
  validateOperationInput,
} from '../shared/standardTime';

interface MockState {
  departments: any[];
  manufacturing_operations: any[];
  operation_standard_history: any[];
  performance_employees: any[];
  employee_operation_assignments: any[];
  employee_assignment_history: any[];
  hardware_production_events: any[];
  hardware_device_mappings: any[];
  operation_quality_inspections: any[];
  product_operation_structures: any[];
  task_time_sessions: any[];
  products: any[];
  work_orders: any[];
  manufacturing_shifts: any[];
  manufacturing_audit_logs: any[];
  performance_scoring_policies: any[];
}

function createMockState(): MockState {
  return {
    departments: [
      { id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' },
      { id: 2, code: 'CUT', name: 'Cutting', is_active: true, status: 'active' },
      { id: 3, code: 'OLD', name: 'Legacy Packing', is_active: false, status: 'inactive' },
    ],
    manufacturing_operations: [],
    operation_standard_history: [],
    performance_employees: [
      {
        id: 11,
        emp_id: 'EMP-0011',
        first_name: 'Nadia',
        last_name: 'Tailor',
        department_id: 1,
        department: 'Stitching',
        hardware_id: 'HW-11',
        is_active: true,
      },
      {
        id: 12,
        emp_id: 'EMP-0012',
        first_name: 'Kamal',
        last_name: 'Operator',
        department_id: 1,
        department: 'Stitching',
        hardware_id: 'HW-12',
        is_active: true,
      },
    ],
    employee_operation_assignments: [],
    employee_assignment_history: [],
    hardware_production_events: [],
    hardware_device_mappings: [],
    operation_quality_inspections: [],
    product_operation_structures: [],
    task_time_sessions: [],
    products: [{ id: 1, product_code: 'PRD-01', name: 'Garment Item', status: 'active' }],
    work_orders: [{ id: 1, wo_number: 'WO-001', product_id: 1, planned_quantity: 500, status: 'in_progress' }],
    manufacturing_shifts: [{ id: 1, shift_code: 'SHF-001', name: 'Morning Shift', is_active: true }],
    manufacturing_audit_logs: [],
    performance_scoring_policies: [],
  };
}

function createMockPool(state: MockState): DbPoolHandle {
  let seq = 100;

  const execQuery = async (rawSql: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const upper = sql.toUpperCase();

    if (
      upper === 'BEGIN' ||
      upper === 'COMMIT' ||
      upper === 'ROLLBACK' ||
      upper.startsWith('SELECT PG_ADVISORY_XACT_LOCK')
    ) {
      return { rows: [] };
    }

    if (upper.startsWith('INSERT INTO MANUFACTURING_AUDIT_LOGS')) {
      state.manufacturing_audit_logs.push({ id: ++seq, params });
      return { rows: [] };
    }

    // Reference option queries
    if (upper.startsWith('SELECT ID, CODE, NAME FROM DEPARTMENTS WHERE IS_ACTIVE = TRUE')) {
      return { rows: state.departments.filter((d) => d.is_active === true) };
    }
    if (upper.startsWith('SELECT ID, NAME, IS_ACTIVE FROM DEPARTMENTS WHERE ID = $1')) {
      return { rows: state.departments.filter((d) => d.id === Number(params[0])) };
    }
    if (upper.startsWith('SELECT ID, PRODUCT_CODE')) {
      return { rows: state.products };
    }
    if (upper.startsWith('SELECT ID, EMP_ID, FIRST_NAME, LAST_NAME, HARDWARE_ID')) {
      return { rows: state.performance_employees.filter((e) => e.is_active) };
    }
    if (upper.startsWith('SELECT ID, COALESCE(WO_NUMBER')) {
      return { rows: state.work_orders };
    }
    if (upper.startsWith('SELECT * FROM MANUFACTURING_SHIFTS WHERE IS_ACTIVE = TRUE')) {
      return { rows: state.manufacturing_shifts.filter((s) => s.is_active) };
    }
    if (upper.startsWith('SELECT * FROM MANUFACTURING_OPERATIONS ORDER BY OPERATION_CODE ASC')) {
      return {
        rows: [...state.manufacturing_operations].sort((a, b) =>
          String(a.operation_code).localeCompare(String(b.operation_code))
        ),
      };
    }

    // Summary stats query on manufacturing_operations
    if (upper.includes('COUNT(*)::INT AS TOTAL_OPERATIONS') && upper.includes('FROM MANUFACTURING_OPERATIONS')) {
      const total = state.manufacturing_operations.length;
      const active = state.manufacturing_operations.filter((o) => o.status === 'active').length;
      const inactive = state.manufacturing_operations.filter((o) => o.status === 'inactive').length;
      const depts = new Set(state.manufacturing_operations.map((o) => o.department_id).filter(Boolean)).size;
      return {
        rows: [
          {
            total_operations: total,
            active_operations: active,
            inactive_operations: inactive,
            departments_with_operations: depts,
          },
        ],
      };
    }

    // List operations with filters/sort
    if (upper.includes('FROM MANUFACTURING_OPERATIONS MO') && upper.includes('WHERE 1=1')) {
      let rows = state.manufacturing_operations.map((mo) => {
        const dept = state.departments.find((d) => d.id === Number(mo.department_id));
        const assigns = state.employee_operation_assignments.filter((a) => Number(a.operation_id) === Number(mo.id));
        return {
          ...mo,
          department_label: dept?.name || mo.department_name || '',
          active_assignment_count: assigns.filter((a) => a.status === 'active').length,
          total_assignment_count: assigns.length,
        };
      });

      let pIdx = 0;
      if (upper.includes('AND MO.STATUS = $')) {
        const statusVal = params[pIdx++];
        rows = rows.filter((r) => r.status === statusVal);
      }
      if (upper.includes('AND MO.DEPARTMENT_ID = $')) {
        const deptVal = Number(params[pIdx++]);
        rows = rows.filter((r) => Number(r.department_id) === deptVal);
      }
      if (upper.includes('MO.OPERATION_CODE ILIKE')) {
        const rawPat = String(params[pIdx++]).replace(/%/g, '').toLowerCase();
        rows = rows.filter(
          (r) =>
            String(r.operation_code || '').toLowerCase().includes(rawPat) ||
            String(r.name || '').toLowerCase().includes(rawPat) ||
            String(r.description || '').toLowerCase().includes(rawPat)
        );
      }

      if (upper.includes('ORDER BY LOWER(MO.NAME) DESC')) {
        rows.sort((a, b) => String(b.name).toLowerCase().localeCompare(String(a.name).toLowerCase()));
      } else if (upper.includes('ORDER BY LOWER(MO.OPERATION_CODE) ASC')) {
        rows.sort((a, b) => String(a.operation_code).toLowerCase().localeCompare(String(b.operation_code).toLowerCase()));
      } else if (upper.includes('ORDER BY LOWER(MO.OPERATION_CODE) DESC')) {
        rows.sort((a, b) => String(b.operation_code).toLowerCase().localeCompare(String(a.operation_code).toLowerCase()));
      } else if (upper.includes('ORDER BY COALESCE(MO.EFFECTIVE_FROM')) {
        rows.sort((a, b) => new Date(b.effective_from || b.created_at).getTime() - new Date(a.effective_from || a.created_at).getTime());
      } else {
        rows.sort((a, b) => String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase()));
      }
      return { rows };
    }

    // Single operation detail
    if (upper.includes('FROM MANUFACTURING_OPERATIONS MO') && upper.includes('WHERE MO.ID = $1')) {
      const id = Number(params[0]);
      const mo = state.manufacturing_operations.find((o) => Number(o.id) === id);
      if (!mo) return { rows: [] };
      const dept = state.departments.find((d) => d.id === Number(mo.department_id));
      const assigns = state.employee_operation_assignments.filter((a) => Number(a.operation_id) === id);
      const hists = state.operation_standard_history.filter((h) => Number(h.operation_id) === id);
      return {
        rows: [
          {
            ...mo,
            department_label: dept?.name || mo.department_name || '',
            active_assignment_count: assigns.filter((a) => a.status === 'active').length,
            total_assignment_count: assigns.length,
            history_count: hists.length,
          },
        ],
      };
    }

    // Duplicate operation code check
    if (upper.startsWith('SELECT ID FROM MANUFACTURING_OPERATIONS WHERE LOWER(TRIM(OPERATION_CODE))')) {
      const code = String(params[0]).trim().toLowerCase();
      const excludeId = params.length > 1 ? Number(params[1]) : null;
      return {
        rows: state.manufacturing_operations.filter(
          (o) => String(o.operation_code).trim().toLowerCase() === code && (excludeId == null || Number(o.id) !== excludeId)
        ),
      };
    }

    // Duplicate operation name per department check
    if (upper.startsWith('SELECT ID FROM MANUFACTURING_OPERATIONS WHERE LOWER(TRIM(NAME))')) {
      const name = String(params[0]).trim().toLowerCase();
      const deptId = Number(params[1]);
      const excludeId = params.length > 2 ? Number(params[2]) : null;
      return {
        rows: state.manufacturing_operations.filter(
          (o) =>
            String(o.name).trim().toLowerCase() === name &&
            Number(o.department_id || 0) === deptId &&
            (excludeId == null || Number(o.id) !== excludeId)
        ),
      };
    }

    // Create operation
    if (upper.startsWith('INSERT INTO MANUFACTURING_OPERATIONS')) {
      const now = new Date().toISOString();
      const row = {
        id: ++seq,
        operation_code: params[0],
        name: params[1],
        department_id: params[2],
        department_name: params[3],
        description: params[4],
        uom: params[5],
        standard_time_minutes: params[6],
        standard_time_seconds: params[7],
        standard_time_value: params[8],
        time_unit: params[9],
        effective_from: params[10],
        quality_requirements: params[11],
        is_assembly_operation: params[12],
        status: params[13],
        created_by: params[14],
        updated_by: params[14],
        created_at: now,
        updated_at: now,
      };
      state.manufacturing_operations.push(row);
      return { rows: [row] };
    }

    // Select for update on manufacturing_operations
    if (upper.startsWith('SELECT * FROM MANUFACTURING_OPERATIONS WHERE ID = $1')) {
      return { rows: state.manufacturing_operations.filter((o) => Number(o.id) === Number(params[0])) };
    }

    // Update operation metadata + optional standard time
    if (upper.startsWith('UPDATE MANUFACTURING_OPERATIONS SET OPERATION_CODE = $1')) {
      const id = Number(params[15]);
      const op = state.manufacturing_operations.find((o) => Number(o.id) === id);
      if (!op) return { rows: [] };
      op.operation_code = params[0];
      op.name = params[1];
      op.department_id = params[2];
      op.department_name = params[3];
      op.description = params[4];
      op.uom = params[5];
      op.quality_requirements = params[6];
      op.is_assembly_operation = params[7];
      op.status = params[8];
      op.standard_time_minutes = params[9];
      op.standard_time_seconds = params[10];
      op.standard_time_value = params[11];
      op.time_unit = params[12];
      op.effective_from = params[13];
      op.updated_by = params[14];
      op.updated_at = new Date().toISOString();
      return { rows: [op] };
    }

    // Update operation standard time only
    if (upper.startsWith('UPDATE MANUFACTURING_OPERATIONS SET STANDARD_TIME_MINUTES = $1')) {
      const id = Number(params[7]);
      const op = state.manufacturing_operations.find((o) => Number(o.id) === id);
      if (!op) return { rows: [] };
      op.standard_time_minutes = params[0];
      op.standard_time_seconds = params[1];
      op.standard_time_value = params[2];
      op.time_unit = params[3];
      op.effective_from = params[4];
      op.uom = params[5];
      op.updated_by = params[6];
      op.updated_at = new Date().toISOString();
      return { rows: [op] };
    }

    // Update operation status
    if (upper.startsWith('UPDATE MANUFACTURING_OPERATIONS SET STATUS = $1')) {
      const id = Number(params[2]);
      const op = state.manufacturing_operations.find((o) => Number(o.id) === id);
      if (!op) return { rows: [] };
      op.status = params[0];
      op.updated_by = params[1];
      op.updated_at = new Date().toISOString();
      return { rows: [op] };
    }

    // Delete operation
    if (upper.startsWith('DELETE FROM MANUFACTURING_OPERATIONS WHERE ID = $1')) {
      const id = Number(params[0]);
      state.manufacturing_operations = state.manufacturing_operations.filter((o) => Number(o.id) !== id);
      state.operation_standard_history = state.operation_standard_history.filter((h) => Number(h.operation_id) !== id);
      return { rows: [] };
    }

    // Operation Standard History queries
    if (upper.startsWith('INSERT INTO OPERATION_STANDARD_HISTORY')) {
      let row: any;
      if (upper.includes('VALUES ($1, NULL, 1,')) {
        row = {
          id: ++seq,
          operation_id: params[0],
          product_id: null,
          version_number: 1,
          standard_time_minutes: params[1],
          standard_time_seconds: params[2],
          standard_time_value: params[3],
          time_unit: params[4],
          uom: params[5],
          effective_from: params[6],
          effective_to: null,
          changed_by: params[7],
          approved_by: params[8],
          change_reason: 'Initial approved operation standard',
          created_at: new Date().toISOString(),
        };
      } else {
        row = {
          id: ++seq,
          operation_id: params[0],
          product_id: params[1] ?? null,
          version_number: params[2],
          standard_time_minutes: params[3],
          standard_time_seconds: params[4],
          standard_time_value: params[5],
          time_unit: params[6],
          uom: params[7],
          effective_from: params[8],
          effective_to: null,
          changed_by: params[9],
          approved_by: params[10],
          change_reason: params[11],
          created_at: new Date().toISOString(),
        };
      }
      state.operation_standard_history.push(row);
      return { rows: [row] };
    }

    if (upper.startsWith('UPDATE OPERATION_STANDARD_HISTORY SET EFFECTIVE_TO = $1')) {
      const effTo = params[0];
      const opId = Number(params[1]);
      const prodId = params.length > 2 ? Number(params[2]) : null;
      for (const h of state.operation_standard_history) {
        if (
          Number(h.operation_id) === opId &&
          (prodId !== null ? Number(h.product_id) === prodId : h.product_id == null) &&
          h.effective_to == null
        ) {
          h.effective_to = effTo;
        }
      }
      return { rows: [] };
    }

    if (upper.startsWith('SELECT COALESCE(MAX(VERSION_NUMBER), 0) + 1 AS NEXT_VER FROM OPERATION_STANDARD_HISTORY')) {
      const opId = Number(params[0]);
      const prodId = params.length > 1 ? Number(params[1]) : null;
      const matches = state.operation_standard_history.filter(
        (h) => Number(h.operation_id) === opId && (prodId !== null ? Number(h.product_id) === prodId : h.product_id == null)
      );
      const maxVer = matches.reduce((m, h) => Math.max(m, Number(h.version_number || 0)), 0);
      return { rows: [{ next_ver: maxVer + 1 }] };
    }

    if (upper.includes('FROM OPERATION_STANDARD_HISTORY H') && upper.includes('WHERE H.OPERATION_ID = $1')) {
      const opId = Number(params[0]);
      const rows = state.operation_standard_history
        .filter((h) => Number(h.operation_id) === opId)
        .map((h) => ({ ...h, product_name: null }))
        .sort((a, b) => new Date(b.effective_from).getTime() - new Date(a.effective_from).getTime() || b.id - a.id);
      return { rows };
    }

    // Standard version resolution for assignments
    if (upper.startsWith('SELECT ID FROM OPERATION_STANDARD_HISTORY WHERE OPERATION_ID = $1 AND (PRODUCT_ID = $2')) {
      const opId = Number(params[0]);
      const prodId = params[1] != null ? Number(params[1]) : null;
      const targetMs = new Date(params[2]).getTime();
      const matches = state.operation_standard_history
        .filter((h) => {
          if (Number(h.operation_id) !== opId) return false;
          if (!(h.product_id == null || (prodId != null && Number(h.product_id) === prodId))) return false;
          const fromMs = new Date(h.effective_from).getTime();
          const toMs = h.effective_to ? new Date(h.effective_to).getTime() : Infinity;
          return fromMs <= targetMs && toMs > targetMs;
        })
        .sort((a, b) => {
          const aSpec = a.product_id != null ? 0 : 1;
          const bSpec = b.product_id != null ? 0 : 1;
          if (aSpec !== bSpec) return aSpec - bSpec;
          return new Date(b.effective_from).getTime() - new Date(a.effective_from).getTime() || b.id - a.id;
        });
      return { rows: matches.slice(0, 1) };
    }

    if (upper.startsWith('SELECT ID FROM OPERATION_STANDARD_HISTORY WHERE OPERATION_ID = $1 LIMIT 1')) {
      return { rows: state.operation_standard_history.filter((h) => Number(h.operation_id) === Number(params[0])).slice(0, 1) };
    }

    // Counts for status toggle / delete protection
    if (upper.includes('AS ACTIVE_ASSIGNMENTS') && upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      const opId = Number(params[0]);
      const assigns = state.employee_operation_assignments.filter((a) => Number(a.operation_id) === opId);
      return {
        rows: [
          {
            active_assignments: assigns.filter((a) => a.status === 'active').length,
            total_assignments: assigns.length,
          },
        ],
      };
    }

    if (upper.startsWith('SELECT COUNT(*)::INT AS CNT FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      return { rows: [{ cnt: state.employee_operation_assignments.filter((a) => Number(a.operation_id) === Number(params[0])).length }] };
    }
    if (upper.startsWith('SELECT COUNT(*)::INT AS CNT FROM HARDWARE_PRODUCTION_EVENTS')) {
      return { rows: [{ cnt: state.hardware_production_events.filter((e) => Number(e.operation_id) === Number(params[0])).length }] };
    }
    if (upper.startsWith('SELECT COUNT(*)::INT AS CNT FROM OPERATION_QUALITY_INSPECTIONS')) {
      const id = Number(params[0]);
      return {
        rows: [
          {
            cnt: state.operation_quality_inspections.filter(
              (q) => Number(q.operation_id) === id || Number(q.responsible_operation_id) === id
            ).length,
          },
        ],
      };
    }
    if (upper.startsWith('SELECT COUNT(*)::INT AS CNT FROM PRODUCT_OPERATION_STRUCTURES')) {
      return { rows: [{ cnt: state.product_operation_structures.filter((s) => Number(s.operation_id) === Number(params[0])).length }] };
    }
    if (upper.startsWith('SELECT COUNT(*)::INT AS CNT FROM TASK_TIME_SESSIONS')) {
      return { rows: [{ cnt: state.task_time_sessions.filter((t) => Number(t.operation_id) === Number(params[0])).length }] };
    }
    if (upper.startsWith('SELECT COUNT(*)::INT AS CNT FROM OPERATION_STANDARD_HISTORY')) {
      return { rows: [{ cnt: state.operation_standard_history.filter((h) => Number(h.operation_id) === Number(params[0])).length }] };
    }

    // Assignment creation queries
    if (upper.startsWith('SELECT * FROM PERFORMANCE_EMPLOYEES WHERE ID = $1 AND IS_ACTIVE = TRUE')) {
      return { rows: state.performance_employees.filter((e) => Number(e.id) === Number(params[0]) && e.is_active) };
    }
    if (upper.startsWith('SELECT ID, STATUS, DEPARTMENT_ID, STANDARD_TIME_MINUTES, STANDARD_TIME_SECONDS, EFFECTIVE_FROM FROM MANUFACTURING_OPERATIONS WHERE ID = $1')) {
      return { rows: state.manufacturing_operations.filter((o) => Number(o.id) === Number(params[0])) };
    }
    if (upper.startsWith('SELECT MAX( CASE WHEN ASSIGNMENT_CODE')) {
      const maxNum = state.employee_operation_assignments.reduce((m, a) => {
        const match = String(a.assignment_code || '').match(/(\d+)$/);
        return Math.max(m, match ? Number(match[1]) : 0);
      }, 0);
      return { rows: [{ max_num: String(maxNum) }] };
    }
    if (upper.startsWith('UPDATE EMPLOYEE_OPERATION_ASSIGNMENTS SET STATUS = \'TRANSFERRED\'')) {
      const endAt = params[0];
      const empId = Number(params[1]);
      for (const a of state.employee_operation_assignments) {
        if (Number(a.employee_id) === empId && a.status === 'active' && a.end_at == null) {
          a.status = 'transferred';
          a.end_at = endAt;
        }
      }
      return { rows: [] };
    }
    if (upper.startsWith('INSERT INTO EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      const row = {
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
        status: 'active',
        notes: params[16],
        assigned_by: params[17],
        priority: params[18],
        assignment_date: params[19],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.employee_operation_assignments.push(row);
      return { rows: [row] };
    }
    if (upper.startsWith('INSERT INTO EMPLOYEE_ASSIGNMENT_HISTORY')) {
      state.employee_assignment_history.push({ id: ++seq, params });
      return { rows: [] };
    }

    return { rows: [] };
  };

  const client: DbClientLike = {
    query: execQuery as any,
    release: () => {},
  };

  return {
    query: execQuery as any,
    connect: async () => client,
  };
}

async function apiCall(
  baseUrl: string,
  routePath: string,
  options: { method?: string; token: string; body?: any }
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${options.token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

test('Shared Standard Time Conversions & Validation maintain exact decimal precision', () => {
  assert.equal(convertStandardTimeToSeconds(1, 'Minutes'), 60);
  assert.equal(convertStandardTimeToSeconds(1.5, 'Minutes'), 90);
  assert.equal(convertStandardTimeToSeconds(2, 'Minutes'), 120);
  assert.equal(convertStandardTimeToSeconds(2.25, 'Minutes'), 135);
  assert.equal(convertStandardTimeToSeconds(3, 'Minutes'), 180);
  assert.equal(convertStandardTimeToSeconds(45, 'Seconds'), 45);

  assert.equal(convertStandardTimeToMinutes(60, 'Seconds'), 1);
  assert.equal(convertStandardTimeToMinutes(90, 'Seconds'), 1.5);
  assert.equal(convertStandardTimeToMinutes(135, 'Seconds'), 2.25);
  assert.equal(convertStandardTimeToMinutes(1.2, 'Minutes'), 1.2);
  // Avoid lossy rounding on decimal inputs like 10 seconds -> 0.166667 minutes and preserves seconds = 10
  assert.equal(convertStandardTimeToSeconds(10, 'Seconds'), 10);
  assert.equal(convertStandardTimeToMinutes(10, 'Seconds'), 0.166667);

  assert.equal(formatStandardTimeDisplay({ standard_time_value: 1.5, time_unit: 'Minutes' }).combined, '1.5 minutes (90 seconds)');
  assert.equal(formatStandardTimeDisplay({ standard_time_value: 1, time_unit: 'Minutes' }).combined, '1 minute (60 seconds)');
  assert.equal(formatStandardTimeDisplay({ standard_time_value: 45, time_unit: 'Seconds' }).combined, '45 seconds (0.75 minutes)');

  const badZero = validateOperationInput({
    operation_code: 'X',
    name: 'Zero Op',
    department_id: 1,
    standard_time_value: 0,
    time_unit: 'Minutes',
    effective_from: '2026-01-01',
  });
  assert.equal(badZero.valid, false);
  assert.ok(badZero.errors.standard_time_value);

  const badNegative = validateOperationInput({
    operation_code: 'X2',
    name: 'Neg Op',
    department_id: 1,
    standard_time_value: -1.5,
    time_unit: 'Minutes',
    effective_from: '2026-01-01',
  });
  assert.equal(badNegative.valid, false);
  assert.ok(badNegative.errors.standard_time_value);

  const missingEff = validateOperationInput({
    operation_code: 'X3',
    name: 'No Eff Op',
    department_id: 1,
    standard_time_value: 2.25,
    time_unit: 'Minutes',
    effective_from: '',
  });
  assert.equal(missingEff.valid, false);
  assert.ok(missingEff.errors.effective_from);
});

test('Phase 1 Operation Standard Time Management: Full CRUD, History Preservation, Assignment Protection & Granular RBAC', async () => {
  const state = createMockState();
  const pool = createMockPool(state);
  setTestDbProvider(async () => pool);

  const users: Record<string, any> = {
    super_admin: {
      id: 1,
      email: 'admin@nexora.test',
      role: 'super_admin',
      roles: ['super_admin'],
      permissions: ['*'],
    },
    viewer_only: {
      id: 2,
      email: 'viewer@nexora.test',
      role: 'viewer_custom',
      roles: ['viewer_custom'],
      permissions: ['operations.view'],
    },
    editor_no_std: {
      id: 3,
      email: 'editor@nexora.test',
      role: 'ops_editor',
      roles: ['ops_editor'],
      permissions: ['operations.view', 'operations.create', 'operations.edit', 'operations.standard_time.history.view'],
    },
    std_mgr: {
      id: 4,
      email: 'stdmgr@nexora.test',
      role: 'std_manager',
      roles: ['std_manager'],
      permissions: [
        'operations.view',
        'operations.edit',
        'operations.standard_time.manage',
        'operations.standard_time.history.view',
      ],
    },
    supervisor: {
      id: 5,
      email: 'sup@nexora.test',
      role: 'stitching_supervisor',
      roles: ['stitching_supervisor'],
      department: 'Stitching',
      permissions: store.getRolePermissions('stitching_supervisor'),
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
  (store as any).getRolePermissions = (role: string) =>
    Object.values(users).find((u) => u.role === role)?.permissions || origRole(role);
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
  app.use(express.json());
  app.use('/api/operations-engine', createOperationsPerformanceRouter({ authenticateToken, requirePermission }));

  const server = http.createServer(app);
  const baseUrl = await new Promise<string>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });

  try {
    // 1. Default stitching_supervisor permissions must NOT include operation edit or standard time change
    const supPerms = store.getRolePermissions('stitching_supervisor');
    assert.equal(supPerms.includes('operations.edit'), false);
    assert.equal(supPerms.includes('operations.create'), false);
    assert.equal(supPerms.includes('operations.standard_time.manage'), false);
    assert.equal(supPerms.includes('operations.status.manage'), false);
    assert.equal(supPerms.includes('operations.delete'), false);

    // 2. Options returns ONLY active departments (not inactive 'Legacy Packing')
    const opts = await apiCall(baseUrl, '/api/operations-engine/options', { token: 'super_admin' });
    assert.equal(opts.status, 200);
    assert.equal(opts.json.data.departments.length, 2);
    assert.equal(opts.json.data.departments.some((d: any) => d.id === 3), false);

    // 3. Reject inactive/missing department & zero/negative standard time & missing effective_from
    const badDept = await apiCall(baseUrl, '/api/operations-engine/operations', {
      method: 'POST',
      token: 'super_admin',
      body: {
        operation_code: 'BAD-D',
        name: 'Bad Dept Op',
        department_id: 3,
        standard_time_value: 1,
        time_unit: 'Minutes',
        effective_from: '2025-01-01',
      },
    });
    assert.equal(badDept.status, 400);

    const zeroStd = await apiCall(baseUrl, '/api/operations-engine/operations', {
      method: 'POST',
      token: 'super_admin',
      body: {
        operation_code: 'BAD-Z',
        name: 'Zero Std',
        department_id: 1,
        standard_time_value: 0,
        time_unit: 'Minutes',
        effective_from: '2025-01-01',
      },
    });
    assert.equal(zeroStd.status, 400);

    const missingEff = await apiCall(baseUrl, '/api/operations-engine/operations', {
      method: 'POST',
      token: 'super_admin',
      body: {
        operation_code: 'BAD-E',
        name: 'No Date',
        department_id: 1,
        standard_time_value: 1.5,
        time_unit: 'Minutes',
      },
    });
    assert.equal(missingEff.status, 400);

    // 4. Create 5+ unlimited operations with Minutes & Seconds decimals
    const opPayloads = [
      { operation_code: 'A', name: 'Work A', department_id: 1, standard_time_value: 1, time_unit: 'Minutes', effective_from: '2025-01-01' },
      { operation_code: 'B', name: 'Work B', department_id: 1, standard_time_value: 2, time_unit: 'Minutes', effective_from: '2025-01-01' },
      { operation_code: 'C', name: 'Work C', department_id: 1, standard_time_value: 1.5, time_unit: 'Minutes', effective_from: '2025-01-01' },
      { operation_code: 'D', name: 'Work D', department_id: 1, standard_time_value: 2.25, time_unit: 'Minutes', effective_from: '2025-01-01' },
      { operation_code: 'E', name: 'Work E', department_id: 2, standard_time_value: 90, time_unit: 'Seconds', effective_from: '2025-01-01' },
      { operation_code: 'F', name: 'Work A', department_id: 2, standard_time_value: 3, time_unit: 'Minutes', effective_from: '2025-01-01' },
    ];
    const createdOps: any[] = [];
    for (const p of opPayloads) {
      const r = await apiCall(baseUrl, '/api/operations-engine/operations', { method: 'POST', token: 'super_admin', body: p });
      assert.equal(r.status, 201, `Expected 201 for ${p.operation_code}, got ${r.status}: ${r.json.message}`);
      createdOps.push(r.json.data);
    }
    const workA = createdOps[0];
    const workE = createdOps[4];
    assert.equal(Number(workA.standard_time_seconds), 60);
    assert.equal(Number(createdOps[2].standard_time_seconds), 90);
    assert.equal(Number(createdOps[3].standard_time_seconds), 135);
    assert.equal(Number(workE.standard_time_minutes), 1.5);
    assert.equal(Number(workE.standard_time_seconds), 90);
    assert.equal(workA.created_by, 'admin@nexora.test');
    assert.ok(workA.created_at);
    assert.ok(workA.updated_at);

    // 5. Case-insensitive duplicate Operation Code blocked (409) & duplicate Name in same dept blocked (409)
    const dupCode = await apiCall(baseUrl, '/api/operations-engine/operations', {
      method: 'POST',
      token: 'super_admin',
      body: {
        operation_code: 'a',
        name: 'Duplicate Code Op',
        department_id: 2,
        standard_time_value: 1,
        time_unit: 'Minutes',
        effective_from: '2025-01-01',
      },
    });
    assert.equal(dupCode.status, 409);

    const dupNameSameDept = await apiCall(baseUrl, '/api/operations-engine/operations', {
      method: 'POST',
      token: 'super_admin',
      body: {
        operation_code: 'A-DUP',
        name: 'work a',
        department_id: 1,
        standard_time_value: 1,
        time_unit: 'Minutes',
        effective_from: '2025-01-01',
      },
    });
    assert.equal(dupNameSameDept.status, 409);

    // 6. Verify list filters, sort, live summary, and view detail
    const listAll = await apiCall(baseUrl, '/api/operations-engine/operations?sort=code_desc', { token: 'viewer_only' });
    assert.equal(listAll.status, 200);
    assert.equal(listAll.json.data.length, 6);
    assert.equal(listAll.json.data[0].operation_code, 'F');
    assert.deepEqual(listAll.json.summary, {
      total_operations: 6,
      active_operations: 6,
      inactive_operations: 0,
      departments_with_operations: 2,
    });

    const filtered = await apiCall(baseUrl, '/api/operations-engine/operations?department_id=2&search=90%20seconds', {
      token: 'viewer_only',
    });
    assert.equal(filtered.status, 200);

    const filteredDept = await apiCall(baseUrl, '/api/operations-engine/operations?department_id=2&search=Work%20E', {
      token: 'viewer_only',
    });
    assert.equal(filteredDept.status, 200);
    assert.equal(filteredDept.json.data.length, 1);
    assert.equal(filteredDept.json.data[0].operation_code, 'E');

    const opDetail = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}`, { token: 'viewer_only' });
    assert.equal(opDetail.status, 200);
    assert.equal(opDetail.json.data.history_count, 1);

    // 7. Create an existing assignment and historical event on Work A while standard time = 1 min (Version 1)
    const asnOld = await apiCall(baseUrl, '/api/operations-engine/assignments', {
      method: 'POST',
      token: 'super_admin',
      body: {
        employee_id: 11,
        operation_id: workA.id,
        product_id: 1,
        start_at: '2025-02-01T08:00:00.000Z',
        workstation: 'ST-01',
      },
    });
    assert.equal(asnOld.status, 201);
    const version1Id = asnOld.json.data.standard_time_version_id;
    assert.ok(version1Id, 'Existing assignment must capture version 1 ID');

    // Simulate historical hardware event at 2025-02-01
    state.hardware_production_events.push({
      id: 9001,
      employee_id: 11,
      operation_id: workA.id,
      quantity: 50,
      standard_time_snapshot_minutes: 1,
      event_timestamp: '2025-02-01T10:00:00.000Z',
      processing_status: 'accepted',
    });

    // Reject assignment earlier than operation effective_from (2025-01-01)
    const asnTooEarly = await apiCall(baseUrl, '/api/operations-engine/assignments', {
      method: 'POST',
      token: 'super_admin',
      body: {
        employee_id: 12,
        operation_id: workA.id,
        product_id: 1,
        start_at: '2024-12-15T08:00:00.000Z',
      },
    });
    assert.equal(asnTooEarly.status, 400);

    // 8. Revise Standard Time of Work A to 1.2 minutes effective 2025-06-01 (preserves Version 1!)
    const revMissingDate = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}/standard-time`, {
      method: 'PUT',
      token: 'std_mgr',
      body: { standard_time_value: 1.2, time_unit: 'Minutes' },
    });
    assert.equal(revMissingDate.status, 400);

    const revOk = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}/standard-time`, {
      method: 'PUT',
      token: 'std_mgr',
      body: {
        standard_time_value: 1.2,
        time_unit: 'Minutes',
        effective_from: '2025-06-01T00:00:00.000Z',
        change_reason: 'Method refinement',
      },
    });
    assert.equal(revOk.status, 200);
    assert.equal(Number(revOk.json.data.operation.standard_time_minutes), 1.2);
    assert.equal(Number(revOk.json.data.operation.standard_time_seconds), 72);

    // Check Standard Time History retains both Version 1 and Version 2 without overwriting
    const histRes = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}/standard-history`, { token: 'std_mgr' });
    assert.equal(histRes.status, 200);
    assert.equal(histRes.json.data.length, 2);
    const v2 = histRes.json.data.find((h: any) => h.version_number === 2);
    const v1 = histRes.json.data.find((h: any) => h.version_number === 1);
    assert.equal(Number(v1.standard_time_minutes), 1);
    assert.equal(Number(v1.standard_time_seconds), 60);
    assert.equal(v1.effective_to, '2025-06-01T00:00:00.000Z');
    assert.equal(Number(v2.standard_time_minutes), 1.2);
    assert.equal(Number(v2.standard_time_seconds), 72);
    assert.equal(v2.changed_by, 'stdmgr@nexora.test');

    // Old assignment still retains Version 1 ID, old hardware event still has snapshot = 1 min
    assert.equal(state.employee_operation_assignments.find((a) => a.id === asnOld.json.data.id).standard_time_version_id, version1Id);
    assert.equal(state.hardware_production_events[0].standard_time_snapshot_minutes, 1);

    // New assignment on 2025-06-15 binds to Version 2 ID
    const asnNew = await apiCall(baseUrl, '/api/operations-engine/assignments', {
      method: 'POST',
      token: 'super_admin',
      body: {
        employee_id: 12,
        operation_id: workA.id,
        product_id: 1,
        start_at: '2025-06-15T08:00:00.000Z',
        workstation: 'ST-02',
      },
    });
    assert.equal(asnNew.status, 201);
    assert.equal(asnNew.json.data.standard_time_version_id, v2.id);

    // 9. Granular RBAC checks
    // viewer_only denied on write/history/status/delete
    const viewerCreate = await apiCall(baseUrl, '/api/operations-engine/operations', {
      method: 'POST',
      token: 'viewer_only',
      body: { operation_code: 'V1', name: 'Viewer Fail', department_id: 1, standard_time_value: 1, time_unit: 'Minutes', effective_from: '2025-01-01' },
    });
    assert.equal(viewerCreate.status, 403);

    const viewerHist = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}/standard-history`, { token: 'viewer_only' });
    assert.equal(viewerHist.status, 403);

    // editor_no_std can edit description, gets 403 if altering standard time or status via PUT /operations/:id
    const editorDescOk = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}`, {
      method: 'PUT',
      token: 'editor_no_std',
      body: { description: 'Updated seam specification' },
    });
    assert.equal(editorDescOk.status, 200);
    assert.equal(editorDescOk.json.data.description, 'Updated seam specification');
    assert.equal(editorDescOk.json.data.updated_by, 'editor@nexora.test');

    const editorStdDenied = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}`, {
      method: 'PUT',
      token: 'editor_no_std',
      body: { standard_time_value: 2.5, time_unit: 'Minutes', effective_from: '2025-07-01' },
    });
    assert.equal(editorStdDenied.status, 403);

    const editorStatusDenied = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}`, {
      method: 'PUT',
      token: 'editor_no_std',
      body: { status: 'inactive' },
    });
    assert.equal(editorStatusDenied.status, 403);

    const editorPatchStatusDenied = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}/status`, {
      method: 'PATCH',
      token: 'editor_no_std',
      body: { status: 'inactive' },
    });
    assert.equal(editorPatchStatusDenied.status, 403);

    const editorDeleteDenied = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}`, {
      method: 'DELETE',
      token: 'editor_no_std',
    });
    assert.equal(editorDeleteDenied.status, 403);

    // 10. Deactivation via PATCH /status reports active assignment count & blocks future assignments
    const deactA = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}/status`, {
      method: 'PATCH',
      token: 'super_admin',
      body: { status: 'inactive' },
    });
    assert.equal(deactA.status, 200);
    assert.equal(deactA.json.data.status, 'inactive');
    assert.ok(deactA.json.data.active_assignment_count >= 1);

    const assignInactive = await apiCall(baseUrl, '/api/operations-engine/assignments', {
      method: 'POST',
      token: 'super_admin',
      body: {
        employee_id: 12,
        operation_id: workA.id,
        product_id: 1,
        start_at: '2025-07-01T08:00:00.000Z',
      },
    });
    assert.equal(assignInactive.status, 400);

    // 11. Delete protection: Work A has assignments/events -> 409; Work E is unused -> 200 delete
    const delLinked = await apiCall(baseUrl, `/api/operations-engine/operations/${workA.id}`, {
      method: 'DELETE',
      token: 'super_admin',
    });
    assert.equal(delLinked.status, 409);

    const delUnused = await apiCall(baseUrl, `/api/operations-engine/operations/${workE.id}`, {
      method: 'DELETE',
      token: 'super_admin',
    });
    assert.equal(delUnused.status, 200);

    // Summary reflects deactivation + deletion
    const summaryAfter = await apiCall(baseUrl, '/api/operations-engine/operations', { token: 'super_admin' });
    assert.equal(summaryAfter.status, 200);
    assert.deepEqual(summaryAfter.json.summary, {
      total_operations: 5,
      active_operations: 4,
      inactive_operations: 1,
      departments_with_operations: 2,
    });
  } finally {
    setTestDbProvider(null);
    (store as any).findUserById = origFind;
    (store as any).getUserEffectivePermissions = origEff;
    (store as any).getRolePermissions = origRole;
    (store as any).getUserActiveRoles = origActive;
    (store as any).getRoleByCode = origRoleByCode;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
