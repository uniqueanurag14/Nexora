/**
 * NEXORA ERP — Phase 4: Central Employee Performance Calculation Engine
 *
 * Architectural Guarantees:
 * - Single authoritative backend calculation engine shared across reports, recalculations,
 *   snapshots, and audits. Frontend never duplicates or overrides these formulas.
 * - Uses seconds internally for all standard time earned, work duration, pause exclusions,
 *   and approved downtime deductions without premature intermediate rounding.
 * - Efficiency (%) = (Total Standard Time Earned Seconds / Total Actual Productive Seconds) * 100.
 *   Never capped at 100% (above-standard speed > 100% remains visible).
 * - Multi-operation and department aggregations strictly use:
 *   SUM(standard_time_earned_seconds) / SUM(actual_productive_seconds) * 100
 *   (never an unweighted average of percentages).
 * - Preserves historical operation standard times per work record / version / effective window.
 * - Excludes unapproved pauses unless explicitly permitted by configured policy rules.
 * - Flags incomplete cycles, invalid timestamps, outliers, and hardware exceptions for review
 *   without altering original immutable production timestamps.
 */

import crypto from 'crypto';
import type { DbClientLike } from '../db';
import { parsePauseHistory, type PauseIntervalEntry } from './hardwareWorkCompletionService';
import { round2 } from './manufacturingEngine';

export type CalculationPeriodType = 'daily' | 'weekly' | 'monthly' | 'shift' | 'custom';

export interface EfficiencyCategoryBand {
  label: string;
  min_pct: number;
  max_pct: number | null;
  color: 'emerald' | 'sky' | 'indigo' | 'amber' | 'rose' | 'slate';
}

export interface Phase4CalculationPolicy {
  policy_id: number | null;
  policy_name: string;
  version_number: number;
  min_completed_units: number;
  min_productive_minutes: number;
  min_completed_cycles: number;
  only_exclude_approved_pauses: boolean;
  approved_pause_categories: string[];
  efficiency_categories: EfficiencyCategoryBand[];
  fast_cycle_threshold_ratio: number;
  slow_cycle_threshold_ratio: number;
  repeated_fast_cycle_count: number;
}

export const DEFAULT_PHASE4_CATEGORIES: EfficiencyCategoryBand[] = [
  { label: 'Excellent', min_pct: 120, max_pct: null, color: 'emerald' },
  { label: 'Very Good', min_pct: 110, max_pct: 119.99, color: 'sky' },
  { label: 'Meeting Standard', min_pct: 100, max_pct: 109.99, color: 'indigo' },
  { label: 'Needs Improvement', min_pct: 90, max_pct: 99.99, color: 'amber' },
  { label: 'Attention Required', min_pct: 0, max_pct: 89.99, color: 'rose' },
];

export const DEFAULT_PHASE4_POLICY: Phase4CalculationPolicy = {
  policy_id: null,
  policy_name: 'Default Phase 4 Calculation Policy',
  version_number: 1,
  min_completed_units: 1,
  min_productive_minutes: 0,
  min_completed_cycles: 1,
  only_exclude_approved_pauses: true,
  approved_pause_categories: [
    'approved_break',
    'machine_breakdown',
    'material_changeover',
    'supervisor_approved',
  ],
  efficiency_categories: DEFAULT_PHASE4_CATEGORIES,
  fast_cycle_threshold_ratio: 0.35,
  slow_cycle_threshold_ratio: 3.0,
  repeated_fast_cycle_count: 3,
};

export const INSUFFICIENT_DATA_LABEL = 'Insufficient Data – Awaiting More Completed Work';

export interface Phase4SourceEmployee {
  employee_id: number;
  emp_id: string;
  employee_name: string;
  department_id: number | null;
  department_name: string | null;
  team_name: string | null;
  line_name: string | null;
  hardware_id: string | null;
  is_active: boolean;
  status: string;
}

export interface Phase4SourceOperation {
  id: number;
  operation_code: string;
  name: string;
  standard_time_seconds: number;
  standard_time_minutes: number;
  effective_from: string | null;
  status: string;
}

export interface Phase4SourceStandardHistory {
  id: number;
  operation_id: number;
  product_id: number | null;
  version_number: number;
  standard_time_seconds: number;
  standard_time_minutes: number;
  effective_from: string;
  effective_to: string | null;
}

export interface Phase4SourceAssignment {
  id: number;
  assignment_code: string;
  employee_id: number;
  operation_id: number;
  product_id: number | null;
  standard_time_version_id: number | null;
  assignment_date: string | null;
  shift_id: number | null;
  shift_name: string | null;
  workstation: string | null;
  status: string;
  start_at: string;
  end_at: string | null;
}

export interface Phase4SourceCycle {
  id: number;
  session_code: string;
  employee_id: number;
  assignment_id: number | null;
  operation_id: number;
  product_id: number | null;
  status: 'running' | 'paused' | 'completed' | 'cancelled' | string;
  started_at: string | null;
  paused_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  completed_qty: number;
  excluded_pause_seconds: number;
  actual_productive_seconds: number | null;
  pause_history: PauseIntervalEntry[] | string | null;
  completion_event_id: number | null;
}

export interface Phase4SourceHardwareEvent {
  id: number;
  event_uid: string;
  hardware_id: string;
  employee_id: number | null;
  emp_id: string | null;
  department_id: number | null;
  product_id: number | null;
  operation_id: number | null;
  assignment_id: number | null;
  work_cycle_id: number | null;
  shift_id: number | null;
  quantity: number;
  standard_time_snapshot_minutes: number | null;
  event_timestamp: string;
  cycle_started_at: string | null;
  cycle_completed_at: string | null;
  excluded_pause_seconds: number | null;
  actual_duration_seconds: number | null;
  processing_status: string;
  is_test_event: boolean;
  exception_reason: string | null;
}

export interface Phase4SourceDowntimeLog {
  id: number;
  downtime_code: string;
  employee_id: number | null;
  department_id: number | null;
  operation_id: number | null;
  downtime_type: string;
  start_at: string;
  end_at: string;
  is_approved: boolean;
  reason: string;
}

export interface Phase4CalculationFlagInput {
  employee_id: number | null;
  emp_id: string | null;
  operation_id: number | null;
  assignment_id: number | null;
  work_cycle_id: number | null;
  hardware_event_id: number | null;
  flag_code: string;
  severity: 'warning' | 'critical';
  flag_category: 'timing' | 'pause' | 'hardware' | 'mapping' | 'outlier' | 'incomplete';
  description: string;
  details: Record<string, any>;
}

export interface Phase4UnitCalculationTrace {
  hardware_event_id: number;
  event_uid: string;
  work_cycle_id: number | null;
  assignment_id: number | null;
  operation_id: number;
  operation_code: string;
  operation_name: string;
  shift_id: number | null;
  shift_name: string | null;
  completed_units: number;
  unit_standard_time_seconds: number;
  standard_time_version_id: number | null;
  standard_time_source: string;
  standard_time_earned_seconds: number;
  started_at: string;
  completed_at: string;
  raw_work_duration_seconds: number;
  approved_pause_seconds: number;
  unapproved_pause_seconds: number;
  approved_downtime_seconds: number;
  actual_productive_seconds: number;
  unit_efficiency_pct: number | null;
  included_in_totals: boolean;
  exclusion_reason: string | null;
  flag_codes: string[];
}

export interface Phase4OperationBreakdown {
  operation_id: number;
  operation_code: string;
  operation_name: string;
  completed_units: number;
  completed_cycles: number;
  effective_unit_standard_time_seconds: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_work_duration_seconds: number;
  approved_pause_seconds: number;
  unapproved_pause_seconds: number;
  approved_downtime_seconds: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
}

export interface Phase4EmployeeResult {
  employee_id: number;
  emp_id: string;
  employee_name: string;
  department_id: number | null;
  department_name: string | null;
  team_name: string | null;
  line_name: string | null;
  hardware_id: string | null;
  employee_status: string;
  completed_units: number;
  completed_cycles: number;
  incomplete_cycles: number;
  excluded_events_count: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_work_duration_seconds: number;
  approved_pause_seconds: number;
  unapproved_pause_seconds: number;
  approved_downtime_seconds: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
  raw_efficiency_pct: number | null;
  has_sufficient_data: boolean;
  insufficient_data_reason: string;
  performance_category: string;
  calculation_status: 'calculated' | 'insufficient_data' | 'incomplete_or_invalid' | 'no_work';
  operation_breakdown: Phase4OperationBreakdown[];
  shift_breakdown: Array<{
    shift_id: number | null;
    shift_name: string;
    completed_units: number;
    standard_time_earned_seconds: number;
    actual_productive_seconds: number;
    efficiency_pct: number | null;
  }>;
  unit_traces: Phase4UnitCalculationTrace[];
  flag_count: number;
  has_critical_flags: boolean;
  flags: Phase4CalculationFlagInput[];
}

export interface Phase4DepartmentSummary {
  department_id: number | null;
  department_name: string;
  employee_count: number;
  evaluated_employee_count: number;
  completed_units: number;
  completed_cycles: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
  performance_category: string;
}

export interface Phase4GlobalOperationSummary extends Phase4OperationBreakdown {
  employee_count: number;
}

export interface Phase4CalculationEngineOutput {
  period_type: CalculationPeriodType;
  period_start: string;
  period_end: string;
  generated_at: string;
  policy: Phase4CalculationPolicy;
  totals: {
    employees_in_scope: number;
    evaluated_employees: number;
    insufficient_data_employees: number;
    no_work_employees: number;
    completed_units: number;
    completed_cycles: number;
    incomplete_cycles: number;
    excluded_events_count: number;
    standard_time_earned_seconds: number;
    standard_time_earned_minutes: number;
    actual_work_duration_seconds: number;
    approved_pause_seconds: number;
    unapproved_pause_seconds: number;
    approved_downtime_seconds: number;
    actual_productive_seconds: number;
    actual_productive_minutes: number;
    overall_efficiency_pct: number | null;
    total_flags: number;
    critical_flags: number;
  };
  employees: Phase4EmployeeResult[];
  operation_summary: Phase4GlobalOperationSummary[];
  department_summary: Phase4DepartmentSummary[];
  flags: Phase4CalculationFlagInput[];
  incomplete_or_excluded_records: Array<{
    record_type: 'work_cycle' | 'hardware_event';
    record_id: number;
    employee_id: number | null;
    emp_id: string | null;
    operation_id: number | null;
    status: string;
    reason: string;
    timestamp: string | null;
  }>;
}

const VALID_HARDWARE_STATUSES = new Set(['accepted', 'resolved_accepted']);

function round3(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

function normalizeEfficiencyBands(raw: any): EfficiencyCategoryBand[] {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = null;
    }
  }
  if (!Array.isArray(list) || list.length === 0) return DEFAULT_PHASE4_CATEGORIES;
  const cleaned: EfficiencyCategoryBand[] = [];
  for (const item of list) {
    if (!item || typeof item.label !== 'string' || !item.label.trim()) continue;
    const minPct = Number(item.min_pct);
    if (!Number.isFinite(minPct)) continue;
    const maxPct = item.max_pct === null || item.max_pct === undefined || item.max_pct === '' ? null : Number(item.max_pct);
    cleaned.push({
      label: item.label.trim(),
      min_pct: minPct,
      max_pct: maxPct !== null && Number.isFinite(maxPct) ? maxPct : null,
      color: (['emerald', 'sky', 'indigo', 'amber', 'rose', 'slate'].includes(String(item.color))
        ? String(item.color)
        : 'slate') as EfficiencyCategoryBand['color'],
    });
  }
  if (cleaned.length === 0) return DEFAULT_PHASE4_CATEGORIES;
  return cleaned.sort((a, b) => b.min_pct - a.min_pct);
}

function normalizeApprovedPauseCategories(raw: any): string[] {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = null;
    }
  }
  if (!Array.isArray(list)) return [...DEFAULT_PHASE4_POLICY.approved_pause_categories];
  return list.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
}

export function normalizePhase4Policy(raw?: Partial<Phase4CalculationPolicy> | Record<string, any> | null): Phase4CalculationPolicy {
  if (!raw) return { ...DEFAULT_PHASE4_POLICY };
  const row = raw as Record<string, any>;
  return {
    policy_id: row.policy_id != null ? Number(row.policy_id) : row.id != null ? Number(row.id) : null,
    policy_name: String(raw.policy_name || DEFAULT_PHASE4_POLICY.policy_name),
    version_number: Math.max(1, Number(raw.version_number || 1)),
    min_completed_units: Math.max(0, Math.floor(Number(raw.min_completed_units ?? DEFAULT_PHASE4_POLICY.min_completed_units))),
    min_productive_minutes: Math.max(0, Number(raw.min_productive_minutes ?? DEFAULT_PHASE4_POLICY.min_productive_minutes)),
    min_completed_cycles: Math.max(0, Math.floor(Number(raw.min_completed_cycles ?? DEFAULT_PHASE4_POLICY.min_completed_cycles))),
    only_exclude_approved_pauses:
      raw.only_exclude_approved_pauses === undefined ? DEFAULT_PHASE4_POLICY.only_exclude_approved_pauses : Boolean(raw.only_exclude_approved_pauses),
    approved_pause_categories:
      raw.approved_pause_categories !== undefined
        ? normalizeApprovedPauseCategories(raw.approved_pause_categories)
        : [...DEFAULT_PHASE4_POLICY.approved_pause_categories],
    efficiency_categories:
      raw.efficiency_categories !== undefined
        ? normalizeEfficiencyBands(raw.efficiency_categories)
        : DEFAULT_PHASE4_CATEGORIES,
    fast_cycle_threshold_ratio: Math.max(
      0.05,
      Math.min(0.95, Number(raw.fast_cycle_threshold_ratio ?? DEFAULT_PHASE4_POLICY.fast_cycle_threshold_ratio))
    ),
    slow_cycle_threshold_ratio: Math.max(
      1.2,
      Math.min(20, Number(raw.slow_cycle_threshold_ratio ?? DEFAULT_PHASE4_POLICY.slow_cycle_threshold_ratio))
    ),
    repeated_fast_cycle_count: Math.max(
      2,
      Math.min(25, Math.floor(Number(raw.repeated_fast_cycle_count ?? DEFAULT_PHASE4_POLICY.repeated_fast_cycle_count)))
    ),
  };
}

/**
 * Classifies an efficiency percentage using configurable performance categories.
 * Stored and returned strictly separate from the numerical percentage.
 */
export function classifyEfficiencyCategory(
  efficiencyPct: number | null,
  categories: EfficiencyCategoryBand[] = DEFAULT_PHASE4_CATEGORIES
): string {
  if (efficiencyPct === null || !Number.isFinite(efficiencyPct)) {
    return INSUFFICIENT_DATA_LABEL;
  }
  const bands = normalizeEfficiencyBands(categories);
  for (const band of bands) {
    const meetsMin = efficiencyPct >= band.min_pct;
    const meetsMax = band.max_pct === null || efficiencyPct <= band.max_pct;
    if (meetsMin && meetsMax) {
      return band.label;
    }
  }
  // Fallback boundary matching if gaps exist in custom config
  const highest = bands[0];
  if (highest && efficiencyPct >= highest.min_pct) return highest.label;
  const lowest = bands[bands.length - 1];
  return lowest ? lowest.label : 'Evaluated';
}

/**
 * Resolves the exact applicable standard time in SECONDS for a completed unit at its completion timestamp.
 * Preserves historical standard times and prevents future operation updates from altering historical performance.
 */
export function resolveHistoricalStandardTimeSeconds(params: {
  eventTimestampIso: string;
  eventSnapshotMinutes: number | null | undefined;
  operationId: number;
  productId: number | null;
  assignmentStdVersionId: number | null;
  operationsMap: Map<number, Phase4SourceOperation>;
  standardHistory: Phase4SourceStandardHistory[];
}): {
  standardTimeSeconds: number;
  versionId: number | null;
  source: 'event_snapshot' | 'assignment_version' | 'effective_history' | 'operation_master' | 'missing';
  missingHistoryWarning: boolean;
} {
  // 1. Immutable snapshot saved directly on hardware event record at execution time
  const snapMin = params.eventSnapshotMinutes != null ? Number(params.eventSnapshotMinutes) : 0;
  if (Number.isFinite(snapMin) && snapMin > 0) {
    return {
      standardTimeSeconds: snapMin * 60,
      versionId: params.assignmentStdVersionId || null,
      source: 'event_snapshot',
      missingHistoryWarning: false,
    };
  }

  // 2. Explicit standard time version frozen on employee assignment
  if (params.assignmentStdVersionId) {
    const histRow = params.standardHistory.find((h) => h.id === params.assignmentStdVersionId);
    if (histRow && histRow.standard_time_seconds > 0) {
      return {
        standardTimeSeconds: histRow.standard_time_seconds,
        versionId: histRow.id,
        source: 'assignment_version',
        missingHistoryWarning: false,
      };
    }
  }

  // 3. Effective-dated historical version covering event timestamp
  const evMs = new Date(params.eventTimestampIso).getTime();
  if (!Number.isNaN(evMs)) {
    const matching = params.standardHistory
      .filter((h) => {
        if (h.operation_id !== params.operationId) return false;
        if (h.product_id !== null && params.productId !== null && h.product_id !== params.productId) {
          return false;
        }
        if (h.product_id !== null && params.productId === null) {
          return false;
        }
        const effFromMs = new Date(h.effective_from).getTime();
        const effToMs = h.effective_to ? new Date(h.effective_to).getTime() : null;
        if (Number.isNaN(effFromMs) || effFromMs > evMs) return false;
        if (effToMs !== null && !Number.isNaN(effToMs) && evMs >= effToMs) return false;
        return true;
      })
      .sort((a, b) => {
        const prodMatchA = a.product_id !== null && a.product_id === params.productId ? 1 : 0;
        const prodMatchB = b.product_id !== null && b.product_id === params.productId ? 1 : 0;
        if (prodMatchB !== prodMatchA) return prodMatchB - prodMatchA;
        return new Date(b.effective_from).getTime() - new Date(a.effective_from).getTime() || b.id - a.id;
      });

    if (matching.length > 0 && matching[0].standard_time_seconds > 0) {
      return {
        standardTimeSeconds: matching[0].standard_time_seconds,
        versionId: matching[0].id,
        source: 'effective_history',
        missingHistoryWarning: false,
      };
    }
  }

  // 4. Fallback to operation master record
  const op = params.operationsMap.get(params.operationId);
  if (op && op.standard_time_seconds > 0) {
    const opEffMs = op.effective_from ? new Date(op.effective_from).getTime() : null;
    const isBeforeEffective = Boolean(!Number.isNaN(evMs) && opEffMs !== null && !Number.isNaN(opEffMs) && evMs < opEffMs);
    return {
      standardTimeSeconds: op.standard_time_seconds,
      versionId: null,
      source: 'operation_master',
      missingHistoryWarning: isBeforeEffective,
    };
  }

  return {
    standardTimeSeconds: 0,
    versionId: null,
    source: 'missing',
    missingHistoryWarning: true,
  };
}

interface TimeIntervalMs {
  startMs: number;
  endMs: number;
}

function mergeIntervalsMs(intervals: TimeIntervalMs[]): TimeIntervalMs[] {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMs) && Number.isFinite(i.endMs) && i.endMs > i.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (valid.length === 0) return [];
  const merged: TimeIntervalMs[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    if (valid[i].startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, valid[i].endMs);
    } else {
      merged.push({ ...valid[i] });
    }
  }
  return merged;
}

function subtractIntervalsMs(base: TimeIntervalMs[], toSubtract: TimeIntervalMs[]): TimeIntervalMs[] {
  if (base.length === 0 || toSubtract.length === 0) return base;
  let current = mergeIntervalsMs(base);
  const subs = mergeIntervalsMs(toSubtract);
  for (const sub of subs) {
    const next: TimeIntervalMs[] = [];
    for (const seg of current) {
      if (sub.endMs <= seg.startMs || sub.startMs >= seg.endMs) {
        next.push(seg);
      } else {
        if (sub.startMs > seg.startMs) {
          next.push({ startMs: seg.startMs, endMs: sub.startMs });
        }
        if (sub.endMs < seg.endMs) {
          next.push({ startMs: sub.endMs, endMs: seg.endMs });
        }
      }
    }
    current = next;
  }
  return current;
}

/**
 * Computes exact cycle actual productive seconds:
 *   Actual Productive Time = (CompletedAt - StartedAt) - Approved Pause Seconds - Approved Non-Overlapping Downtime Seconds
 * Unapproved pauses are NEVER excluded when only_exclude_approved_pauses = true.
 */
export function calculateCycleActualProductiveSeconds(params: {
  startedAt: string | null | undefined;
  completedAt: string | null | undefined;
  pauseHistory: PauseIntervalEntry[] | string | null | undefined;
  cycleExcludedPauseSeconds?: number | null;
  downtimeLogs: Phase4SourceDowntimeLog[];
  employeeId: number;
  departmentId: number | null;
  operationId: number;
  policy: Phase4CalculationPolicy;
}): {
  valid: boolean;
  reason: string | null;
  rawWorkDurationSeconds: number;
  approvedPauseSeconds: number;
  unapprovedPauseSeconds: number;
  approvedDowntimeSeconds: number;
  unapprovedDowntimeSeconds: number;
  actualProductiveSeconds: number;
  hasMissingPauseApprovalDetail: boolean;
  hasUnapprovedPause: boolean;
  hasUnapprovedDowntime: boolean;
} {
  if (!params.startedAt || !params.completedAt) {
    return {
      valid: false,
      reason: 'Missing work start or completion timestamp.',
      rawWorkDurationSeconds: 0,
      approvedPauseSeconds: 0,
      unapprovedPauseSeconds: 0,
      approvedDowntimeSeconds: 0,
      unapprovedDowntimeSeconds: 0,
      actualProductiveSeconds: 0,
      hasMissingPauseApprovalDetail: false,
      hasUnapprovedPause: false,
      hasUnapprovedDowntime: false,
    };
  }

  const startMs = new Date(params.startedAt).getTime();
  const endMs = new Date(params.completedAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return {
      valid: false,
      reason: 'Invalid or non-positive work cycle duration.',
      rawWorkDurationSeconds: 0,
      approvedPauseSeconds: 0,
      unapprovedPauseSeconds: 0,
      approvedDowntimeSeconds: 0,
      unapprovedDowntimeSeconds: 0,
      actualProductiveSeconds: 0,
      hasMissingPauseApprovalDetail: false,
      hasUnapprovedPause: false,
      hasUnapprovedDowntime: false,
    };
  }

  const rawWorkDurationSeconds = (endMs - startMs) / 1000;
  const approvedCats = new Set(params.policy.approved_pause_categories.map((c) => c.toLowerCase()));

  const pauseEntries = parsePauseHistory(params.pauseHistory);
  const approvedPauseIntervals: TimeIntervalMs[] = [];
  let approvedPauseDirectFallbackSeconds = 0;
  let unapprovedPauseSeconds = 0;
  let hasUnapprovedPause = false;
  let hasMissingPauseApprovalDetail = false;

  for (const entry of pauseEntries) {
    const pMs = entry.paused_at ? new Date(entry.paused_at).getTime() : NaN;
    const rMs = entry.resumed_at ? new Date(entry.resumed_at).getTime() : NaN;
    let entrySecs = 0;
    let clampedInterval: TimeIntervalMs | null = null;
    if (!Number.isNaN(pMs) && !Number.isNaN(rMs) && rMs > pMs) {
      const cStart = Math.max(startMs, pMs);
      const cEnd = Math.min(endMs, rMs);
      if (cEnd > cStart) {
        clampedInterval = { startMs: cStart, endMs: cEnd };
        entrySecs = (cEnd - cStart) / 1000;
      }
    } else if (Number.isFinite(Number(entry.duration_seconds)) && Number(entry.duration_seconds) > 0) {
      entrySecs = Number(entry.duration_seconds);
    }

    if (entrySecs <= 0) continue;

    const status = entry.approval_status ? String(entry.approval_status).toLowerCase() : '';
    const category = entry.category ? String(entry.category).trim().toLowerCase() : '';

    let isApproved = false;
    if (!params.policy.only_exclude_approved_pauses) {
      isApproved = status !== 'rejected';
    } else if (status === 'approved') {
      isApproved = true;
    } else if (status === 'pending' || status === 'rejected') {
      isApproved = false;
    } else {
      // Legacy pause without approval_status: approve only if explicit approved category matches policy
      isApproved = Boolean(category && approvedCats.has(category));
    }

    if (isApproved) {
      if (clampedInterval) approvedPauseIntervals.push(clampedInterval);
      else approvedPauseDirectFallbackSeconds += entrySecs;
    } else {
      unapprovedPauseSeconds += entrySecs;
      hasUnapprovedPause = true;
    }
  }

  // Handle legacy sessions that stored excluded_pause_seconds without pause_history entries
  const storedPauseSec = Number(params.cycleExcludedPauseSeconds || 0);
  if (pauseEntries.length === 0 && Number.isFinite(storedPauseSec) && storedPauseSec > 0) {
    if (!params.policy.only_exclude_approved_pauses) {
      approvedPauseDirectFallbackSeconds += storedPauseSec;
    } else {
      unapprovedPauseSeconds += storedPauseSec;
      hasMissingPauseApprovalDetail = true;
      hasUnapprovedPause = true;
    }
  }

  const mergedApprovedPauses = mergeIntervalsMs(approvedPauseIntervals);
  const approvedPauseSeconds =
    mergedApprovedPauses.reduce((s, iv) => s + (iv.endMs - iv.startMs) / 1000, 0) + approvedPauseDirectFallbackSeconds;

  // Approved & unapproved downtime logs intersecting [startMs, endMs]
  const approvedDowntimeRaw: TimeIntervalMs[] = [];
  const unapprovedDowntimeRaw: TimeIntervalMs[] = [];
  for (const dt of params.downtimeLogs) {
    const matchesEmp = dt.employee_id === params.employeeId;
    const matchesDept = dt.employee_id === null && dt.department_id !== null && dt.department_id === params.departmentId;
    const matchesOp = dt.operation_id === null || dt.operation_id === params.operationId;
    if (!matchesEmp && !matchesDept) continue;
    if (!matchesOp) continue;

    const dtStart = new Date(dt.start_at).getTime();
    const dtEnd = new Date(dt.end_at).getTime();
    if (Number.isNaN(dtStart) || Number.isNaN(dtEnd)) continue;
    const cStart = Math.max(startMs, dtStart);
    const cEnd = Math.min(endMs, dtEnd);
    if (cEnd <= cStart) continue;

    if (dt.is_approved) approvedDowntimeRaw.push({ startMs: cStart, endMs: cEnd });
    else unapprovedDowntimeRaw.push({ startMs: cStart, endMs: cEnd });
  }

  // Subtract intervals already excluded by approved pauses so we never double-deduct
  const nonOverlappingApprovedDowntime = subtractIntervalsMs(approvedDowntimeRaw, mergedApprovedPauses);
  const approvedDowntimeSeconds = nonOverlappingApprovedDowntime.reduce((s, iv) => s + (iv.endMs - iv.startMs) / 1000, 0);
  const mergedUnapprovedDowntime = mergeIntervalsMs(unapprovedDowntimeRaw);
  const unapprovedDowntimeSeconds = mergedUnapprovedDowntime.reduce((s, iv) => s + (iv.endMs - iv.startMs) / 1000, 0);

  const totalExcludedSeconds = Math.min(rawWorkDurationSeconds, approvedPauseSeconds + approvedDowntimeSeconds);
  const actualProductiveSeconds = rawWorkDurationSeconds - totalExcludedSeconds;

  if (actualProductiveSeconds <= 0) {
    return {
      valid: false,
      reason: 'Actual productive duration after approved deductions is zero or negative.',
      rawWorkDurationSeconds,
      approvedPauseSeconds,
      unapprovedPauseSeconds,
      approvedDowntimeSeconds,
      unapprovedDowntimeSeconds,
      actualProductiveSeconds: 0,
      hasMissingPauseApprovalDetail,
      hasUnapprovedPause,
      hasUnapprovedDowntime: unapprovedDowntimeSeconds > 0,
    };
  }

  return {
    valid: true,
    reason: null,
    rawWorkDurationSeconds,
    approvedPauseSeconds,
    unapprovedPauseSeconds,
    approvedDowntimeSeconds,
    unapprovedDowntimeSeconds,
    actualProductiveSeconds,
    hasMissingPauseApprovalDetail,
    hasUnapprovedPause,
    hasUnapprovedDowntime: unapprovedDowntimeSeconds > 0,
  };
}

/**
 * Pure deterministic Phase 4 calculation engine operating on normalized relational inputs.
 * Performs NO premature rounding during intermediate aggregations; computes seconds internally
 * and exposes efficiency_pct = round2((SUM(std_sec) / SUM(prod_sec)) * 100).
 */
export function runPhase4CalculationEngine(input: {
  period_type: CalculationPeriodType;
  period_start: string;
  period_end: string;
  policy?: Partial<Phase4CalculationPolicy> | null;
  employees: Phase4SourceEmployee[];
  operations: Phase4SourceOperation[];
  standard_history: Phase4SourceStandardHistory[];
  assignments: Phase4SourceAssignment[];
  work_cycles: Phase4SourceCycle[];
  hardware_events: Phase4SourceHardwareEvent[];
  downtime_logs: Phase4SourceDowntimeLog[];
  reference_now?: Date;
}): Phase4CalculationEngineOutput {
  const policy = normalizePhase4Policy(input.policy);
  const refNowMs = (input.reference_now || new Date()).getTime();
  const periodStartMs = new Date(`${input.period_start}T00:00:00.000Z`).getTime();
  const periodEndMs = new Date(`${input.period_end}T23:59:59.999Z`).getTime();

  const operationsMap = new Map<number, Phase4SourceOperation>();
  for (const op of input.operations) operationsMap.set(op.id, op);

  const assignmentMap = new Map<number, Phase4SourceAssignment>();
  for (const a of input.assignments) assignmentMap.set(a.id, a);

  const cycleMap = new Map<number, Phase4SourceCycle>();
  const cycleByCompletionEventMap = new Map<number, Phase4SourceCycle>();
  for (const c of input.work_cycles) {
    cycleMap.set(c.id, c);
    if (c.completion_event_id) cycleByCompletionEventMap.set(c.completion_event_id, c);
  }

  const allFlags: Phase4CalculationFlagInput[] = [];
  const incompleteRecords: Phase4CalculationEngineOutput['incomplete_or_excluded_records'] = [];

  const empMap = new Map<number, Phase4SourceEmployee>();
  for (const emp of input.employees) empMap.set(emp.employee_id, emp);

  // Detect unmapped / orphaned valid hardware events not linked to any active employee in scope
  const employeeResults: Phase4EmployeeResult[] = [];
  const globalOpBuckets = new Map<
    number,
    {
      operation_id: number;
      operation_code: string;
      operation_name: string;
      employeeIds: Set<number>;
      completed_units: number;
      completed_cycles: number;
      standard_time_earned_seconds: number;
      actual_work_duration_seconds: number;
      approved_pause_seconds: number;
      unapproved_pause_seconds: number;
      approved_downtime_seconds: number;
      actual_productive_seconds: number;
    }
  >();

  const deptBuckets = new Map<
    string,
    {
      department_id: number | null;
      department_name: string;
      employeeIds: Set<number>;
      evaluatedEmployeeIds: Set<number>;
      completed_units: number;
      completed_cycles: number;
      standard_time_earned_seconds: number;
      actual_productive_seconds: number;
    }
  >();

  // Check unmapped hardware events across period
  for (const ev of input.hardware_events) {
    const evMs = new Date(ev.event_timestamp).getTime();
    if (Number.isNaN(evMs) || evMs < periodStartMs || evMs > periodEndMs) continue;
    if (ev.is_test_event || ev.processing_status === 'test_event') continue;

    if (VALID_HARDWARE_STATUSES.has(ev.processing_status) && (!ev.employee_id || !ev.operation_id || !empMap.has(ev.employee_id))) {
      // Only flag unmapped when not intentionally filtered out by employee filter
      if (!ev.employee_id || !ev.operation_id) {
        const flag: Phase4CalculationFlagInput = {
          employee_id: ev.employee_id,
          emp_id: ev.emp_id,
          operation_id: ev.operation_id,
          assignment_id: ev.assignment_id,
          work_cycle_id: ev.work_cycle_id,
          hardware_event_id: ev.id,
          flag_code: 'INVALID_OR_UNCERTAIN_MAPPING',
          severity: 'critical',
          flag_category: 'mapping',
          description: `Verified hardware event ${ev.event_uid} lacks employee or operation mapping and was excluded.`,
          details: { hardware_id: ev.hardware_id, processing_status: ev.processing_status },
        };
        allFlags.push(flag);
        incompleteRecords.push({
          record_type: 'hardware_event',
          record_id: ev.id,
          employee_id: ev.employee_id,
          emp_id: ev.emp_id,
          operation_id: ev.operation_id,
          status: ev.processing_status,
          reason: 'Missing employee or operation mapping.',
          timestamp: ev.event_timestamp,
        });
      }
    }
  }

  for (const emp of input.employees) {
    const empFlags: Phase4CalculationFlagInput[] = [];
    const traces: Phase4UnitCalculationTrace[] = [];

    const empCycles = input.work_cycles.filter((c) => c.employee_id === emp.employee_id);
    const empEvents = input.hardware_events.filter((ev) => ev.employee_id === emp.employee_id && !ev.is_test_event && ev.processing_status !== 'test_event');

    // Check incomplete / paused / running / cancelled cycles for employee
    let incompleteCyclesCount = 0;
    const completedCyclesInPeriod: Phase4SourceCycle[] = [];
    for (const c of empCycles) {
      if (c.status === 'running' || c.status === 'paused') {
        const refTs = c.started_at ? new Date(c.started_at).getTime() : NaN;
        if (!Number.isNaN(refTs) && refTs <= periodEndMs) {
          incompleteCyclesCount += 1;
          incompleteRecords.push({
            record_type: 'work_cycle',
            record_id: c.id,
            employee_id: emp.employee_id,
            emp_id: emp.emp_id,
            operation_id: c.operation_id,
            status: c.status,
            reason: c.status === 'paused' ? 'Work in Progress (Paused cycle excluded from totals)' : 'Work in Progress (Running cycle excluded from totals)',
            timestamp: c.started_at,
          });
        }
        continue;
      }

      if (c.status === 'cancelled') {
        const refTs = c.cancelled_at || c.started_at;
        const ms = refTs ? new Date(refTs).getTime() : NaN;
        if (!Number.isNaN(ms) && ms >= periodStartMs && ms <= periodEndMs) {
          incompleteCyclesCount += 1;
          incompleteRecords.push({
            record_type: 'work_cycle',
            record_id: c.id,
            employee_id: emp.employee_id,
            emp_id: emp.emp_id,
            operation_id: c.operation_id,
            status: 'cancelled',
            reason: 'Cancelled work cycle excluded from performance totals.',
            timestamp: refTs,
          });
        }
        continue;
      }

      if (c.status === 'completed') {
        if (!c.started_at || !c.completed_at) {
          incompleteCyclesCount += 1;
          empFlags.push({
            employee_id: emp.employee_id,
            emp_id: emp.emp_id,
            operation_id: c.operation_id,
            assignment_id: c.assignment_id,
            work_cycle_id: c.id,
            hardware_event_id: c.completion_event_id,
            flag_code: 'MISSING_CYCLE_TIMESTAMPS',
            severity: 'critical',
            flag_category: 'timing',
            description: `Completed cycle ${c.session_code || `#${c.id}`} is missing start or completion timestamp.`,
            details: { started_at: c.started_at, completed_at: c.completed_at },
          });
          incompleteRecords.push({
            record_type: 'work_cycle',
            record_id: c.id,
            employee_id: emp.employee_id,
            emp_id: emp.emp_id,
            operation_id: c.operation_id,
            status: 'missing_timestamps',
            reason: 'Completed cycle lacks start or completion timestamp.',
            timestamp: c.completed_at || c.started_at,
          });
          continue;
        }
        const compMs = new Date(c.completed_at).getTime();
        if (!Number.isNaN(compMs) && compMs >= periodStartMs && compMs <= periodEndMs) {
          completedCyclesInPeriod.push(c);
        }
      }
    }

    // Detect conflicting / overlapping work cycles for the same employee
    const sortedCycles = [...completedCyclesInPeriod].sort(
      (a, b) => new Date(a.started_at!).getTime() - new Date(b.started_at!).getTime()
    );
    for (let i = 1; i < sortedCycles.length; i++) {
      const prev = sortedCycles[i - 1];
      const curr = sortedCycles[i];
      const prevEnd = new Date(prev.completed_at!).getTime();
      const currStart = new Date(curr.started_at!).getTime();
      if (currStart < prevEnd - 1000) {
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: curr.operation_id,
          assignment_id: curr.assignment_id,
          work_cycle_id: curr.id,
          hardware_event_id: curr.completion_event_id,
          flag_code: 'OVERLAPPING_WORK_CYCLES',
          severity: 'critical',
          flag_category: 'timing',
          description: `Work cycle ${curr.session_code || `#${curr.id}`} starts before previous cycle ${prev.session_code || `#${prev.id}`} completed.`,
          details: { previous_cycle_id: prev.id, previous_completed_at: prev.completed_at, current_started_at: curr.started_at },
        });
      }
    }

    // Separate valid completed hardware events from duplicates/rejects/exceptions
    let excludedEventsCount = 0;
    let hardwareExceptionEventsCount = 0;
    const seenCycleIdsCounted = new Set<number>();
    const fastCyclesInEmp: Array<{ eventId: number; cycleId: number | null; operationId: number; ratio: number }> = [];

    const periodEvents = empEvents
      .filter((ev) => {
        const completionIso = ev.cycle_completed_at || ev.event_timestamp;
        const tsMs = new Date(completionIso).getTime();
        if (Number.isNaN(tsMs)) return false;
        return tsMs >= periodStartMs && tsMs <= periodEndMs;
      })
      .sort((a, b) => new Date(a.cycle_completed_at || a.event_timestamp).getTime() - new Date(b.cycle_completed_at || b.event_timestamp).getTime());

    for (const ev of periodEvents) {
      if (!VALID_HARDWARE_STATUSES.has(ev.processing_status)) {
        excludedEventsCount += 1;
        if (
          ev.processing_status.startsWith('exception_') ||
          ev.processing_status.startsWith('rejected_') ||
          ev.processing_status === 'invalid_hardware' ||
          ev.processing_status === 'inactive_hardware'
        ) {
          hardwareExceptionEventsCount += 1;
        }
        incompleteRecords.push({
          record_type: 'hardware_event',
          record_id: ev.id,
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: ev.operation_id,
          status: ev.processing_status,
          reason: ev.exception_reason || `Excluded hardware event (${ev.processing_status})`,
          timestamp: ev.event_timestamp,
        });
        continue;
      }

      // Valid accepted hardware completion event
      const evMs = new Date(ev.event_timestamp).getTime();
      if (Number.isNaN(evMs) || evMs > refNowMs + 60_000) {
        excludedEventsCount += 1;
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: ev.operation_id,
          assignment_id: ev.assignment_id,
          work_cycle_id: ev.work_cycle_id,
          hardware_event_id: ev.id,
          flag_code: 'FUTURE_OR_INVALID_TIMESTAMP',
          severity: 'critical',
          flag_category: 'timing',
          description: `Hardware event ${ev.event_uid} has future or invalid timestamp (${ev.event_timestamp}) and was excluded.`,
          details: { event_timestamp: ev.event_timestamp },
        });
        continue;
      }

      const linkedCycle =
        (ev.work_cycle_id ? cycleMap.get(ev.work_cycle_id) : undefined) ||
        cycleByCompletionEventMap.get(ev.id) ||
        null;

      if (!ev.operation_id || !operationsMap.has(ev.operation_id)) {
        excludedEventsCount += 1;
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: ev.operation_id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || ev.work_cycle_id,
          hardware_event_id: ev.id,
          flag_code: 'INVALID_OR_UNCERTAIN_MAPPING',
          severity: 'critical',
          flag_category: 'mapping',
          description: `Completed hardware event ${ev.event_uid} does not reference a valid operation.`,
          details: { operation_id: ev.operation_id },
        });
        continue;
      }

      const assignment = ev.assignment_id ? assignmentMap.get(ev.assignment_id) || null : null;
      const op = operationsMap.get(ev.operation_id)!;

      // Resolve start & completion timestamps strictly from completed cycle / event snapshot (never invent)
      const startedAtIso = linkedCycle?.started_at || ev.cycle_started_at || null;
      const completedAtIso = linkedCycle?.completed_at || ev.cycle_completed_at || ev.event_timestamp;

      if (!startedAtIso || !completedAtIso) {
        excludedEventsCount += 1;
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || ev.work_cycle_id,
          hardware_event_id: ev.id,
          flag_code: 'MISSING_WORK_START_OR_COMPLETION',
          severity: 'critical',
          flag_category: 'incomplete',
          description: `Completed hardware event ${ev.event_uid} has no recorded work cycle start/completion timestamp.`,
          details: { started_at: startedAtIso, completed_at: completedAtIso },
        });
        incompleteRecords.push({
          record_type: 'hardware_event',
          record_id: ev.id,
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          status: 'missing_cycle_timing',
          reason: 'No valid work cycle start timestamp found.',
          timestamp: ev.event_timestamp,
        });
        continue;
      }

      if (linkedCycle && linkedCycle.status !== 'completed') {
        excludedEventsCount += 1;
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle.id,
          hardware_event_id: ev.id,
          flag_code: 'LINKED_CYCLE_NOT_COMPLETED',
          severity: 'critical',
          flag_category: 'incomplete',
          description: `Hardware event ${ev.event_uid} links to cycle #${linkedCycle.id} in status '${linkedCycle.status}'.`,
          details: { cycle_status: linkedCycle.status },
        });
        continue;
      }

      const qty = Number(ev.quantity || 1);
      if (!Number.isFinite(qty) || qty <= 0) {
        excludedEventsCount += 1;
        continue;
      }

      const stdResolved = resolveHistoricalStandardTimeSeconds({
        eventTimestampIso: completedAtIso,
        eventSnapshotMinutes: ev.standard_time_snapshot_minutes,
        operationId: op.id,
        productId: ev.product_id ?? assignment?.product_id ?? null,
        assignmentStdVersionId: assignment?.standard_time_version_id ?? null,
        operationsMap,
        standardHistory: input.standard_history,
      });

      if (stdResolved.standardTimeSeconds <= 0) {
        excludedEventsCount += 1;
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || null,
          hardware_event_id: ev.id,
          flag_code: 'MISSING_STANDARD_TIME',
          severity: 'critical',
          flag_category: 'mapping',
          description: `No valid approved standard time found for operation ${op.operation_code} at ${completedAtIso}.`,
          details: { operation_id: op.id },
        });
        continue;
      }

      const unitFlagCodes: string[] = [];
      if (stdResolved.missingHistoryWarning) {
        unitFlagCodes.push('NO_HISTORICAL_STD_VERSION');
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || null,
          hardware_event_id: ev.id,
          flag_code: 'NO_HISTORICAL_STD_VERSION',
          severity: 'warning',
          flag_category: 'mapping',
          description: `Work at ${completedAtIso} preceded operation effective date; master standard time used as fallback.`,
          details: { operation_code: op.operation_code, completed_at: completedAtIso },
        });
      }

      const prodTiming = calculateCycleActualProductiveSeconds({
        startedAt: startedAtIso,
        completedAt: completedAtIso,
        pauseHistory: linkedCycle?.pause_history ?? null,
        cycleExcludedPauseSeconds: linkedCycle?.excluded_pause_seconds ?? ev.excluded_pause_seconds ?? 0,
        downtimeLogs: input.downtime_logs,
        employeeId: emp.employee_id,
        departmentId: emp.department_id,
        operationId: op.id,
        policy,
      });

      if (!prodTiming.valid || prodTiming.actualProductiveSeconds <= 0) {
        excludedEventsCount += 1;
        unitFlagCodes.push('ZERO_OR_NEGATIVE_PRODUCTIVE_TIME');
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || null,
          hardware_event_id: ev.id,
          flag_code: 'ZERO_OR_NEGATIVE_PRODUCTIVE_TIME',
          severity: 'critical',
          flag_category: 'timing',
          description: prodTiming.reason || `Cycle for event ${ev.event_uid} resulted in zero or negative productive time.`,
          details: {
            started_at: startedAtIso,
            completed_at: completedAtIso,
            raw_duration_seconds: prodTiming.rawWorkDurationSeconds,
            approved_pause_seconds: prodTiming.approvedPauseSeconds,
            approved_downtime_seconds: prodTiming.approvedDowntimeSeconds,
          },
        });
        traces.push({
          hardware_event_id: ev.id,
          event_uid: ev.event_uid,
          work_cycle_id: linkedCycle?.id || null,
          assignment_id: ev.assignment_id,
          operation_id: op.id,
          operation_code: op.operation_code,
          operation_name: op.name,
          shift_id: ev.shift_id ?? assignment?.shift_id ?? null,
          shift_name: assignment?.shift_name || null,
          completed_units: qty,
          unit_standard_time_seconds: stdResolved.standardTimeSeconds,
          standard_time_version_id: stdResolved.versionId,
          standard_time_source: stdResolved.source,
          standard_time_earned_seconds: 0,
          started_at: startedAtIso,
          completed_at: completedAtIso,
          raw_work_duration_seconds: round3(prodTiming.rawWorkDurationSeconds),
          approved_pause_seconds: round3(prodTiming.approvedPauseSeconds),
          unapproved_pause_seconds: round3(prodTiming.unapprovedPauseSeconds),
          approved_downtime_seconds: round3(prodTiming.approvedDowntimeSeconds),
          actual_productive_seconds: 0,
          unit_efficiency_pct: null,
          included_in_totals: false,
          exclusion_reason: prodTiming.reason,
          flag_codes: unitFlagCodes,
        });
        continue;
      }

      if (prodTiming.hasUnapprovedPause) {
        unitFlagCodes.push('UNAPPROVED_PAUSE_PRESENT');
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || null,
          hardware_event_id: ev.id,
          flag_code: prodTiming.hasMissingPauseApprovalDetail ? 'MISSING_PAUSE_APPROVAL_DETAIL' : 'UNAPPROVED_PAUSE_PRESENT',
          severity: 'warning',
          flag_category: 'pause',
          description: `Unapproved or pending pause (${round3(prodTiming.unapprovedPauseSeconds)}s) was NOT excluded from productive time.`,
          details: { unapproved_pause_seconds: round3(prodTiming.unapprovedPauseSeconds) },
        });
      }

      if (prodTiming.hasUnapprovedDowntime) {
        unitFlagCodes.push('UNAPPROVED_DOWNTIME_PRESENT');
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || null,
          hardware_event_id: ev.id,
          flag_code: 'UNAPPROVED_DOWNTIME_PRESENT',
          severity: 'warning',
          flag_category: 'pause',
          description: `Unapproved downtime (${round3(prodTiming.unapprovedDowntimeSeconds)}s) overlapped this cycle and was NOT excluded.`,
          details: { unapproved_downtime_seconds: round3(prodTiming.unapprovedDowntimeSeconds) },
        });
      }

      const stdEarnedSeconds = qty * stdResolved.standardTimeSeconds;
      const cycleRatio = prodTiming.actualProductiveSeconds / stdEarnedSeconds;

      // Outlier detection (timing accuracy review ONLY — preserves values and flags cleanly)
      if (cycleRatio < policy.fast_cycle_threshold_ratio) {
        unitFlagCodes.push('UNUSUALLY_FAST_CYCLE');
        fastCyclesInEmp.push({
          eventId: ev.id,
          cycleId: linkedCycle?.id || null,
          operationId: op.id,
          ratio: cycleRatio,
        });
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || null,
          hardware_event_id: ev.id,
          flag_code: 'UNUSUALLY_FAST_CYCLE',
          severity: 'warning',
          flag_category: 'outlier',
          description: `Actual productive duration (${round3(prodTiming.actualProductiveSeconds)}s) is ${round2(cycleRatio * 100)}% of standard time (${round3(stdEarnedSeconds)}s).`,
          details: {
            actual_productive_seconds: round3(prodTiming.actualProductiveSeconds),
            standard_time_seconds: round3(stdEarnedSeconds),
            ratio: round3(cycleRatio),
            threshold_ratio: policy.fast_cycle_threshold_ratio,
          },
        });
      } else if (cycleRatio > policy.slow_cycle_threshold_ratio) {
        unitFlagCodes.push('UNUSUALLY_SLOW_CYCLE');
        empFlags.push({
          employee_id: emp.employee_id,
          emp_id: emp.emp_id,
          operation_id: op.id,
          assignment_id: ev.assignment_id,
          work_cycle_id: linkedCycle?.id || null,
          hardware_event_id: ev.id,
          flag_code: 'UNUSUALLY_SLOW_CYCLE',
          severity: 'warning',
          flag_category: 'outlier',
          description: `Actual productive duration (${round3(prodTiming.actualProductiveSeconds)}s) exceeds ${round2(policy.slow_cycle_threshold_ratio * 100)}% of standard time without recorded pause/downtime.`,
          details: {
            actual_productive_seconds: round3(prodTiming.actualProductiveSeconds),
            standard_time_seconds: round3(stdEarnedSeconds),
            ratio: round3(cycleRatio),
            threshold_ratio: policy.slow_cycle_threshold_ratio,
          },
        });
      }

      if (linkedCycle?.id) seenCycleIdsCounted.add(linkedCycle.id);

      const unitEff = round2((stdEarnedSeconds / prodTiming.actualProductiveSeconds) * 100);
      traces.push({
        hardware_event_id: ev.id,
        event_uid: ev.event_uid,
        work_cycle_id: linkedCycle?.id || null,
        assignment_id: ev.assignment_id,
        operation_id: op.id,
        operation_code: op.operation_code,
        operation_name: op.name,
        shift_id: ev.shift_id ?? assignment?.shift_id ?? null,
        shift_name: assignment?.shift_name || (ev.shift_id ? `Shift #${ev.shift_id}` : 'Unassigned Shift'),
        completed_units: qty,
        unit_standard_time_seconds: stdResolved.standardTimeSeconds,
        standard_time_version_id: stdResolved.versionId,
        standard_time_source: stdResolved.source,
        standard_time_earned_seconds: stdEarnedSeconds,
        started_at: startedAtIso,
        completed_at: completedAtIso,
        raw_work_duration_seconds: prodTiming.rawWorkDurationSeconds,
        approved_pause_seconds: prodTiming.approvedPauseSeconds,
        unapproved_pause_seconds: prodTiming.unapprovedPauseSeconds,
        approved_downtime_seconds: prodTiming.approvedDowntimeSeconds,
        actual_productive_seconds: prodTiming.actualProductiveSeconds,
        unit_efficiency_pct: unitEff,
        included_in_totals: true,
        exclusion_reason: null,
        flag_codes: unitFlagCodes,
      });
    }

    if (fastCyclesInEmp.length >= policy.repeated_fast_cycle_count) {
      empFlags.push({
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        operation_id: fastCyclesInEmp[0]?.operationId || null,
        assignment_id: null,
        work_cycle_id: null,
        hardware_event_id: null,
        flag_code: 'REPEATED_FAST_CYCLES',
        severity: 'critical',
        flag_category: 'outlier',
        description: `Employee recorded ${fastCyclesInEmp.length} unusually fast completion cycles (< ${round2(policy.fast_cycle_threshold_ratio * 100)}% of standard time) in this period.`,
        details: { count: fastCyclesInEmp.length, threshold: policy.repeated_fast_cycle_count },
      });
    }

    if (hardwareExceptionEventsCount >= 2) {
      empFlags.push({
        employee_id: emp.employee_id,
        emp_id: emp.emp_id,
        operation_id: null,
        assignment_id: null,
        work_cycle_id: null,
        hardware_event_id: null,
        flag_code: 'REPEATED_HARDWARE_EXCEPTIONS',
        severity: 'warning',
        flag_category: 'hardware',
        description: `${hardwareExceptionEventsCount} hardware event rejections or exceptions occurred for this employee during the period.`,
        details: { count: hardwareExceptionEventsCount },
      });
    }

    // Aggregate per employee from included traces ONLY (exact seconds precision)
    const includedTraces = traces.filter((t) => t.included_in_totals);
    const opAgg = new Map<
      number,
      {
        operation_id: number;
        operation_code: string;
        operation_name: string;
        completed_units: number;
        completed_cycles: number;
        standard_time_earned_seconds: number;
        actual_work_duration_seconds: number;
        approved_pause_seconds: number;
        unapproved_pause_seconds: number;
        approved_downtime_seconds: number;
        actual_productive_seconds: number;
      }
    >();

    const shiftAgg = new Map<
      string,
      {
        shift_id: number | null;
        shift_name: string;
        completed_units: number;
        standard_time_earned_seconds: number;
        actual_productive_seconds: number;
      }
    >();

    let empStdEarnedSeconds = 0;
    let empRawWorkSeconds = 0;
    let empApprovedPauseSeconds = 0;
    let empUnapprovedPauseSeconds = 0;
    let empApprovedDowntimeSeconds = 0;
    let empProductiveSeconds = 0;
    let empCompletedUnits = 0;

    for (const tr of includedTraces) {
      empCompletedUnits += tr.completed_units;
      empStdEarnedSeconds += tr.standard_time_earned_seconds;
      empRawWorkSeconds += tr.raw_work_duration_seconds;
      empApprovedPauseSeconds += tr.approved_pause_seconds;
      empUnapprovedPauseSeconds += tr.unapproved_pause_seconds;
      empApprovedDowntimeSeconds += tr.approved_downtime_seconds;
      empProductiveSeconds += tr.actual_productive_seconds;

      const curOp = opAgg.get(tr.operation_id) || {
        operation_id: tr.operation_id,
        operation_code: tr.operation_code,
        operation_name: tr.operation_name,
        completed_units: 0,
        completed_cycles: 0,
        standard_time_earned_seconds: 0,
        actual_work_duration_seconds: 0,
        approved_pause_seconds: 0,
        unapproved_pause_seconds: 0,
        approved_downtime_seconds: 0,
        actual_productive_seconds: 0,
      };
      curOp.completed_units += tr.completed_units;
      curOp.completed_cycles += 1;
      curOp.standard_time_earned_seconds += tr.standard_time_earned_seconds;
      curOp.actual_work_duration_seconds += tr.raw_work_duration_seconds;
      curOp.approved_pause_seconds += tr.approved_pause_seconds;
      curOp.unapproved_pause_seconds += tr.unapproved_pause_seconds;
      curOp.approved_downtime_seconds += tr.approved_downtime_seconds;
      curOp.actual_productive_seconds += tr.actual_productive_seconds;
      opAgg.set(tr.operation_id, curOp);

      const gOp = globalOpBuckets.get(tr.operation_id) || {
        operation_id: tr.operation_id,
        operation_code: tr.operation_code,
        operation_name: tr.operation_name,
        employeeIds: new Set<number>(),
        completed_units: 0,
        completed_cycles: 0,
        standard_time_earned_seconds: 0,
        actual_work_duration_seconds: 0,
        approved_pause_seconds: 0,
        unapproved_pause_seconds: 0,
        approved_downtime_seconds: 0,
        actual_productive_seconds: 0,
      };
      gOp.employeeIds.add(emp.employee_id);
      gOp.completed_units += tr.completed_units;
      gOp.completed_cycles += 1;
      gOp.standard_time_earned_seconds += tr.standard_time_earned_seconds;
      gOp.actual_work_duration_seconds += tr.raw_work_duration_seconds;
      gOp.approved_pause_seconds += tr.approved_pause_seconds;
      gOp.unapproved_pause_seconds += tr.unapproved_pause_seconds;
      gOp.approved_downtime_seconds += tr.approved_downtime_seconds;
      gOp.actual_productive_seconds += tr.actual_productive_seconds;
      globalOpBuckets.set(tr.operation_id, gOp);

      const shiftKey = `${tr.shift_id ?? 'none'}::${tr.shift_name || 'Unassigned Shift'}`;
      const sAgg = shiftAgg.get(shiftKey) || {
        shift_id: tr.shift_id,
        shift_name: tr.shift_name || 'Unassigned Shift',
        completed_units: 0,
        standard_time_earned_seconds: 0,
        actual_productive_seconds: 0,
      };
      sAgg.completed_units += tr.completed_units;
      sAgg.standard_time_earned_seconds += tr.standard_time_earned_seconds;
      sAgg.actual_productive_seconds += tr.actual_productive_seconds;
      shiftAgg.set(shiftKey, sAgg);
    }

    const completedCyclesCount = includedTraces.length;
    const rawEfficiencyPct =
      empCompletedUnits > 0 && empProductiveSeconds > 0
        ? round2((empStdEarnedSeconds / empProductiveSeconds) * 100)
        : null;

    // Minimum data threshold verification
    const insufficientReasons: string[] = [];
    if (empCompletedUnits < policy.min_completed_units) {
      insufficientReasons.push(`Completed units ${empCompletedUnits} < required ${policy.min_completed_units}`);
    }
    if (completedCyclesCount < policy.min_completed_cycles) {
      insufficientReasons.push(`Completed cycles ${completedCyclesCount} < required ${policy.min_completed_cycles}`);
    }
    if (policy.min_productive_minutes > 0 && empProductiveSeconds / 60 < policy.min_productive_minutes) {
      insufficientReasons.push(
        `Productive duration ${round2(empProductiveSeconds / 60)} min < required ${policy.min_productive_minutes} min`
      );
    }

    const hasSufficientData = insufficientReasons.length === 0 && rawEfficiencyPct !== null;

    let calculationStatus: Phase4EmployeeResult['calculation_status'] = 'calculated';
    let performanceCategory = '';
    let efficiencyPct: number | null = rawEfficiencyPct;

    if (empCompletedUnits === 0 && incompleteCyclesCount === 0 && excludedEventsCount === 0) {
      calculationStatus = 'no_work';
      performanceCategory = 'No Completed Work';
      efficiencyPct = null;
    } else if (empCompletedUnits === 0 || rawEfficiencyPct === null) {
      calculationStatus = 'incomplete_or_invalid';
      performanceCategory = INSUFFICIENT_DATA_LABEL;
      efficiencyPct = null;
    } else if (!hasSufficientData) {
      calculationStatus = 'insufficient_data';
      performanceCategory = INSUFFICIENT_DATA_LABEL;
      // Preserve diagnostic raw_efficiency_pct, while keeping evaluated category separate & non-punitive
      efficiencyPct = null;
    } else {
      calculationStatus = 'calculated';
      performanceCategory = classifyEfficiencyCategory(rawEfficiencyPct, policy.efficiency_categories);
    }

    const operationBreakdown: Phase4OperationBreakdown[] = [...opAgg.values()].map((b) => ({
      operation_id: b.operation_id,
      operation_code: b.operation_code,
      operation_name: b.operation_name,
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
      efficiency_pct:
        b.actual_productive_seconds > 0 ? round2((b.standard_time_earned_seconds / b.actual_productive_seconds) * 100) : null,
    }));

    const shiftBreakdown = [...shiftAgg.values()].map((s) => ({
      shift_id: s.shift_id,
      shift_name: s.shift_name,
      completed_units: round3(s.completed_units),
      standard_time_earned_seconds: round3(s.standard_time_earned_seconds),
      actual_productive_seconds: round3(s.actual_productive_seconds),
      efficiency_pct:
        s.actual_productive_seconds > 0 ? round2((s.standard_time_earned_seconds / s.actual_productive_seconds) * 100) : null,
    }));

    allFlags.push(...empFlags);

    // Department weighted aggregation bucket (SUM std seconds / SUM productive seconds)
    const deptKey = `${emp.department_id ?? 'none'}::${emp.department_name || 'Unassigned Department'}`;
    const dBucket = deptBuckets.get(deptKey) || {
      department_id: emp.department_id,
      department_name: emp.department_name || 'Unassigned Department',
      employeeIds: new Set<number>(),
      evaluatedEmployeeIds: new Set<number>(),
      completed_units: 0,
      completed_cycles: 0,
      standard_time_earned_seconds: 0,
      actual_productive_seconds: 0,
    };
    dBucket.employeeIds.add(emp.employee_id);
    if (hasSufficientData) dBucket.evaluatedEmployeeIds.add(emp.employee_id);
    dBucket.completed_units += empCompletedUnits;
    dBucket.completed_cycles += completedCyclesCount;
    dBucket.standard_time_earned_seconds += empStdEarnedSeconds;
    dBucket.actual_productive_seconds += empProductiveSeconds;
    deptBuckets.set(deptKey, dBucket);

    employeeResults.push({
      employee_id: emp.employee_id,
      emp_id: emp.emp_id,
      employee_name: emp.employee_name,
      department_id: emp.department_id,
      department_name: emp.department_name,
      team_name: emp.team_name,
      line_name: emp.line_name,
      hardware_id: emp.hardware_id,
      employee_status: emp.status || (emp.is_active ? 'active' : 'inactive'),
      completed_units: round3(empCompletedUnits),
      completed_cycles: completedCyclesCount,
      incomplete_cycles: incompleteCyclesCount,
      excluded_events_count: excludedEventsCount,
      standard_time_earned_seconds: round3(empStdEarnedSeconds),
      standard_time_earned_minutes: round2(empStdEarnedSeconds / 60),
      actual_work_duration_seconds: round3(empRawWorkSeconds),
      approved_pause_seconds: round3(empApprovedPauseSeconds),
      unapproved_pause_seconds: round3(empUnapprovedPauseSeconds),
      approved_downtime_seconds: round3(empApprovedDowntimeSeconds),
      actual_productive_seconds: round3(empProductiveSeconds),
      actual_productive_minutes: round2(empProductiveSeconds / 60),
      efficiency_pct: efficiencyPct,
      raw_efficiency_pct: rawEfficiencyPct,
      has_sufficient_data: hasSufficientData,
      insufficient_data_reason:
        hasSufficientData
          ? ''
          : insufficientReasons.length > 0
          ? `${INSUFFICIENT_DATA_LABEL} (${insufficientReasons.join('; ')})`
          : INSUFFICIENT_DATA_LABEL,
      performance_category: performanceCategory,
      calculation_status: calculationStatus,
      operation_breakdown: operationBreakdown,
      shift_breakdown: shiftBreakdown,
      unit_traces: traces,
      flag_count: empFlags.length,
      has_critical_flags: empFlags.some((f) => f.severity === 'critical'),
      flags: empFlags,
    });
  }

  const operationSummary: Phase4GlobalOperationSummary[] = [...globalOpBuckets.values()]
    .map((b) => ({
      operation_id: b.operation_id,
      operation_code: b.operation_code,
      operation_name: b.operation_name,
      employee_count: b.employeeIds.size,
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
      efficiency_pct:
        b.actual_productive_seconds > 0 ? round2((b.standard_time_earned_seconds / b.actual_productive_seconds) * 100) : null,
    }))
    .sort((a, b) => a.operation_code.localeCompare(b.operation_code));

  const departmentSummary: Phase4DepartmentSummary[] = [...deptBuckets.values()]
    .map((d) => {
      const deptEff =
        d.actual_productive_seconds > 0 ? round2((d.standard_time_earned_seconds / d.actual_productive_seconds) * 100) : null;
      const meetsMin = d.evaluatedEmployeeIds.size > 0 && deptEff !== null;
      return {
        department_id: d.department_id,
        department_name: d.department_name,
        employee_count: d.employeeIds.size,
        evaluated_employee_count: d.evaluatedEmployeeIds.size,
        completed_units: round3(d.completed_units),
        completed_cycles: d.completed_cycles,
        standard_time_earned_seconds: round3(d.standard_time_earned_seconds),
        standard_time_earned_minutes: round2(d.standard_time_earned_seconds / 60),
        actual_productive_seconds: round3(d.actual_productive_seconds),
        actual_productive_minutes: round2(d.actual_productive_seconds / 60),
        efficiency_pct: meetsMin ? deptEff : null,
        performance_category: meetsMin ? classifyEfficiencyCategory(deptEff, policy.efficiency_categories) : INSUFFICIENT_DATA_LABEL,
      };
    })
    .sort((a, b) => a.department_name.localeCompare(b.department_name));

  // Grand totals strictly computed by summing seconds first
  const totalStdSeconds = employeeResults.reduce((s, e) => s + e.standard_time_earned_seconds, 0);
  const totalRawWorkSeconds = employeeResults.reduce((s, e) => s + e.actual_work_duration_seconds, 0);
  const totalApprovedPauseSeconds = employeeResults.reduce((s, e) => s + e.approved_pause_seconds, 0);
  const totalUnapprovedPauseSeconds = employeeResults.reduce((s, e) => s + e.unapproved_pause_seconds, 0);
  const totalApprovedDowntimeSeconds = employeeResults.reduce((s, e) => s + e.approved_downtime_seconds, 0);
  const totalProdSeconds = employeeResults.reduce((s, e) => s + e.actual_productive_seconds, 0);
  const totalCompletedUnits = employeeResults.reduce((s, e) => s + e.completed_units, 0);
  const totalCompletedCycles = employeeResults.reduce((s, e) => s + e.completed_cycles, 0);
  const totalIncompleteCycles = employeeResults.reduce((s, e) => s + e.incomplete_cycles, 0);
  const totalExcludedEvents = employeeResults.reduce((s, e) => s + e.excluded_events_count, 0);

  return {
    period_type: input.period_type,
    period_start: input.period_start,
    period_end: input.period_end,
    generated_at: (input.reference_now || new Date()).toISOString(),
    policy,
    totals: {
      employees_in_scope: employeeResults.length,
      evaluated_employees: employeeResults.filter((e) => e.has_sufficient_data).length,
      insufficient_data_employees: employeeResults.filter((e) => e.calculation_status === 'insufficient_data' || e.calculation_status === 'incomplete_or_invalid').length,
      no_work_employees: employeeResults.filter((e) => e.calculation_status === 'no_work').length,
      completed_units: round3(totalCompletedUnits),
      completed_cycles: totalCompletedCycles,
      incomplete_cycles: totalIncompleteCycles,
      excluded_events_count: totalExcludedEvents,
      standard_time_earned_seconds: round3(totalStdSeconds),
      standard_time_earned_minutes: round2(totalStdSeconds / 60),
      actual_work_duration_seconds: round3(totalRawWorkSeconds),
      approved_pause_seconds: round3(totalApprovedPauseSeconds),
      unapproved_pause_seconds: round3(totalUnapprovedPauseSeconds),
      approved_downtime_seconds: round3(totalApprovedDowntimeSeconds),
      actual_productive_seconds: round3(totalProdSeconds),
      actual_productive_minutes: round2(totalProdSeconds / 60),
      overall_efficiency_pct: totalProdSeconds > 0 ? round2((totalStdSeconds / totalProdSeconds) * 100) : null,
      total_flags: allFlags.length,
      critical_flags: allFlags.filter((f) => f.severity === 'critical').length,
    },
    employees: employeeResults,
    operation_summary: operationSummary,
    department_summary: departmentSummary,
    flags: allFlags,
    incomplete_or_excluded_records: incompleteRecords,
  };
}

export interface Phase4QueryFilters {
  period_type: CalculationPeriodType;
  period_start: string;
  period_end: string;
  employee_id?: number;
  allowed_employee_ids?: number[];
  department_id?: number;
  allowed_department_ids?: number[];
  operation_id?: number;
  allowed_operation_ids?: number[];
  shift_id?: number;
  team_name?: string;
  line_name?: string;
}

/**
 * Loads authoritative PostgreSQL records for the selected period & scope and executes
 * the Phase 4 Employee Performance Calculation Engine.
 */
export async function evaluatePhase4PerformanceFromDb(
  db: { query: DbClientLike['query'] },
  filters: Phase4QueryFilters
): Promise<Phase4CalculationEngineOutput> {
  // 1. Load active calculation policy
  const polRes = await db
    .query(`SELECT * FROM performance_scoring_policies WHERE is_active = TRUE ORDER BY updated_at DESC, id DESC LIMIT 1`)
    .catch(() => ({ rows: [] }));
  const policy = normalizePhase4Policy(polRes.rows?.[0] || null);

  // 2. Load employees in scope (including team/line & registered hardware mapping)
  const empParams: any[] = [];
  let empSql = `
    SELECT
      pe.id AS employee_id,
      pe.emp_id,
      TRIM(COALESCE(pe.first_name, '') || ' ' || COALESCE(pe.last_name, '')) AS employee_name,
      pe.department_id,
      COALESCE(d.name, pe.department) AS department_name,
      COALESCE(pt.team_name, NULLIF(TRIM(pe.team_name), '')) AS team_name,
      COALESCE(pt.line_name, NULLIF(TRIM(pe.line_name), '')) AS line_name,
      COALESCE(hdm.hardware_id, pe.hardware_id) AS hardware_id,
      COALESCE(pe.is_active, TRUE) AS is_active,
      CASE WHEN COALESCE(pe.is_active, TRUE) THEN 'active' ELSE 'inactive' END AS status
    FROM performance_employees pe
    LEFT JOIN departments d ON d.id = pe.department_id
    LEFT JOIN LATERAL (
      SELECT ptm.team_id, pt0.name AS team_name, pt0.line_name
      FROM production_team_members ptm
      JOIN production_teams pt0 ON pt0.id = ptm.team_id
      WHERE ptm.employee_id = pe.id AND COALESCE(ptm.is_active, TRUE) = TRUE
      ORDER BY ptm.id DESC LIMIT 1
    ) pt ON TRUE
    LEFT JOIN LATERAL (
      SELECT hardware_id FROM hardware_device_mappings
      WHERE employee_id = pe.id AND COALESCE(is_active, TRUE) = TRUE
      ORDER BY id DESC LIMIT 1
    ) hdm ON TRUE
    WHERE 1=1
  `;

  if (filters.employee_id) {
    empParams.push(filters.employee_id);
    empSql += ` AND pe.id = $${empParams.length}`;
  } else if (filters.allowed_employee_ids?.length) {
    empParams.push(filters.allowed_employee_ids);
    empSql += ` AND pe.id = ANY($${empParams.length}::int[])`;
  }
  if (filters.department_id) {
    empParams.push(filters.department_id);
    empSql += ` AND pe.department_id = $${empParams.length}`;
  } else if (filters.allowed_department_ids?.length) {
    empParams.push(filters.allowed_department_ids);
    empSql += ` AND pe.department_id = ANY($${empParams.length}::int[])`;
  }
  if (filters.team_name) {
    empParams.push(filters.team_name.trim());
    empSql += ` AND LOWER(TRIM(COALESCE(pt.team_name, pe.team_name, ''))) = LOWER(TRIM($${empParams.length}))`;
  }
  if (filters.line_name) {
    empParams.push(filters.line_name.trim());
    empSql += ` AND LOWER(TRIM(COALESCE(pt.line_name, pe.line_name, ''))) = LOWER(TRIM($${empParams.length}))`;
  }
  empSql += ` ORDER BY pe.id ASC`;

  const empRes = await db.query(empSql, empParams).catch(async () => {
    // Fallback query without production_teams / team_name if table not present in a partial test mock
    const fParams: any[] = [];
    let fSql = `
      SELECT
        pe.id AS employee_id,
        pe.emp_id,
        TRIM(COALESCE(pe.first_name, '') || ' ' || COALESCE(pe.last_name, '')) AS employee_name,
        pe.department_id,
        COALESCE(d.name, pe.department) AS department_name,
        NULL AS team_name,
        NULL AS line_name,
        pe.hardware_id,
        COALESCE(pe.is_active, TRUE) AS is_active,
        CASE WHEN COALESCE(pe.is_active, TRUE) THEN 'active' ELSE 'inactive' END AS status
      FROM performance_employees pe
      LEFT JOIN departments d ON d.id = pe.department_id
      WHERE 1=1
    `;
    if (filters.employee_id) {
      fParams.push(filters.employee_id);
      fSql += ` AND pe.id = $${fParams.length}`;
    } else if (filters.allowed_employee_ids?.length) {
      fParams.push(filters.allowed_employee_ids);
      fSql += ` AND pe.id = ANY($${fParams.length}::int[])`;
    }
    if (filters.department_id) {
      fParams.push(filters.department_id);
      fSql += ` AND pe.department_id = $${fParams.length}`;
    } else if (filters.allowed_department_ids?.length) {
      fParams.push(filters.allowed_department_ids);
      fSql += ` AND pe.department_id = ANY($${fParams.length}::int[])`;
    }
    fSql += ` ORDER BY pe.id ASC`;
    return db.query(fSql, fParams);
  });

  const employees: Phase4SourceEmployee[] = (empRes.rows || []).map((r: any) => ({
    employee_id: Number(r.employee_id),
    emp_id: String(r.emp_id || ''),
    employee_name: String(r.employee_name || r.emp_id || `Emp #${r.employee_id}`),
    department_id: r.department_id != null ? Number(r.department_id) : null,
    department_name: r.department_name ? String(r.department_name) : null,
    team_name: r.team_name ? String(r.team_name) : null,
    line_name: r.line_name ? String(r.line_name) : null,
    hardware_id: r.hardware_id ? String(r.hardware_id) : null,
    is_active: Boolean(r.is_active ?? true),
    status: String(r.status || 'active'),
  }));

  // 3. Load operations & standard time history
  const [opsRes, histRes] = await Promise.all([
    db
      .query(
        `SELECT id, operation_code, name, standard_time_minutes, standard_time_seconds, effective_from, status
         FROM manufacturing_operations
         ORDER BY id ASC`
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT id, operation_id, product_id, version_number, standard_time_minutes, standard_time_seconds, effective_from, effective_to
         FROM operation_standard_history
         ORDER BY effective_from DESC, id DESC`
      )
      .catch(() => ({ rows: [] })),
  ]);

  const operations: Phase4SourceOperation[] = (opsRes.rows || []).map((r: any) => {
    const stdMin = Number(r.standard_time_minutes || 0);
    const stdSec = r.standard_time_seconds != null && Number(r.standard_time_seconds) > 0 ? Number(r.standard_time_seconds) : stdMin * 60;
    return {
      id: Number(r.id),
      operation_code: String(r.operation_code || ''),
      name: String(r.name || ''),
      standard_time_seconds: stdSec,
      standard_time_minutes: stdMin > 0 ? stdMin : stdSec / 60,
      effective_from: r.effective_from ? new Date(r.effective_from).toISOString() : null,
      status: String(r.status || 'active'),
    };
  });

  const standardHistory: Phase4SourceStandardHistory[] = (histRes.rows || []).map((r: any) => {
    const stdMin = Number(r.standard_time_minutes || 0);
    const stdSec = r.standard_time_seconds != null && Number(r.standard_time_seconds) > 0 ? Number(r.standard_time_seconds) : stdMin * 60;
    return {
      id: Number(r.id),
      operation_id: Number(r.operation_id),
      product_id: r.product_id != null ? Number(r.product_id) : null,
      version_number: Number(r.version_number || 1),
      standard_time_seconds: stdSec,
      standard_time_minutes: stdMin > 0 ? stdMin : stdSec / 60,
      effective_from: new Date(r.effective_from).toISOString(),
      effective_to: r.effective_to ? new Date(r.effective_to).toISOString() : null,
    };
  });

  // 4. Load assignments, work cycles, hardware events & downtime logs covering the period (with buffer for cycle start times)
  const startIso = `${filters.period_start}T00:00:00.000Z`;
  const endIso = `${filters.period_end}T23:59:59.999Z`;
  const cycleBufferStartIso = new Date(new Date(startIso).getTime() - 48 * 3600 * 1000).toISOString();

  const evParams: any[] = [cycleBufferStartIso, endIso];
  let evWhere = `COALESCE(e.cycle_completed_at, e.event_timestamp) >= $1::timestamptz AND COALESCE(e.cycle_completed_at, e.event_timestamp) <= $2::timestamptz`;
  if (filters.operation_id) {
    evParams.push(filters.operation_id);
    evWhere += ` AND e.operation_id = $${evParams.length}`;
  } else if (filters.allowed_operation_ids?.length) {
    evParams.push(filters.allowed_operation_ids);
    evWhere += ` AND e.operation_id = ANY($${evParams.length}::int[])`;
  }
  if (filters.shift_id) {
    evParams.push(filters.shift_id);
    evWhere += ` AND e.shift_id = $${evParams.length}`;
  }

  const cycParams: any[] = [cycleBufferStartIso, endIso];
  let cycWhere = `(ts.started_at <= $2::timestamptz AND (ts.completed_at IS NULL OR ts.completed_at >= $1::timestamptz))`;
  if (filters.operation_id) {
    cycParams.push(filters.operation_id);
    cycWhere += ` AND ts.operation_id = $${cycParams.length}`;
  } else if (filters.allowed_operation_ids?.length) {
    cycParams.push(filters.allowed_operation_ids);
    cycWhere += ` AND ts.operation_id = ANY($${cycParams.length}::int[])`;
  }

  const [asgRes, cycRes, evRes, dtRes] = await Promise.all([
    db
      .query(
        `SELECT a.id, a.assignment_code, a.employee_id, a.operation_id, a.product_id, a.standard_time_version_id,
                a.assignment_date, a.shift_id, COALESCE(ms.name, a.shift_name) AS shift_name, a.workstation,
                a.status, a.start_at, a.end_at
         FROM employee_operation_assignments a
         LEFT JOIN manufacturing_shifts ms ON ms.id = a.shift_id
         WHERE a.start_at <= $1::timestamptz`,
        [endIso]
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT ts.id, ts.session_code, ts.employee_id, ts.assignment_id, ts.operation_id, ts.product_id,
                ts.status, ts.started_at, ts.paused_at, ts.completed_at, ts.cancelled_at,
                ts.completed_qty, ts.excluded_pause_seconds, ts.actual_productive_seconds,
                ts.pause_history, ts.completion_event_id
         FROM task_time_sessions ts
         WHERE ${cycWhere}`,
        cycParams
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT e.id, e.event_uid, e.hardware_id, e.employee_id, e.emp_id, e.department_id, e.product_id,
                e.operation_id, e.assignment_id, e.work_cycle_id, e.shift_id, e.quantity,
                e.standard_time_snapshot_minutes, e.event_timestamp, e.cycle_started_at,
                e.cycle_completed_at, e.excluded_pause_seconds, e.actual_duration_seconds,
                e.processing_status, COALESCE(e.is_test_event, FALSE) AS is_test_event, e.exception_reason
         FROM hardware_production_events e
         WHERE ${evWhere}
         ORDER BY e.event_timestamp ASC, e.id ASC`,
        evParams
      )
      .catch(() => ({ rows: [] })),
    db
      .query(
        `SELECT id, downtime_code, employee_id, department_id, operation_id, downtime_type,
                start_at, end_at, is_approved, reason
         FROM production_downtime_logs
         WHERE start_at <= $2::timestamptz AND end_at >= $1::timestamptz`,
        [cycleBufferStartIso, endIso]
      )
      .catch(() => ({ rows: [] })),
  ]);

  const assignments: Phase4SourceAssignment[] = (asgRes.rows || []).map((r: any) => ({
    id: Number(r.id),
    assignment_code: String(r.assignment_code || ''),
    employee_id: Number(r.employee_id),
    operation_id: Number(r.operation_id),
    product_id: r.product_id != null ? Number(r.product_id) : null,
    standard_time_version_id: r.standard_time_version_id != null ? Number(r.standard_time_version_id) : null,
    assignment_date: r.assignment_date ? String(r.assignment_date).slice(0, 10) : null,
    shift_id: r.shift_id != null ? Number(r.shift_id) : null,
    shift_name: r.shift_name ? String(r.shift_name) : null,
    workstation: r.workstation ? String(r.workstation) : null,
    status: String(r.status || 'active'),
    start_at: new Date(r.start_at).toISOString(),
    end_at: r.end_at ? new Date(r.end_at).toISOString() : null,
  }));

  const workCycles: Phase4SourceCycle[] = (cycRes.rows || []).map((r: any) => ({
    id: Number(r.id),
    session_code: String(r.session_code || ''),
    employee_id: Number(r.employee_id),
    assignment_id: r.assignment_id != null ? Number(r.assignment_id) : null,
    operation_id: Number(r.operation_id),
    product_id: r.product_id != null ? Number(r.product_id) : null,
    status: String(r.status || 'running'),
    started_at: r.started_at ? new Date(r.started_at).toISOString() : null,
    paused_at: r.paused_at ? new Date(r.paused_at).toISOString() : null,
    completed_at: r.completed_at ? new Date(r.completed_at).toISOString() : null,
    cancelled_at: r.cancelled_at ? new Date(r.cancelled_at).toISOString() : null,
    completed_qty: Number(r.completed_qty || 0),
    excluded_pause_seconds: Number(r.excluded_pause_seconds || 0),
    actual_productive_seconds: r.actual_productive_seconds != null ? Number(r.actual_productive_seconds) : null,
    pause_history: r.pause_history,
    completion_event_id: r.completion_event_id != null ? Number(r.completion_event_id) : null,
  }));

  const hardwareEvents: Phase4SourceHardwareEvent[] = (evRes.rows || []).map((r: any) => ({
    id: Number(r.id),
    event_uid: String(r.event_uid || ''),
    hardware_id: String(r.hardware_id || ''),
    employee_id: r.employee_id != null ? Number(r.employee_id) : null,
    emp_id: r.emp_id ? String(r.emp_id) : null,
    department_id: r.department_id != null ? Number(r.department_id) : null,
    product_id: r.product_id != null ? Number(r.product_id) : null,
    operation_id: r.operation_id != null ? Number(r.operation_id) : null,
    assignment_id: r.assignment_id != null ? Number(r.assignment_id) : null,
    work_cycle_id: r.work_cycle_id != null ? Number(r.work_cycle_id) : null,
    shift_id: r.shift_id != null ? Number(r.shift_id) : null,
    quantity: Number(r.quantity || 1),
    standard_time_snapshot_minutes:
      r.standard_time_snapshot_minutes != null ? Number(r.standard_time_snapshot_minutes) : null,
    event_timestamp: new Date(r.event_timestamp).toISOString(),
    cycle_started_at: r.cycle_started_at ? new Date(r.cycle_started_at).toISOString() : null,
    cycle_completed_at: r.cycle_completed_at ? new Date(r.cycle_completed_at).toISOString() : null,
    excluded_pause_seconds: r.excluded_pause_seconds != null ? Number(r.excluded_pause_seconds) : null,
    actual_duration_seconds: r.actual_duration_seconds != null ? Number(r.actual_duration_seconds) : null,
    processing_status: String(r.processing_status || 'accepted'),
    is_test_event: Boolean(r.is_test_event),
    exception_reason: r.exception_reason ? String(r.exception_reason) : null,
  }));

  const downtimeLogs: Phase4SourceDowntimeLog[] = (dtRes.rows || []).map((r: any) => ({
    id: Number(r.id),
    downtime_code: String(r.downtime_code || ''),
    employee_id: r.employee_id != null ? Number(r.employee_id) : null,
    department_id: r.department_id != null ? Number(r.department_id) : null,
    operation_id: r.operation_id != null ? Number(r.operation_id) : null,
    downtime_type: String(r.downtime_type || 'other_authorised'),
    start_at: new Date(r.start_at).toISOString(),
    end_at: new Date(r.end_at).toISOString(),
    is_approved: Boolean(r.is_approved),
    reason: String(r.reason || ''),
  }));

  return runPhase4CalculationEngine({
    period_type: filters.period_type,
    period_start: filters.period_start,
    period_end: filters.period_end,
    policy,
    employees,
    operations,
    standard_history: standardHistory,
    assignments,
    work_cycles: workCycles,
    hardware_events: hardwareEvents,
    downtime_logs: downtimeLogs,
  });
}

/**
 * Transactionally persists an auditable Phase 4 calculation run, per-employee results,
 * and anomaly/review flags into PostgreSQL.
 */
export async function persistPhase4CalculationRun(
  client: DbClientLike,
  params: {
    output: Phase4CalculationEngineOutput;
    filters: Phase4QueryFilters;
    triggeredBy: string;
    triggerSource: 'manual' | 'recalculation' | 'api';
    notes?: string;
  }
): Promise<{
  run: any;
  results_count: number;
  flags_count: number;
}> {
  const { output, filters } = params;
  const runUid = `PCR-${output.period_type.toUpperCase()}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  const runRes = await client.query(
    `INSERT INTO performance_calculation_runs
     (run_uid, period_type, period_start, period_end, shift_id, department_id, team_name, line_name,
      policy_id, policy_version, policy_snapshot, triggered_by, trigger_source, notes, employee_count, flagged_count, created_at)
     VALUES ($1,$2,$3::date,$4::date,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,NOW())
     RETURNING *`,
    [
      runUid,
      output.period_type,
      output.period_start,
      output.period_end,
      filters.shift_id || null,
      filters.department_id || null,
      filters.team_name || null,
      filters.line_name || null,
      output.policy.policy_id || null,
      output.policy.version_number,
      JSON.stringify(output.policy),
      params.triggeredBy,
      params.triggerSource,
      params.notes || '',
      output.employees.length,
      output.flags.length,
    ]
  );

  const runRow = runRes.rows[0];
  const runId = Number(runRow.id);

  for (const emp of output.employees) {
    await client.query(
      `INSERT INTO performance_calculation_results
       (run_id, employee_id, emp_id, employee_name, department_id, department_name, team_name, line_name,
        hardware_id, employee_status, completed_units, completed_cycles, incomplete_cycles, excluded_events_count,
        standard_time_earned_seconds, actual_work_duration_seconds, approved_pause_seconds, unapproved_pause_seconds,
        approved_downtime_seconds, actual_productive_seconds, efficiency_pct, has_sufficient_data,
        insufficient_data_reason, performance_category, operation_breakdown, shift_breakdown,
        flag_count, has_critical_flags, calculation_status, generated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25::jsonb,$26::jsonb,$27,$28,$29,NOW())`,
      [
        runId,
        emp.employee_id,
        emp.emp_id,
        emp.employee_name,
        emp.department_id,
        emp.department_name,
        emp.team_name,
        emp.line_name,
        emp.hardware_id,
        emp.employee_status,
        emp.completed_units,
        emp.completed_cycles,
        emp.incomplete_cycles,
        emp.excluded_events_count,
        emp.standard_time_earned_seconds,
        emp.actual_work_duration_seconds,
        emp.approved_pause_seconds,
        emp.unapproved_pause_seconds,
        emp.approved_downtime_seconds,
        emp.actual_productive_seconds,
        emp.efficiency_pct,
        emp.has_sufficient_data,
        emp.insufficient_data_reason,
        emp.performance_category,
        JSON.stringify(emp.operation_breakdown),
        JSON.stringify(emp.shift_breakdown),
        emp.flag_count,
        emp.has_critical_flags,
        emp.calculation_status,
      ]
    );
  }

  for (const flag of output.flags) {
    await client.query(
      `INSERT INTO performance_calculation_flags
       (run_id, employee_id, emp_id, operation_id, assignment_id, work_cycle_id, hardware_event_id,
        flag_code, severity, flag_category, description, details, review_status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,'open',NOW())`,
      [
        runId,
        flag.employee_id,
        flag.emp_id,
        flag.operation_id,
        flag.assignment_id,
        flag.work_cycle_id,
        flag.hardware_event_id,
        flag.flag_code,
        flag.severity,
        flag.flag_category,
        flag.description,
        JSON.stringify(flag.details || {}),
      ]
    );
  }

  return {
    run: runRow,
    results_count: output.employees.length,
    flags_count: output.flags.length,
  };
}
