import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { Breadcrumbs } from './Breadcrumbs';
import { NexoraLogo } from './NexoraLogo';
import { UserAvatar } from './UserAvatar';
import { getDisplayName } from '../utils/userUtils';
import {
  Menu,
  LogOut,
  Activity,
  Settings,
  Sun,
  Moon,
  Bell,
} from 'lucide-react';

interface HeaderProps {
  currentRoute: string;
  onNavigate: (route: string) => void;
  onOpenMobileSidebar: () => void;
  onToggleSidebarCollapse: () => void;
  isSidebarCollapsed: boolean;
  isMobileSidebarOpen?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  currentRoute,
  onNavigate,
  onOpenMobileSidebar,
  isMobileSidebarOpen = false,
}) => {
  const { user, isAuthenticated, activeRoles, hasActiveRole, isSuperAdmin, logout, hasAnyPermission, hasMenu } = useAuth();
  const { isDark, toggleTheme } = useTheme();

  const canAccessSettings =
    hasActiveRole &&
    (isSuperAdmin || (hasMenu('settings_general') && hasAnyPermission(['settings.general.view', 'settings.view', 'settings.edit'])));
  const canViewNotifications =
    hasActiveRole &&
    (isSuperAdmin || (hasMenu('dashboard') && hasAnyPermission(['dashboard.notifications.view', 'dashboard.view'])));
  const canViewStatus =
    hasActiveRole &&
    (isSuperAdmin || hasAnyPermission(['settings.view', 'security.view', 'system.status.view']));

  const handleOpenNotifications = () => {
    if (currentRoute !== '/dashboard') {
      onNavigate('/dashboard');
      setTimeout(() => {
        document.getElementById('dashboard-notifications')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 200);
    } else {
      document.getElementById('dashboard-notifications')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3 sm:gap-4">
        {/* Left Side: Mobile Menu Button & Breadcrumbs */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          {isAuthenticated && (
            <button
              id="mobile-menu-trigger"
              onClick={onOpenMobileSidebar}
              className="md:hidden min-w-[40px] min-h-[40px] flex items-center justify-center p-2 rounded-xl text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
              aria-label={isMobileSidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={isMobileSidebarOpen}
              aria-controls="sidebar-drawer"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}

          {!isAuthenticated ? (
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded-lg"
              aria-label="Nexora Home"
            >
              <NexoraLogo variant="full" heightClass="h-9 sm:h-10" />
            </button>
          ) : (
            <div className="min-w-0 flex-1 overflow-hidden">
              <Breadcrumbs currentRoute={currentRoute} onNavigate={onNavigate} />
            </div>
          )}
        </div>

        {/* Right Action Area */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Light / Dark Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-sky-400 dark:hover:border-sky-500 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
          </button>

          {isAuthenticated && user ? (
            <div className="flex items-center gap-1.5 sm:gap-2.5">
              {/* Notifications Anchor Shortcut */}
              {canViewNotifications && (
                <button
                  type="button"
                  onClick={handleOpenNotifications}
                  className="p-2 text-slate-500 dark:text-slate-400 hover:text-sky-700 dark:hover:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors hidden sm:flex focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                  title="Operational Notifications"
                  aria-label="Operational Notifications"
                >
                  <Bell className="w-4 h-4" />
                </button>
              )}

              {/* Permission-Gated Quick Settings Shortcut */}
              {canAccessSettings && (
                <button
                  type="button"
                  onClick={() => onNavigate('/settings/general')}
                  className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors hidden sm:flex focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                  title="System Settings"
                  aria-label="System Settings"
                >
                  <Settings className="w-4 h-4" />
                </button>
              )}

              {/* System Diagnostics (Admin / Security Roles) */}
              {canViewStatus && (
                <button
                  type="button"
                  onClick={() => onNavigate('/status')}
                  className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors hidden md:flex focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                  title="System Health"
                  aria-label="System Health"
                >
                  <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                </button>
              )}

              {/* Profile Button */}
              <button
                type="button"
                onClick={() => onNavigate('/profile')}
                className="flex items-center gap-2 p-1.5 sm:px-3 sm:py-1.5 rounded-xl border border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                title="View your profile"
              >
                <UserAvatar user={user} size="sm" shape="rounded" className="w-8 h-8 rounded-lg" />
                <div className="hidden sm:block text-xs">
                  <div className="font-bold text-slate-800 dark:text-slate-100 leading-tight">
                    {getDisplayName(user)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 capitalize">
                    {hasActiveRole
                      ? activeRoles.map((r) => r.replace(/_/g, ' ')).join(', ')
                      : 'No Role Assigned'}
                  </div>
                </div>
              </button>

              {/* Logout Button */}
              <button
                type="button"
                onClick={logout}
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 p-2 sm:px-3 sm:py-2 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/50 border border-transparent hover:border-rose-100 dark:hover:border-rose-900/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                title="Log out"
              >
                <LogOut className="w-4 h-4" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('/status')}
                className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Diagnostics
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/login')}
                className="text-xs font-semibold px-4 py-2 rounded-xl bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors shadow-xs"
              >
                Sign In
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
