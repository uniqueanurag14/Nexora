import React from 'react';
import { ArrowLeft, LayoutDashboard, LogOut, ShieldAlert, User } from 'lucide-react';
import { resolveMenuLabelByRoute } from '../../shared/rbacNavigation';

interface AccessDeniedViewProps {
  attemptedRoute: string;
  userRole?: string;
  activeRoles?: string[];
  hasActiveRole?: boolean;
  canReturnDashboard?: boolean;
  onReturnDashboard?: () => void;
  onOpenProfile?: () => void;
  onSignOut?: () => void;
}

export const AccessDeniedView: React.FC<AccessDeniedViewProps> = ({
  attemptedRoute,
  userRole,
  activeRoles,
  hasActiveRole = true,
  canReturnDashboard = true,
  onReturnDashboard,
  onOpenProfile,
  onSignOut,
}) => {
  const roleLabel =
    hasActiveRole && activeRoles && activeRoles.length > 0
      ? activeRoles.map((r) => r.replace(/_/g, ' ')).join(', ')
      : hasActiveRole && userRole
      ? userRole.replace(/_/g, ' ')
      : 'No Role Assigned';

  return (
    <div
      className="min-h-[68vh] flex items-center justify-center px-4 py-10"
      data-testid="access-denied-page"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm p-8 text-center">
        <div className="mx-auto mb-5 w-14 h-14 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 flex items-center justify-center text-rose-600 dark:text-rose-400">
          <ShieldAlert className="w-7 h-7" />
        </div>

        <p className="text-xs font-semibold uppercase tracking-widest text-rose-600 dark:text-rose-400">
          {hasActiveRole ? 'Access Denied' : 'Access Pending'}
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {hasActiveRole
            ? 'You do not have permission to view this page'
            : 'No role is assigned to your account'}
        </h1>
        <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          {hasActiveRole
            ? 'Your account does not currently include access to this section or its records. Please contact your administrator if you need access.'
            : 'New or unassigned accounts can view My Profile and Change Password until an administrator assigns your role and workspace access.'}
        </p>

        <div className="mt-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-3 text-left text-xs space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium text-slate-500 dark:text-slate-400">Requested Page</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[260px]">
              {resolveMenuLabelByRoute(attemptedRoute || '/')}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium text-slate-500 dark:text-slate-400">Assigned Role</span>
            <span
              className={`font-semibold capitalize ${
                hasActiveRole
                  ? 'text-slate-800 dark:text-slate-200'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {roleLabel}
            </span>
          </div>
        </div>

        <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
          {canReturnDashboard && onReturnDashboard && (
            <button
              type="button"
              onClick={onReturnDashboard}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-[#0084CC] hover:bg-[#0073B3] text-white text-sm font-semibold px-5 py-2.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
            >
              <LayoutDashboard className="w-4 h-4" />
              Return to Dashboard
            </button>
          )}
          {onOpenProfile && (
            <button
              type="button"
              onClick={onOpenProfile}
              className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold px-5 py-2.5 transition-colors ${
                canReturnDashboard
                  ? 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/70 text-slate-700 dark:text-slate-200'
                  : 'bg-[#0084CC] hover:bg-[#0073B3] text-white'
              }`}
            >
              <User className="w-4 h-4" />
              My Profile
            </button>
          )}
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-sm font-semibold px-5 py-2.5 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => window.history.back()}
          className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Go back to previous page
        </button>
      </div>
    </div>
  );
};
