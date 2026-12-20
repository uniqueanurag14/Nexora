import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { Role, RbacMenuCatalogItem, RbacAuditLogEntry, Department } from '../types';
import { UserAccessManager } from '../components/UserAccessManager';
import { DepartmentSelect } from '../components/DepartmentSelect';
import { RoleTypeSelect } from '../components/RoleTypeSelect';
import { UserReportsToSelect } from '../components/UserReportsToSelect';
import { useConfirm } from '../context/ConfirmDialogContext';
import { getMenuDescription } from '../../shared/rbacNavigation';
import {
  UserCheck,
  Shield,
  Plus,
  RefreshCw,
  Edit2,
  Trash2,
  CheckCircle2,
  XCircle,
  Key,
  X,
  AlertTriangle,
  Save,
  Check,
  Minus,
  Info,
  Layers,
  Lock,
  Settings,
  SlidersHorizontal,
  Globe,
  Mail,
  Bell,
  Sparkles,
  Sliders,
  Briefcase,
  Truck,
  ShieldCheck,
  Smartphone,
  Database,
  RotateCcw,
  FileText,
  CheckSquare,
  Square,
  ChevronRight,
  ChevronDown,
  FolderTree,
  History,
  Package,
  ClipboardList,
  Factory,
  Warehouse,
} from 'lucide-react';

interface SettingsPermDefinition {
  code: string;
  label: string;
  description: string;
  color: 'sky' | 'emerald' | 'amber' | 'rose' | 'purple' | 'indigo';
}

interface SettingsGroupDefinition {
  id: string;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  permissions: SettingsPermDefinition[];
}

const SETTINGS_PERMISSION_GROUPS: SettingsGroupDefinition[] = [
  {
    id: 'general',
    title: 'General Settings',
    description: 'System instance name, organization identity, and primary contact info',
    icon: SlidersHorizontal,
    permissions: [
      { code: 'settings.general.view', label: 'View General Settings', description: 'Read system organization identity and contact profile', color: 'sky' },
      { code: 'settings.general.edit', label: 'Edit General Settings', description: 'Modify application title, company info, and contacts', color: 'amber' },
      { code: 'settings.general.reset', label: 'Reset to Default', description: 'Revert general parameters to system defaults', color: 'purple' },
    ],
  },
  {
    id: 'regional',
    title: 'Regional Settings',
    description: 'Timezone configuration, locale, date/time formatting, and currency',
    icon: Globe,
    permissions: [
      { code: 'settings.regional.view', label: 'View Regional Settings', description: 'Read regional and localization preferences', color: 'sky' },
      { code: 'settings.regional.edit', label: 'Edit Timezones & Formats', description: 'Modify system timezone, date formats, and currency codes', color: 'amber' },
      { code: 'settings.regional.reset', label: 'Reset to Default', description: 'Revert regional options to system defaults', color: 'purple' },
    ],
  },
  {
    id: 'email',
    title: 'Email & SMTP Settings',
    description: 'Mail server host, port, authentication, encryption, and dispatch testing',
    icon: Mail,
    permissions: [
      { code: 'settings.email.view', label: 'View SMTP Configuration', description: 'Inspect outgoing mail server and port settings', color: 'sky' },
      { code: 'settings.email.edit', label: 'Edit Mail Server', description: 'Modify SMTP credentials, ports, and sender addresses', color: 'amber' },
      { code: 'settings.email.test', label: 'Send Test Email', description: 'Trigger real SMTP handshake and test email dispatch', color: 'emerald' },
      { code: 'settings.email.reset', label: 'Reset to Default', description: 'Revert SMTP configuration to initial parameters', color: 'purple' },
    ],
  },
  {
    id: 'notifications',
    title: 'Notification Settings',
    description: 'Email digests, in-app alerts, browser notifications, and webhooks',
    icon: Bell,
    permissions: [
      { code: 'settings.notifications.view', label: 'View Channels', description: 'Read active notification channels and triggers', color: 'sky' },
      { code: 'settings.notifications.edit', label: 'Edit Alert Channels', description: 'Configure email alerts, digest frequency, and webhooks', color: 'amber' },
      { code: 'settings.notifications.reset', label: 'Reset to Default', description: 'Revert notification policies to defaults', color: 'purple' },
    ],
  },
  {
    id: 'branding',
    title: 'Branding Settings',
    description: 'Corporate logos, favicons, primary brand colors, and theme styling',
    icon: Sparkles,
    permissions: [
      { code: 'settings.branding.view', label: 'View Brand Assets', description: 'Inspect current logos and theme color palettes', color: 'sky' },
      { code: 'settings.branding.edit', label: 'Update Logos & Themes', description: 'Upload logos, change accent colors, and custom CSS', color: 'amber' },
      { code: 'settings.branding.reset', label: 'Reset to Default', description: 'Revert visual branding to default Nexora palette', color: 'purple' },
    ],
  },
  {
    id: 'preferences',
    title: 'Application Preferences',
    description: 'Default pagination, grid densities, UI animations, and auto-refresh intervals',
    icon: Sliders,
    permissions: [
      { code: 'settings.preferences.view', label: 'View UI Preferences', description: 'Read system pagination and UI density options', color: 'sky' },
      { code: 'settings.preferences.edit', label: 'Edit Display Defaults', description: 'Update table row limits, animations, and auto-refresh', color: 'amber' },
      { code: 'settings.preferences.reset', label: 'Reset to Default', description: 'Revert interface preferences to system baseline', color: 'purple' },
    ],
  },
  {
    id: 'workforce',
    title: 'Workforce Settings',
    description: 'Shift schedules, break durations, auto-checkout grace periods, and geofences',
    icon: Briefcase,
    permissions: [
      { code: 'settings.workforce.view', label: 'View Workforce Rules', description: 'Inspect shift hours and checkout grace periods', color: 'sky' },
      { code: 'settings.workforce.edit', label: 'Edit Shift Schedules', description: 'Configure standard hours, overtime thresholds, and attendance rules', color: 'amber' },
      { code: 'settings.workforce.reset', label: 'Reset to Default', description: 'Revert workforce settings to company defaults', color: 'purple' },
    ],
  },
  {
    id: 'supplier',
    title: 'Supplier Settings',
    description: 'Vendor evaluation thresholds, lead-time warnings, and purchase approval chains',
    icon: Truck,
    permissions: [
      { code: 'settings.supplier.view', label: 'View Supplier SLAs', description: 'Inspect vendor rating thresholds and lead-time alerts', color: 'sky' },
      { code: 'settings.supplier.edit', label: 'Edit Vendor Rules', description: 'Update approval thresholds and supplier rating matrices', color: 'amber' },
      { code: 'settings.supplier.reset', label: 'Reset to Default', description: 'Revert supplier configurations to defaults', color: 'purple' },
    ],
  },
  {
    id: 'security',
    title: 'Security Settings',
    description: 'Password complexity, account lockout limits, and session idle timeout rules',
    icon: ShieldCheck,
    permissions: [
      { code: 'settings.security.view', label: 'View Security Policies', description: 'Review password policies and lockout limits', color: 'sky' },
      { code: 'settings.security.edit', label: 'Edit Security Rules', description: 'Adjust min password length, lockout thresholds, and timeouts', color: 'amber' },
      { code: 'settings.security.reset', label: 'Reset to Default', description: 'Revert security rules to baseline recommendations', color: 'purple' },
    ],
  },
  {
    id: 'audit',
    title: 'Audit Trail',
    description: 'Tamper-evident logs of administrative actions, logins, and permission changes',
    icon: FileText,
    permissions: [
      { code: 'settings.audit.view', label: 'View Audit Records', description: 'Browse and inspect chronological security events', color: 'sky' },
      { code: 'settings.audit.export', label: 'Export Audit Log', description: 'Download audit trails in CSV format for compliance', color: 'emerald' },
    ],
  },
  {
    id: 'sessions',
    title: 'Active Sessions',
    description: 'Live user login monitoring, token management, and remote session revocation',
    icon: Smartphone,
    permissions: [
      { code: 'settings.sessions.view', label: 'View Active Sessions', description: 'Inspect active browser sessions and IP origins', color: 'sky' },
      { code: 'settings.sessions.terminate_own', label: 'Terminate Own Session', description: 'Revoke caller personal secondary devices', color: 'rose' },
      { code: 'settings.sessions.terminate_all', label: 'Revoke Other Sessions', description: 'Forcibly log out any other user across the organization', color: 'rose' },
    ],
  },
  {
    id: 'backups',
    title: 'Database Backups',
    description: 'Automated database snapshots, manual exports, retention rules, and restore points',
    icon: Database,
    permissions: [
      { code: 'settings.backups.view', label: 'View Backup History', description: 'Inspect backup archives, sizes, and timestamps', color: 'sky' },
      { code: 'settings.backups.create', label: 'Create New Snapshot', description: 'Trigger immediate on-demand database backup', color: 'emerald' },
      { code: 'settings.backups.download', label: 'Download Backup Archive', description: 'Download raw SQL dump archive to local machine', color: 'indigo' },
      { code: 'settings.backups.restore', label: 'Restore from Backup', description: 'Execute transactional rollback to previous snapshot', color: 'rose' },
      { code: 'settings.backups.delete', label: 'Delete Backup Archive', description: 'Permanently remove backup snapshots from disk', color: 'rose' },
    ],
  },
  {
    id: 'reset',
    title: 'Configuration Reset Governance',
    description: 'Controlled reversion of modified settings back to system (.env) defaults',
    icon: RotateCcw,
    permissions: [
      { code: 'settings.reset.item', label: 'Reset Individual Setting', description: 'Clear database override for single key to restore .env value', color: 'purple' },
      { code: 'settings.reset.category', label: 'Reset Entire Category', description: 'Clear all database overrides for a single category', color: 'purple' },
      { code: 'settings.reset.all', label: 'Reset All Settings to Defaults', description: 'Clear all database overrides to restore complete .env defaults', color: 'rose' },
    ],
  },
];

const WORKFORCE_AND_DASHBOARD_PERMISSION_GROUPS: SettingsGroupDefinition[] = [
  {
    id: 'fair_performance_reports',
    title: 'Fair Performance & Reports',
    description: 'Standard-time productivity scoreboard, snapshots, and exportable reports',
    icon: SlidersHorizontal,
    permissions: [
      { code: 'operations.performance.view', label: 'View Fair Performance & Reports', description: 'Open Fair Performance & Reports page and analytics endpoints', color: 'sky' },
      { code: 'reports.employee_performance.view', label: 'Detailed Employee Reports', description: 'Read employee-level fair performance reports', color: 'sky' },
      { code: 'dashboard.employee_performance.view', label: 'Dashboard Performance Leaderboard', description: 'View employee ranking & performance widgets on dashboard', color: 'indigo' },
      { code: 'operations.reports.export', label: 'Export Performance Reports', description: 'Export Excel (.xlsx) and PDF operational reports', color: 'emerald' },
      { code: 'operations.rewards.manage', label: 'Manage Scoring Policy & Snapshots', description: 'Update fair scoring weights and save immutable snapshots', color: 'amber' },
      { code: 'performance.calculations.view', label: 'View Calculation Engine & Cycle Breakdown', description: 'Inspect unit-level standard time earned and productive seconds', color: 'sky' },
      { code: 'performance.operations_breakdown.view', label: 'View Operation-Wise Performance', description: 'Inspect multi-operation efficiency rollups across operations', color: 'sky' },
      { code: 'performance.department_breakdown.view', label: 'View Department Performance Summary', description: 'Inspect aggregated department and team/line efficiency', color: 'indigo' },
      { code: 'performance.flags.view', label: 'View Calculation Flags & Incomplete Work', description: 'Inspect timing anomalies, unapproved pauses, and incomplete records', color: 'amber' },
      { code: 'performance.flags.review', label: 'Review & Approve Pauses / Calculation Flags', description: 'Review calculation anomalies and approve/reject operator pauses', color: 'amber' },
      { code: 'performance.recalculate', label: 'Recalculate Performance Runs', description: 'Execute and store auditable period performance calculation runs', color: 'emerald' },
      { code: 'performance.thresholds.manage', label: 'Configure Minimum Data & Efficiency Categories', description: 'Edit minimum work thresholds, pause exclusion rules, and rating bands', color: 'rose' },
      { code: 'performance.dashboard.view', label: 'View Performance Dashboard', description: 'Open the Employee Performance Dashboard and summary metrics', color: 'sky' },
      { code: 'performance.employees.view', label: 'View Employee Performance Ranking', description: 'View employee rankings, units, and categories within authorized scope', color: 'sky' },
      { code: 'performance.employee_details.view', label: 'View Employee Details', description: 'Open detailed per-employee breakdown by operation and shift', color: 'indigo' },
      { code: 'performance.compare.view', label: 'Compare Employees', description: 'Side-by-side production efficiency comparison between employees', color: 'indigo' },
      { code: 'performance.timing_history.view', label: 'View Timing & Pause History', description: 'Inspect work start, completion, pause/resume intervals, and audit flags', color: 'amber' },
      { code: 'performance.trends.view', label: 'View Performance Trends', description: 'Inspect daily, weekly, monthly, employee, and operation trend charts', color: 'sky' },
      { code: 'performance.incomplete.view', label: 'View Incomplete Records', description: 'Inspect incomplete or excluded work cycle and hardware records', color: 'amber' },
      { code: 'performance.categories.view', label: 'View Performance Categories', description: 'Display rating bands and performance category labels', color: 'indigo' },
      { code: 'performance.reports.generate', label: 'Generate Performance Reports', description: 'Generate employee, operation, department, and shift efficiency reports', color: 'sky' },
      { code: 'performance.reports.print', label: 'Print Performance Reports', description: 'Print formatted performance reports with headers and totals', color: 'emerald' },
      { code: 'performance.export', label: 'Export Performance Reports', description: 'Download authorized reports in Excel (.xlsx), CSV, or PDF format', color: 'emerald' },
      { code: 'performance.calculation_history.view', label: 'View Calculation History', description: 'Inspect historical Phase 4 calculation run logs and snapshots', color: 'indigo' },
      { code: 'performance.report_history.view', label: 'View Report History', description: 'Inspect metadata history of previously generated performance reports', color: 'sky' },
    ],
  },
  {
    id: 'best_employee_rewards',
    title: 'Best Employee & Rewards',
    description: 'Fair candidate ranking, reward rules, nominations, approvals, and payouts',
    icon: ShieldCheck,
    permissions: [
      { code: 'operations.rewards.view', label: 'View Best Employee & Rewards', description: 'Open Best Employee & Rewards page, candidates, and award history', color: 'sky' },
      { code: 'dashboard.rewards.view', label: 'Dashboard Rewards Access', description: 'View personal & executive rewards widgets on dashboard', color: 'indigo' },
      { code: 'operations.rewards.manage', label: 'Nominate & Configure Reward Rules', description: 'Create/edit reward rules and nominate top performers', color: 'amber' },
      { code: 'operations.rewards.approve', label: 'Approve & Disburse Rewards', description: 'Approve, reject, and disburse employee reward payouts', color: 'rose' },
    ],
  },
  {
    id: 'operations_quality_readiness',
    title: 'Quality, Readiness & Operations',
    description: 'Shop-floor operation assignments, QC inspection queues, WIP, and forecasts',
    icon: Briefcase,
    permissions: [
      { code: 'operations.view', label: 'View Operations', description: 'View manufacturing operations, product BOM structures, and schedules', color: 'sky' },
      { code: 'operations.create', label: 'Create Operation', description: 'Register new production operations and initial approved standard times', color: 'emerald' },
      { code: 'operations.edit', label: 'Edit Operation', description: 'Edit operation code, name, department, and description', color: 'amber' },
      { code: 'operations.standard_time.manage', label: 'Update Standard Time', description: 'Approve and publish effective-dated standard time changes', color: 'amber' },
      { code: 'operations.standard_time.history.view', label: 'View Standard Time History', description: 'Inspect historical standard time revisions and audit details', color: 'indigo' },
      { code: 'operations.status.manage', label: 'Activate / Deactivate Operation', description: 'Enable or deactivate operations with active assignment checks', color: 'amber' },
      { code: 'operations.delete', label: 'Delete Operation', description: 'Permanently remove unused operations with zero linked history', color: 'rose' },
      { code: 'operations.manage', label: 'Manage BOM & Shifts (Legacy Ops)', description: 'Configure product BOM stages and shift definitions', color: 'amber' },
      { code: 'operations.shifts.manage', label: 'Manage Manufacturing Shifts', description: 'Create, edit, and assign shift schedules', color: 'emerald' },
      { code: 'operations.assignments.manage', label: 'Assign Operations', description: 'Assign and transfer operators across floor operations', color: 'emerald' },
      { code: 'operations.quality.view', label: 'View Quality Inspection', description: 'Access Quality Inspection queue and defect history', color: 'sky' },
      { code: 'operations.quality.inspect', label: 'Inspect & Record QC', description: 'Submit first-pass QC inspections and rework entries', color: 'emerald' },
      { code: 'operations.quality.approve', label: 'Approve Quality Decisions', description: 'Approve rework clearance and QC dispositions', color: 'amber' },
      { code: 'operations.readiness.view', label: 'View Production Readiness & WIP', description: 'Inspect component WIP and finished product readiness', color: 'sky' },
      { code: 'operations.readiness.manage', label: 'Manage WIP & Assembly', description: 'Record WIP transfers and assembly consumption', color: 'amber' },
      { code: 'operations.forecasts.view', label: 'View Forecasting & Bottlenecks', description: 'Access bottleneck capacity forecasts and staffing recommendations', color: 'indigo' },
    ],
  },
  {
    id: 'workforce_live_tracking',
    title: 'Live Workforce & Self-Service',
    description: 'Live workforce console, roster registration, and scoped self-scorecards',
    icon: Smartphone,
    permissions: [
      { code: 'performance.view', label: 'View All Workforce Performance', description: 'Company-wide live performance monitoring and roster views', color: 'sky' },
      { code: 'performance.view_department', label: 'Department-Scoped Performance', description: 'Restrict performance views to assigned department only', color: 'indigo' },
      { code: 'performance.view_self', label: 'Self-Service Scorecard Only', description: 'Allow viewing personal scorecard without company-wide reports', color: 'purple' },
      { code: 'performance.manage', label: 'Manage Performance Employees', description: 'Register and update performance employees and hardware IDs', color: 'amber' },
      { code: 'performance.hardware_test', label: 'Test Hardware Button', description: 'Trigger simulated hardware button events for floor testing', color: 'emerald' },
      { code: 'performance.simulate', label: 'Simulate Hardware Work Events (Legacy)', description: 'Legacy alias allowing simulated hardware button events', color: 'emerald' },
      { code: 'performance.export', label: 'Export Performance Reports', description: 'Download CSV, Excel, or PDF performance report exports', color: 'indigo' },
    ],
  },
  {
    id: 'dashboard_widgets_visibility',
    title: 'Dashboard Widgets & Notifications',
    description: 'Role-based dashboard KPI cards, charts, alerts, and audit activity panels',
    icon: Globe,
    permissions: [
      { code: 'dashboard.view', label: 'Access Dashboard Home', description: 'View the main role-based dashboard shell', color: 'sky' },
      { code: 'dashboard.employee_summary.view', label: 'Workforce Summary KPIs', description: 'View summary workforce KPI cards on dashboard', color: 'sky' },
      { code: 'dashboard.production_summary.view', label: 'Production Summary KPIs', description: 'View accepted output and pending QC summary KPIs', color: 'emerald' },
      { code: 'dashboard.quality_reports.view', label: 'Quality Overview & Defects', description: 'View dashboard quality breakdown and inspection charts', color: 'emerald' },
      { code: 'dashboard.product_readiness.view', label: 'Readiness & WIP Widget', description: 'View order readiness gauges and WIP status on dashboard', color: 'indigo' },
      { code: 'dashboard.production_forecast.view', label: 'Forecast & Bottleneck Widget', description: 'View estimated output and bottleneck gauges on dashboard', color: 'amber' },
      { code: 'dashboard.notifications.view', label: 'Notifications & Alerts Feed', description: 'View operational alert notifications on dashboard', color: 'purple' },
      { code: 'dashboard.recent_activity.view', label: 'Recent Audit Activity', description: 'View recent security & operational events on dashboard', color: 'purple' },
    ],
  },
];

const ERP_SUPPLY_CHAIN_PERMISSION_GROUPS: SettingsGroupDefinition[] = [
  {
    id: 'warehouses_management',
    title: 'Warehouses & Stock Verification',
    description: 'Warehouse master records, inter-warehouse transfers, and physical stock audits',
    icon: Warehouse,
    permissions: [
      { code: 'warehouses.view', label: 'View Warehouses & Locations', description: 'Open Warehouse Management, stock locations, and transfer logs', color: 'sky' },
      { code: 'warehouses.create', label: 'Create Warehouses', description: 'Register new warehouse facilities and storage zones', color: 'emerald' },
      { code: 'warehouses.edit', label: 'Edit Warehouses', description: 'Update warehouse metadata, capacity, and manager details', color: 'amber' },
      { code: 'warehouses.delete', label: 'Delete Warehouses', description: 'Remove inactive or decommissioned warehouse records', color: 'rose' },
      { code: 'warehouses.transfer', label: 'Transfer Stock', description: 'Create, dispatch, and confirm inter-warehouse stock transfers', color: 'indigo' },
      { code: 'warehouses.verify', label: 'Physical Stock Verification', description: 'Conduct physical audit sessions and reconcile variances', color: 'purple' },
    ],
  },
  {
    id: 'purchasing_pr_po',
    title: 'Purchasing (PR & PO)',
    description: 'Purchase requests, purchase orders, supplier reorders, and approvals',
    icon: ClipboardList,
    permissions: [
      { code: 'purchasing.view', label: 'View PR & Purchase Orders', description: 'Inspect purchase requests, purchase orders, and vendor status', color: 'sky' },
      { code: 'purchasing.create', label: 'Create PR / PO', description: 'Draft purchase requests, purchase orders, and convert PRs to POs', color: 'emerald' },
      { code: 'purchasing.edit', label: 'Edit & Cancel Orders', description: 'Modify draft orders and cancel open purchase orders', color: 'amber' },
      { code: 'purchasing.approve', label: 'Approve / Reject PR & PO', description: 'Authorize or reject submitted purchase requests and orders', color: 'indigo' },
      { code: 'purchasing.delete', label: 'Delete Draft Orders', description: 'Permanently delete draft purchase orders', color: 'rose' },
    ],
  },
  {
    id: 'goods_receipt_grn',
    title: 'Goods Receipt (GRN & QC)',
    description: 'Inbound receiving, quality inspection on delivery, and posting to stock',
    icon: Package,
    permissions: [
      { code: 'goods_receipt.view', label: 'View Goods Receipts (GRN)', description: 'View inbound delivery notes and receiving statuses', color: 'sky' },
      { code: 'goods_receipt.create', label: 'Create Goods Receipt (GRN)', description: 'Record newly arrived supplier shipments against POs', color: 'emerald' },
      { code: 'goods_receipt.qc', label: 'Perform GRN Quality Check', description: 'Record accepted and rejected quantities during inbound QC', color: 'amber' },
      { code: 'goods_receipt.approve', label: 'Post Accepted Stock', description: 'Approve QC-passed receipts and post quantities to inventory', color: 'indigo' },
    ],
  },
  {
    id: 'production_work_orders',
    title: 'Production & Work Orders',
    description: 'Manufacturing work orders, schedules, execution progress, and completion',
    icon: Factory,
    permissions: [
      { code: 'production.view', label: 'View Work Orders & Schedule', description: 'Inspect active production work orders and progress', color: 'sky' },
      { code: 'production.manage', label: 'Manage Work Orders', description: 'Create, start, log progress, and complete work orders', color: 'amber' },
    ],
  },
];

interface RolesManagementPageProps {
  onNavigate?: (route: string) => void;
  focusSection?: 'roles' | 'access-matrix';
}

interface ActionMatrixRow {
  menuId: number;
  label: string;
  moduleTag: string;
  viewPerm: string;
  createPerm?: string | null;
  editPerm?: string | null;
  deletePerm?: string | null;
  disablePerm?: string | null;
}

type ConfigStepTab = 'all' | 'menus' | 'pages' | 'actions' | 'audit';

export const RolesManagementPage: React.FC<RolesManagementPageProps> = ({
  focusSection = 'roles',
}) => {
  const { refreshSession, hasPermission, hasAnyPermission } = useAuth();
  const { confirm } = useConfirm();
  const canCreateRole = hasPermission('roles.create');
  const canEditRole = hasPermission('roles.edit');
  const canDeleteRole = hasPermission('roles.delete');
  const canDisableRole = hasPermission('roles.disable');
  const canEnableRole = hasPermission('roles.enable') || canDisableRole;
  const canAssignPermissions = hasAnyPermission(['permissions.assign', 'roles.edit']);
  const [departmentsList, setDepartmentsList] = useState<Department[]>([]);
  const [roleTypesList, setRoleTypesList] = useState<string[]>([]);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      api.listDepartments().catch(() => ({ success: false, message: '', data: undefined })),
      api.listRoleTypes().catch(() => ({ success: false, message: '', data: undefined })),
    ]).then(([deptRes, rtRes]) => {
      if (!mounted) return;
      if (deptRes.success && Array.isArray(deptRes.data)) setDepartmentsList(deptRes.data);
      if (rtRes.success && Array.isArray(rtRes.data)) setRoleTypesList(rtRes.data);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const [initialUserId, setInitialUserId] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    const val = Number(new URLSearchParams(window.location.search).get('userId'));
    return Number.isFinite(val) && val > 0 ? val : null;
  });
  const [pageMode, setPageMode] = useState<'roles' | 'user-access'>(() => {
    if (typeof window === 'undefined') return 'roles';
    const val = Number(new URLSearchParams(window.location.search).get('userId'));
    return Number.isFinite(val) && val > 0 ? 'user-access' : 'roles';
  });

  const [roles, setRoles] = useState<Role[]>([]);
  const [menuCatalogTree, setMenuCatalogTree] = useState<RbacMenuCatalogItem[]>([]);
  const [menuCatalogFlat, setMenuCatalogFlat] = useState<RbacMenuCatalogItem[]>([]);
  const [expandedMenuKeys, setExpandedMenuKeys] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Selected role for permissions & menu configuration
  const [selectedRoleForMatrix, setSelectedRoleForMatrix] = useState<Role | null>(null);
  const [matrixPermissions, setMatrixPermissions] = useState<Set<string>>(new Set());
  const [matrixMenus, setMatrixMenus] = useState<Set<string>>(new Set());
  const [isSavingMatrix, setIsSavingMatrix] = useState(false);
  const [isSavingMenus, setIsSavingMenus] = useState(false);
  const [activeConfigTab, setActiveConfigTab] = useState<ConfigStepTab>('all');
  const isSuper = selectedRoleForMatrix?.code === 'super_admin';
  const isReadOnly = isSuper || !canAssignPermissions;

  // Audit history
  const [auditLogs, setAuditLogs] = useState<RbacAuditLogEntry[]>([]);
  const [isLoadingAudit, setIsLoadingAudit] = useState(false);
  const [auditScope, setAuditScope] = useState<'selected' | 'all'>('selected');

  // Create Role Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    description: '',
    role_type: '',
    is_active: true,
  });
  const [createMenus, setCreateMenus] = useState<Set<string>>(new Set());
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [isSubmittingRole, setIsSubmittingRole] = useState(false);

  // Edit Role Modal
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [activeRoleForEdit, setActiveRoleForEdit] = useState<Role | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    description: '',
    department: '',
    role_type: '',
    reports_to: '',
    reports_to_user_id: null as number | null,
    work_scope: '',
    is_active: true,
  });
  const [editMenus, setEditMenus] = useState<Set<string>>(new Set());
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  // Delete Role Modal
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [activeRoleForDelete, setActiveRoleForDelete] = useState<Role | null>(null);

  const flatMenuByKey = useMemo(() => {
    const map = new Map<string, RbacMenuCatalogItem>();
    menuCatalogFlat.forEach(item => map.set(item.menu_key, item));
    return map;
  }, [menuCatalogFlat]);

  const treeNodeByKey = useMemo(() => {
    const map = new Map<string, RbacMenuCatalogItem>();
    const walk = (nodes: RbacMenuCatalogItem[]) => {
      nodes.forEach(n => {
        map.set(n.menu_key, n);
        if (n.children && n.children.length > 0) walk(n.children);
      });
    };
    walk(menuCatalogTree);
    return map;
  }, [menuCatalogTree]);

  const allAssignableMenuKeys = useMemo(
    () =>
      menuCatalogFlat
        .filter(item => !item.always_accessible_authenticated)
        .map(item => item.menu_key),
    [menuCatalogFlat]
  );

  const allExpandableMenuKeys = useMemo(() => {
    const keys: string[] = [];
    const walk = (nodes: RbacMenuCatalogItem[]) => {
      nodes.forEach(n => {
        if (n.children && n.children.length > 0) {
          keys.push(n.menu_key);
          walk(n.children);
        }
      });
    };
    walk(menuCatalogTree);
    return keys;
  }, [menuCatalogTree]);

  const groupedMenuSections = useMemo(() => {
    const map = new Map<string, { section_key: string; section_title: string; items: RbacMenuCatalogItem[] }>();
    menuCatalogTree.forEach(node => {
      const key = node.section_key || 'other';
      if (!map.has(key)) {
        map.set(key, {
          section_key: key,
          section_title: node.section_title || key,
          items: [],
        });
      }
      map.get(key)!.items.push(node);
    });
    return Array.from(map.values());
  }, [menuCatalogTree]);

  const getDescendantAssignableKeys = useCallback((node: RbacMenuCatalogItem): string[] => {
    const keys: string[] = [];
    const walk = (children?: RbacMenuCatalogItem[]) => {
      if (!children) return;
      children.forEach(child => {
        if (!child.always_accessible_authenticated) {
          keys.push(child.menu_key);
        }
        walk(child.children);
      });
    };
    walk(node.children);
    return keys;
  }, []);

  const getAncestorKeys = useCallback(
    (menuKey: string): string[] => {
      const ancestors: string[] = [];
      let current = flatMenuByKey.get(menuKey);
      const guard = new Set<string>();
      while (current?.parent_key && !guard.has(current.parent_key)) {
        guard.add(current.parent_key);
        ancestors.push(current.parent_key);
        current = flatMenuByKey.get(current.parent_key);
      }
      return ancestors;
    },
    [flatMenuByKey]
  );

  const getMenuCheckState = useCallback(
    (node: RbacMenuCatalogItem): 'checked' | 'indeterminate' | 'unchecked' => {
      if (isSuper || node.always_accessible_authenticated) return 'checked';
      const descendants = getDescendantAssignableKeys(node);
      if (descendants.length === 0) {
        return matrixMenus.has(node.menu_key) ? 'checked' : 'unchecked';
      }
      const checkedCount = descendants.filter(k => matrixMenus.has(k)).length;
      if (checkedCount === descendants.length) return 'checked';
      if (checkedCount > 0 || matrixMenus.has(node.menu_key)) return 'indeterminate';
      return 'unchecked';
    },
    [isSuper, matrixMenus, getDescendantAssignableKeys]
  );

  const handleToggleMenuNode = useCallback(
    (node: RbacMenuCatalogItem) => {
      if (isReadOnly || node.always_accessible_authenticated) return;
      const state = getMenuCheckState(node);
      const descendants = getDescendantAssignableKeys(node);
      const ancestors = getAncestorKeys(node.menu_key);

      setMatrixMenus(prev => {
        const next = new Set(prev);
        if (state === 'checked') {
          next.delete(node.menu_key);
          descendants.forEach(k => next.delete(k));
          ancestors.forEach(ancKey => {
            const ancNode = treeNodeByKey.get(ancKey);
            if (!ancNode) return;
            const ancDesc = getDescendantAssignableKeys(ancNode);
            if (ancDesc.length > 0 && ancDesc.every(k => !next.has(k))) {
              next.delete(ancKey);
            }
          });
        } else {
          next.add(node.menu_key);
          descendants.forEach(k => next.add(k));
          ancestors.forEach(ancKey => {
            const ancMeta = flatMenuByKey.get(ancKey);
            if (!ancMeta?.always_accessible_authenticated) {
              next.add(ancKey);
            }
          });
        }
        return next;
      });
    },
    [isReadOnly, getMenuCheckState, getDescendantAssignableKeys, getAncestorKeys, treeNodeByKey, flatMenuByKey]
  );

  const fetchAuditHistory = useCallback(async (roleCode?: string) => {
    setIsLoadingAudit(true);
    try {
      const res = await api.getRbacAuditHistory(roleCode);
      if (res.success && res.data) {
        setAuditLogs(res.data);
      } else {
        setAuditLogs([]);
      }
    } catch {
      setAuditLogs([]);
    } finally {
      setIsLoadingAudit(false);
    }
  }, []);

  // Fetch roles & hierarchical menu catalog
  const fetchAllData = async (preferredRoleId?: number | null) => {
    setIsLoading(true);
    setError(null);
    try {
      const [rolesRes, menuCatalogRes] = await Promise.all([
        api.listRoles(),
        api.getRbacMenuCatalog(),
      ]);

      let nextSelected: Role | null = null;
      if (rolesRes.success && rolesRes.data) {
        setRoles(rolesRes.data);
        const targetId = preferredRoleId !== undefined ? preferredRoleId : selectedRoleForMatrix?.id;
        if (targetId != null) {
          nextSelected = rolesRes.data.find(r => r.id === targetId) || null;
        }
        if (!nextSelected && rolesRes.data.length > 0) {
          nextSelected = rolesRes.data.find(r => r.code !== 'super_admin') || rolesRes.data[0];
        }
        setSelectedRoleForMatrix(nextSelected);
        setMatrixPermissions(new Set(nextSelected?.permissions || []));
        setMatrixMenus(new Set(nextSelected?.menus || []));
      } else {
        setError(rolesRes.message || 'Failed to load roles');
      }

      if (menuCatalogRes.success && menuCatalogRes.data) {
        const tree = menuCatalogRes.data.tree || [];
        const flat = menuCatalogRes.data.flat || [];
        setMenuCatalogTree(tree);
        setMenuCatalogFlat(flat);
        setExpandedMenuKeys(prev => {
          if (prev.size > 0) return prev;
          const initial = new Set<string>();
          const walk = (nodes: RbacMenuCatalogItem[]) => {
            nodes.forEach(n => {
              if (n.children && n.children.length > 0) {
                initial.add(n.menu_key);
                walk(n.children);
              }
            });
          };
          walk(tree);
          return initial;
        });
      }
    } catch {
      setError('Failed to connect to the server.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAllData();
  }, []);

  useEffect(() => {
    if (auditScope === 'selected' && selectedRoleForMatrix?.code) {
      fetchAuditHistory(selectedRoleForMatrix.code);
    } else if (auditScope === 'all') {
      fetchAuditHistory(undefined);
    }
  }, [auditScope, selectedRoleForMatrix?.code, fetchAuditHistory]);

  useEffect(() => {
    if (focusSection === 'access-matrix' && !isLoading) {
      const el = document.getElementById('access-matrix-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [focusSection, isLoading]);

  const hasUnsavedChanges = useMemo(() => {
    if (!selectedRoleForMatrix || isSuper) return false;
    const savedPerms = new Set(selectedRoleForMatrix.permissions || []);
    const savedMenus = new Set(selectedRoleForMatrix.menus || []);
    if (savedPerms.size !== matrixPermissions.size || savedMenus.size !== matrixMenus.size) return true;
    for (const p of matrixPermissions) {
      if (!savedPerms.has(p)) return true;
    }
    for (const m of matrixMenus) {
      if (!savedMenus.has(m)) return true;
    }
    return false;
  }, [selectedRoleForMatrix, isSuper, matrixPermissions, matrixMenus]);

  // Active Menu Items & Action Permissions Matrix (synced with PRIORITY_MENU_SPECS)
  const matrixItems: ActionMatrixRow[] = [
    {
      menuId: 1,
      label: 'Dashboard',
      moduleTag: 'Main Navigation',
      viewPerm: 'dashboard.view',
      createPerm: null,
      editPerm: null,
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 3,
      label: 'Users & Employees',
      moduleTag: 'User & Org',
      viewPerm: 'users.view',
      createPerm: 'users.create',
      editPerm: 'users.edit',
      deletePerm: 'users.delete',
      disablePerm: 'users.disable',
    },
    {
      menuId: 21,
      label: 'Departments',
      moduleTag: 'User & Org',
      viewPerm: 'departments.view',
      createPerm: 'departments.create',
      editPerm: 'departments.edit',
      deletePerm: 'departments.delete',
      disablePerm: 'departments.disable',
    },
    {
      menuId: 4,
      label: 'Roles & Permissions',
      moduleTag: 'User & Org',
      viewPerm: 'roles.view',
      createPerm: 'roles.create',
      editPerm: 'roles.edit',
      deletePerm: 'roles.delete',
      disablePerm: 'roles.disable',
    },
    {
      menuId: 5,
      label: 'Permissions Catalog',
      moduleTag: 'User & Org',
      viewPerm: 'permissions.view',
      createPerm: 'permissions.create',
      editPerm: 'permissions.edit',
      deletePerm: 'permissions.delete',
      disablePerm: 'permissions.disable',
    },
    {
      menuId: 22,
      label: 'Access Management',
      moduleTag: 'User & Org',
      viewPerm: 'permissions.assign',
      createPerm: null,
      editPerm: 'roles.edit',
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 601,
      label: 'Performance Employee Registration',
      moduleTag: 'Workforce',
      viewPerm: 'performance.view',
      createPerm: 'performance.manage',
      editPerm: null,
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 632,
      label: 'Assign Operations',
      moduleTag: 'Workforce',
      viewPerm: 'operations.assignments.manage',
      createPerm: 'operations.downtime.record',
      editPerm: 'operations.downtime.approve',
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 61,
      label: 'Live Workforce Performance',
      moduleTag: 'Workforce',
      viewPerm: 'performance.view',
      createPerm: 'performance.hardware_test',
      editPerm: 'performance.manage',
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 633,
      label: 'Quality Inspection',
      moduleTag: 'Workforce',
      viewPerm: 'operations.quality.view',
      createPerm: 'operations.quality.inspect',
      editPerm: 'operations.quality.approve',
      deletePerm: 'operations.quality.final_approve',
      disablePerm: 'operations.quality.defect_reasons.manage',
    },
    {
      menuId: 64,
      label: 'Production Readiness & WIP',
      moduleTag: 'Workforce',
      viewPerm: 'operations.readiness.view',
      createPerm: 'operations.readiness.manage',
      editPerm: null,
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 67,
      label: 'Employee Performance',
      moduleTag: 'Reports & BI',
      viewPerm: 'performance.dashboard.view',
      createPerm: 'performance.compare.view',
      editPerm: 'performance.employee_details.view',
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 63,
      label: 'Fair Performance & Reports',
      moduleTag: 'Reports & BI',
      viewPerm: 'operations.performance.view',
      createPerm: 'operations.reports.export',
      editPerm: 'operations.rewards.manage',
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 66,
      label: 'Best Employee & Rewards',
      moduleTag: 'Reports & BI',
      viewPerm: 'operations.rewards.view',
      createPerm: 'operations.rewards.manage',
      editPerm: 'operations.rewards.approve',
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 65,
      label: 'Forecasting & Bottlenecks',
      moduleTag: 'Reports & BI',
      viewPerm: 'operations.forecasts.view',
      createPerm: null,
      editPerm: null,
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 631,
      label: 'Operations & Product BOM',
      moduleTag: 'Operations',
      viewPerm: 'operations.view',
      createPerm: 'operations.create',
      editPerm: 'operations.edit',
      deletePerm: 'operations.delete',
      disablePerm: 'operations.status.manage',
    },
    {
      menuId: 7,
      label: 'Inventory Management',
      moduleTag: 'Supply Chain',
      viewPerm: 'inventory.view',
      createPerm: 'inventory.create',
      editPerm: 'inventory.edit',
      deletePerm: 'inventory.delete',
      disablePerm: 'inventory.disable',
    },
    {
      menuId: 71,
      label: 'Warehouse Management',
      moduleTag: 'Supply Chain',
      viewPerm: 'warehouses.view',
      createPerm: 'warehouses.create',
      editPerm: 'warehouses.edit',
      deletePerm: 'warehouses.delete',
      disablePerm: null,
    },
    {
      menuId: 8,
      label: 'Supplier Management',
      moduleTag: 'Supply Chain',
      viewPerm: 'suppliers.view',
      createPerm: 'suppliers.create',
      editPerm: 'suppliers.edit',
      deletePerm: 'suppliers.delete',
      disablePerm: 'suppliers.disable',
    },
    {
      menuId: 81,
      label: 'Purchasing (PR & PO)',
      moduleTag: 'Supply Chain',
      viewPerm: 'purchasing.view',
      createPerm: 'purchasing.create',
      editPerm: 'purchasing.edit',
      deletePerm: 'purchasing.delete',
      disablePerm: 'purchasing.approve',
    },
    {
      menuId: 82,
      label: 'Goods Receipt (GRN)',
      moduleTag: 'Supply Chain',
      viewPerm: 'goods_receipt.view',
      createPerm: 'goods_receipt.create',
      editPerm: 'goods_receipt.qc',
      deletePerm: null,
      disablePerm: 'goods_receipt.approve',
    },
    {
      menuId: 91,
      label: 'Production & Work Orders',
      moduleTag: 'Operations',
      viewPerm: 'production.view',
      createPerm: 'production.manage',
      editPerm: 'production.manage',
      deletePerm: null,
      disablePerm: null,
    },
    {
      menuId: 129,
      label: 'Security & Audit Logs',
      moduleTag: 'System Admin',
      viewPerm: 'security.view',
      createPerm: 'settings.audit.export',
      editPerm: 'settings.audit.view',
      deletePerm: 'settings.sessions.terminate_all',
      disablePerm: 'settings.sessions.view',
    },
    {
      menuId: 12,
      label: 'Settings & Backups',
      moduleTag: 'System Admin',
      viewPerm: 'settings.view',
      createPerm: 'settings.backups.create',
      editPerm: 'settings.edit',
      deletePerm: 'settings.backups.delete',
      disablePerm: 'settings.sessions.terminate_all',
    },
    {
      menuId: 17,
      label: 'User Profile & Security',
      moduleTag: 'My Account',
      viewPerm: 'profile.view',
      createPerm: 'security.password.change',
      editPerm: 'profile.edit',
      deletePerm: null,
      disablePerm: null,
    },
  ];

  // Selecting a role for menu & matrix editing
  const handleSelectRole = (role: Role) => {
    setSelectedRoleForMatrix(role);
    setMatrixPermissions(new Set(role.permissions || []));
    setMatrixMenus(new Set(role.menus || []));
  };

  // Toggle individual matrix permission (handles .edit / .update legacy alias cleanly)
  const handleToggleMatrixPerm = (permCode?: string | null) => {
    if (!permCode || !selectedRoleForMatrix || isReadOnly) return;

    setMatrixPermissions(prev => {
      const next = new Set(prev);
      const legacyAlias = permCode.endsWith('.edit') ? permCode.replace('.edit', '.update') : null;
      const isCurrentlyActive = next.has(permCode) || Boolean(legacyAlias && next.has(legacyAlias));
      if (isCurrentlyActive) {
        next.delete(permCode);
        if (legacyAlias) next.delete(legacyAlias);
      } else {
        next.add(permCode);
      }
      return next;
    });
  };

  // Toggle row all (only distinct non-null permissions for that row)
  const handleToggleRow = (row: ActionMatrixRow) => {
    if (!selectedRoleForMatrix || isReadOnly) return;
    const codes = [row.viewPerm, row.createPerm, row.editPerm, row.deletePerm, row.disablePerm].filter(
      (c): c is string => Boolean(c)
    );
    const allActive = codes.every(c => {
      const alias = c.endsWith('.edit') ? c.replace('.edit', '.update') : null;
      return matrixPermissions.has(c) || Boolean(alias && matrixPermissions.has(alias));
    });

    setMatrixPermissions(prev => {
      const next = new Set(prev);
      if (allActive) {
        codes.forEach(c => {
          next.delete(c);
          if (c.endsWith('.edit')) next.delete(c.replace('.edit', '.update'));
        });
      } else {
        codes.forEach(c => next.add(c));
      }
      return next;
    });
  };

  // Toggle all permissions within a Settings/Module category
  const handleToggleSettingsGroup = (group: SettingsGroupDefinition) => {
    if (!selectedRoleForMatrix || isReadOnly) return;
    const codes = group.permissions.map(p => p.code);
    const allActive = codes.every(c => matrixPermissions.has(c));

    setMatrixPermissions(prev => {
      const next = new Set(prev);
      if (allActive) {
        codes.forEach(c => next.delete(c));
      } else {
        codes.forEach(c => next.add(c));
      }
      return next;
    });
  };

  // Select all settings permissions across all 12 categories + reset governance
  const handleSelectAllSettings = () => {
    if (!selectedRoleForMatrix || isReadOnly) return;
    setMatrixPermissions(prev => {
      const next = new Set(prev);
      SETTINGS_PERMISSION_GROUPS.forEach(g => {
        g.permissions.forEach(p => next.add(p.code));
      });
      return next;
    });
  };

  // Clear all settings permissions across all categories
  const handleClearAllSettings = () => {
    if (!selectedRoleForMatrix || isReadOnly) return;
    setMatrixPermissions(prev => {
      const next = new Set(prev);
      SETTINGS_PERMISSION_GROUPS.forEach(g => {
        g.permissions.forEach(p => next.delete(p.code));
      });
      return next;
    });
  };

  // Save Menu Assignments Only
  const handleSaveMenusOnly = async () => {
    if (!selectedRoleForMatrix || isReadOnly) return;
    setIsSavingMenus(true);
    setError(null);
    try {
      const menusArray = Array.from(matrixMenus);
      const res = await api.updateRoleMenus(selectedRoleForMatrix.code, menusArray);
      if (res.success) {
        const savedMenus = res.data?.menus || menusArray;
        setSuccessMsg(`Menu assignments saved for role '${selectedRoleForMatrix.name}' (${savedMenus.length} menu(s)).`);
        setRoles(prev =>
          prev.map(r => (r.id === selectedRoleForMatrix.id ? { ...r, menus: savedMenus } : r))
        );
        setSelectedRoleForMatrix(prev => (prev ? { ...prev, menus: savedMenus } : prev));
        setMatrixMenus(new Set(savedMenus));
        await refreshSession({ silent: true });
        window.dispatchEvent(new CustomEvent('nexora:rbac-updated'));
        await fetchAuditHistory(auditScope === 'selected' ? selectedRoleForMatrix.code : undefined);
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setError(res.message || 'Failed to save menu assignments.');
      }
    } catch {
      setError('Connection failed while saving menu assignments.');
    } finally {
      setIsSavingMenus(false);
    }
  };

  // Save Menus & Permissions Matrix atomically to PostgreSQL & immediately sync live UI/session
  const handleSaveMatrix = async () => {
    if (!selectedRoleForMatrix || !canAssignPermissions) return;
    if (selectedRoleForMatrix.code === 'super_admin') {
      setSuccessMsg('Super Administrator permanently retains complete unrestricted authorization.');
      return;
    }

    setIsSavingMatrix(true);
    setError(null);
    try {
      const permsArray = Array.from(matrixPermissions);
      const menusArray = Array.from(matrixMenus);
      const res = await api.updateRolePermissions(selectedRoleForMatrix.code, permsArray, menusArray);

      if (res.success) {
        setSuccessMsg(
          `Saved ${menusArray.length} menu(s) and ${permsArray.length} permission(s) for role '${selectedRoleForMatrix.name}'.`
        );
        setRoles(prev =>
          prev.map(r =>
            r.id === selectedRoleForMatrix.id ? { ...r, permissions: permsArray, menus: menusArray } : r
          )
        );
        setSelectedRoleForMatrix(prev =>
          prev ? { ...prev, permissions: permsArray, menus: menusArray } : prev
        );
        await refreshSession({ silent: true });
        window.dispatchEvent(new CustomEvent('nexora:rbac-updated'));
        await Promise.all([
          fetchAllData(selectedRoleForMatrix.id),
          fetchAuditHistory(auditScope === 'selected' ? selectedRoleForMatrix.code : undefined),
        ]);
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setError(res.message || 'Failed to save role access configuration.');
      }
    } catch {
      setError('Connection failed while saving role access configuration.');
    } finally {
      setIsSavingMatrix(false);
    }
  };

  // Helper to toggle a menu key (and its descendants if it is a parent group) inside a menu Set
  const toggleMenuSelection = (current: Set<string>, menuKey: string): Set<string> => {
    const next = new Set(current);
    const collectDescendants = (key: string): string[] => {
      const node = treeNodeByKey.get(key);
      if (!node || !node.children || node.children.length === 0) return [];
      const out: string[] = [];
      node.children.forEach(ch => {
        if (!ch.always_accessible_authenticated) {
          out.push(ch.menu_key);
          out.push(...collectDescendants(ch.menu_key));
        }
      });
      return out;
    };
    const targets = [menuKey, ...collectDescendants(menuKey)];
    const shouldCheck = !next.has(menuKey);
    targets.forEach(k => {
      if (shouldCheck) next.add(k);
      else next.delete(k);
    });
    return next;
  };

  // Submit Create Role
  const handleCreateRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    const cleanName = createForm.name.trim();

    if (!cleanName) {
      errors.name = 'Role name is required.';
    } else if (roles.some(r => r.name.trim().toLowerCase() === cleanName.toLowerCase())) {
      errors.name = `Role name '${cleanName}' already exists.`;
    }

    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (cleanName && !slug) {
      errors.name = 'Please enter a valid role name using letters or numbers.';
    } else if (slug && roles.some(r => r.code === slug)) {
      errors.name = `A role with code '${slug}' already exists.`;
    }

    if (Object.keys(errors).length > 0) {
      setCreateErrors(errors);
      return;
    }

    setIsSubmittingRole(true);
    setCreateErrors({});
    try {
      const selectedMenuKeys = Array.from(createMenus);
      const res = await api.createRole({
        name: cleanName,
        code: slug,
        description: createForm.description.trim(),
        role_type: createForm.role_type.trim() || undefined,
        is_active: createForm.is_active,
        permissions: [],
        menus: selectedMenuKeys,
      });

      if (res.success && res.data) {
        setSuccessMsg('System Role created successfully.');
        setIsCreateModalOpen(false);
        setSelectedRoleForMatrix(res.data);
        setMatrixPermissions(new Set());
        setMatrixMenus(new Set(res.data.menus || selectedMenuKeys));
        await fetchAllData(res.data.id);
        await fetchAuditHistory(auditScope === 'selected' ? res.data.code : undefined);
        api.listRoleTypes().then(r => { if (r.success && Array.isArray(r.data)) setRoleTypesList(r.data); }).catch(() => {});
        setTimeout(() => setSuccessMsg(null), 5000);
      } else {
        if (res.errors && res.errors.length > 0) {
          const map: Record<string, string> = {};
          res.errors.forEach(err => { map[err.field] = err.message; });
          setCreateErrors(map);
        } else {
          setCreateErrors({ general: res.message || 'Failed to create role.' });
        }
      }
    } catch {
      setCreateErrors({ general: 'Server connection failed.' });
    } finally {
      setIsSubmittingRole(false);
    }
  };

  // Submit Edit Role
  const handleEditRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoleForEdit) return;

    const errors: Record<string, string> = {};
    const cleanName = editForm.name.trim();
    if (!cleanName) {
      errors.name = 'Role name cannot be blank.';
    } else if (
      roles.some(
        r => r.id !== activeRoleForEdit.id && r.name.trim().toLowerCase() === cleanName.toLowerCase()
      )
    ) {
      errors.name = `Role name '${cleanName}' already exists.`;
    }
    if (Object.keys(errors).length > 0) {
      setEditErrors(errors);
      return;
    }

    setIsSubmittingRole(true);
    setEditErrors({});
    try {
      const selectedMenuKeys = Array.from(editMenus);
      const res = await api.updateRole(activeRoleForEdit.id, {
        name: cleanName,
        description: editForm.description.trim(),
        department: editForm.department.trim(),
        role_type: editForm.role_type.trim(),
        reports_to: editForm.reports_to.trim() || undefined,
        reports_to_user_id: editForm.reports_to_user_id ?? null,
        work_scope: editForm.work_scope.trim() || undefined,
        is_active: editForm.is_active,
        menus: selectedMenuKeys,
      });

      if (res.success && res.data) {
        setSuccessMsg(`Role '${res.data.name}' updated successfully.`);
        setIsEditModalOpen(false);
        if (selectedRoleForMatrix?.id === res.data.id) {
          setMatrixMenus(new Set(res.data.menus || selectedMenuKeys));
        }
        await refreshSession({ silent: true });
        window.dispatchEvent(new CustomEvent('nexora:rbac-updated'));
        await fetchAllData(selectedRoleForMatrix?.id);
        await fetchAuditHistory(auditScope === 'selected' ? selectedRoleForMatrix?.code : undefined);
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        if (res.errors && res.errors.length > 0) {
          const map: Record<string, string> = {};
          res.errors.forEach(err => { map[err.field] = err.message; });
          setEditErrors(map);
        } else {
          setEditErrors({ general: res.message || 'Failed to update role.' });
        }
      }
    } catch {
      setEditErrors({ general: 'Server connection failed.' });
    } finally {
      setIsSubmittingRole(false);
    }
  };

  // Toggle Role Status (only super_admin is protected; always confirmed)
  const handleToggleRoleStatus = async (role: Role) => {
    if (role.code === 'super_admin') {
      setError(`Protected role '${role.name}' cannot be disabled.`);
      setTimeout(() => setError(null), 4000);
      return;
    }

    const nextStatus = !role.is_active;
    const ok = await confirm({
      title: nextStatus ? 'Enable Role?' : 'Disable Role?',
      message: nextStatus
        ? `Are you sure you want to enable the role "${role.name}"?`
        : `Are you sure you want to disable the role "${role.name}"?`,
      secondaryMessage: nextStatus
        ? 'Users assigned to this role will regain access granted by its permissions.'
        : 'Disabling takes effect immediately. Users who rely on this role will lose its menus and permissions until it is enabled again.',
      variant: nextStatus ? 'success' : 'warning',
      cancelLabel: 'Cancel',
      confirmLabel: nextStatus ? 'Yes, Enable' : 'Yes, Disable',
    });
    if (!ok) return;

    try {
      const res = await api.toggleRoleStatus(role.id, nextStatus);
      if (res.success) {
        setSuccessMsg(`Role '${role.name}' ${nextStatus ? 'enabled' : 'disabled'}.`);
        await refreshSession({ silent: true });
        window.dispatchEvent(new CustomEvent('nexora:rbac-updated'));
        await fetchAllData(selectedRoleForMatrix?.id);
        await fetchAuditHistory(auditScope === 'selected' ? selectedRoleForMatrix?.code : undefined);
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setError(res.message);
        setTimeout(() => setError(null), 4000);
      }
    } catch {
      setError('Failed to update role status.');
      setTimeout(() => setError(null), 4000);
    }
  };

  // Delete Role (only super_admin is protected; backend enforces 0 assigned users)
  const handleDeleteRole = async () => {
    if (!activeRoleForDelete) return;
    setIsSubmittingRole(true);
    try {
      const deletedId = activeRoleForDelete.id;
      const res = await api.deleteRole(deletedId);
      if (res.success) {
        setSuccessMsg(`Role '${activeRoleForDelete.name}' deleted successfully.`);
        setIsDeleteModalOpen(false);
        await refreshSession({ silent: true });
        window.dispatchEvent(new CustomEvent('nexora:rbac-updated'));
        const nextPreferred = selectedRoleForMatrix?.id === deletedId ? null : selectedRoleForMatrix?.id;
        await fetchAllData(nextPreferred);
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setError(res.message);
        setIsDeleteModalOpen(false);
        setTimeout(() => setError(null), 5000);
      }
    } catch {
      setError('Failed to delete role.');
      setIsDeleteModalOpen(false);
      setTimeout(() => setError(null), 5000);
    } finally {
      setIsSubmittingRole(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
              <UserCheck className="w-7 h-7 text-sky-600 dark:text-sky-400" />
              Role & Menu Permission Management
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300">
              {roles.length} Role{roles.length !== 1 ? 's' : ''}
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Create roles, assign users, and configure granular View, Create, Edit, Delete, and Disable permissions per menu item.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => fetchAllData()}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 shadow-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {canCreateRole && (
            <button
              onClick={() => {
                setCreateForm({
                  name: '',
                  description: '',
                  role_type: '',
                  is_active: true,
                });
                setCreateMenus(new Set());
                setCreateErrors({});
                setIsCreateModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all shadow-sky-600/20"
            >
              <Plus className="w-4 h-4" />
              Create Role
            </button>
          )}
        </div>
      </div>

      {/* Notifications */}
      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-sm flex items-center justify-between shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-300 text-sm flex items-center justify-between shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
            <span className="font-medium">{error}</span>
          </div>
          <button onClick={() => setError(null)} className="text-rose-600 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top-Level Mode Switcher: Roles vs Individual User Access */}
      <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 gap-1">
        <button
          type="button"
          onClick={() => setPageMode('roles')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg transition-colors ${
            pageMode === 'roles'
              ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          Roles &amp; Default Matrices
        </button>
        <button
          type="button"
          onClick={() => {
            if (typeof window !== 'undefined') {
              const val = Number(new URLSearchParams(window.location.search).get('userId'));
              if (Number.isFinite(val) && val > 0) setInitialUserId(val);
            }
            setPageMode('user-access');
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg transition-colors ${
            pageMode === 'user-access'
              ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          Individual User Access
        </button>
      </div>

      {pageMode === 'user-access' ? (
        <UserAccessManager initialUserId={initialUserId} />
      ) : (
      <>
      {/* SECTION 1: ROLES DIRECTORY (List, View, Edit, Status, Delete) */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Shield className="w-5 h-5 text-sky-600 dark:text-sky-400" />
            Configured System Roles
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Click on any role to configure its menu & action permissions matrix below.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {roles.map(r => {
            const isSelected = selectedRoleForMatrix?.id === r.id;
            const isRoleSuper = r.code === 'super_admin';
            const assignedCount = r.user_count ?? (Array.isArray(r.assigned_users) ? r.assigned_users.length : 0);

            return (
              <div
                key={r.id}
                onClick={() => handleSelectRole(r)}
                className={`p-5 rounded-2xl border transition-all cursor-pointer relative flex flex-col justify-between ${
                  isSelected
                    ? 'bg-sky-50/60 dark:bg-sky-950/40 border-sky-400 ring-2 ring-sky-400/20 shadow-md'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-600 hover:shadow-xs'
                } ${!r.is_active && !isRoleSuper ? 'opacity-70' : ''}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                          isRoleSuper
                            ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300'
                            : r.is_system
                            ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Shield className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm leading-tight truncate">{r.name}</h3>
                        {(r.department || r.role_type) && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 truncate">
                            {[r.department, r.role_type].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1">
                      {isRoleSuper ? (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-extrabold bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70 tracking-wide uppercase whitespace-nowrap">
                          PROTECTED
                        </span>
                      ) : r.is_system ? (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tracking-wide uppercase whitespace-nowrap">
                          SYSTEM
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 tracking-wide uppercase whitespace-nowrap">
                          CUSTOM
                        </span>
                      )}
                      {!r.is_active && !isRoleSuper && (
                        <span className="px-1.5 py-0.5 rounded-full text-[8px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 uppercase whitespace-nowrap">
                          DISABLED
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 line-clamp-2 leading-relaxed">
                    {r.description || 'No description provided.'}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100/80 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{assignedCount}</span> User{assignedCount !== 1 ? 's' : ''}
                    <span>•</span>
                    {isRoleSuper ? (
                      <span className="font-semibold text-purple-700 dark:text-purple-300">Full Access</span>
                    ) : (
                      <>
                        <span className="font-semibold text-slate-700 dark:text-slate-300">{r.menus?.length || 0}</span> Menus
                        <span>•</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-300">{r.permissions?.length || 0}</span> Perms
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                    {!isRoleSuper && canEditRole && (
                      <button
                        onClick={() => {
                          setActiveRoleForEdit(r);
                          setEditForm({
                            name: r.name,
                            description: r.description,
                            department: r.department || '',
                            role_type: r.role_type || '',
                            reports_to: r.reports_to_name || r.reports_to || '',
                            reports_to_user_id: r.reports_to_user_id ?? null,
                            work_scope: r.work_scope || '',
                            is_active: r.is_active,
                          });
                          setEditMenus(new Set(r.menus || []));
                          setEditErrors({});
                          setIsEditModalOpen(true);
                        }}
                        className="p-1 rounded-md text-slate-400 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Edit Role"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {!isRoleSuper && ((r.is_active && canDisableRole) || (!r.is_active && canEnableRole)) && (
                      <button
                        onClick={() => handleToggleRoleStatus(r)}
                        className={`p-1 rounded-md transition-colors ${
                          r.is_active ? 'text-slate-400 hover:text-amber-600' : 'text-amber-500 hover:text-emerald-600'
                        }`}
                        title={r.is_active ? 'Deactivate Role (takes effect immediately)' : 'Activate Role'}
                      >
                        {r.is_active ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                      </button>
                    )}

                    {!isRoleSuper && canDeleteRole && (
                      <button
                        onClick={() => {
                          setActiveRoleForDelete(r);
                          setIsDeleteModalOpen(true);
                        }}
                        disabled={assignedCount > 0}
                        className={`p-1 rounded-md transition-colors ${
                          assignedCount > 0
                            ? 'opacity-30 cursor-not-allowed text-slate-300'
                            : 'text-slate-400 hover:text-rose-600'
                        }`}
                        title={
                          assignedCount > 0
                            ? 'Cannot delete role with assigned users'
                            : 'Delete Role'
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* GUIDED 4-PART ACCESS CONFIGURATION BAR */}
      {selectedRoleForMatrix && (
        <div
          id="access-matrix-section"
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4 scroll-mt-20"
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: 'All Steps' },
                { id: 'menus', label: `1. Menu Assignment (${isSuper ? 'All' : matrixMenus.size})` },
                { id: 'pages', label: '2. Page Access Matrix' },
                { id: 'actions', label: '3. Granular Actions' },
                { id: 'audit', label: `4. Audit History (${auditLogs.length})` },
              ] as Array<{ id: ConfigStepTab; label: string }>
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveConfigTab(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  activeConfigTab === tab.id
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60">
              Configuring: {selectedRoleForMatrix.name}
            </span>
            {isSuper ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70 text-xs font-bold">
                <Lock className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                Unrestricted Access
              </div>
            ) : canAssignPermissions ? (
              <button
                type="button"
                onClick={handleSaveMatrix}
                disabled={isSavingMatrix || isSavingMenus}
                className={`inline-flex items-center gap-2 px-5 py-2 text-xs font-bold rounded-xl text-white shadow-sm transition-all disabled:opacity-50 ${
                  hasUnsavedChanges
                    ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                    : 'bg-sky-600 hover:bg-sky-700 shadow-sky-600/20'
                }`}
              >
                <Save className={`w-3.5 h-3.5 ${isSavingMatrix ? 'animate-spin' : ''}`} />
                {isSavingMatrix
                  ? 'Saving Changes...'
                  : hasUnsavedChanges
                  ? 'Save Changes (Unsaved)'
                  : 'Save Changes'}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* STEP 1: HIERARCHICAL MENU ASSIGNMENT TREE */}
      {/* ==================================================== */}
      {selectedRoleForMatrix && (activeConfigTab === 'all' || activeConfigTab === 'menus') && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="p-6 border-b border-slate-100 dark:border-slate-800 bg-linear-to-r from-slate-50 dark:from-slate-900 to-white dark:to-slate-950 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                <FolderTree className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    1. Menu Assignment Hierarchy
                  </h2>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {isSuper ? 'All Menus' : `${matrixMenus.size} / ${allAssignableMenuKeys.length} Assigned`}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Control which Level 1, Level 2, and Level 3 sidebar menus are visible and reachable for this role.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setExpandedMenuKeys(new Set(allExpandableMenuKeys))}
                className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
              >
                Expand All
              </button>
              <button
                type="button"
                onClick={() => setExpandedMenuKeys(new Set())}
                className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
              >
                Collapse All
              </button>
              {!isReadOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => setMatrixMenus(new Set(allAssignableMenuKeys))}
                    className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 inline-flex items-center gap-1"
                  >
                    <CheckSquare className="w-3 h-3" /> Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatrixMenus(new Set())}
                    className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-slate-700 dark:text-slate-300 hover:text-rose-600 inline-flex items-center gap-1"
                  >
                    <Square className="w-3 h-3" /> Clear All
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveMenusOnly}
                    disabled={isSavingMenus || isSavingMatrix}
                    className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className={`w-3.5 h-3.5 ${isSavingMenus ? 'animate-spin' : ''}`} />
                    {isSavingMenus ? 'Saving...' : 'Save Menus'}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="px-6 py-3 bg-sky-50/60 dark:bg-sky-950/30 border-b border-sky-100 dark:border-sky-800/60 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
            <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <span>
              <strong>Menu ≠ Page View ≠ Action:</strong> Assigning a menu makes the navigation item eligible, but does not automatically grant View, Create, Edit, Delete, or Reset permissions. Configure those explicitly in Steps 2 and 3. <em>My Profile</em> and <em>Change Password</em> remain accessible to all signed-in users.
            </span>
          </div>

          <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-4 bg-slate-50/40 dark:bg-slate-950/40">
            {groupedMenuSections.map(section => {
              const renderMenuNode = (node: RbacMenuCatalogItem, depth: number): React.ReactNode => {
                const hasChildren = Boolean(node.children && node.children.length > 0);
                const isExpanded = expandedMenuKeys.has(node.menu_key);
                const checkState = getMenuCheckState(node);
                const isAlways = Boolean(node.always_accessible_authenticated);
                const levelNum = node.level || (depth + 1);
                const indentClass = depth === 0 ? '' : depth === 1 ? 'ml-6' : 'ml-12';

                return (
                  <div key={node.menu_key} className="space-y-1">
                    <div
                      className={`${indentClass} flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border transition-colors ${
                        checkState === 'checked'
                          ? 'bg-sky-50/60 dark:bg-sky-950/30 border-sky-200/80 dark:border-sky-800/60'
                          : checkState === 'indeterminate'
                          ? 'bg-indigo-50/40 dark:bg-indigo-950/20 border-indigo-200/70 dark:border-indigo-800/50'
                          : 'bg-white dark:bg-slate-900 border-slate-200/70 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {hasChildren ? (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMenuKeys(prev => {
                                const next = new Set(prev);
                                if (next.has(node.menu_key)) next.delete(node.menu_key);
                                else next.add(node.menu_key);
                                return next;
                              })
                            }
                            className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                            aria-label={isExpanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
                          >
                            {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </button>
                        ) : (
                          <span className="w-4.5 shrink-0" />
                        )}

                        <button
                          type="button"
                          disabled={isReadOnly || isAlways}
                          onClick={() => handleToggleMenuNode(node)}
                          aria-checked={checkState === 'indeterminate' ? 'mixed' : checkState === 'checked'}
                          role="checkbox"
                          className={`w-4.5 h-4.5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                            checkState === 'checked'
                              ? isAlways
                                ? 'bg-slate-400 border-slate-400 text-white'
                                : 'bg-sky-600 border-sky-600 text-white'
                              : checkState === 'indeterminate'
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-600'
                          } ${isReadOnly || isAlways ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'}`}
                        >
                          {checkState === 'checked' && <Check className="w-3 h-3 stroke-[3]" />}
                          {checkState === 'indeterminate' && <Minus className="w-3 h-3 stroke-[3]" />}
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-xs truncate ${
                                hasChildren
                                  ? 'font-bold text-slate-900 dark:text-slate-100'
                                  : 'font-medium text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {node.label}
                            </span>
                            <span className="px-1 py-0.2 rounded text-[9px] font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                              L{levelNum}
                            </span>
                            {isAlways && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                                Always Accessible
                              </span>
                            )}
                          </div>
                          {(() => {
                            const desc = node.description || getMenuDescription(node.menu_key);
                            return desc ? (
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate block">{desc}</span>
                            ) : null;
                          })()}
                        </div>
                      </div>

                      <span className="text-[10px] font-medium text-slate-400 hidden sm:inline shrink-0">
                        {checkState === 'checked' ? 'Assigned' : checkState === 'indeterminate' ? 'Partial' : 'Not Assigned'}
                      </span>
                    </div>

                    {hasChildren && isExpanded && (
                      <div className="space-y-1">
                        {node.children!.map(child => renderMenuNode(child, depth + 1))}
                      </div>
                    )}
                  </div>
                );
              };

              return (
                <div
                  key={section.section_key}
                  className={`bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden ${
                    section.section_key === 'erp_supply_chain' ? 'lg:col-span-2' : ''
                  }`}
                >
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      {section.section_title}
                    </span>
                    <span className="text-[10px] text-slate-400">{section.items.length} group{section.items.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className="p-3 space-y-1.5">
                    {section.items.map(item => renderMenuNode(item, 0))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* STEP 2: PAGE ACCESS & ACTION PERMISSIONS MATRIX */}
      {/* ==================================================== */}
      {(activeConfigTab === 'all' || activeConfigTab === 'pages') && (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Matrix Header */}
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 bg-linear-to-r from-slate-50 dark:from-slate-900 to-white dark:to-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Key className="w-5 h-5 text-sky-600 dark:text-sky-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                2. Page Access &amp; Core Action Matrix
              </h2>
              {selectedRoleForMatrix && (
                <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60">
                  Target Role: {selectedRoleForMatrix.name}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Select page visibility and independent actions (View, Create, Edit, Delete, Disable or Approve) for this role.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {selectedRoleForMatrix?.code === 'super_admin' ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70 text-xs font-bold">
                <Lock className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                Super Admin Has Complete Unrestricted Access
              </div>
            ) : canAssignPermissions ? (
              <button
                onClick={handleSaveMatrix}
                disabled={isSavingMatrix || !selectedRoleForMatrix}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all shadow-sky-600/20 disabled:opacity-50"
              >
                <Save className={`w-3.5 h-3.5 ${isSavingMatrix ? 'animate-spin' : ''}`} />
                {isSavingMatrix ? 'Saving to Database...' : 'Save Changes'}
              </button>
            ) : null}
          </div>
        </div>

        {/* Matrix Guidelines Banner */}
        <div className="px-6 py-3 bg-amber-50/60 dark:bg-amber-950/40 border-b border-amber-100 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Independent Action Rules:</strong> View, Create, Edit, Delete, and Disable are independent permissions. Selecting View does not automatically grant Create, Edit, or Delete.
            </span>
          </div>
          {selectedRoleForMatrix && selectedRoleForMatrix.code !== 'super_admin' && (
            <span className="font-semibold text-slate-600 dark:text-slate-300">
              Active Toggles: {matrixPermissions.size}
            </span>
          )}
        </div>

        {/* Matrix Table */}
        <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-slate-800/70 backdrop-blur-xs shadow-xs">
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">
                <th className="px-6 py-3.5">Eligible Menu Item</th>
                <th className="px-4 py-3.5 text-center">View</th>
                <th className="px-4 py-3.5 text-center">Create</th>
                <th className="px-4 py-3.5 text-center">Edit</th>
                <th className="px-4 py-3.5 text-center">Delete</th>
                <th className="px-4 py-3.5 text-center">Disable</th>
                <th className="px-4 py-3.5 text-right">Quick Select</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
              {matrixItems.map(row => {
                const isRowSuper = selectedRoleForMatrix?.code === 'super_admin';
                const hasView = isRowSuper || matrixPermissions.has(row.viewPerm);
                const hasCreate = row.createPerm ? isRowSuper || matrixPermissions.has(row.createPerm) : false;
                const hasEdit = row.editPerm
                  ? isRowSuper ||
                    matrixPermissions.has(row.editPerm) ||
                    (row.editPerm.endsWith('.edit') && matrixPermissions.has(row.editPerm.replace('.edit', '.update')))
                  : false;
                const hasDelete = row.deletePerm ? isRowSuper || matrixPermissions.has(row.deletePerm) : false;
                const hasDisable = row.disablePerm ? isRowSuper || matrixPermissions.has(row.disablePerm) : false;

                return (
                  <tr key={row.menuId} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/60 transition-colors">
                    {/* Menu Item Name */}
                    <td className="px-6 py-4">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <span>{row.label}</span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {row.moduleTag}
                          </span>
                        </div>
                      </div>
                    </td>

                    {/* View Toggle */}
                    <td className="px-4 py-4 text-center">
                      <button
                        type="button"
                        disabled={isRowSuper}
                        onClick={() => handleToggleMatrixPerm(row.viewPerm)}
                        className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-all ${
                          hasView
                            ? 'bg-sky-600 border-sky-600 text-white shadow-xs'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                        } ${isRowSuper ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                        title={`${row.label}: ${row.viewPerm}`}
                      >
                        <Check className="w-4 h-4 stroke-[2.5]" />
                      </button>
                    </td>

                    {/* Create Toggle */}
                    <td className="px-4 py-4 text-center">
                      {row.createPerm ? (
                        <button
                          type="button"
                          disabled={isRowSuper}
                          onClick={() => handleToggleMatrixPerm(row.createPerm)}
                          className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-all ${
                            hasCreate
                              ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                          } ${isRowSuper ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                          title={`${row.label}: ${row.createPerm}`}
                        >
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        </button>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600 font-mono text-xs">—</span>
                      )}
                    </td>

                    {/* Edit Toggle */}
                    <td className="px-4 py-4 text-center">
                      {row.editPerm ? (
                        <button
                          type="button"
                          disabled={isRowSuper}
                          onClick={() => handleToggleMatrixPerm(row.editPerm)}
                          className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-all ${
                            hasEdit
                              ? 'bg-amber-600 border-amber-600 text-white shadow-xs'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                          } ${isRowSuper ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                          title={`${row.label}: ${row.editPerm}`}
                        >
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        </button>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600 font-mono text-xs">—</span>
                      )}
                    </td>

                    {/* Delete Toggle */}
                    <td className="px-4 py-4 text-center">
                      {row.deletePerm ? (
                        <button
                          type="button"
                          disabled={isRowSuper}
                          onClick={() => handleToggleMatrixPerm(row.deletePerm)}
                          className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-all ${
                            hasDelete
                              ? 'bg-rose-600 border-rose-600 text-white shadow-xs'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                          } ${isRowSuper ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                          title={`${row.label}: ${row.deletePerm}`}
                        >
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        </button>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600 font-mono text-xs">—</span>
                      )}
                    </td>

                    {/* Disable Toggle */}
                    <td className="px-4 py-4 text-center">
                      {row.disablePerm ? (
                        <button
                          type="button"
                          disabled={isRowSuper}
                          onClick={() => handleToggleMatrixPerm(row.disablePerm)}
                          className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-all ${
                            hasDisable
                              ? 'bg-purple-600 border-purple-600 text-white shadow-xs'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                          } ${isRowSuper ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                          title={`${row.label}: ${row.disablePerm}`}
                        >
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        </button>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600 font-mono text-xs">—</span>
                      )}
                    </td>

                    {/* Quick Row Action */}
                    <td className="px-4 py-4 text-right">
                      {!isRowSuper && (
                        <button
                          type="button"
                          onClick={() => handleToggleRow(row)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors"
                        >
                          Toggle All
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="p-4 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-sky-600" /> View</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-emerald-600" /> Create</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-amber-600" /> Edit</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-rose-600" /> Delete</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-purple-600" /> Disable</span>
          </div>

          {!isReadOnly && (
            <button
              onClick={handleSaveMatrix}
              disabled={isSavingMatrix}
              className="px-4 py-1.5 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors disabled:opacity-50"
            >
              Save Changes
            </button>
          )}
        </div>
      </div>
      )}

      {/* ==================================================== */}
      {/* STEP 3: GRANULAR ACTION PERMISSIONS (WORKFORCE, ERP & SETTINGS) */}
      {/* ==================================================== */}
      {(activeConfigTab === 'all' || activeConfigTab === 'actions') && (
      <div className="space-y-8">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-slate-50 dark:from-slate-900 to-white dark:to-slate-950">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0 shadow-xs">
              <Layers className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Workforce, BI &amp; Dashboard Permissions
                </h3>
                {selectedRoleForMatrix && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/70">
                    Role: {selectedRoleForMatrix.name}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Control granular page, API, and dashboard widget permissions for Fair Performance &amp; Reports, Best Employee &amp; Rewards, Quality, Readiness, and Forecasting.
              </p>
            </div>
          </div>

          {!isSuper && (
            <button
              type="button"
              onClick={handleSaveMatrix}
              disabled={isSavingMatrix}
              className="px-4 py-1.5 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors flex items-center gap-1.5 disabled:opacity-50 shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {isSavingMatrix ? 'Saving...' : 'Save Workforce Permissions'}
            </button>
          )}
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 bg-slate-50/40 dark:bg-slate-950/50">
          {WORKFORCE_AND_DASHBOARD_PERMISSION_GROUPS.map(group => {
            const GroupIcon = group.icon;
            const groupCodes = group.permissions.map(p => p.code);
            const activeInGroup = isSuper
              ? groupCodes.length
              : groupCodes.filter(c => matrixPermissions.has(c)).length;
            const isAllGroupActive = activeInGroup === groupCodes.length;

            return (
              <div
                key={group.id}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs hover:shadow-xs transition-all overflow-hidden flex flex-col justify-between"
              >
                <div className="p-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-100 dark:border-sky-800/70 flex items-center justify-center shrink-0">
                        <GroupIcon className="w-4 h-4 stroke-[2.2]" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">{group.title}</h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{group.description}</p>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                        isAllGroupActive
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                          : activeInGroup > 0
                          ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800/70'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {activeInGroup}/{groupCodes.length}
                    </span>
                  </div>
                  {!isSuper && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Category Access</span>
                      <button
                        type="button"
                        onClick={() => handleToggleSettingsGroup(group)}
                        className="font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300"
                      >
                        {isAllGroupActive ? 'Deselect All' : 'Select All'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-3.5 space-y-2 flex-1">
                  {group.permissions.map(perm => {
                    const isChecked = isSuper || matrixPermissions.has(perm.code);
                    const colorStyles = {
                      sky: 'text-sky-700 bg-sky-50 border-sky-200',
                      emerald: 'text-emerald-700 bg-emerald-50 border-emerald-200',
                      amber: 'text-amber-700 bg-amber-50 border-amber-200',
                      rose: 'text-rose-700 bg-rose-50 border-rose-200',
                      purple: 'text-purple-700 bg-purple-50 border-purple-200',
                      indigo: 'text-indigo-700 bg-indigo-50 border-indigo-200',
                    }[perm.color];

                    return (
                      <label
                        key={perm.code}
                        className={`flex items-start gap-2.5 p-2 rounded-lg border transition-all ${
                          isChecked
                            ? 'bg-sky-50/40 dark:bg-sky-950/40 border-sky-200/80 dark:border-sky-800/70 shadow-2xs'
                            : 'bg-white dark:bg-slate-900 border-slate-200/60 dark:border-slate-800 hover:bg-slate-50/80 dark:hover:bg-slate-800/60'
                        } ${isSuper ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          disabled={isSuper}
                          checked={isChecked}
                          onChange={() => handleToggleMatrixPerm(perm.code)}
                          className="mt-0.5 rounded text-sky-600 dark:text-sky-400 focus:ring-sky-500 h-4 w-4 border-slate-300 dark:border-slate-700 transition-colors"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              {perm.label}
                            </span>
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono border ${colorStyles}`}>
                              {perm.code}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                            {perm.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ERP & SUPPLY CHAIN GRANULAR PERMISSIONS SECTION */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-slate-50 dark:from-slate-900 to-white dark:to-slate-950">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0 shadow-xs">
              <Package className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  ERP, Warehouse, Purchasing &amp; Production Permissions
                </h3>
                {selectedRoleForMatrix && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/70">
                    Role: {selectedRoleForMatrix.name}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Separate view, create, edit, approve, QC, stock posting, transfer, and verification permissions for ERP workflows.
              </p>
            </div>
          </div>

          {!isReadOnly && (
            <button
              type="button"
              onClick={handleSaveMatrix}
              disabled={isSavingMatrix}
              className="px-4 py-1.5 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors flex items-center gap-1.5 disabled:opacity-50 shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {isSavingMatrix ? 'Saving...' : 'Save Changes'}
            </button>
          )}
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-5 bg-slate-50/40 dark:bg-slate-950/50">
          {ERP_SUPPLY_CHAIN_PERMISSION_GROUPS.map(group => {
            const GroupIcon = group.icon;
            const groupCodes = group.permissions.map(p => p.code);
            const activeInGroup = isSuper
              ? groupCodes.length
              : groupCodes.filter(c => matrixPermissions.has(c)).length;
            const isAllGroupActive = activeInGroup === groupCodes.length;

            return (
              <div
                key={group.id}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col justify-between"
              >
                <div className="p-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-100 dark:border-sky-800/70 flex items-center justify-center shrink-0">
                        <GroupIcon className="w-4 h-4 stroke-[2.2]" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">{group.title}</h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{group.description}</p>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                        isAllGroupActive
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                          : activeInGroup > 0
                          ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800/70'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {activeInGroup}/{groupCodes.length}
                    </span>
                  </div>
                  {!isReadOnly && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Module Access</span>
                      <button
                        type="button"
                        onClick={() => handleToggleSettingsGroup(group)}
                        className="font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300"
                      >
                        {isAllGroupActive ? 'Deselect All' : 'Select All'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-3.5 space-y-2 flex-1">
                  {group.permissions.map(perm => {
                    const isChecked = isSuper || matrixPermissions.has(perm.code);
                    const colorStyles = {
                      sky: 'text-sky-700 bg-sky-50 border-sky-200',
                      emerald: 'text-emerald-700 bg-emerald-50 border-emerald-200',
                      amber: 'text-amber-700 bg-amber-50 border-amber-200',
                      rose: 'text-rose-700 bg-rose-50 border-rose-200',
                      purple: 'text-purple-700 bg-purple-50 border-purple-200',
                      indigo: 'text-indigo-700 bg-indigo-50 border-indigo-200',
                    }[perm.color];

                    return (
                      <label
                        key={perm.code}
                        className={`flex items-start gap-2.5 p-2 rounded-lg border transition-all ${
                          isChecked
                            ? 'bg-sky-50/40 dark:bg-sky-950/40 border-sky-200/80 dark:border-sky-800/70 shadow-2xs'
                            : 'bg-white dark:bg-slate-900 border-slate-200/60 dark:border-slate-800 hover:bg-slate-50/80 dark:hover:bg-slate-800/60'
                        } ${isReadOnly ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          disabled={isReadOnly}
                          checked={isChecked}
                          onChange={() => handleToggleMatrixPerm(perm.code)}
                          className="mt-0.5 rounded text-sky-600 dark:text-sky-400 focus:ring-sky-500 h-4 w-4 border-slate-300 dark:border-slate-700 transition-colors"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              {perm.label}
                            </span>
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono border ${colorStyles}`}>
                              {perm.code}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                            {perm.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ==================================================== */}
      {/* SETTINGS MODULE GRANULAR PERMISSIONS SECTION */}
      {/* ==================================================== */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        {/* Section Header */}
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-slate-50 dark:from-slate-900 to-white dark:to-slate-950">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0 shadow-xs">
              <Settings className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Settings Module Permissions
                </h3>
                {selectedRoleForMatrix && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/70">
                    Role: {selectedRoleForMatrix.name}
                  </span>
                )}
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800">
                  {isSuper
                    ? `${SETTINGS_PERMISSION_GROUPS.flatMap(g => g.permissions).length} / ${SETTINGS_PERMISSION_GROUPS.flatMap(g => g.permissions).length} Granted (Super Admin)`
                    : `${SETTINGS_PERMISSION_GROUPS.flatMap(g => g.permissions).filter(p => matrixPermissions.has(p.code)).length} / ${SETTINGS_PERMISSION_GROUPS.flatMap(g => g.permissions).length} Active`}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Configure granular access control for all 12 Settings categories, sensitive operations, and configuration reset governance.
              </p>
            </div>
          </div>

          {!isSuper && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSelectAllSettings}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors flex items-center gap-1.5"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                Select All Settings
              </button>
              <button
                type="button"
                onClick={handleClearAllSettings}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-slate-700 dark:text-slate-300 hover:text-rose-600 transition-colors flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5" />
                Clear All Settings
              </button>
              <button
                type="button"
                onClick={handleSaveMatrix}
                disabled={isSavingMatrix}
                className="px-4 py-1.5 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {isSavingMatrix ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          )}
        </div>

        {/* Categories Grid */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 bg-slate-50/40 dark:bg-slate-950/50">
          {SETTINGS_PERMISSION_GROUPS.map(group => {
            const GroupIcon = group.icon;
            const groupCodes = group.permissions.map(p => p.code);
            const activeInGroup = isSuper
              ? groupCodes.length
              : groupCodes.filter(c => matrixPermissions.has(c)).length;
            const isAllGroupActive = activeInGroup === groupCodes.length;

            return (
              <div
                key={group.id}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs hover:shadow-xs transition-all overflow-hidden flex flex-col justify-between"
              >
                {/* Category Card Header */}
                <div className="p-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-100 dark:border-sky-800/70 flex items-center justify-center shrink-0">
                        <GroupIcon className="w-4 h-4 stroke-[2.2]" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">{group.title}</h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{group.description}</p>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                        isAllGroupActive
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                          : activeInGroup > 0
                          ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800/70'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {activeInGroup}/{groupCodes.length}
                    </span>
                  </div>

                  {!isSuper && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Category Access</span>
                      <button
                        type="button"
                        onClick={() => handleToggleSettingsGroup(group)}
                        className="font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300"
                      >
                        {isAllGroupActive ? 'Deselect All' : 'Select All'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Permissions List */}
                <div className="p-3.5 space-y-2 flex-1">
                  {group.permissions.map(perm => {
                    const isChecked = isSuper || matrixPermissions.has(perm.code);

                    const colorStyles = {
                      sky: 'text-sky-700 bg-sky-50 border-sky-200',
                      emerald: 'text-emerald-700 bg-emerald-50 border-emerald-200',
                      amber: 'text-amber-700 bg-amber-50 border-amber-200',
                      rose: 'text-rose-700 bg-rose-50 border-rose-200',
                      purple: 'text-purple-700 bg-purple-50 border-purple-200',
                      indigo: 'text-indigo-700 bg-indigo-50 border-indigo-200',
                    }[perm.color];

                    return (
                      <label
                        key={perm.code}
                        className={`flex items-start gap-2.5 p-2 rounded-lg border transition-all ${
                          isChecked
                            ? 'bg-sky-50/40 dark:bg-sky-950/40 border-sky-200/80 dark:border-sky-800/70 shadow-2xs'
                            : 'bg-white dark:bg-slate-900 border-slate-200/60 dark:border-slate-800 hover:bg-slate-50/80 dark:hover:bg-slate-800/60'
                        } ${isSuper ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          disabled={isSuper}
                          checked={isChecked}
                          onChange={() => handleToggleMatrixPerm(perm.code)}
                          className="mt-0.5 rounded text-sky-600 dark:text-sky-400 focus:ring-sky-500 h-4 w-4 border-slate-300 dark:border-slate-700 transition-colors"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              {perm.label}
                            </span>
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono border ${colorStyles}`}>
                              {perm.code}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                            {perm.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Section Footer */}
        <div className="p-4 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>
              Editing permissions (<code>*.edit</code>) never grant reset actions. Assign <code>settings.reset.*</code> explicitly when required.
            </span>
          </div>

          {!isReadOnly && (
            <button
              onClick={handleSaveMatrix}
              disabled={isSavingMatrix}
              className="px-5 py-2 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors disabled:opacity-50 flex items-center gap-1.5 shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {isSavingMatrix ? 'Saving...' : 'Save Changes'}
            </button>
          )}
        </div>
      </div>
      </div>
      )}

      {/* ==================================================== */}
      {/* STEP 4: PERMISSION & MENU CHANGE AUDIT HISTORY */}
      {/* ==================================================== */}
      {(activeConfigTab === 'all' || activeConfigTab === 'audit') && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="p-6 border-b border-slate-100 dark:border-slate-800 bg-linear-to-r from-slate-50 dark:from-slate-900 to-white dark:to-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                <History className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  4. Permission &amp; Menu Audit History
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Chronological record of role creation, status toggles, menu assignments, and permission matrix updates.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setAuditScope('selected')}
                  className={`px-3 py-1.5 font-semibold ${
                    auditScope === 'selected'
                      ? 'bg-sky-600 text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Selected Role
                </button>
                <button
                  type="button"
                  onClick={() => setAuditScope('all')}
                  className={`px-3 py-1.5 font-semibold ${
                    auditScope === 'all'
                      ? 'bg-sky-600 text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  All Roles
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  fetchAuditHistory(auditScope === 'selected' ? selectedRoleForMatrix?.code : undefined)
                }
                disabled={isLoadingAudit}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                title="Refresh Audit History"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAudit ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            {isLoadingAudit ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading audit history...
              </div>
            ) : auditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No permission change records found for this view yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Target</th>
                    <th className="px-4 py-2.5">Actor</th>
                    <th className="px-4 py-2.5">Change Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {auditLogs.slice(0, 50).map(entry => {
                    const prevPerms = new Set(entry.previous_state?.permissions || []);
                    const nextPerms = new Set(entry.new_state?.permissions || []);
                    const addedPerms = Array.from(nextPerms).filter(p => !prevPerms.has(p)).length;
                    const removedPerms = Array.from(prevPerms).filter(p => !nextPerms.has(p)).length;
                    const prevMenus = new Set(entry.previous_state?.menus || []);
                    const nextMenus = new Set(entry.new_state?.menus || []);
                    const addedMenus = Array.from(nextMenus).filter(m => !prevMenus.has(m)).length;
                    const removedMenus = Array.from(prevMenus).filter(m => !nextMenus.has(m)).length;

                    return (
                      <tr key={entry.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 whitespace-nowrap text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                          {entry.created_at ? new Date(entry.created_at).toLocaleString() : '—'}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {entry.action}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {entry.target_code || `${entry.target_type}#${entry.target_id ?? ''}`}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300">
                          {entry.actor_email || 'system'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                          <div>{entry.new_state?.details || 'Updated access configuration'}</div>
                          {(addedPerms > 0 || removedPerms > 0 || addedMenus > 0 || removedMenus > 0) && (
                            <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono">
                              {(addedMenus > 0 || removedMenus > 0) && (
                                <span className="text-sky-700 dark:text-sky-300">
                                  menus: +{addedMenus} / -{removedMenus}
                                </span>
                              )}
                              {(addedPerms > 0 || removedPerms > 0) && (
                                <span className="text-indigo-700 dark:text-indigo-300">
                                  perms: +{addedPerms} / -{removedPerms}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      </>
      )}

      {/* ==================================================== */}
      {/* CREATE ROLE MODAL (Simple Role & Menu Assignment)    */}
      {/* ==================================================== */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in" role="dialog" aria-modal="true">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center font-bold">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Create New System Role</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Enter role details and choose which menus this role can access</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateRoleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-6 space-y-6 overflow-y-auto overflow-x-hidden flex-1 min-h-0">
                {createErrors.general && (
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                    {createErrors.general}
                  </div>
                )}

                {/* Section A – Role Information */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Section A – Role Information
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Role Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Inventory Supervisor"
                        value={createForm.name}
                        onChange={e => {
                          setCreateForm({ ...createForm, name: e.target.value });
                          if (createErrors.name) setCreateErrors(prev => ({ ...prev, name: '' }));
                        }}
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                      {createErrors.name && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{createErrors.name}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Role Type <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <RoleTypeSelect
                        required={false}
                        clearable
                        roleTypes={roleTypesList.length > 0 ? roleTypesList : undefined}
                        value={createForm.role_type}
                        onChange={val => {
                          setCreateForm({ ...createForm, role_type: val });
                          if (createErrors.role_type) setCreateErrors(prev => ({ ...prev, role_type: '' }));
                        }}
                        placeholder="Select Role Type (Optional)"
                        error={createErrors.role_type}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Description <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <textarea
                      rows={2}
                      placeholder="Briefly describe this role's purpose..."
                      value={createForm.description}
                      onChange={e => setCreateForm({ ...createForm, description: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                    <div>
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Status: {createForm.is_active ? 'Active' : 'Inactive'}
                      </span>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {createForm.is_active ? 'Role can be assigned to users' : 'Role is inactive and cannot grant access'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={createForm.is_active}
                      onClick={() => setCreateForm({ ...createForm, is_active: !createForm.is_active })}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        createForm.is_active ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white dark:bg-slate-100 shadow-md ring-0 transition duration-200 ease-in-out ${
                          createForm.is_active ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </section>

                {/* Section B – Menu Assignment */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                        Section B – Menu Assignment
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Select the NEXORA menus this role can access ({createMenus.size} of {allAssignableMenuKeys.length} selected). Action permissions stay managed separately.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCreateMenus(new Set(allAssignableMenuKeys))}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateMenus(new Set())}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        Clear All
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto bg-white dark:bg-slate-950/40">
                    {menuCatalogFlat
                      .filter(item => !item.always_accessible_authenticated && item.is_active !== false)
                      .map(item => {
                        const checked = createMenus.has(item.menu_key);
                        const desc = item.description || getMenuDescription(item.menu_key);
                        const indentClass =
                          item.level === 3 ? 'pl-10' : item.level === 2 ? 'pl-6' : 'pl-3';
                        return (
                          <label
                            key={item.menu_key}
                            className={`flex items-start gap-3 py-2.5 pr-3 ${indentClass} cursor-pointer transition-colors ${
                              checked
                                ? 'bg-sky-50/60 dark:bg-sky-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setCreateMenus(prev => toggleMenuSelection(prev, item.menu_key))}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                {item.label}
                              </div>
                              {desc && (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                                  {desc}
                                </p>
                              )}
                            </div>
                          </label>
                        );
                      })}
                  </div>
                </section>
              </div>

              <div className="shrink-0 px-6 py-4 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingRole}
                  className="px-5 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all disabled:opacity-50"
                >
                  {isSubmittingRole ? 'Saving...' : 'Save Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* EDIT ROLE MODAL                                      */}
      {/* ==================================================== */}
      {isEditModalOpen && activeRoleForEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in" role="dialog" aria-modal="true">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center font-bold">
                  <Edit2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Edit Role Details</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Role ID #{activeRoleForEdit.id} [{activeRoleForEdit.code}]</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditRoleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-6 space-y-5 overflow-y-auto overflow-x-hidden flex-1 min-h-0">
                {editErrors.general && (
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                    {editErrors.general}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Role Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={editForm.name}
                      onChange={e => {
                        setEditForm({ ...editForm, name: e.target.value });
                        if (editErrors.name) setEditErrors(prev => ({ ...prev, name: '' }));
                      }}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                    {editErrors.name && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{editErrors.name}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Role Type <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <RoleTypeSelect
                      required={false}
                      clearable
                      roleTypes={roleTypesList.length > 0 ? roleTypesList : undefined}
                      value={editForm.role_type}
                      onChange={val => {
                        setEditForm({ ...editForm, role_type: val });
                        if (editErrors.role_type) setEditErrors(prev => ({ ...prev, role_type: '' }));
                      }}
                      placeholder="Select Role Type (Optional)"
                      error={editErrors.role_type}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Description <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={2}
                    value={editForm.description}
                    onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Department <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <DepartmentSelect
                      required={false}
                      departments={departmentsList.length > 0 ? departmentsList : undefined}
                      value={editForm.department}
                      onChange={val => {
                        setEditForm({ ...editForm, department: val });
                        if (editErrors.department) setEditErrors(prev => ({ ...prev, department: '' }));
                      }}
                      placeholder="Select Department (Optional)"
                      error={editErrors.department}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Reports To <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <UserReportsToSelect
                      value={editForm.reports_to_user_id}
                      fallbackLabel={editForm.reports_to || null}
                      onChange={(userId, user) => {
                        setEditForm({
                          ...editForm,
                          reports_to_user_id: userId,
                          reports_to: user ? user.name : '',
                        });
                        if (editErrors.reports_to_user_id) setEditErrors(prev => ({ ...prev, reports_to_user_id: '' }));
                      }}
                      placeholder="Select Reporting Person (Optional)"
                      error={editErrors.reports_to_user_id}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Status: {editForm.is_active ? 'Active' : 'Inactive'}
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeRoleForEdit.code === 'super_admin'
                        ? 'Super Admin must remain active'
                        : 'Toggle between Active or Inactive status (takes effect immediately)'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={editForm.is_active}
                    disabled={activeRoleForEdit.code === 'super_admin'}
                    onClick={() => setEditForm({ ...editForm, is_active: !editForm.is_active })}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      activeRoleForEdit.code === 'super_admin' ? 'opacity-50 cursor-not-allowed' : ''
                    } ${editForm.is_active ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'}`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white dark:bg-slate-100 shadow-md ring-0 transition duration-200 ease-in-out ${
                        editForm.is_active ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Menu Assignment */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                        Menu Assignment
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Choose which NEXORA menus this role can access ({editMenus.size} of {allAssignableMenuKeys.length} selected). Action permissions stay managed separately.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditMenus(new Set(allAssignableMenuKeys))}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditMenus(new Set())}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        Clear All
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto bg-white dark:bg-slate-950/40">
                    {menuCatalogFlat
                      .filter(item => !item.always_accessible_authenticated && item.is_active !== false)
                      .map(item => {
                        const checked = editMenus.has(item.menu_key);
                        const desc = item.description || getMenuDescription(item.menu_key);
                        const indentClass =
                          item.level === 3 ? 'pl-10' : item.level === 2 ? 'pl-6' : 'pl-3';
                        return (
                          <label
                            key={item.menu_key}
                            className={`flex items-start gap-3 py-2.5 pr-3 ${indentClass} cursor-pointer transition-colors ${
                              checked
                                ? 'bg-sky-50/60 dark:bg-sky-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setEditMenus(prev => toggleMenuSelection(prev, item.menu_key))}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                {item.label}
                              </div>
                              {desc && (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                                  {desc}
                                </p>
                              )}
                            </div>
                          </label>
                        );
                      })}
                  </div>
                </section>
              </div>

              <div className="shrink-0 px-6 py-4 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingRole}
                  className="px-5 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all disabled:opacity-50"
                >
                  {isSubmittingRole ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* DELETE ROLE MODAL */}
      {/* ==================================================== */}
      {isDeleteModalOpen && activeRoleForDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in" role="dialog" aria-modal="true">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Delete Role?</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Are you sure you want to delete role{' '}
                <strong className="text-slate-800 dark:text-slate-200">{activeRoleForDelete.name}</strong> [{activeRoleForDelete.code}]?
              </p>
              <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-2 font-medium">
                All associated role permissions will be permanently removed. This action cannot be undone.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={isSubmittingRole}
                onClick={() => setIsDeleteModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmittingRole}
                onClick={handleDeleteRole}
                className="px-5 py-2 text-xs font-bold rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-all disabled:opacity-50"
              >
                {isSubmittingRole ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
