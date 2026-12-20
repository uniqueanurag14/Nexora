import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useConfirm } from '../context/ConfirmDialogContext';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { api } from '../services/api';
import { UserAvatar } from '../components/UserAvatar';
import { getDisplayName } from '../utils/userUtils';
import { resolveDashboardPersona } from '../../shared/rbacNavigation';
import {
  AdminSystemAndRolesSection,
  DepartmentPerformanceTableSection,
  EmployeePersonalHistoryAndRewardsSection,
  OperationsFloorProgressSection,
  QualityInspectorQueueSection,
  QuickActionsAndTasksSection,
} from '../components/dashboard/RoleDashboardPanels';
import { SupervisorOperationsPanel } from '../components/dashboard/SupervisorOperationsPanel';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Award,
  Bell,
  Bookmark,
  Building2,
  CalendarDays,
  CheckCheck,
  CheckCircle2,
  Clock,
  Database,
  FileSpreadsheet,
  FileText,
  Info,
  Key,
  LayoutDashboard,
  PackageCheck,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';

interface DashboardPageProps {
  onNavigate?: (route: string) => void;
  onNavigateTab?: (tab: string) => void;
}

type PeriodPreset = 'today' | 'yesterday' | 'this_week' | 'this_month' | 'custom';

const PERIOD_OPTIONS: Array<{ value: PeriodPreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'this_week', label: 'This Week' },
  { value: 'this_month', label: 'This Month' },
  { value: 'custom', label: 'Custom' },
];

const GOVERNANCE_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  registered_accounts: Users,
  departments_count: Building2,
  system_roles: Key,
  active_sessions: Smartphone,
};

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const { user, activeRoles, hasPermission, hasAnyPermission } = useAuth();
  const { confirm } = useConfirm();
  const { isDark } = useTheme();

  const [widgetsData, setWidgetsData] = useState<any>(null);
  const [config, setConfig] = useState<any>(null);
  const [period, setPeriod] = useState<PeriodPreset>('this_month');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>('');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('');

  const [summaryData, setSummaryData] = useState<any>(null);
  const [productionData, setProductionData] = useState<any>(null);
  const [qualityData, setQualityData] = useState<any>(null);
  const [employeePerfData, setEmployeePerfData] = useState<any>(null);
  const [productReadinessData, setProductReadinessData] = useState<any>(null);
  const [forecastData, setForecastData] = useState<any>(null);
  const [notificationsData, setNotificationsData] = useState<any>(null);
  const [recentActivity, setRecentActivity] = useState<any[]>([]);
  const [roleInsights, setRoleInsights] = useState<any>(null);

  const [isConfigLoading, setIsConfigLoading] = useState<boolean>(true);
  const [isDataLoading, setIsDataLoading] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [pgUnavailable, setPgUnavailable] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const [filterPresets, setFilterPresets] = useState<any[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [showSavePreset, setShowSavePreset] = useState<boolean>(false);
  const [presetNameInput, setPresetNameInput] = useState<string>('');
  const [chartMode, setChartMode] = useState<'trend' | 'multi_period'>('trend');
  const [multiPeriodData, setMultiPeriodData] = useState<any | null>(null);

  const widgetAccess = config?.widget_access || {};
  const effectiveRoles = useMemo(
    () => (activeRoles.length > 0 ? activeRoles : user?.active_roles || []),
    [activeRoles, user?.active_roles]
  );
  const scope: 'company' | 'department' | 'self' =
    config?.scope || (effectiveRoles.includes('super_admin') || effectiveRoles.includes('admin') ? 'company' : 'self');
  const personaMeta = useMemo(
    () => widgetsData?.persona || resolveDashboardPersona(effectiveRoles[0] || '', effectiveRoles),
    [widgetsData?.persona, effectiveRoles]
  );

  const canViewFairPerformance =
    hasPermission('operations.performance.view') ||
    hasPermission('performance.view') ||
    hasPermission('reports.employee_performance.view') ||
    hasPermission('dashboard.employee_performance.view');

  const canViewRewards =
    hasPermission('operations.rewards.view') ||
    hasPermission('operations.rewards.manage') ||
    hasPermission('operations.rewards.approve') ||
    hasPermission('dashboard.rewards.view');

  const canViewAssignments = hasAnyPermission([
    'operations.assignments.view',
    'operations.assignments.manage',
    'operations.workforce.view',
    'operations.engine.view',
    'operations.view',
    'performance.view',
  ]);

  const canViewQuality = hasAnyPermission([
    'operations.quality.view',
    'operations.engine.view',
    'operations.view',
  ]);

  const canViewReadiness = hasAnyPermission([
    'operations.readiness.view',
    'operations.engine.view',
  ]);

  const canViewForecasting = hasAnyPermission([
    'operations.forecasts.view',
    'operations.engine.view',
  ]);

  const navigateSafe = useCallback(
    (route: string) => {
      if (onNavigate && route) onNavigate(route);
    },
    [onNavigate]
  );

  const todayDisplay = useMemo(
    () =>
      new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date()),
    []
  );

  const queryParams = useMemo(() => {
    const p: Record<string, string | number | undefined> = {
      period,
      start_date: period === 'custom' && startDate ? startDate : undefined,
      end_date: period === 'custom' && endDate ? endDate : undefined,
      department_id: selectedDepartmentId || undefined,
      employee_id: selectedEmployeeId || undefined,
    };
    return p;
  }, [period, startDate, endDate, selectedDepartmentId, selectedEmployeeId]);

  const availableDepartments: Array<{ id: number; code: string; name: string }> =
    config?.filter_options?.departments || [];

  const availableEmployees = useMemo(() => {
    const all: Array<{ id: number; emp_id: string; name: string; department_id: number | null; department: string }> =
      config?.filter_options?.employees || [];
    if (!selectedDepartmentId) return all;
    return all.filter((e) => String(e.department_id || '') === selectedDepartmentId);
  }, [config?.filter_options?.employees, selectedDepartmentId]);

  const loadConfigAndWidgets = useCallback(async () => {
    setIsConfigLoading(true);
    setError(null);
    setPgUnavailable(false);
    try {
      const [widgetsRes, configRes] = await Promise.all([
        api.dashboard.getWidgets(),
        api.dashboard.getConfig(),
      ]);

      if (widgetsRes.success && widgetsRes.data) {
        setWidgetsData(widgetsRes.data);
        if (widgetsRes.data.systemReadiness?.database === 'unavailable') {
          setPgUnavailable(true);
        }
      }

      if (configRes.success && configRes.data) {
        setConfig(configRes.data);
        setPgUnavailable(false);
      } else {
        const msg = String(configRes.message || '');
        if (msg.toLowerCase().includes('postgres') || msg.toLowerCase().includes('unavailable')) {
          setPgUnavailable(true);
          setConfig(null);
        } else if (msg) {
          setError(msg);
        }
      }
    } catch {
      setError('Failed to connect to dashboard API. Please retry.');
    } finally {
      setIsConfigLoading(false);
    }
  }, []);

  const loadAuthorizedWidgets = useCallback(async () => {
    if (!config?.widget_access) return;
    setIsDataLoading(true);
    setError(null);
    const wa = config.widget_access;
    const errors: string[] = [];

    try {
      const tasks: Promise<void>[] = [];

      if (wa.employee_summary || wa.production_summary || wa.product_readiness || wa.production_forecast) {
        tasks.push(
          api.dashboard.getSummary(queryParams).then((r) => {
            if (r.success) setSummaryData(r.data);
            else if (r.message) errors.push(r.message);
          })
        );
      } else {
        setSummaryData(null);
      }

      if (wa.employee_performance) {
        tasks.push(
          api.dashboard.getEmployeePerformance({ ...queryParams, limit: 8 }).then((r) => {
            if (r.success) setEmployeePerfData(r.data);
          })
        );
      } else {
        setEmployeePerfData(null);
      }

      if (wa.production_analytics) {
        tasks.push(
          api.dashboard.getProduction(queryParams).then((r) => {
            if (r.success) setProductionData(r.data);
          })
        );
      } else {
        setProductionData(null);
      }

      if (wa.quality_reports) {
        tasks.push(
          api.dashboard.getQuality(queryParams).then((r) => {
            if (r.success) setQualityData(r.data);
          })
        );
      } else {
        setQualityData(null);
      }

      if (wa.product_readiness) {
        tasks.push(
          api.dashboard.getProductReadiness(queryParams).then((r) => {
            if (r.success) setProductReadinessData(r.data);
          })
        );
      } else {
        setProductReadinessData(null);
      }

      if (wa.production_forecast) {
        tasks.push(
          api.dashboard.getForecast(queryParams).then((r) => {
            if (r.success) setForecastData(r.data);
          })
        );
      } else {
        setForecastData(null);
      }

      if (wa.notifications) {
        tasks.push(
          api.dashboard.getNotifications().then((r) => {
            if (r.success) setNotificationsData(r.data);
          })
        );
      } else {
        setNotificationsData(null);
      }

      if (wa.recent_activity) {
        tasks.push(
          api.dashboard.getRecentActivity().then((r) => {
            if (r.success && Array.isArray(r.data)) setRecentActivity(r.data);
          })
        );
      } else {
        setRecentActivity([]);
      }

      if (wa.production_analytics && chartMode === 'multi_period') {
        tasks.push(
          api.dashboard.getMultiPeriod(queryParams).then((r) => {
            if (r.success) setMultiPeriodData(r.data);
          })
        );
      }

      tasks.push(
        api.dashboard
          .getRoleInsights(queryParams)
          .then((r) => {
            if (r.success && r.data) setRoleInsights(r.data);
            else setRoleInsights(null);
          })
          .catch(() => {
            setRoleInsights(null);
          })
      );

      await Promise.all(tasks);
      if (errors.length > 0) {
        setError(errors[0]);
      }
    } catch {
      setError('Failed to refresh dashboard metrics.');
    } finally {
      setIsDataLoading(false);
    }
  }, [config, queryParams, chartMode]);

  const loadFilterPresets = useCallback(async () => {
    try {
      const res = await api.dashboard.listFilterPresets();
      if (res.success && Array.isArray(res.data)) {
        setFilterPresets(res.data);
      }
    } catch {
      // Presets require PostgreSQL; ignore silently if unavailable
    }
  }, []);

  useEffect(() => {
    loadConfigAndWidgets();
    const onRbacUpdated = () => {
      loadConfigAndWidgets();
    };
    window.addEventListener('nexora:rbac-updated', onRbacUpdated);
    return () => window.removeEventListener('nexora:rbac-updated', onRbacUpdated);
  }, [loadConfigAndWidgets]);

  useEffect(() => {
    if (config) {
      loadAuthorizedWidgets();
      loadFilterPresets();
    }
  }, [config, loadAuthorizedWidgets, loadFilterPresets]);

  const handleApplyPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const found = filterPresets.find((p) => String(p.id) === presetId);
    const rawFj = found?.filter_json ?? found?.filters_json;
    if (!rawFj) return;
    const fj = typeof rawFj === 'string' ? JSON.parse(rawFj) : rawFj;
    if (fj.period) setPeriod(fj.period);
    if (fj.start_date !== undefined) setStartDate(fj.start_date || '');
    if (fj.end_date !== undefined) setEndDate(fj.end_date || '');
    if (fj.department_id !== undefined) setSelectedDepartmentId(fj.department_id ? String(fj.department_id) : '');
    if (fj.employee_id !== undefined) setSelectedEmployeeId(fj.employee_id ? String(fj.employee_id) : '');
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetNameInput.trim()) return;
    const res = await api.dashboard.saveFilterPreset({
      preset_name: presetNameInput.trim(),
      filter_json: {
        period,
        start_date: startDate,
        end_date: endDate,
        department_id: selectedDepartmentId || undefined,
        employee_id: selectedEmployeeId || undefined,
      },
    });
    if (res.success) {
      setPresetNameInput('');
      setShowSavePreset(false);
      setExportMessage(`Saved filter preset "${res.data?.preset_name || presetNameInput.trim()}".`);
      await loadFilterPresets();
    }
  };

  const handleDeletePreset = async (id: number) => {
    const confirmed = await confirm({
      title: 'Delete Filter Preset?',
      message: 'Are you sure you want to delete this saved filter preset?',
      secondaryMessage: 'This action cannot be undone.',
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;
    const res = await api.dashboard.deleteFilterPreset(id);
    if (res.success) {
      if (selectedPresetId === String(id)) setSelectedPresetId('');
      await loadFilterPresets();
    }
  };

  const handleMarkNotificationRead = async (id: number) => {
    const res = await api.dashboard.markNotificationRead(id);
    if (res.success) {
      const updated = await api.dashboard.getNotifications();
      if (updated.success) setNotificationsData(updated.data);
    }
  };

  const handleMarkAllRead = async () => {
    const res = await api.dashboard.markAllNotificationsRead();
    if (res.success) {
      const updated = await api.dashboard.getNotifications();
      if (updated.success) setNotificationsData(updated.data);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setIsExporting(true);
    setExportMessage(null);
    try {
      await api.dashboard.exportReport(format, queryParams);
      setExportMessage(`Dashboard ${format.toUpperCase()} summary exported.`);
    } catch (err: any) {
      setExportMessage(err?.message || `Failed to export ${format.toUpperCase()} report.`);
    } finally {
      setIsExporting(false);
    }
  };

  const notifications: any[] = notificationsData?.notifications || [];
  const unreadCount: number = notificationsData?.unread_count || 0;
  const dailyTrend: any[] = productionData?.daily_trend || [];
  const qualitySummary = qualityData?.summary || null;
  const leaderboard: any[] = employeePerfData?.leaderboard || [];
  const readinessOrders: any[] = productReadinessData?.orders || [];
  const forecasts: any[] = forecastData?.forecasts || [];
  const governanceCards: any[] = widgetsData?.summaryCards || [];
  const effectiveRecentActivity: any[] =
    recentActivity.length > 0 ? recentActivity : widgetsData?.recentActivity || [];

  const periodTotals = useMemo(() => {
    const submitted = dailyTrend.reduce((s, d) => s + Number(d.submitted_qty || 0), 0);
    const accepted = dailyTrend.reduce((s, d) => s + Number(d.accepted_qty || 0), 0);
    const pending = Number(summaryData?.production_kpis?.pending_quality_inspection_qty ?? 0);
    return { submitted, accepted, pending };
  }, [dailyTrend, summaryData]);

  const kpiCards = useMemo(() => {
    const cards: Array<{
      key: string;
      label: string;
      value: string;
      detail: string;
      route: string;
      icon: React.ComponentType<{ className?: string }>;
      iconWrapClass: string;
      delta?: number | null;
    }> = [];

    if (widgetAccess.employee_summary) {
      const ek = summaryData?.employee_kpis;
      const evaluated = Number(ek?.evaluated_employees ?? 0);
      const activeEmp = Number(ek?.active_employees ?? 0);
      cards.push({
        key: 'workforce',
        label: scope === 'self' ? 'My Productivity' : 'Workforce Productivity',
        value: ek && evaluated > 0 && ek.avg_productivity_pct != null ? `${Number(ek.avg_productivity_pct).toFixed(1)}%` : '0.0%',
        detail: `${activeEmp.toLocaleString()} active employee${activeEmp === 1 ? '' : 's'} · ${Number(ek?.below_target_count ?? 0)} below target`,
        route: ek?.drilldown_route || '',
        icon: Users,
        iconWrapClass: 'bg-sky-50 dark:bg-sky-950/60 text-[#0084CC] dark:text-sky-400 border-sky-200/70 dark:border-sky-800/60',
        delta: ek?.avg_productivity_delta_pct ?? null,
      });
    }

    if (widgetAccess.production_summary) {
      const pk = summaryData?.production_kpis;
      cards.push({
        key: 'production',
        label: 'Accepted Output',
        value: Number(pk?.accepted_output_qty ?? 0).toLocaleString(),
        detail: `${Number(pk?.pending_quality_inspection_qty ?? 0).toLocaleString()} pending QC · ${Number(pk?.active_production_orders ?? 0)} active order(s)`,
        route: '/workforce/operations-engine',
        icon: Activity,
        iconWrapClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-200/70 dark:border-emerald-800/60',
        delta: pk?.accepted_output_delta_pct ?? null,
      });
    }

    if (widgetAccess.product_readiness) {
      const fk = summaryData?.finished_product_kpis;
      cards.push({
        key: 'readiness',
        label: 'Finished Readiness',
        value: `${Number(fk?.finished_product_readiness_pct ?? 0).toFixed(1)}%`,
        detail: `${Number(fk?.final_approved_finished_qty ?? 0).toLocaleString()} finished · ${Number(fk?.assembly_ready_sets_qty ?? 0).toLocaleString()} ready sets`,
        route: '/workforce/operations-engine/forecasting',
        icon: PackageCheck,
        iconWrapClass: 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 border-sky-200/70 dark:border-sky-800/60',
      });
    }

    if (widgetAccess.production_forecast) {
      const fc = summaryData?.forecast_kpis;
      cards.push({
        key: 'forecast',
        label: 'Est. Daily Output',
        value: Number(fc?.expected_daily_finished_qty ?? 0).toLocaleString(),
        detail: fc?.primary_bottleneck ? `Bottleneck: ${fc.primary_bottleneck}` : 'No bottleneck flagged',
        route: fc?.drilldown_route || '/workforce/operations-engine/forecasting',
        icon: TrendingUp,
        iconWrapClass: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-200/70 dark:border-amber-800/60',
      });
    }

    if (cards.length < 4 && widgetAccess.notifications) {
      cards.push({
        key: 'alerts',
        label: 'Unread Alerts',
        value: String(unreadCount),
        detail: unreadCount > 0 ? `${notifications.length} active notification(s)` : 'All operational alerts reviewed',
        route: '#dashboard-notifications',
        icon: Bell,
        iconWrapClass:
          unreadCount > 0
            ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-200/70 dark:border-amber-800/60'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700',
      });
    }

    return cards.slice(0, 4);
  }, [widgetAccess, summaryData, unreadCount, notifications.length, scope]);

  const hasAnalyticsWidgets = Boolean(
    widgetAccess.employee_summary ||
      widgetAccess.production_summary ||
      widgetAccess.employee_performance ||
      widgetAccess.production_analytics ||
      widgetAccess.quality_reports ||
      widgetAccess.product_readiness ||
      widgetAccess.production_forecast
  );

  const hasAnyWidget = Boolean(
    hasAnalyticsWidgets ||
      widgetAccess.notifications ||
      widgetAccess.recent_activity ||
      governanceCards.length > 0 ||
      effectiveRecentActivity.length > 0 ||
      (widgetsData?.quickActions && widgetsData.quickActions.length > 0) ||
      Boolean(widgetsData?.rolesOverview) ||
      Boolean(widgetsData?.systemHealth)
  );

  const chartColors = {
    grid: isDark ? '#1e293b' : '#e2e8f0',
    axis: isDark ? '#94a3b8' : '#64748b',
    tooltipBg: isDark ? '#0f172a' : '#ffffff',
    tooltipBorder: isDark ? '#334155' : '#e2e8f0',
    tooltipText: isDark ? '#f1f5f9' : '#0f172a',
    primary: '#0084CC',
    accepted: isDark ? '#34d399' : '#059669',
  };

  const qualityBreakdown = useMemo(() => {
    const inspected = Number(qualitySummary?.inspected_qty || 0);
    const pct = (val: number) => (inspected > 0 ? Math.min(100, Math.round((val / inspected) * 1000) / 10) : 0);
    return [
      {
        label: 'First-Pass Approved',
        qty: Number(qualitySummary?.first_pass_accepted_qty || 0),
        pct: pct(Number(qualitySummary?.first_pass_accepted_qty || 0)),
        barClass: 'bg-emerald-500 dark:bg-emerald-400',
      },
      {
        label: 'Accepted After Rework',
        qty: Number(qualitySummary?.accepted_after_rework_qty || 0),
        pct: pct(Number(qualitySummary?.accepted_after_rework_qty || 0)),
        barClass: 'bg-[#0084CC] dark:bg-sky-400',
      },
      {
        label: 'Rework Required',
        qty: Number(qualitySummary?.rework_qty || 0),
        pct: pct(Number(qualitySummary?.rework_qty || 0)),
        barClass: 'bg-amber-500 dark:bg-amber-400',
      },
      {
        label: 'Rejected',
        qty: Number(qualitySummary?.rejected_qty || 0),
        pct: pct(Number(qualitySummary?.rejected_qty || 0)),
        barClass: 'bg-rose-500 dark:bg-rose-400',
      },
    ];
  }, [qualitySummary]);

  const finalAcceptancePct = Number(qualitySummary?.final_acceptance_pct ?? 0);
  const firstPassPct = Number(qualitySummary?.first_pass_quality_pct ?? 0);
  const inspectedTotal = Number(qualitySummary?.inspected_qty ?? 0);
  const ringRadius = 38;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (Math.min(100, Math.max(0, finalAcceptancePct)) / 100) * ringCircumference;

  const severityIcon = (severity: string) => {
    if (severity === 'critical') return <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />;
    if (severity === 'warning') return <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />;
    if (severity === 'success') return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />;
    return <Info className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0 mt-0.5" />;
  };

  const kpiGridCols =
    kpiCards.length === 1
      ? 'grid-cols-1 sm:grid-cols-2'
      : kpiCards.length === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : kpiCards.length === 3
      ? 'grid-cols-1 sm:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';

  const govGridCols =
    governanceCards.length <= 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : governanceCards.length === 3
      ? 'grid-cols-1 sm:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';

  const personalSnapshot = scope === 'self' && leaderboard.length > 0 ? leaderboard[0] : null;
  const isSupervisorOrAdmin = personaMeta.persona !== 'employee' && personaMeta.persona !== 'quality_inspector';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Executive Role-Aware Control Header */}
      <header className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden transition-colors">
        <div className="px-5 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <UserAvatar
              user={user}
              size="lg"
              shape="rounded"
              className="w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                Welcome back, {getDisplayName(user)}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {personaMeta.subtitle}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums whitespace-nowrap">
                  <CalendarDays className="w-3.5 h-3.5 text-[#0084CC] dark:text-sky-400 shrink-0" />
                  {todayDisplay}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-semibold text-[#0084CC] dark:text-sky-400 whitespace-nowrap">
                  {personaMeta.focusLabel}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 capitalize whitespace-nowrap">
                  <Shield className="w-3.5 h-3.5 text-[#0084CC] dark:text-sky-400 shrink-0" />
                  {user?.role?.replace(/_/g, ' ') || 'User'}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="whitespace-nowrap">{user?.department || 'Company-Wide'}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="capitalize whitespace-nowrap text-slate-600 dark:text-slate-300">
                  {scope} scope
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
            <button
              type="button"
              onClick={() => (config ? loadAuthorizedWidgets() : loadConfigAndWidgets())}
              disabled={isDataLoading || isConfigLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isDataLoading || isConfigLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            {hasAnalyticsWidgets && widgetAccess.export_excel && (
              <button
                type="button"
                onClick={() => handleExport('xlsx')}
                disabled={isExporting}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Excel
              </button>
            )}

            {hasAnalyticsWidgets && widgetAccess.export_pdf && (
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={isExporting}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
              >
                <FileText className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                PDF
              </button>
            )}
          </div>
        </div>

        {/* Tier 2: Authorized Period, Department, Employee & Saved Views Bar */}
        {hasAnalyticsWidgets && (
          <div className="px-5 py-3 sm:px-6 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label="Reporting period"
                className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
              >
                {PERIOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPeriod(opt.value)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                      period === opt.value
                        ? 'bg-[#0084CC] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {period === 'custom' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    aria-label="Start date"
                    className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0084CC]"
                  />
                  <span className="text-xs text-slate-400">to</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    aria-label="End date"
                    className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0084CC]"
                  />
                </div>
              )}

              {scope !== 'self' && availableDepartments.length > 0 && (
                <select
                  value={selectedDepartmentId}
                  onChange={(e) => {
                    const nextDept = e.target.value;
                    setSelectedDepartmentId(nextDept);
                    if (nextDept && selectedEmployeeId) {
                      const empMatch = (config?.filter_options?.employees || []).find(
                        (emp: any) => String(emp.id) === selectedEmployeeId
                      );
                      if (empMatch && String(empMatch.department_id || '') !== nextDept) {
                        setSelectedEmployeeId('');
                      }
                    }
                  }}
                  aria-label="Filter by Department"
                  className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#0084CC]"
                >
                  <option value="">{scope === 'department' ? 'Assigned Department' : 'All Departments'}</option>
                  {availableDepartments.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}

              {scope !== 'self' && availableEmployees.length > 0 && (
                <select
                  value={selectedEmployeeId}
                  onChange={(e) => setSelectedEmployeeId(e.target.value)}
                  aria-label="Filter by Employee"
                  className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#0084CC] max-w-[200px]"
                >
                  <option value="">All Employees</option>
                  {availableEmployees.map((emp) => (
                    <option key={emp.id} value={String(emp.id)}>
                      {emp.name} ({emp.emp_id})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={selectedPresetId}
                onChange={(e) => handleApplyPreset(e.target.value)}
                aria-label="Saved Filter Presets"
                className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#0084CC]"
              >
                <option value="">Saved Views ({filterPresets.length})</option>
                {filterPresets.map((fp) => (
                  <option key={fp.id} value={fp.id}>
                    {fp.preset_name}
                  </option>
                ))}
              </select>

              {selectedPresetId && (
                <button
                  type="button"
                  title="Delete selected preset"
                  aria-label="Delete selected preset"
                  onClick={() => handleDeletePreset(Number(selectedPresetId))}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowSavePreset((v) => !v)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors"
              >
                <Bookmark className="w-3.5 h-3.5 text-[#0084CC] dark:text-sky-400" />
                Save View
              </button>
            </div>
          </div>
        )}
      </header>

      {showSavePreset && (
        <form
          onSubmit={handleSavePreset}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-2.5 text-xs"
        >
          <span className="font-semibold text-slate-700 dark:text-slate-300">Save current dashboard filters:</span>
          <input
            type="text"
            required
            placeholder="Preset name (e.g., Weekly Shift Review)"
            value={presetNameInput}
            onChange={(e) => setPresetNameInput(e.target.value)}
            className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0084CC]"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] whitespace-nowrap transition-colors"
          >
            Save Preset
          </button>
          <button
            type="button"
            onClick={() => setShowSavePreset(false)}
            className="px-3 py-1.5 rounded-lg font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Honest PostgreSQL Status Notice (Non-blocking when governance widgets are live) */}
      {pgUnavailable && (
        <div
          role="status"
          className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <Database className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              <strong>Live Analytics Offline:</strong> Live manufacturing analytics are awaiting a database connection. Platform overview metrics below reflect currently available records.
            </span>
          </div>
          <button
            type="button"
            onClick={loadConfigAndWidgets}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-amber-900/50 border border-amber-300 dark:border-amber-700 font-semibold hover:bg-amber-50 dark:hover:bg-amber-900 whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
          </button>
        </div>
      )}

      {/* Non-PG Error Banner */}
      {error && !pgUnavailable && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => (config ? loadAuthorizedWidgets() : loadConfigAndWidgets())}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-rose-900/60 border border-rose-300 dark:border-rose-700 font-semibold hover:bg-rose-50 dark:hover:bg-rose-900 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      )}

      {exportMessage && (
        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 flex items-center justify-between gap-3">
          <span>{exportMessage}</span>
          <button
            type="button"
            onClick={() => setExportMessage(null)}
            className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 font-semibold whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Role-Specific Governance & Platform Metrics Strip (Super Admin / Admin / Authorized Users) */}
      {governanceCards.length > 0 && (personaMeta.persona === 'super_admin' || personaMeta.persona === 'admin' || pgUnavailable) && (
        <section aria-label="Organization Governance Overview" className={`grid ${govGridCols} gap-4`}>
          {governanceCards.map((card: any) => {
            const Icon = GOVERNANCE_ICON_MAP[card.id] || ShieldCheck;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => card.route && navigateSafe(card.route)}
                className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0084CC]/60 dark:hover:border-sky-500/50 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{card.title}</span>
                  <span className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/60 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0">
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums leading-none">
                  {card.value}
                </div>
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400 truncate">{card.description}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0084CC] dark:group-hover:text-sky-400 shrink-0 transition-colors" />
                </div>
              </button>
            );
          })}
        </section>
      )}

      {/* Honest Fallback When No Dashboard Modules Are Authorized */}
      {!isConfigLoading && !error && !pgUnavailable && !hasAnyWidget && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2.5">
          <div className="w-11 h-11 mx-auto rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-sky-400">
            <LayoutDashboard className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            No Dashboard Overview Widgets Assigned
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            Use the sidebar navigation menu to open your authorized modules, or contact an administrator to update your role permissions.
          </p>
        </section>
      )}

      {/* Balanced Executive KPI Summary Strip (PostgreSQL Manufacturing KPIs) */}
      {(isConfigLoading || kpiCards.length > 0) && !pgUnavailable && (
        <section aria-label="Key Performance Summary" className={`grid ${kpiGridCols} gap-4`}>
          {isConfigLoading
            ? [1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 animate-pulse space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-3.5 w-28 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-8 w-8 rounded-lg bg-slate-200 dark:bg-slate-800" />
                  </div>
                  <div className="h-8 w-24 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-40 rounded bg-slate-100 dark:bg-slate-800/70" />
                </div>
              ))
            : kpiCards.map((card) => {
                const Icon = card.icon;
                const isAnchor = card.route.startsWith('#');
                const isClickable = Boolean(card.route);
                return (
                  <button
                    key={card.key}
                    type="button"
                    disabled={!isClickable}
                    onClick={() => {
                      if (!isClickable) return;
                      if (isAnchor) {
                        document.getElementById('dashboard-notifications')?.scrollIntoView({ behavior: 'smooth' });
                      } else {
                        navigateSafe(card.route);
                      }
                    }}
                    className={`group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                      isClickable ? 'hover:border-[#0084CC]/60 dark:hover:border-sky-500/50 cursor-pointer' : 'cursor-default'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 leading-snug">
                        {card.label}
                      </span>
                      <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${card.iconWrapClass}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-2xl sm:text-[28px] font-bold text-slate-900 dark:text-slate-100 tabular-nums tracking-tight leading-none">
                        {card.value}
                      </span>
                      {card.delta !== null && card.delta !== undefined && card.delta !== 0 && (
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                            card.delta > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {card.delta > 0 ? '+' : ''}
                          {card.delta}%
                        </span>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400 truncate">{card.detail}</span>
                      {isClickable && (
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 group-hover:text-[#0084CC] dark:group-hover:text-sky-400 shrink-0 transition-colors" />
                      )}
                    </div>
                  </button>
                );
              })}
        </section>
      )}

      {/* Employee Personal Performance Snapshot (Employee Role / Self Scope) */}
      {!pgUnavailable && scope === 'self' && widgetAccess.employee_performance && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800/80">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Award className="w-4 h-4 text-[#0084CC] dark:text-sky-400" />
                My Performance Snapshot
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Standard-time normalized productivity, quality yield, consistency, and final score
              </p>
            </div>
            {onNavigate && canViewFairPerformance && (
              <button
                type="button"
                onClick={() => navigateSafe('/workforce/operations-engine')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap"
              >
                Full Report <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {!personalSnapshot ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No personal performance records logged in this period yet.
            </div>
          ) : (
            <div className={`grid grid-cols-2 ${canViewRewards ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-4 pt-4`}>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Final Score</div>
                <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                  {Number(personalSnapshot.final_score ?? 0).toFixed(1)}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Productivity</div>
                <div className="font-mono text-xl font-bold text-[#0084CC] dark:text-sky-400 tabular-nums mt-1">
                  {Number(personalSnapshot.standard_time_productivity_pct ?? 0).toFixed(1)}%
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">First-Pass QC</div>
                <div className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
                  {Number(personalSnapshot.first_pass_quality_pct ?? 0).toFixed(1)}%
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Accepted Units</div>
                <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                  {Number(personalSnapshot.accepted_qty ?? 0).toLocaleString()}
                </div>
              </div>
              {canViewRewards && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Reward Status</div>
                  <div className={`text-xs font-bold mt-2 ${personalSnapshot.reward_eligible ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}`}>
                    {personalSnapshot.reward_eligible ? 'Eligible' : 'In Progress'}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Quick Actions & Pending Tasks (Permission & Persona Filtered) */}
      <QuickActionsAndTasksSection
        quickActions={widgetsData?.quickActions || []}
        pendingTasks={(!pgUnavailable && roleInsights?.pending_tasks) || []}
        onNavigate={navigateSafe}
      />

      {/* Super Admin & Admin: Roles Overview + System Health & Backup Readiness */}
      <AdminSystemAndRolesSection
        persona={personaMeta.persona}
        rolesOverview={widgetsData?.rolesOverview || null}
        systemHealth={widgetsData?.systemHealth || null}
        onNavigate={navigateSafe}
      />

      {/* Supervisor Operations & Weighted Evaluation (Permission-Gated, Scope-Filtered) */}
      {(personaMeta.persona === 'supervisor' || isSupervisorOrAdmin) && (
        <SupervisorOperationsPanel onNavigate={navigateSafe} />
      )}

      {/* Quality Inspector Dedicated Queue & Recent Inspection History */}
      {!pgUnavailable && personaMeta.persona === 'quality_inspector' && (
        <QualityInspectorQueueSection
          qualityInspectionQueue={roleInsights?.quality_inspection_queue || null}
          onNavigate={navigateSafe}
        />
      )}

      {/* Employee Personal Performance History & Rewards */}
      {!pgUnavailable && (scope === 'self' || Boolean(selectedEmployeeId)) && (
        <EmployeePersonalHistoryAndRewardsSection
          personalInsights={roleInsights?.employee_personal_insights || null}
          canViewPerformance={canViewFairPerformance}
          canViewRewards={canViewRewards}
          onNavigate={navigateSafe}
        />
      )}

      {/* Primary Analytical Split: Production Trend (2/3) + Quality Overview (1/3) */}
      {!pgUnavailable && (widgetAccess.production_analytics || widgetAccess.quality_reports) && (
        <section
          className={`grid grid-cols-1 ${
            widgetAccess.production_analytics && widgetAccess.quality_reports ? 'lg:grid-cols-3' : ''
          } gap-5 items-stretch`}
        >
          {widgetAccess.production_analytics && (
            <div
              className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col justify-between ${
                widgetAccess.quality_reports ? 'lg:col-span-2' : ''
              }`}
            >
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800/80">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {chartMode === 'trend' ? 'Production Output Trend' : 'Multi-Period Output Comparison'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {chartMode === 'trend'
                        ? 'Daily submitted vs. quality-accepted units from verified records'
                        : 'Output, quality, and final score across Today, This Week, Last Week, and This Month'}
                    </p>
                  </div>
                  <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5 text-xs font-semibold shrink-0">
                    <button
                      type="button"
                      onClick={() => setChartMode('trend')}
                      className={`px-2.5 py-1 rounded-md whitespace-nowrap transition-colors ${
                        chartMode === 'trend'
                          ? 'bg-[#0084CC] text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Daily Trend
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartMode('multi_period')}
                      className={`px-2.5 py-1 rounded-md whitespace-nowrap transition-colors ${
                        chartMode === 'multi_period'
                          ? 'bg-[#0084CC] text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Multi-Period
                    </button>
                  </div>
                </div>

                {chartMode === 'trend' && (
                  <div className="grid grid-cols-3 gap-4 py-4 border-b border-slate-100 dark:border-slate-800/80">
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">Submitted Units</div>
                      <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {periodTotals.submitted.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">Quality Accepted</div>
                      <div className="font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                        {periodTotals.accepted.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">Pending QC</div>
                      <div className="font-mono text-lg font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                        {periodTotals.pending.toLocaleString()}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 flex-1 flex flex-col justify-center">
                {chartMode === 'multi_period' ? (
                  !multiPeriodData?.periods ? (
                    <div className="h-56 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                      Loading period comparison...
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs py-2">
                      {(multiPeriodData.periods || []).map((p: any) => (
                        <div
                          key={p.period}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4"
                        >
                          <div className="text-slate-700 dark:text-slate-200 font-semibold">{p.label}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                            {p.start_date} – {p.end_date}
                          </div>
                          <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-2">
                            {Number(p.accepted_qty || 0).toLocaleString()}
                            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">acc</span>
                          </div>
                          <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1 text-[11px]">
                            <div className="flex justify-between">
                              <span className="text-slate-500 dark:text-slate-400">Submitted</span>
                              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                {Number(p.submitted_qty || 0).toLocaleString()}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-500 dark:text-slate-400">Quality</span>
                              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                                {p.avg_quality_pct != null ? `${Number(p.avg_quality_pct).toFixed(1)}%` : '—'}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : dailyTrend.length === 0 ? (
                  <div className="min-h-[210px] flex flex-col items-center justify-center text-center rounded-lg bg-slate-50/70 dark:bg-slate-950/40 border border-dashed border-slate-200 dark:border-slate-800 px-6 py-8">
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-400 dark:text-slate-500 mb-3">
                      <Activity className="w-5 h-5" />
                    </div>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      No production output logged for this period
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
                      Once production events or shift assignments record output, daily submitted and accepted curves will plot here automatically.
                    </p>
                    {onNavigate && canViewAssignments && (
                      <button
                        type="button"
                        onClick={() => navigateSafe('/workforce/operations-engine/assignments')}
                        className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0084CC] hover:bg-[#006FA8] text-white text-xs font-semibold transition-colors"
                      >
                        Open Assignments &amp; Events
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={dailyTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id="nexoraSubmittedGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={chartColors.primary} stopOpacity={0.22} />
                            <stop offset="95%" stopColor={chartColors.primary} stopOpacity={0} />
                          </linearGradient>
                          <linearGradient id="nexoraAcceptedGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={chartColors.accepted} stopOpacity={0.22} />
                            <stop offset="95%" stopColor={chartColors.accepted} stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                        <XAxis
                          dataKey="work_date"
                          tick={{ fill: chartColors.axis, fontSize: 11 }}
                          axisLine={{ stroke: chartColors.grid }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: chartColors.axis, fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          width={40}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: chartColors.tooltipBg,
                            borderColor: chartColors.tooltipBorder,
                            borderRadius: '8px',
                            color: chartColors.tooltipText,
                            fontSize: '12px',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="submitted_qty"
                          name="Submitted"
                          stroke={chartColors.primary}
                          strokeWidth={2}
                          fill="url(#nexoraSubmittedGrad)"
                        />
                        <Area
                          type="monotone"
                          dataKey="accepted_qty"
                          name="Accepted"
                          stroke={chartColors.accepted}
                          strokeWidth={2}
                          fill="url(#nexoraAcceptedGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>
          )}

          {widgetAccess.quality_reports && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col justify-between">
              <div className="flex items-start justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800/80">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Quality Overview</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    First-pass &amp; final inspection acceptance
                  </p>
                </div>
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              </div>

              <div className="py-5 flex-1 flex flex-col justify-between gap-5">
                <div className="flex items-center gap-4">
                  <div className="relative w-24 h-24 shrink-0">
                    <svg viewBox="0 0 96 96" className="w-24 h-24 -rotate-90" aria-hidden="true">
                      <circle
                        cx="48"
                        cy="48"
                        r={ringRadius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="8"
                        className="text-slate-100 dark:text-slate-800"
                      />
                      <circle
                        cx="48"
                        cy="48"
                        r={ringRadius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="8"
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={inspectedTotal > 0 ? ringOffset : ringCircumference}
                        className="text-emerald-500 dark:text-emerald-400 transition-all duration-300"
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {inspectedTotal > 0 ? `${finalAcceptancePct.toFixed(0)}%` : '0%'}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">Accepted</span>
                    </div>
                  </div>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">First-Pass Yield</div>
                      <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {inspectedTotal > 0 ? `${firstPassPct.toFixed(1)}%` : '0.0%'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">Inspected Units</div>
                      <div className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                        {inspectedTotal.toLocaleString()}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {qualityBreakdown.map((item) => (
                    <div key={item.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="text-slate-600 dark:text-slate-300 truncate">{item.label}</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap shrink-0">
                          {item.qty.toLocaleString()} ({item.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className={`h-full rounded-full ${item.barClass}`} style={{ width: `${item.pct}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {onNavigate && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {inspectedTotal === 0 ? 'No inspections recorded yet' : `${inspectedTotal.toLocaleString()} units audited`}
                  </span>
                  {canViewQuality && (
                    <button
                      type="button"
                      onClick={() => navigateSafe('/workforce/operations-engine')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Quality Queue <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Department-Wise Performance Summary (Company / Department Scopes) */}
      {!pgUnavailable && scope !== 'self' && roleInsights?.department_performance && (
        <DepartmentPerformanceTableSection
          departmentPerformance={roleInsights.department_performance}
          canViewFairPerformance={canViewFairPerformance}
          onNavigate={navigateSafe}
        />
      )}

      {/* Assigned Operations & Live Floor Progress (Manager / Supervisor / Employee) */}
      {!pgUnavailable && roleInsights?.operations_progress && (
        <OperationsFloorProgressSection
          persona={personaMeta.persona}
          scope={scope}
          operationsProgress={roleInsights.operations_progress}
          onNavigate={navigateSafe}
        />
      )}

      {/* Role-Specific Operations & Workforce Intelligence (Leaderboard / Quality Defects / Readiness & Forecast) */}
      {!pgUnavailable &&
        ((isSupervisorOrAdmin && widgetAccess.employee_performance) ||
          (personaMeta.persona === 'quality_inspector' && widgetAccess.quality_reports) ||
          widgetAccess.product_readiness ||
          widgetAccess.production_forecast) && (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
            {/* Workforce Leaderboard (Supervisor / Manager / Admin) */}
            {isSupervisorOrAdmin && widgetAccess.employee_performance && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
                <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
                  <div className="flex items-center gap-2 min-w-0">
                    <UserCheck className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      {scope === 'department' ? 'Department Performance Ranking' : 'Workforce Performance Ranking'}
                    </h2>
                  </div>
                  {onNavigate && canViewFairPerformance && (
                    <button
                      type="button"
                      onClick={() => navigateSafe('/workforce/operations-engine')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Details <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {leaderboard.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No workforce performance records found for the selected period and filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-2 font-semibold">#</th>
                          <th className="py-2 pr-3 font-semibold">Employee</th>
                          <th className="py-2 pr-3 font-semibold text-right">Productivity</th>
                          <th className="py-2 pr-3 font-semibold text-right">Quality</th>
                          <th className="py-2 font-semibold text-right">Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {leaderboard.slice(0, 6).map((emp: any) => (
                          <tr key={emp.employee_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 pr-2 font-mono text-slate-400 tabular-nums">{emp.rank}</td>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[160px]">
                                {emp.employee_name}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                                {emp.department || emp.emp_id}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {Number(emp.standard_time_productivity_pct ?? 0).toFixed(1)}%
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              {Number(emp.first_pass_quality_pct ?? 0).toFixed(1)}%
                            </td>
                            <td className="py-2.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {Number(emp.final_score ?? 0).toFixed(1)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Operation Quality Defects Breakdown (for QC Inspector) */}
            {personaMeta.persona === 'quality_inspector' && widgetAccess.quality_reports && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
                <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      Operation Inspection Breakdown
                    </h2>
                  </div>
                  {onNavigate && canViewQuality && (
                    <button
                      type="button"
                      onClick={() => navigateSafe('/workforce/operations-engine')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Inspect Batch <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {(qualityData?.operation_defects || []).length === 0 ? (
                  <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-500 dark:text-slate-400">
                    No operation-level defect records in this period.
                  </div>
                ) : (
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-3 font-semibold">Operation</th>
                          <th className="py-2 pr-3 font-semibold text-right">Approved</th>
                          <th className="py-2 pr-3 font-semibold text-right">Rework</th>
                          <th className="py-2 pr-3 font-semibold text-right">Rejected</th>
                          <th className="py-2 font-semibold text-right">First-Pass</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {qualityData.operation_defects.slice(0, 6).map((op: any) => (
                          <tr key={op.operation_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100 truncate max-w-[160px]">
                              {op.operation_name}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              {Number(op.first_pass_accepted_qty || 0).toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                              {Number(op.rework_qty || 0).toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                              {Number(op.rejected_qty || 0).toLocaleString()}
                            </td>
                            <td className="py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {op.first_pass_quality_pct != null ? `${Number(op.first_pass_quality_pct).toFixed(1)}%` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Production Readiness & Forecast Bottlenecks Panel */}
            {(widgetAccess.product_readiness || widgetAccess.production_forecast) && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
                <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
                  <div className="flex items-center gap-2 min-w-0">
                    <PackageCheck className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      Order Readiness &amp; Bottleneck Forecast
                    </h2>
                  </div>
                  {onNavigate &&
                    ((widgetAccess.product_readiness && canViewReadiness) ||
                      (!widgetAccess.product_readiness && canViewForecasting)) && (
                    <button
                      type="button"
                      onClick={() =>
                        navigateSafe('/workforce/operations-engine/forecasting')
                      }
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      View WIP <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {readinessOrders.length === 0 && forecasts.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No active production work orders tracked for readiness or forecasting.
                  </div>
                ) : (
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-3 font-semibold">Order</th>
                          <th className="py-2 pr-3 font-semibold text-right">Readiness</th>
                          <th className="py-2 pr-3 font-semibold text-right">Est. Daily</th>
                          <th className="py-2 font-semibold text-right">Bottleneck</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {(readinessOrders.length > 0 ? readinessOrders : forecasts).slice(0, 5).map((row: any) => {
                          const orderId = row.production_order_id;
                          const fMatch = forecasts.find((f: any) => f.production_order_id === orderId);
                          const rMatch = readinessOrders.find((r: any) => r.production_order_id === orderId);
                          const readinessPct = rMatch?.finished_product_readiness_pct ?? 0;
                          const dailyEst = fMatch?.forecast?.expected_daily_finished_toys ?? null;
                          const bottleneck = fMatch?.forecast?.bottleneck_operation || 'None';
                          return (
                            <tr key={orderId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-2.5 pr-3">
                                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                  {row.order_number}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[140px]">
                                  {row.product_name}
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                {Number(readinessPct).toFixed(1)}%
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0084CC] dark:text-sky-400">
                                {dailyEst != null ? Number(dailyEst).toLocaleString() : '—'}
                              </td>
                              <td className="py-2.5 text-right text-[11px] text-amber-700 dark:text-amber-300 truncate max-w-[120px]">
                                {bottleneck}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

      {/* Operational Feeds: Notifications & Recent Activity (Includes Store Audit Activity if PG Offline) */}
      {(widgetAccess.notifications || widgetAccess.recent_activity || effectiveRecentActivity.length > 0) && (
        <section
          className={`grid grid-cols-1 ${
            widgetAccess.notifications && (widgetAccess.recent_activity || effectiveRecentActivity.length > 0)
              ? 'lg:grid-cols-2'
              : ''
          } gap-5 items-stretch`}
        >
          {widgetAccess.notifications && !pgUnavailable && (
            <div
              id="dashboard-notifications"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col"
            >
              <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
                <div className="flex items-center gap-2 min-w-0">
                  <Bell className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    Notifications &amp; Alerts
                  </h2>
                  {unreadCount > 0 && (
                    <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                      · {unreadCount} unread
                    </span>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Mark all read
                  </button>
                )}
              </div>

              {notifications.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-10 text-center">
                  <div className="w-9 h-9 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-400 dark:text-slate-500 mb-2.5">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    No active alerts requiring attention
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                    Pending inspections, defect thresholds, and overdue work orders appear here automatically.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto mt-1">
                  {notifications.slice(0, 8).map((n: any) => (
                    <li
                      key={n.id}
                      className={`py-3 flex items-start justify-between gap-3 ${n.is_read ? 'opacity-65' : ''}`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {severityIcon(n.severity)}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {n.title}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                            {n.message}
                          </p>
                        </div>
                      </div>
                      {!n.is_read && (
                        <button
                          type="button"
                          onClick={() => handleMarkNotificationRead(n.id)}
                          className="text-[11px] font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                        >
                          Mark read
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {(widgetAccess.recent_activity || effectiveRecentActivity.length > 0) && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
              <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
                <div className="flex items-center gap-2 min-w-0">
                  <Clock className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    Recent Activity &amp; Audit Events
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap">
                  {effectiveRecentActivity.length} event{effectiveRecentActivity.length === 1 ? '' : 's'}
                </span>
              </div>

              {effectiveRecentActivity.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-10 text-center">
                  <div className="w-9 h-9 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-400 dark:text-slate-500 mb-2.5">
                    <Clock className="w-4 h-4" />
                  </div>
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    No recent activity recorded
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                    Authorized authentication, audit, and operational events will appear here.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto mt-1">
                  {effectiveRecentActivity.slice(0, 8).map((item: any) => (
                    <li key={item.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {String(item.action || '').replace(/_/g, ' ')}{' '}
                          <span className="font-normal text-slate-500 dark:text-slate-400">
                            · {item.module}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.actor || item.user_email}
                          {item.details && item.details !== '{}' ? ` — ${item.details}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                        {item.timestamp
                          ? new Date(item.timestamp).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                            })
                          : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
