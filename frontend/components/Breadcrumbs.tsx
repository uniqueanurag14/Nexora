import React from 'react';
import { ChevronRight, Home } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface BreadcrumbsProps {
  currentRoute: string;
  onNavigate: (route: string) => void;
}

const ROUTE_LABEL_MAP: Record<string, string> = {
  dashboard: 'Dashboard',
  users: 'Users & Employees',
  administration: 'Administration',
  departments: 'Departments',
  workforce: 'Workforce',
  performance: 'Performance',
  registration: 'Employee Registration',
  live: 'Live Workforce Performance',
  'operations-engine': 'Fair Performance & Reports',
  operations: 'Operation & Standard Time Management',
  assignments: 'Assign Operations',
  forecasting: 'Forecasting & Bottlenecks',
  rewards: 'Best Employee & Rewards',
  roles: 'Roles & Permissions',
  permissions: 'Permissions Catalog',
  'access-management': 'Access Management',
  'security-center': 'Security & Audit Logs',
  settings: 'Settings',
  general: 'General',
  profile: 'My Profile',
  'change-password': 'Change Password',
  inventory: 'Inventory Management',
  items: 'Items & Products',
  categories: 'Categories & Units',
  movements: 'Stock Movements',
  alerts: 'Low Stock Alerts',
  reorders: 'Reorders & Negotiations',
  'import-export': 'Import / Export',
  warehouses: 'Warehouse Management',
  directory: 'Directory',
  stock: 'Warehouse Stock',
  transfers: 'Transfers',
  'stock-verification': 'Stock Verification',
  suppliers: 'Supplier Management',
  'purchase-requests': 'Purchase Requests',
  approvals: 'Approvals',
  conversations: 'Email Conversations',
  purchasing: 'Purchase Management',
  'goods-receipt': 'Goods Receiving',
  reports: 'Reports & Analytics',
};

export const Breadcrumbs: React.FC<BreadcrumbsProps> = ({ currentRoute, onNavigate }) => {
  const { hasActiveRole, isSuperAdmin, hasAnyPermission, hasMenu } = useAuth();
  const canOpenDashboard =
    hasActiveRole && (isSuperAdmin || (hasMenu('dashboard') && hasAnyPermission(['dashboard.view', 'menu.dashboard'])));
  const cleanPath = currentRoute.split('?')[0];
  const normalizedPath = cleanPath.replace(/\/+$/, '') || '/';
  const parts = cleanPath.split('/').filter(Boolean);

  const isDepartmentRoute =
    normalizedPath === '/departments' ||
    normalizedPath === '/administration/departments' ||
    normalizedPath === '/admin/departments' ||
    normalizedPath === '/workforce/performance/departments';

  const getLabel = (part: string) => {
    if (ROUTE_LABEL_MAP[part]) return ROUTE_LABEL_MAP[part];
    return part
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };

  const isEmployeePerfDashboardRoute =
    normalizedPath === '/workforce/performance/dashboard' ||
    normalizedPath === '/workforce/performance/employee-dashboard';

  const customCrumbs = isDepartmentRoute
    ? [
        { label: 'Workforce', route: '/workforce' },
        { label: 'Performance', route: '/workforce/performance' },
        { label: 'Department Management', route: normalizedPath },
      ]
    : isEmployeePerfDashboardRoute
    ? [
        { label: 'Workforce', route: '/workforce' },
        { label: 'Performance', route: '/workforce/performance' },
        { label: 'Employee Performance', route: normalizedPath },
      ]
    : null;

  return (
    <nav aria-label="Breadcrumbs" className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 py-1 overflow-x-auto">
      <button
        type="button"
        onClick={() => onNavigate(canOpenDashboard ? '/dashboard' : '/profile')}
        className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded"
      >
        <Home className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Home</span>
      </button>

      {customCrumbs ? (
        customCrumbs.map((crumb, index) => {
          const isLast = index === customCrumbs.length - 1;
          return (
            <React.Fragment key={crumb.label}>
              <ChevronRight className="w-3 h-3 text-slate-400 dark:text-slate-600 shrink-0" />
              {isLast ? (
                <span
                  aria-current="page"
                  className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap"
                >
                  {crumb.label}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate(crumb.route)}
                  className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded"
                >
                  {crumb.label}
                </button>
              )}
            </React.Fragment>
          );
        })
      ) : parts.length === 0 || (parts.length === 1 && parts[0] === 'dashboard') ? null : (
        parts.map((part, index) => {
          const route = '/' + parts.slice(0, index + 1).join('/');
          const isLast = index === parts.length - 1;

          return (
            <React.Fragment key={route}>
              <ChevronRight className="w-3 h-3 text-slate-400 dark:text-slate-600 shrink-0" />
              {isLast ? (
                <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {getLabel(part)}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate(route)}
                  className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
                >
                  {getLabel(part)}
                </button>
              )}
            </React.Fragment>
          );
        })
      )}
    </nav>
  );
};
