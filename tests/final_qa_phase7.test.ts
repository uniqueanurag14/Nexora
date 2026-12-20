/**
 * NEXORA ERP — Phase 7 Final QA, 100-Employee Concurrent Workload,
 * Security, Schema Integrity & UX Static Contract Verification Suite.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express, { Response, NextFunction } from 'express';
process.env.DISABLE_PG_FOR_TESTS = 'true';

import { setTestDbProvider, DbPoolHandle } from '../server/db';
import { createOperationsPerformanceRouter } from '../server/operationsPerformanceRoutes';
import { NEXORA_MIGRATIONS } from '../server/migrations/migrations';
import { store } from '../server/store';
import {
  DEFAULT_PHASE4_CATEGORIES,
  runPhase4CalculationEngine,
  type Phase4SourceAssignment,
  type Phase4SourceCycle,
  type Phase4SourceEmployee,
  type Phase4SourceHardwareEvent,
  type Phase4SourceOperation,
} from '../server/services/performanceCalculationEngine';
import { buildPhase5DashboardData } from '../server/services/phase5DashboardService';
import {
  buildPhase6ExportTable,
  buildPhase6ReportPayload,
} from '../server/services/phase6ReportingService';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function build100EmployeeDataset() {
  const ops: Phase4SourceOperation[] = [
    { id: 1, operation_code: 'A', name: 'Work A', standard_time_seconds: 60, standard_time_minutes: 1, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 2, operation_code: 'B', name: 'Work B', standard_time_seconds: 120, standard_time_minutes: 2, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 3, operation_code: 'C', name: 'Work C', standard_time_seconds: 90, standard_time_minutes: 1.5, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
    { id: 4, operation_code: 'D', name: 'Work D', standard_time_seconds: 180, standard_time_minutes: 3, effective_from: '2026-01-01T00:00:00.000Z', status: 'active' },
  ];

  const departments = [
    { id: 1, name: 'Stitching' },
    { id: 2, name: 'Assembly' },
    { id: 3, name: 'Packing' },
    { id: 4, name: 'Finishing' },
  ];

  const employees: Phase4SourceEmployee[] = [];
  const assignments: Phase4SourceAssignment[] = [];
  const cycles: Phase4SourceCycle[] = [];
  const events: Phase4SourceHardwareEvent[] = [];

  let seq = 1;
  let expectedStdSec = 0;
  let expectedProdSec = 0;
  let expectedEvaluated = 0;
  let expectedInsufficient = 0;
  let expectedUnits = 0;

  for (let i = 1; i <= 100; i++) {
    const dept = departments[(i - 1) % departments.length];
    const shiftId = i % 2 === 0 ? 2 : 1;
    const shiftName = shiftId === 1 ? 'Day Shift' : 'Night Shift';
    employees.push({
      employee_id: i,
      emp_id: `EMP-${String(i).padStart(3, '0')}`,
      employee_name: `Operator ${i}`,
      department_id: dept.id,
      department_name: dept.name,
      team_name: `Team ${((i - 1) % 5) + 1}`,
      line_name: `Line ${((i - 1) % 8) + 1}`,
      hardware_id: `BTN-${String(i).padStart(3, '0')}`,
      is_active: true,
      status: 'active',
    });

    // Leave 5 employees with zero work to verify insufficient/no-work exclusion
    if (i > 95) {
      expectedInsufficient += 1;
      continue;
    }

    expectedEvaluated += 1;
    // Each active employee completes 3 units across 2 operations
    const opList = [ops[(i - 1) % 4], ops[i % 4], ops[(i + 1) % 4]];
    for (let u = 0; u < opList.length; u++) {
      const op = opList[u];
      const durSec = Math.max(35, Math.round(op.standard_time_seconds * (0.85 + ((i + u) % 5) * 0.08)));
      const startMs = Date.UTC(2026, 11, 10, shiftId === 1 ? 8 : 20, u * 10, 0);
      const endMs = startMs + durSec * 1000;
      const startIso = new Date(startMs).toISOString();
      const endIso = new Date(endMs).toISOString();

      assignments.push({
        id: seq,
        assignment_code: `AS-${seq}`,
        employee_id: i,
        operation_id: op.id,
        product_id: 1,
        standard_time_version_id: null,
        assignment_date: '2026-12-10',
        shift_id: shiftId,
        shift_name: shiftName,
        workstation: `Line ${((i - 1) % 8) + 1}`,
        status: 'completed',
        start_at: startIso,
        end_at: endIso,
      });

      cycles.push({
        id: seq,
        session_code: `CYC-${seq}`,
        employee_id: i,
        assignment_id: seq,
        operation_id: op.id,
        product_id: 1,
        status: 'completed',
        started_at: startIso,
        paused_at: null,
        completed_at: endIso,
        cancelled_at: null,
        completed_qty: 1,
        excluded_pause_seconds: 0,
        actual_productive_seconds: durSec,
        pause_history: [],
        completion_event_id: seq,
      });

      events.push({
        id: seq,
        event_uid: `EV-${seq}`,
        hardware_id: `BTN-${String(i).padStart(3, '0')}`,
        employee_id: i,
        emp_id: `EMP-${String(i).padStart(3, '0')}`,
        department_id: dept.id,
        product_id: 1,
        operation_id: op.id,
        assignment_id: seq,
        work_cycle_id: seq,
        shift_id: shiftId,
        shift_name: shiftName,
        quantity: 1,
        standard_time_snapshot_minutes: null,
        event_timestamp: endIso,
        cycle_started_at: startIso,
        cycle_completed_at: endIso,
        excluded_pause_seconds: 0,
        actual_duration_seconds: durSec,
        processing_status: 'accepted',
        is_test_event: false,
        exception_reason: null,
      });

      expectedStdSec += op.standard_time_seconds;
      expectedProdSec += durSec;
      expectedUnits += 1;
      seq += 1;
    }
  }

  return {
    ops,
    departments,
    employees,
    assignments,
    cycles,
    events,
    expectedStdSec,
    expectedProdSec,
    expectedEvaluated,
    expectedInsufficient,
    expectedUnits,
    expectedOverallPct: round2((expectedStdSec / expectedProdSec) * 100),
  };
}

test('Phase 7 Load & Determinism: 100 employees x multiple ops/shifts match Phase 4/5/6 exactly and stay deterministic', () => {
  const ds = build100EmployeeDataset();
  const baseInput = {
    period_type: 'custom' as const,
    period_start: '2026-12-01',
    period_end: '2026-12-15',
    employees: ds.employees,
    operations: ds.ops,
    standard_history: [],
    assignments: ds.assignments,
    work_cycles: ds.cycles,
    hardware_events: ds.events,
    downtime_logs: [],
    policy: {
      policy_id: 1,
      policy_name: 'Default Phase 4',
      version_number: 1,
      min_completed_units: 1,
      min_productive_minutes: 0,
      min_completed_cycles: 1,
      only_exclude_approved_pauses: true,
      approved_pause_categories: ['approved_break'],
      efficiency_categories: DEFAULT_PHASE4_CATEGORIES,
      fast_cycle_threshold_ratio: 0.35,
      slow_cycle_threshold_ratio: 3.0,
      repeated_fast_cycle_count: 3,
    },
  };

  const t0 = Date.now();
  const run1 = runPhase4CalculationEngine(baseInput);
  const run2 = runPhase4CalculationEngine(baseInput);
  const elapsedMs = Date.now() - t0;

  // Performance budget: 2 full 100-employee evaluations well under 2 seconds
  assert.ok(elapsedMs < 2000, `Expected 100-employee calculation < 2000ms, got ${elapsedMs}ms`);

  // Strict determinism
  assert.equal(run1.totals.overall_efficiency_pct, run2.totals.overall_efficiency_pct);
  assert.equal(run1.totals.standard_time_earned_seconds, run2.totals.standard_time_earned_seconds);
  assert.equal(run1.totals.actual_productive_seconds, run2.totals.actual_productive_seconds);

  // Independent formula parity
  assert.equal(run1.totals.employees_in_scope, 100);
  assert.equal(run1.totals.evaluated_employees, ds.expectedEvaluated);
  assert.equal(run1.totals.completed_units, ds.expectedUnits);
  assert.equal(run1.totals.overall_efficiency_pct, ds.expectedOverallPct);

  const dash = buildPhase5DashboardData(run1, { period_preset: 'custom' });
  const report = buildPhase6ReportPayload(run1, dash, {
    report_type: 'employees',
    generated_by: 'qa-release@nexora.test',
  });

  // Phase 6 report footer matches Phase 4 engine exactly
  assert.equal(report.footer.total_employees_evaluated, ds.expectedEvaluated);
  assert.equal(report.footer.insufficient_data_employees, ds.expectedInsufficient);
  assert.equal(report.footer.total_completed_units, ds.expectedUnits);
  assert.equal(report.footer.overall_efficiency_pct, ds.expectedOverallPct);

  // Export table omits internal DB IDs
  const exportTbl = buildPhase6ExportTable(report, 'employees');
  assert.equal(exportTbl.rows.length, 100);
  assert.equal('employee_id' in exportTbl.rows[0], false);

  // Department counts sum cleanly to 100
  const deptTotal = report.departments.reduce((acc, d) => acc + d.employees_in_scope, 0);
  assert.equal(deptTotal, 100);
  const shiftTotalUnits = report.shifts.reduce((acc, s) => acc + s.completed_units, 0);
  assert.equal(shiftTotalUnits, ds.expectedUnits);
});

test('Phase 7 Concurrency: 20 simultaneous department-scoped report requests enforce strict isolation with zero race leaks', async () => {
  const ds = build100EmployeeDataset();
  const mockPool: DbPoolHandle = {
    async query(rawSql: string, params: any[] = []) {
      const upper = rawSql.replace(/\s+/g, ' ').trim().toUpperCase();
      if (upper.includes('FROM DEPARTMENTS')) {
        if (upper.includes('WHERE ID = $1')) {
          return { rows: ds.departments.filter((d) => d.id === Number(params[0])) };
        }
        if (upper.includes('LOWER(TRIM(NAME)) = ANY($')) {
          const allowed = Array.isArray(params[0]) ? params[0].map((s: any) => String(s).trim().toLowerCase()) : [];
          return { rows: ds.departments.filter((d) => allowed.includes(d.name.toLowerCase())) };
        }
        if (upper.includes('LOWER(TRIM(NAME)) = LOWER(TRIM($1))')) {
          const target = String(params[0] || '').trim().toLowerCase();
          return { rows: ds.departments.filter((d) => d.name.toLowerCase() === target) };
        }
        return { rows: ds.departments };
      }
      if (upper.includes('FROM PERFORMANCE_EMPLOYEES')) {
        let rows = ds.employees.map((e) => ({
          ...e,
          id: e.employee_id,
          first_name: e.employee_name,
          last_name: '',
          full_name: e.employee_name,
          department: e.department_name,
        }));
        if (upper.includes('DEPARTMENT_ID = ANY($')) {
          const arr = Array.isArray(params[0]) ? params[0].map(Number) : [];
          rows = rows.filter((r) => arr.includes(Number(r.department_id)));
        } else if (upper.includes('DEPARTMENT_ID = $')) {
          const dId = params.find((p) => typeof p === 'number' && p >= 1 && p <= 4);
          if (dId !== undefined) rows = rows.filter((r) => r.department_id === dId);
        }
        return { rows };
      }
      if (upper.includes('FROM MANUFACTURING_OPERATIONS')) return { rows: ds.ops };
      if (upper.includes('FROM EMPLOYEE_OPERATION_ASSIGNMENTS')) {
        if (upper.includes('DISTINCT TRIM(WORKSTATION)')) return { rows: [] };
        return { rows: ds.assignments };
      }
      if (upper.includes('FROM TASK_TIME_SESSIONS')) return { rows: ds.cycles };
      if (upper.includes('FROM HARDWARE_PRODUCTION_EVENTS')) return { rows: ds.events };
      if (upper.includes('FROM PERFORMANCE_SCORING_POLICIES')) return { rows: [] };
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

  const users: Record<number, any> = {};
  for (const d of ds.departments) {
    users[1000 + d.id] = {
      id: 1000 + d.id,
      email: `sup.${d.name.toLowerCase()}@nexora.test`,
      role: 'department_supervisor',
      roles: ['department_supervisor'],
      department: d.name,
      permissions: ['operations.performance.view', 'performance.reports.generate'],
      overrides: [],
      scopeOverride: {
        scope_mode: 'department',
        department_ids: [d.id],
        department_names: [d.name],
        team_names: [],
        line_names: [],
        employee_ids: [],
        operation_ids: [],
      },
    };
  }

  (store as any).findUserById = (id: number) => users[id] || origFindById(id);
  (store as any).getUserActiveRoles = (u: any) => (users[u.id] ? u.roles : origGetRoles(u));
  (store as any).getUserEffectivePermissions = (u: any) => (users[u.id] ? u.permissions : origGetPerms(u));
  (store as any).getUserPermissionOverrides = (uid: number) => (users[uid] ? users[uid].overrides : origGetOverrides(uid));
  (store as any).getUserDataScope = (uid: number) => (users[uid] ? users[uid].scopeOverride : origGetScope(uid));

  const app = express();
  app.use(express.json());
  app.use(
    '/api/operations-engine',
    createOperationsPerformanceRouter({
      authenticateToken: (req: any, _res: Response, next: NextFunction) => {
        const uid = Number(req.headers['x-test-uid']);
        const u = users[uid];
        req.user = { id: u.id, email: u.email, role: u.role, roles: u.roles, permissions: u.permissions };
        next();
      },
      requirePermission: () => (_req: any, _res: Response, next: NextFunction) => next(),
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;

  try {
    const requests = Array.from({ length: 20 }, (_, idx) => {
      const dept = ds.departments[idx % ds.departments.length];
      return fetch(
        `http://127.0.0.1:${port}/api/operations-engine/phase6/reports?report_type=employees&period_preset=custom&start_date=2026-12-01&end_date=2026-12-15&department_id=${dept.id}`,
        { headers: { 'x-test-uid': String(1000 + dept.id) } }
      ).then(async (res) => ({
        deptName: dept.name,
        status: res.status,
        body: await res.json(),
      }));
    });

    const results = await Promise.all(requests);
    for (const r of results) {
      assert.equal(r.status, 200, `Expected 200 for ${r.deptName}`);
      const emps: any[] = r.body.data.employees;
      assert.equal(emps.length, 25, `Expected 25 employees for ${r.deptName}`);
      for (const e of emps) {
        assert.equal(e.department_name, r.deptName, `Cross-department leakage detected in ${r.deptName}`);
      }
    }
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

test('Phase 7 Schema, Scripts & Static Security/UX Contracts', () => {
  // Unique, strictly ascending migrations
  const versions = NEXORA_MIGRATIONS.map((m) => m.version);
  assert.equal(new Set(versions).size, versions.length, 'Duplicate migration versions detected');
  const sorted = [...versions].sort();
  assert.deepEqual(versions, sorted, 'Migrations must be strictly ordered');

  // Essential operational scripts exist
  for (const script of [
    'scripts/db-init.ts',
    'scripts/db-update.ts',
    'scripts/backup-database.ts',
    'scripts/backup-verify.ts',
    'scripts/recover-super-admin.ts',
  ]) {
    assert.ok(fs.existsSync(path.resolve(process.cwd(), script)), `Missing required script: ${script}`);
  }

  // Phase 6 reporting UI exposes zero technical DB names or internal API routes
  for (const uiFile of [
    'frontend/pages/PerformanceReportsPage.tsx',
    'frontend/components/Phase6EfficiencyReportsSection.tsx',
    'frontend/components/UserAccessManager.tsx',
  ]) {
    const content = fs.readFileSync(path.resolve(process.cwd(), uiFile), 'utf8');
    assert.equal(
      /(performance_report_history|task_time_sessions|hardware_production_events|manufacturing_operations|\/api\/operations-engine)/.test(content),
      false,
      `Technical internal identifier exposed in ${uiFile}`
    );
    assert.equal(
      /(dangerouslySetInnerHTML|window\.(alert|confirm|prompt)\()/.test(content),
      false,
      `Unsafe DOM/dialog call found in ${uiFile}`
    );
  }
});
