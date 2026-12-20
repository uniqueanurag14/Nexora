/**
 * NEXORA ERP — Phase 4 Verification Suite:
 * Central Employee Performance Calculation Engine, Historical Standard Time Preservation,
 * Pause/Downtime Exclusion Policy, Multi-Operation & Department Weighted Aggregation,
 * Minimum Data Rules, Configurable Categories, Anomaly Flags, Recalculation & RBAC Scope.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DISABLE_PG_FOR_TESTS = 'true';

import http from 'node:http';
import express, { Response, NextFunction } from 'express';
import { setTestDbProvider, DbPoolHandle, DbClientLike } from '../server/db';
import { createOperationsPerformanceRouter } from '../server/operationsPerformanceRoutes';
import { store } from '../server/store';
import {
  DEFAULT_PHASE4_CATEGORIES,
  DEFAULT_PHASE4_POLICY,
  INSUFFICIENT_DATA_LABEL,
  classifyEfficiencyCategory,
  calculateCycleActualProductiveSeconds,
  resolveHistoricalStandardTimeSeconds,
  runPhase4CalculationEngine,
  type Phase4SourceAssignment,
  type Phase4SourceCycle,
  type Phase4SourceDowntimeLog,
  type Phase4SourceEmployee,
  type Phase4SourceHardwareEvent,
  type Phase4SourceOperation,
  type Phase4SourceStandardHistory,
} from '../server/services/performanceCalculationEngine';

function makeBaseOps(): Phase4SourceOperation[] {
  return [
    { id: 1, operation_code: 'A', name: 'Work A', standard_time_seconds: 60, standard_time_minutes: 1, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 2, operation_code: 'B', name: 'Work B', standard_time_seconds: 120, standard_time_minutes: 2, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 3, operation_code: 'C', name: 'Work C', standard_time_seconds: 90, standard_time_minutes: 1.5, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 4, operation_code: 'D', name: 'Work D', standard_time_seconds: 180, standard_time_minutes: 3, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
  ];
}

function makeEmp(id: number, empId: string, name: string, deptId = 1, deptName = 'Stitching'): Phase4SourceEmployee {
  return {
    employee_id: id,
    emp_id: empId,
    employee_name: name,
    department_id: deptId,
    department_name: deptName,
    team_name: 'Line 1',
    line_name: 'Line 1',
    hardware_id: `BTN-${id}`,
    is_active: true,
    status: 'active',
  };
}

function makeCycleAndEvent(opts: {
  seq: number;
  employeeId: number;
  empId: string;
  opId: number;
  startIso: string;
  endIso: string;
  stdSnapMin?: number | null;
  status?: string;
  hwStatus?: string;
  isTest?: boolean;
  pauseHistory?: any[];
  excludedPauseSeconds?: number;
  assignmentId?: number | null;
  shiftId?: number | null;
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
    completed_at: opts.status === 'running' || opts.status === 'paused' ? null : opts.endIso,
    cancelled_at: opts.status === 'cancelled' ? opts.endIso : null,
    completed_qty: 1,
    excluded_pause_seconds: opts.excludedPauseSeconds ?? 0,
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
    department_id: 1,
    product_id: 1,
    operation_id: opts.opId,
    assignment_id: opts.assignmentId ?? 1,
    work_cycle_id: opts.seq,
    shift_id: opts.shiftId ?? 1,
    quantity: 1,
    standard_time_snapshot_minutes: opts.stdSnapMin === undefined ? null : opts.stdSnapMin,
    event_timestamp: opts.endIso,
    cycle_started_at: opts.startIso,
    cycle_completed_at: opts.endIso,
    excluded_pause_seconds: opts.excludedPauseSeconds ?? 0,
    actual_duration_seconds: null,
    processing_status: opts.hwStatus ?? 'accepted',
    is_test_event: Boolean(opts.isTest),
    exception_reason: null,
  };
  return { cycle, event };
}

test('Test A & B: Same-operation & multi-operation single-employee precision (125%, 100%, 83.33%) without 100% cap', () => {
  const ops = makeBaseOps();
  const emps = [
    makeEmp(1, 'EMP-1', 'Alice'), // Work A: 48s on 60s std = 125%
    makeEmp(2, 'EMP-2', 'Bob'),   // Work A: 60s on 60s std = 100%
    makeEmp(3, 'EMP-3', 'Cara'),  // Work A: 72s on 60s std = 83.33%
    makeEmp(4, 'EMP-4', 'Dan'),   // Work B (120s): 96s = 125%
    makeEmp(5, 'EMP-5', 'Eva'),   // Work C (90s): 90s = 100%
    makeEmp(6, 'EMP-6', 'Finn'),  // Work D (180s): 144s = 125%
  ];

  const pairs = [
    makeCycleAndEvent({ seq: 1, employeeId: 1, empId: 'EMP-1', opId: 1, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:00:48.000Z' }),
    makeCycleAndEvent({ seq: 2, employeeId: 2, empId: 'EMP-2', opId: 1, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:01:00.000Z' }),
    makeCycleAndEvent({ seq: 3, employeeId: 3, empId: 'EMP-3', opId: 1, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:01:12.000Z' }),
    makeCycleAndEvent({ seq: 4, employeeId: 4, empId: 'EMP-4', opId: 2, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:01:36.000Z' }),
    makeCycleAndEvent({ seq: 5, employeeId: 5, empId: 'EMP-5', opId: 3, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:01:30.000Z' }),
    makeCycleAndEvent({ seq: 6, employeeId: 6, empId: 'EMP-6', opId: 4, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:02:24.000Z' }),
  ];

  const out = runPhase4CalculationEngine({
    period_type: 'daily',
    period_start: '2026-12-10',
    period_end: '2026-12-10',
    employees: emps,
    operations: ops,
    standard_history: [],
    assignments: [],
    work_cycles: pairs.map((p) => p.cycle),
    hardware_events: pairs.map((p) => p.event),
    downtime_logs: [],
    reference_now: new Date('2026-12-11T00:00:00.000Z'),
  });

  const byId = new Map(out.employees.map((e) => [e.employee_id, e]));
  assert.equal(byId.get(1)!.efficiency_pct, 125);
  assert.equal(byId.get(1)!.performance_category, 'Excellent');
  assert.equal(byId.get(2)!.efficiency_pct, 100);
  assert.equal(byId.get(2)!.performance_category, 'Meeting Standard');
  assert.equal(byId.get(3)!.efficiency_pct, 83.33);
  assert.equal(byId.get(3)!.performance_category, 'Attention Required');

  // Test B: Equivalent performance across different standard times produces identical 125%
  assert.equal(byId.get(4)!.efficiency_pct, 125);
  assert.equal(byId.get(5)!.efficiency_pct, 100);
  assert.equal(byId.get(6)!.efficiency_pct, 125);
});

test('Test C: Multi-operation aggregation sums standard time seconds & productive seconds (32m / 35m = 91.43%) rather than averaging percentages', () => {
  const ops = makeBaseOps();
  const emp = makeEmp(10, 'EMP-10', 'MultiOp Worker');
  // 10*A (600s std) in 700s prod, 5*B (600s std) in 650s prod, 4*C (360s std) in 400s prod, 2*D (360s std) in 350s prod
  // Total std = 1920s (32m), Total prod = 2100s (35m) -> 1920 / 2100 * 100 = 91.43%
  const pairs: Array<{ cycle: Phase4SourceCycle; event: Phase4SourceHardwareEvent }> = [];
  let seq = 1;
  let cursorMs = Date.parse('2026-12-10T08:00:00.000Z');
  const pushOpCycles = (opId: number, count: number, durPerUnitSec: number) => {
    for (let i = 0; i < count; i++) {
      const startIso = new Date(cursorMs).toISOString();
      cursorMs += durPerUnitSec * 1000;
      const endIso = new Date(cursorMs).toISOString();
      pairs.push(makeCycleAndEvent({ seq: seq++, employeeId: 10, empId: 'EMP-10', opId, startIso, endIso }));
    }
  };
  pushOpCycles(1, 10, 70);  // 10 * 70s = 700s (85.71%)
  pushOpCycles(2, 5, 130);  // 5 * 130s = 650s (92.31%)
  pushOpCycles(3, 4, 100);  // 4 * 100s = 400s (90.00%)
  pushOpCycles(4, 2, 175);  // 2 * 175s = 350s (102.86%)

  const out = runPhase4CalculationEngine({
    period_type: 'daily',
    period_start: '2026-12-10',
    period_end: '2026-12-10',
    employees: [emp],
    operations: ops,
    standard_history: [],
    assignments: [],
    work_cycles: pairs.map((p) => p.cycle),
    hardware_events: pairs.map((p) => p.event),
    downtime_logs: [],
    reference_now: new Date('2026-12-11T00:00:00.000Z'),
  });

  const res = out.employees[0];
  assert.equal(res.completed_units, 21);
  assert.equal(res.standard_time_earned_seconds, 1920);
  assert.equal(res.standard_time_earned_minutes, 32);
  assert.equal(res.actual_productive_seconds, 2100);
  assert.equal(res.actual_productive_minutes, 35);
  // Note: unweighted avg of (85.71+92.31+90.00+102.86)/4 = 92.72%, which is WRONG! Weighted = 91.43%.
  assert.equal(res.efficiency_pct, 91.43);
  assert.equal(res.performance_category, 'Needs Improvement');
  assert.equal(res.operation_breakdown.length, 4);
});

test('Pause & Downtime handling: approved pauses & non-overlapping approved downtime excluded; unapproved pauses NOT excluded & flagged', () => {
  const ops = makeBaseOps();
  const emp = makeEmp(11, 'EMP-11', 'Pause Tester');

  // Cycle total elapsed: 120s (08:00:00 -> 08:02:00)
  // Approved pause: 08:00:15 -> 08:00:45 (30s, approved)
  // Pending/unapproved pause: 08:00:50 -> 08:01:05 (15s, pending -> must NOT be excluded!)
  // Approved downtime log overlapping pause: 08:00:30 -> 08:01:00 (only 15s from 08:00:45..08:01:00 is non-overlapping!)
  // Wait: 08:00:45..08:01:00 does NOT overlap approved pause (08:00:15..08:00:45), so +15s downtime excluded!
  // Total excluded = 30s approved pause + 15s non-overlapping approved downtime = 45s.
  // Productive time = 120s - 45s = 75s.
  // Standard time (Work C) = 90s -> Efficiency = 90 / 75 * 100 = 120.00%!
  const pauseHist = [
    { paused_at: '2026-12-10T08:00:15.000Z', resumed_at: '2026-12-10T08:00:45.000Z', duration_seconds: 30, reason: 'Material fetch', category: 'material_changeover', approval_status: 'approved' },
    { paused_at: '2026-12-10T08:00:50.000Z', resumed_at: '2026-12-10T08:01:05.000Z', duration_seconds: 15, reason: 'Phone check', category: 'operator_pause', approval_status: 'pending' },
  ];
  const downtime: Phase4SourceDowntimeLog[] = [
    { id: 1, downtime_code: 'DT-1', employee_id: 11, department_id: 1, operation_id: 3, downtime_type: 'machine_breakdown', start_at: '2026-12-10T08:00:30.000Z', end_at: '2026-12-10T08:01:00.000Z', is_approved: true, reason: 'Thread jam' },
    { id: 2, downtime_code: 'DT-2', employee_id: 11, department_id: 1, operation_id: 3, downtime_type: 'other_authorised', start_at: '2026-12-10T08:01:10.000Z', end_at: '2026-12-10T08:01:20.000Z', is_approved: false, reason: 'Unapproved stop' },
  ];

  const { cycle, event } = makeCycleAndEvent({
    seq: 1,
    employeeId: 11,
    empId: 'EMP-11',
    opId: 3,
    startIso: '2026-12-10T08:00:00.000Z',
    endIso: '2026-12-10T08:02:00.000Z',
    pauseHistory: pauseHist,
  });

  const out = runPhase4CalculationEngine({
    period_type: 'daily',
    period_start: '2026-12-10',
    period_end: '2026-12-10',
    employees: [emp],
    operations: ops,
    standard_history: [],
    assignments: [],
    work_cycles: [cycle],
    hardware_events: [event],
    downtime_logs: downtime,
    reference_now: new Date('2026-12-11T00:00:00.000Z'),
  });

  const res = out.employees[0];
  assert.equal(res.actual_work_duration_seconds, 120);
  assert.equal(res.approved_pause_seconds, 30);
  assert.equal(res.unapproved_pause_seconds, 15);
  assert.equal(res.approved_downtime_seconds, 15);
  assert.equal(res.actual_productive_seconds, 75);
  assert.equal(res.efficiency_pct, 120);
  assert.equal(res.performance_category, 'Excellent');
  assert.ok(res.flags.some((f) => f.flag_code === 'UNAPPROVED_PAUSE_PRESENT'));
  assert.ok(res.flags.some((f) => f.flag_code === 'UNAPPROVED_DOWNTIME_PRESENT'));

  // Also test policy toggle when only_exclude_approved_pauses = false
  const timingAll = calculateCycleActualProductiveSeconds({
    startedAt: cycle.started_at,
    completedAt: cycle.completed_at,
    pauseHistory: pauseHist,
    downtimeLogs: [],
    employeeId: 11,
    departmentId: 1,
    operationId: 3,
    policy: { ...DEFAULT_PHASE4_POLICY, only_exclude_approved_pauses: false },
  });
  assert.equal(timingAll.approvedPauseSeconds, 45);
  assert.equal(timingAll.actualProductiveSeconds, 75);
});

test('Historical standard time preservation: future operation std time edit does not rewrite historical completed work', () => {
  // Current operation master edited to 10 minutes (600s), while historical version at Dec 1 was 1 minute (60s)
  const ops: Phase4SourceOperation[] = [
    { id: 1, operation_code: 'A', name: 'Work A', standard_time_seconds: 600, standard_time_minutes: 10, effective_from: '2026-12-15T00:00:00.000Z', status: 'active' },
  ];
  const history: Phase4SourceStandardHistory[] = [
    { id: 10, operation_id: 1, product_id: null, version_number: 1, standard_time_seconds: 60, standard_time_minutes: 1, effective_from: '2026-12-01T00:00:00.000Z', effective_to: '2026-12-15T00:00:00.000Z' },
    { id: 11, operation_id: 1, product_id: null, version_number: 2, standard_time_seconds: 600, standard_time_minutes: 10, effective_from: '2026-12-15T00:00:00.000Z', effective_to: null },
  ];
  const resolvedOld = resolveHistoricalStandardTimeSeconds({
    eventTimestampIso: '2026-12-10T10:00:00.000Z',
    eventSnapshotMinutes: null,
    operationId: 1,
    productId: null,
    assignmentStdVersionId: null,
    operationsMap: new Map(ops.map((o) => [o.id, o])),
    standardHistory: history,
  });
  assert.equal(resolvedOld.standardTimeSeconds, 60);
  assert.equal(resolvedOld.versionId, 10);
  assert.equal(resolvedOld.source, 'effective_history');
});

test('Incomplete work, duplicates, rejected, test events excluded; minimum data & outlier flags handled cleanly', () => {
  const ops = makeBaseOps();
  const emps = [
    makeEmp(20, 'EMP-20', 'Mixed Worker'),
    makeEmp(21, 'EMP-21', 'Low Sample Worker'),
  ];

  const p1 = makeCycleAndEvent({ seq: 1, employeeId: 20, empId: 'EMP-20', opId: 1, startIso: '2026-12-10T09:00:00.000Z', endIso: '2026-12-10T09:00:10.000Z' }); // 10s on 60s std -> Fast outlier (16.7%)
  const p2 = makeCycleAndEvent({ seq: 2, employeeId: 20, empId: 'EMP-20', opId: 1, startIso: '2026-12-10T09:01:00.000Z', endIso: '2026-12-10T09:01:12.000Z' }); // Fast outlier
  const p3 = makeCycleAndEvent({ seq: 3, employeeId: 20, empId: 'EMP-20', opId: 1, startIso: '2026-12-10T09:02:00.000Z', endIso: '2026-12-10T09:02:11.000Z' }); // 3rd fast outlier -> REPEATED_FAST_CYCLES
  const pDup = makeCycleAndEvent({ seq: 4, employeeId: 20, empId: 'EMP-20', opId: 1, startIso: '2026-12-10T09:03:00.000Z', endIso: '2026-12-10T09:04:00.000Z', hwStatus: 'duplicate_debounce' });
  const pTest = makeCycleAndEvent({ seq: 5, employeeId: 20, empId: 'EMP-20', opId: 1, startIso: '2026-12-10T09:05:00.000Z', endIso: '2026-12-10T09:06:00.000Z', isTest: true });
  const runningCycle: Phase4SourceCycle = {
    id: 99, session_code: 'CYC-RUN', employee_id: 20, assignment_id: 1, operation_id: 1, product_id: 1,
    status: 'running', started_at: '2026-12-10T09:10:00.000Z', paused_at: null, completed_at: null, cancelled_at: null,
    completed_qty: 0, excluded_pause_seconds: 0, actual_productive_seconds: null, pause_history: [], completion_event_id: null,
  };

  // Low sample worker completes 1 unit in 80s (below min_completed_units = 3) -> MUST NOT be marked poor performer!
  const pLow = makeCycleAndEvent({ seq: 6, employeeId: 21, empId: 'EMP-21', opId: 1, startIso: '2026-12-10T09:00:00.000Z', endIso: '2026-12-10T09:01:20.000Z' });

  const out = runPhase4CalculationEngine({
    period_type: 'daily',
    period_start: '2026-12-10',
    period_end: '2026-12-10',
    policy: { min_completed_units: 3, min_completed_cycles: 3, min_productive_minutes: 0.5 },
    employees: emps,
    operations: ops,
    standard_history: [],
    assignments: [],
    work_cycles: [p1.cycle, p2.cycle, p3.cycle, pDup.cycle, pTest.cycle, runningCycle, pLow.cycle],
    hardware_events: [p1.event, p2.event, p3.event, pDup.event, pTest.event, pLow.event],
    downtime_logs: [],
    reference_now: new Date('2026-12-11T00:00:00.000Z'),
  });

  const e20 = out.employees.find((e) => e.employee_id === 20)!;
  assert.equal(e20.completed_units, 3); // duplicate & test & running excluded!
  assert.equal(e20.incomplete_cycles, 1);
  assert.equal(e20.excluded_events_count, 1);
  assert.ok(e20.flags.some((f) => f.flag_code === 'UNUSUALLY_FAST_CYCLE'));
  assert.ok(e20.flags.some((f) => f.flag_code === 'REPEATED_FAST_CYCLES'));

  const e21 = out.employees.find((e) => e.employee_id === 21)!;
  assert.equal(e21.has_sufficient_data, false);
  assert.equal(e21.calculation_status, 'insufficient_data');
  assert.equal(e21.performance_category, INSUFFICIENT_DATA_LABEL);
  assert.notEqual(e21.performance_category, 'Attention Required');
});

test('Department aggregation sums department std seconds & productive seconds rather than averaging employee percentages', () => {
  const ops = makeBaseOps();
  // Emp 1: 1 unit Work A (60s std) in 30s (200%)
  // Emp 2: 1 unit Work D (180s std) in 180s (100%)
  // Unweighted avg would be (200 + 100)/2 = 150%; Weighted dept = (60 + 180) / (30 + 180) * 100 = 240/210*100 = 114.29%!
  const emps = [makeEmp(1, 'E1', 'Fast One', 1, 'Stitching'), makeEmp(2, 'E2', 'Long One', 1, 'Stitching')];
  const p1 = makeCycleAndEvent({ seq: 1, employeeId: 1, empId: 'E1', opId: 1, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:00:30.000Z' });
  const p2 = makeCycleAndEvent({ seq: 2, employeeId: 2, empId: 'E2', opId: 4, startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:03:00.000Z' });

  const out = runPhase4CalculationEngine({
    period_type: 'daily',
    period_start: '2026-12-10',
    period_end: '2026-12-10',
    employees: emps,
    operations: ops,
    standard_history: [],
    assignments: [],
    work_cycles: [p1.cycle, p2.cycle],
    hardware_events: [p1.event, p2.event],
    downtime_logs: [],
    reference_now: new Date('2026-12-11T00:00:00.000Z'),
  });

  assert.equal(out.department_summary.length, 1);
  assert.equal(out.department_summary[0].standard_time_earned_seconds, 240);
  assert.equal(out.department_summary[0].actual_productive_seconds, 210);
  assert.equal(out.department_summary[0].efficiency_pct, 114.29);
  assert.equal(classifyEfficiencyCategory(114.29, DEFAULT_PHASE4_CATEGORIES), 'Very Good');
});

test('Phase 4 HTTP API integration: live calculate, recalculate persistence, policy config, flag review, pause review & RBAC scope isolation', async () => {
  const mockDbState = {
    departments: [
      { id: 1, code: 'STITCH', name: 'Stitching' },
      { id: 2, code: 'PACK', name: 'Packing' },
    ],
    performance_employees: [
      { id: 1, emp_id: 'EMP-101', first_name: 'Sita', last_name: 'Devi', department_id: 1, department: 'Stitching', team_name: 'T1', line_name: 'L1', hardware_id: 'BTN-101', is_active: true },
      { id: 2, emp_id: 'EMP-102', first_name: 'Ravi', last_name: 'Sharma', department_id: 2, department: 'Packing', team_name: 'T2', line_name: 'L2', hardware_id: 'BTN-102', is_active: true },
    ],
    manufacturing_operations: [
      { id: 1, operation_code: 'A', name: 'Work A', standard_time_minutes: 1, standard_time_seconds: 60, effective_from: '2026-12-01T00:00:00.000Z', status: 'active' },
    ],
    operation_standard_history: [
      { id: 1, operation_id: 1, product_id: null, version_number: 1, standard_time_minutes: 1, standard_time_seconds: 60, effective_from: '2026-12-01T00:00:00.000Z', effective_to: null },
    ],
    manufacturing_shifts: [{ id: 1, name: 'Day Shift' }],
    employee_operation_assignments: [
      { id: 1, assignment_code: 'ASG-1', employee_id: 1, operation_id: 1, product_id: 1, standard_time_version_id: 1, assignment_date: '2026-12-10', shift_id: 1, shift_name: 'Day Shift', workstation: 'WS-1', status: 'active', start_at: '2026-12-10T08:00:00.000Z', end_at: null },
    ],
    task_time_sessions: [
      {
        id: 1, session_code: 'CYC-1', employee_id: 1, assignment_id: 1, operation_id: 1, product_id: 1,
        status: 'completed', started_at: '2026-12-10T08:00:00.000Z', paused_at: null, completed_at: '2026-12-10T08:01:08.000Z', cancelled_at: null,
        completed_qty: 1, excluded_pause_seconds: 0, actual_productive_seconds: 68,
        pause_history: [{ paused_at: '2026-12-10T08:00:20.000Z', resumed_at: '2026-12-10T08:00:40.000Z', duration_seconds: 20, reason: 'Machine adjust', category: 'operator_pause', approval_status: 'pending' }],
        completion_event_id: 1,
      },
    ],
    hardware_production_events: [
      {
        id: 1, event_uid: 'EV-1', hardware_id: 'BTN-101', employee_id: 1, emp_id: 'EMP-101', department_id: 1, product_id: 1, operation_id: 1,
        assignment_id: 1, work_cycle_id: 1, shift_id: 1, quantity: 1, standard_time_snapshot_minutes: 1,
        event_timestamp: '2026-12-10T08:01:08.000Z', cycle_started_at: '2026-12-10T08:00:00.000Z', cycle_completed_at: '2026-12-10T08:01:08.000Z',
        excluded_pause_seconds: 0, actual_duration_seconds: 68, processing_status: 'accepted', is_test_event: false, exception_reason: null,
      },
    ],
    production_downtime_logs: [] as any[],
    performance_scoring_policies: [
      {
        id: 1, policy_name: 'Default Policy', version_number: 1, is_active: true,
        min_completed_units: 1, min_productive_minutes: 0, min_completed_cycles: 1,
        only_exclude_approved_pauses: true,
        approved_pause_categories: ['approved_break', 'machine_breakdown', 'material_changeover', 'supervisor_approved'],
        efficiency_categories: DEFAULT_PHASE4_CATEGORIES,
        fast_cycle_threshold_ratio: 0.35, slow_cycle_threshold_ratio: 3.0, repeated_fast_cycle_count: 3,
      },
    ],
    performance_calculation_runs: [] as any[],
    performance_calculation_results: [] as any[],
    performance_calculation_flags: [] as any[],
  };

  let seqRun = 1;
  let seqRes = 1;
  let seqFlag = 1;

  const mockPool: DbPoolHandle = {
    async query(rawSql: string, params: any[] = []) {
      const sql = rawSql.replace(/\s+/g, ' ').trim();
      const upper = sql.toUpperCase();
      if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') return { rows: [] };

      if (upper.includes('PERFORMANCE_SCORING_POLICIES')) {
        if (upper.startsWith('UPDATE PERFORMANCE_SCORING_POLICIES')) {
          const p = mockDbState.performance_scoring_policies[0];
          p.version_number = params[0];
          p.min_completed_units = params[1];
          p.min_productive_minutes = params[2];
          p.min_completed_cycles = params[3];
          p.only_exclude_approved_pauses = params[4];
          p.approved_pause_categories = JSON.parse(params[5]);
          p.efficiency_categories = JSON.parse(params[6]);
          p.fast_cycle_threshold_ratio = params[7];
          p.slow_cycle_threshold_ratio = params[8];
          p.repeated_fast_cycle_count = params[9];
          return { rows: [p] };
        }
        return { rows: mockDbState.performance_scoring_policies };
      }

      if (upper.includes('FROM PERFORMANCE_EMPLOYEES PE')) {
        if (upper.includes('PRODUCTION_TEAM_MEMBERS')) throw new Error('fallback to simple emp query');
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
        if (upper.includes('PE.DEPARTMENT_ID = $1')) rows = rows.filter((r) => r.department_id === Number(params[0]));
        return { rows };
      }
      if (upper.includes('SELECT ID, DEPARTMENT_ID, EMP_ID, HARDWARE_ID FROM PERFORMANCE_EMPLOYEES')) {
        const key = String(params[0]).toLowerCase();
        return {
          rows: mockDbState.performance_employees.filter(
            (e) => e.id === Number(params[0]) || e.emp_id.toLowerCase() === key
          ),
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
      if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) return { rows: mockDbState.employee_operation_assignments };
      if (upper.includes('FROM TASK_TIME_SESSIONS TS')) return { rows: mockDbState.task_time_sessions };
      if (upper.includes('SELECT * FROM TASK_TIME_SESSIONS WHERE ID = $1')) {
        return { rows: mockDbState.task_time_sessions.filter((s) => s.id === Number(params[0])) };
      }
      if (upper.startsWith('UPDATE TASK_TIME_SESSIONS SET PAUSE_HISTORY')) {
        const sess = mockDbState.task_time_sessions.find((s) => s.id === Number(params[2]))!;
        sess.pause_history = JSON.parse(params[0]);
        sess.excluded_pause_seconds = params[1];
        return { rows: [sess] };
      }
      if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS E')) return { rows: mockDbState.hardware_production_events };
      if (upper.includes('FROM PRODUCTION_DOWNTIME_LOGS')) return { rows: mockDbState.production_downtime_logs };

      if (upper.startsWith('INSERT INTO PERFORMANCE_CALCULATION_RUNS')) {
        const row = {
          id: seqRun++,
          run_uid: params[0],
          period_type: params[1],
          period_start: params[2],
          period_end: params[3],
          policy_version: params[9],
          triggered_by: params[11],
          employee_count: params[14],
          flagged_count: params[15],
        };
        mockDbState.performance_calculation_runs.push(row);
        return { rows: [row] };
      }
      if (upper.startsWith('INSERT INTO PERFORMANCE_CALCULATION_RESULTS')) {
        const row = { id: seqRes++, run_id: params[0], employee_id: params[1], emp_id: params[2], efficiency_pct: params[20], performance_category: params[23] };
        mockDbState.performance_calculation_results.push(row);
        return { rows: [row] };
      }
      if (upper.startsWith('INSERT INTO PERFORMANCE_CALCULATION_FLAGS')) {
        const row = { id: seqFlag++, run_id: params[0], employee_id: params[1], emp_id: params[2], flag_code: params[7], severity: params[8], flag_category: params[9], description: params[10], review_status: 'open' };
        mockDbState.performance_calculation_flags.push(row);
        return { rows: [row] };
      }
      if (upper.includes('FROM PERFORMANCE_CALCULATION_RUNS WHERE ID = $1')) {
        return { rows: mockDbState.performance_calculation_runs.filter((r) => r.id === Number(params[0])) };
      }
      if (upper.includes('FROM PERFORMANCE_CALCULATION_RUNS')) {
        return { rows: mockDbState.performance_calculation_runs };
      }
      if (upper.includes('FROM PERFORMANCE_CALCULATION_RESULTS')) {
        return { rows: mockDbState.performance_calculation_results.filter((r) => r.run_id === Number(params[0])) };
      }
      if (upper.includes('SELECT * FROM PERFORMANCE_CALCULATION_FLAGS WHERE ID = $1')) {
        return { rows: mockDbState.performance_calculation_flags.filter((f) => f.id === Number(params[0])) };
      }
      if (upper.startsWith('UPDATE PERFORMANCE_CALCULATION_FLAGS')) {
        const fl = mockDbState.performance_calculation_flags.find((f) => f.id === Number(params[3]))!;
        fl.review_status = params[0];
        return { rows: [fl] };
      }
      if (upper.includes('FROM PERFORMANCE_CALCULATION_FLAGS')) {
        return { rows: mockDbState.performance_calculation_flags };
      }
      return { rows: [] };
    },
    async connect(): Promise<DbClientLike> {
      return { query: mockPool.query, release: () => {} };
    },
  };

  setTestDbProvider(async () => mockPool);

  // Create test users inside store: 1 super_admin, 1 self-scoped operator (EMP-101)
  const adminEmail = `p4admin-${Date.now()}@nexora.local`;
  const selfEmail = `p4emp-${Date.now()}@nexora.local`;
  const selfRoleCode = `p4_self_op_${Date.now()}`;
  store.createRole({
    code: selfRoleCode,
    name: 'Phase 4 Self Operator',
    description: 'Test role scoped to self calculations only',
    permissions: ['performance.calculations.view', 'performance.view_self'],
    is_active: true,
    created_by: adminEmail,
  });
  store.setRolePermissions(selfRoleCode, ['performance.calculations.view', 'performance.view_self']);

  const adminUser = store.createUser({
    first_name: 'Phase4', last_name: 'Admin', name: 'Phase4 Admin', email: adminEmail, username: adminEmail,
    phone: '', department: 'Stitching', password_hash: 'x', password_history: [], role: 'super_admin', roles: ['super_admin'],
    is_active: true, is_verified: true, last_login_at: null,
  });
  const empUser = store.createUser({
    first_name: 'Sita', last_name: 'Devi', name: 'Sita Devi', email: selfEmail, username: selfEmail,
    phone: '', department: 'Stitching', employee_id: 'EMP-101', password_hash: 'x', password_history: [], role: selfRoleCode, roles: [selfRoleCode],
    is_active: true, is_verified: true, last_login_at: null,
  } as any);

  let activeUser = adminUser;
  const app = express();
  app.use(express.json());
  app.use(
    '/api/operations-engine',
    createOperationsPerformanceRouter({
      authenticateToken: (req: any, _res: Response, next: NextFunction) => {
        req.user = {
          id: activeUser.id,
          email: activeUser.email,
          role: activeUser.role,
          roles: activeUser.roles,
          permissions: activeUser.role === 'super_admin' ? ['*'] : ['performance.calculations.view', 'performance.view_self'],
        };
        next();
      },
      requirePermission: (perm: string) => (req: any, res: Response, next: NextFunction) => {
        const u = store.findUserById(req.user.id)!;
        const perms = u.role === 'super_admin' ? new Set(['*']) : new Set(store.getUserEffectivePermissions(u));
        if (perms.has('*') || perms.has(perm)) return next();
        return res.status(403).json({ success: false, message: 'Forbidden' });
      },
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;

  const callApi = async (method: string, pathUrl: string, body?: any) => {
    const resp = await fetch(`http://127.0.0.1:${port}${pathUrl}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: resp.status, body: await resp.json() };
  };

  try {
    // 1. Live calculate BEFORE pause approval: 60s std / 68s elapsed (20s pause is 'pending', NOT excluded) = 88.24%
    const calc1 = await callApi('GET', '/api/operations-engine/phase4/calculate?period=custom&start_date=2026-12-10&end_date=2026-12-10&employee_id=1');
    assert.equal(calc1.status, 200);
    assert.equal(calc1.body.data.employees[0].approved_pause_seconds, 0);
    assert.equal(calc1.body.data.employees[0].unapproved_pause_seconds, 20);
    assert.equal(calc1.body.data.employees[0].efficiency_pct, 88.24);
    assert.equal(calc1.body.data.employees[0].performance_category, 'Attention Required');

    // 2. Recalculate & persist run + flags
    const recalc1 = await callApi('POST', '/api/operations-engine/phase4/recalculate', {
      period: 'custom', start_date: '2026-12-10', end_date: '2026-12-10', employee_id: 1, notes: 'Before pause approval',
    });
    assert.equal(recalc1.status, 201);
    assert.equal(mockDbState.performance_calculation_runs.length, 1);
    assert.equal(mockDbState.performance_calculation_flags.length, 1);
    assert.equal(mockDbState.performance_calculation_flags[0].flag_code, 'UNAPPROVED_PAUSE_PRESENT');

    // 3. Review flag
    const flagRev = await callApi('POST', `/api/operations-engine/phase4/flags/${mockDbState.performance_calculation_flags[0].id}/review`, {
      review_status: 'acknowledged',
      resolution_notes: 'Supervisor verified machine adjust pause.',
    });
    assert.equal(flagRev.status, 200);
    assert.equal(flagRev.body.data.review_status, 'acknowledged');

    // 4. Approve the pause via /task-sessions/1/pause-review without mutating raw timestamps
    const pauseRev = await callApi('POST', '/api/operations-engine/task-sessions/1/pause-review', {
      pause_index: 0,
      decision: 'approve',
      category: 'machine_breakdown',
      review_notes: 'Approved machine adjustment',
    });
    assert.equal(pauseRev.status, 200);

    // 5. Re-calculate AFTER pause approval: 60s std / (68s - 20s = 48s) = 125.00% ('Excellent')!
    const calc2 = await callApi('GET', '/api/operations-engine/phase4/calculate?period=custom&start_date=2026-12-10&end_date=2026-12-10&employee_id=1');
    assert.equal(calc2.status, 200);
    assert.equal(calc2.body.data.employees[0].approved_pause_seconds, 20);
    assert.equal(calc2.body.data.employees[0].actual_productive_seconds, 48);
    assert.equal(calc2.body.data.employees[0].efficiency_pct, 125);
    assert.equal(calc2.body.data.employees[0].performance_category, 'Excellent');

    // 6. RBAC & Scope checks: self-only operator CANNOT access another employee, edit thresholds, recalculate, or view org runs
    activeUser = empUser;
    const selfOwn = await callApi('GET', '/api/operations-engine/phase4/calculate?period=custom&start_date=2026-12-10&end_date=2026-12-10');
    assert.equal(selfOwn.status, 200);
    assert.equal(selfOwn.body.data.employees.length, 1);
    assert.equal(selfOwn.body.data.employees[0].emp_id, 'EMP-101');
    assert.equal(selfOwn.body.data.department_summary.length, 0);

    const selfOther = await callApi('GET', '/api/operations-engine/phase4/calculate?employee_id=2');
    assert.equal(selfOther.status, 403);

    const selfRecalc = await callApi('POST', '/api/operations-engine/phase4/recalculate', { period: 'daily' });
    assert.equal(selfRecalc.status, 403);

    const selfPolicyEdit = await callApi('PUT', '/api/operations-engine/phase4/policy', { min_completed_units: 10 });
    assert.equal(selfPolicyEdit.status, 403);

    // 7. Admin threshold edit updates classification to Insufficient Data cleanly
    activeUser = adminUser;
    const polUpdate = await callApi('PUT', '/api/operations-engine/phase4/policy', {
      min_completed_units: 5,
      min_completed_cycles: 5,
      min_productive_minutes: 0,
      only_exclude_approved_pauses: true,
      efficiency_categories: DEFAULT_PHASE4_CATEGORIES,
    });
    assert.equal(polUpdate.status, 200);

    const calcInsufficient = await callApi('GET', '/api/operations-engine/phase4/calculate?period=custom&start_date=2026-12-10&end_date=2026-12-10&employee_id=1');
    assert.equal(calcInsufficient.status, 200);
    assert.equal(calcInsufficient.body.data.employees[0].has_sufficient_data, false);
    assert.equal(calcInsufficient.body.data.employees[0].performance_category, INSUFFICIENT_DATA_LABEL);
  } finally {
    setTestDbProvider(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
