/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { AuthProvider, useAuth } from '../frontend/context/AuthContext';
import { ConfirmDialogProvider } from '../frontend/context/ConfirmDialogContext';
import { GlobalModalScrollLock } from '../frontend/hooks/useBodyScrollLock';
import { getAuthToken } from '../frontend/services/api';
import { ThemeProvider } from '../frontend/context/ThemeContext';
import { apiConfig } from '../frontend/config/apiConfig';
import { Sidebar } from '../frontend/components/Sidebar';
import { Header } from '../frontend/components/Header';
import { NotificationBanner } from '../frontend/components/NotificationBanner';
import { AuthLayout } from '../frontend/components/AuthLayout';
import { LoginPage } from '../frontend/pages/LoginPage';
import { ForgotPasswordPage } from '../frontend/pages/ForgotPasswordPage';
import { ResetPasswordPage } from '../frontend/pages/ResetPasswordPage';
import { DashboardPage } from '../frontend/pages/DashboardPage';
import { ProfilePage } from '../frontend/pages/ProfilePage';
import { ChangePasswordPage } from '../frontend/pages/ChangePasswordPage';
import { SettingsPage } from '../frontend/pages/SettingsPage';
import { UsersDirectoryPage } from '../frontend/pages/UsersDirectoryPage';
import { RolesManagementPage } from '../frontend/pages/RolesManagementPage';
import { PermissionsCatalogPage } from '../frontend/pages/PermissionsCatalogPage';
import { DepartmentsManagementPage } from '../frontend/pages/DepartmentsManagementPage';
import { SystemStatusPage } from '../frontend/pages/SystemStatusPage';
import { SuppliersPage } from '../frontend/pages/SuppliersPage';
import { InventoryPage } from '../frontend/pages/InventoryPage';
import { SupplierPortalPage } from '../frontend/pages/SupplierPortalPage';
import { LivePerformancePage } from '../frontend/pages/LivePerformancePage';
import { PerformanceReportsPage } from '../frontend/pages/PerformanceReportsPage';
import { EmployeeRegistrationPage } from '../frontend/pages/EmployeeRegistrationPage';
import { WorkforceRosterFullScreenPage } from '../frontend/pages/WorkforceRosterFullScreenPage';
import { WarehouseManagementPage } from '../frontend/pages/WarehouseManagementPage';
import { SecurityCenterPage } from '../frontend/pages/SecurityCenterPage';
import { PurchasingPage } from '../frontend/pages/PurchasingPage';
import { GoodsReceivingPage } from '../frontend/pages/GoodsReceivingPage';
import { ReportsAnalyticsPage } from '../frontend/pages/ReportsAnalyticsPage';
import {
  OperationPerformanceEnginePage,
  OperationsEngineTab,
} from '../frontend/pages/OperationPerformanceEnginePage';
import { EmployeePerformanceDashboardPage } from '../frontend/pages/EmployeePerformanceDashboardPage';
import {
  buildPrioritizedNavigationTree,
  findFirstPermittedRoute,
  isRouteAuthorizedForPermissions,
} from '../shared/rbacNavigation';
import { AccessDeniedView } from '../frontend/components/AccessDeniedView';

/**
 * Normalize legacy or alias paths cleanly so direct URL access, refresh, and Back/Forward
 * always resolve to canonical existing routes (including ?tab= queries).
 */
function resolveTargetRoute(raw: string, rawSearch?: string): string {
  const [rawPath, inlineSearch] = (raw || '/dashboard').split('?');
  const effectiveSearch = rawSearch || inlineSearch || '';
  const clean = (rawPath.startsWith('/') ? rawPath : `/${rawPath}`).replace(/\/+$/, '') || '/dashboard';

  if (clean === '/settings' || clean === '/settings/overview' || clean === '/admin/settings') {
    return '/settings/general';
  }
  if (clean === '/performance/registration') {
    return '/workforce/performance/registration';
  }

  let target = clean;
  if (clean === '/operations-performance' || clean === '/operations-engine') {
    target = '/workforce/operations-engine';
  }

  if (target === '/workforce/operations-engine' && effectiveSearch) {
    const q = new URLSearchParams(effectiveSearch);
    const tab = q.get('tab');
    if (tab === 'assignments') target = '/workforce/operations-engine/assignments';
    else if (tab === 'forecasting') target = '/workforce/operations-engine/forecasting';
    else if (tab === 'rewards') target = '/workforce/operations-engine/rewards';
    else if (tab === 'operations') target = '/workforce/operations-engine/operations';
  }

  return target;
}

const AppContent: React.FC = () => {
  const {
    user,
    isAuthenticated,
    isLoading,
    activeRoles,
    hasActiveRole,
    isSuperAdmin,
    logout,
    branding,
    hasAnyPermission,
  } = useAuth();
  const [currentRoute, setCurrentRoute] = useState<string>('/dashboard');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [resetToken, setResetToken] = useState<string>('');
  const [supplierToken, setSupplierToken] = useState<string>('');

  const isRouteAuthorized = (route: string): boolean => {
    if (!user) return false;
    return isRouteAuthorizedForPermissions(route, hasAnyPermission, {
      assignedMenuKeys: isSuperAdmin ? null : Array.isArray(user.menus) ? user.menus : [],
      hasActiveRole,
      isSuperAdmin,
    });
  };

  const canAccessDashboard = isRouteAuthorized('/dashboard');

  const firstPermittedRoute = useMemo<string | null>(() => {
    if (!user) return null;
    const tree = buildPrioritizedNavigationTree([], user.permissions || [], isSuperAdmin, {
      assignedMenuKeys: isSuperAdmin ? null : Array.isArray(user.menus) ? user.menus : [],
      hasActiveRole,
    });
    return findFirstPermittedRoute(tree);
  }, [user, isSuperAdmin, hasActiveRole]);

  // Handle URL parameters or initial route
  useEffect(() => {
    const pathname = window.location.pathname;
    const rawSearch = window.location.search;
    const params = new URLSearchParams(rawSearch);
    const tokenParam = params.get('token');
    const supplierParam = params.get('supplier_token') || params.get('portal_token');
    const routeParam = params.get('route') || params.get('view');

    if (pathname.includes('/supplier-portal')) {
      const match = pathname.match(/\/supplier-portal\/([^\/\?]+)/);
      const token = (match && match[1]) || supplierParam || tokenParam || '';
      setSupplierToken(token);
      setCurrentRoute('/supplier-portal');
    } else if (supplierParam) {
      setSupplierToken(supplierParam);
      setCurrentRoute('/supplier-portal');
    } else if (
      pathname === '/reset-password' ||
      pathname === '/setup-password' ||
      pathname === '/activate-account' ||
      (tokenParam && (!routeParam || routeParam === '/reset-password' || routeParam === '/setup-password' || routeParam === '/activate-account'))
    ) {
      if (tokenParam) setResetToken(tokenParam);
      setCurrentRoute('/reset-password');
    } else if (pathname === '/forgot-password' || routeParam === 'forgot-password' || routeParam === '/forgot-password') {
      setCurrentRoute('/forgot-password');
    } else if (pathname === '/login' || routeParam === 'login' || routeParam === '/login') {
      setCurrentRoute('/login');
    } else if (routeParam) {
      setCurrentRoute(resolveTargetRoute(routeParam, rawSearch));
    } else if (pathname && pathname !== '/' && pathname !== '/index.html') {
      setCurrentRoute(resolveTargetRoute(pathname, rawSearch));
    }
  }, []);

  // Listen to browser Back/Forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const pathname = window.location.pathname;
      const rawSearch = window.location.search;
      const params = new URLSearchParams(rawSearch);
      const routeParam = params.get('route') || params.get('view');
      if (pathname === '/reset-password' || pathname === '/setup-password' || pathname === '/activate-account') {
        const tok = params.get('token');
        if (tok) setResetToken(tok);
        setCurrentRoute('/reset-password');
        return;
      }
      const rawTarget = routeParam || (pathname !== '/' && pathname !== '/index.html' ? pathname : '/dashboard');
      setCurrentRoute(resolveTargetRoute(rawTarget, rawSearch));
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted && !getAuthToken()) {
        setCurrentRoute('/login');
        try {
          window.history.replaceState({}, '', '/login');
        } catch {
          // Ignore sandboxed origin errors
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  // Sync route with URL cleanly (preserving query params separately without mangling pathname)
  const navigate = (route: string) => {
    if (route === 'logout') {
      logout();
      return;
    }
    const [rawPath, rawSearch] = route.split('?');
    const target = resolveTargetRoute(rawPath, rawSearch);

    setCurrentRoute(target);
    try {
      const url = new URL(window.location.href);
      url.pathname = target;
      url.search = '';
      url.searchParams.set('route', target);
      if (rawSearch) {
        const extra = new URLSearchParams(rawSearch);
        extra.forEach((v, k) => {
          if (k !== 'route' && k !== 'tab') url.searchParams.set(k, v);
        });
      }
      window.history.pushState({}, '', url.pathname + (url.searchParams.toString() ? `?${url.searchParams.toString()}` : ''));
    } catch {
      try {
        window.history.pushState({}, '', target);
      } catch {
        // Sandboxed/opaque origin fallback: rely on React state routing without throwing
      }
    }
  };

  // Auth routing protection
  useEffect(() => {
    if (!isLoading) {
      const publicRoutes = ['/login', '/forgot-password', '/reset-password', '/setup-password', '/activate-account', '/status', '/supplier-portal'];
      const isPublic = publicRoutes.some((p) => currentRoute.startsWith(p));
      if (!isAuthenticated && !isPublic) {
        setCurrentRoute('/login');
        try {
          window.history.replaceState({}, '', '/login');
        } catch {
          // Ignore sandboxed origin errors
        }
      } else if (isAuthenticated && (currentRoute === '/login' || currentRoute === '/' || currentRoute === '')) {
        navigate(canAccessDashboard ? '/dashboard' : (firstPermittedRoute || '/profile'));
      }
    }
  }, [isAuthenticated, isLoading, currentRoute, canAccessDashboard, firstPermittedRoute]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-3 border-sky-600 border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tracking-wider uppercase">
            Loading Nexora Platform...
          </span>
        </div>
      </div>
    );
  }

  // Standalone Supplier Portal View (Public, Token-authenticated, Clean dedicated UI)
  if (currentRoute.startsWith('/supplier-portal')) {
    return (
      <SupplierPortalPage
        token={supplierToken}
        onNavigateHome={() => navigate('/login')}
      />
    );
  }

  // Render view based on active route
  const renderView = () => {
    if (!isAuthenticated) {
      if (currentRoute === '/forgot-password') return <ForgotPasswordPage onNavigate={navigate} />;
      if (currentRoute === '/reset-password' || currentRoute === '/setup-password' || currentRoute === '/activate-account') {
        return <ResetPasswordPage onNavigate={navigate} initialToken={resetToken} />;
      }
      if (currentRoute === '/status') return <SystemStatusPage />;
      return <LoginPage onNavigate={navigate} />;
    }

    // Frontend RBAC direct-URL guard (backed by server-side 403 enforcement on every API)
    if (!isRouteAuthorized(currentRoute)) {
      return (
        <AccessDeniedView
          attemptedRoute={currentRoute}
          userRole={user?.role}
          activeRoles={activeRoles}
          hasActiveRole={hasActiveRole}
          canReturnDashboard={canAccessDashboard}
          onReturnDashboard={() => navigate('/dashboard')}
          onOpenProfile={() => navigate('/profile')}
          onSignOut={!hasActiveRole ? () => void logout() : undefined}
        />
      );
    }

    // Authenticated Views
    if (currentRoute === '/dashboard') {
      return <DashboardPage onNavigate={navigate} />;
    }
    if (currentRoute === '/profile') {
      return (
        <>
          {!canAccessDashboard && !firstPermittedRoute && (
            <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-5">
              <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
                <p className="font-semibold">Workspace access pending</p>
                <p className="text-xs mt-0.5 text-amber-800 dark:text-amber-300">
                  Your account is active, but no role or workspace pages have been assigned yet. Please contact your administrator to grant access.
                </p>
              </div>
            </div>
          )}
          <ProfilePage onNavigate={navigate} />
        </>
      );
    }
    if (currentRoute === '/change-password') {
      return <ChangePasswordPage />;
    }
    if (currentRoute.startsWith('/security-center') || currentRoute === '/admin/security') {
      return <SecurityCenterPage onNavigate={navigate} />;
    }
    if (currentRoute.startsWith('/settings') || currentRoute === '/admin/settings') {
      return <SettingsPage currentRoute={currentRoute === '/admin/settings' ? '/settings/general' : currentRoute} onNavigate={navigate} />;
    }
    if (currentRoute === '/users' || currentRoute === '/administration/users' || currentRoute === '/admin/users') {
      return <UsersDirectoryPage onNavigate={navigate} />;
    }
    if (currentRoute === '/roles' || currentRoute === '/administration/roles' || currentRoute === '/admin/roles') {
      return <RolesManagementPage onNavigate={navigate} focusSection="roles" />;
    }
    if (currentRoute === '/access-management' || currentRoute === '/administration/access') {
      return <RolesManagementPage onNavigate={navigate} focusSection="access-matrix" />;
    }
    if (currentRoute === '/permissions' || currentRoute === '/administration/permissions' || currentRoute === '/admin/permissions') {
      return <PermissionsCatalogPage onNavigate={navigate} />;
    }
    if (
      currentRoute === '/departments' ||
      currentRoute === '/administration/departments' ||
      currentRoute === '/admin/departments' ||
      currentRoute === '/workforce/performance/departments'
    ) {
      return <DepartmentsManagementPage onNavigate={navigate} />;
    }
    if (currentRoute === '/admin' || currentRoute === '/admin/') {
      return <UsersDirectoryPage onNavigate={navigate} />;
    }
    if (currentRoute === '/status' || currentRoute === '/admin/status') {
      return <SystemStatusPage />;
    }

    // Workforce & Performance Monitoring (Module 5)
    if (
      currentRoute === '/workforce/performance/registration' ||
      currentRoute.startsWith('/workforce/performance/registration/') ||
      currentRoute === '/workforce/performance/roster' ||
      currentRoute === '/workforce/performance/employees'
    ) {
      return <EmployeeRegistrationPage onNavigate={navigate} />;
    }
    if (currentRoute === '/workforce/performance/reports' || currentRoute.startsWith('/workforce/performance/reports/') || currentRoute === '/workforce/reports') {
      return <PerformanceReportsPage onNavigate={navigate} />;
    }
    if (
      currentRoute === '/workforce/performance/live/fullscreen' ||
      currentRoute.startsWith('/workforce/performance/live/fullscreen/') ||
      currentRoute === '/workforce/performance/fullscreen' ||
      currentRoute === '/workforce/fullscreen'
    ) {
      return <WorkforceRosterFullScreenPage onNavigate={navigate} />;
    }
    if (
      currentRoute === '/workforce/performance/dashboard' ||
      currentRoute.startsWith('/workforce/performance/dashboard/') ||
      currentRoute === '/workforce/performance/employee-dashboard' ||
      currentRoute === '/workforce/operations-engine/employee-performance'
    ) {
      return <EmployeePerformanceDashboardPage onNavigate={navigate} />;
    }
    if (currentRoute.startsWith('/workforce/operations-engine')) {
      let tab: OperationsEngineTab = 'performance';
      if (currentRoute.startsWith('/workforce/operations-engine/operations')) tab = 'operations';
      else if (currentRoute.startsWith('/workforce/operations-engine/assignments')) tab = 'assignments';
      else if (currentRoute.startsWith('/workforce/operations-engine/forecasting')) tab = 'forecasting';
      else if (currentRoute.startsWith('/workforce/operations-engine/rewards')) tab = 'rewards';
      return <OperationPerformanceEnginePage initialTab={tab} onNavigate={navigate} />;
    }
    if (
      currentRoute === '/workforce/performance/live' ||
      currentRoute.startsWith('/workforce/performance/live/') ||
      currentRoute === '/workforce/live' ||
      currentRoute === '/workforce/performance' ||
      currentRoute === '/workforce'
    ) {
      return <LivePerformancePage onNavigate={navigate} />;
    }

    // Module 6: Inventory Management (Fully Implemented)
    if (currentRoute.startsWith('/inventory')) {
      return <InventoryPage initialTab={currentRoute} onNavigate={navigate} />;
    }

    // Module 7: Supplier & Procurement Management (Fully Implemented)
    if (currentRoute.startsWith('/suppliers')) {
      let tab: 'directory' | 'purchase-requests' | 'approvals' | 'conversations' = 'directory';
      if (currentRoute === '/suppliers/purchase-requests' || currentRoute.startsWith('/suppliers/purchase-requests/')) tab = 'purchase-requests';
      else if (currentRoute === '/suppliers/approvals' || currentRoute.startsWith('/suppliers/approvals/')) tab = 'approvals';
      else if (currentRoute === '/suppliers/conversations' || currentRoute.startsWith('/suppliers/conversations/')) tab = 'conversations';
      return <SuppliersPage initialTab={tab} onNavigate={navigate} />;
    }

    if (currentRoute.startsWith('/purchasing')) {
      return <PurchasingPage onNavigate={navigate} />;
    }

    if (currentRoute.startsWith('/goods-receipt')) {
      return <GoodsReceivingPage onNavigate={navigate} />;
    }

    // Module 8: Warehouse Management (Fully Implemented)
    if (currentRoute.startsWith('/warehouses')) {
      let tab: 'dashboard' | 'directory' | 'stock' | 'transfers' | 'stock-verification' = 'dashboard';
      if (currentRoute === '/warehouses/directory' || currentRoute.startsWith('/warehouses/directory/')) tab = 'directory';
      else if (currentRoute === '/warehouses/stock' || currentRoute.startsWith('/warehouses/stock/')) tab = 'stock';
      else if (currentRoute === '/warehouses/transfers' || currentRoute.startsWith('/warehouses/transfers/')) tab = 'transfers';
      else if (currentRoute === '/warehouses/stock-verification' || currentRoute.startsWith('/warehouses/stock-verification/')) tab = 'stock-verification';
      return <WarehouseManagementPage initialTab={tab} onNavigate={navigate} />;
    }

    if (currentRoute.startsWith('/reports')) {
      return <ReportsAnalyticsPage onNavigate={navigate} />;
    }

    // Fail-closed default fallback
    return (
      <AccessDeniedView
        attemptedRoute={currentRoute}
        userRole={user?.role}
        activeRoles={activeRoles}
        hasActiveRole={hasActiveRole}
        canReturnDashboard={canAccessDashboard}
        onReturnDashboard={() => navigate('/dashboard')}
        onOpenProfile={() => navigate('/profile')}
        onSignOut={!hasActiveRole ? () => void logout() : undefined}
      />
    );
  };

  const isFullScreenRoute =
    isAuthenticated &&
    isRouteAuthorized(currentRoute) &&
    (currentRoute === '/workforce/performance/live/fullscreen' ||
      currentRoute.startsWith('/workforce/performance/live/fullscreen/') ||
      currentRoute === '/workforce/performance/fullscreen' ||
      currentRoute === '/workforce/fullscreen');

  if (isFullScreenRoute) {
    return (
      <div className="h-screen w-screen bg-slate-900 overflow-hidden">
        <WorkforceRosterFullScreenPage onNavigate={navigate} />
      </div>
    );
  }

  // Standalone Auth Shell: Login, Forgot Password, Reset Password & Activation never render Header, Sidebar, or App Footer.
  // AuthLayout stays continuously mounted across auth route changes so background animations never restart.
  const isStandaloneAuthRoute = !isAuthenticated && currentRoute !== '/status';
  if (isStandaloneAuthRoute) {
    return (
      <>
        <AuthLayout>
          <main id="main-content" tabIndex={-1} className="focus:outline-none">
            {renderView()}
          </main>
        </AuthLayout>
        <NotificationBanner />
      </>
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans antialiased relative">
      {/* WCAG 2.2 AA: Skip to main content link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#0084CC] focus:text-white focus:rounded-lg focus:font-semibold focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white"
      >
        Skip to main content
      </a>

      {/* Screen Reader Live Region Announcer */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" id="a11y-announcer" />

      {/* Sidebar Navigation (When Authenticated) */}
      {isAuthenticated && (
        <Sidebar
          currentRoute={currentRoute}
          onNavigate={navigate}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
          isMobileOpen={isMobileSidebarOpen}
          onCloseMobile={() => setIsMobileSidebarOpen(false)}
        />
      )}

      {/* Main Layout Area - responsive margin matching md breakpoint */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-300 ease-in-out ${
          isAuthenticated
            ? isSidebarCollapsed
              ? 'md:ml-20'
              : 'md:ml-72'
            : ''
        }`}
      >
        <Header
          currentRoute={currentRoute}
          onNavigate={navigate}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          onToggleSidebarCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
          isSidebarCollapsed={isSidebarCollapsed}
          isMobileSidebarOpen={isMobileSidebarOpen}
        />

        <main id="main-content" tabIndex={-1} className="flex-1 overflow-x-hidden focus:outline-none">
          {renderView()}
        </main>

        <footer className="border-t border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/90 py-4 px-6 text-xs text-slate-500 dark:text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-900 dark:text-slate-100">
              {branding.appName || apiConfig.appName}
            </span>
            {branding.companyName && (
              <>
                <span>•</span>
                <span className="font-semibold text-slate-700 dark:text-slate-300">{branding.companyName}</span>
              </>
            )}
            <span>•</span>
            <span>Performance &amp; Workforce Intelligence</span>
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500">
            Enterprise Operations &amp; Workforce Platform
          </div>
        </footer>
      </div>

      <NotificationBanner />
    </div>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ConfirmDialogProvider>
          <GlobalModalScrollLock />
          <AppContent />
        </ConfirmDialogProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
