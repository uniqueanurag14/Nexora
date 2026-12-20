import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { OperationsMasterSection } from '../components/operations/OperationsMasterSection';
import { AssignmentsQualitySection } from '../components/operations/AssignmentsQualitySection';
import { PerformanceRewardsSection } from '../components/operations/PerformanceRewardsSection';
import { ReadinessForecastSection } from '../components/operations/ReadinessForecastSection';
import { AccessDeniedView } from '../components/AccessDeniedView';
import {
  Activity,
  Cog,
  ClipboardCheck,
  ShieldCheck,
  PackageCheck,
  TrendingUp,
  Trophy,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';

export type OperationsEngineTab =
  | 'performance'
  | 'operations'
  | 'assignments'
  | 'forecasting'
  | 'rewards';

interface OperationPerformanceEnginePageProps {
  initialTab?: OperationsEngineTab;
  onNavigate?: (route: string) => void;
}

export const OperationPerformanceEnginePage: React.FC<OperationPerformanceEnginePageProps> = ({
  initialTab = 'performance',
  onNavigate,
}) => {
  const { user, hasPermission } = useAuth();
  const [activeTab, setActiveTab] = useState<OperationsEngineTab>(initialTab);
  const [options, setOptions] = useState<{
    departments: any[];
    employees: any[];
    operations: any[];
    products: any[];
    work_orders: any[];
    shifts: any[];
  }>({
    departments: [],
    employees: [],
    operations: [],
    products: [],
    work_orders: [],
    shifts: [],
  });
  const [summary, setSummary] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const isSuper = user?.role === 'super_admin' || (user?.roles || []).includes('super_admin');
  const canViewPerformance =
    isSuper ||
    hasPermission('operations.performance.view') ||
    hasPermission('performance.view') ||
    hasPermission('reports.employee_performance.view') ||
    hasPermission('dashboard.employee_performance.view');
  const canViewSelfScorecard = canViewPerformance || hasPermission('performance.view_self');
  const canViewProdReports =
    isSuper ||
    hasPermission('reports.production.view') ||
    hasPermission('operations.readiness.view') ||
    hasPermission('operations.manage') ||
    canViewPerformance;
  const canViewRewards =
    isSuper ||
    hasPermission('operations.rewards.view') ||
    hasPermission('operations.rewards.manage') ||
    hasPermission('operations.rewards.approve') ||
    hasPermission('dashboard.rewards.view');
  const canViewSummary =
    isSuper ||
    hasPermission('operations.view') ||
    hasPermission('operations.manage') ||
    hasPermission('operations.performance.view') ||
    hasPermission('operations.readiness.view') ||
    hasPermission('operations.quality.view') ||
    hasPermission('operations.quality.inspect') ||
    hasPermission('operations.quality.approve') ||
    hasPermission('operations.assignments.manage') ||
    hasPermission('operations.forecasts.view') ||
    hasPermission('dashboard.employee_summary.view') ||
    hasPermission('dashboard.production_summary.view');
  const canManageOps = isSuper || hasPermission('operations.manage');
  const canViewOps = isSuper || hasPermission('operations.view');
  const canCreateOps = isSuper || hasPermission('operations.create') || canManageOps;
  const canEditOps = isSuper || hasPermission('operations.edit') || canManageOps;
  const canToggleOpStatus = isSuper || hasPermission('operations.status.manage') || canManageOps;
  const canDeleteOps = isSuper || hasPermission('operations.delete');
  const canManageShifts = isSuper || hasPermission('operations.shifts.manage') || canManageOps;
  const canManageStandards = isSuper || hasPermission('operations.standard_time.manage');
  const canViewStdHistory = isSuper || hasPermission('operations.standard_time.history.view') || canManageStandards;
  const canAssign = isSuper || hasPermission('operations.assignments.manage');
  const canRecordDowntime = isSuper || hasPermission('operations.downtime.record') || canAssign;
  const canApproveDowntime = isSuper || hasPermission('operations.downtime.approve') || canAssign;
  const canApproveQc =
    isSuper || hasPermission('operations.quality.approve') || hasPermission('operations.quality.inspect');
  const canApproveFinalQc =
    isSuper || hasPermission('operations.quality.final_approve') || hasPermission('operations.quality.approve');
  const canCorrectProduction = isSuper || hasPermission('operations.production.correct');
  const canManageReadiness = isSuper || hasPermission('operations.readiness.manage');
  const canExport = isSuper || hasPermission('operations.reports.export');
  const canManageRewards = isSuper || hasPermission('operations.rewards.manage');
  const canApproveRewards = isSuper || hasPermission('operations.rewards.approve');
  const canManageOvertime = isSuper || hasPermission('operations.overtime.manage') || canManageOps;
  const canRequestOvertime = isSuper || hasPermission('operations.overtime.request') || canManageOvertime;
  const canApproveOvertime = isSuper || hasPermission('operations.overtime.approve') || canManageOps;
  const canViewCalculations =
    isSuper ||
    hasPermission('performance.calculations.view') ||
    hasPermission('performance.operations_breakdown.view') ||
    hasPermission('performance.department_breakdown.view') ||
    canViewPerformance ||
    canViewSelfScorecard;
  const canRecalculate = isSuper || hasPermission('performance.recalculate') || canManageRewards;
  const canReviewFlags =
    isSuper ||
    hasPermission('performance.flags.review') ||
    canCorrectProduction ||
    canApproveDowntime;
  const canManageThresholds =
    isSuper || hasPermission('performance.thresholds.manage') || canManageRewards;

  const canViewQualityTab =
    isSuper ||
    hasPermission('operations.quality.view') ||
    hasPermission('operations.quality.inspect') ||
    hasPermission('operations.quality.approve') ||
    hasPermission('operations.quality.final_approve');
  const canViewReadinessTab =
    isSuper || hasPermission('operations.readiness.view') || hasPermission('operations.readiness.manage');
  const canViewForecastingTab =
    isSuper || hasPermission('operations.forecasts.view') || hasPermission('operations.forecasting.view');
  const canAccessActiveTab =
    activeTab === 'performance'
      ? canViewPerformance || canViewSelfScorecard || canViewProdReports || canViewCalculations
      : activeTab === 'rewards'
      ? canViewRewards
      : activeTab === 'operations'
      ? isSuper ||
        canViewOps ||
        canCreateOps ||
        canEditOps ||
        canManageOps ||
        canManageShifts ||
        canManageStandards ||
        canViewStdHistory ||
        canToggleOpStatus ||
        canDeleteOps
      : activeTab === 'assignments'
      ? isSuper || canAssign || canRecordDowntime || canApproveDowntime
      : activeTab === 'forecasting'
      ? canViewForecastingTab
      : false;

  const loadHeaderData = useCallback(async () => {
    if (!canAccessActiveTab) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const shouldLoadSummary = canViewSummary && activeTab === 'performance';
    const [optRes, sumRes] = await Promise.all([
      api.operationsEngine.getOptions(),
      shouldLoadSummary ? api.operationsEngine.getDashboardSummary() : Promise.resolve({ success: false, data: null }),
    ]);
    if (optRes.success && optRes.data) {
      setOptions({
        departments: optRes.data.departments || [],
        employees: optRes.data.employees || [],
        operations: optRes.data.operations || [],
        products: optRes.data.products || [],
        work_orders: optRes.data.work_orders || optRes.data.production_orders || [],
        shifts: optRes.data.shifts || [],
      });
    } else if (!optRes.success) {
      setError(optRes.message || 'Unable to load operations master data.');
    }
    if (sumRes.success && sumRes.data) {
      setSummary(sumRes.data);
    } else if (!shouldLoadSummary) {
      setSummary(null);
    }
    setLoading(false);
  }, [canAccessActiveTab, canViewSummary, activeTab]);

  useEffect(() => {
    loadHeaderData();
  }, [loadHeaderData]);

  const switchTab = (tab: OperationsEngineTab) => {
    setActiveTab(tab);
    if (onNavigate) {
      if (tab === 'operations') onNavigate('/workforce/operations-engine/operations');
      else if (tab === 'assignments') onNavigate('/workforce/operations-engine/assignments');
      else if (tab === 'forecasting') onNavigate('/workforce/operations-engine/forecasting');
      else if (tab === 'rewards') onNavigate('/workforce/operations-engine/rewards');
      else onNavigate('/workforce/operations-engine');
    }
  };

  const sectionMeta: Record<
    OperationsEngineTab,
    { title: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }
  > = {
    performance: {
      title: 'Fair Performance & Reports',
      subtitle: 'Standard-time-earned productivity, quality-adjusted scoring, snapshots, and exportable reports.',
      icon: Activity,
    },
    operations: {
      title: 'Operation & Standard Time Management',
      subtitle: 'Maintain the central operations list and approved completion times.',
      icon: Cog,
    },
    assignments: {
      title: 'Assign Operations',
      subtitle: 'Employee operation assignments, mid-shift transfers, hardware exception resolution, and downtime tracking.',
      icon: ClipboardCheck,
    },
    forecasting: {
      title: 'Forecasting & Bottlenecks',
      subtitle: 'Bottleneck-constrained daily, weekly, and monthly finished-product output estimates and staffing recommendations.',
      icon: TrendingUp,
    },
    rewards: {
      title: 'Best Employee & Rewards',
      subtitle: 'Fair eligibility scoring, reward categories, nominations, and management approval workflow.',
      icon: Trophy,
    },
  };

  const activeMeta = sectionMeta[activeTab] || sectionMeta.performance;
  const ActiveIcon = activeMeta.icon;

  if (!canAccessActiveTab) {
    return (
      <AccessDeniedView
        attemptedRoute={`/workforce/operations-engine${activeTab === 'performance' ? '' : `/${activeTab}`}`}
        userRole={user?.role}
        onReturnDashboard={() => onNavigate?.('/dashboard')}
        onOpenProfile={hasPermission('profile.view') || hasPermission('menu.profile') ? () => onNavigate?.('/profile') : undefined}
      />
    );
  }

  return (
    <div className="p-6 max-w-[1600px] mx-auto space-y-6">
      {/* Dedicated Section Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-200 dark:border-sky-500/30 flex items-center justify-center text-[#0084CC] dark:text-sky-400 shrink-0 mt-0.5">
            <ActiveIcon className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {activeMeta.title}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {activeMeta.subtitle}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'performance' &&
            onNavigate &&
            (isSuper ||
              hasPermission('performance.dashboard.view') ||
              hasPermission('dashboard.employee_performance.view') ||
              hasPermission('operations.performance.view')) && (
              <button
                type="button"
                onClick={() => onNavigate('/workforce/performance/dashboard')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors"
              >
                <TrendingUp className="w-3.5 h-3.5" />
                Employee Performance Dashboard
              </button>
            )}
          <button
            type="button"
            onClick={loadHeaderData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Sync Live Data
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 p-3.5 border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-sm rounded-lg">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Database Synchronization Notice</p>
            <p className="text-xs mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Executive KPI Strip shown on Fair Performance & Reports overview */}
      {activeTab === 'performance' && (
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Active Roster / Today</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {summary?.employees_recorded_today ?? 0} / {summary?.active_employees ?? 0}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Today Components</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {summary?.daily_component_production ?? 0}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Assembly Ready Sets</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-sky-700 dark:text-sky-400 tabular-nums">
              {summary?.assembly_ready_toys ?? 0}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Finished Readiness</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-[#0084CC] dark:text-cyan-400 tabular-nums">
              {Number(summary?.finished_toy_readiness_pct ?? 0).toFixed(1)}%
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Quality Acceptance</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {summary?.quality_acceptance_rate_pct != null
                ? `${Number(summary.quality_acceptance_rate_pct).toFixed(1)}%`
                : '—'}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">HW Exceptions Open</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {summary?.open_hardware_exceptions ?? 0}
            </div>
          </div>
        </div>
      )}

      {/* Active Workspace Section */}
      <div>
        {activeTab === 'performance' && (
          <PerformanceRewardsSection
            mode="performance"
            options={options}
            canViewPerformance={canViewPerformance}
            canViewSelfScorecard={canViewSelfScorecard}
            canViewProdReports={canViewProdReports}
            canViewRewards={canViewRewards}
            canExport={canExport}
            canManagePolicy={canManageRewards}
            canManageRewards={canManageRewards}
            canApproveRewards={canApproveRewards}
            canViewCalculations={canViewCalculations}
            canRecalculate={canRecalculate}
            canReviewFlags={canReviewFlags}
            canManageThresholds={canManageThresholds}
          />
        )}
        {activeTab === 'operations' && (
          <OperationsMasterSection
            options={options}
            canManage={canManageOps}
            canCreate={canCreateOps}
            canEdit={canEditOps}
            canManageShifts={canManageShifts}
            canManageStandards={canManageStandards}
            canViewStandardHistory={canViewStdHistory}
            canToggleStatus={canToggleOpStatus}
            canDelete={canDeleteOps}
            canManageOvertime={canManageOvertime}
            canRequestOvertime={canRequestOvertime}
            canApproveOvertime={canApproveOvertime}
            canExport={canExport}
            onRefreshOptions={loadHeaderData}
          />
        )}
        {activeTab === 'assignments' && (
          <AssignmentsQualitySection
            options={options}
            canAssign={canAssign}
            canApproveQc={canApproveQc}
            canApproveFinalQc={canApproveFinalQc}
            canCorrectProduction={canCorrectProduction}
            canRecordDowntime={canRecordDowntime}
            canApproveDowntime={canApproveDowntime}
            initialSubView="assignments"
            onSubViewChange={(nextSub) => {
              if (nextSub === 'assignments' && activeTab !== 'assignments') {
                switchTab('assignments');
              }
            }}
          />
        )}
        {activeTab === 'forecasting' && (
          <ReadinessForecastSection
            mode="forecasting"
            options={options}
            canManageReadiness={canManageReadiness}
            canApproveQc={canApproveQc}
          />
        )}
        {activeTab === 'rewards' && (
          <PerformanceRewardsSection
            mode="rewards"
            options={options}
            canViewPerformance={canViewPerformance}
            canViewSelfScorecard={canViewSelfScorecard}
            canViewProdReports={canViewProdReports}
            canViewRewards={canViewRewards}
            canExport={canExport}
            canManagePolicy={canManageRewards}
            canManageRewards={canManageRewards}
            canApproveRewards={canApproveRewards}
          />
        )}
      </div>
    </div>
  );
};
