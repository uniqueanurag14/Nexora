/**
 * NEXORA ERP — Phase 5 Verification Suite:
 * Employee Performance Dashboard, KPI Exactness, Ties & Insufficient Data Ranking,
 * Weighted Time/Dept/Op Aggregations, Combined Filters, Employee Detail & Work History,
 * Side-by-Side Comparison, Real-Only Alerts, Formula-Sanitized Exports & RBAC Scope Isolation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DISABLE_PG_FOR_TESTS = 'true';

import http from 'node:http';
import express, { Response, NextFunction } from 'express';
import * as XLSX from 'xlsx';
import { setTestDbProvider, DbPoolHandle } from '../server/db';
import { createOperationsPerformanceRouter } from '../server/operationsPerformanceRoutes';
import { store } from '../server/store';
import {
  DEFAULT_PHASE4_CATEGORIES,
  runPhase4CalculationEngine,
  type Phase4SourceCycle,
  type Phase4SourceEmployee,
  type Phase4SourceHardwareEvent,
  type Phase4SourceOperation,
} from '../server/services/performanceCalculationEngine';
import {
  buildPhase5DashboardData,
  buildPhase5EmployeeComparison,
  resolvePhase5DateRange,
} from '../server/services/phase5DashboardService';
import { buildCsvBuffer, sanitizeSpreadsheetCell } from '../server/operationsPhase5Routes';

function makeOps(): Phase4SourceOperation[] {
  return [
    { id: 1, operation_code: 'A', name: 'Work A', standard_time_seconds: 60, standard_time_minutes: 1, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 2, operation_code: 'B', name: 'Work B', standard_time_seconds: 120, standard_time_minutes: 2, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 3, operation_code: 'C', name: 'Work C', standard_time_seconds: 90, standard_time_minutes: 1.5, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
  ];
}

function makeEmp(
  id: number,
  empId: string,
  name: string,
  deptId = 1,
  deptName = 'Stitching',
  teamName = 'Team Alpha',
  lineName = 'Line 1'
): Phase4SourceEmployee {
  return {
    employee_id: id,
    emp_id: empId,
    employee_name: name,
    department_id: deptId,
    department_name: deptName,
    team_name: teamName,
    line_name: lineName,
    hardware_id: `BTN-${id}`,
    is_active: true,
    status: 'active',
  };
}

function makePair(opts: {
  seq: number;
  employeeId: number;
  empId: string;
  deptId?: number;
  opId: number;
  startIso: string;
  endIso: string;
  status?: string;
  hwStatus?: string;
  isTest?: boolean;
  pauseHistory?: any[];
  assignmentId?: number;
  shiftId?: number;
  shiftName?: string;
}): { cycle: Phase4SourceCycle; event: Phase4SourceHardwareEvent } {
  const cycle: Phase4SourceCycle = {
    id: opts.seq,
    session_code: `CYC-${opts.seq}`,
    employee_id: opts.employeeId,
    assignment_id: opts.assignmentId ?? 1,
    operation_id: opts.opId,
    product_id: 1,
    status: opts.status ?? 'completed',
    started_at: opts.startIso,
    paused_at: null,
    completed_at: opts.status === 'running' ? null : opts.endIso,
    cancelled_at: null,
    completed_qty: 1,
    excluded_pause_seconds: 0,
    actual_productive_seconds: null,
    pause_history: opts.pauseHistory ?? [],
    completion_event_id: opts.seq,
  };
  const event: Phase4SourceHardwareEvent = {
    id: opts.seq,
    event_uid: `EV-${opts.seq}`,
    hardware_id: `BTN-${opts.employeeId}`,
    employee_id: opts.employeeId,
    emp_id: opts.empId,
    department_id: opts.deptId ?? 1,
    product_id: 1,
    operation_id: opts.opId,
    assignment_id: opts.assignmentId ?? 1,
    work_cycle_id: opts.seq,
    shift_id: opts.shiftId ?? 1,
    shift_name: opts.shiftName ?? 'Day Shift',
    quantity: 1,
    standard_time_snapshot_minutes: null,
    event_timestamp: opts.endIso,
    cycle_started_at: opts.startIso,
    cycle_completed_at: opts.endIso,
    excluded_pause_seconds: 0,
    actual_duration_seconds: null,
    processing_status: opts.hwStatus ?? 'accepted',
    is_test_event: Boolean(opts.isTest),
    exception_reason: null,
  };
  return { cycle, event };
}

test('Date preset resolution supports Today, Yesterday, This Week, Last Week, This Month, Last Month & Custom Date Range', () => {
  const ref = new Date('2026-12-16T10:30:00.000Z'); // Wednesday

  const today = resolvePhase5DateRange({ period_preset: 'today' }, ref);
  assert.deepEqual(today, { period_preset: 'today', period_type: 'daily', period_start: '2026-12-16', period_end: '2026-12-16' });

  const yesterday = resolvePhase5DateRange({ period_preset: 'yesterday' }, ref);
  assert.deepEqual(yesterday, { period_preset: 'yesterday', period_type: 'daily', period_start: '2026-12-15', period_end: '2026-12-15' });

  const thisWeek = resolvePhase5DateRange({ period_preset: 'this_week' }, ref);
  assert.deepEqual(thisWeek, { period_preset: 'this_week', period_type: 'weekly', period_start: '2026-12-14', period_end: '2026-12-16' });

  const lastWeek = resolvePhase5DateRange({ period_preset: 'last_week' }, ref);
  assert.deepEqual(lastWeek, { period_preset: 'last_week', period_type: 'weekly', period_start: '2026-12-07', period_end: '2026-12-13' });

  const thisMonth = resolvePhase5DateRange({ period_preset: 'this_month' }, ref);
  assert.deepEqual(thisMonth, { period_preset: 'this_month', period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-16' });

  const lastMonth = resolvePhase5DateRange({ period_preset: 'last_month' }, ref);
  assert.deepEqual(lastMonth, { period_preset: 'last_month', period_type: 'monthly', period_start: '2026-11-01', period_end: '2026-11-30' });

  const custom = resolvePhase5DateRange({ period_preset: 'custom', start_date: '2026-12-12', end_date: '2026-12-05' }, ref);
  assert.deepEqual(custom, { period_preset: 'custom', period_type: 'custom', period_start: '2026-12-05', period_end: '2026-12-12' });
});

test('Phase 5 Summary Cards, Tied Ranking (1,1,3), Insufficient Data Exclusion, Weighted Trends & Alerts', () => {
  const ops = makeOps();
  const emps = [
    makeEmp(1, 'EMP-1', 'Alice', 1, 'Stitching', 'Team A', 'Line 1'), // Work A (60s): 48s * 2 = 96s -> 125%
    makeEmp(2, 'EMP-2', 'Bob', 1, 'Stitching', 'Team A', 'Line 1'),   // Work B (120s): 96s * 2 = 192s -> 125% (tie #1!)
    makeEmp(3, 'EMP-3', 'Cara', 2, 'Packing', 'Team B', 'Line 2'),    // Work C (90s): 108s * 2 = 216s -> 83.33% (rank #3, below 100%)
    makeEmp(4, 'EMP-4', 'Dan', 2, 'Packing', 'Team B', 'Line 2'),     // Only 1 unit (min_completed_units = 2) -> Insufficient! Unranked!
    makeEmp(5, 'EMP-5', 'Eva', 2, 'Packing', 'Team B', 'Line 2'),     // No work -> Unranked!
  ];

  const pairs = [
    // Alice Day 1 & Day 2 (2 units Work A = 120s std in 96s prod -> 125%)
    makePair({ seq: 1, employeeId: 1, empId: 'EMP-1', opId: 1, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:00:48.000Z' }),
    makePair({ seq: 2, employeeId: 1, empId: 'EMP-1', opId: 1, startIso: '2026-12-11T08:00:00.000Z', endIso: '2026-12-11T08:00:48.000Z' }),
    // Bob (2 units Work B = 240s std in 192s prod -> 125%)
    makePair({ seq: 3, employeeId: 2, empId: 'EMP-2', opId: 2, startIso: '2026-12-10T09:00:00.000Z', endIso: '2026-12-10T09:01:36.000Z' }),
    makePair({ seq: 4, employeeId: 2, empId: 'EMP-2', opId: 2, startIso: '2026-12-11T09:00:00.000Z', endIso: '2026-12-11T09:01:36.000Z' }),
    // Cara (2 units Work C = 180s std in 216s prod -> 83.33%)
    makePair({ seq: 5, employeeId: 3, empId: 'EMP-3', deptId: 2, opId: 3, startIso: '2026-12-10T10:00:00.000Z', endIso: '2026-12-10T10:01:48.000Z' }),
    makePair({ seq: 6, employeeId: 3, empId: 'EMP-3', deptId: 2, opId: 3, startIso: '2026-12-11T10:00:00.000Z', endIso: '2026-12-11T10:01:48.000Z' }),
    // Dan (1 unit Work C = 90s std in 90s prod -> Insufficient Data because min_completed_units = 2)
    makePair({ seq: 7, employeeId: 4, empId: 'EMP-4', deptId: 2, opId: 3, startIso: '2026-12-11T11:00:00.000Z', endIso: '2026-12-11T11:01:30.000Z' }),
  ];

  const phase4 = runPhase4CalculationEngine({
    period_type: 'weekly',
    period_start: '2026-12-10',
    period_end: '2026-12-11',
    policy: { min_completed_units: 2, min_completed_cycles: 2, min_productive_minutes: 0 },
    employees: emps,
    operations: ops,
    standard_history: [],
    assignments: [],
    work_cycles: pairs.map((p) => p.cycle),
    hardware_events: pairs.map((p) => p.event),
    downtime_logs: [],
    reference_now: new Date('2026-12-12T00:00:00.000Z'),
  });

  const dash = buildPhase5DashboardData(phase4, { period_preset: 'this_week' });

  assert.equal(dash.title, 'Employee Performance');
  // 3 evaluated (Alice, Bob, Cara); Dan = insufficient, Eva = no work
  assert.equal(dash.summary.employees_evaluated, 3);
  assert.equal(dash.summary.employees_in_scope, 5);
  assert.equal(dash.summary.insufficient_data_employees, 1);
  assert.equal(dash.summary.above_standard_count, 2);
  assert.equal(dash.summary.meeting_standard_count, 2);
  assert.equal(dash.summary.needs_improvement_count, 1);
  assert.equal(dash.summary.total_completed_work, 7);

  // Summed seconds: (120 + 240 + 180 + 90) = 630s std / (96 + 192 + 216 + 90) = 594s prod = 106.06%
  assert.equal(dash.summary.standard_time_earned_seconds, 630);
  assert.equal(dash.summary.actual_productive_seconds, 594);
  assert.equal(dash.summary.average_production_efficiency_pct, 106.06);

  // Tied Ranking: Bob & Alice both 125% (#1, #1), Cara 83.33% (#3), Dan & Eva null rank
  const byEmp = new Map(dash.ranking.map((r) => [r.employee_id, r]));
  assert.equal(byEmp.get(1)!.rank, 1);
  assert.equal(byEmp.get(2)!.rank, 1);
  assert.equal(byEmp.get(3)!.rank, 3);
  assert.equal(byEmp.get(4)!.rank, null);
  assert.equal(byEmp.get(4)!.data_status, 'Insufficient');
  assert.equal(byEmp.get(5)!.rank, null);
  assert.equal(byEmp.get(5)!.data_status, 'No Work');

  // Operation-wise performance flags slower-than-standard operation C
  const opC = dash.operations.find((o) => o.operation_code === 'C')!;
  assert.equal(opC.taking_longer_than_standard, true);
  assert.equal(opC.employees.length, 2);

  // Weighted trends across 2 days:
  // Day 1 (2026-12-10): std = 60+120+90 = 270s, prod = 48+96+108 = 252s -> 107.14%
  // Day 2 (2026-12-11): std = 60+120+90+90 = 360s, prod = 48+96+108+90 = 342s -> 105.26%
  assert.equal(dash.trends.daily.length, 2);
  assert.equal(dash.trends.daily[0].efficiency_pct, 107.14);
  assert.equal(dash.trends.daily[1].efficiency_pct, 105.26);

  // Real alerts generated strictly from Phase 4 flags/thresholds
  assert.ok(dash.alerts.some((a) => a.alert_type === 'below_threshold' && a.employee_id === 3));
  assert.ok(dash.alerts.some((a) => a.alert_type === 'insufficient_data' && a.employee_id === 4));
  assert.ok(dash.alerts.some((a) => a.alert_type === 'slow_operation' && a.operation_id === 3));
  assert.ok(dash.alerts.some((a) => a.alert_type === 'department_efficiency_drop' && a.department_name === 'Packing'));

  // Search filter isolates Cara and recalculates summary cards cleanly
  const searchDash = buildPhase5DashboardData(phase4, { period_preset: 'this_week', search: 'Cara' });
  assert.equal(searchDash.summary.employees_evaluated, 1);
  assert.equal(searchDash.summary.average_production_efficiency_pct, 83.33);
  assert.equal(searchDash.ranking.length, 1);

  // Compare employees detects different operation mix and workload differences + scope disclaimer
  const cmp = buildPhase5EmployeeComparison(phase4, [1, 3]);
  assert.equal(cmp.comparison_notes.operation_mix_differs, true);
  assert.match(cmp.comparison_notes.scope_disclaimer, /not a measure of product quality inspection/i);
});

test('Spreadsheet formula injection protection sanitizes CSV/XLSX dangerous prefixes', () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD|"/c calc"!A0'), '\'=CMD|"/c calc"!A0');
  assert.equal(sanitizeSpreadsheetCell('+1+1'), '\'+1+1');
  assert.equal(sanitizeSpreadsheetCell('-10'), '\'-10');
  assert.equal(sanitizeSpreadsheetCell('@SUM(A1:A2)'), '\'@SUM(A1:A2)');
  assert.equal(sanitizeSpreadsheetCell(125.5), 125.5);

  const csv = buildCsvBuffer([{ Name: '=HYPERLINK("http://evil")', Eff: 125 }]).toString('utf8');
  assert.ok(csv.includes("'=HYPERLINK"));
});

test('Phase 5 HTTP API: dashboard, employee detail + timing history gating, compare, CSV/XLSX export & RBAC scope isolation', async () => {
  const mockDbState = {
    departments: [
      { id: 1, code: 'STITCH', name: 'Stitching' },
      { id: 2, code: 'PACK', name: 'Packing' },
    ],
    performance_employees: [
      { id: 1, emp_id: 'EMP-201', first_name: 'Maya', last_name: 'Rao', department_id: 1, department: 'Stitching', team_name: 'Team A', line_name: 'Line 1', hardware_id: 'BTN-201', is_active: true },
      { id: 2, emp_id: 'EMP-202', first_name: 'Nikhil', last_name: 'Verma', department_id: 1, department: 'Stitching', team_name: 'Team A', line_name: 'Line 1', hardware_id: 'BTN-202', is_active: true },
      { id: 3, emp_id: 'EMP-203', first_name: '=CMD|BAD', last_name: 'Worker', department_id: 2, department: 'Packing', team_name: 'Team B', line_name: 'Line 2', hardware_id: 'BTN-203', is_active: true },
    ],
    manufacturing_operations: [
      { id: 1, operation_code: 'A', name: 'Work A', standard_time_minutes: 1, standard_time_seconds: 60, effective_from: '2026-12-01T00:00:00.000Z', status: 'active' },
      { id: 2, operation_code: 'B', name: 'Work B', standard_time_minutes: 2, standard_time_seconds: 120, effective_from: '2026-12-01T00:00:00.000Z', status: 'active' },
    ],
    operation_standard_history: [
      { id: 11, operation_id: 1, product_id: null, version_number: 1, standard_time_minutes: 1, standard_time_seconds: 60, effective_from: '2026-12-01T00:00:00.000Z', effective_to: null },
      { id: 12, operation_id: 2, product_id: null, version_number: 1, standard_time_minutes: 2, standard_time_seconds: 120, effective_from: '2026-12-01T00:00:00.000Z', effective_to: null },
    ],
    manufacturing_shifts: [{ id: 1, name: 'Day Shift', is_active: true }],
    employee_operation_assignments: [
      { id: 101, assignment_code: 'ASG-201', employee_id: 1, operation_id: 1, product_id: 1, standard_time_version_id: 11, assignment_date: '2026-12-10', shift_id: 1, shift_name: 'Day Shift', workstation: 'Line 1', status: 'active', start_at: '2026-12-10T08:00:00.000Z', end_at: null },
      { id: 102, assignment_code: 'ASG-202', employee_id: 2, operation_id: 2, product_id: 1, standard_time_version_id: 12, assignment_date: '2026-12-10', shift_id: 1, shift_name: 'Day Shift', workstation: 'Line 1', status: 'active', start_at: '2026-12-10T08:00:00.000Z', end_at: null },
    ],
    task_time_sessions: [
      {
        id: 501, session_code: 'CYC-501', employee_id: 1, assignment_id: 101, operation_id: 1, product_id: 1,
        status: 'completed', started_at: '2026-12-10T08:00:00.000Z', paused_at: null, completed_at: '2026-12-10T08:01:00.000Z', cancelled_at: null,
        completed_qty: 1, excluded_pause_seconds: 12, actual_productive_seconds: 48,
        pause_history: [{ paused_at: '2026-12-10T08:00:20.000Z', resumed_at: '2026-12-10T08:00:32.000Z', duration_seconds: 12, category: 'approved_break', approval_status: 'approved' }],
        completion_event_id: 601,
      },
      {
        id: 502, session_code: 'CYC-502', employee_id: 2, assignment_id: 102, operation_id: 2, product_id: 1,
        status: 'completed', started_at: '2026-12-10T09:00:00.000Z', paused_at: null, completed_at: '2026-12-10T09:02:30.000Z', cancelled_at: null,
        completed_qty: 1, excluded_pause_seconds: 0, actual_productive_seconds: 150,
        pause_history: [],
        completion_event_id: 602,
      },
      {
        id: 503, session_code: 'CYC-503', employee_id: 3, assignment_id: 102, operation_id: 1, product_id: 1,
        status: 'completed', started_at: '2026-12-10T10:00:00.000Z', paused_at: null, completed_at: '2026-12-10T10:01:00.000Z', cancelled_at: null,
        completed_qty: 1, excluded_pause_seconds: 0, actual_productive_seconds: 60,
        pause_history: [],
        completion_event_id: 603,
      },
    ],
    hardware_production_events: [
      {
        id: 601, event_uid: 'EV-601', hardware_id: 'BTN-201', employee_id: 1, emp_id: 'EMP-201', department_id: 1, product_id: 1, operation_id: 1,
        assignment_id: 101, work_cycle_id: 501, shift_id: 1, quantity: 1, standard_time_snapshot_minutes: 1,
        event_timestamp: '2026-12-10T08:01:00.000Z', cycle_started_at: '2026-12-10T08:00:00.000Z', cycle_completed_at: '2026-12-10T08:01:00.000Z',
        excluded_pause_seconds: 12, actual_duration_seconds: 48, processing_status: 'accepted', is_test_event: false, exception_reason: null,
      },
      {
        id: 602, event_uid: 'EV-602', hardware_id: 'BTN-202', employee_id: 2, emp_id: 'EMP-202', department_id: 1, product_id: 1, operation_id: 2,
        assignment_id: 102, work_cycle_id: 502, shift_id: 1, quantity: 1, standard_time_snapshot_minutes: 2,
        event_timestamp: '2026-12-10T09:02:30.000Z', cycle_started_at: '2026-12-10T09:00:00.000Z', cycle_completed_at: '2026-12-10T09:02:30.000Z',
        excluded_pause_seconds: 0, actual_duration_seconds: 150, processing_status: 'accepted', is_test_event: false, exception_reason: null,
      },
      {
        id: 603, event_uid: 'EV-603', hardware_id: 'BTN-203', employee_id: 3, emp_id: 'EMP-203', department_id: 2, product_id: 1, operation_id: 1,
        assignment_id: 102, work_cycle_id: 503, shift_id: 1, quantity: 1, standard_time_snapshot_minutes: 1,
        event_timestamp: '2026-12-10T10:01:00.000Z', cycle_started_at: '2026-12-10T10:00:00.000Z', cycle_completed_at: '2026-12-10T10:01:00.000Z',
        excluded_pause_seconds: 0, actual_duration_seconds: 60, processing_status: 'accepted', is_test_event: false, exception_reason: null,
      },
    ],
    production_downtime_logs: [] as any[],
    performance_scoring_policies: [
      {
        id: 1, policy_name: 'Default Policy', version_number: 1, is_active: true,
        min_completed_units: 1, min_productive_minutes: 0, min_completed_cycles: 1,
        only_exclude_approved_pauses: true,
        approved_pause_categories: ['approved_break', 'machine_breakdown'],
        efficiency_categories: DEFAULT_PHASE4_CATEGORIES,
        fast_cycle_threshold_ratio: 0.35, slow_cycle_threshold_ratio: 3.0, repeated_fast_cycle_count: 3,
      },
    ],
    performance_calculation_flags: [] as any[],
  };

  const mockPool: DbPoolHandle = {
    async query(rawSql: string, params: any[] = []) {
      const sql = rawSql.replace(/\s+/g, ' ').trim();
      const upper = sql.toUpperCase();

      if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) return { rows: mockDbState.performance_scoring_policies };
      if (upper.includes('FROM DEPARTMENTS')) {
        if (upper.includes('WHERE ID = $1')) {
          return { rows: mockDbState.departments.filter((d) => d.id === Number(params[0])) };
        }
        if (upper.includes('LOWER(TRIM(NAME)) = LOWER(TRIM($1))')) {
          const target = String(params[0] || '').trim().toLowerCase();
          return { rows: mockDbState.departments.filter((d) => d.name.toLowerCase() === target) };
        }
        return { rows: mockDbState.departments };
      }

      if (upper.includes('FROM PERFORMANCE_EMPLOYEES PE')) {
        if (upper.includes('PRODUCTION_TEAM_MEMBERS')) throw new Error('fallback');
        let rows = mockDbState.performance_employees.map((e) => ({
          employee_id: e.id,
          emp_id: e.emp_id,
          employee_name: `${e.first_name} ${e.last_name}`,
          department_id: e.department_id,
          department_name: e.department,
          team_name: e.team_name,
          line_name: e.line_name,
          hardware_id: e.hardware_id,
          is_active: e.is_active,
          status: 'active',
        }));
        if (upper.includes('PE.ID = $1')) rows = rows.filter((r) => r.employee_id === Number(params[0]));
        if (upper.includes('PE.ID = ANY(')) {
          const ids = Array.isArray(params[0]) ? params[0].map(Number) : [];
          rows = rows.filter((r) => ids.includes(r.employee_id));
        }
        if (upper.includes('PE.DEPARTMENT_ID = $1')) rows = rows.filter((r) => r.department_id === Number(params[0]));
        return { rows };
      }

      if (upper.includes('SELECT ID, DEPARTMENT_ID, DEPARTMENT FROM PERFORMANCE_EMPLOYEES')) {
        return { rows: mockDbState.performance_employees.filter((e) => e.id === Number(params[0])) };
      }

      if (upper.includes('SELECT ID, EMP_ID, TRIM(CONCAT')) {
        return {
          rows: mockDbState.performance_employees.map((e) => ({
            id: e.id,
            emp_id: e.emp_id,
            full_name: `${e.first_name} ${e.last_name}`,
            department_id: e.department_id,
            department_name: e.department,
          })),
        };
      }

      if (upper.includes('SELECT ID FROM PERFORMANCE_EMPLOYEES')) {
        const key = String(params[0] ?? '').trim().toLowerCase();
        return {
          rows: mockDbState.performance_employees
            .filter((e) => e.id === Number(params[0]) || e.emp_id.toLowerCase() === key)
            .map((e) => ({ id: e.id })),
        };
      }

      if (upper.includes('FROM MANUFACTURING_OPERATIONS')) return { rows: mockDbState.manufacturing_operations };
      if (upper.includes('FROM OPERATION_STANDARD_HISTORY')) return { rows: mockDbState.operation_standard_history };
      if (upper.includes('FROM MANUFACTURING_SHIFTS')) return { rows: mockDbState.manufacturing_shifts };
      if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
        if (upper.includes('DISTINCT TRIM(WORKSTATION)')) {
          return { rows: [{ line_name: 'Line 1' }, { line_name: 'Line 2' }] };
        }
        return { rows: mockDbState.employee_operation_assignments };
      }
      if (upper.includes('FROM TASK_TIME_SESSIONS TS')) return { rows: mockDbState.task_time_sessions };
      if (upper.includes('FROM TASK_TIME_SESSIONS WHERE ID = ANY')) {
        const ids = Array.isArray(params[0]) ? params[0].map(Number) : [];
        return { rows: mockDbState.task_time_sessions.filter((s) => ids.includes(s.id) && s.employee_id === Number(params[1])) };
      }
      if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS E')) return { rows: mockDbState.hardware_production_events };
      if (upper.includes('FROM PRODUCTION_DOWNTIME_LOGS')) return { rows: mockDbState.production_downtime_logs };
      if (upper.includes('FROM PERFORMANCE_CALCULATION_FLAGS')) return { rows: mockDbState.performance_calculation_flags };
      if (upper.includes('FROM PRODUCTION_TEAMS')) return { rows: [{ name: 'Team A' }, { name: 'Team B' }] };
      return { rows: [] };
    },
    async connect() {
      return { query: (s: string, p?: any[]) => mockPool.query(s, p), release() {} };
    },
  };

  setTestDbProvider(() => mockPool);

  let currentActor: { id: number; email: string; role: string } = {
    id: 1,
    email: 'superadmin@nexora.test',
    role: 'super_admin',
  };

  // Provision temporary users inside store to test Supervisor, Limited-Perm Analyst, and Self Employee
  const origFindById = store.findUserById.bind(store);
  const origGetRoles = store.getUserActiveRoles.bind(store);
  const origGetPerms = store.getUserEffectivePermissions.bind(store);
  const origGetScope = store.getUserDataScope.bind(store);

  const syntheticUsers: Record<number, any> = {
    1: { id: 1, email: 'superadmin@nexora.test', role: 'super_admin', roles: ['super_admin'], permissions: ['*'] },
    2: {
      id: 2,
      email: 'sup.stitch@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Stitching',
      permissions: [
        'performance.dashboard.view',
        'performance.employees.view',
        'performance.employee_details.view',
        'performance.operations_breakdown.view',
        'performance.department_breakdown.view',
        'performance.compare.view',
        'performance.timing_history.view',
        'performance.flags.view',
        'performance.export',
      ],
    },
    3: {
      id: 3,
      email: 'emp201@nexora.test',
      role: 'employee',
      roles: ['employee'],
      employee_id: 'EMP-201',
      department: 'Stitching',
      permissions: ['performance.dashboard.view', 'performance.employees.view', 'performance.employee_details.view'],
    },
    4: {
      id: 4,
      email: 'viewer.notime@nexora.test',
      role: 'analyst',
      roles: ['analyst'],
      department: 'Stitching',
      permissions: ['performance.dashboard.view', 'performance.employees.view', 'performance.employee_details.view'],
      scopeOverride: { scope_mode: 'company', department_ids: [], department_names: [], team_names: [], line_names: [], employee_ids: [], operation_ids: [] },
    },
  };

  (store as any).findUserById = (id: number) => syntheticUsers[id] || origFindById(id);
  (store as any).getUserActiveRoles = (u: any) => (syntheticUsers[u.id] ? u.roles : origGetRoles(u));
  (store as any).getUserEffectivePermissions = (u: any) => (syntheticUsers[u.id] ? u.permissions : origGetPerms(u));
  (store as any).getUserDataScope = (uid: number) =>
    syntheticUsers[uid]?.scopeOverride !== undefined ? syntheticUsers[uid].scopeOverride : origGetScope(uid);

  const app = express();
  app.use(express.json());
  app.use(
    '/api/operations-engine',
    createOperationsPerformanceRouter({
      authenticateToken: (req: any, _res: Response, next: NextFunction) => {
        const u = syntheticUsers[currentActor.id];
        req.user = {
          id: currentActor.id,
          email: currentActor.email,
          role: currentActor.role,
          roles: u?.roles || [currentActor.role],
          permissions: u?.permissions || [],
        };
        next();
      },
      requirePermission: (perm: string) => (req: any, res: Response, next: NextFunction) => {
        const u = syntheticUsers[req.user?.id];
        const perms = new Set<string>(u?.permissions || []);
        if (perms.has('*') || perms.has(perm)) return next();
        return res.status(403).json({ success: false, message: 'Forbidden' });
      },
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/operations-engine`;

  try {
    // 1. Super Admin loads full Phase 5 dashboard
    const rDash = await fetch(`${baseUrl}/phase5/dashboard?period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rDash.status, 200);
    const jDash: any = await rDash.json();
    assert.equal(jDash.success, true);
    assert.equal(jDash.data.title, 'Employee Performance');
    assert.equal(jDash.data.summary.employees_evaluated, 3);
    // Maya: 60s std / 48s prod (125%), Nikhil: 120s std / 150s prod (80%), Worker3: 60s std / 60s prod (100%)
    // Summed: 240s std / 258s prod = 93.02%
    assert.equal(jDash.data.summary.average_production_efficiency_pct, 93.02);
    assert.equal(jDash.data.ranking.length, 3);
    assert.equal(jDash.data.operations.length, 2);
    assert.equal(jDash.data.departments.length, 2);

    // 2. Employee Detail View with Timing History permission returns pause intervals & historical std time
    const rDetail = await fetch(`${baseUrl}/phase5/employees/1?period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rDetail.status, 200);
    const jDetail: any = await rDetail.json();
    assert.equal(jDetail.data.can_view_timing_history, true);
    assert.equal(jDetail.data.work_history.length, 1);
    assert.equal(jDetail.data.work_history[0].assignment_code, 'ASG-201');
    assert.equal(jDetail.data.work_history[0].standard_time_version_id, 11);
    assert.equal(jDetail.data.work_history[0].pause_history.length, 1);
    assert.equal(jDetail.data.summary.efficiency_pct, 125);

    // 3. Compare Employees endpoint
    const rCmp = await fetch(`${baseUrl}/phase5/compare?employee_ids=1,2&period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rCmp.status, 200);
    const jCmp: any = await rCmp.json();
    assert.equal(jCmp.data.employees.length, 2);
    assert.equal(jCmp.data.comparison_notes.operation_mix_differs, true);

    // 4. CSV & XLSX Export verify exact figures & spreadsheet formula sanitization
    const rCsv = await fetch(`${baseUrl}/phase5/export?format=csv&report_type=employees&period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rCsv.status, 200);
    const csvText = await rCsv.text();
    assert.ok(csvText.includes("'=CMD|BAD Worker"));
    assert.ok(csvText.includes('125'));

    const rXlsx = await fetch(`${baseUrl}/phase5/export?format=xlsx&report_type=employees&period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rXlsx.status, 200);
    const xlsxBuf = Buffer.from(await rXlsx.arrayBuffer());
    const wb = XLSX.read(xlsxBuf, { type: 'buffer' });
    const rows: any[] = XLSX.utils.sheet_to_json(wb.Sheets['Employee Performance']);
    assert.equal(rows.length, 3);
    assert.equal(rows.find((r) => r['Employee ID'] === 'EMP-201')['Efficiency %'], '125%');

    // 5. Department Supervisor strictly isolated to Stitching (403 on Packing dept or employee 3)
    currentActor = { id: 2, email: 'sup.stitch@nexora.test', role: 'department_supervisor' };
    const rSupOk = await fetch(`${baseUrl}/phase5/dashboard?period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rSupOk.status, 200);
    const jSupOk: any = await rSupOk.json();
    assert.equal(jSupOk.data.ranking.length, 2); // Only Maya & Nikhil from Stitching

    const rSupCrossDept = await fetch(`${baseUrl}/phase5/dashboard?department_id=2`);
    assert.equal(rSupCrossDept.status, 403);

    const rSupCrossCompare = await fetch(`${baseUrl}/phase5/compare?employee_ids=1,3`);
    assert.equal(rSupCrossCompare.status, 403);

    // 6. Self-scoped Employee can see ONLY own detail, gets 403 on others, compare, and export
    currentActor = { id: 3, email: 'emp201@nexora.test', role: 'employee' };
    const rSelfDash = await fetch(`${baseUrl}/phase5/dashboard?period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rSelfDash.status, 200);
    const jSelfDash: any = await rSelfDash.json();
    assert.equal(jSelfDash.data.ranking.length, 1);
    assert.equal(jSelfDash.data.ranking[0].emp_id, 'EMP-201');
    assert.equal(jSelfDash.data.departments.length, 0);

    const rSelfOther = await fetch(`${baseUrl}/phase5/employees/2`);
    assert.equal(rSelfOther.status, 403);

    const rSelfCmp = await fetch(`${baseUrl}/phase5/compare?employee_ids=1,2`);
    assert.equal(rSelfCmp.status, 403);

    const rSelfExport = await fetch(`${baseUrl}/phase5/export?format=csv`);
    assert.equal(rSelfExport.status, 403);

    // 7. User without `performance.timing_history.view` gets detail summary WITHOUT raw work history timestamps
    currentActor = { id: 4, email: 'viewer.notime@nexora.test', role: 'analyst' };
    const rNoTime = await fetch(`${baseUrl}/phase5/employees/1?period_preset=custom&start_date=2026-12-10&end_date=2026-12-10`);
    assert.equal(rNoTime.status, 200);
    const jNoTime: any = await rNoTime.json();
    assert.equal(jNoTime.data.can_view_timing_history, false);
    assert.equal(jNoTime.data.work_history, null);
  } finally {
    (store as any).findUserById = origFindById;
    (store as any).getUserActiveRoles = origGetRoles;
    (store as any).getUserEffectivePermissions = origGetPerms;
    (store as any).getUserDataScope = origGetScope;
    setTestDbProvider(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
