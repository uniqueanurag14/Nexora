import React from 'react';
import {
  Award,
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  ArrowRight,
  UserPlus,
  UserCheck,
  ShieldCheck,
  PackageCheck,
  TrendingUp,
  Trophy,
  Shield,
  Settings,
} from 'lucide-react';

export interface QuickActionItem {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  route: string;
  category: string;
}

interface LeaderboardNotificationsPanelProps {
  empPerfData: any;
  notificationsData: any;
  recentActivity: any[];
  quickActions: QuickActionItem[];
  showLeaderboard: boolean;
  showNotifications: boolean;
  showRecentActivity: boolean;
  rewardCategory: string;
  onRewardCategoryChange: (cat: string) => void;
  page: number;
  onPageChange: (nextPage: number) => void;
  onMarkRead: (id: number) => void;
  onMarkAllRead: () => void;
  onNavigate: (route: string) => void;
}

const REWARD_CATEGORY_LABELS: Record<string, string> = {
  overall_best_employee: 'Overall Best Employee',
  best_employee_day: 'Best Employee of the Day',
  best_employee_week: 'Best Employee of the Week',
  best_employee_month: 'Best Employee of the Month',
  best_performer_operation: 'Best Performer per Operation',
  best_quality_performer: 'Best Quality Performer',
  most_consistent_employee: 'Most Consistent Employee',
};

const QUICK_ACTION_ICONS: Record<string, React.ElementType> = {
  'user-plus': UserPlus,
  'user-check': UserCheck,
  'shield-check': ShieldCheck,
  'package-check': PackageCheck,
  'trending-up': TrendingUp,
  trophy: Trophy,
  shield: Shield,
  settings: Settings,
  UserPlus,
  UserCheck,
  ShieldCheck,
  PackageCheck,
  TrendingUp,
  Trophy,
  Shield,
  Settings,
};

const QUICK_ACTION_TONES: Record<string, string> = {
  workforce: 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 border-sky-100 dark:border-sky-900/60',
  operations: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border-indigo-100 dark:border-indigo-900/60',
  quality: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-100 dark:border-emerald-900/60',
  production: 'bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 border-teal-100 dark:border-teal-900/60',
  forecast: 'bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400 border-violet-100 dark:border-violet-900/60',
  rewards: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-100 dark:border-amber-900/60',
  governance: 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
  admin: 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
};

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const LeaderboardNotificationsPanel: React.FC<LeaderboardNotificationsPanelProps> = ({
  empPerfData,
  notificationsData,
  recentActivity,
  quickActions,
  showLeaderboard,
  showNotifications,
  showRecentActivity,
  rewardCategory,
  onRewardCategoryChange,
  page,
  onPageChange,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
}) => {
  const leaderboard: any[] = empPerfData?.leaderboard || [];
  const pagination = empPerfData?.pagination || { page: 1, total_pages: 1, total: 0 };
  const notifications: any[] = notificationsData?.notifications || [];
  const unreadCount: number = Number(notificationsData?.unread_count || 0);
  const hasQuickActions = quickActions.length > 0;

  if (!showLeaderboard && !hasQuickActions && !showNotifications && !showRecentActivity) {
    return null;
  }

  return (
    <div className="space-y-6">
      {/* Interactive Employee Performance Leaderboard */}
      {showLeaderboard && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-500" />
                Employee Performance & Reward Leaderboard
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Ranked using fair standard-time productivity, quality, and consistency scores (server-side paginated).
              </p>
            </div>

            <select
              value={rewardCategory}
              onChange={(e) => onRewardCategoryChange(e.target.value)}
              aria-label="Reward Category"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0084CC] focus:ring-2 focus:ring-[#0084CC]/20"
            >
              {Object.entries(REWARD_CATEGORY_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {leaderboard.length === 0 ? (
            <div className="p-8 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
              No employee performance records available for the selected filters.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pl-3 pr-3 font-semibold">Rank</th>
                      <th className="py-2.5 px-3 font-semibold">Employee</th>
                      <th className="py-2.5 px-3 font-semibold">Department</th>
                      <th className="py-2.5 px-3 font-semibold">Operation(s)</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Productivity</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Quality</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Consistency</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Final Score</th>
                      <th className="py-2.5 pl-3 pr-3 font-semibold">Reward Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {leaderboard.map((row) => {
                      const rankTone =
                        row.rank === 1
                          ? 'text-amber-600 dark:text-amber-400'
                          : row.rank === 2
                          ? 'text-slate-600 dark:text-slate-300'
                          : row.rank === 3
                          ? 'text-orange-600 dark:text-orange-400'
                          : 'text-slate-500 dark:text-slate-400';

                      const opsText =
                        Array.isArray(row.operations) && row.operations.length > 0
                          ? Array.from(new Set(row.operations)).join(', ')
                          : row.role_name || '—';

                      return (
                        <tr
                          key={row.employee_id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className={`py-3 pr-3 font-mono tabular-nums font-bold ${rankTone}`}>#{row.rank}</td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[11px] font-bold text-slate-700 dark:text-slate-200 shrink-0">
                                {getInitials(row.employee_name)}
                              </div>
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {row.employee_name}
                                </div>
                                <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                                  {row.emp_id}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{row.department}</td>
                          <td className="py-3 px-3 text-slate-600 dark:text-slate-300 max-w-[200px] truncate" title={opsText}>
                            {opsText}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-sky-600 dark:text-sky-400">
                            {row.standard_time_productivity_pct}%
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {row.first_pass_quality_pct !== null ? `${row.first_pass_quality_pct}%` : 'N/A'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {row.consistency_pct}%
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-50">
                            {row.final_score}
                          </td>
                          <td className="py-3 pl-3">
                            <span
                              className={`text-[11px] font-semibold ${
                                row.reward_eligible
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {row.reward_eligible ? 'Eligible' : 'Not Eligible'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono tabular-nums">
                  Showing page {pagination.page} of {pagination.total_pages} ({pagination.total} employee(s))
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => onPageChange(page - 1)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={page >= pagination.total_pages}
                    onClick={() => onPageChange(page + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                    aria-label="Next page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Permission-Gated Interactive Authorized Quick Actions Grid (only rendered when user has authorized actions) */}
      {hasQuickActions && (
        <section
          aria-label="Authorized Quick Actions"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <Compass className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                Authorized Quick Actions
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Direct navigation to operational workflows permitted for your assigned role.
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
              {quickActions.length} available
            </span>
          </div>

          <div
            className={`grid grid-cols-1 sm:grid-cols-2 ${
              quickActions.length >= 4
                ? 'lg:grid-cols-4'
                : quickActions.length === 3
                ? 'lg:grid-cols-3'
                : 'lg:grid-cols-2'
            } gap-3.5`}
          >
            {quickActions.map((qa) => {
              const IconComponent = (qa.icon && QUICK_ACTION_ICONS[qa.icon]) || Compass;
              const toneCls =
                QUICK_ACTION_TONES[qa.category] ||
                'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 border-sky-100 dark:border-sky-900/60';

              return (
                <button
                  key={qa.id}
                  type="button"
                  onClick={() => onNavigate(qa.route)}
                  className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/50 hover:bg-white dark:hover:bg-slate-800/80 hover:border-sky-500/80 dark:hover:border-sky-400/70 transition-all duration-150 hover:-translate-y-0.5 motion-reduce:transform-none flex flex-col justify-between gap-3 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className={`p-2 rounded-xl border shrink-0 ${toneCls}`}>
                      <IconComponent className="w-4 h-4" />
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400 dark:text-slate-500 group-hover:text-sky-600 dark:group-hover:text-sky-400 group-hover:translate-x-0.5 transition-all motion-reduce:transform-none shrink-0 mt-1" />
                  </div>

                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 group-hover:text-sky-700 dark:group-hover:text-sky-300 transition-colors">
                      {qa.label}
                    </div>
                    {qa.description && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                        {qa.description}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Notifications Centre & Recent Activity Timeline */}
      {(showNotifications || showRecentActivity) && (
        <div
          className={`grid grid-cols-1 ${showNotifications && showRecentActivity ? 'lg:grid-cols-2' : ''} gap-6`}
        >
          {/* Dynamic Notification Centre */}
          {showNotifications && (
            <section
              id="dashboard-notifications"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-4 transition-colors"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                    <Bell className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    Operational Notifications
                    {unreadCount > 0 && (
                      <span className="text-[11px] font-mono tabular-nums font-bold text-rose-600 dark:text-rose-400">
                        ({unreadCount} unread)
                      </span>
                    )}
                  </h2>

                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded px-1.5 py-0.5 whitespace-nowrap shrink-0"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      Mark all read
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
                    No active operational notifications.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-3.5 rounded-xl border text-xs space-y-1.5 transition-colors ${
                          n.is_read
                            ? 'border-slate-200/70 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30'
                            : 'border-sky-200 dark:border-sky-800/80 bg-sky-50/50 dark:bg-sky-950/30'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</span>
                          {!n.is_read && (
                            <button
                              type="button"
                              onClick={() => onMarkRead(n.id)}
                              className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 inline-flex items-center gap-0.5 shrink-0"
                              title="Mark as read"
                            >
                              <Check className="w-3 h-3" /> Read
                            </button>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{n.message}</p>
                        {n.target_route && (
                          <button
                            type="button"
                            onClick={() => onNavigate(n.target_route)}
                            className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1 pt-0.5"
                          >
                            Inspect <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Recent Authorized Activity Timeline */}
          {showRecentActivity && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-4 transition-colors">
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                  Recent Operational Activity
                </h2>

                {recentActivity.length === 0 ? (
                  <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
                    No recent activity records found.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {recentActivity.slice(0, 8).map((act) => (
                      <div
                        key={act.id}
                        className="p-3.5 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {act.action}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                            {act.timestamp ? new Date(act.timestamp).toLocaleTimeString() : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">{act.details}</p>
                        <span className="block text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                          {act.actor} · {act.module}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
