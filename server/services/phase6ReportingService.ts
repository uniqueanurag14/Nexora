/**
 * NEXORA ERP — Phase 6: Unified Employee Performance Reporting Service
 *
 * Strictly reuses verified Phase 4 calculation engine output (`Phase4CalculationEngineOutput`)
 * and Phase 5 dashboard aggregations (`Phase5DashboardPayload`). NEVER duplicates or invents
 * performance formulas.
 *
 * All multi-operation, department, and shift efficiency figures strictly use weighted seconds:
 *   SUM(standard_time_earned_seconds) / SUM(actual_productive_seconds) * 100
 * Insufficient/no-work employees are excluded from evaluated counts and weighted totals.
 */

import * as XLSX from 'xlsx';
import { round2 } from './manufacturingEngine';
import type {
  Phase4CalculationEngineOutput,
  Phase4EmployeeResult,
} from './performanceCalculationEngine';
import type {
  Phase5DashboardPayload,
  Phase5DatePreset,
} from './phase5DashboardService';

export type Phase6ReportType = 'employees' | 'operations' | 'departments' | 'shifts';

export interface Phase6ReportHeader {
  brand: string;
  report_name: string;
  report_type: Phase6ReportType;
  department_label: string;
  period_preset: Phase5DatePreset;
  period_start: string;
  period_end: string;
  generated_at: string;
  generated_by: string;
}

export interface Phase6ReportFooter {
  total_employees_in_scope: number;
  total_employees_evaluated: number;
  insufficient_data_employees: number;
  total_completed_units: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  overall_efficiency_pct: number | null;
}

export interface Phase6EmployeeReportRow {
  employee_id: number;
  rank: number | null;
  emp_id: string;
  employee_name: string;
  department_name: string;
  team_name: string;
  line_name: string;
  shift_names: string[];
  completed_units: number;
  completed_cycles: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
  performance_category: string;
  data_status: 'Reliable' | 'Under Review' | 'Insufficient' | 'No Work';
  has_sufficient_data: boolean;
  insufficient_data_reason: string;
  operation_mix_label: string;
}

export interface Phase6OperationReportRow {
  operation_code: string;
  operation_name: string;
  department_names: string[];
  employee_count: number;
  completed_units: number;
  effective_unit_standard_time_seconds: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
  pace_status: 'Slower Than Standard' | 'On or Above Standard' | 'Insufficient Data';
}

export interface Phase6DepartmentReportRow {
  department_name: string;
  employees_in_scope: number;
  employees_evaluated: number;
  above_standard_count: number;
  meeting_standard_count: number;
  needs_improvement_count: number;
  insufficient_data_count: number;
  completed_units: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
  performance_category: string;
}

export interface Phase6ShiftReportRow {
  shift_name: string;
  department_names: string[];
  employees_evaluated: number;
  employees_in_scope: number;
  completed_units: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
}

export interface Phase6ReportPayload {
  title: string;
  description: string;
  header: Phase6ReportHeader;
  footer: Phase6ReportFooter;
  active_report_type: Phase6ReportType;
  filter_summary: string;
  employees: Phase6EmployeeReportRow[];
  operations: Phase6OperationReportRow[];
  departments: Phase6DepartmentReportRow[];
  shifts: Phase6ShiftReportRow[];
}

export const PHASE6_PAGE_TITLE = 'Performance Reports';
export const PHASE6_PAGE_DESCRIPTION =
  'Review employee productivity, compare production efficiency and track department performance.';

export function getReportNameForType(reportType: Phase6ReportType): string {
  switch (reportType) {
    case 'operations':
      return 'Operation-wise Performance Report';
    case 'departments':
      return 'Department-wise Performance Report';
    case 'shifts':
      return 'Shift-wise Performance Report';
    case 'employees':
    default:
      return 'Employee-wise Performance Report';
  }
}

export function sanitizeReportCell(value: unknown): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  const str = String(value);
  if (str === '-') return str;
  if (/^[=+\-@\t\r]/.test(str)) return `'${str}`;
  return str;
}

function classifyBandBucket(
  efficiencyPct: number | null,
  meetingThreshold: number
): 'above' | 'meeting' | 'needs' {
  if (efficiencyPct === null || !Number.isFinite(efficiencyPct)) return 'needs';
  if (efficiencyPct >= meetingThreshold + 10) return 'above';
  if (efficiencyPct >= meetingThreshold) return 'meeting';
  return 'needs';
}

function matchesDataStatus(
  status: Phase6EmployeeReportRow['data_status'],
  filterVal?: string
): boolean {
  if (!filterVal || filterVal === 'all') return true;
  return status.toLowerCase() === filterVal.trim().toLowerCase();
}

export function buildPhase6ReportPayload(
  output: Phase4CalculationEngineOutput,
  dashboard: Phase5DashboardPayload,
  options: {
    report_type: Phase6ReportType;
    department_label?: string;
    generated_by: string;
    data_status?: string;
    filter_summary?: string;
    category_filter?: string;
    search?: string;
  }
): Phase6ReportPayload {
  const meetingThreshold = dashboard.summary.meeting_standard_threshold_pct ?? 100;
  const searchNorm = (options.search || '').trim().toLowerCase();
  const catNorm = (options.category_filter || '').trim().toLowerCase();

  // Map Phase 4 employees by ID so we can pull shift_breakdown cleanly without recalculating
  const empById = new Map<number, Phase4EmployeeResult>();
  for (const emp of output.employees) {
    empById.set(emp.employee_id, emp);
  }

  // Employee rows strictly sourced from Phase 5 ranking (already filtered by category/search) + optional data_status
  const employees: Phase6EmployeeReportRow[] = dashboard.ranking
    .filter((r) => matchesDataStatus(r.data_status, options.data_status))
    .map((r) => ({
      employee_id: r.employee_id,
      rank: r.rank,
      emp_id: r.emp_id,
      employee_name: r.employee_name,
      department_name: r.department_name || 'Unassigned',
      team_name: r.team_name || '-',
      line_name: r.line_name || '-',
      shift_names: r.shift_names || [],
      completed_units: r.completed_units,
      completed_cycles: r.completed_cycles,
      standard_time_earned_seconds: r.standard_time_earned_seconds,
      standard_time_earned_minutes: r.standard_time_earned_minutes,
      actual_productive_seconds: r.actual_productive_seconds,
      actual_productive_minutes: r.actual_productive_minutes,
      efficiency_pct: r.efficiency_pct,
      performance_category: r.performance_category,
      data_status: r.data_status,
      has_sufficient_data: r.has_sufficient_data,
      insufficient_data_reason: r.insufficient_data_reason || '',
      operation_mix_label: r.operation_mix
        .map((o) => `${o.operation_code}: ${o.completed_units}`)
        .join(', '),
    }));

  // Track the exact set of employee IDs matching the active combined filters
  const activeEmployeeIds = new Set(employees.map((e) => e.employee_id));
  const useFilteredEmployeeSubset =
    Boolean(options.data_status && options.data_status !== 'all') ||
    Boolean(catNorm && catNorm !== 'all') ||
    Boolean(searchNorm);

  // Footer totals strictly sum seconds across evaluated employees (excluding insufficient/no-work)
  let totalEvaluated = 0;
  let insufficientCount = 0;
  let totalUnits = 0;
  let totalStdSec = 0;
  let totalProdSec = 0;

  for (const e of employees) {
    if (e.has_sufficient_data && e.actual_productive_seconds > 0) {
      totalEvaluated += 1;
      totalUnits += e.completed_units;
      totalStdSec += e.standard_time_earned_seconds;
      totalProdSec += e.actual_productive_seconds;
    } else {
      insufficientCount += 1;
    }
  }

  const footer: Phase6ReportFooter = {
    total_employees_in_scope: employees.length,
    total_employees_evaluated: totalEvaluated,
    insufficient_data_employees: insufficientCount,
    total_completed_units: totalUnits,
    standard_time_earned_seconds: round2(totalStdSec),
    standard_time_earned_minutes: round2(totalStdSec / 60),
    actual_productive_seconds: round2(totalProdSec),
    actual_productive_minutes: round2(totalProdSec / 60),
    overall_efficiency_pct: totalProdSec > 0 ? round2((totalStdSec / totalProdSec) * 100) : null,
  };

  // Operation-wise rows directly from Phase 5 dashboard payload
  const operations: Phase6OperationReportRow[] = dashboard.operations.map((op) => ({
    operation_code: op.operation_code,
    operation_name: op.operation_name,
    department_names: op.department_names || [],
    employee_count: op.employee_count,
    completed_units: op.completed_units,
    effective_unit_standard_time_seconds: op.effective_unit_standard_time_seconds,
    standard_time_earned_seconds: op.standard_time_earned_seconds,
    standard_time_earned_minutes: op.standard_time_earned_minutes,
    actual_productive_seconds: op.actual_productive_seconds,
    actual_productive_minutes: op.actual_productive_minutes,
    efficiency_pct: op.efficiency_pct,
    pace_status:
      op.efficiency_pct === null
        ? 'Insufficient Data'
        : op.taking_longer_than_standard
        ? 'Slower Than Standard'
        : 'On or Above Standard',
  }));

  // Department-wise rows enriched with Above / Meeting / Needs Improvement / Insufficient counts
  const deptCounts = new Map<
    string,
    { above: number; meeting: number; needs: number; insufficient: number; total: number }
  >();
  const sourceEmployeesForAgg = useFilteredEmployeeSubset
    ? output.employees.filter((e) => activeEmployeeIds.has(e.employee_id))
    : output.employees;

  for (const emp of sourceEmployeesForAgg) {
    const key = emp.department_name || 'Unassigned';
    const bucket = deptCounts.get(key) || { above: 0, meeting: 0, needs: 0, insufficient: 0, total: 0 };
    bucket.total += 1;
    if (!emp.has_sufficient_data || emp.efficiency_pct === null) {
      bucket.insufficient += 1;
    } else {
      const cat = classifyBandBucket(emp.efficiency_pct, meetingThreshold);
      if (cat === 'above') bucket.above += 1;
      else if (cat === 'meeting') bucket.meeting += 1;
      else bucket.needs += 1;
    }
    deptCounts.set(key, bucket);
  }

  const departments: Phase6DepartmentReportRow[] = dashboard.departments.map((d) => {
    const name = d.department_name || 'Unassigned';
    const counts = deptCounts.get(name) || {
      above: 0,
      meeting: 0,
      needs: 0,
      insufficient: Math.max(0, d.employee_count - d.evaluated_employee_count),
      total: d.employee_count,
    };
    return {
      department_name: name,
      employees_in_scope: d.employee_count,
      employees_evaluated: d.evaluated_employee_count,
      above_standard_count: counts.above,
      meeting_standard_count: counts.meeting,
      needs_improvement_count: counts.needs,
      insufficient_data_count: counts.insufficient,
      completed_units: d.completed_units,
      standard_time_earned_seconds: d.standard_time_earned_seconds,
      standard_time_earned_minutes: d.standard_time_earned_minutes,
      actual_productive_seconds: d.actual_productive_seconds,
      actual_productive_minutes: d.actual_productive_minutes,
      efficiency_pct: d.efficiency_pct,
      performance_category: d.performance_category,
    };
  });

  // Shift-wise aggregation strictly summing seconds across employees' shift_breakdown
  const shiftMap = new Map<
    string,
    {
      shift_name: string;
      departments: Set<string>;
      evaluatedEmpIds: Set<number>;
      scopeEmpIds: Set<number>;
      completed_units: number;
      std_sec: number;
      prod_sec: number;
    }
  >();

  for (const row of employees) {
    const src = empById.get(row.employee_id);
    if (!src) continue;
    const shifts = src.shift_breakdown || [];
    for (const s of shifts) {
      const sName = s.shift_name || 'Unassigned Shift';
      const entry = shiftMap.get(sName) || {
        shift_name: sName,
        departments: new Set<string>(),
        evaluatedEmpIds: new Set<number>(),
        scopeEmpIds: new Set<number>(),
        completed_units: 0,
        std_sec: 0,
        prod_sec: 0,
      };
      if (src.department_name) entry.departments.add(src.department_name);
      entry.scopeEmpIds.add(src.employee_id);
      if (src.has_sufficient_data && s.actual_productive_seconds > 0) {
        entry.evaluatedEmpIds.add(src.employee_id);
        entry.completed_units += Number(s.completed_units || 0);
        entry.std_sec += Number(s.standard_time_earned_seconds || 0);
        entry.prod_sec += Number(s.actual_productive_seconds || 0);
      }
      shiftMap.set(sName, entry);
    }
  }

  const shifts: Phase6ShiftReportRow[] = Array.from(shiftMap.values())
    .map((s) => ({
      shift_name: s.shift_name,
      department_names: Array.from(s.departments).sort(),
      employees_evaluated: s.evaluatedEmpIds.size,
      employees_in_scope: s.scopeEmpIds.size,
      completed_units: s.completed_units,
      standard_time_earned_seconds: round2(s.std_sec),
      standard_time_earned_minutes: round2(s.std_sec / 60),
      actual_productive_seconds: round2(s.prod_sec),
      actual_productive_minutes: round2(s.prod_sec / 60),
      efficiency_pct: s.prod_sec > 0 ? round2((s.std_sec / s.prod_sec) * 100) : null,
    }))
    .sort((a, b) => a.shift_name.localeCompare(b.shift_name));

  // Resolve department label for Report Header
  const distinctDepts = Array.from(
    new Set(employees.map((e) => e.department_name).filter((n) => n && n !== 'Unassigned'))
  );
  const departmentLabel =
    options.department_label ||
    (distinctDepts.length === 1 ? distinctDepts[0] : 'All Authorized Departments');

  return {
    title: PHASE6_PAGE_TITLE,
    description: PHASE6_PAGE_DESCRIPTION,
    header: {
      brand: 'NEXORA',
      report_name: getReportNameForType(options.report_type),
      report_type: options.report_type,
      department_label: departmentLabel,
      period_preset: dashboard.period_preset,
      period_start: output.period_start,
      period_end: output.period_end,
      generated_at: new Date().toISOString(),
      generated_by: options.generated_by,
    },
    footer,
    active_report_type: options.report_type,
    filter_summary: options.filter_summary || 'Standard Period Report',
    employees,
    operations,
    departments,
    shifts,
  };
}

/**
 * Converts a Phase 6 report section into safe, human-readable export rows.
 * Strictly omits internal database IDs, permission codes, and private account details.
 */
export function buildPhase6ExportTable(
  report: Phase6ReportPayload,
  reportType: Phase6ReportType
): {
  sheetName: string;
  rows: Record<string, string | number>[];
  pdfHeaders: string[];
  pdfRows: string[][];
} {
  if (reportType === 'operations') {
    const rows = report.operations.map((op) => ({
      'Operation Code': op.operation_code,
      'Operation Name': op.operation_name,
      Departments: op.department_names.join(', ') || '-',
      'Employees Performing': op.employee_count,
      'Standard Time (s)': op.effective_unit_standard_time_seconds,
      'Completed Units': op.completed_units,
      'Standard Time Earned (min)': op.standard_time_earned_minutes,
      'Actual Productive Time (min)': op.actual_productive_minutes,
      'Efficiency (%)': op.efficiency_pct !== null ? `${op.efficiency_pct}%` : 'Insufficient Data',
      'Pace Status': op.pace_status,
    }));
    const pdfHeaders = ['Code', 'Operation', 'Emps', 'Std(s)', 'Units', 'Earned(m)', 'Actual(m)', 'Eff%', 'Status'];
    const pdfRows = report.operations.map((op) => [
      op.operation_code,
      op.operation_name.slice(0, 20),
      String(op.employee_count),
      String(op.effective_unit_standard_time_seconds),
      String(op.completed_units),
      String(op.standard_time_earned_minutes),
      String(op.actual_productive_minutes),
      op.efficiency_pct !== null ? `${op.efficiency_pct}%` : 'Insuff.',
      op.pace_status === 'Slower Than Standard' ? 'Slower' : op.pace_status === 'Insufficient Data' ? 'Insuff.' : 'On Std',
    ]);
    return { sheetName: 'Operation Performance', rows, pdfHeaders, pdfRows };
  }

  if (reportType === 'departments') {
    const rows = report.departments.map((d) => ({
      Department: d.department_name,
      'Employees In Scope': d.employees_in_scope,
      'Employees Evaluated': d.employees_evaluated,
      'Above Standard': d.above_standard_count,
      'Meeting Standard': d.meeting_standard_count,
      'Needs Improvement': d.needs_improvement_count,
      'Insufficient Data': d.insufficient_data_count,
      'Completed Units': d.completed_units,
      'Standard Time Earned (min)': d.standard_time_earned_minutes,
      'Actual Productive Time (min)': d.actual_productive_minutes,
      'Weighted Efficiency (%)': d.efficiency_pct !== null ? `${d.efficiency_pct}%` : 'Insufficient Data',
      Category: d.performance_category,
    }));
    const pdfHeaders = ['Department', 'Eval/Tot', 'Above', 'Meet', 'Needs', 'Insuff', 'Units', 'Eff%'];
    const pdfRows = report.departments.map((d) => [
      d.department_name.slice(0, 18),
      `${d.employees_evaluated}/${d.employees_in_scope}`,
      String(d.above_standard_count),
      String(d.meeting_standard_count),
      String(d.needs_improvement_count),
      String(d.insufficient_data_count),
      String(d.completed_units),
      d.efficiency_pct !== null ? `${d.efficiency_pct}%` : 'Insuff.',
    ]);
    return { sheetName: 'Department Performance', rows, pdfHeaders, pdfRows };
  }

  if (reportType === 'shifts') {
    const rows = report.shifts.map((s) => ({
      Shift: s.shift_name,
      Departments: s.department_names.join(', ') || '-',
      'Employees Evaluated': s.employees_evaluated,
      'Employees In Scope': s.employees_in_scope,
      'Completed Units': s.completed_units,
      'Standard Time Earned (min)': s.standard_time_earned_minutes,
      'Actual Productive Time (min)': s.actual_productive_minutes,
      'Weighted Efficiency (%)': s.efficiency_pct !== null ? `${s.efficiency_pct}%` : 'Insufficient Data',
    }));
    const pdfHeaders = ['Shift', 'Departments', 'Eval/Tot', 'Units', 'Earned(m)', 'Actual(m)', 'Eff%'];
    const pdfRows = report.shifts.map((s) => [
      s.shift_name.slice(0, 18),
      (s.department_names.join(', ') || '-').slice(0, 20),
      `${s.employees_evaluated}/${s.employees_in_scope}`,
      String(s.completed_units),
      String(s.standard_time_earned_minutes),
      String(s.actual_productive_minutes),
      s.efficiency_pct !== null ? `${s.efficiency_pct}%` : 'Insuff.',
    ]);
    return { sheetName: 'Shift Performance', rows, pdfHeaders, pdfRows };
  }

  const rows = report.employees.map((e) => ({
    'Employee ID': e.emp_id,
    'Employee Name': e.employee_name,
    Department: e.department_name,
    Team: e.team_name,
    Line: e.line_name,
    Shifts: e.shift_names.join(', ') || '-',
    'Completed Units': e.completed_units,
    'Operation Mix': e.operation_mix_label || '-',
    'Standard Time Earned (min)': e.standard_time_earned_minutes,
    'Actual Productive Time (min)': e.actual_productive_minutes,
    'Efficiency (%)': e.efficiency_pct !== null ? `${e.efficiency_pct}%` : 'Insufficient Data',
    Category: e.performance_category,
    'Data Status': e.data_status,
  }));
  const pdfHeaders = ['Emp ID', 'Employee', 'Dept', 'Units', 'Earned(m)', 'Actual(m)', 'Eff%', 'Category'];
  const pdfRows = report.employees.map((e) => [
    e.emp_id,
    e.employee_name.slice(0, 18),
    e.department_name.slice(0, 12),
    String(e.completed_units),
    String(e.standard_time_earned_minutes),
    String(e.actual_productive_minutes),
    e.efficiency_pct !== null ? `${e.efficiency_pct}%` : 'Insuff.',
    e.performance_category.slice(0, 15),
  ]);
  return { sheetName: 'Employee Performance', rows, pdfHeaders, pdfRows };
}

function getFooterSummaryLines(footer: Phase6ReportFooter): Array<[string, string | number]> {
  return [
    ['Total Employees Evaluated', footer.total_employees_evaluated],
    ['Insufficient Data Employees', footer.insufficient_data_employees],
    ['Total Completed Work Units', footer.total_completed_units],
    ['Total Standard Time Earned (min)', footer.standard_time_earned_minutes],
    ['Total Actual Productive Time (min)', footer.actual_productive_minutes],
    [
      'Overall Production Efficiency',
      footer.overall_efficiency_pct !== null ? `${footer.overall_efficiency_pct}%` : 'Insufficient Data',
    ],
  ];
}

export function buildPhase6CsvBuffer(
  header: Phase6ReportHeader,
  footer: Phase6ReportFooter,
  rows: Record<string, string | number>[]
): Buffer {
  const encodeCsv = (val: unknown): string => {
    const safe = String(sanitizeReportCell(val));
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };

  const lines: string[] = [
    ['Brand', header.brand].map(encodeCsv).join(','),
    ['Report Name', header.report_name].map(encodeCsv).join(','),
    ['Department', header.department_label].map(encodeCsv).join(','),
    ['Reporting Period', `${header.period_start} to ${header.period_end}`].map(encodeCsv).join(','),
    ['Generation Date', header.generated_at].map(encodeCsv).join(','),
    ['Generated By', header.generated_by].map(encodeCsv).join(','),
    '',
  ];

  if (rows.length > 0) {
    const cols = Object.keys(rows[0]);
    lines.push(cols.map(encodeCsv).join(','));
    for (const r of rows) {
      lines.push(cols.map((c) => encodeCsv(r[c])).join(','));
    }
  } else {
    lines.push(encodeCsv('No performance records matched the selected filters.'));
  }

  lines.push('');
  lines.push(['Report Totals Summary', 'Value'].map(encodeCsv).join(','));
  for (const [label, value] of getFooterSummaryLines(footer)) {
    lines.push([label, value].map(encodeCsv).join(','));
  }

  return Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');
}

export function buildPhase6XlsxBuffer(
  header: Phase6ReportHeader,
  footer: Phase6ReportFooter,
  sheetName: string,
  rows: Record<string, string | number>[]
): Buffer {
  const aoa: Array<Array<string | number>> = [
    [header.brand, header.report_name],
    ['Department', header.department_label],
    ['Reporting Period', `${header.period_start} to ${header.period_end}`],
    ['Generation Date', header.generated_at],
    ['Generated By', header.generated_by],
    [],
  ];

  if (rows.length > 0) {
    const cols = Object.keys(rows[0]);
    aoa.push(cols.map((c) => sanitizeReportCell(c)));
    for (const r of rows) {
      aoa.push(cols.map((c) => sanitizeReportCell(r[c])));
    }
  } else {
    aoa.push(['No performance records matched the selected filters.']);
  }

  aoa.push([]);
  aoa.push(['Report Totals Summary', 'Value']);
  for (const [label, value] of getFooterSummaryLines(footer)) {
    aoa.push([sanitizeReportCell(label), sanitizeReportCell(value)]);
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildPhase6PdfBuffer(
  header: Phase6ReportHeader,
  footer: Phase6ReportFooter,
  headers: string[],
  rows: string[][]
): Buffer {
  const esc = (s: string) =>
    String(s || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const linesPerPage = 36;
  const allRows = rows.length > 0 ? rows : [['No performance records matched the selected filters.']];
  const pages: string[][][] = [];
  for (let i = 0; i < allRows.length; i += linesPerPage) {
    pages.push(allRows.slice(i, i + linesPerPage));
  }

  const objects: string[] = [];
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push('');
  objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');
  objects.push('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj');

  const effText =
    footer.overall_efficiency_pct !== null ? `${footer.overall_efficiency_pct}%` : 'Insufficient Data';
  const pageObjIds: number[] = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const pageRows = pages[pIdx];
    const lines: string[] = ['BT'];
    lines.push(`/F2 13 Tf 36 802 Td (${esc(`${header.brand} - ${header.report_name}`)}) Tj`);
    lines.push(
      `/F1 8 Tf 0 -15 Td (${esc(
        `Department: ${header.department_label}  |  Period: ${header.period_start} to ${header.period_end}  |  Page ${pIdx + 1} of ${pages.length}`
      )}) Tj`
    );
    lines.push(
      `/F1 8 Tf 0 -12 Td (${esc(`Generated: ${header.generated_at}  |  Generated By: ${header.generated_by}`)}) Tj`
    );
    lines.push(`/F2 8 Tf 0 -20 Td (${esc(headers.join('  |  ').slice(0, 128))}) Tj`);
    lines.push('/F1 8 Tf');
    for (const r of pageRows) {
      lines.push(`0 -14 Td (${esc(r.join('  |  ').slice(0, 132))}) Tj`);
    }

    if (pIdx === pages.length - 1) {
      lines.push(`/F2 8 Tf 0 -22 Td (${esc('--- REPORT TOTALS SUMMARY ---')}) Tj`);
      lines.push(
        `/F1 8 Tf 0 -14 Td (${esc(
          `Employees Evaluated: ${footer.total_employees_evaluated} (Insufficient: ${footer.insufficient_data_employees})  |  Completed Units: ${footer.total_completed_units}`
        )}) Tj`
      );
      lines.push(
        `/F1 8 Tf 0 -13 Td (${esc(
          `Std Time Earned: ${footer.standard_time_earned_minutes} min  |  Actual Productive: ${footer.actual_productive_minutes} min  |  Overall Efficiency: ${effText}`
        )}) Tj`
      );
    }

    lines.push('ET');
    const streamData = lines.join('\n');
    const contentObjId = objects.length + 1;
    objects.push(
      `${contentObjId} 0 obj << /Length ${Buffer.byteLength(streamData, 'utf8')} >> stream\n${streamData}\nendstream endobj`
    );
    const pageObjId = objects.length + 1;
    objects.push(
      `${pageObjId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >> endobj`
    );
    pageObjIds.push(pageObjId);
  }

  objects[1] = `2 0 obj << /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >> endobj`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}
