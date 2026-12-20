/**
 * NEXORA ERP — Operation-Based Employee Performance, Productivity, Quality, Readiness, Forecasting & Rewards
 * Automated Verification Suite covering all Acceptance Criteria + RBAC Scoping + Zero-Seed Migration Guard.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCORING_POLICY,
  convertStandardTimeToMinutes,
  allocateMultiOperationShiftMinutes,
  resolveApplicableStandardTime,
  calculateQualityMetrics,
  calculateOperationSegmentMetrics,
  calculateFairEmployeeScore,
  calculateProductionOrderReadiness,
  calculateForecastAndBottlenecks,
} from '../server/services/manufacturingEngine';
import {
  enforceOperationsScope,
  buildSimplePdfBuffer,
  OperationsAccessContext,
} from '../server/operationsPerformanceRoutes';
import { NEXORA_MIGRATIONS } from '../server/migrations/migrations';

test('Test 1: Standard Time Setup (Minutes & Seconds) and Expected Output Calculation over 480 min shift', () => {
  assert.equal(convertStandardTimeToMinutes(2, 'Minutes'), 2);
  assert.equal(convertStandardTimeToMinutes(120, 'Seconds'), 2);
  assert.equal(convertStandardTimeToMinutes(240, 'Seconds'), 4);
  assert.equal(convertStandardTimeToMinutes(360, 'Seconds'), 6);
  assert.equal(convertStandardTimeToMinutes(180, 'Seconds'), 3);

  const head = calculateOperationSegmentMetrics({
    operation_id: 1, operation_code: 'OP-HEAD', operation_name: 'Head Making',
    product_id: null, product_name: null, uom: 'Piece',
    standard_time_minutes: convertStandardTimeToMinutes(120, 'Seconds'),
    available_productive_minutes: 480,
    submitted_qty: 220, first_pass_accepted_qty: 220, rejected_qty: 0, rework_qty: 0, accepted_after_rework_qty: 0, pending_inspection_qty: 0,
  });
  const body = calculateOperationSegmentMetrics({
    operation_id: 2, operation_code: 'OP-BODY', operation_name: 'Body Making',
    product_id: null, product_name: null, uom: 'Piece',
    standard_time_minutes: 4,
    available_productive_minutes: 480,
    submitted_qty: 125, first_pass_accepted_qty: 125, rejected_qty: 0, rework_qty: 0, accepted_after_rework_qty: 0, pending_inspection_qty: 0,
  });
  const hands = calculateOperationSegmentMetrics({
    operation_id: 3, operation_code: 'OP-HANDS', operation_name: 'Hands Making',
    product_id: null, product_name: null, uom: 'Piece',
    standard_time_minutes: 6,
    available_productive_minutes: 480,
    submitted_qty: 75, first_pass_accepted_qty: 75, rejected_qty: 0, rework_qty: 0, accepted_after_rework_qty: 0, pending_inspection_qty: 0,
  });
  const feet = calculateOperationSegmentMetrics({
    operation_id: 4, operation_code: 'OP-FEET', operation_name: 'Feet Making',
    product_id: null, product_name: null, uom: 'Piece',
    standard_time_minutes: 3,
    available_productive_minutes: 480,
    submitted_qty: 170, first_pass_accepted_qty: 170, rejected_qty: 0, rework_qty: 0, accepted_after_rework_qty: 0, pending_inspection_qty: 0,
  });

  assert.equal(head.expected_output, 240);
  assert.equal(body.expected_output, 120);
  assert.equal(hands.expected_output, 80);
  assert.equal(feet.expected_output, 160);
});

test('Test 2: Fair Productivity Comparison across Operations (Head 220, Body 125, Hands 75, Feet 170 -> Feet > Body > Hands > Head)', () => {
  const buildEmp = (id: number, name: string, opName: string, stdMin: number, qty: number) =>
    calculateFairEmployeeScore({
      employee_id: id,
      emp_id: `EMP-000${id}`,
      employee_name: name,
      department: 'Production',
      segments: [
        {
          operation_id: id,
          operation_code: `OP-${id}`,
          operation_name: opName,
          product_id: null,
          product_name: null,
          uom: 'Piece',
          standard_time_minutes: stdMin,
          available_productive_minutes: 480,
          submitted_qty: qty,
          first_pass_accepted_qty: qty,
          rejected_qty: 0,
          rework_qty: 0,
          accepted_after_rework_qty: 0,
          pending_inspection_qty: 0,
        },
      ],
      daily_summaries: [{ work_date: '2026-04-01', eligible_working_day: true, productivity_pct: (qty * stdMin / 480) * 100, quality_pct: 100 }],
      policy: { ...DEFAULT_SCORING_POLICY, max_final_score_scale: 120 },
      period_type: 'daily',
    });

  const head = buildEmp(1, 'Worker Head', 'Head', 2, 220);   // 440 / 480 = 91.67%
  const body = buildEmp(2, 'Worker Body', 'Body', 4, 125);   // 500 / 480 = 104.17%
  const hands = buildEmp(3, 'Worker Hands', 'Hands', 6, 75); // 450 / 480 = 93.75%
  const feet = buildEmp(4, 'Worker Feet', 'Feet', 3, 170);   // 510 / 480 = 106.25%

  assert.equal(head.gross_productivity_pct, 91.67);
  assert.equal(body.gross_productivity_pct, 104.17);
  assert.equal(hands.gross_productivity_pct, 93.75);
  assert.equal(feet.gross_productivity_pct, 106.25);

  const ranked = [head, body, hands, feet].sort((a, b) => b.final_score - a.final_score);
  assert.deepEqual(
    ranked.map((r) => r.employee_name),
    ['Worker Feet', 'Worker Body', 'Worker Hands', 'Worker Head'],
    'Fair ranking must follow standard-time productivity (Feet > Body > Hands > Head), NOT raw piece count'
  );
});

test('Test 3: Quality Management (First-Pass, Rejection, Rework, Accepted After Rework, Pending Inspection, Zero Double-Counting)', () => {
  const validQc = calculateQualityMetrics({
    submitted_qty: 100,
    inspected_qty: 90, // 10 pending inspection — must NOT be auto-rejected
    first_pass_accepted_qty: 75,
    rejected_qty: 5,
    rework_qty: 10,
    accepted_after_rework_qty: 8,
  });
  assert.equal(validQc.valid, true);
  assert.equal(validQc.pending_inspection_qty, 10);
  assert.equal(validQc.final_accepted_qty, 83); // 75 + 8 (never double-counts)
  assert.equal(validQc.first_pass_quality_pct, 83.33); // 75 / 90
  assert.equal(validQc.final_acceptance_pct, 83);      // 83 / 100

  // Prevent double-counting: accepted_after_rework > rework_qty
  const invalidRework = calculateQualityMetrics({
    submitted_qty: 100,
    inspected_qty: 100,
    first_pass_accepted_qty: 85,
    rejected_qty: 5,
    rework_qty: 10,
    accepted_after_rework_qty: 12,
  });
  assert.equal(invalidRework.valid, false);

  // Prevent over-inspection: inspected > submitted
  const overInspected = calculateQualityMetrics({
    submitted_qty: 50,
    inspected_qty: 60,
    first_pass_accepted_qty: 60,
    rejected_qty: 0,
    rework_qty: 0,
    accepted_after_rework_qty: 0,
  });
  assert.equal(overInspected.valid, false);
});

test('Test 4 & Test 5: Multi-Operation Day Shift Allocation uses Duration Proportions (Never Circular Output)', () => {
  // Proportional split by recorded duration: 120m on Op 1, 360m on Op 2 over 480m shift
  const durAlloc = allocateMultiOperationShiftMinutes(480, [
    { key: 'op1', duration_minutes: 120 },
    { key: 'op2', duration_minutes: 360 },
  ]);
  assert.equal(durAlloc.get('op1'), 120);
  assert.equal(durAlloc.get('op2'), 360);

  // Equal fallback when no durations are supplied (never circularly proportional to output)
  const eqAlloc = allocateMultiOperationShiftMinutes(480, [
    { key: 'op1', duration_minutes: 0 },
    { key: 'op2', duration_minutes: 0 },
  ]);
  assert.equal(eqAlloc.get('op1'), 240);
  assert.equal(eqAlloc.get('op2'), 240);

  // Multi-operation score with allocated minutes: 240m on Op1 (std 6m, 40 pcs = 240 earned) + 240m on Op2 (std 3m, 90 pcs = 270 earned) => 510/480 = 106.25%
  const multiOp = calculateFairEmployeeScore({
    employee_id: 3,
    emp_id: 'EMP-0003',
    employee_name: 'Multi Op',
    department: 'Production',
    time_basis: 'scheduled_assignment_shift',
    segments: [
      {
        operation_id: 1, operation_code: 'OP1', operation_name: 'Op 1',
        product_id: null, product_name: null, uom: 'Piece',
        standard_time_minutes: 6, available_productive_minutes: 240,
        submitted_qty: 40, first_pass_accepted_qty: 40, rejected_qty: 0, rework_qty: 0, accepted_after_rework_qty: 0, pending_inspection_qty: 0,
      },
      {
        operation_id: 2, operation_code: 'OP2', operation_name: 'Op 2',
        product_id: null, product_name: null, uom: 'Piece',
        standard_time_minutes: 3, available_productive_minutes: 240,
        submitted_qty: 90, first_pass_accepted_qty: 90, rejected_qty: 0, rework_qty: 0, accepted_after_rework_qty: 0, pending_inspection_qty: 0,
      },
    ],
    daily_summaries: [{ work_date: '2026-04-01', eligible_working_day: true, productivity_pct: 106.25, quality_pct: 100 }],
    policy: DEFAULT_SCORING_POLICY,
    period_type: 'daily',
  });
  assert.equal(multiOp.gross_productivity_pct, 106.25);
  assert.equal(multiOp.time_basis, 'scheduled_assignment_shift');
});

test('Test 6: Configurable Scoring Weights, Final Score Scale Cap, Minimum Working Days, and Provisional Flagging', () => {
  // Missing QC + insufficient working days for weekly period => must be flagged provisional & not reward-eligible
  const provisional = calculateFairEmployeeScore({
    employee_id: 10,
    emp_id: 'EMP-0010',
    employee_name: 'New Operator',
    department: 'Stitching',
    time_basis: 'policy_default_shift',
    segments: [
      {
        operation_id: 1, operation_code: 'STITCH', operation_name: 'Stitching',
        product_id: null, product_name: null, uom: 'Piece',
        standard_time_minutes: 4, available_productive_minutes: 480,
        submitted_qty: 140, // 116.67%
        first_pass_accepted_qty: 0, rejected_qty: 0, rework_qty: 0, accepted_after_rework_qty: 0, pending_inspection_qty: 140,
      },
    ],
    daily_summaries: [{ work_date: '2026-04-01', eligible_working_day: true, productivity_pct: 116.67, quality_pct: null }],
    policy: { ...DEFAULT_SCORING_POLICY, max_final_score_scale: 100, min_eligible_workdays_weekly: 3 },
    period_type: 'weekly',
  });

  assert.equal(provisional.is_provisional, true);
  assert.equal(provisional.first_pass_quality_pct, null);
  assert.equal(provisional.final_acceptance_pct, null);
  assert.ok(provisional.provisional_reasons.length >= 2);
  assert.ok(provisional.final_score <= 100, 'Final score must honor max_final_score_scale cap of 100');
  assert.equal(provisional.reward_eligible, false);
});

test('Test 7: Historical Standard Time Preservation across Revisions & Product-Specific Overrides', () => {
  const history = [
    { operation_id: 1, product_id: null, standard_time_minutes: 6, uom: 'Piece', effective_from: '2026-01-01', effective_to: '2026-02-28' },
    { operation_id: 1, product_id: null, standard_time_minutes: 4, uom: 'Piece', effective_from: '2026-03-01', effective_to: null },
    { operation_id: 1, product_id: 10, standard_time_minutes: 5.5, uom: 'Piece', effective_from: '2026-03-01', effective_to: null },
  ];

  assert.equal(resolveApplicableStandardTime(history, 1, null, '2026-02-15', 1), 6);
  assert.equal(resolveApplicableStandardTime(history, 1, null, '2026-03-10', 1), 4);
  assert.equal(resolveApplicableStandardTime(history, 1, 10, '2026-03-10', 1), 5.5);
});

test('Test 8: PDF Report Export produces valid PDF binary buffer', () => {
  const pdf = buildSimplePdfBuffer(
    'NEXORA Fair Performance Report',
    'Period: 2026-04-01 to 2026-04-07',
    ['Rank', 'Employee', 'Productivity %', 'Final Score'],
    [['#1', 'Worker Feet', '106.25%', '100.00']]
  );
  assert.ok(Buffer.isBuffer(pdf));
  assert.ok(pdf.toString('utf8', 0, 8).startsWith('%PDF-1.4'));
  assert.ok(pdf.toString('utf8').includes('%%EOF'));
});

test('Test 9: RBAC Scope Isolation (Company / Department / Self) & Zero-Seed Guard for Migrations 004, 005, and 006', async () => {
  const mockDb = {
    query: async (sql: string, params?: any[]) => {
      if (sql.includes('FROM departments')) {
        return { rows: [{ id: 2 }] };
      }
      if (sql.includes('FROM performance_employees') && sql.includes('id = $1')) {
        const id = Number(params?.[0]);
        return { rows: [{ id, department_id: id === 99 ? 5 : 2, department: id === 99 ? 'Packing' : 'Stitching' }] };
      }
      if (sql.includes('FROM performance_employees') && (sql.includes('emp_id') || sql.includes('email'))) {
        return { rows: [{ id: 42 }] };
      }
      return { rows: [] };
    },
  };

  // Department-scoped supervisor requesting another department => DENIED (403)
  const deptAccess: OperationsAccessContext = {
    userId: 'u-sup',
    email: 'sup@nexora.local',
    role: 'department_supervisor',
    roles: ['department_supervisor'],
    hasActiveRole: true,
    department: 'Stitching',
    employeeId: null,
    isSuperAdmin: false,
    permissions: new Set(['performance.view_department']),
    scope: 'department',
  };
  const crossDept = await enforceOperationsScope(mockDb, deptAccess, 5, undefined);
  assert.equal(crossDept.allowed, false);

  const crossDeptEmp = await enforceOperationsScope(mockDb, deptAccess, undefined, 99);
  assert.equal(crossDeptEmp.allowed, false);

  const ownDept = await enforceOperationsScope(mockDb, deptAccess, 2, 12);
  assert.equal(ownDept.allowed, true);
  assert.equal(ownDept.departmentId, 2);

  // Self-scoped employee requesting another employee => DENIED (403)
  const selfAccess: OperationsAccessContext = {
    userId: 'u-emp',
    email: 'emp42@nexora.local',
    role: 'employee',
    roles: ['employee'],
    hasActiveRole: true,
    department: 'Stitching',
    employeeId: 'EMP-0042',
    isSuperAdmin: false,
    permissions: new Set(['performance.view_self']),
    scope: 'self',
  };
  const otherEmp = await enforceOperationsScope(mockDb, selfAccess, undefined, 99);
  assert.equal(otherEmp.allowed, false);

  const ownSelf = await enforceOperationsScope(mockDb, selfAccess, undefined, 42);
  assert.equal(ownSelf.allowed, true);
  assert.equal(ownSelf.employeeId, 42);

  // User with no active role assigned => DENIED even with own employeeId
  const noRoleAccess: OperationsAccessContext = {
    ...selfAccess,
    role: '',
    roles: [],
    hasActiveRole: false,
  };
  const noRoleRes = await enforceOperationsScope(mockDb, noRoleAccess, undefined, 42);
  assert.equal(noRoleRes.allowed, false);

  // Zero-Seed Migration Guard for Migrations 004, 005, and 006
  const m004 = NEXORA_MIGRATIONS.find((m) => m.version === '004_operation_performance_and_production_readiness');
  const m005 = NEXORA_MIGRATIONS.find((m) => m.version === '005_dashboard_notifications_and_roster_fixes');
  const m006 = NEXORA_MIGRATIONS.find((m) => m.version === '006_operation_performance_enhancements');
  assert.ok(m004, 'Migration 004 must exist');
  assert.ok(m005, 'Migration 005 must exist');
  assert.ok(m006, 'Migration 006 must exist');

  for (const mig of [m004, m005, m006]) {
    const joined = mig.statements.join('\n').toUpperCase();
    assert.equal(joined.includes('INSERT INTO'), false, `${mig.version} must NOT insert any seed or dummy data`);
  }
});

test('Readiness & Bottleneck Forecasting Regression Check', () => {
  const readiness = calculateProductionOrderReadiness({
    production_order_id: 1,
    order_number: 'ORD-100',
    product_id: 1,
    product_name: 'Soft Bunny',
    target_qty: 100,
    requirements: [
      { operation_id: 1, operation_code: 'BODY', operation_name: 'Body Stitch', component_name: 'Body', required_qty_per_unit: 1, standard_time_minutes: 5, sequence_order: 1, is_mandatory: true, is_assembly_stage: false },
      { operation_id: 2, operation_code: 'EAR', operation_name: 'Ear Stitch', component_name: 'Ear', required_qty_per_unit: 2, standard_time_minutes: 3, sequence_order: 2, is_mandatory: true, is_assembly_stage: false },
    ],
    wip_by_operation: new Map([
      [1, { operation_id: 1, completed_qty: 100, quality_approved_qty: 100, pending_inspection_qty: 0, rejected_qty: 0, rework_qty: 0, transferred_qty: 100, consumed_in_assembly_qty: 0 }],
      [2, { operation_id: 2, completed_qty: 60, quality_approved_qty: 60, pending_inspection_qty: 0, rejected_qty: 0, rework_qty: 0, transferred_qty: 60, consumed_in_assembly_qty: 0 }],
    ]),
    assembled_qty: 0,
    final_approved_finished_qty: 0,
    final_rejected_qty: 0,
    rework_required_qty: 0,
  });
  assert.equal(readiness.potential_assembly_ready_qty, 30);
  assert.equal(readiness.final_approved_finished_qty, 0);

  const fc = calculateForecastAndBottlenecks({
    target_qty: 300,
    already_finished_approved_qty: 0,
    working_days_per_week: 6,
    working_days_per_month: 26,
    stages: [
      {
        operation_id: 1, operation_code: 'CUT', operation_name: 'Cutting', component_name: 'Fabric Panel',
        required_qty_per_unit: 1, standard_time_minutes: 4, is_mandatory: true, is_assembly_stage: false,
        assigned_employees_count: 2, shift_available_productive_minutes: 480, approved_downtime_minutes_per_shift: 0,
        historical_efficiency_ratio: null, historical_quality_yield_ratio: null, available_wip_qty: 0, waiting_between_ops_qty: 0,
      },
      {
        operation_id: 2, operation_code: 'ASM', operation_name: 'Final Assembly', component_name: 'Finished Toy',
        required_qty_per_unit: 1, standard_time_minutes: 12, is_mandatory: true, is_assembly_stage: true,
        assigned_employees_count: 1, shift_available_productive_minutes: 480, approved_downtime_minutes_per_shift: 0,
        historical_efficiency_ratio: null, historical_quality_yield_ratio: null, available_wip_qty: 0, waiting_between_ops_qty: 0,
      },
    ],
  });
  assert.equal(fc.expected_daily_finished_toys, 40);
  assert.equal(fc.basis, 'standards_only_insufficient_history');
});
