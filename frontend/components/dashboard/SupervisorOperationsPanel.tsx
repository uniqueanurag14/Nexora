import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import { SupervisorEvaluationWeights } from '../../types';
import {
  Activity,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Edit2,
  Factory,
  RefreshCw,
  Save,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';

interface SupervisorOperationsPanelProps {
  onNavigate?: (route: string) => void;
}

interface SupervisorDashboardData {
  scope_mode?: string;
  department?: string | null;
  workforce: {
    total_employees: number;
    active_employees: number;
    currently_assigned: number;
  } | null;
  production: {
    date: string;
    target_qty: number;
    completed_qty: number;
    remaining_qty: number;
    achievement_pct: number | null;
    active_assignments: number;
    completed_assignments: number;
    delayed_assignments: number;
  } | null;
  live_activity: {
    events_today: number;
    active_operators_today: number;
  } | null;
  quality: {
    inspected_qty: number;
    accepted_qty: number;
    rejected_qty: number;
    rework_qty: number;
    open_items: number;
    acceptance_pct: number | null;
  } | null;
  readiness: {
    total_orders: number;
    active_orders: number;
  } | null;
  permissions?: {
    workforce: boolean;
    production: boolean;
    live: boolean;
    quality: boolean;
    readiness: boolean;
  };
}

interface SupervisorEvaluationData {
  weights: SupervisorEvaluationWeights;
  can_edit_weights: boolean;
  period_days: number;
  has_data: boolean;
  overall_score: number | null;
  records_count: number;
  breakdown: {
    production_target: number | null;
    stitching_quality: number | null;
    employee_productivity: number | null;
    on_time_completion: number | null;
    workforce_management: number | null;
  } | null;
}

const METRIC_LABELS: Array<{ key: keyof SupervisorEvaluationWeights; label: string }> = [
  { key: 'production_target', label: 'Production Target' },
  { key: 'stitching_quality', label: 'Stitching Quality' },
  { key: 'employee_productivity', label: 'Employee Productivity' },
  { key: 'on_time_completion', label: 'On-Time Task Completion' },
  { key: 'workforce_management', label: 'Workforce Management' },
];

export const SupervisorOperationsPanel: React.FC<SupervisorOperationsPanelProps> = () => {
  const [dashData, setDashData] = useState<SupervisorDashboardData | null>(null);
  const [dashConnected, setDashConnected] = useState<boolean>(true);
  const [evalData, setEvalData] = useState<SupervisorEvaluationData | null>(null);
  const [evalConnected, setEvalConnected] = useState<boolean>(true);
  const [periodDays, setPeriodDays] = useState<number>(30);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const [isEditingWeights, setIsEditingWeights] = useState<boolean>(false);
  const [draftWeights, setDraftWeights] = useState<SupervisorEvaluationWeights | null>(null);
  const [weightError, setWeightError] = useState<string | null>(null);
  const [weightSaved, setWeightSaved] = useState<string | null>(null);
  const [isSavingWeights, setIsSavingWeights] = useState<boolean>(false);

  const loadData = useCallback(async (days: number) => {
    setIsLoading(true);
    try {
      const [dashRes, evalRes] = await Promise.all([
        api.getSupervisorDashboard().catch(() => ({ success: false, data: null } as any)),
        api.getSupervisorEvaluation(days).catch(() => ({ success: false, data: null } as any)),
      ]);

      if (dashRes?.success && dashRes.data) {
        setDashData(dashRes.data);
        setDashConnected(dashRes.db_connected !== false);
      } else {
        setDashData(null);
      }

      if (evalRes?.success && evalRes.data) {
        setEvalData(evalRes.data);
        setEvalConnected(evalRes.db_connected !== false);
      } else {
        setEvalData(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(periodDays);
  }, [loadData, periodDays]);

  const handleStartEditWeights = () => {
    if (!evalData?.weights) return;
    setDraftWeights({ ...evalData.weights });
    setWeightError(null);
    setWeightSaved(null);
    setIsEditingWeights(true);
  };

  const draftTotal = draftWeights
    ? Math.round(
        (Number(draftWeights.production_target || 0) +
          Number(draftWeights.stitching_quality || 0) +
          Number(draftWeights.employee_productivity || 0) +
          Number(draftWeights.on_time_completion || 0) +
          Number(draftWeights.workforce_management || 0)) *
          100
      ) / 100
    : 0;

  const handleSaveWeights = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftWeights) return;
    if (Math.round(draftTotal * 100) !== 10000) {
      setWeightError(`Weights must add up to 100% (currently ${draftTotal}%).`);
      return;
    }
    setIsSavingWeights(true);
    setWeightError(null);
    try {
      const res = await api.updateSupervisorEvaluationWeights(draftWeights);
      if (res.success && res.data) {
        setIsEditingWeights(false);
        setWeightSaved('Evaluation weights updated.');
        setTimeout(() => setWeightSaved(null), 4000);
        await loadData(periodDays);
      } else {
        setWeightError(res.message || 'Could not save evaluation weights.');
      }
    } catch {
      setWeightError('Unable to reach the server while saving weights.');
    } finally {
      setIsSavingWeights(false);
    }
  };

  if (isLoading && !dashData && !evalData) {
    return null;
  }

  const hasPermittedDashSection = Boolean(
    dashData &&
      (dashData.workforce ||
        dashData.production ||
        dashData.live_activity ||
        dashData.quality ||
        dashData.readiness)
  );
  const hasAnyDashPermFlag = Boolean(
    dashData?.permissions && Object.values(dashData.permissions).some(Boolean)
  );

  if (!hasPermittedDashSection && !evalData && !(dashData && !dashConnected && hasAnyDashPermFlag)) {
    return null;
  }

  return (
    <section aria-label="Supervisor Operations & Evaluation" className="space-y-4">
      {(hasPermittedDashSection || (dashData && !dashConnected && hasAnyDashPermFlag)) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Factory className="w-4 h-4 text-[#0084CC] dark:text-sky-400" />
                Operations Overview
                {dashData?.department ? (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60">
                    {dashData.department}
                  </span>
                ) : null}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live operational metrics restricted to your assigned permissions and data scope.
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadData(periodDays)}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {!dashConnected ? (
            <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400 rounded-lg bg-slate-50 dark:bg-slate-950/40 border border-dashed border-slate-200 dark:border-slate-800">
              Waiting for a database connection. No placeholder figures are shown.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {dashData?.workforce && (
                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Workforce</span>
                    <Users className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  </div>
                  <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {dashData.workforce.active_employees}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dashData.workforce.currently_assigned} assigned · {dashData.workforce.total_employees} total
                  </div>
                </div>
              )}

              {dashData?.production && (
                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Today&apos;s Production</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {dashData.production.completed_qty.toLocaleString()}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">
                      / {dashData.production.target_qty.toLocaleString()}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dashData.production.achievement_pct !== null
                      ? `${dashData.production.achievement_pct}% achieved`
                      : 'No target set'}{' '}
                    · {dashData.production.remaining_qty.toLocaleString()} left
                  </div>
                </div>
              )}

              {dashData?.live_activity && (
                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Live Activity</span>
                    <Activity className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {dashData.live_activity.events_today.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dashData.live_activity.active_operators_today} active operator
                    {dashData.live_activity.active_operators_today !== 1 ? 's' : ''} today
                  </div>
                </div>
              )}

              {dashData?.quality && (
                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Quality Summary</span>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {dashData.quality.acceptance_pct !== null ? `${dashData.quality.acceptance_pct}%` : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dashData.quality.accepted_qty} passed · {dashData.quality.rework_qty} rework · {dashData.quality.rejected_qty} rejected
                  </div>
                </div>
              )}

              {dashData?.readiness && (
                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Active Work Orders</span>
                    <ClipboardCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {dashData.readiness.active_orders}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    of {dashData.readiness.total_orders} total order{dashData.readiness.total_orders !== 1 ? 's' : ''}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {evalData && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Award className="w-4 h-4 text-[#0084CC] dark:text-sky-400" />
                Supervisor Performance Evaluation
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Weighted score calculated strictly from recorded operational activity over the selected period.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={periodDays}
                onChange={e => setPeriodDays(Number(e.target.value))}
                aria-label="Evaluation Period"
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
              >
                <option value={7}>Last 7 Days</option>
                <option value={14}>Last 14 Days</option>
                <option value={30}>Last 30 Days</option>
                <option value={60}>Last 60 Days</option>
                <option value={90}>Last 90 Days</option>
              </select>
              {evalData.can_edit_weights && !isEditingWeights && (
                <button
                  type="button"
                  onClick={handleStartEditWeights}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  Edit Weights
                </button>
              )}
            </div>
          </div>

          {weightSaved && (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
              {weightSaved}
            </div>
          )}

          {isEditingWeights && draftWeights ? (
            <form onSubmit={handleSaveWeights} className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {METRIC_LABELS.map(item => (
                  <label key={item.key} className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                      {item.label} (%)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={draftWeights[item.key]}
                      onChange={e =>
                        setDraftWeights({
                          ...draftWeights,
                          [item.key]: Number(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </label>
                ))}
              </div>
              {weightError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{weightError}</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span
                  className={`text-xs font-bold ${
                    Math.round(draftTotal * 100) === 10000
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  Total: {draftTotal}% (must equal 100%)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditingWeights(false)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  >
                    <X className="w-3.5 h-3.5" /> Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingWeights || Math.round(draftTotal * 100) !== 10000}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isSavingWeights ? 'Saving...' : 'Save Weights'}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-6 gap-3 items-stretch">
              <div className="p-4 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/60 flex flex-col justify-center">
                <span className="text-[11px] font-semibold text-sky-800 dark:text-sky-300">Overall Score</span>
                <div className="font-mono text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                  {evalData.has_data && evalData.overall_score !== null ? `${evalData.overall_score}%` : '—'}
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {!evalConnected
                    ? 'Waiting for database connection'
                    : !evalData.has_data
                    ? 'No operational records yet'
                    : `Based on ${evalData.records_count} record${evalData.records_count !== 1 ? 's' : ''}`}
                </span>
              </div>

              {METRIC_LABELS.map(item => {
                const score = evalData.breakdown ? evalData.breakdown[item.key] : null;
                const weight = evalData.weights[item.key];
                return (
                  <div
                    key={item.key}
                    className="p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 leading-snug">
                        {item.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0">
                        {weight}%
                      </span>
                    </div>
                    <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {score !== null ? `${score}%` : '—'}
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0084CC] dark:bg-sky-400 transition-all"
                        style={{ width: `${score !== null ? Math.min(100, Math.max(0, score)) : 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
