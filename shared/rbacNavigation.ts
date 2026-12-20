/**
 * Single Source of Truth for NEXORA Priority Menu Organization (with independent
 * top-level Operations, Standards, and Performance main menus), Direct-URL Route
 * Authorization, and Role-Based Dashboard Persona Resolution.
 *
 * Strictly browser-safe (zero Node.js or DB imports) so frontend, backend,
 * and unit tests share identical behavior.
 *
 * Security Policy: FAIL-CLOSED / DENY BY DEFAULT.
 * Hierarchy: User -> Role Assignment -> Menu Assignment -> Page Access -> Action Permissions
 */

export interface PriorityMenuSpec {
  id: number;
  menu_key: string;
  label: string;
  description?: string;
  icon: string;
  route: string;
  level?: 1 | 2 | 3;
  section_key:
    | 'main'
    | 'user_org'
    | 'erp_supply_chain'
    | 'system_admin'
    | 'account';
  section_title: string;
  section_order: number;
  display_order: number;
  priority_rank?: number;
  required_any_permissions: string[];
  module_tag: string;
  is_implemented: boolean;
  always_accessible_authenticated?: boolean;
  children?: PriorityMenuSpec[];
}

export interface RawMenuEntity {
  id: number;
  menu_key?: string;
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
  menu_key: string;
  label: string;
  description?: string;
  icon: string;
  route: string;
  level: 1 | 2 | 3;
  is_implemented: boolean;
  module_tag: string;
  section_key: string;
  section_title: string;
  section_order: number;
  priority_rank?: number;
  children?: PrioritizedMenuNode[];
}

export interface FlatRbacMenuCatalogEntry {
  id: number;
  menu_key: string;
  parent_key: string | null;
  section_key: string;
  section_title: string;
  level: 1 | 2 | 3;
  label: string;
  description?: string;
  route: string;
  icon: string;
  display_order: number;
  is_active: boolean;
  is_implemented: boolean;
  module_tag: string;
  required_any_permissions: string[];
  always_accessible_authenticated?: boolean;
}

export const PRIORITY_SECTIONS_META: Record<
  string,
  { title: string; order: number; defaultExpanded: boolean }
> = {
  main: { title: 'Main Navigation', order: 1, defaultExpanded: true },
  user_org: { title: 'User & Organization Management', order: 2, defaultExpanded: true },
  erp_supply_chain: { title: 'Operations & Performance', order: 3, defaultExpanded: true },
  system_admin: { title: 'System Administration', order: 4, defaultExpanded: true },
  account: { title: 'My Account', order: 5, defaultExpanded: false },
};

export const MENU_DESCRIPTIONS: Record<string, string> = {
  dashboard: 'Overview of daily activity, targets, and alerts',
  users_employees: 'Create user accounts, check activation status, and manage profiles',
  departments: 'Organize company departments and department details',
  roles_permissions: 'Create job roles and assign default access templates',
  permissions_catalog: 'Browse all available workspace actions and access controls',
  access_management: 'Manage role matrices, menu access, and individual user permissions',
  ops_workforce: 'Employee setup, daily task assignments, and live activity',
  workforce_registration: 'Register floor employees and link tracking devices',
  workforce_assign_operations: 'Assign daily operations, targets, and shifts to employees',
  workforce_live_performance: 'Monitor real-time output and active workstation progress',
  ops_production: 'Operation list and approved standard completion times',
  production_operations_bom: 'Maintain central operations list and approved standard completion times',
  ops_analytics: 'Performance reviews, forecasts, rewards, and operational reports',
  analytics_employee_performance: 'Monitor production efficiency, compare employee performance and identify improvement opportunities',
  analytics_best_employee_rewards: 'Review recognition awards and top-performing staff',
  analytics_forecasting_bottlenecks: 'Forecast delivery timelines and spot production delays',
  analytics_performance_reports: 'Review employee output summaries across time periods',
  analytics_fair_performance: 'Compare fair standard-time productivity across operations',
  analytics_erp_reports: 'Generate and export operational and management reports',
  ops_inventory: 'Track stock levels, movements, alerts, and reorders',
  inventory_dashboard: 'Summary of stock health and recent inventory activity',
  inventory_items: 'View and maintain stocked materials and parts',
  inventory_categories: 'Group stocked items into clear categories',
  inventory_warehouses: 'View storage locations linked to inventory',
  inventory_operations: 'Record stock receipts, issues, adjustments, and transfers',
  inventory_movements: 'Review full history of stock changes',
  inventory_alerts: 'Monitor low-stock and out-of-stock warnings',
  inventory_reorders: 'Request and track replenishment orders',
  inventory_reports: 'Review stock valuation and usage summaries',
  inventory_import_export: 'Bulk upload or download inventory lists',
  ops_warehouses: 'Manage storage facilities, stock counts, and transfers',
  warehouses_dashboard: 'Overview of warehouse capacity and stock activity',
  warehouses_directory: 'Manage warehouse sites, zones, and contacts',
  warehouses_stock: 'Check item balances stored in each warehouse',
  warehouses_transfers: 'Move stock between storage locations',
  warehouses_stock_verification: 'Record and approve physical stock counts',
  ops_suppliers: 'Manage vendor profiles, requests, and approvals',
  suppliers_directory: 'View and maintain approved supplier records',
  suppliers_purchase_requests: 'Submit and track internal material requests',
  suppliers_approvals: 'Review and approve supplier quotes and onboarding',
  suppliers_conversations: 'View message history with suppliers',
  ops_procurement: 'Manage purchasing orders and incoming deliveries',
  procurement_purchasing: 'Create and track purchase orders',
  procurement_goods_receipt: 'Record and inspect received supplier shipments',
  security_center: 'Monitor sign-in safety, audit records, and account locks',
  settings: 'Configure company details, email, security, and preferences',
  settings_general: 'Update company name, contact details, and core defaults',
  settings_regional: 'Set timezone, date format, and currency preferences',
  settings_email_smtp: 'Configure outgoing mail server for account notifications',
  settings_notifications: 'Choose when alerts and email notices are sent',
  settings_branding: 'Customize workspace title, logo, and tagline',
  settings_preferences: 'Adjust general display and workflow options',
  settings_workforce: 'Configure shifts, targets, and supervisor evaluation weights',
  settings_supplier: 'Adjust supplier portal and procurement defaults',
  settings_security: 'Manage password rules, lockouts, and activation link expiry',
  settings_audit_trail: 'Review recorded user and access changes',
  settings_active_sessions: 'View and end signed-in device sessions',
  settings_database_backups: 'Create, inspect, and manage saved backups',
  my_profile: 'View and update your personal profile details',
  change_password: 'Update your sign-in password',
};

export function getMenuDescription(menuKey?: string): string {
  if (!menuKey) return '';
  return MENU_DESCRIPTIONS[menuKey] || '';
}

/**
 * Canonical NEXORA Menu Hierarchy with independent top-level main menus.
 * Zero duplicate routes or duplicate menu keys.
 */
export const PRIORITY_MENU_SPECS: PriorityMenuSpec[] = [
  // A. Main Navigation
  {
    id: 1,
    menu_key: 'dashboard',
    label: 'Dashboard',
    icon: 'LayoutDashboard',
    route: '/dashboard',
    level: 1,
    section_key: 'main',
    section_title: 'Main Navigation',
    section_order: 1,
    display_order: 1,
    priority_rank: 1,
    required_any_permissions: ['dashboard.view', 'menu.dashboard'],
    module_tag: 'core',
    is_implemented: true,
  },

  // B. User & Organization Management
  {
    id: 3,
    menu_key: 'users_employees',
    label: 'Users & Employees',
    icon: 'Users',
    route: '/users',
    level: 1,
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
    menu_key: 'departments',
    label: 'Departments',
    icon: 'Building2',
    route: '/administration/departments',
    level: 1,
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
    menu_key: 'roles_permissions',
    label: 'Roles & Permissions',
    icon: 'UserCheck',
    route: '/roles',
    level: 1,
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
    menu_key: 'permissions_catalog',
    label: 'Permissions Catalog',
    icon: 'Key',
    route: '/permissions',
    level: 1,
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
    menu_key: 'access_management',
    label: 'Access Management',
    icon: 'Shield',
    route: '/access-management',
    level: 1,
    section_key: 'user_org',
    section_title: 'User & Organization Management',
    section_order: 2,
    display_order: 5,
    priority_rank: 6,
    required_any_permissions: ['permissions.assign', 'roles.manage', 'roles.edit'],
    module_tag: 'module3',
    is_implemented: true,
  },

  // C. Independent Operations, Standards, Performance & Supply Menus (Level 1)
  // 1. Workforce & Operations
  {
    id: 6100,
    menu_key: 'ops_workforce',
    label: 'Workforce & Operations',
    icon: 'Users',
    route: '/workforce/performance/live',
    level: 1,
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Performance',
    section_order: 3,
    display_order: 1,
    priority_rank: 7,
    required_any_permissions: [
      'performance.manage',
      'performance.view',
      'performance.live.view',
      'performance.view_department',
      'performance.view_self',
      'operations.assignments.view',
      'operations.assignments.create',
      'operations.assignments.edit',
      'operations.assignments.manage',
      'operations.manage',
      'menu.workforce',
    ],
    module_tag: 'module5',
    is_implemented: true,
    children: [
      {
        id: 601,
        menu_key: 'workforce_registration',
        label: 'Performance Employee Registration',
        icon: 'UserCheck',
        route: '/workforce/performance/registration',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 1,
        required_any_permissions: ['performance.manage', 'performance.view'],
        module_tag: 'module5',
        is_implemented: true,
      },
      {
        id: 632,
        menu_key: 'workforce_assign_operations',
        label: 'Assign Operations',
        icon: 'ClipboardCheck',
        route: '/workforce/operations-engine/assignments',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 2,
        required_any_permissions: [
          'operations.assignments.view',
          'operations.assignments.create',
          'operations.assignments.edit',
          'operations.assignments.manage',
          'operations.manage',
        ],
        module_tag: 'module5',
        is_implemented: true,
      },
      {
        id: 61,
        menu_key: 'workforce_live_performance',
        label: 'Live Workforce Performance',
        icon: 'Monitor',
        route: '/workforce/performance/live',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 3,
        required_any_permissions: ['performance.live.view', 'performance.view', 'performance.view_department', 'performance.view_self', 'menu.workforce'],
        module_tag: 'module5',
        is_implemented: true,
      },
    ],
  },

  // 2. Operations & Standards
  {
    id: 6200,
    menu_key: 'ops_production',
    label: 'Operations & Standards',
    icon: 'Cog',
    route: '/workforce/operations-engine/operations',
    level: 1,
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Performance',
    section_order: 3,
    display_order: 2,
    priority_rank: 8,
    required_any_permissions: [
      'operations.view',
      'operations.create',
      'operations.edit',
      'operations.manage',
      'operations.standard_time.manage',
      'operations.standard_time.history.view',
      'operations.status.manage',
      'operations.delete',
    ],
    module_tag: 'module5',
    is_implemented: true,
    children: [
      {
        id: 631,
        menu_key: 'production_operations_bom',
        label: 'Operation & Standard Time Management',
        icon: 'Cog',
        route: '/workforce/operations-engine/operations',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 1,
        required_any_permissions: [
          'operations.view',
          'operations.create',
          'operations.edit',
          'operations.manage',
          'operations.standard_time.manage',
          'operations.standard_time.history.view',
          'operations.status.manage',
          'operations.delete',
        ],
        module_tag: 'module5',
        is_implemented: true,
      },
    ],
  },

  // 3. Performance & Analytics
  {
    id: 6300,
    menu_key: 'ops_analytics',
    label: 'Performance & Analytics',
    icon: 'Activity',
    route: '/workforce/operations-engine',
    level: 1,
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Performance',
    section_order: 3,
    display_order: 3,
    priority_rank: 9,
    required_any_permissions: [
      'operations.performance.view',
      'performance.dashboard.view',
      'performance.employees.view',
      'performance.calculations.view',
      'operations.rewards.view',
      'operations.rewards.manage',
      'operations.rewards.approve',
      'operations.forecasts.view',
      'operations.forecasting.view',
      'performance.view',
      'performance.view_department',
      'performance.view_self',
      'reports.employee_performance.view',
      'reports.production.view',
      'reports.forecast.view',
      'menu.reports',
    ],
    module_tag: 'module5',
    is_implemented: true,
    children: [
      {
        id: 67,
        menu_key: 'analytics_employee_performance',
        label: 'Employee Performance',
        icon: 'TrendingUp',
        route: '/workforce/performance/dashboard',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 1,
        required_any_permissions: [
          'performance.dashboard.view',
          'dashboard.employee_performance.view',
          'operations.performance.view',
          'performance.calculations.view',
          'performance.employees.view',
          'performance.view',
          'performance.view_department',
          'performance.view_self',
          'reports.employee_performance.view',
        ],
        module_tag: 'module5',
        is_implemented: true,
      },
      {
        id: 63,
        menu_key: 'analytics_fair_performance',
        label: 'Fair Performance & Reports',
        icon: 'Activity',
        route: '/workforce/operations-engine',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 2,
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
        menu_key: 'analytics_best_employee_rewards',
        label: 'Best Employee & Rewards',
        icon: 'Trophy',
        route: '/workforce/operations-engine/rewards',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 3,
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
        menu_key: 'analytics_forecasting_bottlenecks',
        label: 'Forecasting & Bottlenecks',
        icon: 'TrendingUp',
        route: '/workforce/operations-engine/forecasting',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 4,
        required_any_permissions: [
          'operations.forecasts.view',
          'operations.forecasting.view',
          'dashboard.production_forecast.view',
          'reports.forecast.view',
        ],
        module_tag: 'module5',
        is_implemented: true,
      },
      {
        id: 62,
        menu_key: 'analytics_performance_reports',
        label: 'Performance Reports',
        icon: 'BarChart2',
        route: '/workforce/performance/reports',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 5,
        required_any_permissions: [
          'performance.reports.view',
          'performance.reports.generate',
          'performance.report_history.view',
          'performance.view',
          'reports.employee_performance.view',
          'menu.workforce',
        ],
        module_tag: 'module5',
        is_implemented: true,
      },
      {
        id: 11,
        menu_key: 'analytics_erp_reports',
        label: 'ERP Reporting & Analytics',
        icon: 'PieChart',
        route: '/reports',
        level: 2,
        section_key: 'erp_supply_chain',
        section_title: 'Operations & Performance',
        section_order: 3,
        display_order: 6,
        required_any_permissions: ['menu.reports', 'reports.production.view', 'reports.employee_performance.view'],
        module_tag: 'module10',
        is_implemented: true,
      },
    ],
  },

  // 4. Inventory Management
  {
    id: 7,
    menu_key: 'ops_inventory',
    label: 'Inventory Management',
    icon: 'Package',
    route: '/inventory',
    level: 1,
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Performance',
    section_order: 3,
    display_order: 4,
    priority_rank: 10,
    required_any_permissions: ['inventory.view', 'menu.inventory'],
    module_tag: 'module6',
    is_implemented: true,
    children: [
      { id: 71, menu_key: 'inventory_dashboard', label: 'Inventory Dashboard', icon: 'LayoutDashboard', route: '/inventory/dashboard', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 1, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 72, menu_key: 'inventory_items', label: 'Items / Products', icon: 'Package', route: '/inventory/items', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 2, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 73, menu_key: 'inventory_categories', label: 'Categories & Units', icon: 'FolderTree', route: '/inventory/categories', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 3, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 74, menu_key: 'inventory_warehouses', label: 'Warehouses / Locations', icon: 'Building2', route: '/inventory/warehouses', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 4, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 75, menu_key: 'inventory_operations', label: 'Stock Operations', icon: 'ArrowLeftRight', route: '/inventory/operations', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 5, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 76, menu_key: 'inventory_movements', label: 'Stock Movements', icon: 'TrendingUp', route: '/inventory/movements', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 6, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 77, menu_key: 'inventory_alerts', label: 'Low Stock Alerts', icon: 'AlertTriangle', route: '/inventory/alerts', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 7, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 80, menu_key: 'inventory_reorders', label: 'Reorders & Negotiations', icon: 'ShoppingCart', route: '/inventory/reorders', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 8, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 78, menu_key: 'inventory_reports', label: 'Reports & Valuation', icon: 'PieChart', route: '/inventory/reports', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 9, required_any_permissions: ['inventory.reports.view', 'inventory.view'], module_tag: 'module6', is_implemented: true },
      { id: 79, menu_key: 'inventory_import_export', label: 'Import / Export', icon: 'FileSpreadsheet', route: '/inventory/import-export', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 10, required_any_permissions: ['inventory.view'], module_tag: 'module6', is_implemented: true },
    ],
  },

  // 5. Supplier Management
  {
    id: 8,
    menu_key: 'ops_suppliers',
    label: 'Supplier Management',
    icon: 'Truck',
    route: '/suppliers/directory',
    level: 1,
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Performance',
    section_order: 3,
    display_order: 5,
    priority_rank: 11,
    required_any_permissions: ['suppliers.view', 'menu.suppliers', 'purchasing.view', 'menu.purchasing'],
    module_tag: 'module7',
    is_implemented: true,
    children: [
      { id: 81, menu_key: 'suppliers_directory', label: 'Supplier Directory', icon: 'Building2', route: '/suppliers/directory', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 1, required_any_permissions: ['suppliers.view'], module_tag: 'module7', is_implemented: true },
      { id: 82, menu_key: 'suppliers_purchase_requests', label: 'Purchase Requests', icon: 'ShoppingCart', route: '/suppliers/purchase-requests', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 2, required_any_permissions: ['purchasing.view', 'menu.purchasing'], module_tag: 'module7', is_implemented: true },
      { id: 83, menu_key: 'suppliers_approvals', label: 'Supplier Approvals', icon: 'CheckSquare', route: '/suppliers/approvals', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 3, required_any_permissions: ['suppliers.view'], module_tag: 'module7', is_implemented: true },
      { id: 84, menu_key: 'suppliers_conversations', label: 'Email Conversations', icon: 'MessageSquare', route: '/suppliers/conversations', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 4, required_any_permissions: ['suppliers.view'], module_tag: 'module7', is_implemented: true },
    ],
  },

  // 6. Warehouse Management
  {
    id: 90,
    menu_key: 'ops_warehouses',
    label: 'Warehouse Management',
    icon: 'Warehouse',
    route: '/warehouses/dashboard',
    level: 1,
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Performance',
    section_order: 3,
    display_order: 6,
    priority_rank: 12,
    required_any_permissions: ['warehouses.view', 'inventory.view'],
    module_tag: 'module8',
    is_implemented: true,
    children: [
      { id: 91, menu_key: 'warehouses_dashboard', label: 'Warehouse Dashboard', icon: 'LayoutDashboard', route: '/warehouses/dashboard', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 1, required_any_permissions: ['warehouses.view', 'inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 92, menu_key: 'warehouses_directory', label: 'Warehouse Directory', icon: 'Building2', route: '/warehouses/directory', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 2, required_any_permissions: ['warehouses.view', 'inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 93, menu_key: 'warehouses_stock', label: 'Warehouse Stock', icon: 'Package', route: '/warehouses/stock', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 3, required_any_permissions: ['warehouses.view', 'inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 94, menu_key: 'warehouses_transfers', label: 'Transfers', icon: 'ArrowLeftRight', route: '/warehouses/transfers', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 4, required_any_permissions: ['warehouses.transfer', 'warehouses.view', 'inventory.transfer', 'inventory.view'], module_tag: 'module8', is_implemented: true },
      { id: 95, menu_key: 'warehouses_stock_verification', label: 'Stock Verification', icon: 'ClipboardCheck', route: '/warehouses/stock-verification', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 5, required_any_permissions: ['warehouses.verify', 'warehouses.view', 'inventory.adjust', 'inventory.view'], module_tag: 'module8', is_implemented: true },
    ],
  },

  // 7. Procurement & Receiving
  {
    id: 6400,
    menu_key: 'ops_procurement',
    label: 'Procurement & Receiving',
    icon: 'ShoppingCart',
    route: '/purchasing',
    level: 1,
    section_key: 'erp_supply_chain',
    section_title: 'Operations & Performance',
    section_order: 3,
    display_order: 7,
    priority_rank: 13,
    required_any_permissions: ['purchasing.view', 'menu.purchasing', 'goods_receipt.view', 'menu.goods_receipt'],
    module_tag: 'module8',
    is_implemented: true,
    children: [
      { id: 9, menu_key: 'procurement_purchasing', label: 'Purchase Management', icon: 'ShoppingCart', route: '/purchasing', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 1, required_any_permissions: ['purchasing.view', 'menu.purchasing'], module_tag: 'module8', is_implemented: true },
      { id: 10, menu_key: 'procurement_goods_receipt', label: 'Goods Receiving', icon: 'ClipboardCheck', route: '/goods-receipt', level: 2, section_key: 'erp_supply_chain', section_title: 'Operations & Performance', section_order: 3, display_order: 2, required_any_permissions: ['goods_receipt.view', 'menu.goods_receipt'], module_tag: 'module9', is_implemented: true },
    ],
  },

  // D. System Administration
  {
    id: 12,
    menu_key: 'settings',
    label: 'Settings',
    icon: 'Settings',
    route: '/settings/general',
    level: 1,
    section_key: 'system_admin',
    section_title: 'System Administration',
    section_order: 4,
    display_order: 1,
    priority_rank: 15,
    required_any_permissions: ['settings.view', 'settings.general.view', 'settings.regional.view', 'settings.email.view', 'settings.notifications.view', 'settings.branding.view', 'settings.preferences.view', 'settings.workforce.view', 'settings.supplier.view', 'settings.security.view', 'settings.audit.view', 'settings.sessions.view', 'settings.backups.view'],
    module_tag: 'core',
    is_implemented: true,
    children: [
      { id: 13, menu_key: 'settings_general', label: 'General Settings', icon: 'SlidersHorizontal', route: '/settings/general', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 1, required_any_permissions: ['settings.general.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 121, menu_key: 'settings_regional', label: 'Regional Settings', icon: 'Globe', route: '/settings/regional', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 2, required_any_permissions: ['settings.regional.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 122, menu_key: 'settings_email_smtp', label: 'Email & SMTP Settings', icon: 'Mail', route: '/settings/email-smtp', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 3, required_any_permissions: ['settings.email.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 124, menu_key: 'settings_notifications', label: 'Notification Settings', icon: 'Bell', route: '/settings/notifications', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 4, required_any_permissions: ['settings.notifications.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 125, menu_key: 'settings_branding', label: 'Branding Settings', icon: 'Sparkles', route: '/settings/branding', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 5, required_any_permissions: ['settings.branding.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 126, menu_key: 'settings_preferences', label: 'Application Preferences', icon: 'Sliders', route: '/settings/application-preferences', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 6, required_any_permissions: ['settings.preferences.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 127, menu_key: 'settings_workforce', label: 'Workforce Settings', icon: 'Briefcase', route: '/settings/workforce', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 7, required_any_permissions: ['settings.workforce.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 128, menu_key: 'settings_supplier', label: 'Supplier Settings', icon: 'Truck', route: '/settings/supplier', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 8, required_any_permissions: ['settings.supplier.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 123, menu_key: 'settings_security', label: 'Security Settings', icon: 'KeyRound', route: '/settings/security', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 9, required_any_permissions: ['settings.security.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 14, menu_key: 'settings_audit_trail', label: 'Audit Trail', icon: 'ShieldCheck', route: '/settings/audit-trail', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 10, required_any_permissions: ['settings.audit.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 15, menu_key: 'settings_active_sessions', label: 'Active Sessions', icon: 'Smartphone', route: '/settings/active-sessions', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 11, required_any_permissions: ['settings.sessions.view', 'settings.view'], module_tag: 'core', is_implemented: true },
      { id: 16, menu_key: 'settings_database_backups', label: 'Database Backups', icon: 'Database', route: '/settings/database-backups', level: 2, section_key: 'system_admin', section_title: 'System Administration', section_order: 4, display_order: 12, required_any_permissions: ['settings.backups.view', 'settings.view'], module_tag: 'core', is_implemented: true },
    ],
  },
  {
    id: 129,
    menu_key: 'security_center',
    label: 'Security & Audit Logs',
    icon: 'ShieldAlert',
    route: '/security-center',
    level: 1,
    section_key: 'system_admin',
    section_title: 'System Administration',
    section_order: 4,
    display_order: 2,
    priority_rank: 16,
    required_any_permissions: ['security.view', 'security.manage', 'settings.security.view', 'settings.audit.view', 'settings.view'],
    module_tag: 'core',
    is_implemented: true,
  },

  // E. My Account (Accessible to every authenticated active user, including unassigned users)
  {
    id: 17,
    menu_key: 'my_profile',
    label: 'My Profile',
    icon: 'User',
    route: '/profile',
    level: 1,
    section_key: 'account',
    section_title: 'My Account',
    section_order: 5,
    display_order: 1,
    required_any_permissions: ['profile.view', 'menu.profile'],
    always_accessible_authenticated: true,
    module_tag: 'core',
    is_implemented: true,
  },
  {
    id: 18,
    menu_key: 'change_password',
    label: 'Change Password',
    icon: 'KeyRound',
    route: '/change-password',
    level: 1,
    section_key: 'account',
    section_title: 'My Account',
    section_order: 5,
    display_order: 2,
    required_any_permissions: ['security.password.change', 'profile.password', 'menu.change_password'],
    always_accessible_authenticated: true,
    module_tag: 'core',
    is_implemented: true,
  },
];

function checkAnyPerm(perms: string[], candidates: string[], isSuperAdmin: boolean): boolean {
  if (isSuperAdmin || perms.includes('*')) return true;
  if (!candidates || candidates.length === 0) return false;
  return candidates.some((code) => {
    if (perms.includes(code)) return true;
    if (code.startsWith('settings.') && code.endsWith('.view') && perms.includes('settings.view')) {
      return true;
    }
    if (code.endsWith('.edit') && perms.includes(code.replace('.edit', '.update'))) return true;
    if (code.endsWith('.update') && perms.includes(code.replace('.update', '.edit'))) return true;
    return false;
  });
}

function isMenuAssignedForSpec(
  spec: PriorityMenuSpec,
  assignedMenusSet: Set<string> | null,
  isSuperAdmin: boolean
): boolean {
  if (isSuperAdmin) return true;
  if (spec.always_accessible_authenticated) return true;
  if (!assignedMenusSet) return true;
  return assignedMenusSet.has(spec.menu_key);
}

/**
 * Recursively filters a PriorityMenuSpec tree (1, 2, or 3 levels deep)
 * enforcing:
 *  - Active role requirement (unassigned users only receive My Account)
 *  - Menu assignment (`role_menus` via `assignedMenuKeys`) when provided
 *  - Page View permission requirement (`permissions`)
 *  - Zero duplicate routes
 */
export function buildPrioritizedNavigationTree(
  storedMenus: RawMenuEntity[],
  permissions: string[],
  isSuperAdmin: boolean,
  options?: {
    assignedMenuKeys?: string[] | null;
    hasActiveRole?: boolean;
  }
): PrioritizedMenuNode[] {
  const hasActiveRole = options?.hasActiveRole ?? (isSuperAdmin || permissions.length > 0);
  const assignedMenusSet =
    options?.assignedMenuKeys !== undefined && options?.assignedMenuKeys !== null
      ? new Set(options.assignedMenuKeys.map((k) => String(k).trim()).filter(Boolean))
      : null;

  const storedById = new Map<number, RawMenuEntity>();
  const storedByKey = new Map<string, RawMenuEntity>();
  for (const m of storedMenus || []) {
    storedById.set(m.id, m);
    if (m.menu_key) storedByKey.set(m.menu_key, m);
  }

  const seenLeafRoutes = new Set<string>();

  const buildNode = (spec: PriorityMenuSpec, level: 1 | 2 | 3): PrioritizedMenuNode | null => {
    // Unassigned users or users whose roles are disabled ONLY see My Account items
    if (!isSuperAdmin && !hasActiveRole && !spec.always_accessible_authenticated) {
      return null;
    }

    const stored = storedByKey.get(spec.menu_key) || storedById.get(spec.id);
    if (stored && !stored.is_active) return null;

    if (spec.children && spec.children.length > 0) {
      const childLevel: 1 | 2 | 3 = level === 1 ? 2 : 3;
      const builtChildren: PrioritizedMenuNode[] = [];
      for (const childSpec of spec.children) {
        const node = buildNode(childSpec, childLevel);
        if (node) builtChildren.push(node);
      }
      if (builtChildren.length === 0) return null;

      return {
        id: spec.id,
        menu_key: spec.menu_key,
        label: spec.label,
        description: spec.description || getMenuDescription(spec.menu_key),
        icon: spec.icon,
        route: spec.route,
        level: spec.level || level,
        is_implemented: spec.is_implemented,
        module_tag: spec.module_tag,
        section_key: spec.section_key,
        section_title: spec.section_title,
        section_order: spec.section_order,
        priority_rank: spec.priority_rank,
        children: builtChildren,
      };
    }

    // Leaf menu item
    if (!spec.always_accessible_authenticated) {
      if (!isMenuAssignedForSpec(spec, assignedMenusSet, isSuperAdmin)) {
        return null;
      }
      const candidates =
        spec.required_any_permissions.length > 0
          ? spec.required_any_permissions
          : stored?.required_permission
          ? [stored.required_permission]
          : [];
      if (!checkAnyPerm(permissions, candidates, isSuperAdmin)) {
        return null;
      }
    }

    if (seenLeafRoutes.has(spec.route)) return null;
    seenLeafRoutes.add(spec.route);

    return {
      id: spec.id,
      menu_key: spec.menu_key,
      label: spec.label,
      description: spec.description || getMenuDescription(spec.menu_key),
      icon: spec.icon,
      route: spec.route,
      level: spec.level || level,
      is_implemented: spec.is_implemented,
      module_tag: spec.module_tag,
      section_key: spec.section_key,
      section_title: spec.section_title,
      section_order: spec.section_order,
      priority_rank: spec.priority_rank,
    };
  };

  const result: PrioritizedMenuNode[] = [];
  for (const spec of PRIORITY_MENU_SPECS) {
    const built = buildNode(spec, 1);
    if (built) result.push(built);
  }
  return result;
}

/**
 * Flattened menu catalog with parent_key and level (1..3) for PostgreSQL `rbac_menus`
 * sync and the Role Management menu tree selector.
 */
export function getAllMenuCatalogEntries(): FlatRbacMenuCatalogEntry[] {
  const flat: FlatRbacMenuCatalogEntry[] = [];
  const walk = (spec: PriorityMenuSpec, parentKey: string | null, level: 1 | 2 | 3) => {
    flat.push({
      id: spec.id,
      menu_key: spec.menu_key,
      parent_key: parentKey,
      section_key: spec.section_key,
      section_title: spec.section_title,
      level: spec.level || level,
      label: spec.label,
      description: spec.description || getMenuDescription(spec.menu_key),
      route: spec.route,
      icon: spec.icon,
      display_order: spec.display_order,
      is_active: true,
      is_implemented: spec.is_implemented,
      module_tag: spec.module_tag,
      required_any_permissions: spec.required_any_permissions,
      always_accessible_authenticated: spec.always_accessible_authenticated,
    });
    if (spec.children) {
      const nextLevel: 1 | 2 | 3 = level === 1 ? 2 : 3;
      for (const child of spec.children) {
        walk(child, spec.menu_key, nextLevel);
      }
    }
  };
  for (const spec of PRIORITY_MENU_SPECS) {
    walk(spec, null, 1);
  }
  return flat;
}

/**
 * Returns flattened active navigation catalog aligned with priority ordering
 * (backward-compatible helper).
 */
export function buildFlattenedMenuCatalog(): RawMenuEntity[] {
  const flat: RawMenuEntity[] = [];
  const walk = (spec: PriorityMenuSpec, parentId: number | null) => {
    flat.push({
      id: spec.id,
      menu_key: spec.menu_key,
      label: spec.label,
      icon: spec.icon,
      route: spec.route,
      parent_id: parentId,
      display_order: spec.priority_rank ?? spec.display_order + spec.section_order * 100,
      is_active: true,
      required_permission: spec.required_any_permissions[0] || 'dashboard.view',
      module_tag: spec.module_tag,
      is_implemented: spec.is_implemented,
    });
    if (spec.children) {
      for (const child of spec.children) {
        walk(child, spec.id);
      }
    }
  };
  for (const spec of PRIORITY_MENU_SPECS) {
    walk(spec, null);
  }
  return flat;
}

export function normalizeAppRoute(rawRoute: string): string {
  const [rawPath, rawSearch] = (rawRoute || '/dashboard').split('?');
  let route = rawPath.replace(/\/+$/, '') || '/';
  if (route === '/operations-performance' || route === '/operations-engine') {
    route = '/workforce/operations-engine';
  }
  if (route === '/workforce/operations-engine' && rawSearch) {
    const tab = new URLSearchParams(rawSearch).get('tab');
    if (tab === 'assignments') route = '/workforce/operations-engine/assignments';
    else if (tab === 'forecasting') route = '/workforce/operations-engine/forecasting';
    else if (tab === 'rewards') route = '/workforce/operations-engine/rewards';
    else if (tab === 'operations') route = '/workforce/operations-engine/operations';
  }
  return route;
}

interface RouteAuthRule {
  menu_key: string;
  permissions: string[];
  always_authenticated?: boolean;
}

function resolveRouteAuthRule(rawRoute: string): RouteAuthRule | null {
  const route = normalizeAppRoute(rawRoute);

  // My Account exception (available to any authenticated active user)
  if (route === '/profile') {
    return { menu_key: 'my_profile', permissions: ['profile.view', 'menu.profile'], always_authenticated: true };
  }
  if (route === '/change-password') {
    return { menu_key: 'change_password', permissions: ['security.password.change', 'profile.password', 'menu.change_password'], always_authenticated: true };
  }

  // Dashboard
  if (route === '/' || route === '/dashboard') {
    return { menu_key: 'dashboard', permissions: ['dashboard.view', 'menu.dashboard'] };
  }

  // User & Organization Management
  if (route === '/users' || route === '/administration/users' || route === '/admin/users' || route === '/admin') {
    return { menu_key: 'users_employees', permissions: ['users.view', 'users.manage'] };
  }
  if (
    route === '/departments' ||
    route === '/administration/departments' ||
    route === '/admin/departments' ||
    route === '/workforce/performance/departments'
  ) {
    return { menu_key: 'departments', permissions: ['departments.view', 'departments.manage'] };
  }
  if (route === '/roles' || route === '/administration/roles' || route === '/admin/roles') {
    return { menu_key: 'roles_permissions', permissions: ['roles.view', 'roles.manage'] };
  }
  if (route === '/permissions' || route === '/administration/permissions' || route === '/admin/permissions') {
    return { menu_key: 'permissions_catalog', permissions: ['permissions.view', 'roles.manage'] };
  }
  if (route === '/access-management' || route === '/administration/access') {
    return { menu_key: 'access_management', permissions: ['permissions.assign', 'roles.manage', 'roles.edit'] };
  }

  // Operations & Performance -> Workforce & Operations
  if (
    route === '/workforce/performance/registration' ||
    route.startsWith('/workforce/performance/registration/') ||
    route === '/workforce/performance/roster' ||
    route === '/workforce/performance/employees'
  ) {
    return { menu_key: 'workforce_registration', permissions: ['performance.manage', 'performance.view'] };
  }
  if (route.startsWith('/workforce/operations-engine/assignments')) {
    return {
      menu_key: 'workforce_assign_operations',
      permissions: ['operations.assignments.view', 'operations.assignments.create', 'operations.assignments.edit', 'operations.assignments.manage', 'operations.manage'],
    };
  }
  if (
    route === '/workforce/performance/live' ||
    route.startsWith('/workforce/performance/live/') ||
    route === '/workforce/live' ||
    route === '/workforce/performance' ||
    route === '/workforce' ||
    route === '/workforce/fullscreen'
  ) {
    return {
      menu_key: 'workforce_live_performance',
      permissions: ['performance.live.view', 'performance.view', 'performance.view_department', 'performance.view_self', 'menu.workforce'],
    };
  }

  // Explicitly block removed modules so they never fall through to parent prefix rules
  if (
    route.startsWith('/workforce/operations-engine/quality') ||
    route.startsWith('/workforce/operations-engine/readiness') ||
    route.startsWith('/production') ||
    route.startsWith('/products')
  ) {
    return null;
  }

  // Operations & Performance -> Operations & Standards
  if (route.startsWith('/workforce/operations-engine/operations')) {
    return { menu_key: 'production_operations_bom', permissions: ['operations.view', 'operations.manage', 'operations.standard_time.manage'] };
  }

  // Operations & Performance -> Performance & Analytics
  if (route.startsWith('/workforce/operations-engine/rewards')) {
    return {
      menu_key: 'analytics_best_employee_rewards',
      permissions: ['operations.rewards.view', 'operations.rewards.manage', 'operations.rewards.approve', 'dashboard.rewards.view'],
    };
  }
  if (route.startsWith('/workforce/operations-engine/forecasting')) {
    return {
      menu_key: 'analytics_forecasting_bottlenecks',
      permissions: ['operations.forecasts.view', 'operations.forecasting.view', 'dashboard.production_forecast.view', 'reports.forecast.view'],
    };
  }
  if (
    route === '/workforce/performance/reports' ||
    route.startsWith('/workforce/performance/reports/') ||
    route === '/workforce/reports'
  ) {
    return {
      menu_key: 'analytics_performance_reports',
      permissions: [
        'performance.reports.view',
        'performance.reports.generate',
        'performance.report_history.view',
        'performance.view',
        'operations.performance.view',
        'reports.employee_performance.view',
        'dashboard.employee_performance.view',
      ],
    };
  }
  if (
    route === '/workforce/performance/dashboard' ||
    route.startsWith('/workforce/performance/dashboard/') ||
    route === '/workforce/performance/employee-dashboard' ||
    route === '/workforce/operations-engine/employee-performance'
  ) {
    return {
      menu_key: 'analytics_employee_performance',
      permissions: [
        'performance.dashboard.view',
        'dashboard.employee_performance.view',
        'operations.performance.view',
        'performance.calculations.view',
        'performance.employees.view',
        'performance.view',
        'performance.view_department',
        'performance.view_self',
        'reports.employee_performance.view',
      ],
    };
  }
  if (route.startsWith('/workforce/operations-engine')) {
    return {
      menu_key: 'analytics_fair_performance',
      permissions: ['operations.performance.view', 'performance.view', 'reports.employee_performance.view', 'dashboard.employee_performance.view'],
    };
  }
  if (route.startsWith('/reports')) {
    return {
      menu_key: 'analytics_erp_reports',
      permissions: ['menu.reports', 'reports.production.view', 'reports.employee_performance.view', 'reports.quality.view', 'reports.forecast.view'],
    };
  }

  // Operations & Performance -> Inventory Management
  if (route === '/inventory' || route === '/inventory/dashboard') {
    return { menu_key: 'inventory_dashboard', permissions: ['inventory.view', 'inventory.manage', 'menu.inventory'] };
  }
  if (route.startsWith('/inventory/items')) {
    return { menu_key: 'inventory_items', permissions: ['inventory.view', 'inventory.manage'] };
  }
  if (route.startsWith('/inventory/categories')) {
    return { menu_key: 'inventory_categories', permissions: ['inventory.view', 'inventory.manage'] };
  }
  if (route.startsWith('/inventory/warehouses')) {
    return { menu_key: 'inventory_warehouses', permissions: ['inventory.view', 'inventory.manage'] };
  }
  if (route.startsWith('/inventory/operations')) {
    return { menu_key: 'inventory_operations', permissions: ['inventory.view', 'inventory.receive', 'inventory.issue', 'inventory.adjust'] };
  }
  if (route.startsWith('/inventory/movements')) {
    return { menu_key: 'inventory_movements', permissions: ['inventory.view', 'inventory.reports.view'] };
  }
  if (route.startsWith('/inventory/alerts')) {
    return { menu_key: 'inventory_alerts', permissions: ['inventory.view'] };
  }
  if (route.startsWith('/inventory/reorders')) {
    return { menu_key: 'inventory_reorders', permissions: ['inventory.view', 'inventory.reorder'] };
  }
  if (route.startsWith('/inventory/reports')) {
    return { menu_key: 'inventory_reports', permissions: ['inventory.reports.view', 'inventory.view'] };
  }
  if (route.startsWith('/inventory/import-export')) {
    return { menu_key: 'inventory_import_export', permissions: ['inventory.view', 'inventory.import', 'inventory.export'] };
  }
  if (route.startsWith('/inventory')) {
    return { menu_key: 'inventory_dashboard', permissions: ['inventory.view', 'inventory.manage', 'menu.inventory'] };
  }

  // Operations & Performance -> Warehouse Management
  if (route === '/warehouses' || route.startsWith('/warehouses/dashboard')) {
    return { menu_key: 'warehouses_dashboard', permissions: ['warehouses.view', 'inventory.view', 'inventory.manage'] };
  }
  if (route.startsWith('/warehouses/directory')) {
    return { menu_key: 'warehouses_directory', permissions: ['warehouses.view', 'inventory.view', 'inventory.manage'] };
  }
  if (route.startsWith('/warehouses/stock-verification')) {
    return { menu_key: 'warehouses_stock_verification', permissions: ['warehouses.verify', 'warehouses.view', 'inventory.adjust', 'inventory.view'] };
  }
  if (route.startsWith('/warehouses/stock')) {
    return { menu_key: 'warehouses_stock', permissions: ['warehouses.view', 'inventory.view'] };
  }
  if (route.startsWith('/warehouses/transfers')) {
    return { menu_key: 'warehouses_transfers', permissions: ['warehouses.transfer', 'warehouses.view', 'inventory.transfer', 'inventory.view'] };
  }
  if (route.startsWith('/warehouses')) {
    return { menu_key: 'warehouses_dashboard', permissions: ['warehouses.view', 'inventory.view', 'inventory.manage'] };
  }

  // Operations & Performance -> Supplier Management
  if (route.startsWith('/suppliers/purchase-requests')) {
    return { menu_key: 'suppliers_purchase_requests', permissions: ['purchasing.view', 'menu.purchasing'] };
  }
  if (route.startsWith('/suppliers/approvals')) {
    return { menu_key: 'suppliers_approvals', permissions: ['suppliers.view', 'suppliers.manage'] };
  }
  if (route.startsWith('/suppliers/conversations')) {
    return { menu_key: 'suppliers_conversations', permissions: ['suppliers.view', 'suppliers.manage'] };
  }
  if (route.startsWith('/suppliers')) {
    return { menu_key: 'suppliers_directory', permissions: ['suppliers.view', 'suppliers.manage', 'menu.suppliers'] };
  }

  // Operations & Performance -> Procurement & Receiving
  if (route.startsWith('/purchasing')) {
    return { menu_key: 'procurement_purchasing', permissions: ['purchasing.view', 'menu.purchasing'] };
  }
  if (route.startsWith('/goods-receipt')) {
    return { menu_key: 'procurement_goods_receipt', permissions: ['goods_receipt.view', 'menu.goods_receipt', 'inventory.receive'] };
  }

  // System Administration
  if (route === '/settings' || route === '/settings/overview' || route === '/settings/general' || route === '/admin/settings') {
    return { menu_key: 'settings_general', permissions: ['settings.general.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/regional')) {
    return { menu_key: 'settings_regional', permissions: ['settings.regional.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/email')) {
    return { menu_key: 'settings_email_smtp', permissions: ['settings.email.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/notifications')) {
    return { menu_key: 'settings_notifications', permissions: ['settings.notifications.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/branding')) {
    return { menu_key: 'settings_branding', permissions: ['settings.branding.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/application-preferences')) {
    return { menu_key: 'settings_preferences', permissions: ['settings.preferences.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/workforce')) {
    return { menu_key: 'settings_workforce', permissions: ['settings.workforce.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/supplier')) {
    return { menu_key: 'settings_supplier', permissions: ['settings.supplier.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/security')) {
    return { menu_key: 'settings_security', permissions: ['settings.security.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/audit-trail')) {
    return { menu_key: 'settings_audit_trail', permissions: ['settings.audit.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/active-sessions') || route.startsWith('/settings/sessions')) {
    return { menu_key: 'settings_active_sessions', permissions: ['settings.sessions.view', 'settings.view'] };
  }
  if (route.startsWith('/settings/database-backups') || route.startsWith('/settings/backups')) {
    return { menu_key: 'settings_database_backups', permissions: ['settings.backups.view', 'settings.view'] };
  }
  if (route.startsWith('/settings')) {
    return { menu_key: 'settings_general', permissions: ['settings.view', 'settings.edit', 'settings.manage'] };
  }
  if (route.startsWith('/security-center') || route === '/admin/security') {
    return { menu_key: 'security_center', permissions: ['security.view', 'security.manage', 'settings.security.view', 'settings.audit.view', 'settings.view'] };
  }

  return null;
}

/**
 * Frontend & test-shared route authorization check so direct URL navigation
 * strictly respects Role Assignment, Menu Assignment, and Page Access.
 * FAIL-CLOSED: Unrecognized or unassigned routes return false.
 */
export function isRouteAuthorizedForPermissions(
  rawRoute: string,
  hasAnyPermission: (codes: string[]) => boolean,
  options?: {
    assignedMenuKeys?: string[] | null;
    hasActiveRole?: boolean;
    isSuperAdmin?: boolean;
  }
): boolean {
  const rule = resolveRouteAuthRule(rawRoute);
  if (!rule) {
    return false;
  }

  // My Account routes are always allowed for authenticated active users
  if (rule.always_authenticated) {
    return true;
  }

  if (options?.isSuperAdmin) {
    return true;
  }

  // Unassigned users (0 active roles) cannot access any protected route
  if (options?.hasActiveRole === false) {
    return false;
  }

  // Enforce menu assignment when provided
  if (options?.assignedMenuKeys !== undefined && options?.assignedMenuKeys !== null) {
    if (!options.assignedMenuKeys.includes(rule.menu_key)) {
      return false;
    }
  }

  return hasAnyPermission(rule.permissions);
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
  const all = new Set([primaryRole, ...roles].map((r) => String(r || '').toLowerCase().trim()).filter(Boolean));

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
  if (all.has('department_supervisor') || all.has('stitching_supervisor') || all.has('supervisor') || all.has('performance_user')) {
    return {
      persona: 'supervisor',
      title: all.has('stitching_supervisor') ? 'Stitching Operations Overview' : 'Department Floor Supervision Overview',
      subtitle: 'Assigned department output, employee performance, quality checks, and floor updates.',
      focusLabel: all.has('stitching_supervisor') ? 'Stitching Supervision' : 'Floor Supervision',
    };
  }
  return {
    persona: 'employee',
    title: 'My Performance & Shift Overview',
    subtitle: 'Your personal productivity, quality acceptance, score standing, and alerts.',
    focusLabel: 'Personal Workspace',
  };
}

/**
 * Returns the plain-language label for a route so Access Denied screens never
 * expose raw internal paths to users.
 */
export function resolveMenuLabelByRoute(rawRoute: string): string {
  const rule = resolveRouteAuthRule(rawRoute);
  if (!rule) return 'Restricted Page';
  const flat = getAllMenuCatalogEntries();
  const match = flat.find((entry) => entry.menu_key === rule.menu_key);
  if (match) return match.label;
  return rule.menu_key
    .split('_')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

/**
 * Finds the first permitted operational landing route from a built navigation tree
 * (excluding My Profile and Change Password), returning null if none exist.
 */
export function findFirstPermittedRoute(nodes: PrioritizedMenuNode[]): string | null {
  for (const node of nodes || []) {
    if (node.children && node.children.length > 0) {
      const childMatch = findFirstPermittedRoute(node.children);
      if (childMatch) return childMatch;
      continue;
    }
    if (node.menu_key === 'my_profile' || node.menu_key === 'change_password') continue;
    if (node.route) return node.route;
  }
  return null;
}
