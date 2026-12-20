/**
 * NEXORA ERP — Phase 6 Verification Suite:
 * Granular Per-User Permissions (Same Role / Different Access, Explicit Deny Overrides),
 * Department & Operation Scope Isolation, Unified Employee/Operation/Department/Shift Reports,
 * Weighted Time/Shift Aggregations, Formula-Sanitized Exports (Excel/CSV/PDF) with Header & Footer,
 * Print Logging, and Scoped Report History.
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
import { buildPhase5DashboardData } from '../server/services/phase5DashboardService';
import {
  buildPhase6CsvBuffer,
  buildPhase6ExportTable,
  buildPhase6PdfBuffer,
  buildPhase6ReportPayload,
  buildPhase6XlsxBuffer,
} from '../server/services/phase6ReportingService';

function makeOps(): Phase4SourceOperation[] {
  return [
    { id: 1, operation_code: 'A', name: 'Stitch A', standard_time_seconds: 60, standard_time_minutes: 1, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 2, operation_code: 'B', name: 'Pack B', standard_time_seconds: 120, standard_time_minutes: 2, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
  ];
}

function makeEmp(
  id: number,
  empId: string,
  name: string,
  deptId: number,
  deptName: string,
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
  deptId: number;
  opId: number;
  startIso: string;
  endIso: string;
  shiftId: number;
  shiftName: string;
}): { cycle: Phase4SourceCycle; event: Phase4SourceHardwareEvent } {
  return {
    cycle: {
      id: opts.seq,
      session_code: `CYC-${opts.seq}`,
      employee_id: opts.employeeId,
      assignment_id: opts.seq,
      operation_id: opts.opId,
      product_id: 1,
      status: 'completed',
      started_at: opts.startIso,
      paused_at: null,
      completed_at: opts.endIso,
      cancelled_at: null,
      completed_qty: 1,
      excluded_pause_seconds: 0,
      actual_productive_seconds: null,
      pause_history: [],
      completion_event_id: opts.seq,
    },
    event: {
      id: opts.seq,
      event_uid: `EV-${opts.seq}`,
      hardware_id: `BTN-${opts.employeeId}`,
      employee_id: opts.employeeId,
      emp_id: opts.empId,
      department_id: opts.deptId,
      product_id: 1,
      operation_id: opts.opId,
      assignment_id: opts.seq,
      work_cycle_id: opts.seq,
      shift_id: opts.shiftId,
      shift_name: opts.shiftName,
      quantity: 1,
      standard_time_snapshot_minutes: null,
      event_timestamp: opts.endIso,
      cycle_started_at: opts.startIso,
      cycle_completed_at: opts.endIso,
      excluded_pause_seconds: 0,
      actual_duration_seconds: null,
      processing_status: 'accepted',
      is_test_event: false,
      exception_reason: null,
    },
  };
}

test('Phase 6 Reporting Service: weighted department/shift aggregation, counts & export header/footer sanitization', () => {
  const ops = makeOps();
  const emps = [
    makeEmp(101, 'EMP-101', '=CMD("calc") Alice', 1, 'Stitching'),
    makeEmp(102, 'EMP-102', 'Bob', 1, 'Stitching'),
    makeEmp(103, 'EMP-103', 'Carol', 1, 'Stitching'), // No work -> Insufficient
    makeEmp(201, 'EMP-201', 'Dave', 2, 'Packing'),
  ];

  // Alice: Op A (std 60s) in 50s (Day Shift) => 120% (Above Standard)
  const p1 = makePair({
    seq: 1, employeeId: 101, empId: 'EMP-101', deptId: 1, opId: 1,
    startIso: '2026-12-10T08:00:00.000Z', endIso: '2026-12-10T08:00:50.000Z',
    shiftId: 1, shiftName: 'Day Shift',
  });
  // Bob: Op B (std 120s) in 120s (Night Shift) => 100% (Meeting Standard)
  const p2 = makePair({
    seq: 2, employeeId: 102, empId: 'EMP-102', deptId: 1, opId: 2,
    startIso: '2026-12-10T20:00:00.000Z', endIso: '2026-12-10T20:02:00.000Z',
    shiftId: 2, shiftName: 'Night Shift',
  });
  // Dave: Op A (std 60s) in 100s (Day Shift) => 60% (Needs Improvement)
  const p3 = makePair({
    seq: 3, employeeId: 201, empId: 'EMP-201', deptId: 2, opId: 1,
    startIso: '2026-12-10T09:00:00.000Z', endIso: '2026-12-10T09:01:40.000Z',
    shiftId: 1, shiftName: 'Day Shift',
  });

  const p4 = runPhase4CalculationEngine({
    period_type: 'custom',
    period_start: '2026-12-01',
    period_end: '2026-12-15',
    employees: emps,
    operations: ops,
    standard_history: [],
    assignments: [
      { id: 1, assignment_code: 'AS-1', employee_id: 101, operation_id: 1, product_id: 1, standard_time_version_id: null, assignment_date: '2026-12-10', shift_id: 1, shift_name: 'Day Shift', workstation: 'Line 1', status: 'completed', start_at: '2026-12-10T08:00:00.000Z', end_at: null },
      { id: 2, assignment_code: 'AS-2', employee_id: 102, operation_id: 2, product_id: 1, standard_time_version_id: null, assignment_date: '2026-12-10', shift_id: 2, shift_name: 'Night Shift', workstation: 'Line 1', status: 'completed', start_at: '2026-12-10T20:00:00.000Z', end_at: null },
      { id: 3, assignment_code: 'AS-3', employee_id: 201, operation_id: 1, product_id: 1, standard_time_version_id: null, assignment_date: '2026-12-10', shift_id: 1, shift_name: 'Day Shift', workstation: 'Line 2', status: 'completed', start_at: '2026-12-10T09:00:00.000Z', end_at: null },
    ],
    work_cycles: [p1.cycle, p2.cycle, p3.cycle],
    hardware_events: [p1.event, p2.event, p3.event],
    downtime_logs: [],
    policy: {
      policy_id: 1,
      policy_name: 'Standard',
      version_number: 1,
      min_completed_units: 1,
      min_productive_minutes: 0,
      min_completed_cycles: 1,
      only_exclude_approved_pauses: true,
      approved_pause_categories: ['approved_break'],
      efficiency_categories: DEFAULT_PHASE4_CATEGORIES,
      fast_cycle_threshold_ratio: 0.2,
      slow_cycle_threshold_ratio: 3.0,
      repeated_fast_cycle_count: 3,
    },
  });

  const dash = buildPhase5DashboardData(p4, { period_preset: 'custom' });
  const report = buildPhase6ReportPayload(p4, dash, {
    report_type: 'departments',
    generated_by: 'admin@nexora.test',
  });

  // Footer totals strictly sum seconds across evaluated employees (60+120+60 = 240s earned / 50+120+100 = 270s actual => 88.89%)
  assert.equal(report.footer.total_employees_evaluated, 3);
  assert.equal(report.footer.insufficient_data_employees, 1);
  assert.equal(report.footer.total_completed_units, 3);
  assert.equal(report.footer.overall_efficiency_pct, 88.89);

  // Department-wise counts & weighted seconds
  const stitch = report.departments.find((d) => d.department_name === 'Stitching')!;
  assert.ok(stitch);
  assert.equal(stitch.above_standard_count, 1);
  assert.equal(stitch.meeting_standard_count, 1);
  assert.equal(stitch.needs_improvement_count, 0);
  assert.equal(stitch.insufficient_data_count, 1);
  // (60+120)/(50+120)*100 = 180/170*100 = 105.88%
  assert.equal(stitch.efficiency_pct, 105.88);

  // Shift-wise weighted seconds (Day Shift: Alice 60/50 + Dave 60/100 => 120/150 = 80%)
  const dayShift = report.shifts.find((s) => s.shift_name === 'Day Shift')!;
  assert.ok(dayShift);
  assert.equal(dayShift.employees_evaluated, 2);
  assert.equal(dayShift.completed_units, 2);
  assert.equal(dayShift.efficiency_pct, 80);

  // Exports include Header + Details + Footer, sanitize formula injection, omit internal employee_id
  const empTable = buildPhase6ExportTable(report, 'employees');
  assert.equal('employee_id' in empTable.rows[0], false, 'Exports must not expose internal DB employee_id');

  const csvText = buildPhase6CsvBuffer(report.header, report.footer, empTable.rows).toString('utf8');
  assert.ok(csvText.includes('NEXORA'));
  assert.ok(csvText.includes('Report Totals Summary'));
  assert.ok(csvText.includes('88.89%'));
  assert.ok(csvText.includes("'=CMD"), 'CSV must neutralize leading formula characters');

  const xlsxBuf = buildPhase6XlsxBuffer(report.header, report.footer, empTable.sheetName, empTable.rows);
  const wb = XLSX.read(xlsxBuf, { type: 'buffer' });
  const sheetAoa = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  assert.equal(sheetAoa[0][0], 'NEXORA');
  assert.ok(sheetAoa.some((row) => row[0] === 'Overall Production Efficiency' && row[1] === '88.89%'));

  const pdfBuf = buildPhase6PdfBuffer(report.header, report.footer, empTable.pdfHeaders, empTable.pdfRows);
  const pdfStr = pdfBuf.toString('utf8');
  assert.ok(pdfStr.startsWith('%PDF-1.4'));
  assert.ok(pdfStr.includes('NEXORA'));
  assert.ok(pdfStr.includes('REPORT TOTALS SUMMARY'));
  assert.ok(pdfStr.includes('88.89%'));
});

test('Phase 6 API: same role with different overrides, explicit deny blocking umbrella perms, scope isolation & report history', async () => {
  const historyTable: any[] = [];
  const empRows = [
    { id: 101, emp_id: 'EMP-101', first_name: 'Alice', last_name: 'One', department_id: 1, department_name: 'Stitching', department: 'Stitching', team_name: 'Team A', line_name: 'Line 1', hardware_id: 'BTN-101', is_active: true, status: 'active' },
    { id: 201, emp_id: 'EMP-201', first_name: 'Dave', last_name: 'Two', department_id: 2, department_name: 'Packing', department: 'Packing', team_name: 'Team B', line_name: 'Line 2', hardware_id: 'BTN-201', is_active: true, status: 'active' },
  ];
  const opsRows = [
    { id: 1, operation_code: 'A', name: 'Stitch A', standard_time_seconds: 60, standard_time_minutes: 1, department_id: 1, status: 'active', effective_from: '2026-01-01T00:00:00.000Z' },
  ];
  const cyclesRows = [
    { id: 1, session_code: 'C-1', employee_id: 101, assignment_id: 1, operation_id: 1, product_id: 1, status: 'completed', started_at: '2026-12-10T08:00:00.000Z', paused_at: null, completed_at: '2026-12-10T08:01:00.000Z', cancelled_at: null, completed_qty: 1, excluded_pause_seconds: 0, actual_productive_seconds: 60, pause_history: [], completion_event_id: 1 },
    { id: 2, session_code: 'C-2', employee_id: 201, assignment_id: 2, operation_id: 1, product_id: 1, status: 'completed', started_at: '2026-12-10T09:00:00.000Z', paused_at: null, completed_at: '2026-12-10T09:02:00.000Z', cancelled_at: null, completed_qty: 1, excluded_pause_seconds: 0, actual_productive_seconds: 120, pause_history: [], completion_event_id: 2 },
  ];
  const hwRows = [
    { id: 1, event_uid: 'E-1', hardware_id: 'BTN-101', employee_id: 101, emp_id: 'EMP-101', department_id: 1, product_id: 1, operation_id: 1, assignment_id: 1, work_cycle_id: 1, shift_id: 1, shift_name: 'Day Shift', quantity: 1, standard_time_snapshot_minutes: 1, event_timestamp: '2026-12-10T08:01:00.000Z', cycle_started_at: '2026-12-10T08:00:00.000Z', cycle_completed_at: '2026-12-10T08:01:00.000Z', excluded_pause_seconds: 0, actual_duration_seconds: 60, processing_status: 'accepted', is_test_event: false, exception_reason: null },
    { id: 2, event_uid: 'E-2', hardware_id: 'BTN-201', employee_id: 201, emp_id: 'EMP-201', department_id: 2, product_id: 1, operation_id: 1, assignment_id: 2, work_cycle_id: 2, shift_id: 1, shift_name: 'Day Shift', quantity: 1, standard_time_snapshot_minutes: 1, event_timestamp: '2026-12-10T09:02:00.000Z', cycle_started_at: '2026-12-10T09:00:00.000Z', cycle_completed_at: '2026-12-10T09:02:00.000Z', excluded_pause_seconds: 0, actual_duration_seconds: 120, processing_status: 'accepted', is_test_event: false, exception_reason: null },
  ];

  const mockPool: DbPoolHandle = {
    async query(sql: string, params: any[] = []) {
      const upper = sql.toUpperCase();
      if (upper.startsWith('INSERT INTO PERFORMANCE_REPORT_HISTORY')) {
        const rec = {
          id: historyTable.length + 1,
          report_name: params[0],
          report_type: params[1],
          period_preset: params[2],
          period_start: params[3],
          period_end: params[4],
          department_id: params[5],
          department_name: params[6],
          format: params[7],
          row_count: params[8],
          evaluated_employee_count: params[9],
          total_completed_units: params[10],
          overall_efficiency_pct: params[11],
          filter_summary: params[12],
          generated_by_user_id: params[13],
          generated_by_email: params[14],
          generation_status: params[15],
          created_at: new Date().toISOString(),
        };
        historyTable.push(rec);
        return { rows: [rec] };
      }
      if (upper.includes('FROM PERFORMANCE_REPORT_HISTORY')) {
        let rows = [...historyTable];
        if (upper.includes('DEPARTMENT_ID = ANY($')) {
          const allowed = Array.isArray(params[0]) ? params[0].map(Number) : [];
          rows = rows.filter((r) => allowed.includes(Number(r.department_id)));
        } else if (upper.includes('DEPARTMENT_ID = $')) {
          const deptVal = Number(params[0]);
          rows = rows.filter((r) => r.department_id === deptVal);
        } else if (upper.includes("LOWER(COALESCE(DEPARTMENT_NAME, '')) = $")) {
          const nameVal = String(params[0] || '').toLowerCase();
          rows = rows.filter((r) => String(r.department_name || '').toLowerCase() === nameVal);
        }
        return { rows };
      }
      if (upper.includes('FROM DEPARTMENTS')) {
        const allDepts = [{ id: 1, name: 'Stitching' }, { id: 2, name: 'Packing' }];
        if (params.length > 0 && upper.includes('WHERE ID = $1')) {
          const id = Number(params[0]);
          return { rows: allDepts.filter((d) => d.id === id) };
        }
        if (params.length > 0 && upper.includes('LOWER(TRIM(NAME)) = ANY($')) {
          const allowed = Array.isArray(params[0]) ? params[0].map((s: any) => String(s).trim().toLowerCase()) : [];
          return { rows: allDepts.filter((d) => allowed.includes(d.name.toLowerCase())) };
        }
        if (params.length > 0 && upper.includes('LOWER(TRIM(NAME)) = LOWER(TRIM($1))')) {
          const target = String(params[0] || '').trim().toLowerCase();
          return { rows: allDepts.filter((d) => d.name.toLowerCase() === target) };
        }
        return { rows: allDepts };
      }
      if (upper.includes('FROM PERFORMANCE_EMPLOYEES')) {
        let rows = empRows.map((e) => ({
          ...e,
          employee_id: e.id,
          employee_name: `${e.first_name} ${e.last_name}`,
          full_name: `${e.first_name} ${e.last_name}`,
        }));
        if (upper.includes('DEPARTMENT_ID = $') && params.length > 0) {
          const deptVal = params.find((p) => p === 1 || p === 2);
          if (deptVal !== undefined) rows = rows.filter((e) => e.department_id === deptVal);
        }
        return { rows };
      }
      if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
        if (upper.includes('DISTINCT TRIM(WORKSTATION)')) {
          return { rows: [{ line_name: 'Line 1' }, { line_name: 'Line 2' }] };
        }
        return {
          rows: [
            { id: 1, assignment_code: 'AS-1', employee_id: 101, operation_id: 1, product_id: 1, standard_time_version_id: null, assignment_date: '2026-12-10', shift_id: 1, shift_name: 'Day Shift', workstation: 'Line 1', status: 'completed', start_at: '2026-12-10T08:00:00.000Z', end_at: null },
            { id: 2, assignment_code: 'AS-2', employee_id: 201, operation_id: 1, product_id: 1, standard_time_version_id: null, assignment_date: '2026-12-10', shift_id: 1, shift_name: 'Day Shift', workstation: 'Line 2', status: 'completed', start_at: '2026-12-10T09:00:00.000Z', end_at: null },
          ],
        };
      }
      if (upper.includes('FROM MANUFACTURING_OPERATIONS')) return { rows: opsRows };
      if (upper.includes('FROM TASK_TIME_SESSIONS')) return { rows: cyclesRows };
      if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS')) return { rows: hwRows };
      if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) return { rows: [] };
      if (upper.includes('FROM MANUFACTURING_SHIFTS')) return { rows: [{ id: 1, name: 'Day Shift' }] };
      if (upper.includes('FROM PRODUCTION_TEAMS')) return { rows: [{ name: 'Team A' }, { name: 'Team B' }] };
      return { rows: [] };
    },
    async connect() {
      return { query: (s: string, p?: any[]) => mockPool.query(s, p), release() {} };
    },
  };

  setTestDbProvider(() => mockPool);

  const origFindById = store.findUserById.bind(store);
  const origGetRoles = store.getUserActiveRoles.bind(store);
  const origGetPerms = store.getUserEffectivePermissions.bind(store);
  const origGetOverrides = store.getUserPermissionOverrides.bind(store);
  const origGetScope = store.getUserDataScope.bind(store);

  // Two users sharing the EXACT SAME role ('department_supervisor') but with different overrides & scopes
  const users: Record<number, any> = {
    10: {
      id: 10,
      email: 'userA.stitch@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Stitching',
      permissions: ['operations.performance.view', 'performance.export', 'performance.reports.print', 'performance.reports.generate', 'performance.report_history.view'],
      overrides: [],
      scopeOverride: { scope_mode: 'department', department_ids: [1], department_names: ['Stitching'], team_names: [], line_names: [], employee_ids: [], operation_ids: [] },
    },
    11: {
      id: 11,
      email: 'userB.restricted@nexora.test',
      role: 'department_supervisor', // SAME role as User A!
      roles: ['department_supervisor'],
      department: 'Stitching',
      // Has umbrella permission from role, BUT explicit DENY overrides on compare, export, print, trends, categories, calc_history, report_history, recalculate
      permissions: ['operations.performance.view', 'performance.export', 'performance.reports.generate'],
      overrides: [
        { permission_code: 'performance.compare.view', effect: 'deny' },
        { permission_code: 'performance.export', effect: 'deny' },
        { permission_code: 'performance.reports.print', effect: 'deny' },
        { permission_code: 'performance.trends.view', effect: 'deny' },
        { permission_code: 'performance.incomplete.view', effect: 'deny' },
        { permission_code: 'performance.categories.view', effect: 'deny' },
        { permission_code: 'performance.recalculate', effect: 'deny' },
        { permission_code: 'performance.calculation_history.view', effect: 'deny' },
        { permission_code: 'performance.report_history.view', effect: 'deny' },
      ],
      scopeOverride: { scope_mode: 'department', department_ids: [1], department_names: ['Stitching'], team_names: [], line_names: [], employee_ids: [], operation_ids: [] },
    },
    12: {
      id: 12,
      email: 'userC.packing@nexora.test',
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: 'Packing',
      permissions: ['operations.performance.view', 'performance.reports.generate', 'performance.report_history.view'],
      overrides: [],
      scopeOverride: { scope_mode: 'department', department_ids: [2], department_names: ['Packing'], team_names: [], line_names: [], employee_ids: [], operation_ids: [] },
    },
  };

  (store as any).findUserById = (id: number) => users[id] || origFindById(id);
  (store as any).getUserActiveRoles = (u: any) => (users[u.id] ? users[u.id].roles : origGetRoles(u));
  (store as any).getUserEffectivePermissions = (u: any) => (users[u.id] ? users[u.id].permissions : origGetPerms(u));
  (store as any).getUserPermissionOverrides = (uid: number) => (users[uid] ? users[uid].overrides : origGetOverrides(uid));
  (store as any).getUserDataScope = (uid: number) => (users[uid] ? users[uid].scopeOverride : origGetScope(uid));

  let activeUserId = 10;
  const app = express();
  app.use(express.json());
  app.use(
    '/api/operations-engine',
    createOperationsPerformanceRouter({
      authenticateToken: (req: any, _res: Response, next: NextFunction) => {
        const u = users[activeUserId];
        req.user = { id: u.id, email: u.email, role: u.role, roles: u.roles, permissions: u.permissions };
        next();
      },
      requirePermission: () => (_req: any, _res: Response, next: NextFunction) => next(),
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;
  const reqJson = async (method: string, path: string, body?: any) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, headers: res.headers };
  };

  try {
    // 1. User A (Stitching) generates report & exports CSV -> succeeds, records history in Dept 1
    activeUserId = 10;
    const rA = await reqJson('GET', '/api/operations-engine/phase6/reports?report_type=employees&period_preset=custom&start_date=2026-12-01&end_date=2026-12-15&department_id=1');
    assert.equal(rA.status, 200);
    assert.equal(rA.json.data.employees.length, 1);
    assert.equal(rA.json.data.employees[0].emp_id, 'EMP-101');
    assert.equal(rA.json.data.permissions.can_export, true);

    const expA = await reqJson('GET', '/api/operations-engine/phase6/reports/export?format=csv&report_type=employees&period_preset=custom&start_date=2026-12-01&end_date=2026-12-15&department_id=1');
    assert.equal(expA.status, 200);
    assert.ok(expA.text.includes('NEXORA'));
    assert.ok(expA.text.includes('100%'));

    // User A CANNOT access Dept 2 (Packing)
    const crossDept = await reqJson('GET', '/api/operations-engine/phase6/reports?report_type=employees&department_id=2');
    assert.equal(crossDept.status, 403);

    // 2. User B (SAME ROLE as User A, explicit DENY overrides) -> blocked on export, print, compare, calc_history, report_history, recalculate
    activeUserId = 11;
    const rB = await reqJson('GET', '/api/operations-engine/phase6/reports?report_type=employees&period_preset=custom&start_date=2026-12-01&end_date=2026-12-15&department_id=1');
    assert.equal(rB.status, 200);
    assert.equal(rB.json.data.permissions.can_export, false);
    assert.equal(rB.json.data.permissions.can_print_reports, false);
    assert.equal(rB.json.data.permissions.can_compare, false);
    assert.equal(rB.json.data.employees[0].performance_category, 'Restricted');

    const dB = await reqJson('GET', '/api/operations-engine/phase5/dashboard?period_preset=custom&start_date=2026-12-01&end_date=2026-12-15&department_id=1');
    assert.equal(dB.status, 200);
    assert.equal(dB.json.data.trends.daily.length, 0, 'Explicit deny on performance.trends.view must strip trends');
    assert.equal(dB.json.data.incomplete_or_excluded_records.length, 0, 'Explicit deny on performance.incomplete.view must strip incomplete records');

    assert.equal((await reqJson('GET', '/api/operations-engine/phase6/reports/export?format=csv&report_type=employees&department_id=1')).status, 403);
    assert.equal((await reqJson('POST', '/api/operations-engine/phase6/reports/print-log', { report_type: 'employees', department_id: 1 })).status, 403);
    assert.equal((await reqJson('GET', '/api/operations-engine/phase5/compare?employee_ids=101,102')).status, 403);
    assert.equal((await reqJson('GET', '/api/operations-engine/phase4/runs')).status, 403);
    assert.equal((await reqJson('POST', '/api/operations-engine/phase4/recalculate', { department_id: 1 })).status, 403);
    assert.equal((await reqJson('GET', '/api/operations-engine/phase6/reports/history')).status, 403);

    // 3. User C (Packing) sees ONLY Dept 2 report history (NOT Dept 1's export history!)
    activeUserId = 12;
    const hC = await reqJson('GET', '/api/operations-engine/phase6/reports/history');
    assert.equal(hC.status, 200);
    assert.equal(hC.json.data.length, 0, 'Packing user must not see Stitching report history');

    // User A sees their Dept 1 export history
    activeUserId = 10;
    const hA = await reqJson('GET', '/api/operations-engine/phase6/reports/history');
    assert.equal(hA.status, 200);
    assert.equal(hA.json.data.length, 1);
    assert.equal(hA.json.data[0].format, 'csv');
  } finally {
    server.close();
    setTestDbProvider(null);
    (store as any).findUserById = origFindById;
    (store as any).getUserActiveRoles = origGetRoles;
    (store as any).getUserEffectivePermissions = origGetPerms;
    (store as any).getUserPermissionOverrides = origGetOverrides;
    (store as any).getUserDataScope = origGetScope;
  }
});
