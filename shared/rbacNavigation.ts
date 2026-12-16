/**
 * Single Source of Truth for NEXORA Priority Menu Organization,
 * Direct-URL Route Authorization, and Role-Based Dashboard Persona Resolution.
 *
 * Strictly browser-safe (zero Node.js or DB imports) so frontend, backend,
 * and unit tests share identical behavior.
 */

export interface PriorityMenuSpec {
  id: number;
  label: string;
  icon: string;
  route: string;
  section_key:
    | 'main'
    | 'user_org'
    | 'workforce_perf'
    | 'reports_bi'
    | 'system_admin'
    | 'erp_supply_chain'
    | 'account';
  section_title: string;
  section_order: number;
  display_order: number;
  priority_rank?: number;
  required_any_permissions: string[];
  module_tag: string;
  is_implemented: boolean;
  children?: PriorityMenuSpec[];
}

export interface RawMenuEntity {
  id: number;
  label: string;
  icon: string;
  route: string;
  parent_id: number | null;
  display_order: number;
  is_active: boolean;
  required_permission: string;
  module_tag: string;
  is_implemented: boolean;
}

export interface PrioritizedMenuNode {
  id: number;
  label: string;
  icon: string;
  route: string;
  is_implemented: boolean;
  module_tag: string;
  section_key: string;
  section_title: string;
  section_order: number;
  priority_rank?: number;
  children?: PrioritizedMenuNode[];
}

export const PRIORITY_SECTIONS_META: Record<
  string,
  { title: string; order: number; defaultExpanded: boolean }
> = {
  main: { title: 'Main Navigation', order: 1, defaultExpanded: true },
  user_org: { title: 'User & Organization Management', order: 2, defaultExpanded: true },
  workforce_perf: { title: 'Workforce & Performance', order: 3, defaultExpanded: true },
  reports_bi: { title: 'Reports & BI', order: 4, defaultExpanded: true },
  system_admin: { title: 'System Administration', order: 5, defaultExpanded: true },
  erp_supply_chain: { title: 'Operations & Supply Chain', order: 6, defaultExpanded: false },
  account: { title: 'My Account', order: 7, defaultExpanded: false },
};

/**
 * Exact Priority Ordering (Sections A–E items 1–16, followed by secondary ERP modules & Account).
 */
export const PRIORITY_MENU_SPECS: PriorityMenuSpec[] = [
  // A. Main Navigation
  {
    id: 1,
    label: 'Dashboard',
    icon: 'LayoutDashboard',
    route: '/dashboard',
    section_key: 'main',
    section_title: 'Main Navigation',
    section_order: 1,
    display_order: 1,
    priority_rank: 1,
    required_any_permissions: ['menu.dashboard', 'dashboard.view'],
    module_tag: 'core',
    is_implemented: true,
  },

  // B. User & Organization Management
  {
    id: 3,
    label: 'Users & Employees',
    icon: 'Users',
    route: '/users',
    section_key: 'user_org',
    section_title: 'User & Organization Management',
    section_order: 2,
    display_order: 1,
    priority_rank: 2,
    required_any_permissions: ['users.view', 'users.manage'],
    module_tag: 'module3',
    is_implemented: true,
  },
  {
    id: 21,
    label: 'Departments',
    icon: 'Building2',
    route: '/administration/departments',
    section_key: 'user_org',
    section_title: 'User & Organization Management',
    section_order: 2,
    display_order: 2,
    priority_rank: 3,
    required_any_permissions: ['departments.view', 'departments.manage'],
    module_tag: 'module3',
    is_implemented: true,
  },
  {
    id: 4,
    label: 'Roles & Permissions',
    icon: 'UserCheck',
    route: '/roles',
    section_key: 'user_org',
    section_title: 'User & Organization Management',
    section_order: 2,
    display_order: 3,
    priority_rank: 4,
    required_any_permissions: ['roles.view', 'roles.manage'],
    module_tag: 'module3',
    is_implemented: true,
  },
  {
    id: 5,
    label: 'Permissions Catalog',
    icon: 'Key',
    route: '/permissions',
    section_key: 'user_org',
    section_title: 'User & Organization Management',
    section_order: 2,
    display_order: 4,
    priority_rank: 5,
    required_any_permissions: ['permissions.view', 'roles.manage'],
    module_tag: 'module3',
    is_implemented: true,
  },
  {
    id: 22,
    label: 'Access Management',
    icon: 'Shield',
    route: '/access-management',
    section_key: 'user_org',
    section_title: 'User & Organization Management',
    section_order: 2,
    display_order: 5,
    priority_rank: 6,
    required_any_permissions: ['permissions.assign', 'roles.manage', 'roles.edit'],
    module_tag: 'module3',
    is_implemented: true,
  },

  // C. Workforce & Performance Management
  {
    id: 601,
    label: 'Performance Employee Registration',
    icon: 'UserCheck',
    route: '/workforce/performance/registration',
    section_key: 'workforce_perf',
    section_title: 'Workforce & Performance',
    section_order: 3,
    display_order: 1,
    priority_rank: 7,
    required_any_permissions: ['performance.manage', 'performance.view'],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 632,
    label: 'Assign Operations',
    icon: 'ClipboardCheck',
    route: '/workforce/operations-engine/assignments',
    section_key: 'workforce_perf',
    section_title: 'Workforce & Performance',
    section_order: 3,
    display_order: 2,
    priority_rank: 8,
    required_any_permissions: ['operations.assignments.manage', 'operations.manage'],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 61,
    label: 'Live Workforce Performance',
    icon: 'Monitor',
    route: '/workforce/performance/live',
    section_key: 'workforce_perf',
    section_title: 'Workforce & Performance',
    section_order: 3,
    display_order: 3,
    priority_rank: 9,
    required_any_permissions: ['performance.view', 'performance.view_department', 'performance.view_self', 'menu.workforce'],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 633,
    label: 'Quality Inspection',
    icon: 'ShieldCheck',
    route: '/workforce/operations-engine/quality',
    section_key: 'workforce_perf',
    section_title: 'Workforce & Performance',
    section_order: 3,
    display_order: 4,
    priority_rank: 10,
    required_any_permissions: [
      'operations.quality.approve',
      'operations.quality.inspect',
      'operations.quality.view',
      'dashboard.quality_reports.view',
    ],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 64,
    label: 'Production Readiness & WIP',
    icon: 'PackageCheck',
    route: '/workforce/operations-engine/readiness',
    section_key: 'workforce_perf',
    section_title: 'Workforce & Performance',
    section_order: 3,
    display_order: 5,
    priority_rank: 11,
    required_any_permissions: [
      'operations.readiness.view',
      'operations.readiness.manage',
      'dashboard.product_readiness.view',
      'production.view',
    ],
    module_tag: 'module5',
    is_implemented: true,
  },

  // D. Reports & Business Intelligence
  {
    id: 63,
    label: 'Fair Performance & Reports',
    icon: 'Activity',
    route: '/workforce/operations-engine',
    section_key: 'reports_bi',
    section_title: 'Reports & BI',
    section_order: 4,
    display_order: 1,
    priority_rank: 12,
    required_any_permissions: [
      'operations.performance.view',
      'performance.view',
      'reports.employee_performance.view',
      'dashboard.employee_performance.view',
    ],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 66,
    label: 'Best Employee & Rewards',
    icon: 'Trophy',
    route: '/workforce/operations-engine/rewards',
    section_key: 'reports_bi',
    section_title: 'Reports & BI',
    section_order: 4,
    display_order: 2,
    priority_rank: 13,
    required_any_permissions: [
      'operations.rewards.view',
      'operations.rewards.manage',
      'operations.rewards.approve',
      'dashboard.rewards.view',
    ],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 65,
    label: 'Forecasting & Bottlenecks',
    icon: 'TrendingUp',
    route: '/workforce/operations-engine/forecasting',
    section_key: 'reports_bi',
    section_title: 'Reports & BI',
    section_order: 4,
    display_order: 3,
    priority_rank: 14,
    required_any_permissions: [
      'operations.forecasts.view',
      'operations.forecasting.view',
      'dashboard.production_forecast.view',
      'reports.forecast.view',
    ],
    module_tag: 'module5',
    is_implemented: true,
  },

  // E. System Administration
  {
    id: 12,
    label: 'Settings',
    icon: 'Settings',
    route: '/settings/general',
    section_key: 'system_admin',
    section_title: 'System Administration',
    section_order: 5,
    display_order: 1,
    priority_rank: 15,
    required_any_permissions: ['settings.view', 'settings.edit', 'menu.settings', 'settings.general.view'],
    module_tag: 'core',
    is_implemented: true,
    children: [
      { id: 13, label: 'General Settings', icon: 'SlidersHorizontal', route: '/settings/general', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 1, required_any_permissions: ['settings.general.view', 'settings.view', 'menu.settings'], module_tag: 'core', is_implemented: true },
      { id: 121, label: 'Regional Settings', icon: 'Globe', route: '/settings/regional', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 2, required_any_permissions: ['settings.regional.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 122, label: 'Email & SMTP Settings', icon: 'Mail', route: '/settings/email-smtp', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 3, required_any_permissions: ['settings.email.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 124, label: 'Notification Settings', icon: 'Bell', route: '/settings/notifications', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 4, required_any_permissions: ['settings.notifications.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 125, label: 'Branding Settings', icon: 'Sparkles', route: '/settings/branding', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 5, required_any_permissions: ['settings.branding.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 126, label: 'Application Preferences', icon: 'Sliders', route: '/settings/application-preferences', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 6, required_any_permissions: ['settings.preferences.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 127, label: 'Workforce Settings', icon: 'Briefcase', route: '/settings/workforce', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 7, required_any_permissions: ['settings.workforce.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 128, label: 'Supplier Settings', icon: 'Truck', route: '/settings/supplier', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 8, required_any_permissions: ['settings.supplier.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 123, label: 'Security Settings', icon: 'KeyRound', route: '/settings/security', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 9, required_any_permissions: ['settings.security.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 14, label: 'Audit Trail', icon: 'ShieldCheck', route: '/settings/audit-trail', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 10, required_any_permissions: ['settings.audit.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 15, label: 'Active Sessions', icon: 'Smartphone', route: '/settings/active-sessions', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 11, required_any_permissions: ['settings.sessions.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 16, label: 'Database Backups', icon: 'Database', route: '/settings/database-backups', section_key: 'system_admin', section_title: 'System Administration', section_order: 5, display_order: 12, required_any_permissions: ['settings.backups.view', 'settings.view'], module_tag: 'core', is_implemented: true },
    ],
  },
  {
    id: 129,
    label: 'Security & Audit Logs',
    icon: 'ShieldAlert',
    route: '/security-center',
    section_key: 'system_admin',
    section_title: 'System Administration',
    section_order: 5,
    display_order: 2,
    priority_rank: 16,
    required_any_permissions: ['security.view', 'security.manage', 'settings.security.view', 'settings.audit.view', 'settings.view'],
    module_tag: 'core',
    is_implemented: true,
  },

  // F. Secondary ERP & Operations Setup (Preserved Working Modules)
  {
    id: 631,
    label: 'Operations & Product BOM',
    icon: 'Cog',
    route: '/workforce/operations-engine/operations',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 1,
    required_any_permissions: ['operations.view', 'operations.manage', 'operations.standard_time.manage'],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 62,
    label: 'Performance Reports',
    icon: 'BarChart2',
    route: '/workforce/performance/reports',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 2,
    required_any_permissions: ['performance.view', 'reports.employee_performance.view', 'menu.workforce'],
    module_tag: 'module5',
    is_implemented: true,
  },
  {
    id: 7,
    label: 'Inventory Management',
    icon: 'Package',
    route: '/inventory',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 3,
    required_any_permissions: ['inventory.view', 'menu.inventory'],
    module_tag: 'module6',
    is_implemented: true,
    children: [
      { id: 71, label: 'Inventory Dashboard', icon: 'LayoutDashboard', route: '/inventory/dashboard', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 1, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 72, label: 'Items / Products', icon: 'Package', route: '/inventory/items', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 2, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 73, label: 'Categories & Units', icon: 'FolderTree', route: '/inventory/categories', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 3, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 74, label: 'Warehouses / Locations', icon: 'Building2', route: '/inventory/warehouses', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 4, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 75, label: 'Stock Operations', icon: 'ArrowLeftRight', route: '/inventory/operations', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 5, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 76, label: 'Stock Movements', icon: 'TrendingUp', route: '/inventory/movements', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 6, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 77, label: 'Low Stock Alerts', icon: 'AlertTriangle', route: '/inventory/alerts', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 7, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 80, label: 'Reorders & Negotiations', icon: 'ShoppingCart', route: '/inventory/reorders', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 8, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 78, label: 'Reports & Valuation', icon: 'PieChart', route: '/inventory/reports', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 9, required_any_permissions: ['inventory.reports.view', 'inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 79, label: 'Import / Export', icon: 'FileSpreadsheet', route: '/inventory/import-export', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 10, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
    ],
  },
  {
    id: 8,
    label: 'Supplier Management',
    icon: 'Truck',
    route: '/suppliers/directory',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 4,
    required_any_permissions: ['suppliers.view', 'menu.suppliers'],
    module_tag: 'module7',
    is_implemented: true,
    children: [
      { id: 81, label: 'Supplier Directory', icon: 'Building2', route: '/suppliers/directory', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 1, required_any_permissions: ['suppliers.view'], module_tag: 'module7', is_implemented: true },
      { id: 82, label: 'Purchase Requests', icon: 'ShoppingCart', route: '/suppliers/purchase-requests', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 2, required_any_permissions: ['menu.purchasing', 'suppliers.view'], module_tag: 'module7', is_implemented: true },
      { id: 83, label: 'Supplier Approvals', icon: 'CheckSquare', route: '/suppliers/approvals', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 3, required_any_permissions: ['suppliers.view'], module_tag: 'module7', is_implemented: true },
      { id: 84, label: 'Email Conversations', icon: 'MessageSquare', route: '/suppliers/conversations', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 4, required_any_permissions: ['suppliers.view'], module_tag: 'module7', is_implemented: true },
    ],
  },
  {
    id: 90,
    label: 'Warehouse Management',
    icon: 'Warehouse',
    route: '/warehouses/dashboard',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 5,
    required_any_permissions: ['inventory.view'],
    module_tag: 'module8',
    is_implemented: true,
    children: [
      { id: 91, label: 'Warehouse Dashboard', icon: 'LayoutDashboard', route: '/warehouses/dashboard', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 1, required_any_permissions: ['inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 92, label: 'Warehouse Directory', icon: 'Building2', route: '/warehouses/directory', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 2, required_any_permissions: ['inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 93, label: 'Warehouse Stock', icon: 'Package', route: '/warehouses/stock', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 3, required_any_permissions: ['inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 94, label: 'Transfers', icon: 'ArrowLeftRight', route: '/warehouses/transfers', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 4, required_any_permissions: ['inventory.transfer', 'inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 95, label: 'Stock Verification', icon: 'ClipboardCheck', route: '/warehouses/stock-verification', section_key: 'erp_supply_chain', section_title: 'Operations & Supply Chain', section_order: 6, display_order: 5, required_any_permissions: ['inventory.adjust', 'inventory.view'], module_tag: 'module8', is_implemented: true },
    ],
  },
  {
    id: 9,
    label: 'Purchase Management',
    icon: 'ShoppingCart',
    route: '/purchasing',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 6,
    required_any_permissions: ['menu.purchasing'],
    module_tag: 'module8',
    is_implemented: true,
  },
  {
    id: 10,
    label: 'Goods Receiving',
    icon: 'ClipboardCheck',
    route: '/goods-receipt',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 7,
    required_any_permissions: ['menu.goods_receipt'],
    module_tag: 'module9',
    is_implemented: true,
  },
  {
    id: 100,
    label: 'Product Management',
    icon: 'Layers',
    route: '/products',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 8,
    required_any_permissions: ['inventory.view'],
    module_tag: 'module_products',
    is_implemented: true,
  },
  {
    id: 105,
    label: 'Work Orders & Production',
    icon: 'CheckSquare',
    route: '/production',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 9,
    required_any_permissions: ['production.view', 'production.manage', 'inventory.view'],
    module_tag: 'module_production',
    is_implemented: true,
  },
  {
    id: 11,
    label: 'ERP Reporting & Analytics',
    icon: 'PieChart',
    route: '/reports',
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Supply Chain',
    section_order: 6,
    display_order: 10,
    required_any_permissions: ['menu.reports', 'reports.production.view', 'reports.employee_performance.view'],
    module_tag: 'module10',
    is_implemented: true,
  },

  // G. My Account
  {
    id: 17,
    label: 'My Profile',
    icon: 'User',
    route: '/profile',
    section_key: 'account',
    section_title: 'My Account',
    section_order: 7,
    display_order: 1,
    required_any_permissions: ['menu.profile', 'profile.view'],
    module_tag: 'core',
    is_implemented: true,
  },
  {
    id: 18,
    label: 'Change Password',
    icon: 'KeyRound',
    route: '/change-password',
    section_key: 'account',
    section_title: 'My Account',
    section_order: 7,
    display_order: 2,
    required_any_permissions: ['menu.change_password', 'security.password.change', 'profile.password'],
    module_tag: 'core',
    is_implemented: true,
  },
];

function checkAnyPerm(perms: string[], candidates: string[], isSuperAdmin: boolean): boolean {
  if (isSuperAdmin || perms.includes('*')) return true;
  if (!candidates || candidates.length === 0) return true;
  return candidates.some((code) => {
    if (perms.includes(code)) return true;
    if (code.startsWith('settings.') && code.endsWith('.view') && (perms.includes('settings.view') || perms.includes('menu.settings'))) {
      return true;
    }
    if (code.endsWith('.edit') && perms.includes(code.replace('.edit', '.update'))) return true;
    if (code.endsWith('.update') && perms.includes(code.replace('.update', '.edit'))) return true;
    return false;
  });
}

/**
 * Builds the prioritized navigation tree strictly filtered by user permissions,
 * respecting stored menu active/permission overrides while guaranteeing priority order
 * and zero duplicate items.
 */
export function buildPrioritizedNavigationTree(
  storedMenus: RawMenuEntity[],
  permissions: string[],
  isSuperAdmin: boolean
): PrioritizedMenuNode[] {
  const storedById = new Map<number, RawMenuEntity>();
  const storedByRoute = new Map<string, RawMenuEntity>();
  for (const m of storedMenus || []) {
    storedById.set(m.id, m);
    if (!storedByRoute.has(m.route)) storedByRoute.set(m.route, m);
  }

  const seenTopRoutes = new Set<string>();
  const result: PrioritizedMenuNode[] = [];

  for (const spec of PRIORITY_MENU_SPECS) {
    const stored = storedById.get(spec.id) || storedByRoute.get(spec.route);
    if (stored && !stored.is_active) continue;

    const candidates =
      spec.required_any_permissions.length > 0
        ? spec.required_any_permissions
        : stored?.required_permission
        ? [stored.required_permission]
        : [];

    if (spec.children && spec.children.length > 0) {
      const children: PrioritizedMenuNode[] = [];
      const seenChildRoutes = new Set<string>();
      for (const childSpec of spec.children) {
        const storedChild = storedById.get(childSpec.id);
        if (storedChild && !storedChild.is_active) continue;
        const childCandidates =
          childSpec.required_any_permissions.length > 0
            ? childSpec.required_any_permissions
            : storedChild?.required_permission
            ? [storedChild.required_permission]
            : [];
        if (!checkAnyPerm(permissions, childCandidates, isSuperAdmin)) continue;
        if (seenChildRoutes.has(childSpec.route)) continue;
        seenChildRoutes.add(childSpec.route);
        children.push({
          id: childSpec.id,
          label: childSpec.label,
          icon: childSpec.icon,
          route: childSpec.route,
          is_implemented: childSpec.is_implemented,
          module_tag: childSpec.module_tag,
          section_key: childSpec.section_key,
          section_title: childSpec.section_title,
          section_order: childSpec.section_order,
        });
      }

      if (children.length === 0) continue;
      if (seenTopRoutes.has(spec.route)) continue;
      seenTopRoutes.add(spec.route);

      result.push({
        id: spec.id,
        label: spec.label,
        icon: spec.icon,
        route: spec.route,
        is_implemented: spec.is_implemented,
        module_tag: spec.module_tag,
        section_key: spec.section_key,
        section_title: spec.section_title,
        section_order: spec.section_order,
        priority_rank: spec.priority_rank,
        children,
      });
    } else {
      if (!checkAnyPerm(permissions, candidates, isSuperAdmin)) continue;
      if (seenTopRoutes.has(spec.route)) continue;
      seenTopRoutes.add(spec.route);

      result.push({
        id: spec.id,
        label: spec.label,
        icon: spec.icon,
        route: spec.route,
        is_implemented: spec.is_implemented,
        module_tag: spec.module_tag,
        section_key: spec.section_key,
        section_title: spec.section_title,
        section_order: spec.section_order,
        priority_rank: spec.priority_rank,
      });
    }
  }

  return result;
}

/**
 * Returns flattened active navigation catalog aligned with priority ordering
 * (used by Roles & Permissions Matrix).
 */
export function buildFlattenedMenuCatalog(): RawMenuEntity[] {
  const flat: RawMenuEntity[] = [];
  for (const spec of PRIORITY_MENU_SPECS) {
    flat.push({
      id: spec.id,
      label: spec.label,
      icon: spec.icon,
      route: spec.route,
      parent_id: null,
      display_order: spec.priority_rank ?? spec.display_order + spec.section_order * 100,
      is_active: true,
      required_permission: spec.required_any_permissions[0] || 'menu.dashboard',
      module_tag: spec.module_tag,
      is_implemented: spec.is_implemented,
    });
    if (spec.children) {
      for (const child of spec.children) {
        flat.push({
          id: child.id,
          label: child.label,
          icon: child.icon,
          route: child.route,
          parent_id: spec.id,
          display_order: child.display_order,
          is_active: true,
          required_permission: child.required_any_permissions[0] || 'settings.view',
          module_tag: child.module_tag,
          is_implemented: child.is_implemented,
        });
      }
    }
  }
  return flat;
}

/**
 * Frontend & test-shared route authorization check so direct URL navigation
 * strictly respects user permissions.
 */
export function isRouteAuthorizedForPermissions(
  rawRoute: string,
  hasAnyPermission: (codes: string[]) => boolean
): boolean {
  const [rawPath, rawSearch] = (rawRoute || '/dashboard').split('?');
  let route = rawPath.replace(/\/+$/, '') || '/';
  if (route === '/operations-performance' || route === '/operations-engine') {
    route = '/workforce/operations-engine';
  }
  if (route === '/workforce/operations-engine' && rawSearch) {
    const tab = new URLSearchParams(rawSearch).get('tab');
    if (tab === 'assignments') route = '/workforce/operations-engine/assignments';
    else if (tab === 'quality') route = '/workforce/operations-engine/quality';
    else if (tab === 'readiness') route = '/workforce/operations-engine/readiness';
    else if (tab === 'forecasting') route = '/workforce/operations-engine/forecasting';
    else if (tab === 'rewards') route = '/workforce/operations-engine/rewards';
    else if (tab === 'operations') route = '/workforce/operations-engine/operations';
  }
  if (
    route === '/workforce/performance/registration' ||
    route.startsWith('/workforce/performance/registration/') ||
    route === '/workforce/performance/roster' ||
    route === '/workforce/performance/employees'
  ) {
    return hasAnyPermission(['performance.manage', 'performance.view']);
  }
  if (
    route === '/workforce/performance/live' ||
    route.startsWith('/workforce/performance/live/') ||
    route === '/workforce/live' ||
    route === '/workforce/performance' ||
    route === '/workforce' ||
    route === '/workforce/fullscreen'
  ) {
    return hasAnyPermission([
      'performance.view',
      'performance.view_department',
      'performance.view_self',
      'menu.workforce',
    ]);
  }
  if (
    route === '/workforce/performance/reports' ||
    route.startsWith('/workforce/performance/reports/') ||
    route === '/workforce/reports'
  ) {
    return hasAnyPermission([
      'operations.performance.view',
      'performance.view',
      'reports.employee_performance.view',
      'dashboard.employee_performance.view',
    ]);
  }
  if (route.startsWith('/workforce/operations-engine/operations')) {
    return hasAnyPermission(['operations.view', 'operations.manage', 'operations.standard_time.manage']);
  }
  if (route.startsWith('/workforce/operations-engine/assignments')) {
    return hasAnyPermission(['operations.assignments.manage', 'operations.manage']);
  }
  if (route.startsWith('/workforce/operations-engine/quality')) {
    return hasAnyPermission([
      'operations.quality.approve',
      'operations.quality.inspect',
      'operations.quality.view',
      'dashboard.quality_reports.view',
    ]);
  }
  if (route.startsWith('/workforce/operations-engine/readiness')) {
    return hasAnyPermission([
      'operations.readiness.view',
      'operations.readiness.manage',
      'dashboard.product_readiness.view',
      'production.manage',
      'production.view',
    ]);
  }
  if (route.startsWith('/workforce/operations-engine/forecasting')) {
    return hasAnyPermission([
      'operations.forecasts.view',
      'operations.forecasting.view',
      'dashboard.production_forecast.view',
      'reports.forecast.view',
    ]);
  }
  if (route.startsWith('/workforce/operations-engine/rewards')) {
    return hasAnyPermission([
      'operations.rewards.view',
      'operations.rewards.manage',
      'operations.rewards.approve',
      'dashboard.rewards.view',
    ]);
  }
  if (route.startsWith('/workforce/operations-engine')) {
    return hasAnyPermission([
      'operations.performance.view',
      'performance.view',
      'reports.employee_performance.view',
      'dashboard.employee_performance.view',
    ]);
  }
  if (route === '/roles' || route === '/administration/roles' || route === '/admin/roles') {
    return hasAnyPermission(['roles.manage', 'roles.view']);
  }
  if (route === '/access-management' || route === '/administration/access') {
    return hasAnyPermission(['permissions.assign', 'roles.manage', 'roles.edit']);
  }
  if (route === '/permissions' || route === '/administration/permissions' || route === '/admin/permissions') {
    return hasAnyPermission(['roles.manage', 'permissions.view']);
  }
  if (route.startsWith('/settings') || route === '/admin/settings') {
    return hasAnyPermission(['settings.view', 'settings.edit', 'settings.manage', 'menu.settings']);
  }
  if (route === '/users' || route === '/administration/users' || route === '/admin/users' || route === '/admin') {
    return hasAnyPermission(['users.view', 'users.manage']);
  }
  if (
    route === '/departments' ||
    route === '/administration/departments' ||
    route === '/admin/departments' ||
    route === '/workforce/performance/departments'
  ) {
    return hasAnyPermission(['departments.view', 'departments.manage']);
  }
  if (route.startsWith('/security-center') || route === '/admin/security') {
    return hasAnyPermission(['security.view', 'security.manage', 'settings.security.view', 'settings.audit.view', 'settings.view']);
  }
  if (route.startsWith('/inventory') || route.startsWith('/warehouses') || route.startsWith('/products')) {
    return hasAnyPermission(['inventory.view', 'inventory.manage', 'menu.inventory']);
  }
  if (route.startsWith('/suppliers')) {
    return hasAnyPermission(['suppliers.view', 'suppliers.manage', 'menu.suppliers']);
  }
  if (route.startsWith('/purchasing')) {
    return hasAnyPermission(['menu.purchasing', 'suppliers.view']);
  }
  if (route.startsWith('/goods-receipt')) {
    return hasAnyPermission(['menu.goods_receipt', 'inventory.receive', 'inventory.view']);
  }
  if (route.startsWith('/production/readiness')) {
    return hasAnyPermission(['operations.readiness.view', 'production.view', 'inventory.view']);
  }
  if (route.startsWith('/production')) {
    return hasAnyPermission(['production.view', 'production.manage', 'operations.readiness.view', 'inventory.view']);
  }
  if (route.startsWith('/reports')) {
    return hasAnyPermission([
      'menu.reports',
      'reports.production.view',
      'reports.employee_performance.view',
      'reports.quality.view',
      'reports.forecast.view',
    ]);
  }
  return true;
}

export type DashboardPersona =
  | 'super_admin'
  | 'admin'
  | 'manager'
  | 'supervisor'
  | 'quality_inspector'
  | 'employee';

export interface DashboardPersonaMeta {
  persona: DashboardPersona;
  title: string;
  subtitle: string;
  focusLabel: string;
}

export function resolveDashboardPersona(
  primaryRole: string,
  roles: string[] = []
): DashboardPersonaMeta {
  const all = new Set([primaryRole, ...roles].map((r) => String(r || '').toLowerCase().trim()));

  if (all.has('super_admin')) {
    return {
      persona: 'super_admin',
      title: 'Enterprise Command & Governance Overview',
      subtitle: 'System health, security governance, workforce efficiency, and production readiness.',
      focusLabel: 'System Overview',
    };
  }
  if (all.has('admin')) {
    return {
      persona: 'admin',
      title: 'Operational Administration Overview',
      subtitle: 'User and department readiness, operational tasks, and factory output.',
      focusLabel: 'Operations Admin',
    };
  }
  if (all.has('production_manager') || all.has('management')) {
    return {
      persona: 'manager',
      title: 'Production & Workforce Executive Overview',
      subtitle: 'Output trends, finished product readiness, forecasting, and bottleneck alerts.',
      focusLabel: 'Production Management',
    };
  }
  if (all.has('quality_inspector')) {
    return {
      persona: 'quality_inspector',
      title: 'Quality Inspection & Acceptance Overview',
      subtitle: 'Inspection disposition breakdown, first-pass yield, pending QC, and defect alerts.',
      focusLabel: 'Quality Control',
    };
  }
  if (all.has('department_supervisor') || all.has('supervisor') || all.has('performance_user')) {
    return {
      persona: 'supervisor',
      title: 'Department Floor Supervision Overview',
      subtitle: 'Assigned department output, employee performance rankings, and floor notifications.',
      focusLabel: 'Floor Supervision',
    };
  }
  return {
    persona: 'employee',
    title: 'My Performance & Shift Overview',
    subtitle: 'Your personal productivity, quality acceptance, score standing, and alerts.',
    focusLabel: 'Personal Workspace',
  };
}
