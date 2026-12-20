/**
 * NEXORA ERP — Phase 5: Employee Performance Dashboard Service
 *
 * Architectural Rules:
 * - Strictly consumes verified Phase 4 calculation results (`evaluatePhase4PerformanceFromDb`
 *   and `Phase4CalculationEngineOutput`). NEVER duplicates or invents performance formulas.
 * - All efficiency percentages remain exact seconds-weighted ratios:
 *   SUM(standard_time_earned_seconds) / SUM(actual_productive_seconds) * 100.
 * - Ranking excludes insufficient/incomplete/no-work employees and supports ties.
 * - Department efficiency aggregates underlying seconds rather than averaging percentages.
 */

import type { DbClientLike } from '../db';
import { isValidIsoDate } from '../security/redaction';
import { round2 } from './manufacturingEngine';
import {
  INSUFFICIENT_DATA_LABEL,
  type CalculationPeriodType,
  type Phase4CalculationEngineOutput,
  type Phase4DepartmentSummary,
  type Phase4EmployeeResult,
  type Phase4GlobalOperationSummary,
  type Phase4UnitCalculationTrace,
  type EfficiencyCategoryBand,
} from './performanceCalculationEngine';

export type Phase5DatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'shift'
  | 'custom';

export interface Phase5DashboardFilters {
  period_preset: Phase5DatePreset;
  period_type: CalculationPeriodType;
  period_start: string;
  period_end: string;
  department_id?: number;
  employee_id?: number;
  team_name?: string;
  line_name?: string;
  operation_id?: number;
  shift_id?: number;
  category?: string;
  search?: string;
}

export interface Phase5SummaryCards {
  employees_evaluated: number;
  employees_in_scope: number;
  insufficient_data_employees: number;
  under_review_employees: number;
  average_production_efficiency_pct: number | null;
  above_standard_count: number;
  meeting_standard_count: number;
  needs_improvement_count: number;
  total_completed_work: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  meeting_standard_threshold_pct: number;
}

export interface Phase5EmployeeRankingRow {
  rank: number | null;
  employee_id: number;
  emp_id: string;
  employee_name: string;
  department_id: number | null;
  department_name: string | null;
  team_name: string | null;
  line_name: string | null;
  shift_names: string[];
  completed_units: number;
  completed_cycles: number;
  incomplete_cycles: number;
  excluded_events_count: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  approved_pause_seconds: number;
  unapproved_pause_seconds: number;
  approved_downtime_seconds: number;
  efficiency_pct: number | null;
  raw_efficiency_pct: number | null;
  performance_category: string;
  calculation_status: Phase4EmployeeResult['calculation_status'];
  data_status: 'Reliable' | 'Under Review' | 'Insufficient' | 'No Work';
  has_sufficient_data: boolean;
  insufficient_data_reason: string;
  flag_count: number;
  has_critical_flags: boolean;
  operation_mix: Array<{
    operation_id: number;
    operation_code: string;
    operation_name: string;
    completed_units: number;
    standard_time_earned_minutes: number;
    actual_productive_minutes: number;
    efficiency_pct: number | null;
  }>;
}

export interface Phase5OperationDashboardRow extends Phase4GlobalOperationSummary {
  department_names: string[];
  taking_longer_than_standard: boolean;
  employees: Array<{
    employee_id: number;
    emp_id: string;
    employee_name: string;
    department_name: string | null;
    completed_units: number;
    completed_cycles: number;
    standard_time_earned_seconds: number;
    standard_time_earned_minutes: number;
    actual_productive_seconds: number;
    actual_productive_minutes: number;
    efficiency_pct: number | null;
    data_status: Phase5EmployeeRankingRow['data_status'];
  }>;
}

export interface Phase5TrendBucket {
  bucket_key: string;
  label: string;
  completed_units: number;
  completed_cycles: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
}

export interface Phase5AlertItem {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  alert_type:
    | 'below_threshold'
    | 'insufficient_data'
    | 'incomplete_timing'
    | 'hardware_rejections'
    | 'fast_cycle_review'
    | 'unapproved_pause'
    | 'slow_operation'
    | 'department_efficiency_drop';
  title: string;
  message: string;
  employee_id: number | null;
  emp_id: string | null;
  employee_name: string | null;
  operation_id: number | null;
  operation_name: string | null;
  department_id: number | null;
  department_name: string | null;
}

export interface Phase5DashboardPayload {
  title: string;
  description: string;
  period_preset: Phase5DatePreset;
  period_type: CalculationPeriodType;
  period_start: string;
  period_end: string;
  generated_at: string;
  policy: Phase4CalculationEngineOutput['policy'];
  summary: Phase5SummaryCards;
  ranking: Phase5EmployeeRankingRow[];
  top_performers: Phase5EmployeeRankingRow[];
  needs_attention: Phase5EmployeeRankingRow[];
  operations: Phase5OperationDashboardRow[];
  departments: Phase4DepartmentSummary[];
  trends: {
    daily: Phase5TrendBucket[];
    weekly: Phase5TrendBucket[];
    monthly: Phase5TrendBucket[];
    by_employee: Array<{
      employee_id: number;
      emp_id: string;
      employee_name: string;
      efficiency_pct: number | null;
      completed_units: number;
      daily: Phase5TrendBucket[];
    }>;
    by_operation: Array<{
      operation_id: number;
      operation_code: string;
      operation_name: string;
      efficiency_pct: number | null;
      completed_units: number;
      daily: Phase5TrendBucket[];
    }>;
  };
  alerts: Phase5AlertItem[];
  flags: Phase4CalculationEngineOutput['flags'];
  incomplete_or_excluded_records: Phase4CalculationEngineOutput['incomplete_or_excluded_records'];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function isoDateUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addUtcDays(d: Date, deltaDays: number): Date {
  const copy = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  copy.setUTCDate(copy.getUTCDate() + deltaDays);
  return copy;
}

export function resolvePhase5DateRange(query: any, referenceNow: Date = new Date()): {
  period_preset: Phase5DatePreset;
  period_type: CalculationPeriodType;
  period_start: string;
  period_end: string;
} {
  const todayUtc = new Date(Date.UTC(referenceNow.getUTCFullYear(), referenceNow.getUTCMonth(), referenceNow.getUTCDate()));
  const todayStr = isoDateUtc(todayUtc);

  const rawPreset = String(query?.period_preset || query?.period || query?.period_type || 'this_month')
    .trim()
    .toLowerCase() as Phase5DatePreset;

  const rawStart = query?.start_date ? String(query.start_date).trim() : '';
  const rawEnd = query?.end_date ? String(query.end_date).trim() : '';

  if (rawPreset === 'custom' && isValidIsoDate(rawStart)) {
    const endDate = rawEnd && isValidIsoDate(rawEnd) ? rawEnd : todayStr;
    return {
      period_preset: 'custom',
      period_type: 'custom',
      period_start: rawStart <= endDate ? rawStart : endDate,
      period_end: rawStart <= endDate ? endDate : rawStart,
    };
  }

  if (rawPreset === 'today' || rawPreset === 'daily') {
    const target = isValidIsoDate(rawStart) ? rawStart : todayStr;
    return { period_preset: rawPreset === 'daily' ? 'daily' : 'today', period_type: 'daily', period_start: target, period_end: target };
  }

  if (rawPreset === 'yesterday') {
    const yest = isoDateUtc(addUtcDays(todayUtc, -1));
    return { period_preset: 'yesterday', period_type: 'daily', period_start: yest, period_end: yest };
  }

  if (rawPreset === 'this_week' || rawPreset === 'weekly') {
    const dayOfWeek = todayUtc.getUTCDay(); // 0=Sun..6=Sat
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = isoDateUtc(addUtcDays(todayUtc, diffToMonday));
    return {
      period_preset: rawPreset === 'weekly' ? 'weekly' : 'this_week',
      period_type: 'weekly',
      period_start: monday,
      period_end: todayStr,
    };
  }

  if (rawPreset === 'last_week') {
    const dayOfWeek = todayUtc.getUTCDay();
    const diffToThisMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const lastMonday = isoDateUtc(addUtcDays(todayUtc, diffToThisMonday - 7));
    const lastSunday = isoDateUtc(addUtcDays(todayUtc, diffToThisMonday - 1));
    return {
      period_preset: 'last_week',
      period_type: 'weekly',
      period_start: lastMonday,
      period_end: lastSunday,
    };
  }

  if (rawPreset === 'last_month') {
    const firstOfLastMonth = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1));
    const lastOfLastMonth = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 0));
    return {
      period_preset: 'last_month',
      period_type: 'monthly',
      period_start: isoDateUtc(firstOfLastMonth),
      period_end: isoDateUtc(lastOfLastMonth),
    };
  }

  if (rawPreset === 'shift') {
    const d = isValidIsoDate(rawStart) ? rawStart : todayStr;
    return { period_preset: 'shift', period_type: 'shift', period_start: d, period_end: d };
  }

  // Fallback: if custom dates supplied directly without preset='custom'
  if (isValidIsoDate(rawStart) && isValidIsoDate(rawEnd)) {
    return {
      period_preset: 'custom',
      period_type: 'custom',
      period_start: rawStart <= rawEnd ? rawStart : rawEnd,
      period_end: rawStart <= rawEnd ? rawEnd : rawStart,
    };
  }

  // Default: this_month / monthly
  const firstOfMonth = `${todayStr.slice(0, 7)}-01`;
  return {
    period_preset: rawPreset === 'monthly' ? 'monthly' : 'this_month',
    period_type: 'monthly',
    period_start: firstOfMonth,
    period_end: todayStr,
  };
}

export function resolveMeetingStandardThreshold(categories: EfficiencyCategoryBand[]): number {
  const sorted = [...categories].sort((a, b) => a.min_pct - b.min_pct);
  const meetingBand = sorted.find(
    (c) =>
      /meeting|standard|good|excellent/i.test(c.label) &&
      !/needs|below|attention|poor/i.test(c.label)
  );
  if (meetingBand) return Number(meetingBand.min_pct);
  return 100;
}

export function deriveEmployeeDataStatus(emp: Phase4EmployeeResult): Phase5EmployeeRankingRow['data_status'] {
  if (emp.calculation_status === 'no_work') return 'No Work';
  if (!emp.has_sufficient_data || emp.calculation_status === 'insufficient_data' || emp.calculation_status === 'incomplete_or_invalid') {
    return 'Insufficient';
  }
  if (emp.has_critical_flags || emp.flag_count > 0) {
    return 'Under Review';
  }
  return 'Reliable';
}

function getIsoWeekStart(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return isoDateUtc(d);
}

function buildTrendBuckets(
  traces: Phase4UnitCalculationTrace[],
  granularity: 'daily' | 'weekly' | 'monthly'
): Phase5TrendBucket[] {
  const buckets = new Map<
    string,
    {
      bucket_key: string;
      label: string;
      completed_units: number;
      completed_cycles: number;
      standard_time_earned_seconds: number;
      actual_productive_seconds: number;
    }
  >();

  for (const tr of traces) {
    if (!tr.included_in_totals) continue;
    const dateKey = String(tr.completed_at || '').slice(0, 10);
    if (!dateKey) continue;
    let key = dateKey;
    let label = dateKey;
    if (granularity === 'weekly') {
      key = getIsoWeekStart(dateKey);
      label = `Week of ${key}`;
    } else if (granularity === 'monthly') {
      key = dateKey.slice(0, 7);
      label = key;
    }
    const b = buckets.get(key) || {
      bucket_key: key,
      label,
      completed_units: 0,
      completed_cycles: 0,
      standard_time_earned_seconds: 0,
      actual_productive_seconds: 0,
    };
    b.completed_units += tr.completed_units;
    b.completed_cycles += 1;
    b.standard_time_earned_seconds += tr.standard_time_earned_seconds;
    b.actual_productive_seconds += tr.actual_productive_seconds;
    buckets.set(key, b);
  }

  return [...buckets.values()]
    .sort((a, b) => a.bucket_key.localeCompare(b.bucket_key))
    .map((b) => ({
      bucket_key: b.bucket_key,
      label: b.label,
      completed_units: round3(b.completed_units),
      completed_cycles: b.completed_cycles,
      standard_time_earned_seconds: round3(b.standard_time_earned_seconds),
      standard_time_earned_minutes: round2(b.standard_time_earned_seconds / 60),
      actual_productive_seconds: round3(b.actual_productive_seconds),
      actual_productive_minutes: round2(b.actual_productive_seconds / 60),
      efficiency_pct:
        b.actual_productive_seconds > 0
          ? round2((b.standard_time_earned_seconds / b.actual_productive_seconds) * 100)
          : null,
    }));
}

function matchesSearchFilter(emp: Phase4EmployeeResult, searchRaw: string): boolean {
  const q = searchRaw.trim().toLowerCase();
  if (!q) return true;
  return (
    emp.employee_name.toLowerCase().includes(q) ||
    emp.emp_id.toLowerCase().includes(q) ||
    String(emp.department_name || '').toLowerCase().includes(q) ||
    String(emp.team_name || '').toLowerCase().includes(q) ||
    String(emp.line_name || '').toLowerCase().includes(q)
  );
}

function matchesCategoryFilter(emp: Phase4EmployeeResult, categoryRaw: string, meetingThreshold: number): boolean {
  const c = categoryRaw.trim().toLowerCase();
  if (!c || c === 'all') return true;
  if (c === 'evaluated' || c === 'reliable') return emp.has_sufficient_data;
  if (c === 'above_standard') return emp.has_sufficient_data && (emp.efficiency_pct ?? 0) > 100;
  if (c === 'meeting_standard') return emp.has_sufficient_data && (emp.efficiency_pct ?? 0) >= meetingThreshold;
  if (c === 'needs_improvement') return emp.has_sufficient_data && (emp.efficiency_pct ?? 0) < meetingThreshold;
  if (c === 'insufficient_data' || c === 'insufficient') {
    return !emp.has_sufficient_data && emp.calculation_status !== 'no_work';
  }
  if (c === 'under_review') return emp.flag_count > 0 || emp.has_critical_flags;
  return emp.performance_category.trim().toLowerCase() === c;
}

export function buildPhase5DashboardData(
  output: Phase4CalculationEngineOutput,
  options: {
    period_preset: Phase5DatePreset;
    category?: string;
    search?: string;
  }
): Phase5DashboardPayload {
  const meetingThreshold = resolveMeetingStandardThreshold(output.policy.efficiency_categories);
  const searchStr = String(options.search || '').trim();
  const categoryStr = String(options.category || 'all').trim();

  const filteredEmployees = output.employees.filter(
    (emp) => matchesSearchFilter(emp, searchStr) && matchesCategoryFilter(emp, categoryStr, meetingThreshold)
  );

  // Summary Cards computed strictly from filtered verified Phase 4 outputs (aggregated seconds)
  const evaluatedEmployees = filteredEmployees.filter((e) => e.has_sufficient_data && e.efficiency_pct !== null);
  const totalStdSeconds = filteredEmployees.reduce((s, e) => s + e.standard_time_earned_seconds, 0);
  const totalProdSeconds = filteredEmployees.reduce((s, e) => s + e.actual_productive_seconds, 0);
  const totalUnits = filteredEmployees.reduce((s, e) => s + e.completed_units, 0);

  const summary: Phase5SummaryCards = {
    employees_evaluated: evaluatedEmployees.length,
    employees_in_scope: filteredEmployees.length,
    insufficient_data_employees: filteredEmployees.filter(
      (e) => !e.has_sufficient_data && e.calculation_status !== 'no_work'
    ).length,
    under_review_employees: filteredEmployees.filter((e) => e.flag_count > 0 || e.has_critical_flags).length,
    average_production_efficiency_pct:
      totalProdSeconds > 0 ? round2((totalStdSeconds / totalProdSeconds) * 100) : null,
    above_standard_count: evaluatedEmployees.filter((e) => (e.efficiency_pct ?? 0) > 100).length,
    meeting_standard_count: evaluatedEmployees.filter((e) => (e.efficiency_pct ?? 0) >= meetingThreshold).length,
    needs_improvement_count: evaluatedEmployees.filter((e) => (e.efficiency_pct ?? 0) < meetingThreshold).length,
    total_completed_work: round3(totalUnits),
    standard_time_earned_seconds: round3(totalStdSeconds),
    standard_time_earned_minutes: round2(totalStdSeconds / 60),
    actual_productive_seconds: round3(totalProdSeconds),
    actual_productive_minutes: round2(totalProdSeconds / 60),
    meeting_standard_threshold_pct: meetingThreshold,
  };

  // Ranking: ONLY evaluated employees (has_sufficient_data && efficiency_pct !== null) receive ranks; ties share equal rank
  const sortedEvaluated = [...evaluatedEmployees].sort((a, b) => {
    const diff = (b.efficiency_pct ?? 0) - (a.efficiency_pct ?? 0);
    if (diff !== 0) return diff;
    const unitDiff = b.completed_units - a.completed_units;
    if (unitDiff !== 0) return unitDiff;
    return a.employee_name.localeCompare(b.employee_name);
  });

  const rankedMap = new Map<number, number>();
  let currentRank = 0;
  let lastEff: number | null = null;
  sortedEvaluated.forEach((emp, idx) => {
    if (lastEff === null || emp.efficiency_pct !== lastEff) {
      currentRank = idx + 1;
      lastEff = emp.efficiency_pct;
    }
    rankedMap.set(emp.employee_id, currentRank);
  });

  const unrankedEmployees = filteredEmployees
    .filter((e) => !rankedMap.has(e.employee_id))
    .sort((a, b) => b.completed_units - a.completed_units || a.employee_name.localeCompare(b.employee_name));

  const toRankingRow = (emp: Phase4EmployeeResult): Phase5EmployeeRankingRow => ({
    rank: rankedMap.get(emp.employee_id) ?? null,
    employee_id: emp.employee_id,
    emp_id: emp.emp_id,
    employee_name: emp.employee_name,
    department_id: emp.department_id,
    department_name: emp.department_name,
    team_name: emp.team_name,
    line_name: emp.line_name,
    shift_names: emp.shift_breakdown.map((s) => s.shift_name).filter(Boolean),
    completed_units: emp.completed_units,
    completed_cycles: emp.completed_cycles,
    incomplete_cycles: emp.incomplete_cycles,
    excluded_events_count: emp.excluded_events_count,
    standard_time_earned_seconds: emp.standard_time_earned_seconds,
    standard_time_earned_minutes: emp.standard_time_earned_minutes,
    actual_productive_seconds: emp.actual_productive_seconds,
    actual_productive_minutes: emp.actual_productive_minutes,
    approved_pause_seconds: emp.approved_pause_seconds,
    unapproved_pause_seconds: emp.unapproved_pause_seconds,
    approved_downtime_seconds: emp.approved_downtime_seconds,
    efficiency_pct: emp.efficiency_pct,
    raw_efficiency_pct: emp.raw_efficiency_pct,
    performance_category: emp.performance_category,
    calculation_status: emp.calculation_status,
    data_status: deriveEmployeeDataStatus(emp),
    has_sufficient_data: emp.has_sufficient_data,
    insufficient_data_reason: emp.insufficient_data_reason,
    flag_count: emp.flag_count,
    has_critical_flags: emp.has_critical_flags,
    operation_mix: emp.operation_breakdown.map((op) => ({
      operation_id: op.operation_id,
      operation_code: op.operation_code,
      operation_name: op.operation_name,
      completed_units: op.completed_units,
      standard_time_earned_minutes: op.standard_time_earned_minutes,
      actual_productive_minutes: op.actual_productive_minutes,
      efficiency_pct: op.efficiency_pct,
    })),
  });

  const ranking: Phase5EmployeeRankingRow[] = [
    ...sortedEvaluated.map(toRankingRow),
    ...unrankedEmployees.map(toRankingRow),
  ];

  const topPerformers = sortedEvaluated.slice(0, 5).map(toRankingRow);
  const needsAttention = [...sortedEvaluated]
    .filter((e) => (e.efficiency_pct ?? 0) < meetingThreshold)
    .sort((a, b) => (a.efficiency_pct ?? 0) - (b.efficiency_pct ?? 0))
    .slice(0, 8)
    .map(toRankingRow);

  // Operation-wise performance dashboard (re-aggregated strictly from filteredEmployees so filters apply everywhere)
  const opBuckets = new Map<
    number,
    {
      operation_id: number;
      operation_code: string;
      operation_name: string;
      departmentNames: Set<string>;
      completed_units: number;
      completed_cycles: number;
      standard_time_earned_seconds: number;
      actual_work_duration_seconds: number;
      approved_pause_seconds: number;
      unapproved_pause_seconds: number;
      approved_downtime_seconds: number;
      actual_productive_seconds: number;
      employees: Phase5OperationDashboardRow['employees'];
    }
  >();

  for (const emp of filteredEmployees) {
    const dataStatus = deriveEmployeeDataStatus(emp);
    for (const op of emp.operation_breakdown) {
      const bucket = opBuckets.get(op.operation_id) || {
        operation_id: op.operation_id,
        operation_code: op.operation_code,
        operation_name: op.operation_name,
        departmentNames: new Set<string>(),
        completed_units: 0,
        completed_cycles: 0,
        standard_time_earned_seconds: 0,
        actual_work_duration_seconds: 0,
        approved_pause_seconds: 0,
        unapproved_pause_seconds: 0,
        approved_downtime_seconds: 0,
        actual_productive_seconds: 0,
        employees: [],
      };
      if (emp.department_name) bucket.departmentNames.add(emp.department_name);
      bucket.completed_units += op.completed_units;
      bucket.completed_cycles += op.completed_cycles;
      bucket.standard_time_earned_seconds += op.standard_time_earned_seconds;
      bucket.actual_work_duration_seconds += op.actual_work_duration_seconds;
      bucket.approved_pause_seconds += op.approved_pause_seconds;
      bucket.unapproved_pause_seconds += op.unapproved_pause_seconds;
      bucket.approved_downtime_seconds += op.approved_downtime_seconds;
      bucket.actual_productive_seconds += op.actual_productive_seconds;
      bucket.employees.push({
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        department_name: emp.department_name,
        completed_units: op.completed_units,
        completed_cycles: op.completed_cycles,
        standard_time_earned_seconds: op.standard_time_earned_seconds,
        standard_time_earned_minutes: op.standard_time_earned_minutes,
        actual_productive_seconds: op.actual_productive_seconds,
        actual_productive_minutes: op.actual_productive_minutes,
        efficiency_pct: op.efficiency_pct,
        data_status: dataStatus,
      });
      opBuckets.set(op.operation_id, bucket);
    }
  }

  const operations: Phase5OperationDashboardRow[] = [...opBuckets.values()]
    .map((b) => {
      const eff =
        b.actual_productive_seconds > 0
          ? round2((b.standard_time_earned_seconds / b.actual_productive_seconds) * 100)
          : null;
      return {
        operation_id: b.operation_id,
        operation_code: b.operation_code,
        operation_name: b.operation_name,
        employee_count: b.employees.length,
        department_names: Array.from(b.departmentNames).sort(),
        completed_units: round3(b.completed_units),
        completed_cycles: b.completed_cycles,
        effective_unit_standard_time_seconds:
          b.completed_units > 0 ? round3(b.standard_time_earned_seconds / b.completed_units) : 0,
        standard_time_earned_seconds: round3(b.standard_time_earned_seconds),
        standard_time_earned_minutes: round2(b.standard_time_earned_seconds / 60),
        actual_work_duration_seconds: round3(b.actual_work_duration_seconds),
        approved_pause_seconds: round3(b.approved_pause_seconds),
        unapproved_pause_seconds: round3(b.unapproved_pause_seconds),
        approved_downtime_seconds: round3(b.approved_downtime_seconds),
        actual_productive_seconds: round3(b.actual_productive_seconds),
        actual_productive_minutes: round2(b.actual_productive_seconds / 60),
        efficiency_pct: eff,
        taking_longer_than_standard: eff !== null && eff < 100,
        employees: [...b.employees].sort((x, y) => (y.efficiency_pct ?? -1) - (x.efficiency_pct ?? -1)),
      };
    })
    .sort((a, b) => a.operation_code.localeCompare(b.operation_code));

  // Department summary aggregated from filteredEmployees using summed seconds
  const deptMap = new Map<
    string,
    {
      department_id: number | null;
      department_name: string;
      employee_count: number;
      evaluated_employee_count: number;
      completed_units: number;
      completed_cycles: number;
      standard_time_earned_seconds: number;
      actual_productive_seconds: number;
    }
  >();
  for (const emp of filteredEmployees) {
    const key = `${emp.department_id ?? 'none'}::${emp.department_name || 'Unassigned Department'}`;
    const d = deptMap.get(key) || {
      department_id: emp.department_id,
      department_name: emp.department_name || 'Unassigned Department',
      employee_count: 0,
      evaluated_employee_count: 0,
      completed_units: 0,
      completed_cycles: 0,
      standard_time_earned_seconds: 0,
      actual_productive_seconds: 0,
    };
    d.employee_count += 1;
    if (emp.has_sufficient_data) d.evaluated_employee_count += 1;
    d.completed_units += emp.completed_units;
    d.completed_cycles += emp.completed_cycles;
    d.standard_time_earned_seconds += emp.standard_time_earned_seconds;
    d.actual_productive_seconds += emp.actual_productive_seconds;
    deptMap.set(key, d);
  }
  const departments: Phase4DepartmentSummary[] = [...deptMap.values()]
    .map((d) => {
      const eff =
        d.actual_productive_seconds > 0
          ? round2((d.standard_time_earned_seconds / d.actual_productive_seconds) * 100)
          : null;
      const meetsMin = d.evaluated_employee_count > 0 && eff !== null;
      return {
        department_id: d.department_id,
        department_name: d.department_name,
        employee_count: d.employee_count,
        evaluated_employee_count: d.evaluated_employee_count,
        completed_units: round3(d.completed_units),
        completed_cycles: d.completed_cycles,
        standard_time_earned_seconds: round3(d.standard_time_earned_seconds),
        standard_time_earned_minutes: round2(d.standard_time_earned_seconds / 60),
        actual_productive_seconds: round3(d.actual_productive_seconds),
        actual_productive_minutes: round2(d.actual_productive_seconds / 60),
        efficiency_pct: meetsMin ? eff : null,
        performance_category: meetsMin
          ? output.policy.efficiency_categories.find(
              (b) => (eff ?? 0) >= b.min_pct && (b.max_pct === null || (eff ?? 0) <= b.max_pct)
            )?.label || 'Meeting Standard'
          : INSUFFICIENT_DATA_LABEL,
      };
    })
    .sort((a, b) => a.department_name.localeCompare(b.department_name));

  // Trends computed strictly by summing seconds inside each time bucket
  const allFilteredTraces = filteredEmployees.flatMap((e) => e.unit_traces);
  const dailyTrends = buildTrendBuckets(allFilteredTraces, 'daily');
  const weeklyTrends = buildTrendBuckets(allFilteredTraces, 'weekly');
  const monthlyTrends = buildTrendBuckets(allFilteredTraces, 'monthly');

  const byEmployeeTrends = sortedEvaluated.slice(0, 12).map((emp) => ({
    employee_id: emp.employee_id,
    emp_id: emp.emp_id,
    employee_name: emp.employee_name,
    efficiency_pct: emp.efficiency_pct,
    completed_units: emp.completed_units,
    daily: buildTrendBuckets(emp.unit_traces, 'daily'),
  }));

  const byOperationTrends = operations.map((op) => {
    const opTraces = allFilteredTraces.filter((t) => t.operation_id === op.operation_id);
    return {
      operation_id: op.operation_id,
      operation_code: op.operation_code,
      operation_name: op.operation_name,
      efficiency_pct: op.efficiency_pct,
      completed_units: op.completed_units,
      daily: buildTrendBuckets(opTraces, 'daily'),
    };
  });

  // Actionable Alerts strictly derived from actual Phase 4 records (never fabricated)
  const alerts: Phase5AlertItem[] = [];
  const filteredEmployeeIdSet = new Set(filteredEmployees.map((e) => e.employee_id));
  const filteredFlags = output.flags.filter((f) => f.employee_id === null || filteredEmployeeIdSet.has(f.employee_id));
  const filteredIncomplete = output.incomplete_or_excluded_records.filter(
    (r) => r.employee_id === null || filteredEmployeeIdSet.has(r.employee_id)
  );

  for (const emp of filteredEmployees) {
    if (emp.has_sufficient_data && emp.efficiency_pct !== null && emp.efficiency_pct < meetingThreshold) {
      alerts.push({
        id: `below-${emp.employee_id}`,
        severity: emp.efficiency_pct < 90 ? 'critical' : 'warning',
        alert_type: 'below_threshold',
        title: `${emp.employee_name} below approved threshold`,
        message: `${emp.employee_name} (${emp.emp_id}) recorded ${emp.efficiency_pct}% efficiency (${emp.performance_category}) across ${emp.completed_units} completed units.`,
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        operation_id: null,
        operation_name: null,
        department_id: emp.department_id,
        department_name: emp.department_name,
      });
    }

    if (!emp.has_sufficient_data && emp.calculation_status === 'insufficient_data') {
      alerts.push({
        id: `insuff-${emp.employee_id}`,
        severity: 'info',
        alert_type: 'insufficient_data',
        title: `Insufficient work for ${emp.employee_name}`,
        message: `${emp.employee_name} (${emp.emp_id}) has ${emp.completed_units} completed units and does not yet meet minimum evaluation data rules.`,
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        operation_id: null,
        operation_name: null,
        department_id: emp.department_id,
        department_name: emp.department_name,
      });
    }

    if (emp.incomplete_cycles > 0) {
      alerts.push({
        id: `incomplete-${emp.employee_id}`,
        severity: 'warning',
        alert_type: 'incomplete_timing',
        title: `Incomplete timing records for ${emp.employee_name}`,
        message: `${emp.incomplete_cycles} incomplete or missing work cycle timing record(s) excluded from evaluation.`,
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        operation_id: null,
        operation_name: null,
        department_id: emp.department_id,
        department_name: emp.department_name,
      });
    }

    const fastFlag = emp.flags.find(
      (f) => f.flag_code === 'UNUSUALLY_FAST_CYCLE' || f.flag_code === 'REPEATED_FAST_CYCLES'
    );
    if (fastFlag) {
      alerts.push({
        id: `fast-${emp.employee_id}`,
        severity: fastFlag.severity,
        alert_type: 'fast_cycle_review',
        title: `Unusually fast cycles detected for ${emp.employee_name}`,
        message: fastFlag.description,
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        operation_id: fastFlag.operation_id,
        operation_name: null,
        department_id: emp.department_id,
        department_name: emp.department_name,
      });
    }

    const hwRejFlag = emp.flags.find((f) => f.flag_code === 'REPEATED_HARDWARE_EXCEPTIONS');
    if (hwRejFlag) {
      alerts.push({
        id: `hw-${emp.employee_id}`,
        severity: 'warning',
        alert_type: 'hardware_rejections',
        title: `Repeated rejected button events (${emp.emp_id})`,
        message: hwRejFlag.description,
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        operation_id: null,
        operation_name: null,
        department_id: emp.department_id,
        department_name: emp.department_name,
      });
    }

    if (emp.unapproved_pause_seconds > 0) {
      alerts.push({
        id: `pause-${emp.employee_id}`,
        severity: 'info',
        alert_type: 'unapproved_pause',
        title: `Unapproved pause awaiting review (${emp.emp_id})`,
        message: `${Math.round(emp.unapproved_pause_seconds)}s of unapproved pause time kept inside productive time until supervisor review.`,
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        employee_name: emp.employee_name,
        operation_id: null,
        operation_name: null,
        department_id: emp.department_id,
        department_name: emp.department_name,
      });
    }
  }

  for (const op of operations) {
    if (op.efficiency_pct !== null && op.efficiency_pct < 100 && op.completed_units > 0) {
      alerts.push({
        id: `slow-op-${op.operation_id}`,
        severity: op.efficiency_pct < 90 ? 'warning' : 'info',
        alert_type: 'slow_operation',
        title: `Operation ${op.operation_code} (${op.operation_name}) slower than standard`,
        message: `Actual average efficiency is ${op.efficiency_pct}% (${op.actual_productive_minutes}m actual vs ${op.standard_time_earned_minutes}m standard across ${op.completed_units} units).`,
        employee_id: null,
        emp_id: null,
        employee_name: null,
        operation_id: op.operation_id,
        operation_name: op.operation_name,
        department_id: null,
        department_name: op.department_names[0] || null,
      });
    }
  }

  for (const dept of departments) {
    if (dept.efficiency_pct !== null && dept.efficiency_pct < 100) {
      alerts.push({
        id: `dept-${dept.department_id ?? dept.department_name}`,
        severity: dept.efficiency_pct < 90 ? 'warning' : 'info',
        alert_type: 'department_efficiency_drop',
        title: `${dept.department_name} department below 100% standard`,
        message: `${dept.department_name} aggregated efficiency is ${dept.efficiency_pct}% (${dept.standard_time_earned_minutes}m std / ${dept.actual_productive_minutes}m actual).`,
        employee_id: null,
        emp_id: null,
        employee_name: null,
        operation_id: null,
        operation_name: null,
        department_id: dept.department_id,
        department_name: dept.department_name,
      });
    }
  }

  const severityRank: Record<Phase5AlertItem['severity'], number> = { critical: 0, warning: 1, info: 2 };
  alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  return {
    title: 'Employee Performance',
    description: 'Monitor production efficiency, compare employee performance and identify improvement opportunities.',
    period_preset: options.period_preset,
    period_type: output.period_type,
    period_start: output.period_start,
    period_end: output.period_end,
    generated_at: output.generated_at,
    policy: output.policy,
    summary,
    ranking,
    top_performers: topPerformers,
    needs_attention: needsAttention,
    operations,
    departments,
    trends: {
      daily: dailyTrends,
      weekly: weeklyTrends,
      monthly: monthlyTrends,
      by_employee: byEmployeeTrends,
      by_operation: byOperationTrends,
    },
    alerts,
    flags: filteredFlags,
    incomplete_or_excluded_records: filteredIncomplete,
  };
}

export async function loadEmployeeWorkHistoryForDetail(
  db: { query: DbClientLike['query'] },
  params: {
    employeeId: number;
    traces: Phase4UnitCalculationTrace[];
  }
) {
  const cycleIds = Array.from(new Set(params.traces.map((t) => t.work_cycle_id).filter((x): x is number => Number.isInteger(x))));
  const assignmentIds = Array.from(
    new Set(params.traces.map((t) => t.assignment_id).filter((x): x is number => Number.isInteger(x)))
  );

  const [cycRes, asgRes] = await Promise.all([
    cycleIds.length > 0
      ? db
          .query(
            `SELECT id, session_code, status, pause_history, excluded_pause_seconds, completed_qty
             FROM task_time_sessions
             WHERE id = ANY($1::bigint[]) AND employee_id = $2`,
            [cycleIds, params.employeeId]
          )
          .catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    assignmentIds.length > 0
      ? db
          .query(
            `SELECT a.id, a.assignment_code, a.workstation, a.assignment_date, a.status, COALESCE(ms.name, a.shift_name) AS shift_name
             FROM employee_operation_assignments a
             LEFT JOIN manufacturing_shifts ms ON ms.id = a.shift_id
             WHERE a.id = ANY($1::bigint[]) AND a.employee_id = $2`,
            [assignmentIds, params.employeeId]
          )
          .catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ]);

  const cycleById = new Map<number, any>();
  for (const r of cycRes.rows || []) cycleById.set(Number(r.id), r);

  const asgById = new Map<number, any>();
  for (const r of asgRes.rows || []) asgById.set(Number(r.id), r);

  return params.traces.map((t) => {
    const cyc = t.work_cycle_id ? cycleById.get(t.work_cycle_id) : null;
    const asg = t.assignment_id ? asgById.get(t.assignment_id) : null;
    let pauseIntervals: any[] = [];
    if (cyc?.pause_history) {
      if (Array.isArray(cyc.pause_history)) pauseIntervals = cyc.pause_history;
      else if (typeof cyc.pause_history === 'string') {
        try {
          pauseIntervals = JSON.parse(cyc.pause_history);
        } catch {
          pauseIntervals = [];
        }
      }
    }
    return {
      hardware_event_id: t.hardware_event_id,
      event_uid: t.event_uid,
      work_cycle_id: t.work_cycle_id,
      session_code: cyc?.session_code || null,
      assignment_id: t.assignment_id,
      assignment_code: asg?.assignment_code || null,
      workstation: asg?.workstation || null,
      shift_name: t.shift_name || asg?.shift_name || null,
      operation_id: t.operation_id,
      operation_code: t.operation_code,
      operation_name: t.operation_name,
      completed_units: t.completed_units,
      started_at: t.started_at,
      completed_at: t.completed_at,
      raw_work_duration_seconds: t.raw_work_duration_seconds,
      approved_pause_seconds: t.approved_pause_seconds,
      unapproved_pause_seconds: t.unapproved_pause_seconds,
      approved_downtime_seconds: t.approved_downtime_seconds,
      actual_productive_seconds: t.actual_productive_seconds,
      unit_standard_time_seconds: t.unit_standard_time_seconds,
      standard_time_earned_seconds: t.standard_time_earned_seconds,
      standard_time_version_id: t.standard_time_version_id,
      standard_time_source: t.standard_time_source,
      unit_efficiency_pct: t.unit_efficiency_pct,
      pause_history: pauseIntervals,
      completed_work_status: cyc?.status || (t.included_in_totals ? 'completed' : 'excluded'),
      included_in_totals: t.included_in_totals,
      exclusion_reason: t.exclusion_reason,
      flag_codes: t.flag_codes,
    };
  });
}

export function buildPhase5EmployeeComparison(
  output: Phase4CalculationEngineOutput,
  employeeIds: number[]
) {
  const empMap = new Map<number, Phase4EmployeeResult>();
  for (const e of output.employees) empMap.set(e.employee_id, e);

  const selected = employeeIds
    .map((id) => empMap.get(id))
    .filter((x): x is Phase4EmployeeResult => Boolean(x));

  const operationSets = selected.map(
    (e) =>
      new Set(
        e.operation_breakdown.map((o) => `${o.operation_code}:${o.operation_name}`).sort()
      )
  );
  const shiftSets = selected.map((e) => new Set(e.shift_breakdown.map((s) => s.shift_name)));

  let operationMixDiffers = false;
  if (operationSets.length >= 2) {
    const firstKey = Array.from(operationSets[0]).join('|');
    operationMixDiffers = operationSets.some((s) => Array.from(s).join('|') !== firstKey);
  }

  let shiftsDiffer = false;
  if (shiftSets.length >= 2) {
    const firstShift = Array.from(shiftSets[0]).join('|');
    shiftsDiffer = shiftSets.some((s) => Array.from(s).join('|') !== firstShift);
  }

  const unitCounts = selected.map((s) => s.completed_units);
  const maxUnits = unitCounts.length > 0 ? Math.max(...unitCounts) : 0;
  const minUnits = unitCounts.length > 0 ? Math.min(...unitCounts) : 0;
  const workloadDiffersSignificantly = maxUnits > 0 && minUnits >= 0 && maxUnits >= Math.max(minUnits * 2, minUnits + 5);

  return {
    period_type: output.period_type,
    period_start: output.period_start,
    period_end: output.period_end,
    efficiency_formula: 'Total Standard Time Earned Seconds / Total Actual Productive Seconds * 100',
    comparison_notes: {
      operation_mix_differs: operationMixDiffers,
      shifts_differ: shiftsDiffer,
      workload_differs_significantly: workloadDiffersSignificantly,
      fairness_notice:
        'Employees performing different operations are normalized using each operation’s approved Phase 1 standard time.',
      scope_disclaimer:
        'This comparison reflects time-based production efficiency only and is not a measure of product quality inspection.',
    },
    employees: selected.map((emp) => ({
      employee_id: emp.employee_id,
      emp_id: emp.emp_id,
      employee_name: emp.employee_name,
      department_name: emp.department_name,
      team_name: emp.team_name,
      line_name: emp.line_name,
      shifts: emp.shift_breakdown.map((s) => s.shift_name),
      completed_units: emp.completed_units,
      completed_cycles: emp.completed_cycles,
      standard_time_earned_seconds: emp.standard_time_earned_seconds,
      standard_time_earned_minutes: emp.standard_time_earned_minutes,
      actual_productive_seconds: emp.actual_productive_seconds,
      actual_productive_minutes: emp.actual_productive_minutes,
      efficiency_pct: emp.efficiency_pct,
      performance_category: emp.performance_category,
      data_status: deriveEmployeeDataStatus(emp),
      has_sufficient_data: emp.has_sufficient_data,
      operation_mix: emp.operation_breakdown,
    })),
  };
}
