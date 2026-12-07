import React from 'react';
import { ChevronRight, Home } from 'lucide-react';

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
  operations: 'Operations & Product BOM',
  assignments: 'Assign Operations',
  quality: 'Quality Inspection',
  readiness: 'Production Readiness & WIP',
  forecasting: 'Forecasting & Bottlenecks',
  rewards: 'Best Employee & Rewards',
  roles: 'Roles & Permissions',
  permissions: 'Permissions Catalog',
  'access-management': 'Access Management',
  'security-center': 'Security & Audit Logs',
  settings: 'Settings',
  general: 'General',
  profile: 'My Profile',
};

export const Breadcrumbs: React.FC<BreadcrumbsProps> = ({ currentRoute, onNavigate }) => {
  const cleanPath = currentRoute.split('?')[0];
  const parts = cleanPath.split('/').filter(Boolean);

  const getLabel = (part: string) => {
    if (ROUTE_LABEL_MAP[part]) return ROUTE_LABEL_MAP[part];
    return part
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };

  return (
    <nav aria-label="Breadcrumbs" className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 py-1 overflow-x-auto">
      <button
        type="button"
        onClick={() => onNavigate('/dashboard')}
        className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors shrink-0"
      >
        <Home className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Home</span>
      </button>

      {parts.length === 0 || (parts.length === 1 && parts[0] === 'dashboard')
        ? null
        : parts.map((part, index) => {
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
          })}
    </nav>
  );
};
