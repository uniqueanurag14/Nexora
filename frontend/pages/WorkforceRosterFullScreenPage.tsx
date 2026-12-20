import React, { useState, useEffect, useCallback, useRef } from 'react';
import { buildSseUrl } from '../config/apiConfig';
import {
  Maximize2,
  Minimize2,
  Search,
  RefreshCw,
  Clock,
  Cpu,
  Zap,
  ArrowLeft,
  Sparkles,
  SlidersHorizontal,
} from 'lucide-react';
import { PerformanceEmployee } from '../types';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';

interface WorkforceRosterFullScreenPageProps {
  onNavigate: (route: string) => void;
}

const getFullScreenWorkStatusStyle = (workStatus?: string | null) => {
  const s = String(workStatus || 'unassigned').toLowerCase();
  if (s === 'running') {
    return {
      label: 'Running',
      badgeClass: 'bg-emerald-950/80 text-emerald-300 border border-emerald-700',
      dotColorClass: 'bg-emerald-400 animate-pulse',
      rowBgClass: 'bg-emerald-950/35 hover:bg-emerald-950/55 text-emerald-100',
      rowBorderClass: 'border-l-6 border-l-emerald-500',
    };
  }
  if (s === 'paused') {
    return {
      label: 'Paused',
      badgeClass: 'bg-amber-950/80 text-amber-300 border border-amber-700',
      dotColorClass: 'bg-amber-400',
      rowBgClass: 'bg-amber-950/35 hover:bg-amber-950/55 text-amber-100',
      rowBorderClass: 'border-l-6 border-l-amber-500',
    };
  }
  if (s === 'completed') {
    return {
      label: 'Completed',
      badgeClass: 'bg-sky-950/80 text-sky-300 border border-sky-700',
      dotColorClass: 'bg-sky-400',
      rowBgClass: 'bg-sky-950/35 hover:bg-sky-950/55 text-sky-100',
      rowBorderClass: 'border-l-6 border-l-sky-500',
    };
  }
  if (s === 'not_started') {
    return {
      label: 'Not Started',
      badgeClass: 'bg-indigo-950/80 text-indigo-300 border border-indigo-700',
      dotColorClass: 'bg-indigo-400',
      rowBgClass: 'bg-slate-900/70 hover:bg-slate-800/80 text-slate-200',
      rowBorderClass: 'border-l-6 border-l-indigo-500',
    };
  }
  if (s === 'cancelled') {
    return {
      label: 'Cancelled',
      badgeClass: 'bg-rose-950/80 text-rose-300 border border-rose-700',
      dotColorClass: 'bg-rose-400',
      rowBgClass: 'bg-rose-950/25 hover:bg-rose-950/45 text-rose-100',
      rowBorderClass: 'border-l-6 border-l-rose-500',
    };
  }
  return {
    label: 'Unassigned',
    badgeClass: 'bg-slate-800 text-slate-300 border border-slate-700',
    dotColorClass: 'bg-slate-400',
    rowBgClass: 'bg-slate-900/60 hover:bg-slate-850/80 text-slate-300',
    rowBorderClass: 'border-l-6 border-l-slate-700',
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

export const WorkforceRosterFullScreenPage: React.FC<WorkforceRosterFullScreenPageProps> = ({
  onNavigate,
}) => {
  const { branding } = useAuth();
  const [employees, setEmployees] = useState<PerformanceEmployee[]>([]);
  const [period, setPeriod] = useState<string>('today');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLiveConnected, setIsLiveConnected] = useState<boolean>(false);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState<boolean>(false);
  const [highlightedEmpId, setHighlightedEmpId] = useState<number | null>(null);
  const [lastNotification, setLastNotification] = useState<{
    text: string;
    timestamp: string;
  } | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);

  // Load live employees from API
  const fetchData = useCallback(async (selectedPeriod: string = period) => {
    try {
      const empRes = await api.getPerformanceEmployees(selectedPeriod);
      if (empRes.success && empRes.data) {
        setEmployees(empRes.data);
      }
    } catch (err) {
      console.error('Failed to load full-screen roster data:', err);
    } finally {
      setIsLoading(false);
    }
  }, [period]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Request browser full-screen on mount if allowed
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsBrowserFullscreen(!!document.fullscreenElement);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    setIsBrowserFullscreen(!!document.fullscreenElement);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          handleExit();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const toggleBrowserFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch((err) => {
        console.warn('Fullscreen request blocked or not permitted:', err.message);
      });
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleExit = () => {
    if (window.opener && window.opener !== window) {
      window.close();
    } else {
      onNavigate('/workforce/performance/live');
    }
  };

  // SSE real-time work-completion subscription
  useEffect(() => {
    const token = typeof window !== 'undefined' ? window.localStorage.getItem('nexora_token') : null;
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
          const empId = Number(recordedEvent.employee_id) || Number(payload.employee?.id);
          const targetEmpIdStr = recordedEvent.emp_id || payload.employee?.emp_id;
          const isTestEvent = Boolean(recordedEvent.is_test_event) || recordedEvent.source === 'TEST_MODE';

          setHighlightedEmpId(empId);
          setTimeout(() => setHighlightedEmpId(null), 3000);

          setLastNotification({
            text: isTestEvent
              ? `[TEST MODE] Connection check passed for ${payload.employee?.name || `Employee #${targetEmpIdStr || empId}`} (counts unchanged)`
              : `Work completion recorded for ${payload.employee?.name || `Employee #${targetEmpIdStr || empId}`}${recordedEvent.actual_duration_seconds !== undefined && recordedEvent.actual_duration_seconds !== null ? ` (${formatCycleDuration(recordedEvent.actual_duration_seconds)})` : ''}`,
            timestamp: new Date().toLocaleTimeString(),
          });

          if (!isTestEvent) {
            setEmployees((prevList) => {
              const index = prevList.findIndex(
                (e) => e.id === empId || (targetEmpIdStr && (e.emp_id === targetEmpIdStr || e.employee_id === targetEmpIdStr))
              );

              if (index === -1) {
                fetchData();
                return prevList;
              }

              const current = prevList[index];
              const nextCompletedQty =
                recordedEvent.completed_qty !== undefined && recordedEvent.completed_qty !== null
                  ? Number(recordedEvent.completed_qty)
                  : current.completed_qty !== undefined && current.completed_qty !== null
                  ? Number(current.completed_qty) + 1
                  : (current.today_count || 0) + 1;
              const nextWorkStatus =
                recordedEvent.assignment_status === 'completed'
                  ? 'completed'
                  : recordedEvent.next_cycle_id
                  ? 'running'
                  : current.work_status;

              const updated: PerformanceEmployee = {
                ...current,
                today_count: (current.today_count || 0) + 1,
                period_count: (current.period_count || 0) + 1,
                total_count: (current.total_count || 0) + 1,
                completed_qty: nextCompletedQty,
                remaining_qty:
                  recordedEvent.remaining_qty !== undefined ? recordedEvent.remaining_qty : current.remaining_qty,
                assignment_status: recordedEvent.assignment_status || current.assignment_status,
                work_status: nextWorkStatus,
                latest_cycle_duration_seconds:
                  recordedEvent.actual_duration_seconds !== undefined && recordedEvent.actual_duration_seconds !== null
                    ? Number(recordedEvent.actual_duration_seconds)
                    : current.latest_cycle_duration_seconds,
                last_event_timestamp: recordedEvent.event_timestamp || new Date().toISOString(),
                last_event_source: recordedEvent.source || 'HARDWARE',
                last_device_id: recordedEvent.device_id || recordedEvent.hardware_id || current.last_device_id,
              };

              const nextList = [...prevList];
              nextList[index] = updated;

              nextList.sort((a, b) => {
                if (a.last_event_timestamp && b.last_event_timestamp) {
                  const diff =
                    new Date(b.last_event_timestamp).getTime() - new Date(a.last_event_timestamp).getTime();
                  if (diff !== 0) return diff;
                  return a.id - b.id;
                }
                if (a.last_event_timestamp && !b.last_event_timestamp) return -1;
                if (!a.last_event_timestamp && b.last_event_timestamp) return 1;
                return a.id - b.id;
              });

              return nextList;
            });
          }
        }
      } catch {
        // Ping or heartbeats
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

  // Filter employees
  const departments = Array.from(new Set(employees.map((e) => e.department).filter(Boolean)));

  const filteredEmployees = employees.filter((emp) => {
    const displayName =
      emp.display_name || emp.name || `${emp.first_name || ''} ${emp.last_name || ''}`.trim();
    const empIdStr = emp.emp_id || emp.employee_id || `EMP-${emp.id}`;
    const hwIdStr = emp.hardware_id || '';
    const opStr = `${emp.assigned_operation_code || ''} ${emp.assigned_operation_name || ''}`;
    const q = searchQuery.toLowerCase();

    const matchesSearch =
      displayName.toLowerCase().includes(q) ||
      empIdStr.toLowerCase().includes(q) ||
      hwIdStr.toLowerCase().includes(q) ||
      opStr.toLowerCase().includes(q);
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

  const statusCounts = {
    running: filteredEmployees.filter((e) => e.work_status === 'running').length,
    paused: filteredEmployees.filter((e) => e.work_status === 'paused').length,
    not_started: filteredEmployees.filter((e) => e.work_status === 'not_started').length,
    completed: filteredEmployees.filter((e) => e.work_status === 'completed').length,
  };

  return (
    <div className="h-screen w-screen bg-slate-900 text-slate-100 flex flex-col overflow-hidden select-none font-sans">
      {/* Top Banner & Control Strip */}
      <header className="bg-slate-950/90 border-b border-slate-800 px-4 py-2.5 shrink-0 flex flex-wrap items-center justify-between gap-3 shadow-md z-20">
        <div className="flex items-center gap-3">
          <button
            onClick={handleExit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors cursor-pointer border border-slate-700 active:scale-95"
            title="Exit full-screen view (Esc)"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Exit Full Screen</span>
          </button>

          <div className="h-4 w-px bg-slate-800 hidden sm:block" />

          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-sm text-white tracking-tight">{branding.appName || 'Nexora'}</span>
              {branding.companyName && (
                <>
                  <span className="text-slate-500">•</span>
                  <span className="text-xs text-slate-300 font-semibold">{branding.companyName}</span>
                </>
              )}
              <span className="text-xs font-bold px-2 py-0.5 rounded bg-sky-950 text-sky-300 border border-sky-800">
                Workforce Production Floor [Full Screen]
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-900 border border-slate-800">
            <span
              className={`w-2 h-2 rounded-full ${
                isLiveConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
              }`}
            />
            <span className={isLiveConnected ? 'text-emerald-300' : 'text-amber-300'}>
              {isLiveConnected ? 'Live Real-Time Stream' : 'Connecting'}
            </span>
          </div>
        </div>

        {/* Center: Period Tabs */}
        <div className="flex items-center rounded-lg bg-slate-850 p-0.5 border border-slate-800 text-xs font-semibold">
          {[
            { id: 'today', label: 'Today' },
            { id: 'week', label: 'This Week' },
            { id: 'month', label: 'This Month' },
            { id: 'all', label: 'All Time' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => handlePeriodChange(tab.id)}
              className={`px-3 py-1 rounded-md transition-all ${
                period === tab.id
                  ? 'bg-sky-600 text-white font-bold shadow-xs'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Right: Search, Filter, Fullscreen Toggle */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search employee / HW ID..."
              className="pl-8 pr-3 py-1 text-xs rounded-lg bg-slate-900 border border-slate-800 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500 w-40 sm:w-52"
            />
          </div>

          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="text-xs py-1 px-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Departments</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>

          <button
            onClick={toggleBrowserFullscreen}
            className="p-1.5 rounded-lg bg-slate-850 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title={isBrowserFullscreen ? 'Exit browser fullscreen (Esc)' : 'Enter browser fullscreen'}
          >
            {isBrowserFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            onClick={() => fetchData()}
            className="p-1.5 rounded-lg bg-slate-850 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white transition-colors"
            title="Refresh records"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Realtime Notification Banner */}
      {lastNotification && (
        <div className="px-4 py-1.5 bg-indigo-950/80 border-b border-indigo-800/60 flex items-center justify-between text-xs text-indigo-200">
          <div className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span>
              <strong>Real-Time Update:</strong> {lastNotification.text} at {lastNotification.timestamp}
            </span>
          </div>
          <span className="text-[10px] font-bold text-indigo-300 bg-indigo-900/60 px-2 py-0.5 rounded">
            Live Event
          </span>
        </div>
      )}

      {/* Work Cycle Legend */}
      <div className="bg-slate-950 px-4 py-2 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-slate-400 font-semibold flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
            <span>Work Cycle Status:</span>
          </span>

          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-emerald-500 border border-emerald-400" />
            <span className="font-bold text-emerald-400">Running</span>
            <span className="text-slate-400 text-[11px]">• <strong className="text-emerald-300">{statusCounts.running}</strong></span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-amber-500 border border-amber-400" />
            <span className="font-bold text-amber-400">Paused</span>
            <span className="text-slate-400 text-[11px]">• <strong className="text-amber-300">{statusCounts.paused}</strong></span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-indigo-500 border border-indigo-400" />
            <span className="font-bold text-indigo-400">Not Started</span>
            <span className="text-slate-400 text-[11px]">• <strong className="text-indigo-300">{statusCounts.not_started}</strong></span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-sky-500 border border-sky-400" />
            <span className="font-bold text-sky-400">Completed</span>
            <span className="text-slate-400 text-[11px]">• <strong className="text-sky-300">{statusCounts.completed}</strong></span>
          </div>
        </div>

        <div className="text-[11px] text-slate-400 font-medium">
          Total in view: <strong className="text-slate-200">{filteredEmployees.length}</strong> • Press{' '}
          <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200 font-mono text-[10px]">
            Esc
          </kbd>{' '}
          to exit
        </div>
      </div>

      {/* Main Table Area */}
      <main className="flex-1 overflow-auto bg-slate-900">
        {isLoading ? (
          <div className="h-full flex items-center justify-center">
            <div className="flex flex-col items-center gap-3">
              <div className="w-10 h-10 border-3 border-sky-500 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs font-semibold text-slate-400">
                Loading live workforce roster from PostgreSQL...
              </p>
            </div>
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center p-8 text-slate-400">
            <div>
              <p className="text-base font-bold text-slate-200">No Active Employees in Roster</p>
              <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                No employees are registered or match the selected filters. Register employees in Employee Registration to monitor floor output.
              </p>
            </div>
          </div>
        ) : (
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 bg-slate-950 text-slate-300 font-bold uppercase tracking-wider text-[11px] border-b border-slate-800 shadow-xs z-10">
              <tr>
                <th className="py-3 px-4">Employee &amp; Hardware ID</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Assigned Operation</th>
                <th className="py-3 px-4 text-center">Work Status</th>
                <th className="py-3 px-4 text-center">Completed Qty</th>
                <th className="py-3 px-4 text-center">Cycle Duration</th>
                <th className="py-3 px-4">Last Button Press</th>
                <th className="py-3 px-4">Source / Assign</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filteredEmployees.map((emp) => {
                const style = getFullScreenWorkStatusStyle(emp.work_status);
                const isHighlighted = highlightedEmpId === emp.id;
                const hasActivity = !!emp.last_event_timestamp;
                const displayQty =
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
                    className={`transition-all duration-200 ${style.rowBgClass} ${style.rowBorderClass} ${
                      isHighlighted ? 'ring-2 ring-indigo-400 ring-inset font-bold' : ''
                    }`}
                  >
                    {/* Employee & Hardware ID */}
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-slate-800 text-white flex items-center justify-center font-extrabold text-xs shrink-0 border border-slate-700">
                          {(emp.first_name || emp.name || 'E').charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <div className="font-bold text-sm text-white flex items-center gap-2">
                            <span>{emp.name || emp.display_name}</span>
                            <span className="font-mono text-xs text-sky-400 font-semibold">
                              ({emp.emp_id || emp.employee_id})
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-sky-300">
                            {emp.hardware_id ? `HW: ${emp.hardware_id}` : 'No Hardware ID'}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Department */}
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-200">{emp.department || '—'}</div>
                    </td>

                    {/* Assigned Operation */}
                    <td className="py-3.5 px-4">
                      {emp.assigned_operation_name ? (
                        <div>
                          <div className="font-semibold text-white">{emp.assigned_operation_name}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {emp.assigned_operation_code || '—'}
                            {emp.assignment_code ? ` · ${emp.assignment_code}` : ''}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-500 italic">Unassigned</span>
                      )}
                    </td>

                    {/* Work Status Badge */}
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold tracking-wide ${style.badgeClass}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${style.dotColorClass}`} />
                        <span>{style.label}</span>
                      </span>
                    </td>

                    {/* Completion Count */}
                    <td className="py-3.5 px-4 text-center">
                      <div className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-950/70 border border-slate-800 font-mono tabular-nums">
                        <span className="text-base font-extrabold text-white">{displayQty}</span>
                        <span className="text-[10px] text-slate-400 uppercase font-semibold">
                          {emp.assigned_qty !== undefined && emp.assigned_qty !== null ? `/ ${emp.assigned_qty}` : 'units'}
                        </span>
                      </div>
                    </td>

                    {/* Cycle Duration */}
                    <td className="py-3.5 px-4 text-center font-mono tabular-nums text-slate-200">
                      {formatCycleDuration(emp.latest_cycle_duration_seconds)}
                    </td>

                    {/* Last Button Press */}
                    <td className="py-3.5 px-4">
                      {hasActivity ? (
                        <div>
                          <div className="font-bold text-slate-100 flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-sky-400" />
                            <span>{formatRelativeTime(emp.last_event_timestamp)}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                            {new Date(emp.last_event_timestamp!).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-500 italic text-xs">No activity recorded</span>
                      )}
                    </td>

                    {/* Event Source & Assignment Status */}
                    <td className="py-3.5 px-4">
                      <div className="space-y-1">
                        {hasActivity ? (
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider ${
                              emp.last_event_source === 'HARDWARE'
                                ? 'bg-sky-950 text-sky-300 border border-sky-800'
                                : 'bg-purple-950 text-purple-300 border border-purple-800'
                            }`}
                          >
                            {emp.last_event_source === 'HARDWARE' ? (
                              <Cpu className="w-3.5 h-3.5 text-sky-400" />
                            ) : (
                              <Zap className="w-3.5 h-3.5 text-purple-400" />
                            )}
                            <span>{emp.last_event_source || 'HARDWARE'}</span>
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                        {emp.assignment_status && (
                          <div className="text-[10px] font-semibold uppercase text-slate-400">
                            Assign: {emp.assignment_status}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </main>
    </div>
  );
};
