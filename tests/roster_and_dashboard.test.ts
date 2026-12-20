/**
 * NEXORA ERP — Automated Verification Suite (Tests A–H)
 * Covers:
 *  - Test A: Performance Roster API (POST/GET/PUT, validation, duplicate hardware, savepoint safety, RBAC, dept scope, pagination)
 *  - Test B: Role-Based Dashboard across 6 Personas (Super Admin, Admin/Mgmt, Production Mgr, Dept Supervisor, QC Inspector, Employee)
 *  - Test C: Charts, Filters, Empty States, Separate Excel & PDF Export Permissions
 *  - Test D: Dynamic Notifications Centre (real operational triggers, read/unread, mark-all-read, permission & scope isolation)
 *  - Test E: Fair Standard-Time Productivity (BOTH gross_output default & accepted_output policy), Zero-Double-Count Quality,
 *            Component vs Finished Readiness, Bottleneck Forecast
 *  - Test F: Scalability (500 employees, server-side pagination, concurrent requests, zero cross-department leakage)
 *  - Test G: Registration latest_defaults persistence + Sidebar-only Dashboard config & canonical drilldown routes
 *  - Test H: PostgreSQL 42P01/42703 non-suppression, Employee Edit/Assignment History, Bulk CSV Import/Upsert,
 *            Dashboard Saved Filter Presets & Multi-Period Comparison
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express, { Request, Response, NextFunction } from 'express';
import http from 'node:http';
import performanceRouter, { setPerformanceDbProvider } from '../server/performanceRoutes';
import { createDashboardRouter } from '../server/dashboardRoutes';
import { store } from '../server/store';
import type { DbPoolHandle, DbClientLike } from '../server/db';

interface MockDbState {
  departments: Array<{ id: number; code: string; name: string; is_active: boolean; status: string }>;
  roles: Array<{ id: number; code: string; name: string; is_active: boolean; status?: string }>;
  performance_employees: Array<any>;
  employee_edit_history: Array<any>;
  employee_performance_events: Array<any>;
  manufacturing_operations: Array<any>;
  products: Array<any>;
  work_orders: Array<any>;
  product_operation_structures: Array<any>;
  wip_quantity_transactions: Array<any>;
  production_assembly_records: Array<any>;
  employee_operation_assignments: Array<any>;
  manufacturing_shifts: Array<any>;
  hardware_production_events: Array<any>;
  operation_quality_inspections: Array<any>;
  production_downtime_logs: Array<any>;
  employee_reward_records: Array<any>;
  performance_scoring_policies: Array<any>;
  manufacturing_calendar_settings: Array<any>;
  dashboard_notifications: Array<any>;
  dashboard_notification_reads: Array<{ notification_id: number; user_id: number; read_at: string }>;
  dashboard_filter_presets: Array<any>;
  manufacturing_audit_logs: Array<any>;
  simulateMissingUsersEmpIdColumn?: boolean;
  simulateDbFailure?: boolean;
  simulateSchemaErrorCode?: '42P01' | '42703' | null;
}

function createEmptyDbState(): MockDbState {
  return {
    departments: [],
    roles: [],
    performance_employees: [],
    employee_edit_history: [],
    employee_performance_events: [],
    manufacturing_operations: [],
    products: [],
    work_orders: [],
    product_operation_structures: [],
    wip_quantity_transactions: [],
    production_assembly_records: [],
    employee_operation_assignments: [],
    manufacturing_shifts: [],
    hardware_production_events: [],
    operation_quality_inspections: [],
    production_downtime_logs: [],
    employee_reward_records: [],
    performance_scoring_policies: [],
    manufacturing_calendar_settings: [],
    dashboard_notifications: [],
    dashboard_notification_reads: [],
    dashboard_filter_presets: [],
    manufacturing_audit_logs: [],
  };
}

function createMockPgPool(state: MockDbState): DbPoolHandle {
  let nextEmpId = 100;
  let nextNotifId = 1;
  let nextHistId = 1;
  let nextPresetId = 1;

  const execQuery = async (rawSql: string, params: any[] = []): Promise<{ rows: any[]; rowCount: number }> => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const upper = sql.toUpperCase();

    if (state.simulateDbFailure && !upper.startsWith('ROLLBACK')) {
      const err: any = new Error('connect ECONNREFUSED 127.0.0.1:5432 secret_password_never_leak');
      err.code = 'ECONNREFUSED';
      throw err;
    }

    if (state.simulateSchemaErrorCode && upper.includes('FROM HARDWARE_PRODUCTION_EVENTS')) {
      const err: any = new Error(
        state.simulateSchemaErrorCode === '42P01'
          ? 'relation "hardware_production_events" does not exist'
          : 'column h.standard_time_snapshot_minutes does not exist'
      );
      err.code = state.simulateSchemaErrorCode;
      throw err;
    }

    if (
      upper === 'BEGIN' ||
      upper === 'COMMIT' ||
      upper === 'ROLLBACK' ||
      upper.startsWith('SAVEPOINT ') ||
      upper.startsWith('RELEASE SAVEPOINT ') ||
      upper.startsWith('ROLLBACK TO SAVEPOINT ') ||
      upper.startsWith('SELECT PG_ADVISORY_XACT_LOCK')
    ) {
      return { rows: [], rowCount: 0 };
    }

    // Simulate missing users.employee_id column (tests SAVEPOINT resilience)
    if (upper.includes('FROM USERS') && upper.includes('EMPLOYEE_ID')) {
      if (state.simulateMissingUsersEmpIdColumn) {
        const err: any = new Error('column "employee_id" does not exist');
        err.code = '42703';
        throw err;
      }
      return { rows: [], rowCount: 0 };
    }

    // Calendar settings
    if (upper.includes('FROM MANUFACTURING_CALENDAR_SETTINGS')) {
      return { rows: state.manufacturing_calendar_settings, rowCount: state.manufacturing_calendar_settings.length };
    }

    // Departments
    if (upper.includes('FROM DEPARTMENTS')) {
      let rows = [...state.departments];
      if (upper.includes('IS_ACTIVE = TRUE') || upper.includes('COALESCE(IS_ACTIVE, TRUE) = TRUE')) {
        rows = rows.filter((d) => d.is_active);
      }
      if (upper.includes('WHERE ID = $1') || upper.includes('ID = $1 AND')) {
        rows = rows.filter((d) => d.id === Number(params[0]));
      } else if (upper.includes('LOWER(TRIM(NAME)) = LOWER(TRIM($1))')) {
        rows = rows.filter((d) => d.name.trim().toLowerCase() === String(params[0]).trim().toLowerCase());
      } else if (upper.includes('UPPER(CODE) = UPPER($1)')) {
        rows = rows.filter(
          (d) =>
            d.code.toUpperCase() === String(params[0]).toUpperCase() ||
            d.name.trim().toLowerCase() === String(params[1] || '').trim().toLowerCase()
        );
      }
      return { rows, rowCount: rows.length };
    }

    if (upper.startsWith('INSERT INTO DEPARTMENTS')) {
      const id = Number(params[0]);
      if (!state.departments.find((d) => d.id === id)) {
        state.departments.push({
          id,
          code: String(params[1]),
          name: String(params[2]),
          is_active: true,
          status: 'active',
        });
      }
      return { rows: [], rowCount: 1 };
    }

    // Roles
    if (upper.includes('FROM ROLES')) {
      let rows = [...state.roles];
      if (upper.includes('IS_ACTIVE = TRUE')) rows = rows.filter((r) => r.is_active);
      if (upper.includes('WHERE ID = $1')) rows = rows.filter((r) => r.id === Number(params[0]));
      if (upper.includes('LOWER(CODE) = LOWER($1)')) {
        rows = rows.filter(
          (r) =>
            r.code.toLowerCase() === String(params[0]).toLowerCase() ||
            r.name.trim().toLowerCase() === String(params[1] || '').trim().toLowerCase()
        );
      }
      return { rows, rowCount: rows.length };
    }

    if (upper.startsWith('INSERT INTO ROLES')) {
      const id = Number(params[0]);
      if (!state.roles.find((r) => r.id === id)) {
        state.roles.push({ id, code: String(params[1]), name: String(params[2]), is_active: true });
      }
      return { rows: [], rowCount: 1 };
    }

    // Employee edit history
    if (upper.startsWith('INSERT INTO EMPLOYEE_EDIT_HISTORY')) {
      const rec = {
        id: nextHistId++,
        employee_id: Number(params[0]),
        emp_id: String(params[1]),
        action: upper.includes("'CREATED'") ? 'created' : String(params[2]),
        changed_fields: upper.includes("'CREATED'") ? JSON.parse(params[2]) : JSON.parse(params[3]),
        before_values: upper.includes("'CREATED'") ? null : params[4] ? JSON.parse(params[4]) : null,
        after_values: upper.includes("'CREATED'") ? JSON.parse(params[3]) : JSON.parse(params[5]),
        changed_by: upper.includes("'CREATED'") ? params[4] : params[6],
        ip_address: upper.includes("'CREATED'") ? params[5] : params[7],
        created_at: new Date().toISOString(),
      };
      state.employee_edit_history.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    if (upper.includes('FROM EMPLOYEE_EDIT_HISTORY')) {
      const eid = Number(params[0]);
      const empCode = String(params[1] || '');
      const rows = state.employee_edit_history.filter((h) => h.employee_id === eid || h.emp_id === empCode);
      return { rows, rowCount: rows.length };
    }

    // Performance employees
    if (upper.startsWith('INSERT INTO PERFORMANCE_EMPLOYEES')) {
      const rec = {
        id: ++nextEmpId,
        emp_id: params[0],
        first_name: params[1],
        last_name: params[2],
        hardware_id: params[3],
        employee_type: params[4],
        department_id: params[5],
        department: params[6],
        role_id: params[7],
        designation: params[8],
        created_by: params[9],
        login_enabled: false,
        is_active: params.length >= 11 ? Boolean(params[9]) : true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      // bulk-import passes (emp_id, first, last, hw, type, dept_id, dept, role_id, role_name, is_active, created_by)
      if (params.length === 11) {
        rec.is_active = Boolean(params[9]);
        rec.created_by = params[10];
      }
      state.performance_employees.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    if (upper.startsWith('UPDATE PERFORMANCE_EMPLOYEES')) {
      const targetId = Number(params[9]);
      const rec = state.performance_employees.find((e) => e.id === targetId);
      if (!rec) return { rows: [], rowCount: 0 };
      rec.first_name = params[0];
      rec.last_name = params[1];
      rec.hardware_id = params[2];
      rec.employee_type = params[3];
      rec.department_id = params[4];
      rec.department = params[5];
      rec.role_id = params[6];
      rec.designation = params[7];
      rec.is_active = params[8];
      rec.updated_at = new Date().toISOString();
      return { rows: [rec], rowCount: 1 };
    }

    if (upper.includes('FROM PERFORMANCE_EMPLOYEES')) {
      let rows = [...state.performance_employees];
      if (upper.includes('COUNT(*)::INT AS CNT')) {
        if (upper.includes('WHERE ID = $1')) rows = rows.filter((e) => e.id === Number(params[0]) && e.is_active);
        else if (upper.includes('DEPARTMENT_ID = $1'))
          rows = rows.filter((e) => e.department_id === Number(params[0]) && e.is_active);
        else if (upper.includes('IS_ACTIVE = TRUE')) rows = rows.filter((e) => e.is_active);
        return { rows: [{ cnt: rows.length }], rowCount: 1 };
      }
      if (upper.includes('UPPER(TRIM(HARDWARE_ID)) = UPPER($1)')) {
        rows = rows.filter(
          (e) =>
            e.is_active &&
            String(e.hardware_id || '').trim().toUpperCase() === String(params[0]).trim().toUpperCase() &&
            (params[1] ? e.id !== Number(params[1]) : true)
        );
        return { rows, rowCount: rows.length };
      }
      if (upper.includes('WHERE P.ID = $1 OR UPPER(TRIM(P.EMP_ID)) = UPPER(TRIM($2))')) {
        rows = rows
          .filter(
            (e) =>
              e.id === Number(params[0]) ||
              String(e.emp_id || '').trim().toUpperCase() === String(params[1] || '').trim().toUpperCase()
          )
          .map((e) => {
            const d = state.departments.find((x) => x.id === e.department_id);
            const r = state.roles.find((x) => x.id === e.role_id);
            return { ...e, department_name: d?.name || e.department, role_name: r?.name || e.designation };
          });
        return { rows, rowCount: rows.length };
      }
      if (upper.includes('WHERE ID = $1 OR EMP_ID = $2')) {
        rows = rows.filter((e) => e.id === Number(params[0]) || e.emp_id === String(params[1]));
        return { rows, rowCount: rows.length };
      }
      if (upper.includes('UPPER(TRIM(EMP_ID)) = UPPER(TRIM($1))')) {
        rows = rows.filter((e) => String(e.emp_id || '').trim().toUpperCase() === String(params[0]).trim().toUpperCase());
        return { rows, rowCount: rows.length };
      }
      if (upper.includes('WHERE ID = $1')) {
        rows = rows.filter((e) => e.id === Number(params[0]));
        return { rows, rowCount: rows.length };
      }
      if (upper.includes('DEPARTMENT_ID = $1') && !upper.includes('WHERE 1=1')) {
        rows = rows.filter((e) => e.department_id === Number(params[0]) && e.is_active);
        return { rows, rowCount: rows.length };
      }
      if (upper.includes('ORDER BY P.CREATED_AT DESC') && upper.includes('LIMIT 1')) {
        if (upper.includes("LOWER(COALESCE(D.NAME, P.DEPARTMENT, '')) = LOWER($1)")) {
          const deptName = String(params[0] || '').toLowerCase();
          rows = rows.filter((e) => {
            const d = state.departments.find((x) => x.id === e.department_id);
            return String(d?.name || e.department || '').toLowerCase() === deptName;
          });
        } else if (upper.includes('P.DEPARTMENT_ID = $1')) {
          rows = rows.filter((e) => Number(e.department_id) === Number(params[0]));
        }
        rows.sort((a, b) => {
          const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
          const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
          if (tB !== tA) return tB - tA;
          return Number(b.id) - Number(a.id);
        });
        const top = rows.slice(0, 1).map((e) => ({
          employee_type: e.employee_type || null,
          department_id: e.department_id ?? null,
          role_id: e.role_id ?? null,
        }));
        return { rows: top, rowCount: top.length };
      }
      let pIdx = 0;
      if (upper.includes("LOWER(COALESCE(D.NAME, P.DEPARTMENT, '')) = LOWER($")) {
        const deptName = String(params[pIdx++]).toLowerCase();
        rows = rows.filter((e) => String(e.department || '').toLowerCase() === deptName);
      } else if (upper.includes('P.DEPARTMENT_ID = $')) {
        const deptId = Number(params[pIdx++]);
        rows = rows.filter((e) => Number(e.department_id) === deptId);
      }
      if (upper.includes('P.IS_ACTIVE = $')) {
        const act = Boolean(params[pIdx++]);
        rows = rows.filter((e) => Boolean(e.is_active) === act);
      }
      const enriched = rows.map((e) => {
        const d = state.departments.find((x) => x.id === e.department_id);
        const r = state.roles.find((x) => x.id === e.role_id);
        return {
          ...e,
          department_name: d?.name || e.department,
          department_code: d?.code || '',
          role_name: r?.name || e.designation,
          role_code: r?.code || '',
        };
      });
      return { rows: enriched, rowCount: enriched.length };
    }

    if (upper.includes('FROM EMPLOYEE_PERFORMANCE_EVENTS')) {
      return { rows: [], rowCount: 0 };
    }

    if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) {
      const active = state.performance_scoring_policies.filter((p) => p.is_active !== false);
      return { rows: active, rowCount: active.length };
    }

    if (upper.includes('FROM MANUFACTURING_OPERATIONS')) {
      const rows = state.manufacturing_operations
        .filter((o) => !upper.includes("STATUS = 'ACTIVE'") || o.status === 'active')
        .map((o) => ({ ...o, operation_name: o.name }));
      return { rows, rowCount: rows.length };
    }

    if (upper.includes('FROM PRODUCTS')) {
      return { rows: state.products, rowCount: state.products.length };
    }

    if (upper.includes('FROM MANUFACTURING_SHIFTS')) {
      const rows = state.manufacturing_shifts.map((s) => ({ ...s, shift_name: s.name }));
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: hardware_production_events
    if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS')) {
      // Historical forecast efficiency query
      if (upper.includes('WHERE H.PRODUCT_ID = $1') && upper.includes('GROUP BY H.OPERATION_ID')) {
        const prodId = Number(params[0]);
        const filtered = state.hardware_production_events.filter(
          (h) => h.product_id === prodId && ['accepted', 'resolved_accepted'].includes(h.processing_status)
        );
        const byOp = new Map<number, { operation_id: number; sub_qty: number; earned_min: number; empDays: Set<string> }>();
        for (const h of filtered) {
          const op = state.manufacturing_operations.find((o) => o.id === h.operation_id);
          const std = Number(h.standard_time_snapshot_minutes ?? op?.standard_time_minutes ?? 1);
          const cur = byOp.get(h.operation_id) || { operation_id: h.operation_id, sub_qty: 0, earned_min: 0, empDays: new Set() };
          cur.sub_qty += Number(h.quantity || 0);
          cur.earned_min += Number(h.quantity || 0) * std;
          cur.empDays.add(`${h.employee_id}:${String(h.event_timestamp).slice(0, 10)}`);
          byOp.set(h.operation_id, cur);
        }
        const rows = Array.from(byOp.values()).map((x) => ({
          operation_id: x.operation_id,
          sub_qty: x.sub_qty,
          earned_min: x.earned_min,
          emp_days: x.empDays.size,
        }));
        return { rows, rowCount: rows.length };
      }

      // Aggregated hardware events query for dashboard analytics
      const startDate = String(params[0] || '1970-01-01');
      const endDate = String(params[1] || '2999-12-31');
      let rows = state.hardware_production_events
        .filter((h) => ['accepted', 'resolved_accepted'].includes(h.processing_status))
        .filter((h) => {
          const d = String(h.event_timestamp).slice(0, 10);
          return d >= startDate && d <= endDate;
        })
        .map((h) => {
          const pe = state.performance_employees.find((e) => e.id === h.employee_id) || {};
          const deptId = h.department_id || pe.department_id || null;
          const d = state.departments.find((x) => x.id === deptId);
          const op = state.manufacturing_operations.find((x) => x.id === h.operation_id);
          const pr = state.products.find((x) => x.id === h.product_id);
          const sh = state.manufacturing_shifts.find((x) => x.id === h.shift_id);
          return {
            employee_id: h.employee_id,
            emp_id: pe.emp_id,
            first_name: pe.first_name,
            last_name: pe.last_name,
            department_id: deptId,
            department_name: d?.name || pe.department || '',
            role_name: pe.designation || '',
            operation_id: h.operation_id,
            operation_code: op?.operation_code || `OP-${h.operation_id}`,
            operation_name: op?.name || `Operation #${h.operation_id}`,
            uom: op?.uom || 'Piece',
            product_id: h.product_id ?? null,
            product_name: pr?.name || '',
            production_order_id: h.production_order_id ?? null,
            shift_id: h.shift_id ?? null,
            shift_name: sh?.name || 'Default Shift',
            available_productive_minutes: sh?.available_productive_minutes ?? 480,
            work_date: String(h.event_timestamp).slice(0, 10),
            standard_time_minutes: Number(h.standard_time_snapshot_minutes ?? op?.standard_time_minutes ?? 1),
            submitted_qty: Number(h.quantity || 0),
          };
        });

      let pIdx = 2;
      if (upper.includes('H.EMPLOYEE_ID = $')) {
        const eid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.employee_id === eid);
      }
      if (upper.includes('COALESCE(H.DEPARTMENT_ID, PE.DEPARTMENT_ID) = $')) {
        const did = Number(params[pIdx++]);
        rows = rows.filter((r) => Number(r.department_id) === did);
      } else if (upper.includes("LOWER(COALESCE(PE.DEPARTMENT, '')) = LOWER($")) {
        const dname = String(params[pIdx++]).toLowerCase();
        rows = rows.filter((r) => String(r.department_name || '').toLowerCase() === dname);
      }
      if (upper.includes('H.OPERATION_ID = $')) {
        const oid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.operation_id === oid);
      }
      if (upper.includes('H.PRODUCT_ID = $')) {
        const pid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.product_id === pid);
      }
      if (upper.includes('H.PRODUCTION_ORDER_ID = $')) {
        const poid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.production_order_id === poid);
      }
      if (upper.includes('H.SHIFT_ID = $')) {
        const sid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.shift_id === sid);
      }
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: operation_quality_inspections
    if (upper.includes('FROM OPERATION_QUALITY_INSPECTIONS')) {
      // Pending QC notification query
      if (upper.includes('HAVING SUM(COALESCE(Q.PENDING_INSPECTION_QTY, 0)) > 0')) {
        const byDept = new Map<number, { department_id: number; department_name: string; pending_qty: number }>();
        for (const q of state.operation_quality_inspections) {
          if (Number(q.pending_inspection_qty || 0) > 0) {
            const pe = state.performance_employees.find((e) => e.id === q.employee_id);
            const did = Number(pe?.department_id || 0);
            const deptName = state.departments.find((d) => d.id === did)?.name || pe?.department || 'General';
            const cur = byDept.get(did) || { department_id: did, department_name: deptName, pending_qty: 0 };
            cur.pending_qty += Number(q.pending_inspection_qty || 0);
            byDept.set(did, cur);
          }
        }
        const rows = Array.from(byDept.values());
        return { rows, rowCount: rows.length };
      }

      // High defect rate notification query
      if (upper.includes('> 0.10')) {
        const byOp = new Map<string, any>();
        for (const q of state.operation_quality_inspections) {
          const pe = state.performance_employees.find((e) => e.id === q.employee_id);
          const did = Number(pe?.department_id || 0);
          const deptName = state.departments.find((d) => d.id === did)?.name || pe?.department || 'General';
          const opName = state.manufacturing_operations.find((o) => o.id === q.operation_id)?.name || `Op #${q.operation_id}`;
          const key = `${q.operation_id}:${did}`;
          const cur = byOp.get(key) || {
            operation_id: q.operation_id,
            operation_name: opName,
            department_id: did || null,
            department_name: deptName,
            defect_qty: 0,
            inspected_qty: 0,
          };
          cur.defect_qty += Number(q.rejected_qty || 0) + Number(q.rework_qty || 0);
          cur.inspected_qty += Number(q.first_pass_accepted_qty || 0) + Number(q.rejected_qty || 0) + Number(q.rework_qty || 0);
          byOp.set(key, cur);
        }
        const rows = Array.from(byOp.values()).filter((x) => x.inspected_qty > 0 && x.defect_qty / x.inspected_qty > 0.1);
        return { rows, rowCount: rows.length };
      }

      // Order QC pending/rejected/rework for readiness
      if (upper.includes('WHERE PRODUCTION_ORDER_ID = $1') && upper.includes('GROUP BY OPERATION_ID')) {
        const oid = Number(params[0]);
        const byOp = new Map<number, any>();
        for (const q of state.operation_quality_inspections) {
          if (q.production_order_id === oid && (q.inspection_scope || 'component') === 'component') {
            const cur = byOp.get(q.operation_id) || { operation_id: q.operation_id, pending_qty: 0, rejected_qty: 0, rework_qty: 0 };
            cur.pending_qty += Number(q.pending_inspection_qty || 0);
            cur.rejected_qty += Number(q.rejected_qty || 0);
            cur.rework_qty += Number(q.rework_qty || 0);
            byOp.set(q.operation_id, cur);
          }
        }
        const rows = Array.from(byOp.values());
        return { rows, rowCount: rows.length };
      }

      // Historical QC yield by product
      if (upper.includes('WHERE PRODUCT_ID = $1') && upper.includes('GROUP BY OPERATION_ID')) {
        const pid = Number(params[0]);
        const byOp = new Map<number, any>();
        for (const q of state.operation_quality_inspections) {
          if (q.product_id === pid && (q.inspection_scope || 'component') === 'component') {
            const cur = byOp.get(q.operation_id) || { operation_id: q.operation_id, acc_qty: 0, insp_qty: 0 };
            cur.acc_qty += Number(q.first_pass_accepted_qty || 0) + Number(q.accepted_after_rework_qty || 0);
            cur.insp_qty += Number(q.first_pass_accepted_qty || 0) + Number(q.rejected_qty || 0) + Number(q.rework_qty || 0);
            byOp.set(q.operation_id, cur);
          }
        }
        const rows = Array.from(byOp.values());
        return { rows, rowCount: rows.length };
      }

      // Aggregated QC rows for dashboard analytics
      const startDate = String(params[0] || '1970-01-01');
      const endDate = String(params[1] || '2999-12-31');
      let rows = state.operation_quality_inspections
        .filter((q) => (q.inspection_scope || 'component') === 'component')
        .filter((q) => {
          const d = String(q.inspected_at).slice(0, 10);
          return d >= startDate && d <= endDate;
        })
        .map((q) => {
          const pe = state.performance_employees.find((e) => e.id === q.employee_id) || {};
          const d = state.departments.find((x) => x.id === pe.department_id);
          const op = state.manufacturing_operations.find((x) => x.id === q.operation_id);
          const pr = state.products.find((x) => x.id === q.product_id);
          return {
            employee_id: q.employee_id,
            emp_id: pe.emp_id,
            first_name: pe.first_name,
            last_name: pe.last_name,
            department_id: pe.department_id || null,
            department_name: d?.name || pe.department || '',
            role_name: pe.designation || '',
            operation_id: q.operation_id,
            operation_code: op?.operation_code || `OP-${q.operation_id}`,
            operation_name: op?.name || `Operation #${q.operation_id}`,
            uom: op?.uom || 'Piece',
            product_id: q.product_id ?? null,
            product_name: pr?.name || '',
            production_order_id: q.production_order_id ?? null,
            work_date: String(q.inspected_at).slice(0, 10),
            standard_time_minutes: Number(op?.standard_time_minutes ?? 1),
            submitted_qty: Number(q.submitted_qty || 0),
            first_pass_accepted_qty: Number(q.first_pass_accepted_qty || 0),
            rejected_qty: Number(q.rejected_qty || 0),
            rework_qty: Number(q.rework_qty || 0),
            accepted_after_rework_qty: Number(q.accepted_after_rework_qty || 0),
            pending_inspection_qty: Number(q.pending_inspection_qty || 0),
          };
        });

      let pIdx = 2;
      if (upper.includes('Q.EMPLOYEE_ID = $')) {
        const eid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.employee_id === eid);
      }
      if (upper.includes('PE.DEPARTMENT_ID = $')) {
        const did = Number(params[pIdx++]);
        rows = rows.filter((r) => Number(r.department_id) === did);
      } else if (upper.includes("LOWER(COALESCE(PE.DEPARTMENT, '')) = LOWER($")) {
        const dname = String(params[pIdx++]).toLowerCase();
        rows = rows.filter((r) => String(r.department_name || '').toLowerCase() === dname);
      }
      if (upper.includes('Q.OPERATION_ID = $')) {
        const oid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.operation_id === oid);
      }
      if (upper.includes('Q.PRODUCT_ID = $')) {
        const pid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.product_id === pid);
      }
      if (upper.includes('Q.PRODUCTION_ORDER_ID = $')) {
        const poid = Number(params[pIdx++]);
        rows = rows.filter((r) => r.production_order_id === poid);
      }
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: production_downtime_logs
    if (upper.includes('FROM PRODUCTION_DOWNTIME_LOGS')) {
      return { rows: state.production_downtime_logs, rowCount: state.production_downtime_logs.length };
    }

    // REAL TABLE: work_orders
    if (upper.includes('FROM WORK_ORDERS')) {
      if (upper.includes('COUNT(*)::INT AS CNT')) {
        const cnt = state.work_orders.filter((o) => !['completed', 'cancelled', 'archived'].includes(o.status)).length;
        return { rows: [{ cnt }], rowCount: 1 };
      }
      if (upper.includes('PLANNED_END_DATE < CURRENT_DATE')) {
        const today = new Date().toISOString().slice(0, 10);
        const rows = state.work_orders
          .filter((o) => o.planned_end_date && o.planned_end_date < today && !['completed', 'cancelled', 'archived'].includes(o.status))
          .map((o) => ({ ...o, order_number: o.wo_number || o.work_order_number || `WO-${o.id}` }));
        return { rows, rowCount: rows.length };
      }
      const rows = state.work_orders
        .filter((o) => !['cancelled', 'archived'].includes(o.status))
        .map((o) => {
          const pr = state.products.find((p) => p.id === o.product_id);
          const completed = state.production_assembly_records
            .filter((a) => a.production_order_id === o.id)
            .reduce((s, a) => s + Number(a.final_approved_qty || 0), 0);
          return {
            ...o,
            order_number: o.wo_number || o.work_order_number || `WO-${o.id}`,
            product_name: pr?.name || `Product #${o.product_id}`,
            target_qty: o.planned_quantity ?? o.planned_qty ?? 0,
            completed_qty: completed,
          };
        });
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: product_operation_structures
    if (upper.includes('FROM PRODUCT_OPERATION_STRUCTURES')) {
      const pid = Number(params[0]);
      const rows = state.product_operation_structures
        .filter((m) => m.product_id === pid && m.is_active !== false)
        .map((m) => {
          const op = state.manufacturing_operations.find((o) => o.id === m.operation_id);
          return {
            ...m,
            operation_code: op?.operation_code || `OP-${m.operation_id}`,
            operation_name: op?.name || `Op #${m.operation_id}`,
            standard_time_minutes: m.standard_time_override_minutes ?? op?.standard_time_minutes ?? 1,
          };
        });
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: wip_quantity_transactions
    if (upper.includes('FROM WIP_QUANTITY_TRANSACTIONS')) {
      const oid = Number(params[0]);
      const grouped = new Map<string, { operation_id: number; tx_type: string; total_qty: number }>();
      for (const tx of state.wip_quantity_transactions) {
        if (tx.production_order_id === oid) {
          const k = `${tx.operation_id}:${tx.tx_type}`;
          const cur = grouped.get(k) || { operation_id: tx.operation_id, tx_type: tx.tx_type, total_qty: 0 };
          cur.total_qty += Number(tx.quantity || 0);
          grouped.set(k, cur);
        }
      }
      const rows = Array.from(grouped.values());
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: production_assembly_records
    if (upper.includes('FROM PRODUCTION_ASSEMBLY_RECORDS')) {
      const oid = Number(params[0]);
      const list = state.production_assembly_records.filter((a) => a.production_order_id === oid);
      return {
        rows: [
          {
            assembled_qty: list.reduce((s, a) => s + Number(a.assembled_qty || 0), 0),
            final_approved_qty: list.reduce((s, a) => s + Number(a.final_approved_qty || 0), 0),
            final_rejected_qty: list.reduce((s, a) => s + Number(a.final_rejected_qty || 0), 0),
            rework_required_qty: list.reduce((s, a) => s + Number(a.rework_required_qty || 0), 0),
          },
        ],
        rowCount: 1,
      };
    }

    // REAL TABLE: employee_operation_assignments
    if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
      if (upper.includes('WHERE A.EMPLOYEE_ID = $1')) {
        const eid = Number(params[0]);
        const rows = state.employee_operation_assignments
          .filter((a) => a.employee_id === eid)
          .map((a) => {
            const op = state.manufacturing_operations.find((o) => o.id === a.operation_id);
            return { ...a, operation_code: op?.operation_code || '', operation_name: op?.name || '' };
          });
        return { rows, rowCount: rows.length };
      }
      const pid = Number(params[0]);
      const oid = Number(params[1] || 0);
      const byOp = new Map<number, Set<number>>();
      for (const a of state.employee_operation_assignments) {
        if (
          a.status === 'active' &&
          (a.product_id === pid || a.product_id === null || a.product_id === undefined) &&
          (!a.production_order_id || a.production_order_id === oid)
        ) {
          if (!byOp.has(a.operation_id)) byOp.set(a.operation_id, new Set());
          byOp.get(a.operation_id)!.add(a.employee_id);
        }
      }
      const rows = Array.from(byOp.entries()).map(([operation_id, set]) => ({ operation_id, assigned_count: set.size }));
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: employee_reward_records
    if (upper.includes('FROM EMPLOYEE_REWARD_RECORDS')) {
      const cnt = state.employee_reward_records.filter((r) => r.approval_status === 'pending_approval').length;
      return { rows: [{ cnt }], rowCount: 1 };
    }

    // REAL TABLE: dashboard_filter_presets
    if (upper.startsWith('UPDATE DASHBOARD_FILTER_PRESETS')) {
      const uid = Number(params[0]);
      const mKey = String(params[1]);
      for (const p of state.dashboard_filter_presets) {
        if (p.user_id === uid && p.module_key === mKey) p.is_default = false;
      }
      return { rows: [], rowCount: 0 };
    }

    if (upper.startsWith('INSERT INTO DASHBOARD_FILTER_PRESETS')) {
      const uid = Number(params[0]);
      const name = String(params[1]);
      const mKey = String(params[2]);
      const filterJson = typeof params[3] === 'string' ? JSON.parse(params[3]) : params[3];
      const isDefault = Boolean(params[4]);
      const existing = state.dashboard_filter_presets.find(
        (p) => p.user_id === uid && p.module_key === mKey && p.preset_name === name
      );
      if (existing) {
        existing.filter_json = filterJson;
        existing.is_default = isDefault;
        existing.updated_at = new Date().toISOString();
        return { rows: [existing], rowCount: 1 };
      }
      const rec = {
        id: nextPresetId++,
        user_id: uid,
        preset_name: name,
        module_key: mKey,
        filter_json: filterJson,
        is_default: isDefault,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.dashboard_filter_presets.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    if (upper.startsWith('DELETE FROM DASHBOARD_FILTER_PRESETS')) {
      const id = Number(params[0]);
      const uid = Number(params[1]);
      state.dashboard_filter_presets = state.dashboard_filter_presets.filter((p) => !(p.id === id && p.user_id === uid));
      return { rows: [], rowCount: 1 };
    }

    if (upper.includes('FROM DASHBOARD_FILTER_PRESETS')) {
      const uid = Number(params[0]);
      const mKey = String(params[1]);
      const rows = state.dashboard_filter_presets.filter((p) => p.user_id === uid && p.module_key === mKey);
      return { rows, rowCount: rows.length };
    }

    // REAL TABLE: dashboard_notifications (Migration 005 columns) & dashboard_notification_reads
    if (upper.startsWith('INSERT INTO DASHBOARD_NOTIFICATIONS')) {
      const uid = String(params[0]);
      const existing = state.dashboard_notifications.find((n) => n.notification_uid === uid);
      if (existing) {
        existing.severity = params[2];
        existing.title = params[3];
        existing.message = params[4];
        existing.action_route = params[11];
      } else {
        state.dashboard_notifications.push({
          id: nextNotifId++,
          notification_uid: uid,
          notification_type: params[1],
          severity: params[2],
          title: params[3],
          message: params[4],
          target_permission: params[5],
          department_id: params[6],
          department_name: params[7],
          employee_id: params[8],
          operation_id: params[9],
          production_order_id: params[10],
          action_route: params[11],
          created_at: new Date().toISOString(),
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (upper.startsWith('INSERT INTO DASHBOARD_NOTIFICATION_READS')) {
      const nid = Number(params[0]);
      const uid = Number(params[1]);
      if (!state.dashboard_notification_reads.some((r) => r.notification_id === nid && r.user_id === uid)) {
        state.dashboard_notification_reads.push({ notification_id: nid, user_id: uid, read_at: new Date().toISOString() });
      }
      return { rows: [], rowCount: 1 };
    }

    if (upper.includes('FROM DASHBOARD_NOTIFICATIONS')) {
      if (upper.includes('WHERE ID = $1')) {
        const rows = state.dashboard_notifications.filter((n) => n.id === Number(params[0]));
        return { rows, rowCount: rows.length };
      }
      if (upper === 'SELECT ID FROM DASHBOARD_NOTIFICATIONS') {
        const rows = state.dashboard_notifications.map((n) => ({ id: n.id }));
        return { rows, rowCount: rows.length };
      }
      const userId = Number(params[0]);
      const rows = state.dashboard_notifications.map((n) => {
        const rd = state.dashboard_notification_reads.find((r) => r.notification_id === n.id && r.user_id === userId);
        return { ...n, is_read: Boolean(rd), read_at: rd?.read_at || null };
      });
      return { rows, rowCount: rows.length };
    }

    if (upper.includes('FROM MANUFACTURING_AUDIT_LOGS')) {
      return { rows: state.manufacturing_audit_logs, rowCount: state.manufacturing_audit_logs.length };
    }

    return { rows: [], rowCount: 0 };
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

interface TestUserProfile {
  id: number;
  email: string;
  role: string;
  roles: string[];
  department?: string;
  employee_id?: string;
  permissions: string[];
}

function buildTestServer(dbState: MockDbState, usersByToken: Record<string, TestUserProfile>) {
  const pool = createMockPgPool(dbState);
  setPerformanceDbProvider(async () => pool);

  const origFindUserById = store.findUserById.bind(store);
  const origGetEffPerms = store.getUserEffectivePermissions.bind(store);
  const origGetRolePerms = store.getRolePermissions.bind(store);
  const origGetActiveRoles = store.getUserActiveRoles.bind(store);
  const origGetRoleByCode = store.getRoleByCode.bind(store);

  const byId = new Map<number, TestUserProfile>();
  for (const u of Object.values(usersByToken)) byId.set(u.id, u);

  (store as any).findUserById = (id: number) => {
    const tu = byId.get(id);
    if (tu) {
      return {
        id: tu.id,
        email: tu.email,
        username: tu.email,
        first_name: tu.role,
        last_name: 'User',
        role: tu.role,
        roles: tu.roles,
        department: tu.department || '',
        employee_id: tu.employee_id || '',
        is_active: true,
      };
    }
    return origFindUserById(id);
  };

  (store as any).getUserEffectivePermissions = (user: any) => {
    const tu = byId.get(user?.id);
    if (tu) return tu.permissions;
    return origGetEffPerms(user);
  };

  (store as any).getRolePermissions = (role: string) => {
    const tu = Object.values(usersByToken).find((u) => u.role === role);
    if (tu) return tu.permissions;
    return origGetRolePerms(role);
  };

  (store as any).getUserActiveRoles = (user: any) => {
    const tu = byId.get(user?.id);
    if (tu) return tu.roles;
    return origGetActiveRoles(user);
  };

  (store as any).getRoleByCode = (role: string) => {
    const tu = Object.values(usersByToken).find((u) => u.role === role);
    if (tu) return { code: role, name: role, is_active: true, is_system: role === 'super_admin' };
    return origGetRoleByCode(role);
  };

  const authenticateToken = (req: any, res: Response, next: NextFunction) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const u = usersByToken[token];
    if (!u) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    req.user = { id: u.id, email: u.email, username: u.email, role: u.role };
    delete req.headers.authorization;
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

  app.use(
    '/api/performance',
    (req: any, res: Response, next: NextFunction) =>
      authenticateToken(req, res, () => {
        const isRead = req.method === 'GET' || req.method === 'HEAD';
        const needed = isRead ? 'performance.view' : 'performance.manage';
        const u = byId.get(req.user.id)!;
        if (u.role === 'super_admin' || u.permissions.includes('*')) return next();
        const allowed = isRead
          ? u.permissions.includes('performance.view') || u.permissions.includes('performance.manage')
          : u.permissions.includes('performance.manage');
        if (!allowed) return res.status(403).json({ success: false, message: `Forbidden: Missing [${needed}]` });
        next();
      }),
    performanceRouter
  );

  app.use(
    '/api/dashboard',
    createDashboardRouter({
      authenticateToken,
      requirePermission,
      dbProvider: async () => pool,
    })
  );

  const server = http.createServer(app);
  const cleanup = () => {
    setPerformanceDbProvider(null);
    (store as any).findUserById = origFindUserById;
    (store as any).getUserEffectivePermissions = origGetEffPerms;
    (store as any).getRolePermissions = origGetRolePerms;
    (store as any).getUserActiveRoles = origGetActiveRoles;
    (store as any).getRoleByCode = origGetRoleByCode;
    server.close();
  };

  return new Promise<{ baseUrl: string; cleanup: () => void }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve({ baseUrl: `http://127.0.0.1:${addr.port}`, cleanup });
    });
  });
}

async function apiCall(baseUrl: string, path: string, opts: { method?: string; token?: string; body?: any } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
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
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buffer: buf, contentType };
}

// ============================================================================
// TEST A: PERFORMANCE ROSTER API
// ============================================================================
test('Test A: Performance Roster API handles valid creation, validation, duplicates, savepoints, RBAC, dept restriction & DB failures without 500 leakage', async () => {
  const state = createEmptyDbState();
  state.departments = [
    { id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' },
    { id: 2, code: 'ASSEM', name: 'Assembly', is_active: true, status: 'active' },
  ];
  state.roles = [{ id: 10, code: 'operator', name: 'Machine Operator', is_active: true }];
  state.simulateMissingUsersEmpIdColumn = true;

  const users: Record<string, TestUserProfile> = {
    super: { id: 1, email: 'super@nexora.test', role: 'super_admin', roles: ['super_admin'], permissions: ['*'] },
    readonly: { id: 2, email: 'view@nexora.test', role: 'viewer', roles: ['viewer'], permissions: ['performance.view', 'dashboard.view'] },
    deptSup: {
      id: 3,
      email: 'sup@nexora.test',
      role: 'performance_user',
      roles: ['performance_user'],
      department: 'Stitching',
      permissions: ['performance.view', 'performance.manage'],
    },
  };

  const { baseUrl, cleanup } = await buildTestServer(state, users);
  try {
    const unauth = await apiCall(baseUrl, '/api/performance/roster', { method: 'POST', body: {} });
    assert.equal(unauth.status, 401);

    const forbidden = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'readonly',
      body: { first_name: 'A', last_name: 'B', hardware_id: 'HW-01', employee_type: 'full_time', department_id: 1, role_id: 10 },
    });
    assert.equal(forbidden.status, 403);

    const missing = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'super',
      body: { first_name: '' },
    });
    assert.equal(missing.status, 400);
    assert.ok(Array.isArray(missing.json.errors) && missing.json.errors.length >= 4);

    const badRef = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'super',
      body: { first_name: 'Jane', last_name: 'Doe', hardware_id: 'HW-999', employee_type: 'full_time', department_id: 999, role_id: 10 },
    });
    assert.equal(badRef.status, 400);

    const created = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'super',
      body: { first_name: 'Asha', last_name: 'Patel', hardware_id: 'BTN-101', employee_type: 'full_time', department_id: 1, role_id: 10 },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.success, true);
    assert.ok(created.json.data.emp_id);
    assert.equal(created.json.data.hardware_id, 'BTN-101');

    const dup = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'super',
      body: { first_name: 'Ravi', last_name: 'Kumar', hardware_id: 'BTN-101', employee_type: 'full_time', department_id: 1, role_id: 10 },
    });
    assert.equal(dup.status, 409);

    const crossDept = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'deptSup',
      body: { first_name: 'Meera', last_name: 'Shah', hardware_id: 'BTN-102', employee_type: 'full_time', department_id: 2, role_id: 10 },
    });
    assert.equal(crossDept.status, 403);

    const ownDept = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'deptSup',
      body: { first_name: 'Meera', last_name: 'Shah', hardware_id: 'BTN-102', employee_type: 'training', department_id: 1, role_id: 10 },
    });
    assert.equal(ownDept.status, 201);

    const paged = await apiCall(baseUrl, '/api/performance/roster?page=1&limit=1', { token: 'super' });
    assert.equal(paged.status, 200);
    assert.equal(paged.json.data.length, 1);
    assert.equal(paged.json.pagination.total, 2);
    assert.equal(paged.json.pagination.total_pages, 2);

    state.simulateDbFailure = true;
    const dbFail = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'super',
      body: { first_name: 'Test', last_name: 'Fail', hardware_id: 'BTN-500', employee_type: 'full_time', department_id: 1, role_id: 10 },
    });
    assert.equal(dbFail.status, 503);
    assert.equal(JSON.stringify(dbFail.json).includes('secret_password_never_leak'), false);
  } finally {
    cleanup();
  }
});

// ============================================================================
// TEST B, C, D, E: ROLE-BASED DASHBOARD, EXPORTS, NOTIFICATIONS & BOTH SCORING MODES
// ============================================================================
test('Tests B, C, D, E: Role-based dashboard across 6 personas, separate Excel/PDF permissions, notifications & accurate analytics (gross_output & accepted_output)', async () => {
  const state = createEmptyDbState();
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = `${today}T10:00:00.000Z`;

  state.departments = [
    { id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' },
    { id: 2, code: 'ASSEM', name: 'Assembly', is_active: true, status: 'active' },
  ];
  state.manufacturing_operations = [
    { id: 1, operation_code: 'OP-STITCH', name: 'Body Stitching', uom: 'pcs', standard_time_minutes: 6, status: 'active' },
    { id: 2, operation_code: 'OP-EYE', name: 'Eye Attachment', uom: 'pcs', standard_time_minutes: 3, status: 'active' },
    { id: 3, operation_code: 'OP-ASM', name: 'Final Toy Assembly', uom: 'toy', standard_time_minutes: 10, status: 'active' },
  ];
  state.products = [{ id: 1, sku: 'TOY-BEAR', name: 'Plush Teddy Bear' }];
  state.manufacturing_shifts = [{ id: 1, shift_code: 'DAY', name: 'Day Shift', available_productive_minutes: 480, is_active: true }];
  state.performance_employees = [
    { id: 11, emp_id: 'EMP-0011', first_name: 'Asha', last_name: 'Stitcher', department_id: 1, department: 'Stitching', designation: 'Stitcher', is_active: true },
    { id: 12, emp_id: 'EMP-0012', first_name: 'Ravi', last_name: 'Assembler', department_id: 2, department: 'Assembly', designation: 'Assembler', is_active: true },
  ];

  const users: Record<string, TestUserProfile> = {
    super_admin: { id: 1, email: 'sa@nexora.test', role: 'super_admin', roles: ['super_admin'], permissions: ['*'] },
    management: {
      id: 2,
      email: 'mgmt@nexora.test',
      role: 'admin',
      roles: ['admin'],
      permissions: [
        'dashboard.view',
        'dashboard.employee_summary.view',
        'dashboard.production_summary.view',
        'dashboard.employee_performance.view',
        'dashboard.production_forecast.view',
        'dashboard.product_readiness.view',
        'dashboard.quality_reports.view',
        'dashboard.rewards.view',
        'dashboard.notifications.view',
        'dashboard.recent_activity.view',
        'reports.export.excel',
        'reports.export.pdf',
      ],
    },
    prod_mgr: {
      id: 3,
      email: 'pm@nexora.test',
      role: 'production_manager',
      roles: ['production_manager'],
      permissions: [
        'dashboard.view',
        'dashboard.production_summary.view',
        'dashboard.product_readiness.view',
        'dashboard.production_forecast.view',
        'reports.export.excel',
      ],
    },
    dept_sup: {
      id: 4,
      email: 'sup@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Stitching',
      permissions: [
        'dashboard.view',
        'dashboard.employee_summary.view',
        'dashboard.employee_performance.view',
        'dashboard.quality_reports.view',
        'dashboard.notifications.view',
        'reports.export.pdf',
      ],
    },
    qc_inspector: {
      id: 5,
      email: 'qc@nexora.test',
      role: 'quality_inspector',
      roles: ['quality_inspector'],
      department: 'Stitching',
      permissions: ['dashboard.view', 'dashboard.quality_reports.view', 'dashboard.notifications.view'],
    },
    employee: {
      id: 6,
      email: 'asha@nexora.test',
      role: 'user',
      roles: ['user'],
      department: 'Stitching',
      employee_id: 'EMP-0011',
      permissions: ['dashboard.view', 'dashboard.employee_summary.view', 'dashboard.employee_performance.view'],
    },
  };

  const { baseUrl, cleanup } = await buildTestServer(state, users);
  try {
    // Empty DB check: zero fabricated records
    const emptyPerf = await apiCall(baseUrl, '/api/dashboard/employee-performance', { token: 'super_admin' });
    assert.equal(emptyPerf.status, 200);
    assert.equal(emptyPerf.json.data.leaderboard.length, 0);
    const emptyNotif = await apiCall(baseUrl, '/api/dashboard/notifications', { token: 'super_admin' });
    assert.equal(emptyNotif.status, 200);
    assert.equal(emptyNotif.json.data.notifications.length, 0);

    // Populate REAL PostgreSQL transactional records (hardware_production_events + operation_quality_inspections)
    // Asha (Op 1, std=6m, avail=480m => target 80): 80 submitted, 80 fp accepted, 5 pending => 100% gross & 100% accepted productivity
    // Ravi (Op 2, std=3m, avail=480m => target 160): 120 submitted, 80 fp accepted, 20 rejected, 20 rework (10 accepted after rework)
    //   -> In gross_output mode (default): 120 * 3 / 480 = 75% (quality reported separately = 75%)
    //   -> In accepted_output mode: 90 * 3 / 480 = 56.25%
    state.hardware_production_events = [
      {
        id: 1,
        employee_id: 11,
        department_id: 1,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        shift_id: 1,
        quantity: 80,
        standard_time_snapshot_minutes: 6,
        processing_status: 'accepted',
        event_timestamp: nowIso,
      },
      {
        id: 2,
        employee_id: 12,
        department_id: 2,
        operation_id: 2,
        product_id: 1,
        production_order_id: 1,
        shift_id: 1,
        quantity: 120,
        standard_time_snapshot_minutes: 3,
        processing_status: 'accepted',
        event_timestamp: nowIso,
      },
    ];
    state.operation_quality_inspections = [
      {
        id: 1,
        inspection_scope: 'component',
        employee_id: 11,
        operation_id: 1,
        product_id: 1,
        production_order_id: 1,
        submitted_qty: 80,
        first_pass_accepted_qty: 80,
        rejected_qty: 0,
        rework_qty: 0,
        accepted_after_rework_qty: 0,
        pending_inspection_qty: 5,
        inspected_at: nowIso,
      },
      {
        id: 2,
        inspection_scope: 'component',
        employee_id: 12,
        operation_id: 2,
        product_id: 1,
        production_order_id: 1,
        submitted_qty: 120,
        first_pass_accepted_qty: 80,
        rejected_qty: 20,
        rework_qty: 20,
        accepted_after_rework_qty: 10,
        pending_inspection_qty: 0,
        inspected_at: nowIso,
      },
    ];

    state.work_orders = [
      { id: 1, wo_number: 'WO-2026-001', product_id: 1, planned_quantity: 100, status: 'in_progress', planned_end_date: '2020-01-01' },
    ];
    state.product_operation_structures = [
      { id: 1, product_id: 1, operation_id: 1, component_name: 'Teddy Body', required_qty_per_unit: 1, standard_time_override_minutes: 6, sequence_order: 1, is_mandatory: true, is_assembly_stage: false, is_active: true },
      { id: 2, product_id: 1, operation_id: 2, component_name: 'Safety Eyes', required_qty_per_unit: 2, standard_time_override_minutes: 3, sequence_order: 2, is_mandatory: true, is_assembly_stage: false, is_active: true },
      { id: 3, product_id: 1, operation_id: 3, component_name: 'Assembled Bear', required_qty_per_unit: 1, standard_time_override_minutes: 10, sequence_order: 3, is_mandatory: true, is_assembly_stage: true, is_active: true },
    ];
    state.wip_quantity_transactions = [
      { production_order_id: 1, operation_id: 1, tx_type: 'component_completed', quantity: 80 },
      { production_order_id: 1, operation_id: 1, tx_type: 'component_qc_accepted', quantity: 80 },
      { production_order_id: 1, operation_id: 1, tx_type: 'transferred_next', quantity: 80 },
      { production_order_id: 1, operation_id: 1, tx_type: 'consumed_in_assembly', quantity: 20 },
      { production_order_id: 1, operation_id: 2, tx_type: 'component_completed', quantity: 90 },
      { production_order_id: 1, operation_id: 2, tx_type: 'component_qc_accepted', quantity: 90 },
      { production_order_id: 1, operation_id: 2, tx_type: 'transferred_next', quantity: 90 },
      { production_order_id: 1, operation_id: 2, tx_type: 'consumed_in_assembly', quantity: 40 },
    ];
    state.production_assembly_records = [
      { production_order_id: 1, assembled_qty: 20, final_approved_qty: 15, final_rejected_qty: 2, rework_required_qty: 1 },
    ];
    state.employee_operation_assignments = [
      { employee_id: 11, operation_id: 1, product_id: 1, status: 'active' },
      { employee_id: 12, operation_id: 2, product_id: 1, status: 'active' },
      { employee_id: 12, operation_id: 3, product_id: 1, status: 'active' },
    ];

    // --- Test B: Role-Based Access across all 6 personas ---
    const saCfg = await apiCall(baseUrl, '/api/dashboard/config', { token: 'super_admin' });
    assert.equal(saCfg.status, 200);
    assert.equal(saCfg.json.data.scope, 'company');
    assert.equal(saCfg.json.data.widget_access.production_forecast, true);

    const pmForecast = await apiCall(baseUrl, '/api/dashboard/forecast', { token: 'prod_mgr' });
    assert.equal(pmForecast.status, 200);
    const pmQuality = await apiCall(baseUrl, '/api/dashboard/quality', { token: 'prod_mgr' });
    assert.equal(pmQuality.status, 403);

    const supPerf = await apiCall(baseUrl, '/api/dashboard/employee-performance', { token: 'dept_sup' });
    assert.equal(supPerf.status, 200);
    assert.equal(supPerf.json.data.scope, 'department');
    assert.equal(supPerf.json.data.leaderboard.length, 1);
    assert.equal(supPerf.json.data.leaderboard[0].emp_id, 'EMP-0011');
    const supCrossDept = await apiCall(baseUrl, '/api/dashboard/employee-performance?department_id=2', { token: 'dept_sup' });
    assert.equal(supCrossDept.status, 403);

    const qcQual = await apiCall(baseUrl, '/api/dashboard/quality', { token: 'qc_inspector' });
    assert.equal(qcQual.status, 200);
    const qcForecast = await apiCall(baseUrl, '/api/dashboard/forecast', { token: 'qc_inspector' });
    assert.equal(qcForecast.status, 403);

    const empSelf = await apiCall(baseUrl, '/api/dashboard/employee-performance', { token: 'employee' });
    assert.equal(empSelf.status, 200);
    assert.equal(empSelf.json.data.scope, 'self');
    assert.equal(empSelf.json.data.leaderboard.length, 1);
    assert.equal(empSelf.json.data.leaderboard[0].emp_id, 'EMP-0011');
    const empOther = await apiCall(baseUrl, '/api/dashboard/employee-performance?employee_id=12', { token: 'employee' });
    assert.equal(empOther.status, 403);

    // --- Test C: Separate Excel & PDF Export Permissions ---
    const pmExcel = await apiCall(baseUrl, '/api/dashboard/export?format=xlsx', { token: 'prod_mgr' });
    assert.equal(pmExcel.status, 200);
    assert.ok(pmExcel.contentType.includes('spreadsheetml'));
    const pmPdf = await apiCall(baseUrl, '/api/dashboard/export?format=pdf', { token: 'prod_mgr' });
    assert.equal(pmPdf.status, 403);

    const supPdf = await apiCall(baseUrl, '/api/dashboard/export?format=pdf', { token: 'dept_sup' });
    assert.equal(supPdf.status, 200);
    assert.ok(supPdf.contentType.includes('application/pdf'));
    const supExcel = await apiCall(baseUrl, '/api/dashboard/export?format=xlsx', { token: 'dept_sup' });
    assert.equal(supExcel.status, 403);

    // --- Test D: Notifications Centre ---
    const saNotifs = await apiCall(baseUrl, '/api/dashboard/notifications', { token: 'super_admin' });
    assert.equal(saNotifs.status, 200);
    assert.ok(saNotifs.json.data.notifications.length >= 2);
    assert.equal(saNotifs.json.data.unread_count, saNotifs.json.data.notifications.length);

    const qcNotifs = await apiCall(baseUrl, '/api/dashboard/notifications', { token: 'qc_inspector' });
    assert.equal(qcNotifs.status, 200);
    assert.equal(qcNotifs.json.data.notifications.some((n: any) => n.event_type === 'production_order_behind_target'), false);
    assert.equal(qcNotifs.json.data.notifications.some((n: any) => n.event_type === 'pending_quality_inspection'), true);

    const firstId = saNotifs.json.data.notifications[0].id;
    const markOne = await apiCall(baseUrl, `/api/dashboard/notifications/${firstId}/read`, { method: 'POST', token: 'super_admin' });
    assert.equal(markOne.status, 200);
    const afterOne = await apiCall(baseUrl, '/api/dashboard/notifications', { token: 'super_admin' });
    assert.equal(afterOne.json.data.unread_count, saNotifs.json.data.unread_count - 1);

    const markAll = await apiCall(baseUrl, '/api/dashboard/notifications/read-all', { method: 'POST', token: 'super_admin' });
    assert.equal(markAll.status, 200);
    const afterAll = await apiCall(baseUrl, '/api/dashboard/notifications', { token: 'super_admin' });
    assert.equal(afterAll.json.data.unread_count, 0);

    // --- Test E: Accuracy Checks (BOTH Scoring Policy Modes) ---
    // 1A. Default gross_output mode: Asha = 100%, Ravi = 75% (120 * 3 / 480), quality tracked separately (accepted_productivity_pct = 56.25%)
    const grossPerf = await apiCall(baseUrl, '/api/dashboard/employee-performance', { token: 'management' });
    assert.equal(grossPerf.json.data.scoring_policy.productivity_metric_mode, 'gross_output');
    assert.equal(grossPerf.json.data.leaderboard[0].emp_id, 'EMP-0011');
    assert.equal(grossPerf.json.data.leaderboard[0].standard_time_productivity_pct, 100);
    assert.equal(grossPerf.json.data.leaderboard[1].emp_id, 'EMP-0012');
    assert.equal(grossPerf.json.data.leaderboard[1].standard_time_productivity_pct, 75);
    assert.equal(grossPerf.json.data.leaderboard[1].gross_productivity_pct, 75);
    assert.equal(grossPerf.json.data.leaderboard[1].accepted_productivity_pct, 56.25);

    // 1B. Explicit accepted_output policy mode: Asha = 100%, Ravi = 56.25% (90 * 3 / 480)
    state.performance_scoring_policies = [
      {
        id: 1,
        policy_name: 'Accepted Output Strict Policy',
        version_number: 2,
        productivity_weight: 50,
        quality_weight: 35,
        consistency_weight: 15,
        productivity_metric_mode: 'accepted_output',
        quality_metric_mode: 'final_acceptance',
        max_productivity_score_cap: 120,
        max_final_score_scale: 100,
        is_active: true,
      },
    ];
    const acceptedPerf = await apiCall(baseUrl, '/api/dashboard/employee-performance', { token: 'management' });
    assert.equal(acceptedPerf.json.data.scoring_policy.productivity_metric_mode, 'accepted_output');
    assert.equal(acceptedPerf.json.data.leaderboard[0].emp_id, 'EMP-0011');
    assert.equal(acceptedPerf.json.data.leaderboard[0].standard_time_productivity_pct, 100);
    assert.equal(acceptedPerf.json.data.leaderboard[1].emp_id, 'EMP-0012');
    assert.equal(acceptedPerf.json.data.leaderboard[1].standard_time_productivity_pct, 56.25);
    state.performance_scoring_policies = [];

    // 2. Quality zero double-counting: total fp=160, rej=20, rw=20 => inspected=200; accAfterRework=10 => finalAccepted=170 (NOT 180)
    const qual = await apiCall(baseUrl, '/api/dashboard/quality', { token: 'management' });
    assert.equal(qual.json.data.summary.first_pass_quality_pct, 80);
    assert.equal(qual.json.data.summary.final_acceptance_pct, 85);

    // 3. Product Readiness: Body avail=60 (80-20), Eyes avail=50 (90-40, 2/toy => 25 sets). Assembly-ready = 25, Final approved = 15
    const readiness = await apiCall(baseUrl, '/api/dashboard/product-readiness', { token: 'management' });
    const ordReadiness = readiness.json.data.orders[0];
    assert.equal(ordReadiness.potential_assembly_ready_qty, 25);
    assert.equal(ordReadiness.final_approved_finished_qty, 15);
    assert.equal(ordReadiness.awaiting_final_inspection_qty, 2);
    assert.equal(ordReadiness.finished_product_readiness_pct, 15);

    // 4. Forecast is clearly labeled Estimate & identifies bottleneck
    const fc = await apiCall(baseUrl, '/api/dashboard/forecast', { token: 'management' });
    assert.equal(fc.json.data.is_estimate, true);
    assert.equal(fc.json.data.forecasts[0].forecast.is_estimate, true);
    assert.ok(fc.json.data.forecasts[0].forecast.bottleneck_operation);
  } finally {
    cleanup();
  }
});

// ============================================================================
// TEST F: SCALABILITY (500 Employees, Server-Side Pagination, Concurrent Requests)
// ============================================================================
test('Test F: Scalability with 500 employees, server-side pagination, and concurrent department-isolated requests', async () => {
  const state = createEmptyDbState();
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = `${today}T09:30:00.000Z`;

  state.departments = [
    { id: 1, code: 'D1', name: 'Stitching', is_active: true, status: 'active' },
    { id: 2, code: 'D2', name: 'Stuffing', is_active: true, status: 'active' },
  ];
  state.manufacturing_operations = [
    { id: 1, operation_code: 'OP-1', name: 'Stitching Op', uom: 'pcs', standard_time_minutes: 5, status: 'active' },
  ];
  state.products = [{ id: 1, sku: 'T-1', name: 'Bear' }];
  state.manufacturing_shifts = [{ id: 1, shift_code: 'DAY', name: 'Day Shift', available_productive_minutes: 480, is_active: true }];

  for (let i = 1; i <= 500; i++) {
    const deptId = i <= 250 ? 1 : 2;
    state.performance_employees.push({
      id: i,
      emp_id: `EMP-${String(i).padStart(4, '0')}`,
      first_name: `Worker`,
      last_name: `#${i}`,
      department_id: deptId,
      department: deptId === 1 ? 'Stitching' : 'Stuffing',
      designation: 'Operator',
      is_active: true,
    });
    state.hardware_production_events.push({
      id: i,
      employee_id: i,
      department_id: deptId,
      operation_id: 1,
      product_id: 1,
      shift_id: 1,
      quantity: 80 + (i % 25),
      standard_time_snapshot_minutes: 5,
      processing_status: 'accepted',
      event_timestamp: nowIso,
    });
    state.operation_quality_inspections.push({
      id: i,
      inspection_scope: 'component',
      employee_id: i,
      operation_id: 1,
      product_id: 1,
      submitted_qty: 80 + (i % 25),
      first_pass_accepted_qty: 75 + (i % 25),
      rejected_qty: 3,
      rework_qty: 2,
      accepted_after_rework_qty: 1,
      pending_inspection_qty: 0,
      inspected_at: nowIso,
    });
  }

  const users: Record<string, TestUserProfile> = {
    admin: { id: 1, email: 'admin@nexora.test', role: 'super_admin', roles: ['super_admin'], permissions: ['*'] },
    sup1: {
      id: 2,
      email: 'sup1@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Stitching',
      permissions: ['dashboard.view', 'dashboard.employee_performance.view'],
    },
    sup2: {
      id: 3,
      email: 'sup2@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Stuffing',
      permissions: ['dashboard.view', 'dashboard.employee_performance.view'],
    },
  };

  const { baseUrl, cleanup } = await buildTestServer(state, users);
  try {
    const startMs = Date.now();
    const responses = await Promise.all([
      apiCall(baseUrl, '/api/dashboard/employee-performance?page=1&limit=25', { token: 'admin' }),
      apiCall(baseUrl, '/api/dashboard/employee-performance?page=20&limit=25', { token: 'admin' }),
      apiCall(baseUrl, '/api/dashboard/employee-performance?page=1&limit=20', { token: 'sup1' }),
      apiCall(baseUrl, '/api/dashboard/employee-performance?page=1&limit=20', { token: 'sup2' }),
      apiCall(baseUrl, '/api/dashboard/summary', { token: 'admin' }),
      apiCall(baseUrl, '/api/dashboard/production', { token: 'admin' }),
      apiCall(baseUrl, '/api/dashboard/quality', { token: 'admin' }),
      apiCall(baseUrl, '/api/performance/roster?page=1&limit=50', { token: 'admin' }),
    ]);
    const elapsedMs = Date.now() - startMs;

    for (const r of responses) assert.equal(r.status, 200);
    assert.equal(responses[0].json.data.pagination.total, 500);
    assert.equal(responses[0].json.data.pagination.total_pages, 20);
    assert.equal(responses[0].json.data.leaderboard.length, 25);
    assert.equal(responses[1].json.data.leaderboard.length, 25);

    assert.equal(responses[2].json.data.pagination.total, 250);
    assert.ok(responses[2].json.data.leaderboard.every((r: any) => r.department === 'Stitching'));
    assert.equal(responses[3].json.data.pagination.total, 250);
    assert.ok(responses[3].json.data.leaderboard.every((r: any) => r.department === 'Stuffing'));
    assert.ok(elapsedMs < 5000, `Expected 8 concurrent 500-employee requests under 5s, took ${elapsedMs}ms`);
  } finally {
    cleanup();
  }
});

// ============================================================================
// TEST G: REGISTRATION LATEST_DEFAULTS & SIDEBAR-ONLY DASHBOARD NAVIGATION
// ============================================================================
test('Test G: Performance registration latest_defaults persistence + sidebar-only Dashboard config and canonical drilldown routes', async () => {
  const state = createEmptyDbState();
  state.departments = [
    { id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' },
    { id: 2, code: 'QC', name: 'Quality Control', is_active: true, status: 'active' },
  ];
  state.roles = [
    { id: 10, code: 'TAILOR', name: 'Tailor', is_active: true, status: 'active' },
    { id: 11, code: 'INSPECTOR', name: 'Quality Inspector', is_active: true, status: 'active' },
  ];

  const users: Record<string, TestUserProfile> = {
    super_admin: { id: 1, email: 'admin@nexora.test', role: 'super_admin', roles: ['super_admin'], permissions: ['*'] },
    supervisor: {
      id: 2,
      email: 'sup@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Stitching',
      permissions: ['dashboard.view', 'performance.view', 'performance.employees.register'],
    },
    qc_only: {
      id: 3,
      email: 'qc@nexora.test',
      role: 'quality_inspector',
      roles: ['quality_inspector'],
      department: 'Quality Control',
      permissions: ['dashboard.view', 'operations.quality.inspect'],
    },
  };

  const { baseUrl, cleanup } = await buildTestServer(state, users);
  try {
    const emptyOpts = await apiCall(baseUrl, '/api/performance/options', { token: 'super_admin' });
    assert.equal(emptyOpts.status, 200);
    assert.deepEqual(emptyOpts.json.data.latest_defaults, {
      employee_type: null,
      department_id: null,
      role_id: null,
    });

    const reg1 = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'super_admin',
      body: {
        first_name: 'Nadia',
        last_name: 'Perera',
        hardware_id: 'HW-DEF-01',
        employee_type: 'training',
        department_id: 1,
        role_id: 10,
      },
    });
    assert.equal(reg1.status, 201);

    const afterReg1 = await apiCall(baseUrl, '/api/performance/options', { token: 'super_admin' });
    assert.deepEqual(afterReg1.json.data.latest_defaults, {
      employee_type: 'training',
      department_id: 1,
      role_id: 10,
    });

    const reg2 = await apiCall(baseUrl, '/api/performance/roster', {
      method: 'POST',
      token: 'super_admin',
      body: {
        first_name: 'Kamal',
        last_name: 'Silva',
        hardware_id: 'HW-DEF-02',
        employee_type: 'third_party',
        department_id: 2,
        role_id: 11,
      },
    });
    assert.equal(reg2.status, 201);

    const afterReg2 = await apiCall(baseUrl, '/api/performance/options', { token: 'super_admin' });
    assert.deepEqual(afterReg2.json.data.latest_defaults, {
      employee_type: 'third_party',
      department_id: 2,
      role_id: 11,
    });

    const supOpts = await apiCall(baseUrl, '/api/performance/options', { token: 'supervisor' });
    assert.equal(supOpts.status, 200);
    assert.equal(supOpts.json.data.departments.length, 1);
    assert.equal(supOpts.json.data.departments[0].id, 1);
    assert.deepEqual(supOpts.json.data.latest_defaults, {
      employee_type: 'training',
      department_id: 1,
      role_id: 10,
    });

    state.departments[1].is_active = false;
    state.departments[1].status = 'inactive';
    const afterDeactivate = await apiCall(baseUrl, '/api/performance/options', { token: 'super_admin' });
    assert.deepEqual(afterDeactivate.json.data.latest_defaults, {
      employee_type: 'third_party',
      department_id: null,
      role_id: 11,
    });

    const adminConfig = await apiCall(baseUrl, '/api/dashboard/config', { token: 'super_admin' });
    assert.equal(adminConfig.status, 200);
    assert.deepEqual(adminConfig.json.data.quick_actions, []);

    const qcConfig = await apiCall(baseUrl, '/api/dashboard/config', { token: 'qc_only' });
    assert.equal(qcConfig.status, 200);
    assert.deepEqual(qcConfig.json.data.quick_actions, []);

    const summaryRes = await apiCall(baseUrl, '/api/dashboard/summary', { token: 'super_admin' });
    assert.equal(summaryRes.status, 200);
    const sData = summaryRes.json.data;
    assert.equal(sData.employee_kpis.drilldown_route, '/workforce/operations-engine');
    assert.equal(sData.production_kpis.drilldown_route, '/workforce/operations-engine/quality');
    assert.equal(sData.finished_product_kpis.drilldown_route, '/workforce/operations-engine/readiness');
    assert.equal(sData.forecast_kpis.drilldown_route, '/workforce/operations-engine/forecasting');
  } finally {
    cleanup();
  }
});

// ============================================================================
// TEST H: PG SCHEMA ERROR NON-SUPPRESSION, HISTORY, BULK IMPORT, PRESETS & MULTI-PERIOD
// ============================================================================
test('Test H: PostgreSQL 42P01/42703 errors return HTTP 500 (no silent suppression), Employee History, Bulk CSV Import/Upsert, Saved Filter Presets & Multi-Period Comparison', async () => {
  const state = createEmptyDbState();
  state.departments = [
    { id: 1, code: 'STITCH', name: 'Stitching', is_active: true, status: 'active' },
    { id: 2, code: 'PACK', name: 'Packing', is_active: true, status: 'active' },
  ];
  state.roles = [{ id: 10, code: 'TAILOR', name: 'Tailor', is_active: true, status: 'active' }];
  state.manufacturing_operations = [
    { id: 1, operation_code: 'OP-1', name: 'Stitching Op', uom: 'pcs', standard_time_minutes: 5, status: 'active' },
  ];

  const users: Record<string, TestUserProfile> = {
    super_admin: { id: 1, email: 'admin@nexora.test', role: 'super_admin', roles: ['super_admin'], permissions: ['*'] },
    dept_sup: {
      id: 2,
      email: 'sup@nexora.test',
      role: 'performance_user',
      roles: ['performance_user'],
      department: 'Stitching',
      permissions: ['performance.view', 'performance.manage', 'dashboard.view'],
    },
  };

  const { baseUrl, cleanup } = await buildTestServer(state, users);
  try {
    // 1. PostgreSQL 42P01 and 42703 MUST return HTTP 500 with explicit error code (NEVER silently suppressed)
    state.simulateSchemaErrorCode = '42P01';
    const err42p01 = await apiCall(baseUrl, '/api/dashboard/employee-performance', { token: 'super_admin' });
    assert.equal(err42p01.status, 500);
    assert.equal(err42p01.json.code, '42P01');

    state.simulateSchemaErrorCode = '42703';
    const err42703 = await apiCall(baseUrl, '/api/dashboard/production', { token: 'super_admin' });
    assert.equal(err42703.status, 500);
    assert.equal(err42703.json.code, '42703');
    state.simulateSchemaErrorCode = null;

    // 2. Bulk CSV Import (2 valid rows + 1 duplicate hardware_id row -> partial success without rolling back valid rows)
    const csvText = [
      'first_name,last_name,hardware_id,employee_type,department,role',
      'Maya,Fernando,HW-BULK-01,full_time,Stitching,Tailor',
      'Ruwan,Silva,HW-BULK-02,training,Packing,Tailor',
      'Dup,Worker,HW-BULK-01,full_time,Stitching,Tailor',
    ].join('\n');

    const bulkRes = await apiCall(baseUrl, '/api/performance/roster/bulk-import', {
      method: 'POST',
      token: 'super_admin',
      body: { mode: 'create_only', csv_text: csvText },
    });
    assert.equal(bulkRes.status, 200);
    assert.equal(bulkRes.json.data.created, 2);
    assert.equal(bulkRes.json.data.failed, 1);

    const maya = bulkRes.json.data.created_employees[0];
    const ruwan = bulkRes.json.data.created_employees[1];

    // 3. Edit Maya and verify Employee History + Department Scope isolation
    const editRes = await apiCall(baseUrl, `/api/performance/roster/${maya.id}`, {
      method: 'PUT',
      token: 'super_admin',
      body: { first_name: 'Maya', last_name: 'Perera', hardware_id: 'HW-BULK-01', employee_type: 'full_time', department_id: 1, role_id: 10 },
    });
    assert.equal(editRes.status, 200);

    const histRes = await apiCall(baseUrl, `/api/performance/roster/${maya.id}/history`, { token: 'super_admin' });
    assert.equal(histRes.status, 200);
    assert.ok(histRes.json.data.edit_history.length >= 1);

    // Dept supervisor in Stitching blocked from viewing Packing employee's history -> 403
    const crossHist = await apiCall(baseUrl, `/api/performance/roster/${ruwan.id}/history`, { token: 'dept_sup' });
    assert.equal(crossHist.status, 403);

    // 4. Bulk Upsert updates existing employee by emp_id
    const upsertRes = await apiCall(baseUrl, '/api/performance/roster/bulk-import', {
      method: 'POST',
      token: 'super_admin',
      body: {
        mode: 'upsert',
        rows: [
          { emp_id: maya.emp_id, first_name: 'Maya', last_name: 'Updated', hardware_id: 'HW-BULK-01', employee_type: 'full_time', department: 'Stitching', role: 'Tailor' },
        ],
      },
    });
    assert.equal(upsertRes.status, 200);
    assert.equal(upsertRes.json.data.updated, 1);

    // 5. Saved Dashboard Filter Presets (POST, GET, DELETE)
    const savePreset = await apiCall(baseUrl, '/api/dashboard/filter-presets', {
      method: 'POST',
      token: 'super_admin',
      body: { preset_name: 'Stitching Weekly', module_key: 'dashboard', filter_json: { period: 'this_week', department_id: '1' }, is_default: true },
    });
    assert.equal(savePreset.status, 201);
    const presetId = savePreset.json.data.id;

    const listPresets = await apiCall(baseUrl, '/api/dashboard/filter-presets?module_key=dashboard', { token: 'super_admin' });
    assert.equal(listPresets.status, 200);
    assert.equal(listPresets.json.data.length, 1);
    assert.equal(listPresets.json.data[0].preset_name, 'Stitching Weekly');

    const delPreset = await apiCall(baseUrl, `/api/dashboard/filter-presets/${presetId}`, { method: 'DELETE', token: 'super_admin' });
    assert.equal(delPreset.status, 200);

    // 6. Multi-Period Comparison Endpoint
    const mpRes = await apiCall(baseUrl, '/api/dashboard/multi-period', { token: 'super_admin' });
    assert.equal(mpRes.status, 200);
    assert.equal(mpRes.json.data.periods.length, 4);
  } finally {
    cleanup();
  }
});
