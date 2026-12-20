import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Bell,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Filter,
  GitCompare,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { Phase5TrendCharts, type Phase5TrendsProp } from '../components/operations/Phase5TrendCharts';

interface EmployeePerformanceDashboardPageProps {
  onNavigate?: (route: string) => void;
}

type DatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'custom';

type LowerTab = 'operations' | 'departments' | 'flags';

function formatMinutesAndSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '—';
  const s = Number(seconds);
  return `${(s / 60).toFixed(2)}m (${Math.round(s)}s)`;
}

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function categoryBadgeClass(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('above') || c.includes('exceed') || c.includes('top') || c.includes('excellent')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60';
  }
  if (c.includes('meeting') || c.includes('standard') || c.includes('good')) {
    return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60';
  }
  if (c.includes('needs') || c.includes('below') || c.includes('low')) {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
}

function dataStatusBadgeClass(status: string): string {
  if (status === 'Reliable') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60';
  }
  if (status === 'Under Review') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
}

export const EmployeePerformanceDashboardPage: React.FC<EmployeePerformanceDashboardPageProps> = ({
  onNavigate,
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;

  const [filters, setFilters] = useState({
    period_preset: 'this_month' as DatePreset,
    start_date: monthStart,
    end_date: today,
    department_id: '',
    employee_id: '',
    team_name: '',
    line_name: '',
    operation_id: '',
    shift_id: '',
    category: 'all',
    search: '',
  });

  const [dashboard, setDashboard] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [lowerTab, setLowerTab] = useState<LowerTab>('operations');

  // Compare selection state (2..6 employee IDs)
  const [selectedCompareIds, setSelectedCompareIds] = useState<number[]>([]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareData, setCompareData] = useState<any | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);

  // Employee Detail modal state
  const [detailEmpId, setDetailEmpId] = useState<number | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<any | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Operation employee comparison modal state
  const [selectedOperationModal, setSelectedOperationModal] = useState<any | null>(null);

  const buildApiParams = useCallback(
    (overrideCategory?: string) => ({
      period_preset: filters.period_preset,
      start_date: filters.period_preset === 'custom' ? filters.start_date : undefined,
      end_date: filters.period_preset === 'custom' ? filters.end_date : undefined,
      department_id: filters.department_id ? Number(filters.department_id) : undefined,
      employee_id: filters.employee_id ? Number(filters.employee_id) : undefined,
      team_name: filters.team_name || undefined,
      line_name: filters.line_name || undefined,
      operation_id: filters.operation_id ? Number(filters.operation_id) : undefined,
      shift_id: filters.shift_id ? Number(filters.shift_id) : undefined,
      category: overrideCategory !== undefined ? overrideCategory : filters.category,
      search: filters.search.trim() || undefined,
    }),
    [filters]
  );

  const loadDashboard = useCallback(
    async (overrideCategory?: string) => {
      setLoading(true);
      setError(null);
      const res = await api.operationsEngine.phase5.getDashboard(buildApiParams(overrideCategory));
      if (res.success && res.data) {
        setDashboard(res.data);
        const perms = res.data.permissions || {};
        if (lowerTab === 'operations' && !perms.can_view_operations) {
          if (perms.can_view_departments) setLowerTab('departments');
          else if (perms.can_view_flags) setLowerTab('flags');
        } else if (lowerTab === 'departments' && !perms.can_view_departments) {
          if (perms.can_view_operations) setLowerTab('operations');
          else if (perms.can_view_flags) setLowerTab('flags');
        }
      } else {
        setError(res.message || 'Unable to load Employee Performance dashboard.');
      }
      setLoading(false);
    },
    [buildApiParams, lowerTab]
  );

  useEffect(() => {
    void loadDashboard();
  }, [
    filters.period_preset,
    filters.department_id,
    filters.employee_id,
    filters.team_name,
    filters.line_name,
    filters.operation_id,
    filters.shift_id,
    filters.category,
  ]);

  const handleToggleSummaryCategory = (cat: string) => {
    const next = filters.category === cat ? 'all' : cat;
    setFilters((prev) => ({ ...prev, category: next }));
  };

  const handleClearFilters = () => {
    setFilters({
      period_preset: 'this_month',
      start_date: monthStart,
      end_date: today,
      department_id: '',
      employee_id: '',
      team_name: '',
      line_name: '',
      operation_id: '',
      shift_id: '',
      category: 'all',
      search: '',
    });
  };

  const openEmployeeDetail = async (employeeId: number) => {
    setDetailEmpId(employeeId);
    setDetailLoading(true);
    setDetailError(null);
    setDetailData(null);
    const res = await api.operationsEngine.phase5.getEmployeeDetail(employeeId, {
      period_preset: filters.period_preset,
      start_date: filters.period_preset === 'custom' ? filters.start_date : undefined,
      end_date: filters.period_preset === 'custom' ? filters.end_date : undefined,
      operation_id: filters.operation_id ? Number(filters.operation_id) : undefined,
      shift_id: filters.shift_id ? Number(filters.shift_id) : undefined,
    });
    if (res.success && res.data) {
      setDetailData(res.data);
    } else {
      setDetailError(res.message || 'Failed to load employee details.');
    }
    setDetailLoading(false);
  };

  const toggleCompareEmployee = (employeeId: number) => {
    setSelectedCompareIds((prev) => {
      if (prev.includes(employeeId)) return prev.filter((id) => id !== employeeId);
      if (prev.length >= 6) return prev;
      return [...prev, employeeId];
    });
  };

  const openCompareModal = async (idsToCompare?: number[]) => {
    const targetIds = idsToCompare || selectedCompareIds;
    if (targetIds.length < 2) return;
    setCompareModalOpen(true);
    setCompareLoading(true);
    setCompareError(null);
    setCompareData(null);
    const res = await api.operationsEngine.phase5.compareEmployees(targetIds, {
      period_preset: filters.period_preset,
      start_date: filters.period_preset === 'custom' ? filters.start_date : undefined,
      end_date: filters.period_preset === 'custom' ? filters.end_date : undefined,
      operation_id: filters.operation_id ? Number(filters.operation_id) : undefined,
      shift_id: filters.shift_id ? Number(filters.shift_id) : undefined,
    });
    if (res.success && res.data) {
      setCompareData(res.data);
    } else {
      setCompareError(res.message || 'Failed to load employee comparison.');
    }
    setCompareLoading(false);
  };

  const handleExport = async (format: 'xlsx' | 'csv' | 'pdf') => {
    const reportType: 'employees' | 'operations' | 'departments' =
      lowerTab === 'operations' && dashboard?.permissions?.can_view_operations
        ? 'operations'
        : lowerTab === 'departments' && dashboard?.permissions?.can_view_departments
        ? 'departments'
        : 'employees';
    setExporting(format);
    setExportError(null);
    try {
      await api.operationsEngine.phase5.exportReport(format, reportType, buildApiParams());
    } catch (err: any) {
      setExportError(err?.message || `Failed to export ${format.toUpperCase()} report.`);
    } finally {
      setExporting(null);
    }
  };

  const perms = dashboard?.permissions || {};
  const summary = dashboard?.summary;
  const options = dashboard?.filter_options || {
    departments: [],
    employees: [],
    operations: [],
    shifts: [],
    teams: [],
    lines: [],
  };

  const policyCategories: string[] = useMemo(() => {
    const list = dashboard?.policy?.efficiency_categories || [];
    return list.map((c: any) => String(c.label)).filter(Boolean);
  }, [dashboard]);

  const trends: Phase5TrendsProp = dashboard?.trends || {
    daily: [],
    weekly: [],
    monthly: [],
    by_employee: [],
    by_operation: [],
  };

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Employee Performance
            </h1>
            {dashboard?.period_start && dashboard?.period_end && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                {dashboard.period_start} to {dashboard.period_end}
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Monitor production efficiency, compare employee performance and identify improvement opportunities.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {perms.can_compare && selectedCompareIds.length >= 2 && (
            <button
              type="button"
              onClick={() => void openCompareModal()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Compare ({selectedCompareIds.length})</span>
            </button>
          )}

          {perms.can_export && (
            <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-x divide-slate-200 dark:divide-slate-700">
              {(['xlsx', 'csv', 'pdf'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={loading || Boolean(exporting)}
                  onClick={() => void handleExport(fmt)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>{exporting === fmt ? '...' : fmt.toUpperCase()}</span>
                </button>
              ))}
            </div>
          )}

          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('/workforce/operations-engine/rewards')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
            >
              <span>Calculation Engine</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Global Error / Export Error Banners */}
      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 flex items-center gap-2.5 text-xs text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {exportError && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 flex items-center justify-between text-xs text-amber-800 dark:text-amber-200">
          <span>{exportError}</span>
          <button type="button" onClick={() => setExportError(null)} className="underline ml-3">
            Dismiss
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-400 mr-1">
              <Filter className="w-3.5 h-3.5" />
              Period:
            </span>
            {(
              [
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['this_week', 'This Week'],
                ['last_week', 'Last Week'],
                ['this_month', 'This Month'],
                ['last_month', 'Last Month'],
                ['custom', 'Custom Date Range'],
              ] as Array<[DatePreset, string]>
            ).map(([presetKey, label]) => (
              <button
                key={presetKey}
                type="button"
                onClick={() => setFilters((prev) => ({ ...prev, period_preset: presetKey }))}
                className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                  filters.period_preset === presetKey
                    ? 'bg-sky-600 border-sky-600 text-white'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleClearFilters}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 underline"
          >
            Reset Filters
          </button>
        </div>

        {filters.period_preset === 'custom' && (
          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Start Date
              </label>
              <input
                type="date"
                value={filters.start_date}
                onChange={(e) => setFilters((prev) => ({ ...prev, start_date: e.target.value }))}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                End Date
              </label>
              <input
                type="date"
                value={filters.end_date}
                onChange={(e) => setFilters((prev) => ({ ...prev, end_date: e.target.value }))}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
            >
              Apply Range
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
          {dashboard?.scope?.mode !== 'self' && (
            <select
              aria-label="Filter by Department"
              value={filters.department_id}
              onChange={(e) => setFilters((prev) => ({ ...prev, department_id: e.target.value }))}
              className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="">All Authorized Departments</option>
              {options.departments.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}

          {dashboard?.scope?.mode !== 'self' && (
            <select
              aria-label="Filter by Employee"
              value={filters.employee_id}
              onChange={(e) => setFilters((prev) => ({ ...prev, employee_id: e.target.value }))}
              className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="">All Authorized Employees</option>
              {options.employees.map((e: any) => (
                <option key={e.id} value={e.id}>
                  {e.full_name} ({e.emp_id})
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filter by Operation"
            value={filters.operation_id}
            onChange={(e) => setFilters((prev) => ({ ...prev, operation_id: e.target.value }))}
            className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="">All Operations</option>
            {options.operations.map((op: any) => (
              <option key={op.id} value={op.id}>
                {op.operation_code} — {op.operation_name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Shift"
            value={filters.shift_id}
            onChange={(e) => setFilters((prev) => ({ ...prev, shift_id: e.target.value }))}
            className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="">All Shifts</option>
            {options.shifts.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Team"
            value={filters.team_name}
            onChange={(e) => setFilters((prev) => ({ ...prev, team_name: e.target.value }))}
            className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="">All Teams</option>
            {options.teams.map((t: string) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Line"
            value={filters.line_name}
            onChange={(e) => setFilters((prev) => ({ ...prev, line_name: e.target.value }))}
            className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="">All Lines / Workstations</option>
            {options.lines.map((l: string) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Performance Category"
            value={filters.category}
            onChange={(e) => setFilters((prev) => ({ ...prev, category: e.target.value }))}
            className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="all">All Categories</option>
            <option value="evaluated">Evaluated (Reliable)</option>
            <option value="above_standard">Above Standard (&gt;100%)</option>
            <option value="meeting_standard">Meeting Standard</option>
            <option value="needs_improvement">Needs Improvement</option>
            <option value="under_review">Under Review</option>
            <option value="insufficient_data">Insufficient Data</option>
            {policyCategories.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadDashboard();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
              placeholder="Search by employee name, employee ID, department, team, or production line..."
              className="w-full pl-8 pr-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            Search
          </button>
        </form>
      </section>

      {/* Top Section: 8 Verified Summary KPI Cards (Interactive Category Toggles) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <SummaryKpiCard
          label="Employees Evaluated"
          value={summary ? String(summary.employees_evaluated) : '—'}
          subtext={
            summary
              ? `${summary.employees_in_scope} in scope · ${summary.insufficient_data_employees} insufficient excluded`
              : 'Loading...'
          }
          active={filters.category === 'evaluated'}
          onClick={() => handleToggleSummaryCategory('evaluated')}
          icon={Users}
        />

        <SummaryKpiCard
          label="Average Production Efficiency"
          value={
            summary
              ? summary.average_production_efficiency_pct !== null
                ? `${summary.average_production_efficiency_pct}%`
                : 'Insufficient Data'
              : '—'
          }
          subtext="Weighted: Standard Earned / Actual Productive"
          accent={
            summary?.average_production_efficiency_pct === null
              ? 'neutral'
              : summary?.average_production_efficiency_pct >= 100
              ? 'emerald'
              : 'amber'
          }
          icon={TrendingUp}
        />

        <SummaryKpiCard
          label="Above Standard (>100%)"
          value={summary ? String(summary.above_standard_count) : '—'}
          subtext="Exceeding approved standard time"
          active={filters.category === 'above_standard'}
          onClick={() => handleToggleSummaryCategory('above_standard')}
          accent="emerald"
          icon={Award}
        />

        <SummaryKpiCard
          label="Meeting Standard"
          value={summary ? String(summary.meeting_standard_count) : '—'}
          subtext={
            summary
              ? `At or above ${summary.meeting_standard_threshold_pct}% threshold`
              : 'Approved standard threshold'
          }
          active={filters.category === 'meeting_standard'}
          onClick={() => handleToggleSummaryCategory('meeting_standard')}
          accent="sky"
          icon={CheckCircle2}
        />

        <SummaryKpiCard
          label="Needs Improvement"
          value={summary ? String(summary.needs_improvement_count) : '—'}
          subtext="Below approved threshold"
          active={filters.category === 'needs_improvement'}
          onClick={() => handleToggleSummaryCategory('needs_improvement')}
          accent="amber"
          icon={AlertTriangle}
        />

        <SummaryKpiCard
          label="Total Completed Work"
          value={summary ? String(summary.total_completed_work) : '—'}
          subtext="Verified completed work units"
          icon={Layers}
        />

        <SummaryKpiCard
          label="Standard Time Earned"
          value={summary ? `${summary.standard_time_earned_minutes}m` : '—'}
          subtext={summary ? `${Math.round(summary.standard_time_earned_seconds)} seconds total` : '—'}
          icon={Clock}
        />

        <SummaryKpiCard
          label="Actual Productive Time"
          value={summary ? `${summary.actual_productive_minutes}m` : '—'}
          subtext={summary ? `${Math.round(summary.actual_productive_seconds)} seconds total` : '—'}
          icon={Clock}
        />
      </section>

      {/* Middle Section: Employee Ranking + Companion Insights / Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Employee Ranking Table */}
        {perms.can_view_employees && (
          <section className="xl:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Employee Performance Ranking
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Fair comparison normalized by operation standard times. Tied efficiencies share rank.
                </p>
              </div>
              {perms.can_compare && (
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {selectedCompareIds.length}/6 selected to compare
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                    {perms.can_compare && <th className="py-2.5 px-3 font-semibold w-8">Cmp</th>}
                    <th className="py-2.5 px-3 font-semibold">Rank</th>
                    <th className="py-2.5 px-3 font-semibold">Employee</th>
                    <th className="py-2.5 px-3 font-semibold">Department / Team</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Units</th>
                    <th className="py-2.5 px-3 font-semibold">Operation Mix</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Std Earned</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actual Prod.</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Efficiency</th>
                    <th className="py-2.5 px-3 font-semibold">Category &amp; Status</th>
                    {perms.can_view_employee_details && <th className="py-2.5 px-3 font-semibold text-right">View</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {loading && !dashboard ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-500 dark:text-slate-400">
                        Loading employee performance ranking...
                      </td>
                    </tr>
                  ) : (dashboard?.ranking || []).length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-500 dark:text-slate-400">
                        No employee performance records match the current scope and filters.
                      </td>
                    </tr>
                  ) : (
                    (dashboard?.ranking || []).map((row: any) => {
                      const isChecked = selectedCompareIds.includes(row.employee_id);
                      const opMixSummary =
                        row.operation_mix?.length > 0
                          ? row.operation_mix
                              .map((o: any) => `${o.operation_code} (${o.completed_units})`)
                              .join(', ')
                          : 'No completed ops';
                      return (
                        <tr
                          key={row.employee_id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          {perms.can_compare && (
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                aria-label={`Select ${row.employee_name} for comparison`}
                                onChange={() => toggleCompareEmployee(row.employee_id)}
                                className="rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
                              />
                            </td>
                          )}
                          <td className="py-2.5 px-3 font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {row.rank !== null ? `#${row.rank}` : '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            {perms.can_view_employee_details ? (
                              <button
                                type="button"
                                onClick={() => void openEmployeeDetail(row.employee_id)}
                                className="text-left group"
                              >
                                <div className="font-semibold text-sky-700 dark:text-sky-400 group-hover:underline">
                                  {row.employee_name}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {row.emp_id}
                                </div>
                              </button>
                            ) : (
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100">{row.employee_name}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{row.emp_id}</div>
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                            <div>{row.department_name || 'Unassigned'}</div>
                            {(row.team_name || row.line_name) && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {[row.team_name, row.line_name].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium tabular-nums text-slate-900 dark:text-slate-100">
                            {row.completed_units}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 max-w-[180px] truncate" title={opMixSummary}>
                            {opMixSummary}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {row.standard_time_earned_minutes}m
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {row.actual_productive_minutes}m
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {row.efficiency_pct !== null ? `${row.efficiency_pct}%` : 'Insufficient Data'}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-col items-start gap-1">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${categoryBadgeClass(
                                  row.performance_category
                                )}`}
                              >
                                {row.performance_category}
                              </span>
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-medium ${dataStatusBadgeClass(
                                  row.data_status
                                )}`}
                              >
                                {row.data_status}
                              </span>
                            </div>
                          </td>
                          {perms.can_view_employee_details && (
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => void openEmployeeDetail(row.employee_id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Detail</span>
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Right Side: Top Performers, Needs Attention & Real Alerts */}
        <aside className={`${perms.can_view_employees ? 'xl:col-span-4' : 'xl:col-span-12'} space-y-4`}>
          {perms.can_view_employees && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-4">
              {/* Top Performers */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Top Performers
                  </h3>
                  <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                </div>
                {(dashboard?.top_performers || []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No employees meet sufficient evaluation criteria yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(dashboard?.top_performers || []).slice(0, 5).map((tp: any) => (
                      <div key={tp.employee_id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <button
                            type="button"
                            disabled={!perms.can_view_employee_details}
                            onClick={() => perms.can_view_employee_details && void openEmployeeDetail(tp.employee_id)}
                            className="font-medium text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 truncate block text-left"
                          >
                            #{tp.rank} {tp.employee_name}
                          </button>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {tp.department_name || 'Unassigned'} · {tp.completed_units} units
                          </span>
                        </div>
                        <span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                          {tp.efficiency_pct}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Needs Attention */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Employees Needing Attention
                  </h3>
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                </div>
                {(dashboard?.needs_attention || []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    All evaluated employees meet or exceed the approved threshold.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(dashboard?.needs_attention || []).slice(0, 5).map((na: any) => (
                      <div key={na.employee_id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <button
                            type="button"
                            disabled={!perms.can_view_employee_details}
                            onClick={() => perms.can_view_employee_details && void openEmployeeDetail(na.employee_id)}
                            className="font-medium text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 truncate block text-left"
                          >
                            {na.employee_name} ({na.emp_id})
                          </button>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {na.department_name || 'Unassigned'} · {na.completed_units} units
                          </span>
                        </div>
                        <span className="font-bold tabular-nums text-amber-700 dark:text-amber-400 shrink-0">
                          {na.efficiency_pct}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Alerts & Notifications Panel (Strictly real Phase 4 data) */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Alerts &amp; Exceptions ({(dashboard?.alerts || []).length})
              </h3>
            </div>
            {(dashboard?.alerts || []).length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No performance alerts or timing exceptions triggered for this filter period.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {(dashboard?.alerts || []).map((al: any) => {
                  const sevCls =
                    al.severity === 'critical'
                      ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
                      : al.severity === 'warning'
                      ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-800 dark:text-slate-200';
                  return (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => {
                        if (al.employee_id && perms.can_view_employee_details) {
                          void openEmployeeDetail(al.employee_id);
                        } else if (al.operation_id && perms.can_view_operations) {
                          setLowerTab('operations');
                          const opObj = (dashboard?.operations || []).find((o: any) => o.operation_id === al.operation_id);
                          if (opObj) setSelectedOperationModal(opObj);
                        } else if (al.department_id && perms.can_view_departments) {
                          setLowerTab('departments');
                        }
                      }}
                      className={`w-full text-left rounded-md border p-2.5 text-xs transition-opacity hover:opacity-90 ${sevCls}`}
                    >
                      <div className="font-semibold flex items-center justify-between gap-2">
                        <span>{al.title}</span>
                        <span className="uppercase text-[10px] tracking-wider opacity-80">{al.severity}</span>
                      </div>
                      <p className="text-[11px] opacity-85 mt-0.5 leading-relaxed">{al.message}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Charts & Trends Section */}
      <Phase5TrendCharts
        trends={trends}
        canViewEmployees={Boolean(perms.can_view_employees)}
        canViewOperations={Boolean(perms.can_view_operations)}
      />

      {/* Lower Section: Operation-wise Breakdown, Department Summary & Flagged/Incomplete Records */}
      {(perms.can_view_operations || perms.can_view_departments || perms.can_view_flags) && (
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
              {perms.can_view_operations && (
                <button
                  type="button"
                  onClick={() => setLowerTab('operations')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium ${
                    lowerTab === 'operations'
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Operation-wise Performance ({(dashboard?.operations || []).length})</span>
                </button>
              )}
              {perms.can_view_departments && (
                <button
                  type="button"
                  onClick={() => setLowerTab('departments')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium ${
                    lowerTab === 'departments'
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Department Summary ({(dashboard?.departments || []).length})</span>
                </button>
              )}
              {perms.can_view_flags && (
                <button
                  type="button"
                  onClick={() => setLowerTab('flags')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium ${
                    lowerTab === 'flags'
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>
                    Flags &amp; Excluded Records ({(dashboard?.flags || []).length + (dashboard?.incomplete_or_excluded_records || []).length})
                  </span>
                </button>
              )}
            </div>
          </div>

          {lowerTab === 'operations' && perms.can_view_operations && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3 font-semibold">Operation</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Approved Std / Unit</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Units</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Std Earned</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actual Prod.</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Avg Efficiency</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Employees</th>
                    <th className="py-2.5 px-3 font-semibold">Pace Flag</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Breakdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(dashboard?.operations || []).length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        No operation performance records found for the current filters.
                      </td>
                    </tr>
                  ) : (
                    (dashboard?.operations || []).map((op: any) => (
                      <tr key={op.operation_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {op.operation_code} — {op.operation_name}
                          </div>
                          {op.department_names?.length > 0 && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {op.department_names.join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {op.effective_unit_standard_time_seconds}s
                        </td>
                        <td className="py-2.5 px-3 text-right font-medium tabular-nums text-slate-900 dark:text-slate-100">
                          {op.completed_units}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {op.standard_time_earned_minutes}m
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {op.actual_productive_minutes}m
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {op.efficiency_pct !== null ? `${op.efficiency_pct}%` : 'Insufficient'}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {op.employee_count}
                        </td>
                        <td className="py-2.5 px-3">
                          {op.taking_longer_than_standard ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                              Taking Longer Than Standard
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                              On Standard
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedOperationModal(op)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                          >
                            Compare ({op.employee_count})
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {lowerTab === 'departments' && perms.can_view_departments && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3 font-semibold">Department</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Evaluated / Total</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Completed Units</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Std Time Earned</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actual Productive</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Department Efficiency</th>
                    <th className="py-2.5 px-3 font-semibold">Category</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(dashboard?.departments || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                        No department summary records found for the current filters.
                      </td>
                    </tr>
                  ) : (
                    (dashboard?.departments || []).map((dept: any) => (
                      <tr key={dept.department_id ?? dept.department_name} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">
                          {dept.department_name}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {dept.evaluated_employee_count} / {dept.employee_count}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-900 dark:text-slate-100">
                          {dept.completed_units}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {dept.standard_time_earned_minutes}m
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {dept.actual_productive_minutes}m
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {dept.efficiency_pct !== null ? `${dept.efficiency_pct}%` : 'Insufficient Data'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${categoryBadgeClass(
                              dept.performance_category
                            )}`}
                          >
                            {dept.performance_category}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {lowerTab === 'flags' && perms.can_view_flags && (
            <div className="p-4 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  Detected Performance Flags ({(dashboard?.flags || []).length})
                </h3>
                {(dashboard?.flags || []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No flags detected in this reporting window.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                          <th className="py-2 px-3 font-semibold">Severity</th>
                          <th className="py-2 px-3 font-semibold">Flag Type</th>
                          <th className="py-2 px-3 font-semibold">Description</th>
                          <th className="py-2 px-3 font-semibold">Review Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(dashboard?.flags || []).map((f: any, idx: number) => (
                          <tr key={`${f.flag_code}-${idx}`}>
                            <td className="py-2 px-3 uppercase text-[11px] font-semibold">{f.severity}</td>
                            <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">{f.flag_code}</td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{f.description}</td>
                            <td className="py-2 px-3 capitalize text-slate-600 dark:text-slate-300">{f.review_status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  Incomplete / Excluded Timing &amp; Hardware Records ({(dashboard?.incomplete_or_excluded_records || []).length})
                </h3>
                {(dashboard?.incomplete_or_excluded_records || []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No excluded or incomplete records in this period.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                          <th className="py-2 px-3 font-semibold">Source</th>
                          <th className="py-2 px-3 font-semibold">Record ID</th>
                          <th className="py-2 px-3 font-semibold">Status</th>
                          <th className="py-2 px-3 font-semibold">Exclusion Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(dashboard?.incomplete_or_excluded_records || []).map((rec: any, idx: number) => (
                          <tr key={`${rec.record_type}-${rec.record_id}-${idx}`}>
                            <td className="py-2 px-3 capitalize font-medium">{rec.record_type}</td>
                            <td className="py-2 px-3 tabular-nums">#{rec.record_id}</td>
                            <td className="py-2 px-3">{rec.status}</td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{rec.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Employee Performance Detail Modal */}
      {detailEmpId !== null && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {detailData?.employee
                    ? `${detailData.employee.employee_name} (${detailData.employee.emp_id})`
                    : 'Employee Performance Detail'}
                </h2>
                {detailData?.reporting_period && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Reporting Period: {detailData.reporting_period.period_start} to {detailData.reporting_period.period_end}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailEmpId(null);
                  setDetailData(null);
                }}
                className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              {detailLoading ? (
                <div className="py-12 text-center text-slate-500 dark:text-slate-400">
                  Loading verified employee production detail...
                </div>
              ) : detailError ? (
                <div className="rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-3 text-rose-800 dark:text-rose-200">
                  {detailError}
                </div>
              ) : detailData ? (
                <>
                  {/* Metadata Grid (No sensitive credential / hardware token fields) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Department</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {detailData.employee.department_name || 'Unassigned'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Team / Line</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {[detailData.employee.team_name, detailData.employee.line_name].filter(Boolean).join(' · ') || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Shifts Worked</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {detailData.employee.shifts?.length > 0 ? detailData.employee.shifts.join(', ') : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Data Status / Rank</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {detailData.employee.data_status} {detailData.employee.rank ? `(#${detailData.employee.rank})` : ''}
                      </span>
                    </div>
                  </div>

                  {/* Production Summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div className="rounded-md border border-slate-200 dark:border-slate-800 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Efficiency %</span>
                      <span className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {detailData.summary.efficiency_pct !== null
                          ? `${detailData.summary.efficiency_pct}%`
                          : 'Insufficient Data'}
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        {detailData.summary.performance_category}
                      </span>
                    </div>
                    <div className="rounded-md border border-slate-200 dark:border-slate-800 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Completed Work</span>
                      <span className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {detailData.summary.completed_units} units
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        {detailData.summary.completed_cycles} completed cycles
                      </span>
                    </div>
                    <div className="rounded-md border border-slate-200 dark:border-slate-800 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Standard Earned</span>
                      <span className="text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatMinutesAndSeconds(detailData.summary.standard_time_earned_seconds)}
                      </span>
                    </div>
                    <div className="rounded-md border border-slate-200 dark:border-slate-800 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Actual Productive</span>
                      <span className="text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatMinutesAndSeconds(detailData.summary.actual_productive_seconds)}
                      </span>
                    </div>
                    <div className="rounded-md border border-slate-200 dark:border-slate-800 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Pauses &amp; Downtime</span>
                      <span className="block text-slate-700 dark:text-slate-300 tabular-nums">
                        Approved Pause: {Math.round(detailData.summary.approved_pause_seconds)}s
                      </span>
                      <span className="block text-slate-700 dark:text-slate-300 tabular-nums">
                        Unapproved Pause: {Math.round(detailData.summary.unapproved_pause_seconds)}s
                      </span>
                      <span className="block text-slate-700 dark:text-slate-300 tabular-nums">
                        Downtime: {Math.round(detailData.summary.approved_downtime_seconds)}s
                      </span>
                    </div>
                  </div>

                  {/* Operation-wise Breakdown (Performed Only) */}
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">
                      Operation-wise Breakdown
                    </h3>
                    {(detailData.operation_breakdown || []).length === 0 ? (
                      <p className="text-slate-500 dark:text-slate-400">No operations completed in this period.</p>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                              <th className="py-2 px-3 font-semibold">Operation</th>
                              <th className="py-2 px-3 font-semibold text-right">Units</th>
                              <th className="py-2 px-3 font-semibold text-right">Std Earned</th>
                              <th className="py-2 px-3 font-semibold text-right">Actual Prod.</th>
                              <th className="py-2 px-3 font-semibold text-right">Efficiency %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {detailData.operation_breakdown.map((op: any) => (
                              <tr key={op.operation_id}>
                                <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                                  {op.operation_code} — {op.operation_name}
                                </td>
                                <td className="py-2 px-3 text-right tabular-nums">{op.completed_units}</td>
                                <td className="py-2 px-3 text-right tabular-nums">
                                  {formatMinutesAndSeconds(op.standard_time_earned_seconds)}
                                </td>
                                <td className="py-2 px-3 text-right tabular-nums">
                                  {formatMinutesAndSeconds(op.actual_productive_seconds)}
                                </td>
                                <td className="py-2 px-3 text-right font-bold tabular-nums">
                                  {op.efficiency_pct !== null ? `${op.efficiency_pct}%` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Work History (Timing History Gated) */}
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">
                      Work History &amp; Historical Standard Time Trace
                    </h3>
                    {!detailData.can_view_timing_history ? (
                      <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-slate-600 dark:text-slate-400">
                        Detailed start/complete work timing history requires the Timing History permission (`performance.timing_history.view`).
                      </div>
                    ) : (detailData.work_history || []).length === 0 ? (
                      <p className="text-slate-500 dark:text-slate-400">No work cycle records in this period.</p>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                              <th className="py-2 px-2.5 font-semibold">Assignment / Shift</th>
                              <th className="py-2 px-2.5 font-semibold">Operation</th>
                              <th className="py-2 px-2.5 font-semibold">Started</th>
                              <th className="py-2 px-2.5 font-semibold">Completed</th>
                              <th className="py-2 px-2.5 font-semibold text-right">Actual Prod.</th>
                              <th className="py-2 px-2.5 font-semibold text-right">Historical Std Time</th>
                              <th className="py-2 px-2.5 font-semibold">Pauses</th>
                              <th className="py-2 px-2.5 font-semibold">Status &amp; Flags</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {detailData.work_history.map((wh: any) => (
                              <tr key={`${wh.hardware_event_id}-${wh.work_cycle_id}`}>
                                <td className="py-2 px-2.5">
                                  <div className="font-medium text-slate-900 dark:text-slate-100">
                                    {wh.assignment_code || (wh.assignment_id ? `ASG-${wh.assignment_id}` : '—')}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {wh.shift_name || '—'} {wh.workstation ? `· ${wh.workstation}` : ''}
                                  </div>
                                </td>
                                <td className="py-2 px-2.5">
                                  {wh.operation_code} · {wh.operation_name}
                                  <div className="text-[11px] text-slate-500">{wh.completed_units} unit(s)</div>
                                </td>
                                <td className="py-2 px-2.5 tabular-nums text-[11px]">{formatDateTimeShort(wh.started_at)}</td>
                                <td className="py-2 px-2.5 tabular-nums text-[11px]">{formatDateTimeShort(wh.completed_at)}</td>
                                <td className="py-2 px-2.5 text-right tabular-nums">{Math.round(wh.actual_productive_seconds)}s</td>
                                <td className="py-2 px-2.5 text-right tabular-nums">
                                  <div>{wh.unit_standard_time_seconds}s / unit</div>
                                  <div className="text-[10px] text-slate-500">
                                    {wh.standard_time_version_id ? `v#${wh.standard_time_version_id}` : wh.standard_time_source}
                                  </div>
                                </td>
                                <td className="py-2 px-2.5 text-[11px]">
                                  {wh.pause_history?.length > 0 ? (
                                    <div className="space-y-0.5">
                                      {wh.pause_history.map((p: any, i: number) => (
                                        <div key={i}>
                                          {p.duration_seconds ?? Math.round((p.duration_minutes || 0) * 60)}s ({p.status || 'pending'})
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    'None'
                                  )}
                                </td>
                                <td className="py-2 px-2.5 text-[11px]">
                                  <span className="font-medium capitalize">{wh.completed_work_status}</span>
                                  {wh.flag_codes?.length > 0 && (
                                    <div className="text-amber-700 dark:text-amber-400">{wh.flag_codes.join(', ')}</div>
                                  )}
                                  {wh.exclusion_reason && (
                                    <div className="text-rose-700 dark:text-rose-400">{wh.exclusion_reason}</div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Compare Employees Modal */}
      {compareModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Compare Employee Production Efficiency
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Side-by-side comparison normalized using each operation&apos;s approved Phase 1 standard time.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompareModalOpen(false)}
                className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {compareLoading ? (
                <div className="py-10 text-center text-slate-500">Loading comparison metrics...</div>
              ) : compareError ? (
                <div className="rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-3 text-rose-800 dark:text-rose-200">
                  {compareError}
                </div>
              ) : compareData ? (
                <>
                  {(compareData.comparison_notes?.operation_mix_differs ||
                    compareData.comparison_notes?.shifts_differ ||
                    compareData.comparison_notes?.workload_differs_significantly) && (
                    <div className="rounded-md border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200 space-y-1">
                      <div className="font-semibold">Context Notice</div>
                      {compareData.comparison_notes.operation_mix_differs && (
                        <div>• Selected employees performed different operation mixes during this period.</div>
                      )}
                      {compareData.comparison_notes.shifts_differ && (
                        <div>• Selected employees worked across different shifts.</div>
                      )}
                      {compareData.comparison_notes.workload_differs_significantly && (
                        <div>• Completed workload volume differs significantly between employees.</div>
                      )}
                      <div className="opacity-90">{compareData.comparison_notes.fairness_notice}</div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {(compareData.employees || []).map((emp: any) => (
                      <div
                        key={emp.employee_id}
                        className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{emp.employee_name}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {emp.emp_id} · {emp.department_name || 'Unassigned'}
                            </div>
                          </div>
                          <span className="text-base font-bold tabular-nums text-sky-700 dark:text-sky-400">
                            {emp.efficiency_pct !== null ? `${emp.efficiency_pct}%` : 'Insufficient'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 border-y border-slate-200 dark:border-slate-800 py-2.5">
                          <div>
                            <span className="text-[10px] text-slate-500 block">Completed Units</span>
                            <span className="font-semibold tabular-nums">{emp.completed_units}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 block">Data Status</span>
                            <span className="font-semibold">{emp.data_status}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 block">Std Time Earned</span>
                            <span className="font-semibold tabular-nums">{emp.standard_time_earned_minutes}m</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 block">Actual Productive</span>
                            <span className="font-semibold tabular-nums">{emp.actual_productive_minutes}m</span>
                          </div>
                        </div>

                        <div>
                          <span className="text-[10px] font-semibold uppercase text-slate-500 block mb-1">Operation Mix</span>
                          {(emp.operation_mix || []).length === 0 ? (
                            <span className="text-slate-500">No operations recorded</span>
                          ) : (
                            <ul className="space-y-1">
                              {emp.operation_mix.map((op: any) => (
                                <li key={op.operation_id} className="flex justify-between gap-2">
                                  <span className="truncate">
                                    {op.operation_code} ({op.completed_units}u)
                                  </span>
                                  <span className="tabular-nums font-medium">
                                    {op.efficiency_pct !== null ? `${op.efficiency_pct}%` : '—'}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <p className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-3">
                    {compareData.comparison_notes?.scope_disclaimer}
                  </p>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Operation Employee Comparison Modal */}
      {selectedOperationModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {selectedOperationModal.operation_code} — {selectedOperationModal.operation_name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Comparison across {selectedOperationModal.employee_count} employee(s) performing this operation
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOperationModal(null)}
                className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <th className="py-2 px-2.5 font-semibold">Employee</th>
                    <th className="py-2 px-2.5 font-semibold">Department</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Units</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Std Earned</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Actual Prod.</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Efficiency %</th>
                    <th className="py-2 px-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(selectedOperationModal.employees || []).map((emp: any) => (
                    <tr key={emp.employee_id}>
                      <td className="py-2 px-2.5 font-semibold text-slate-900 dark:text-slate-100">
                        {perms.can_view_employee_details ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOperationModal(null);
                              void openEmployeeDetail(emp.employee_id);
                            }}
                            className="text-sky-700 dark:text-sky-400 hover:underline text-left"
                          >
                            {emp.employee_name} ({emp.emp_id})
                          </button>
                        ) : (
                          `${emp.employee_name} (${emp.emp_id})`
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300">{emp.department_name || '—'}</td>
                      <td className="py-2 px-2.5 text-right tabular-nums">{emp.completed_units}</td>
                      <td className="py-2 px-2.5 text-right tabular-nums">{emp.standard_time_earned_minutes}m</td>
                      <td className="py-2 px-2.5 text-right tabular-nums">{emp.actual_productive_minutes}m</td>
                      <td className="py-2 px-2.5 text-right font-bold tabular-nums">
                        {emp.efficiency_pct !== null ? `${emp.efficiency_pct}%` : '—'}
                      </td>
                      <td className="py-2 px-2.5">{emp.data_status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface SummaryKpiCardProps {
  label: string;
  value: string;
  subtext: string;
  icon: React.ComponentType<{ className?: string }>;
  accent?: 'neutral' | 'emerald' | 'sky' | 'amber';
  active?: boolean;
  onClick?: () => void;
}

const SummaryKpiCard: React.FC<SummaryKpiCardProps> = ({
  label,
  value,
  subtext,
  icon: Icon,
  accent = 'neutral',
  active = false,
  onClick,
}) => {
  const accentText =
    accent === 'emerald'
      ? 'text-emerald-700 dark:text-emerald-400'
      : accent === 'sky'
      ? 'text-sky-700 dark:text-sky-400'
      : accent === 'amber'
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-slate-900 dark:text-slate-100';

  const baseClass = `rounded-lg border p-4 text-left transition-colors ${
    active
      ? 'border-sky-600 dark:border-sky-500 bg-sky-50/40 dark:bg-sky-950/20'
      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
  } ${onClick ? 'cursor-pointer hover:border-slate-300 dark:hover:border-slate-700' : ''}`;

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
        <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
      </div>
      <div className={`text-2xl font-bold tracking-tight tabular-nums mt-2 ${accentText}`}>{value}</div>
      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">{subtext}</div>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
};
