import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import {
  AlertCircle,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  RefreshCw,
  Sliders,
} from 'lucide-react';

interface Phase4CalculationEnginePanelProps {
  options: {
    departments: any[];
    employees?: any[];
    operations: any[];
    shifts?: any[];
  };
  canRecalculate: boolean;
  canReviewFlags: boolean;
  canManageThresholds: boolean;
}

function formatSeconds(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return '—';
  const s = Number(sec);
  return `${s.toFixed(1)}s (${(s / 60).toFixed(2)}m)`;
}

export const Phase4CalculationEnginePanel: React.FC<Phase4CalculationEnginePanelProps> = ({
  options,
  canRecalculate,
  canReviewFlags,
  canManageThresholds,
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);

  const [filters, setFilters] = useState({
    period: 'weekly' as 'daily' | 'weekly' | 'monthly' | 'shift' | 'custom',
    start_date: weekAgo,
    end_date: today,
    department_id: '',
    employee_id: '',
    operation_id: '',
    shift_id: '',
    team_name: '',
    line_name: '',
  });

  const [data, setData] = useState<any | null>(null);
  const [runs, setRuns] = useState<any[]>([]);
  const [persistedFlags, setPersistedFlags] = useState<any[]>([]);
  const [policy, setPolicy] = useState<any | null>(null);
  const [showPolicyEditor, setShowPolicyEditor] = useState(false);
  const [showRuns, setShowRuns] = useState(false);
  const [expandedEmpId, setExpandedEmpId] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<'employees' | 'operations' | 'departments' | 'flags' | 'incomplete'>('employees');

  const [loading, setLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyQuickPeriod = (period: 'daily' | 'weekly' | 'monthly' | 'shift' | 'custom') => {
    const now = new Date();
    const end = now.toISOString().slice(0, 10);
    let start = end;
    if (period === 'weekly') start = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    else if (period === 'monthly') start = `${end.slice(0, 7)}-01`;
    else if (period === 'custom') start = filters.start_date;
    setFilters((prev) => ({ ...prev, period, start_date: start, end_date: end }));
  };

  const buildPayload = useCallback(() => ({
    period: filters.period,
    start_date: filters.start_date,
    end_date: filters.end_date,
    department_id: filters.department_id ? Number(filters.department_id) : undefined,
    employee_id: filters.employee_id ? Number(filters.employee_id) : undefined,
    operation_id: filters.operation_id ? Number(filters.operation_id) : undefined,
    shift_id: filters.shift_id ? Number(filters.shift_id) : undefined,
    team_name: filters.team_name.trim() || undefined,
    line_name: filters.line_name.trim() || undefined,
  }), [filters]);

  const loadCalculation = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [calcRes, polRes, runsRes, flagsRes] = await Promise.all([
      api.operationsEngine.phase4.calculate(buildPayload()),
      api.operationsEngine.phase4.getPolicy(),
      api.operationsEngine.phase4.listRuns(filters.department_id ? Number(filters.department_id) : undefined),
      api.operationsEngine.phase4.listFlags({
        department_id: filters.department_id ? Number(filters.department_id) : undefined,
        employee_id: filters.employee_id ? Number(filters.employee_id) : undefined,
      }),
    ]);

    if (calcRes.success && calcRes.data) setData(calcRes.data);
    else setError(calcRes.message || 'Unable to run Phase 4 calculation engine.');

    if (polRes.success && polRes.data) setPolicy(polRes.data);
    if (runsRes.success && Array.isArray(runsRes.data)) setRuns(runsRes.data);
    if (flagsRes.success && Array.isArray(flagsRes.data)) setPersistedFlags(flagsRes.data);
    setLoading(false);
  }, [buildPayload, filters.department_id, filters.employee_id]);

  useEffect(() => {
    loadCalculation();
  }, [filters.period]);

  const handleRecalculateAndSave = async () => {
    setRecalculating(true);
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.phase4.recalculate({
      ...buildPayload(),
      notes: `Manual Phase 4 recalculation (${filters.period}: ${filters.start_date} to ${filters.end_date})`,
    });
    setRecalculating(false);
    if (!res.success) {
      setError(res.message || 'Failed to recalculate performance run.');
      return;
    }
    setNotice(res.message || 'Recalculation completed and saved to PostgreSQL.');
    if (res.data?.output) setData(res.data.output);
    await loadCalculation();
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    setSavingPolicy(true);
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.phase4.savePolicy({
      min_completed_units: Number(policy.min_completed_units || 0),
      min_productive_minutes: Number(policy.min_productive_minutes || 0),
      min_completed_cycles: Number(policy.min_completed_cycles || 0),
      only_exclude_approved_pauses: Boolean(policy.only_exclude_approved_pauses),
      approved_pause_categories: policy.approved_pause_categories || [],
      efficiency_categories: policy.efficiency_categories || [],
      fast_cycle_threshold_ratio: Number(policy.fast_cycle_threshold_ratio || 0.35),
      slow_cycle_threshold_ratio: Number(policy.slow_cycle_threshold_ratio || 3.0),
      repeated_fast_cycle_count: Number(policy.repeated_fast_cycle_count || 3),
    });
    setSavingPolicy(false);
    if (!res.success) {
      setError(res.message || 'Failed to update calculation policy.');
      return;
    }
    setNotice('Phase 4 calculation thresholds and performance categories updated.');
    setPolicy(res.data);
    setShowPolicyEditor(false);
    await loadCalculation();
  };

  const handleReviewFlag = async (flagId: number, status: 'acknowledged' | 'corrected' | 'dismissed') => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.phase4.reviewFlag(flagId, {
      review_status: status,
      resolution_notes: `Reviewed via Calculation Engine (${status})`,
    });
    if (!res.success) {
      setError(res.message || 'Unable to update review flag.');
      return;
    }
    setNotice(`Review flag #${flagId} marked '${status}'.`);
    await loadCalculation();
  };

  const totals = data?.totals;
  const employees = data?.employees || [];
  const opSummary = data?.operation_summary || [];
  const deptSummary = data?.department_summary || [];
  const liveFlags = data?.flags || [];
  const incompleteRecords = data?.incomplete_or_excluded_records || [];

  return (
    <div className="space-y-4">
      {/* Header Controls & Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[#0084CC]" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Central Employee Performance Calculation Engine
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Standard Time Earned (sec) ÷ Actual Productive Time (sec) × 100 · Uncapped · Historical Standard Preserved
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManageThresholds && (
              <button
                type="button"
                onClick={() => setShowPolicyEditor((s) => !s)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Sliders className="w-3.5 h-3.5" />
                Thresholds &amp; Categories
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowRuns((s) => !s)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <History className="w-3.5 h-3.5" />
              Saved Runs ({runs.length})
            </button>
            {canRecalculate && (
              <button
                type="button"
                onClick={handleRecalculateAndSave}
                disabled={recalculating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#0084CC] hover:bg-[#006FA8] text-white disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${recalculating ? 'animate-spin' : ''}`} />
                {recalculating ? 'Recalculating...' : 'Recalculate & Save Run'}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['daily', 'weekly', 'monthly', 'shift', 'custom'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => applyQuickPeriod(p)}
              className={`px-3 py-1 text-xs font-semibold rounded capitalize ${
                filters.period === p
                  ? 'bg-[#0084CC] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2.5 items-end text-xs">
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">From Date</label>
            <input
              type="date"
              value={filters.start_date}
              onChange={(e) => setFilters({ ...filters, period: 'custom', start_date: e.target.value })}
              className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">To Date</label>
            <input
              type="date"
              value={filters.end_date}
              onChange={(e) => setFilters({ ...filters, period: 'custom', end_date: e.target.value })}
              className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Department</label>
            <select
              value={filters.department_id}
              onChange={(e) => setFilters({ ...filters, department_id: e.target.value })}
              className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            >
              <option value="">All Departments</option>
              {options.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Employee</label>
            <select
              value={filters.employee_id}
              onChange={(e) => setFilters({ ...filters, employee_id: e.target.value })}
              className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            >
              <option value="">All Employees</option>
              {(options.employees || []).map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.emp_id} — {emp.first_name} {emp.last_name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Operation</label>
            <select
              value={filters.operation_id}
              onChange={(e) => setFilters({ ...filters, operation_id: e.target.value })}
              className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            >
              <option value="">All Operations</option>
              {options.operations.map((op) => (
                <option key={op.id} value={op.id}>{op.operation_code} — {op.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Shift</label>
            <select
              value={filters.shift_id}
              onChange={(e) => setFilters({ ...filters, shift_id: e.target.value })}
              className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            >
              <option value="">All Shifts</option>
              {(options.shifts || []).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={loadCalculation}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 rounded"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Calculate
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 text-xs rounded">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 p-3 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs rounded">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Configurable Thresholds & Efficiency Categories */}
      {showPolicyEditor && policy && (
        <form onSubmit={handleSavePolicy} className="bg-slate-50 dark:bg-slate-950/60 border border-slate-300 dark:border-slate-700 rounded-lg p-4 space-y-4 text-xs">
          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Phase 4 Minimum Data Thresholds, Pause Rules &amp; Performance Categories
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <div>
              <label className="block font-semibold mb-1">Min Completed Units</label>
              <input
                type="number"
                min={0}
                value={policy.min_completed_units}
                onChange={(e) => setPolicy({ ...policy, min_completed_units: Number(e.target.value) })}
                className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Min Productive Min</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={policy.min_productive_minutes}
                onChange={(e) => setPolicy({ ...policy, min_productive_minutes: Number(e.target.value) })}
                className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Min Completed Cycles</label>
              <input
                type="number"
                min={0}
                value={policy.min_completed_cycles}
                onChange={(e) => setPolicy({ ...policy, min_completed_cycles: Number(e.target.value) })}
                className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Fast Cycle Flag Ratio</label>
              <input
                type="number"
                step="0.05"
                min={0.05}
                max={0.95}
                value={policy.fast_cycle_threshold_ratio}
                onChange={(e) => setPolicy({ ...policy, fast_cycle_threshold_ratio: Number(e.target.value) })}
                className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Slow Cycle Flag Ratio</label>
              <input
                type="number"
                step="0.25"
                min={1.2}
                max={20}
                value={policy.slow_cycle_threshold_ratio}
                onChange={(e) => setPolicy({ ...policy, slow_cycle_threshold_ratio: Number(e.target.value) })}
                className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(policy.only_exclude_approved_pauses)}
                  onChange={(e) => setPolicy({ ...policy, only_exclude_approved_pauses: e.target.checked })}
                />
                Exclude Approved Pauses Only
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <div className="font-semibold text-slate-700 dark:text-slate-300">Configurable Efficiency Category Bands</div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
              {(policy.efficiency_categories || []).map((band: any, idx: number) => (
                <div key={idx} className="p-2 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900 space-y-1">
                  <input
                    type="text"
                    value={band.label}
                    onChange={(e) => {
                      const next = [...policy.efficiency_categories];
                      next[idx] = { ...next[idx], label: e.target.value };
                      setPolicy({ ...policy, efficiency_categories: next });
                    }}
                    className="w-full px-2 py-1 font-semibold border border-slate-200 dark:border-slate-700 rounded bg-transparent"
                  />
                  <div className="flex items-center gap-1 font-mono">
                    <input
                      type="number"
                      step="0.01"
                      value={band.min_pct}
                      onChange={(e) => {
                        const next = [...policy.efficiency_categories];
                        next[idx] = { ...next[idx], min_pct: Number(e.target.value) };
                        setPolicy({ ...policy, efficiency_categories: next });
                      }}
                      className="w-1/2 px-1.5 py-1 border border-slate-200 dark:border-slate-700 rounded bg-transparent"
                    />
                    <span>–</span>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="∞"
                      value={band.max_pct ?? ''}
                      onChange={(e) => {
                        const next = [...policy.efficiency_categories];
                        next[idx] = {
                          ...next[idx],
                          max_pct: e.target.value === '' ? null : Number(e.target.value),
                        };
                        setPolicy({ ...policy, efficiency_categories: next });
                      }}
                      className="w-1/2 px-1.5 py-1 border border-slate-200 dark:border-slate-700 rounded bg-transparent"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowPolicyEditor(false)}
              className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingPolicy}
              className="px-3.5 py-1.5 bg-[#0084CC] text-white rounded font-semibold disabled:opacity-50"
            >
              {savingPolicy ? 'Saving...' : 'Save Configuration'}
            </button>
          </div>
        </form>
      )}

      {/* Saved Runs History */}
      {showRuns && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2 text-xs">
          <h4 className="font-bold text-slate-900 dark:text-slate-100">Auditable Recalculation Runs ({runs.length})</h4>
          {runs.length === 0 ? (
            <p className="text-slate-500 py-2">No persisted recalculation runs recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-1.5 pr-3">Run UID</th>
                    <th className="py-1.5 pr-3">Period</th>
                    <th className="py-1.5 pr-3">Employees</th>
                    <th className="py-1.5 pr-3">Flags</th>
                    <th className="py-1.5 pr-3">Policy Ver</th>
                    <th className="py-1.5">Triggered By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {runs.slice(0, 15).map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5 pr-3">{r.run_uid}</td>
                      <td className="py-1.5 pr-3">{r.period_type} ({String(r.period_start).slice(0, 10)} – {String(r.period_end).slice(0, 10)})</td>
                      <td className="py-1.5 pr-3">{r.employee_count}</td>
                      <td className="py-1.5 pr-3">{r.flagged_count}</td>
                      <td className="py-1.5 pr-3">v{r.policy_version}</td>
                      <td className="py-1.5 font-sans">{r.triggered_by}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Calculation Engine Verification Totals Strip */}
      {totals && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-slate-500">Completed Units / Cycles</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-slate-100">
              {totals.completed_units} / {totals.completed_cycles}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-slate-500">Total Std Time Earned</div>
            <div className="mt-1 font-mono text-base font-bold text-[#0084CC]">
              {formatSeconds(totals.standard_time_earned_seconds)}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-slate-500">Actual Productive Time</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-slate-100">
              {formatSeconds(totals.actual_productive_seconds)}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-slate-500">Approved Deductions</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-700 dark:text-slate-300">
              {(totals.approved_pause_seconds + totals.approved_downtime_seconds).toFixed(1)}s
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-slate-500">Weighted Efficiency</div>
            <div className="mt-1 font-mono text-base font-bold text-emerald-700 dark:text-emerald-400">
              {totals.overall_efficiency_pct != null ? `${totals.overall_efficiency_pct.toFixed(2)}%` : '—'}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-slate-500">Anomalies / Incomplete</div>
            <div className="mt-1 font-mono text-base font-bold text-amber-700 dark:text-amber-400">
              {totals.total_flags} flags · {totals.incomplete_cycles} WIP
            </div>
          </div>
        </div>
      )}

      {/* Engine Output Sub-Views */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs">
        {[
          { id: 'employees', label: `Employee Results (${employees.length})` },
          { id: 'operations', label: `Operation Breakdown (${opSummary.length})` },
          { id: 'departments', label: `Department Aggregations (${deptSummary.length})` },
          { id: 'flags', label: `Review Flags (${liveFlags.length} live / ${persistedFlags.length} saved)` },
          { id: 'incomplete', label: `Incomplete & Excluded (${incompleteRecords.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setViewMode(t.id as any)}
            className={`px-3 py-1 rounded font-semibold ${
              viewMode === t.id
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. Employee Results Table */}
      {viewMode === 'employees' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-3">Employee</th>
                <th className="py-2.5 px-3">Dept / HW</th>
                <th className="py-2.5 px-3 text-right">Units (WIP)</th>
                <th className="py-2.5 px-3 text-right">Std Earned</th>
                <th className="py-2.5 px-3 text-right">Productive</th>
                <th className="py-2.5 px-3 text-right">Approved / Unappr Pause</th>
                <th className="py-2.5 px-3 text-right">Efficiency %</th>
                <th className="py-2.5 px-3">Category / State</th>
                <th className="py-2.5 px-3 text-right">Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {employees.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No employees found for the selected filter scope.
                  </td>
                </tr>
              ) : (
                employees.map((emp: any) => {
                  const isExp = expandedEmpId === emp.employee_id;
                  return (
                    <React.Fragment key={emp.employee_id}>
                      <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => setExpandedEmpId(isExp ? null : emp.employee_id)}
                            className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100"
                          >
                            {isExp ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            <span>{emp.employee_name}</span>
                          </button>
                          <div className="text-[11px] font-mono text-slate-500 pl-5">{emp.emp_id}</div>
                        </td>
                        <td className="py-2 px-3">
                          <div>{emp.department_name || '—'}</div>
                          <div className="text-[11px] font-mono text-slate-500">HW: {emp.hardware_id || 'Unassigned'}</div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono">
                          {emp.completed_units}
                          {emp.incomplete_cycles > 0 && (
                            <span className="text-amber-600 ml-1">({emp.incomplete_cycles} WIP)</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono">{formatSeconds(emp.standard_time_earned_seconds)}</td>
                        <td className="py-2 px-3 text-right font-mono">{formatSeconds(emp.actual_productive_seconds)}</td>
                        <td className="py-2 px-3 text-right font-mono">
                          {(emp.approved_pause_seconds + emp.approved_downtime_seconds).toFixed(1)}s /{' '}
                          <span className={emp.unapproved_pause_seconds > 0 ? 'text-amber-600 font-semibold' : ''}>
                            {emp.unapproved_pause_seconds.toFixed(1)}s
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                          {emp.efficiency_pct != null ? `${Number(emp.efficiency_pct).toFixed(2)}%` : '—'}
                        </td>
                        <td className="py-2 px-3 font-semibold">{emp.performance_category}</td>
                        <td className="py-2 px-3 text-right font-mono">
                          {emp.flag_count > 0 ? (
                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="w-3 h-3" />
                              {emp.flag_count}
                            </span>
                          ) : (
                            '0'
                          )}
                        </td>
                      </tr>
                      {isExp && (
                        <tr className="bg-slate-50 dark:bg-slate-950/60">
                          <td colSpan={9} className="p-3 space-y-2">
                            <div className="font-semibold text-slate-700 dark:text-slate-300">
                              Operation Breakdown &amp; Completed Unit Trace ({emp.unit_traces?.length || 0} records)
                            </div>
                            {emp.operation_breakdown?.length > 0 && (
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                                {emp.operation_breakdown.map((ob: any) => (
                                  <div key={ob.operation_id} className="p-2 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900 font-mono">
                                    <div className="font-sans font-semibold">{ob.operation_code} — {ob.operation_name}</div>
                                    <div className="text-[11px] text-slate-500">
                                      Units: {ob.completed_units} · Std: {ob.standard_time_earned_seconds}s · Prod: {ob.actual_productive_seconds}s · Eff:{' '}
                                      <strong>{ob.efficiency_pct != null ? `${ob.efficiency_pct}%` : '—'}</strong>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                            {emp.unit_traces?.length > 0 && (
                              <table className="w-full text-[11px] font-mono border-collapse">
                                <thead>
                                  <tr className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                                    <th className="py-1 pr-2">Event UID</th>
                                    <th className="py-1 pr-2">Op</th>
                                    <th className="py-1 pr-2">Std Time (s)</th>
                                    <th className="py-1 pr-2">Source</th>
                                    <th className="py-1 pr-2">Raw Dur (s)</th>
                                    <th className="py-1 pr-2">Appr Pause/DT (s)</th>
                                    <th className="py-1 pr-2">Prod (s)</th>
                                    <th className="py-1">Unit Eff %</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {emp.unit_traces.map((tr: any) => (
                                    <tr key={tr.hardware_event_id}>
                                      <td className="py-1 pr-2">{tr.event_uid}</td>
                                      <td className="py-1 pr-2">{tr.operation_code}</td>
                                      <td className="py-1 pr-2">{tr.unit_standard_time_seconds}</td>
                                      <td className="py-1 pr-2">{tr.standard_time_source}</td>
                                      <td className="py-1 pr-2">{tr.raw_work_duration_seconds}</td>
                                      <td className="py-1 pr-2">{(tr.approved_pause_seconds + tr.approved_downtime_seconds).toFixed(1)}</td>
                                      <td className="py-1 pr-2">{tr.actual_productive_seconds}</td>
                                      <td className="py-1">{tr.unit_efficiency_pct != null ? `${tr.unit_efficiency_pct}%` : 'Excluded'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. Operation-Wise Performance Table */}
      {viewMode === 'operations' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-3">Operation</th>
                <th className="py-2.5 px-3 text-right">Employees</th>
                <th className="py-2.5 px-3 text-right">Units</th>
                <th className="py-2.5 px-3 text-right">Avg Std / Unit</th>
                <th className="py-2.5 px-3 text-right">Total Std Earned</th>
                <th className="py-2.5 px-3 text-right">Total Productive</th>
                <th className="py-2.5 px-3 text-right">Efficiency %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {opSummary.map((op: any) => (
                <tr key={op.operation_id}>
                  <td className="py-2 px-3 font-sans font-semibold">{op.operation_code} — {op.operation_name}</td>
                  <td className="py-2 px-3 text-right">{op.employee_count}</td>
                  <td className="py-2 px-3 text-right">{op.completed_units}</td>
                  <td className="py-2 px-3 text-right">{op.effective_unit_standard_time_seconds}s</td>
                  <td className="py-2 px-3 text-right">{formatSeconds(op.standard_time_earned_seconds)}</td>
                  <td className="py-2 px-3 text-right">{formatSeconds(op.actual_productive_seconds)}</td>
                  <td className="py-2 px-3 text-right font-bold">{op.efficiency_pct != null ? `${op.efficiency_pct}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. Department Weighted Aggregation Table */}
      {viewMode === 'departments' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3 text-right">Evaluated / Total</th>
                <th className="py-2.5 px-3 text-right">Completed Units</th>
                <th className="py-2.5 px-3 text-right">Total Std Earned</th>
                <th className="py-2.5 px-3 text-right">Total Productive</th>
                <th className="py-2.5 px-3 text-right">Weighted Efficiency %</th>
                <th className="py-2.5 px-3">Category</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {deptSummary.map((d: any) => (
                <tr key={d.department_name}>
                  <td className="py-2 px-3 font-sans font-semibold">{d.department_name}</td>
                  <td className="py-2 px-3 text-right">{d.evaluated_employee_count} / {d.employee_count}</td>
                  <td className="py-2 px-3 text-right">{d.completed_units}</td>
                  <td className="py-2 px-3 text-right">{formatSeconds(d.standard_time_earned_seconds)}</td>
                  <td className="py-2 px-3 text-right">{formatSeconds(d.actual_productive_seconds)}</td>
                  <td className="py-2 px-3 text-right font-bold">{d.efficiency_pct != null ? `${d.efficiency_pct}%` : '—'}</td>
                  <td className="py-2 px-3 font-sans">{d.performance_category}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 4. Review Flags Table */}
      {viewMode === 'flags' && (
        <div className="space-y-3 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-2">
              Persisted Review Queue ({persistedFlags.length})
            </h4>
            {persistedFlags.length === 0 ? (
              <p className="text-slate-500">No persisted review flags yet. Run &quot;Recalculate &amp; Save Run&quot; to archive flags for resolution.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 pr-3">Flag Code</th>
                      <th className="py-1.5 pr-3">Employee</th>
                      <th className="py-1.5 pr-3">Severity</th>
                      <th className="py-1.5 pr-3">Description</th>
                      <th className="py-1.5 pr-3">Status</th>
                      {canReviewFlags && <th className="py-1.5">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {persistedFlags.map((f) => (
                      <tr key={f.id}>
                        <td className="py-1.5 pr-3 font-mono font-semibold">{f.flag_code}</td>
                        <td className="py-1.5 pr-3">{f.employee_name || f.emp_id || '—'}</td>
                        <td className="py-1.5 pr-3 uppercase font-mono">{f.severity}</td>
                        <td className="py-1.5 pr-3">{f.description}</td>
                        <td className="py-1.5 pr-3 font-mono">{f.review_status}</td>
                        {canReviewFlags && (
                          <td className="py-1.5 flex items-center gap-2">
                            {f.review_status === 'open' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleReviewFlag(f.id, 'acknowledged')}
                                  className="text-[#0084CC] font-semibold hover:underline"
                                >
                                  Acknowledge
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReviewFlag(f.id, 'dismissed')}
                                  className="text-slate-500 hover:underline"
                                >
                                  Dismiss
                                </button>
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-2">
              Live Calculation Anomalies Detected ({liveFlags.length})
            </h4>
            {liveFlags.length === 0 ? (
              <p className="text-slate-500">Zero timing or data anomalies detected in the selected period.</p>
            ) : (
              <ul className="space-y-1.5">
                {liveFlags.map((lf: any, idx: number) => (
                  <li key={idx} className="p-2 border border-slate-100 dark:border-slate-800 rounded flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-amber-700 dark:text-amber-400 mr-2">{lf.flag_code}</span>
                      <span className="font-mono text-slate-500 mr-2">{lf.emp_id || 'Unmapped'}</span>
                      <span>{lf.description}</span>
                    </div>
                    <span className="font-mono uppercase text-[11px] text-slate-500">{lf.severity}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* 5. Incomplete / Excluded Records */}
      {viewMode === 'incomplete' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-slate-600 dark:text-slate-400">
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3">Record ID</th>
                <th className="py-2 px-3">Emp ID</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Reason</th>
                <th className="py-2 px-3">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {incompleteRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500 font-sans">
                    No incomplete cycles or excluded hardware events in this period.
                  </td>
                </tr>
              ) : (
                incompleteRecords.map((rec: any, idx: number) => (
                  <tr key={idx}>
                    <td className="py-1.5 px-3">{rec.record_type}</td>
                    <td className="py-1.5 px-3">#{rec.record_id}</td>
                    <td className="py-1.5 px-3">{rec.emp_id || '—'}</td>
                    <td className="py-1.5 px-3">{rec.status}</td>
                    <td className="py-1.5 px-3 font-sans">{rec.reason}</td>
                    <td className="py-1.5 px-3">{rec.timestamp || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
