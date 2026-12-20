import React, { useState, useEffect, useCallback, useRef } from 'react';
import { buildSseUrl } from '../config/apiConfig';
import {
  ArrowLeft,
  Zap,
  Users,
  CheckCircle2,
  Clock,
  TrendingUp,
  Cpu,
  Search,
  RefreshCw,
  Building,
  AlertCircle,
  Sparkles,
  UserPlus,
  Maximize2,
  SlidersHorizontal,
} from 'lucide-react';
import { PerformanceEmployee, PerformanceSummary } from '../types';
import { api, getAuthToken } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { TestHardwareModal } from '../components/TestHardwareModal';

interface LivePerformancePageProps {
  onNavigate: (route: string) => void;
}

const getWorkStatusStyle = (workStatus?: string | null) => {
  const s = String(workStatus || 'unassigned').toLowerCase();
  if (s === 'running') {
    return {
      label: 'Running',
      badgeClass: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800/70',
      dotColorClass: 'bg-emerald-500 animate-pulse',
      borderLeftClass: 'border-l-4 border-l-emerald-500',
      rowClass: 'bg-emerald-50/30 dark:bg-emerald-950/20',
      rowHoverClass: 'hover:bg-emerald-50/60 dark:hover:bg-emerald-950/40',
    };
  }
  if (s === 'paused') {
    return {
      label: 'Paused',
      badgeClass: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800/70',
      dotColorClass: 'bg-amber-500',
      borderLeftClass: 'border-l-4 border-l-amber-500',
      rowClass: 'bg-amber-50/30 dark:bg-amber-950/20',
      rowHoverClass: 'hover:bg-amber-50/60 dark:hover:bg-amber-950/40',
    };
  }
  if (s === 'completed') {
    return {
      label: 'Completed',
      badgeClass: 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-800/70',
      dotColorClass: 'bg-sky-500',
      borderLeftClass: 'border-l-4 border-l-sky-500',
      rowClass: 'bg-sky-50/30 dark:bg-sky-950/20',
      rowHoverClass: 'hover:bg-sky-50/60 dark:hover:bg-sky-950/40',
    };
  }
  if (s === 'not_started') {
    return {
      label: 'Not Started',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70',
      dotColorClass: 'bg-indigo-400',
      borderLeftClass: 'border-l-4 border-l-indigo-400',
      rowClass: 'bg-white dark:bg-slate-900',
      rowHoverClass: 'hover:bg-slate-50 dark:hover:bg-slate-800/60',
    };
  }
  if (s === 'cancelled') {
    return {
      label: 'Cancelled',
      badgeClass: 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70',
      dotColorClass: 'bg-rose-500',
      borderLeftClass: 'border-l-4 border-l-rose-400',
      rowClass: 'bg-white dark:bg-slate-900',
      rowHoverClass: 'hover:bg-slate-50 dark:hover:bg-slate-800/60',
    };
  }
  return {
    label: 'Unassigned',
    badgeClass: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700',
    dotColorClass: 'bg-slate-400',
    borderLeftClass: 'border-l-4 border-l-slate-300 dark:border-l-slate-700',
    rowClass: 'bg-white dark:bg-slate-900',
    rowHoverClass: 'hover:bg-slate-50 dark:hover:bg-slate-800/60',
  };
};

const formatCycleDuration = (secs?: number | null) => {
  if (secs === undefined || secs === null || !Number.isFinite(Number(secs))) return '—';
  const total = Math.max(0, Math.round(Number(secs)));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
};

export const LivePerformancePage: React.FC<LivePerformancePageProps> = ({ onNavigate }) => {
  const { branding, hasPermission, hasAnyPermission } = useAuth();
  const canHardwareTest = hasAnyPermission(['performance.hardware_test', 'performance.simulate']);
  const canReturnDashboard = hasAnyPermission(['dashboard.view', 'menu.dashboard']);
  const canRegisterEmployee = hasPermission('performance.manage');
  const [employees, setEmployees] = useState<PerformanceEmployee[]>([]);
  const [summary, setSummary] = useState<PerformanceSummary | null>(null);
  const [period, setPeriod] = useState<string>('today');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isTestModalOpen, setIsTestModalOpen] = useState<boolean>(false);
  const [isLiveConnected, setIsLiveConnected] = useState<boolean>(false);
  const [highlightedEmpId, setHighlightedEmpId] = useState<number | null>(null);
  const [lastNotification, setLastNotification] = useState<{
    text: string;
    timestamp: string;
  } | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);

  // Load initial employees & summary from database
  const fetchData = useCallback(async (selectedPeriod: string = period) => {
    try {
      const [empRes, sumRes] = await Promise.all([
        api.getPerformanceEmployees(selectedPeriod),
        api.getPerformanceSummary(),
      ]);

      if (empRes.success && empRes.data) {
        setEmployees(empRes.data);
      }
      if (sumRes.success && sumRes.data) {
        setSummary(sumRes.data);
      }
    } catch (err) {
      console.error('Failed to fetch live performance data:', err);
    } finally {
      setIsLoading(false);
    }
  }, [period]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Handle SSE real-time stream
  useEffect(() => {
    const token = getAuthToken();
    const sseUrl = buildSseUrl('/events', token);
    const sse = new EventSource(sseUrl);
    eventSourceRef.current = sse;

    sse.onopen = () => {
      setIsLiveConnected(true);
    };

    sse.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'WORK_EVENT_RECORDED' && payload.event) {
          const recordedEvent = payload.event;
          const empId = Number(recordedEvent.employee_id);
          const isTestEvent = Boolean(recordedEvent.is_test_event) || recordedEvent.source === 'TEST_MODE';

          setHighlightedEmpId(empId);
          setTimeout(() => setHighlightedEmpId(null), 3000);

          setLastNotification({
            text: isTestEvent
              ? `[TEST MODE] Hardware connection check passed for ${payload.employee?.name || `Employee #${empId}`} (official counts untouched)`
              : `Work completion recorded for ${payload.employee?.name || `Employee #${empId}`}${recordedEvent.actual_duration_seconds !== undefined && recordedEvent.actual_duration_seconds !== null ? ` (${formatCycleDuration(recordedEvent.actual_duration_seconds)})` : ''}`,
            timestamp: new Date().toLocaleTimeString(),
          });

          if (!isTestEvent) {
            setEmployees((prevEmployees) => {
              const index = prevEmployees.findIndex(e => e.id === empId);
              if (index === -1) {
                fetchData();
                return prevEmployees;
              }

              const current = prevEmployees[index];
              const nextCompletedQty =
                recordedEvent.completed_qty !== undefined && recordedEvent.completed_qty !== null
                  ? Number(recordedEvent.completed_qty)
                  : current.completed_qty !== undefined && current.completed_qty !== null
                  ? Number(current.completed_qty) + 1
                  : current.today_count + 1;
              const nextWorkStatus =
                recordedEvent.assignment_status === 'completed'
                  ? 'completed'
                  : recordedEvent.next_cycle_id
                  ? 'running'
                  : current.work_status;

              const updated: PerformanceEmployee = {
                ...current,
                today_count: current.today_count + 1,
                period_count: current.period_count + 1,
                total_count: current.total_count + 1,
                completed_qty: nextCompletedQty,
                remaining_qty:
                  recordedEvent.remaining_qty !== undefined ? recordedEvent.remaining_qty : current.remaining_qty,
                assignment_status: recordedEvent.assignment_status || current.assignment_status,
                work_status: nextWorkStatus,
                latest_cycle_duration_seconds:
                  recordedEvent.actual_duration_seconds !== undefined && recordedEvent.actual_duration_seconds !== null
                    ? Number(recordedEvent.actual_duration_seconds)
                    : current.latest_cycle_duration_seconds,
                last_event_timestamp: recordedEvent.event_timestamp,
                last_event_source: recordedEvent.source,
                last_device_id: recordedEvent.device_id || recordedEvent.hardware_id || current.last_device_id,
              };

              const nextList = [...prevEmployees];
              nextList[index] = updated;

              nextList.sort((a, b) => {
                if (a.last_event_timestamp && b.last_event_timestamp) {
                  const diff = new Date(b.last_event_timestamp).getTime() - new Date(a.last_event_timestamp).getTime();
                  if (diff !== 0) return diff;
                  return a.id - b.id;
                }
                if (a.last_event_timestamp && !b.last_event_timestamp) return -1;
                if (!a.last_event_timestamp && b.last_event_timestamp) return 1;
                return a.id - b.id;
              });

              return nextList;
            });

            api.getPerformanceSummary().then(res => {
              if (res.success && res.data) setSummary(res.data);
            }).catch(() => {});
          }
        }
      } catch {
        // ping or non-JSON message
      }
    };

    sse.onerror = () => {
      setIsLiveConnected(false);
    };

    return () => {
      sse.close();
      eventSourceRef.current = null;
    };
  }, [fetchData]);

  const handlePeriodChange = (newPeriod: string) => {
    setPeriod(newPeriod);
    setIsLoading(true);
    fetchData(newPeriod);
  };

  // Extract unique departments for filtering
  const departments = Array.from(new Set(employees.map(e => e.department).filter(Boolean)));

  const filteredEmployees = employees.filter(emp => {
    const displayName = emp.display_name || emp.name || `${emp.first_name || ''} ${emp.last_name || ''}`.trim();
    const empIdStr = emp.emp_id || emp.employee_id || `EMP-${emp.id}`;
    const hwIdStr = emp.hardware_id || '';
    const opStr = `${emp.assigned_operation_code || ''} ${emp.assigned_operation_name || ''}`;
    const emailStr = emp.email || '';
    const q = searchQuery.toLowerCase();

    const matchesSearch =
      displayName.toLowerCase().includes(q) ||
      empIdStr.toLowerCase().includes(q) ||
      hwIdStr.toLowerCase().includes(q) ||
      opStr.toLowerCase().includes(q) ||
      emailStr.toLowerCase().includes(q);
    const matchesDept = departmentFilter === 'all' || emp.department === departmentFilter;
    return matchesSearch && matchesDept;
  });

  const formatRelativeTime = (isoString: string | null) => {
    if (!isoString) return 'No activity yet';
    const now = Date.now();
    const eventTime = new Date(isoString).getTime();
    const diffSecs = Math.floor((now - eventTime) / 1000);

    if (diffSecs < 5) return 'Just now';
    if (diffSecs < 60) return `${diffSecs}s ago`;
    const diffMins = Math.floor(diffSecs / 60);
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return new Date(isoString).toLocaleDateString();
  };

  const handleOpenFullScreen = () => {
    const fullScreenUrl = `${window.location.origin}/?route=/workforce/performance/live/fullscreen`;
    let popup: Window | null = null;
    try {
      popup = window.open(
        fullScreenUrl,
        'NexoraWorkforceRoster',
        'width=1440,height=900,menubar=no,toolbar=no,location=no,status=no'
      );
      if (popup) {
        popup.focus();
        try {
          popup.document?.documentElement?.requestFullscreen?.();
        } catch {}
      }
    } catch {
      popup = null;
    }

    if (!popup || popup.closed || typeof popup.closed === 'undefined') {
      onNavigate('/workforce/performance/live/fullscreen');
      try {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } catch {}
    }
  };

  const runningCount = filteredEmployees.filter(e => e.work_status === 'running').length;
  const pausedCount = filteredEmployees.filter(e => e.work_status === 'paused').length;
  const notStartedCount = filteredEmployees.filter(e => e.work_status === 'not_started').length;
  const completedAssignCount = filteredEmployees.filter(e => e.work_status === 'completed').length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* Top Header & Action Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-3">
            {canReturnDashboard && (
              <button
                onClick={() => onNavigate('/dashboard')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-200 font-semibold text-xs transition-colors shadow-2xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                title="Return to main dashboard"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Dashboard</span>
              </button>
            )}

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800/70">
                Workforce &amp; Monitoring
              </span>
              {branding.companyName && (
                <>
                  <span className="text-slate-300">•</span>
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {branding.companyName}
                  </span>
                </>
              )}
            </div>
          </div>

          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight mt-2 flex items-center gap-2.5">
            <span>Live Workforce Production</span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                isLiveConnected
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70'
              }`}
              title={isLiveConnected ? 'Real-time Server-Sent Events sync active' : 'Connecting to live events...'}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isLiveConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
              <span>{isLiveConnected ? 'Live Realtime Sync' : 'Reconnecting'}</span>
            </span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Real-time shop floor hardware completion, active work cycle status, and cycle durations across registered personnel.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2.5">
          <button
            onClick={handleOpenFullScreen}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 text-white shadow-md hover:shadow-lg transition-all cursor-pointer active:scale-95 border border-slate-700"
            title="Open Workforce Roster & Activity Stream in dedicated full-screen view (or separate window)"
          >
            <Maximize2 className="w-4 h-4 text-sky-400" />
            <span>Open Full Screen</span>
          </button>

          {canHardwareTest && (
            <button
              onClick={() => setIsTestModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs bg-linear-to-r from-indigo-600 via-indigo-700 to-purple-700 text-white shadow-md hover:from-indigo-500 hover:to-purple-600 hover:shadow-lg transition-all cursor-pointer active:scale-95"
              title="Open isolated hardware connection test popup"
            >
              <Zap className="w-4 h-4 text-amber-300" />
              <span>Test Hardware Button</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Event Notification Banner */}
      {lastNotification && (
        <div className="p-3 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 rounded-xl flex items-center justify-between gap-3 text-indigo-950 dark:text-indigo-200 text-xs animate-in slide-in-from-top-1 duration-200">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>
              <strong>Real-Time Update:</strong> {lastNotification.text} at {lastNotification.timestamp}
            </span>
          </div>
          <span className="text-[10px] uppercase font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-100 dark:bg-indigo-950/60 px-2 py-0.5 rounded">
            Live Event
          </span>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Users className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 truncate">Total Eligible Employees</div>
            <div className="text-2xl font-extrabold text-slate-900 dark:text-slate-100">
              {summary ? summary.total_eligible_employees : employees.length}
            </div>
            <div className="text-[11px] text-slate-400">Nexora Active Directory</div>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 truncate">Today&apos;s Work Completions</div>
            <div className="text-2xl font-extrabold text-indigo-600 dark:text-indigo-400">
              {summary ? summary.today_work_events : 0}
            </div>
            <div className="text-[11px] text-slate-400">
              {summary?.today_hardware_events || 0} Hardware • {summary?.today_simulated_events || 0} Simulated
            </div>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <TrendingUp className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 truncate">Active Work Cycles</div>
            <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {runningCount}
            </div>
            <div className="text-[11px] text-slate-400">
              {pausedCount} Paused • {summary ? summary.active_today_employees : 0} Producing Today
            </div>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
            <Clock className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 truncate">Latest Recorded Event</div>
            <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {summary?.latest_event?.employee_name || 'No activity yet'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {summary?.latest_event ? (
                <>
                  {formatRelativeTime(summary.latest_event.timestamp)} •{' '}
                  <span className="uppercase font-semibold text-purple-600 dark:text-purple-400">
                    {summary.latest_event.source}
                  </span>
                </>
              ) : (
                'Awaiting first button press'
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Filter and Period Selection Bar */}
      <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex-1 relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search employee, ID, Hardware ID, or operation..."
            className="w-full pl-9 pr-4 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <Building className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={departmentFilter}
              onChange={e => setDepartmentFilter(e.target.value)}
              className="text-xs py-1.5 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              <option value="all">All Departments</option>
              {departments.map(dept => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-800 text-xs font-semibold">
            {[
              { id: 'today', label: 'Today' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'all', label: 'All Time' },
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => handlePeriodChange(tab.id)}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  period === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => fetchData()}
            className="p-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
            title="Refresh employee data"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Live Production Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Workforce Roster &amp; Hardware Work Stream
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              ({filteredEmployees.length} {filteredEmployees.length === 1 ? 'employee' : 'employees'})
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium hidden md:block">
              Ordered by <strong className="text-slate-700 dark:text-slate-300">Most Recent Button Activity</strong>
            </div>

            <button
              onClick={handleOpenFullScreen}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-xs bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 text-white shadow-2xs transition-all cursor-pointer active:scale-95 border border-slate-700"
              title="Open Workforce Roster in full-screen view (or separate window)"
            >
              <Maximize2 className="w-3.5 h-3.5 text-sky-400" />
              <span>Open Full Screen</span>
            </button>
          </div>
        </div>

        {/* Work Cycle Status Legend */}
        <div className="px-6 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-slate-500 dark:text-slate-400 font-semibold flex items-center gap-1">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <span>Work Cycle Legend:</span>
            </span>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
              <span className="font-bold text-emerald-800 dark:text-emerald-300">Running</span>
              <span className="text-slate-400 text-[11px]">({runningCount})</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
              <span className="font-bold text-amber-800 dark:text-amber-300">Paused</span>
              <span className="text-slate-400 text-[11px]">({pausedCount})</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-indigo-400" />
              <span className="font-bold text-indigo-800 dark:text-indigo-300">Not Started</span>
              <span className="text-slate-400 text-[11px]">({notStartedCount})</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-sky-500" />
              <span className="font-bold text-sky-800 dark:text-sky-300">Completed</span>
              <span className="text-slate-400 text-[11px]">({completedAssignCount})</span>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="py-16 text-center">
            <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Loading workforce production records...</p>
          </div>
        ) : employees.length === 0 ? (
          <div className="py-16 text-center text-slate-500 dark:text-slate-400">
            <Users className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">No Performance Employees Registered</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
              No personnel are currently in the performance roster. Register employees to start tracking floor activities.
            </p>
            {canRegisterEmployee && (
              <button
                onClick={() => onNavigate('/workforce/performance/registration')}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Go to Employee Registration</span>
              </button>
            )}
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="py-16 text-center text-slate-500 dark:text-slate-400">
            <AlertCircle className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">No matching employees found</p>
            <p className="text-xs text-slate-400 mt-1">Adjust your search parameters or filter criteria.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/90 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3 px-4">Employee &amp; Hardware ID</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Assigned Operation</th>
                  <th className="py-3 px-4 text-center">Work Status</th>
                  <th className="py-3 px-4 text-center">Completed Qty</th>
                  <th className="py-3 px-4 text-center">Latest Cycle Duration</th>
                  <th className="py-3 px-4">Last Button Press</th>
                  <th className="py-3 px-4">Source / Assignment</th>
                  {canHardwareTest && <th className="py-3 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredEmployees.map((emp) => {
                  const hasActivity = !!emp.last_event_timestamp;
                  const isHighlighted = highlightedEmpId === emp.id;
                  const style = getWorkStatusStyle(emp.work_status);
                  const displayCompletedQty =
                    emp.assigned_operation_name && emp.completed_qty !== undefined && emp.completed_qty !== null
                      ? Number(emp.completed_qty)
                      : period === 'today'
                      ? emp.today_count
                      : period === 'week'
                      ? emp.week_count
                      : period === 'month'
                      ? emp.month_count
                      : emp.period_count || emp.total_count || 0;

                  return (
                    <tr
                      key={emp.id}
                      className={`transition-all duration-300 ${style.borderLeftClass} ${
                        isHighlighted
                          ? 'bg-indigo-100/90 dark:bg-indigo-950/60 font-semibold ring-2 ring-indigo-400 ring-inset'
                          : `${style.rowClass} ${style.rowHoverClass}`
                      }`}
                    >
                      {/* Employee & Hardware ID */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-slate-900 dark:bg-sky-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                            {(emp.first_name || emp.name || 'E').charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <span>{emp.name || emp.display_name}</span>
                              <span className="font-mono text-[10px] text-slate-400 font-normal">
                                ({emp.emp_id || emp.employee_id})
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-sky-700 dark:text-sky-400">
                              {emp.hardware_id ? `HW: ${emp.hardware_id}` : 'No Hardware ID'}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Department */}
                      <td className="py-3 px-4 font-medium text-slate-700 dark:text-slate-300">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 text-[11px]">
                          {emp.department || '—'}
                        </span>
                      </td>

                      {/* Assigned Operation */}
                      <td className="py-3 px-4">
                        {emp.assigned_operation_name ? (
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {emp.assigned_operation_name}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              {emp.assigned_operation_code || '—'}
                              {emp.assignment_code ? ` · ${emp.assignment_code}` : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">No active assignment</span>
                        )}
                      </td>

                      {/* Work Status Badge */}
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${style.badgeClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${style.dotColorClass}`} />
                          <span>{style.label}</span>
                        </span>
                      </td>

                      {/* Completed Qty */}
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold font-mono tabular-nums ${
                            displayCompletedQty > 0
                              ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                          }`}
                        >
                          {displayCompletedQty}
                          {emp.assigned_qty !== undefined && emp.assigned_qty !== null ? ` / ${emp.assigned_qty}` : ' units'}
                        </span>
                      </td>

                      {/* Latest Cycle Duration */}
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatCycleDuration(emp.latest_cycle_duration_seconds)}
                      </td>

                      {/* Last Button Press Time */}
                      <td className="py-3 px-4">
                        {hasActivity ? (
                          <div>
                            <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-indigo-500" />
                              <span>{formatRelativeTime(emp.last_event_timestamp)}</span>
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                              {new Date(emp.last_event_timestamp!).toLocaleString()}
                            </div>
                          </div>
                        ) : (
                          <div className="text-slate-400 italic text-[11px]">
                            No activity recorded yet
                          </div>
                        )}
                      </td>

                      {/* Event Source & Assignment Status */}
                      <td className="py-3 px-4">
                        <div className="space-y-1">
                          {hasActivity ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                                emp.last_event_source === 'HARDWARE'
                                  ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-300 dark:border-sky-800/70'
                                  : 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-300 dark:border-purple-800/70'
                              }`}
                            >
                              {emp.last_event_source === 'HARDWARE' ? (
                                <Cpu className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                              ) : (
                                <Zap className="w-3 h-3 text-purple-600 dark:text-purple-400" />
                              )}
                              <span>{emp.last_event_source || 'HARDWARE'}</span>
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                          {emp.assignment_status && (
                            <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                              Assign: {emp.assignment_status}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Action: Quick Hardware Test */}
                      {canHardwareTest && (
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={() => setIsTestModalOpen(true)}
                            className="px-2.5 py-1 rounded-lg text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800/70 font-bold text-xs transition-colors"
                            title="Open isolated hardware connection test popup"
                          >
                            Test Button
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Hardware Test Terminal Modal */}
      {canHardwareTest && (
        <TestHardwareModal
          isOpen={isTestModalOpen}
          onClose={() => setIsTestModalOpen(false)}
          employees={employees}
          onEventSuccess={() => {
            fetchData();
          }}
        />
      )}
    </div>
  );
};
