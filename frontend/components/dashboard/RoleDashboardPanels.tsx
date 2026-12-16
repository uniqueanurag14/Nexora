import React from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Award,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Database,
  HardDrive,
  Info,
  Key,
  Monitor,
  PackageCheck,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Trophy,
  User,
  Users,
} from 'lucide-react';

const QUICK_ACTION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Users,
  Shield,
  ShieldAlert,
  Settings,
  ClipboardCheck,
  Monitor,
  ShieldCheck,
  PackageCheck,
  TrendingUp,
  Activity,
  Trophy,
  User,
};

interface QuickActionItem {
  id: string;
  label: string;
  description: string;
  route: string;
  icon: string;
}

interface PendingTaskItem {
  id: string;
  title: string;
  count: number;
  severity: 'info' | 'warning' | 'critical';
  route: string;
}

export const QuickActionsAndTasksSection: React.FC<{
  quickActions: QuickActionItem[];
  pendingTasks: PendingTaskItem[];
  onNavigate: (route: string) => void;
}> = ({ quickActions, pendingTasks, onNavigate }) => {
  if (quickActions.length === 0 && pendingTasks.length === 0) return null;

  const taskSeverityIcon = (severity: PendingTaskItem['severity']) => {
    if (severity === 'critical') return <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />;
    if (severity === 'warning') return <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    return <Info className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />;
  };

  return (
    <section
      aria-label="Role Quick Actions and Pending Tasks"
      className={`grid grid-cols-1 ${quickActions.length > 0 && pendingTasks.length > 0 ? 'lg:grid-cols-3' : ''} gap-5`}
    >
      {quickActions.length > 0 && (
        <div
          className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 ${
            pendingTasks.length > 0 ? 'lg:col-span-2' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Quick Actions</h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Authorized shortcuts</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4">
            {quickActions.map((qa) => {
              const Icon = QUICK_ACTION_ICONS[qa.icon] || ArrowUpRight;
              return (
                <button
                  key={qa.id}
                  type="button"
                  onClick={() => onNavigate(qa.route)}
                  className="group text-left p-3.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-[#0084CC]/60 dark:hover:border-sky-500/50 hover:bg-white dark:hover:bg-slate-900 flex items-start gap-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                >
                  <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200/70 dark:border-sky-800/60 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {qa.label}
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0084CC] dark:group-hover:text-sky-400 shrink-0" />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                      {qa.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {pendingTasks.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Pending Tasks</h2>
            <span className="font-mono text-xs font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
              {pendingTasks.length} queue{pendingTasks.length === 1 ? '' : 's'}
            </span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 mt-1 flex-1">
            {pendingTasks.map((task) => (
              <li key={task.id} className="py-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate(task.route)}
                  className="w-full text-left flex items-center justify-between gap-3 group hover:bg-slate-50/80 dark:hover:bg-slate-800/40 rounded-lg px-2 py-1.5 -mx-2 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {taskSeverityIcon(task.severity)}
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                      {task.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {task.count.toLocaleString()}
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0084CC] dark:group-hover:text-sky-400" />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

export const AdminSystemAndRolesSection: React.FC<{
  persona: string;
  rolesOverview: Array<{
    id: number;
    code: string;
    name: string;
    is_system: boolean;
    permission_count: number;
    user_count: number;
  }> | null;
  systemHealth: {
    database_connected: boolean;
    database_latency_ms: number;
    pool_total: number;
    pool_idle: number;
    active_sessions: number;
    security_events_24h: number;
    last_backup_at: string | null;
    last_backup_status: string;
  } | null;
  onNavigate: (route: string) => void;
}> = ({ persona, rolesOverview, systemHealth, onNavigate }) => {
  if (persona !== 'super_admin' && persona !== 'admin') return null;
  if (!rolesOverview && !systemHealth) return null;

  return (
    <section
      aria-label="Roles Overview and System Health"
      className={`grid grid-cols-1 ${rolesOverview && systemHealth ? 'lg:grid-cols-2' : ''} gap-5 items-stretch`}
    >
      {rolesOverview && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
            <div className="flex items-center gap-2 min-w-0">
              <Key className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                Roles &amp; Access Overview
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/roles')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
            >
              Manage Roles <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Role</th>
                  <th className="py-2 pr-3 font-semibold text-right">Users</th>
                  <th className="py-2 font-semibold text-right">Permissions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {rolesOverview.slice(0, 7).map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[180px]">
                        {r.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{r.code}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                      {r.user_count}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-[#0084CC] dark:text-sky-400 font-semibold">
                      {r.permission_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {systemHealth && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
              <div className="flex items-center gap-2 min-w-0">
                <Server className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  System Health &amp; Backup Readiness
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/security-center')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
              >
                Security Center <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-4">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>PostgreSQL</span>
                  <Database className="w-3.5 h-3.5 text-[#0084CC] dark:text-sky-400" />
                </div>
                <div
                  className={`text-sm font-bold mt-1 ${
                    systemHealth.database_connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {systemHealth.database_connected ? 'Connected' : 'Unavailable'}
                </div>
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {systemHealth.database_connected
                    ? `${systemHealth.database_latency_ms}ms · ${systemHealth.pool_total} conn (${systemHealth.pool_idle} idle)`
                    : 'Awaiting live PG pool'}
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Active Sessions</span>
                  <Shield className="w-3.5 h-3.5 text-[#0084CC] dark:text-sky-400" />
                </div>
                <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                  {systemHealth.active_sessions.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {systemHealth.security_events_24h} security event(s) / 24h
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <HardDrive className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <span className="text-slate-600 dark:text-slate-300 truncate">
                {systemHealth.last_backup_at
                  ? `Latest backup (${systemHealth.last_backup_status}): ${new Date(
                      systemHealth.last_backup_at
                    ).toLocaleDateString()}`
                  : `Backup readiness: ${systemHealth.last_backup_status || 'No backups yet'}`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/settings/backup')}
              className="text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
            >
              Backups
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

export const DepartmentPerformanceTableSection: React.FC<{
  departmentPerformance: Array<{
    department: string;
    employees_count: number;
    submitted_qty: number;
    accepted_qty: number;
    rejected_qty: number;
    rework_qty: number;
    avg_productivity_pct: number;
    first_pass_quality_pct: number | null;
  }> | null;
  canViewFairPerformance?: boolean;
  onNavigate: (route: string) => void;
}> = ({ departmentPerformance, canViewFairPerformance = false, onNavigate }) => {
  if (!departmentPerformance) return null;

  return (
    <section
      aria-label="Department Performance Breakdown"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6"
    >
      <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <Building2 className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            Department-Wise Performance Summary
          </h2>
        </div>
        {canViewFairPerformance && (
          <button
            type="button"
            onClick={() => onNavigate('/workforce/operations-engine')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
          >
            Full Analytics <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {departmentPerformance.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
          No department performance records found in PostgreSQL for the selected filters.
        </div>
      ) : (
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-semibold">Department</th>
                <th className="py-2 pr-3 font-semibold text-right">Employees</th>
                <th className="py-2 pr-3 font-semibold text-right">Submitted</th>
                <th className="py-2 pr-3 font-semibold text-right">Accepted</th>
                <th className="py-2 pr-3 font-semibold text-right">Avg Productivity</th>
                <th className="py-2 font-semibold text-right">First-Pass QC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {departmentPerformance.map((dept) => (
                <tr key={dept.department} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                    {dept.department}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {dept.employees_count}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {dept.submitted_qty.toLocaleString()}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                    {dept.accepted_qty.toLocaleString()}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0084CC] dark:text-sky-400 font-semibold">
                    {dept.avg_productivity_pct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {dept.first_pass_quality_pct != null ? `${dept.first_pass_quality_pct.toFixed(1)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export const OperationsFloorProgressSection: React.FC<{
  persona: string;
  scope: 'company' | 'department' | 'self';
  operationsProgress: {
    work_orders: { active: number; completed: number; planned: number };
    assignments: { active: number; completed: number; pending_or_transferred: number };
    live_active_workers_today: number;
    recent_assignments: Array<{
      id: number;
      assignment_code: string;
      employee_name: string;
      operation_name: string;
      department_name: string;
      daily_target: number | null;
      status: string;
      shift_name: string;
    }>;
  } | null;
  onNavigate: (route: string) => void;
}> = ({ persona, scope, operationsProgress, onNavigate }) => {
  if (!operationsProgress) return null;
  if (persona === 'quality_inspector') return null;

  return (
    <section
      aria-label="Operations and Workforce Assignments"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <ClipboardCheck className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            {scope === 'self' ? 'My Assigned Operations' : 'Live Floor Status & Assigned Operations'}
          </h2>
        </div>
        <button
          type="button"
          onClick={() =>
            onNavigate(scope === 'self' ? '/workforce/performance/live' : '/workforce/operations-engine/assignments')
          }
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
        >
          {scope === 'self' ? 'Open Live Work' : 'Manage Assignments'} <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className={`grid grid-cols-2 ${scope !== 'self' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3`}>
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Assignments</div>
          <div className="font-mono text-xl font-bold text-[#0084CC] dark:text-sky-400 tabular-nums mt-1">
            {operationsProgress.assignments.active}
          </div>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Completed Assignments</div>
          <div className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
            {operationsProgress.assignments.completed}
          </div>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {scope === 'self' ? 'Clocked Events Today' : 'Live Active Workers Today'}
          </div>
          <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
            {operationsProgress.live_active_workers_today}
          </div>
        </div>
        {scope !== 'self' && (
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Work Orders (Active / Done)</div>
            <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
              {operationsProgress.work_orders.active} / {operationsProgress.work_orders.completed}
            </div>
          </div>
        )}
      </div>

      {operationsProgress.recent_assignments.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          No operation assignments recorded in PostgreSQL yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-semibold">Code</th>
                {scope !== 'self' && <th className="py-2 pr-3 font-semibold">Employee</th>}
                <th className="py-2 pr-3 font-semibold">Operation</th>
                <th className="py-2 pr-3 font-semibold">Shift</th>
                <th className="py-2 pr-3 font-semibold text-right">Daily Target</th>
                <th className="py-2 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {operationsProgress.recent_assignments.slice(0, 6).map((a) => (
                <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 pr-3 font-mono text-slate-700 dark:text-slate-300">{a.assignment_code}</td>
                  {scope !== 'self' && (
                    <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100 truncate max-w-[150px]">
                      {a.employee_name}
                    </td>
                  )}
                  <td className="py-2.5 pr-3 text-slate-800 dark:text-slate-200 truncate max-w-[160px]">
                    {a.operation_name}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-500 dark:text-slate-400">{a.shift_name}</td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {a.daily_target != null ? a.daily_target.toLocaleString() : '—'}
                  </td>
                  <td className="py-2.5 text-right capitalize font-semibold text-slate-700 dark:text-slate-300">
                    {a.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export const QualityInspectorQueueSection: React.FC<{
  qualityInspectionQueue: {
    pending_qty: number;
    completed_inspections_count: number;
    passed_qty: number;
    rejected_qty: number;
    rework_qty: number;
    recent_inspections: Array<{
      id: number;
      inspection_code: string;
      operation_name: string;
      employee_name: string;
      inspected_qty: number;
      passed_qty: number;
      rejected_qty: number;
      rework_qty: number;
      defect_reason: string;
      inspected_at: string;
    }>;
  } | null;
  onNavigate: (route: string) => void;
}> = ({ qualityInspectionQueue, onNavigate }) => {
  if (!qualityInspectionQueue) return null;

  return (
    <section
      aria-label="Quality Inspection Queue and History"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            QC Queue &amp; Recent Inspection History
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/workforce/operations-engine/quality')}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
        >
          Open Quality Inspection <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Pending Inspection Qty</div>
          <div className="font-mono text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-1">
            {qualityInspectionQueue.pending_qty.toLocaleString()}
          </div>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Completed Inspections</div>
          <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
            {qualityInspectionQueue.completed_inspections_count.toLocaleString()}
          </div>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Passed Units</div>
          <div className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
            {qualityInspectionQueue.passed_qty.toLocaleString()}
          </div>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Rejected / Rework</div>
          <div className="font-mono text-xl font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-1">
            {(qualityInspectionQueue.rejected_qty + qualityInspectionQueue.rework_qty).toLocaleString()}
          </div>
        </div>
      </div>

      {qualityInspectionQueue.recent_inspections.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          No quality inspections logged for the selected date range yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-semibold">Inspection</th>
                <th className="py-2 pr-3 font-semibold">Operation</th>
                <th className="py-2 pr-3 font-semibold">Operator</th>
                <th className="py-2 pr-3 font-semibold text-right">Passed</th>
                <th className="py-2 pr-3 font-semibold text-right">Rework</th>
                <th className="py-2 pr-3 font-semibold text-right">Rejected</th>
                <th className="py-2 font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {qualityInspectionQueue.recent_inspections.map((insp) => (
                <tr key={insp.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 pr-3 font-mono text-slate-700 dark:text-slate-300">
                    {insp.inspection_code || `#${insp.id}`}
                  </td>
                  <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100 truncate max-w-[150px]">
                    {insp.operation_name}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-700 dark:text-slate-300 truncate max-w-[130px]">
                    {insp.employee_name}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {insp.passed_qty.toLocaleString()}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {insp.rework_qty.toLocaleString()}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                    {insp.rejected_qty.toLocaleString()}
                  </td>
                  <td className="py-2.5 text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                    {insp.defect_reason || 'Passed standard check'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export const EmployeePersonalHistoryAndRewardsSection: React.FC<{
  personalInsights: {
    performance_history: Array<{
      work_date: string;
      submitted_qty: number;
      accepted_qty: number;
      productivity_pct: number;
      first_pass_quality_pct: number | null;
    }>;
    rewards: Array<{
      id: number;
      award_code: string;
      category: string;
      period_type: string;
      period_start: string;
      period_end: string;
      final_score: number;
      reward_type: string;
      approval_status: string;
    }>;
  } | null;
  canViewPerformance?: boolean;
  canViewRewards?: boolean;
  onNavigate: (route: string) => void;
}> = ({ personalInsights, canViewPerformance = false, canViewRewards = false, onNavigate }) => {
  if (!personalInsights) return null;
  const showHistory = canViewPerformance || personalInsights.performance_history.length > 0;
  const showRewards = canViewRewards;
  if (!showHistory && !showRewards) return null;

  return (
    <section
      aria-label="Personal Performance History and Rewards"
      className={`grid grid-cols-1 ${showHistory && showRewards ? 'lg:grid-cols-2' : ''} gap-5 items-stretch`}
    >
      {showHistory && (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
        <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2 min-w-0">
            <Award className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              Personal Performance History
            </h2>
          </div>
          {canViewPerformance && (
            <button
              type="button"
              onClick={() => onNavigate('/workforce/operations-engine')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
            >
              Reports <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {personalInsights.performance_history.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-500 dark:text-slate-400">
            No daily personal output history recorded in this period.
          </div>
        ) : (
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Date</th>
                  <th className="py-2 pr-3 font-semibold text-right">Submitted</th>
                  <th className="py-2 pr-3 font-semibold text-right">Accepted</th>
                  <th className="py-2 pr-3 font-semibold text-right">Productivity</th>
                  <th className="py-2 font-semibold text-right">First-Pass QC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {personalInsights.performance_history.slice(-7).reverse().map((row) => (
                  <tr key={row.work_date} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 pr-3 font-mono text-slate-700 dark:text-slate-300">{row.work_date}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {row.submitted_qty.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      {row.accepted_qty.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#0084CC] dark:text-sky-400 font-semibold">
                      {row.productivity_pct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {row.first_pass_quality_pct != null ? `${row.first_pass_quality_pct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {showRewards && (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col">
        <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2 min-w-0">
            <Trophy className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              Rewards &amp; Achievements
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/workforce/operations-engine/rewards')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
          >
            Rewards Page <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {personalInsights.rewards.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-8 text-center">
            <CheckCircle2 className="w-5 h-5 text-slate-400 dark:text-slate-500 mb-2" />
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              No rewards finalized yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
              Approved monthly and quarterly performance awards will appear here automatically.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 mt-1">
            {personalInsights.rewards.map((rw) => (
              <li key={rw.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {rw.reward_type || rw.category} ({rw.period_type})
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    {rw.period_start} – {rw.period_end} · {rw.award_code}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    Score {rw.final_score.toFixed(1)}
                  </div>
                  <div className="text-[11px] capitalize text-slate-500 dark:text-slate-400">
                    {rw.approval_status.replace(/_/g, ' ')}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      )}
    </section>
  );
};
