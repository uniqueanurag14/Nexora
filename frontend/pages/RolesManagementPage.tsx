import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { Role, Permission, MenuItem } from '../types';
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
  Info,
  Layers,
  Search,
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
  KeyRound,
  ShieldCheck,
  Smartphone,
  Database,
  RotateCcw,
  Download,
  Send,
  FileText,
  CheckSquare,
  Square,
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
      { code: 'settings.reset.setting', label: 'Reset Individual Setting', description: 'Clear database override for single key to restore .env value', color: 'purple' },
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
      { code: 'operations.view', label: 'View Operations & Product BOM', description: 'Inspect operation master standards and product BOM sequences', color: 'sky' },
      { code: 'operations.manage', label: 'Manage Operations & Shifts', description: 'Create/edit operations, BOM sequences, and shifts', color: 'amber' },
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
      { code: 'performance.simulate', label: 'Simulate Hardware Work Events', description: 'Trigger simulated button events for floor testing', color: 'emerald' },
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

export const RolesManagementPage: React.FC<RolesManagementPageProps> = ({
  onNavigate,
  focusSection = 'roles',
}) => {
  const { refreshSession } = useAuth();
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Selected role for permissions matrix
  const [selectedRoleForMatrix, setSelectedRoleForMatrix] = useState<Role | null>(null);
  const [matrixPermissions, setMatrixPermissions] = useState<Set<string>>(new Set());
  const [isSavingMatrix, setIsSavingMatrix] = useState(false);
  const isSuper = selectedRoleForMatrix?.code === 'super_admin';

  // Create Role Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    code: '',
    description: '',
    is_active: true,
  });
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [isSubmittingRole, setIsSubmittingRole] = useState(false);

  // Edit Role Modal
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [activeRoleForEdit, setActiveRoleForEdit] = useState<Role | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    description: '',
    is_active: true,
  });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  // Delete Role Modal
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [activeRoleForDelete, setActiveRoleForDelete] = useState<Role | null>(null);

  // Fetch roles, permissions, menus
  const fetchAllData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [rolesRes, permsRes, menusRes] = await Promise.all([
        api.listRoles(),
        api.listPermissions(),
        api.getNavigationMenu(),
      ]);

      if (rolesRes.success && rolesRes.data) {
        setRoles(rolesRes.data);
        // Default selected role for matrix
        if (!selectedRoleForMatrix && rolesRes.data.length > 0) {
          const defaultRole = rolesRes.data.find(r => r.code === 'admin') || rolesRes.data[0];
          setSelectedRoleForMatrix(defaultRole);
          setMatrixPermissions(new Set(defaultRole.permissions || []));
        } else if (selectedRoleForMatrix) {
          const fresh = rolesRes.data.find(r => r.id === selectedRoleForMatrix.id);
          if (fresh) {
            setSelectedRoleForMatrix(fresh);
            setMatrixPermissions(new Set(fresh.permissions || []));
          }
        }
      } else {
        setError(rolesRes.message || 'Failed to load roles');
      }

      if (permsRes.success && permsRes.data) {
        setPermissions(permsRes.data);
      }

      if (menusRes.success && menusRes.data) {
        setMenuItems(menusRes.data);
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
    if (focusSection === 'access-matrix' && !isLoading) {
      const el = document.getElementById('access-matrix-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [focusSection, isLoading]);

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
      createPerm: 'performance.simulate',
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
      createPerm: 'operations.manage',
      editPerm: 'operations.standard_time.manage',
      deletePerm: 'operations.shifts.manage',
      disablePerm: null,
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

  // Selecting a role for matrix editing
  const handleSelectRole = (role: Role) => {
    setSelectedRoleForMatrix(role);
    setMatrixPermissions(new Set(role.permissions || []));
  };

  // Toggle individual matrix permission (handles .edit / .update legacy alias cleanly)
  const handleToggleMatrixPerm = (permCode?: string | null) => {
    if (!permCode || !selectedRoleForMatrix || selectedRoleForMatrix.code === 'super_admin') return;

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
    if (!selectedRoleForMatrix || selectedRoleForMatrix.code === 'super_admin') return;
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

  // Toggle all permissions within a Settings category
  const handleToggleSettingsGroup = (group: SettingsGroupDefinition) => {
    if (!selectedRoleForMatrix || selectedRoleForMatrix.code === 'super_admin') return;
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
    if (!selectedRoleForMatrix || selectedRoleForMatrix.code === 'super_admin') return;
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
    if (!selectedRoleForMatrix || selectedRoleForMatrix.code === 'super_admin') return;
    setMatrixPermissions(prev => {
      const next = new Set(prev);
      SETTINGS_PERMISSION_GROUPS.forEach(g => {
        g.permissions.forEach(p => next.delete(p.code));
      });
      return next;
    });
  };

  // Save Permissions Matrix to PostgreSQL & immediately sync live UI/session
  const handleSaveMatrix = async () => {
    if (!selectedRoleForMatrix) return;
    if (selectedRoleForMatrix.code === 'super_admin') {
      setSuccessMsg('Super Administrator permanently retains complete unrestricted authorization.');
      return;
    }

    setIsSavingMatrix(true);
    setError(null);
    try {
      const permsArray = Array.from(matrixPermissions);
      const res = await api.updateRolePermissions(selectedRoleForMatrix.code, permsArray);

      if (res.success) {
        setSuccessMsg(`Permissions saved successfully to PostgreSQL for role '${selectedRoleForMatrix.name}'.`);
        setRoles(prev =>
          prev.map(r => (r.id === selectedRoleForMatrix.id ? { ...r, permissions: permsArray } : r))
        );
        setSelectedRoleForMatrix(prev => (prev ? { ...prev, permissions: permsArray } : prev));
        await refreshSession();
        window.dispatchEvent(new Event('nexora:rbac-updated'));
        await fetchAllData();
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setError(res.message || 'Failed to save permissions.');
      }
    } catch {
      setError('Connection failed while saving permissions.');
    } finally {
      setIsSavingMatrix(false);
    }
  };

  // Submit Create Role
  const handleCreateRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (!createForm.name.trim()) {
      errors.name = 'Role name is required.';
    }
    if (!createForm.code.trim()) {
      errors.code = 'Role code or slug is required.';
    } else {
      const slug = createForm.code.trim().toLowerCase().replace(/\s+/g, '_');
      if (roles.some(r => r.code === slug)) {
        errors.code = `Role code '${slug}' already exists.`;
      }
    }

    if (Object.keys(errors).length > 0) {
      setCreateErrors(errors);
      return;
    }

    setIsSubmittingRole(true);
    setCreateErrors({});
    try {
      const slug = createForm.code.trim().toLowerCase().replace(/\s+/g, '_');
      const res = await api.createRole({
        name: createForm.name.trim(),
        code: slug,
        description: createForm.description.trim(),
        is_active: createForm.is_active,
        permissions: [], // Clean empty default per requirement
      });

      if (res.success && res.data) {
        setSuccessMsg(`Role '${res.data.name}' created successfully.`);
        setIsCreateModalOpen(false);
        fetchAllData();
        setSelectedRoleForMatrix(res.data);
        setMatrixPermissions(new Set());
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setCreateErrors({ general: res.message || 'Failed to create role.' });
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

    if (!editForm.name.trim()) {
      setEditErrors({ name: 'Role name cannot be blank.' });
      return;
    }

    setIsSubmittingRole(true);
    setEditErrors({});
    try {
      const res = await api.updateRole(activeRoleForEdit.id, {
        name: editForm.name.trim(),
        description: editForm.description.trim(),
        is_active: editForm.is_active,
      });

      if (res.success && res.data) {
        setSuccessMsg(`Role '${res.data.name}' updated successfully.`);
        setIsEditModalOpen(false);
        await refreshSession();
        window.dispatchEvent(new Event('nexora:rbac-updated'));
        await fetchAllData();
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setEditErrors({ general: res.message || 'Failed to update role.' });
      }
    } catch {
      setEditErrors({ general: 'Server connection failed.' });
    } finally {
      setIsSubmittingRole(false);
    }
  };

  // Toggle Role Status
  const handleToggleRoleStatus = async (role: Role) => {
    if (role.is_system) {
      setError(`System role '${role.name}' cannot be disabled.`);
      setTimeout(() => setError(null), 4000);
      return;
    }

    const nextStatus = !role.is_active;
    try {
      const res = await api.toggleRoleStatus(role.id, nextStatus);
      if (res.success) {
        setSuccessMsg(`Role '${role.name}' ${nextStatus ? 'activated' : 'disabled'}.`);
        await refreshSession();
        window.dispatchEvent(new Event('nexora:rbac-updated'));
        await fetchAllData();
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

  // Delete Role
  const handleDeleteRole = async () => {
    if (!activeRoleForDelete) return;
    setIsSubmittingRole(true);
    try {
      const res = await api.deleteRole(activeRoleForDelete.id);
      if (res.success) {
        setSuccessMsg(`Role '${activeRoleForDelete.name}' deleted successfully.`);
        setIsDeleteModalOpen(false);
        await refreshSession();
        window.dispatchEvent(new Event('nexora:rbac-updated'));
        await fetchAllData();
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
            onClick={fetchAllData}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 shadow-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            onClick={() => {
              setCreateForm({ name: '', code: '', description: '', is_active: true });
              setCreateErrors({});
              setIsCreateModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all shadow-sky-600/20"
          >
            <Plus className="w-4 h-4" />
            Create Role
          </button>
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
            const isSuper = r.code === 'super_admin';

            return (
              <div
                key={r.id}
                onClick={() => handleSelectRole(r)}
                className={`p-5 rounded-2xl border transition-all cursor-pointer relative flex flex-col justify-between ${
                  isSelected
                    ? 'bg-sky-50/60 dark:bg-sky-950/40 border-sky-400 ring-2 ring-sky-400/20 shadow-md'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-600 hover:shadow-xs'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                          isSuper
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
                        <span className="font-mono text-[10px] text-slate-400 block mt-0.5 truncate">[{r.code}]</span>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center">
                      {isSuper ? (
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
                    </div>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 line-clamp-2 leading-relaxed">
                    {r.description || 'No description provided.'}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100/80 dark:border-slate-800 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{r.user_count ?? 0}</span> User(s)
                    <span>•</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {isSuper ? 'Full Access' : `${r.permissions?.length || 0} Perms`}
                    </span>
                  </div>

                  <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                    {!isSuper && (
                      <button
                        onClick={() => {
                          setActiveRoleForEdit(r);
                          setEditForm({
                            name: r.name,
                            description: r.description,
                            is_active: r.is_active,
                          });
                          setIsEditModalOpen(true);
                        }}
                        className="p-1 rounded-md text-slate-400 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Edit Role"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {!r.is_system && (
                      <>
                        <button
                          onClick={() => handleToggleRoleStatus(r)}
                          className={`p-1 rounded-md transition-colors ${
                            r.is_active ? 'text-slate-400 hover:text-amber-600' : 'text-slate-400 hover:text-emerald-600'
                          }`}
                          title={r.is_active ? 'Deactivate Role' : 'Activate Role'}
                        >
                          {r.is_active ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        </button>

                        <button
                          onClick={() => {
                            setActiveRoleForDelete(r);
                            setIsDeleteModalOpen(true);
                          }}
                          disabled={(r.user_count ?? 0) > 0}
                          className={`p-1 rounded-md transition-colors ${
                            (r.user_count ?? 0) > 0
                              ? 'opacity-30 cursor-not-allowed text-slate-300'
                              : 'text-slate-400 hover:text-rose-600'
                          }`}
                          title={
                            (r.user_count ?? 0) > 0
                              ? 'Cannot delete role with assigned users'
                              : 'Delete Role'
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ==================================================== */}
      {/* SECTION 2: MENU ITEMS & ACTION PERMISSIONS MATRIX (Section 8) */}
      {/* ==================================================== */}
      <div
        id="access-matrix-section"
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden scroll-mt-20"
      >
        {/* Matrix Header */}
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 bg-linear-to-r from-slate-50 dark:from-slate-900 to-white dark:to-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Key className="w-5 h-5 text-sky-600 dark:text-sky-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {focusSection === 'access-matrix'
                  ? 'Access Management & Permission Matrix'
                  : 'Menu Items & Action Permissions Matrix'}
              </h2>
              {selectedRoleForMatrix && (
                <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60">
                  Target Role: {selectedRoleForMatrix.name}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Select allowed menu items and distinct actions (View, Create, Edit, Delete, Disable) for this role.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {selectedRoleForMatrix?.code === 'super_admin' ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70 text-xs font-bold">
                <Lock className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                Super Admin Has Complete Unrestricted Access
              </div>
            ) : (
              <button
                onClick={handleSaveMatrix}
                disabled={isSavingMatrix || !selectedRoleForMatrix}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all shadow-sky-600/20 disabled:opacity-50"
              >
                <Save className={`w-3.5 h-3.5 ${isSavingMatrix ? 'animate-spin' : ''}`} />
                {isSavingMatrix ? 'Saving to Database...' : 'Save Permission Matrix'}
              </button>
            )}
          </div>
        </div>

        {/* Matrix Guidelines Banner */}
        <div className="px-6 py-3 bg-amber-50/60 dark:bg-amber-950/40 border-b border-amber-100 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Granular RBAC Rules:</strong> View, Create, Edit, Delete, and Disable are independent permissions. Selecting View does not automatically grant Create, Edit, or Delete.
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
                        <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                          Base code: {row.viewPerm}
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

          {selectedRoleForMatrix?.code !== 'super_admin' && (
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

      {/* ==================================================== */}
      {/* WORKFORCE, BI & DASHBOARD GRANULAR PERMISSIONS SECTION */}
      {/* ==================================================== */}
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
              Users granted access to any settings category will see the Settings expandable menu in the left sidebar.
            </span>
          </div>

          {!isSuper && (
            <button
              onClick={handleSaveMatrix}
              disabled={isSavingMatrix}
              className="px-5 py-2 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors disabled:opacity-50 flex items-center gap-1.5 shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {isSavingMatrix ? 'Saving...' : 'Save All Settings Permissions'}
            </button>
          )}
        </div>
      </div>

      {/* ==================================================== */}
      {/* CREATE ROLE MODAL (Section 5) */}
      {/* ==================================================== */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center font-bold">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Create New System Role</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Define a custom organizational role and code</p>
                </div>
              </div>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateRoleSubmit} className="p-6 space-y-4">
              {createErrors.general && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                  {createErrors.general}
                </div>
              )}

              <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-100 dark:border-sky-800/70 text-xs text-sky-800 dark:text-sky-300 flex items-start gap-2">
                <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <span>
                  Creating a role does not automatically grant permissions. You will configure its menu and action matrix on the main screen.
                </span>
              </div>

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
                    const name = e.target.value;
                    const autoSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
                    setCreateForm({
                      ...createForm,
                      name,
                      code: createForm.code ? createForm.code : autoSlug,
                    });
                  }}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
                {createErrors.name && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{createErrors.name}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Role Code / Slug <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. inventory_supervisor"
                  value={createForm.code}
                  onChange={e => setCreateForm({ ...createForm, code: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 font-mono focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
                {createErrors.code && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{createErrors.code}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  placeholder="Describe the functional responsibilities of this role..."
                  value={createForm.description}
                  onChange={e => setCreateForm({ ...createForm, description: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Active Role Status</span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Can be assigned to users immediately</p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateForm({ ...createForm, is_active: !createForm.is_active })}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    createForm.is_active ? 'bg-sky-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white dark:bg-slate-900 shadow-md ring-0 transition duration-200 ease-in-out ${
                      createForm.is_active ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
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
                  {isSubmittingRole ? 'Saving...' : 'Create Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* EDIT ROLE MODAL */}
      {/* ==================================================== */}
      {isEditModalOpen && activeRoleForEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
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
                onClick={() => setIsEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditRoleSubmit} className="p-6 space-y-4">
              {editErrors.general && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                  {editErrors.general}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Role Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
                {editErrors.name && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{editErrors.name}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={editForm.description}
                  onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Role Status</span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeRoleForEdit.is_system
                      ? 'System roles must remain active'
                      : 'Toggle between Active or Disabled status'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={activeRoleForEdit.is_system}
                  onClick={() => setEditForm({ ...editForm, is_active: !editForm.is_active })}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    activeRoleForEdit.is_system ? 'opacity-50 cursor-not-allowed' : ''
                  } ${editForm.is_active ? 'bg-sky-600' : 'bg-slate-300'}`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white dark:bg-slate-900 shadow-md ring-0 transition duration-200 ease-in-out ${
                      editForm.is_active ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Delete Role</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Are you sure you want to delete role{' '}
                <strong className="text-slate-800 dark:text-slate-200">{activeRoleForDelete.name}</strong> [{activeRoleForDelete.code}]?
              </p>
              <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-2 font-medium">
                All associated role permissions will be permanently purged from PostgreSQL.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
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
                {isSubmittingRole ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
