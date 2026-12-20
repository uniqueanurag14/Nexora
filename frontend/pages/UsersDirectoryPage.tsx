import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { User, Role, RbacMenuCatalogItem } from '../types';
import { UserAvatar } from '../components/UserAvatar';
import { getDisplayName } from '../utils/userUtils';
import {
  Users,
  Shield,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Plus,
  Search,
  Filter,
  Edit2,
  Trash2,
  Eye,
  AlertTriangle,
  Lock,
  Mail,
  Building,
  KeyRound,
  X,
  Info,
  UserCheck,
  Send,
  Key,
  FolderTree,
  Link2,
  Clock,
} from 'lucide-react';
import { DepartmentSelect } from '../components/DepartmentSelect';
import { RoleTypeSelect } from '../components/RoleTypeSelect';
import { UserReportsToSelect } from '../components/UserReportsToSelect';
import { useConfirm } from '../context/ConfirmDialogContext';

interface UsersDirectoryPageProps {
  onNavigate?: (route: string) => void;
}

const getUserRolesList = (u: User): string[] => {
  if (Array.isArray(u.roles)) {
    return u.roles.map(r => String(r || '').trim()).filter(Boolean);
  }
  return u.role && u.role.trim() ? [u.role.trim()] : [];
};

const getUserStatus = (u: User): 'pending_activation' | 'active' | 'disabled' | 'locked' => {
  if (
    u.account_status === 'pending_activation' ||
    u.account_status === 'active' ||
    u.account_status === 'disabled' ||
    u.account_status === 'locked'
  ) {
    return u.account_status;
  }
  if (u.is_locked) return 'locked';
  if (u.is_active) return 'active';
  if (u.is_verified) return 'disabled';
  return 'pending_activation';
};

const formatPermissionLabel = (code: string): string =>
  code
    .split('.')
    .map(part =>
      part
        .split('_')
        .map(w => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
        .join(' ')
    )
    .join(' — ');

export const UsersDirectoryPage: React.FC<UsersDirectoryPageProps> = ({ onNavigate }) => {
  const { user: currentUser, refreshSession, hasPermission, hasAnyPermission } = useAuth();
  const { confirm } = useConfirm();
  const canCreateUser = hasPermission('users.create');
  const canEditUser = hasPermission('users.edit');
  const canDeleteUser = hasPermission('users.delete');
  const canDisableUser = hasPermission('users.disable');
  const canEnableUser = hasPermission('users.enable') || canDisableUser;
  const canManageAccess = hasAnyPermission(['permissions.assign', 'roles.edit']);

  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [menuCatalogMap, setMenuCatalogMap] = useState<Map<string, RbacMenuCatalogItem>>(new Map());
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Search and filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState('all');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('all');

  // Modal states
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [activeUser, setActiveUser] = useState<User | null>(null);

  // Form states for Create User
  const [createForm, setCreateForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    password: '',
    phone: '',
    department: '',
    role_type: '',
    reports_to_user_id: null as number | null,
    profile_picture: '',
    roles: [] as string[],
    is_active: true,
  });
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form states for Edit User
  const [editForm, setEditForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    phone: '',
    department: '',
    role_type: '',
    reports_to_user_id: null as number | null,
    profile_picture: '',
    roles: [] as string[],
    is_active: true,
  });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  const fetchData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [usersRes, rolesRes, menuRes] = await Promise.all([
        api.listUsers(),
        api.listRoles().catch(() => ({ success: false, message: '', data: undefined })),
        api.getRbacMenuCatalog().catch(() => ({ success: false, message: '', data: undefined })),
      ]);

      if (usersRes.success && usersRes.data) {
        setUsers(usersRes.data);
      } else {
        setError(usersRes.message || 'Failed to fetch users');
      }

      if (rolesRes.success && rolesRes.data) {
        setRoles(rolesRes.data);
      }

      if (menuRes.success && menuRes.data?.flat) {
        const map = new Map<string, RbacMenuCatalogItem>();
        menuRes.data.flat.forEach(item => map.set(item.menu_key, item));
        setMenuCatalogMap(map);
      }
    } catch {
      setError('Failed to fetch data from the server.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Filtered users calculation
  const filteredUsers = useMemo(() => {
    return users.filter(user => {
      // Role filter
      if (selectedRoleFilter !== 'all') {
        const userRoles = getUserRolesList(user);
        if (selectedRoleFilter === '__none__') {
          if (userRoles.length > 0) return false;
        } else if (!userRoles.includes(selectedRoleFilter)) {
          return false;
        }
      }

      // Status filter
      if (selectedStatusFilter !== 'all') {
        if (getUserStatus(user) !== selectedStatusFilter) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const fullName = `${user.first_name || ''} ${user.last_name || ''}`.toLowerCase();
        const email = (user.email || '').toLowerCase();
        const dept = (user.department || '').toLowerCase();
        const role = (user.role || '').toLowerCase();

        return fullName.includes(q) || email.includes(q) || dept.includes(q) || role.includes(q);
      }

      return true;
    });
  }, [users, searchQuery, selectedRoleFilter, selectedStatusFilter]);

  // Handle open create modal (default deny: 0 roles)
  const handleOpenCreateModal = () => {
    setCreateForm({
      first_name: '',
      last_name: '',
      email: '',
      password: '',
      phone: '',
      department: '',
      role_type: '',
      reports_to_user_id: null,
      profile_picture: '',
      roles: [],
      is_active: true,
    });
    setCreateErrors({});
    setIsCreateModalOpen(true);
  };

  // Handle open edit modal (preserve exact assigned roles, including 0 roles)
  const handleOpenEditModal = (user: User) => {
    setActiveUser(user);
    setEditForm({
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      email: user.email || '',
      phone: user.phone || '',
      department: user.department || '',
      role_type: user.role_type || '',
      reports_to_user_id: user.reports_to_user_id ?? null,
      profile_picture: user.profile_picture || '',
      roles: getUserRolesList(user),
      is_active: user.is_active,
    });
    setEditErrors({});
    setIsEditModalOpen(true);
  };

  // Handle open view modal
  const handleOpenViewModal = (user: User) => {
    setActiveUser(user);
    setIsViewModalOpen(true);
  };

  // Handle open delete modal
  const handleOpenDeleteModal = (user: User) => {
    setActiveUser(user);
    setIsDeleteModalOpen(true);
  };

  // Validation helper
  const validateUserData = (data: {
    first_name: string;
    last_name: string;
    email: string;
    department: string;
    role_type: string;
    roles: string[];
    password?: string;
  }, isCreate = false) => {
    const errors: Record<string, string> = {};

    if (!data.first_name.trim()) {
      errors.first_name = 'First name is required.';
    } else if (data.first_name.trim().length < 2) {
      errors.first_name = 'First name must be at least 2 characters.';
    }

    if (!data.last_name.trim()) {
      errors.last_name = 'Last name is required.';
    } else if (data.last_name.trim().length < 2) {
      errors.last_name = 'Last name must be at least 2 characters.';
    }

    if (!data.email.trim()) {
      errors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) {
      errors.email = 'Please provide a valid email format (e.g. employee@company.com).';
    }

    if (!data.department.trim()) {
      errors.department = 'Please select a department.';
    }

    if (!data.role_type.trim()) {
      errors.role_type = 'Please select a Role Type.';
    }

    // 0 roles is intentionally permitted under deny-by-default RBAC policy.

    if (isCreate) {
      if (data.password && data.password.length < 8) {
        errors.password = 'Password must be at least 8 characters long.';
      }
    }

    return errors;
  };

  // Submit Create User
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors = validateUserData(createForm, true);
    if (Object.keys(errors).length > 0) {
      setCreateErrors(errors);
      return;
    }

    setIsSubmitting(true);
    setCreateErrors({});
    try {
      const res = await api.createUser({
        first_name: createForm.first_name.trim(),
        last_name: createForm.last_name.trim(),
        email: createForm.email.trim().toLowerCase(),
        password: undefined,
        role: createForm.roles[0] || '',
        roles: createForm.roles,
        phone: createForm.phone.trim(),
        department: createForm.department.trim(),
        role_type: createForm.role_type.trim(),
        reports_to_user_id: createForm.reports_to_user_id ?? null,
        profile_picture: createForm.profile_picture?.trim() || undefined,
        is_active: false,
      });

      if (res.success && res.data) {
        const meta = res as typeof res & {
          email_delivered?: boolean;
          email_error?: string | null;
          missing_email_settings?: string[];
        };
        const dataMeta = res.data as typeof res.data & {
          email_delivered?: boolean;
          email_error?: string | null;
          missing_email_settings?: string[];
        };
        const delivered = meta.email_delivered ?? dataMeta.email_delivered;
        const emailError = meta.email_error ?? dataMeta.email_error;
        const missingSettings = meta.missing_email_settings ?? dataMeta.missing_email_settings;
        setIsCreateModalOpen(false);
        fetchData();
        if (delivered !== true) {
          const missing = missingSettings?.length
            ? ` Missing settings: ${missingSettings.join(', ')}.`
            : '';
          setSuccessMsg(null);
          setError(
            `Account for ${res.data.first_name} ${res.data.last_name} was saved as Pending Activation, but the activation email could not be delivered.${emailError ? ` ${emailError}.` : ''}${missing}`
          );
        } else {
          setSuccessMsg(
            `User ${res.data.first_name} ${res.data.last_name} created as Pending Activation. An activation email has been sent to ${res.data.email}.`
          );
          setTimeout(() => setSuccessMsg(null), 5000);
        }
      } else {
        if (res.errors) {
          const errMap: Record<string, string> = {};
          res.errors.forEach(err => {
            errMap[err.field] = err.message;
          });
          setCreateErrors(errMap);
        } else {
          setCreateErrors({ general: res.message || 'Failed to create user.' });
        }
      }
    } catch {
      setCreateErrors({ general: 'Server connection failed.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Edit User
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser) return;

    const errors = validateUserData(editForm, false);
    if (Object.keys(errors).length > 0) {
      setEditErrors(errors);
      return;
    }

    setIsSubmitting(true);
    setEditErrors({});
    try {
      const res = await api.updateUser(activeUser.id, {
        first_name: editForm.first_name.trim(),
        last_name: editForm.last_name.trim(),
        email: editForm.email.trim().toLowerCase(),
        role: editForm.roles[0] || '',
        roles: editForm.roles,
        phone: editForm.phone.trim(),
        department: editForm.department.trim(),
        role_type: editForm.role_type.trim(),
        reports_to_user_id: editForm.reports_to_user_id ?? null,
        profile_picture: editForm.profile_picture?.trim() || '',
        is_active: editForm.is_active,
      });

      if (res.success && res.data) {
        setSuccessMsg(`User ${res.data.first_name} ${res.data.last_name} updated successfully.`);
        setIsEditModalOpen(false);
        if (currentUser && activeUser.id === currentUser.id) {
          await refreshSession({ silent: true });
        }
        window.dispatchEvent(new CustomEvent('nexora:rbac-updated'));
        fetchData();
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        if (res.errors) {
          const errMap: Record<string, string> = {};
          res.errors.forEach(err => {
            errMap[err.field] = err.message;
          });
          setEditErrors(errMap);
        } else {
          setEditErrors({ general: res.message || 'Failed to update user.' });
        }
      }
    } catch {
      setEditErrors({ general: 'Server connection failed.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Toggle User Status (always confirmed before disabling or enabling)
  const handleToggleStatus = async (user: User) => {
    const nextStatus = !user.is_active;
    const displayName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email;
    const ok = await confirm({
      title: nextStatus ? 'Enable User?' : 'Disable User?',
      message: nextStatus
        ? `Are you sure you want to enable ${displayName} (${user.email})?`
        : `Are you sure you want to disable ${displayName} (${user.email})?`,
      secondaryMessage: nextStatus
        ? 'The user will be able to sign in again using their existing account credentials.'
        : 'The user will lose access immediately and any active sessions will be signed out. You can re-enable the account later.',
      variant: nextStatus ? 'success' : 'warning',
      cancelLabel: 'Cancel',
      confirmLabel: nextStatus ? 'Yes, Enable' : 'Yes, Disable',
    });
    if (!ok) return;

    try {
      const res = await api.toggleUserStatus(user.id, nextStatus);
      if (res.success) {
        setSuccessMsg(`User ${displayName} ${nextStatus ? 'enabled' : 'disabled'}.`);
        fetchData();
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setError(res.message);
        setTimeout(() => setError(null), 5000);
      }
    } catch {
      setError('Failed to update user status.');
      setTimeout(() => setError(null), 5000);
    }
  };

  // Delete User
  const handleDeleteUser = async () => {
    if (!activeUser || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await api.deleteUser(activeUser.id);
      if (res.success) {
        setSuccessMsg(`User ${activeUser.first_name} ${activeUser.last_name} deleted successfully.`);
        setIsDeleteModalOpen(false);
        fetchData();
        setTimeout(() => setSuccessMsg(null), 4000);
      } else {
        setError(res.message);
        setIsDeleteModalOpen(false);
        setTimeout(() => setError(null), 5000);
      }
    } catch {
      setError('Failed to delete user.');
      setIsDeleteModalOpen(false);
      setTimeout(() => setError(null), 5000);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdminResetPassword = async (targetUser: User) => {
    const ok = await confirm({
      title: 'Send Password Reset Email?',
      message: `Generate and dispatch an official password reset email to ${targetUser.email}?`,
      variant: 'info',
      cancelLabel: 'Cancel',
      confirmLabel: 'Send Reset Email',
    });
    if (!ok) return;
    try {
      const res = await api.adminResetUserPassword(targetUser.id);
      if (res.success) {
        setSuccessMsg(res.message || `Password reset link dispatched to ${targetUser.email}.`);
        setTimeout(() => setSuccessMsg(null), 5000);
      } else {
        setError(res.message || 'Failed to dispatch reset link.');
        setTimeout(() => setError(null), 5000);
      }
    } catch {
      setError('Network error while requesting password reset.');
      setTimeout(() => setError(null), 5000);
    }
  };

  const handleResendActivation = async (targetUser: User) => {
    const ok = await confirm({
      title: 'Resend Activation Email?',
      message: `Resend the account activation email to ${targetUser.email}?`,
      variant: 'info',
      cancelLabel: 'Cancel',
      confirmLabel: 'Resend Email',
    });
    if (!ok) return;
    try {
      const res = await api.resendUserActivation(targetUser.id);
      const delivered = res.email_delivered ?? res.data?.email_delivered;
      const emailErr = res.email_error ?? res.data?.email_error;
      const missing = res.missing_email_settings ?? res.data?.missing_email_settings;
      if (res.success && delivered !== false) {
        setSuccessMsg(res.message || `Activation email resent to ${targetUser.email}.`);
        fetchData();
        setTimeout(() => setSuccessMsg(null), 5000);
      } else {
        const missingText = missing?.length ? ` Missing settings: ${missing.join(', ')}.` : '';
        setError(
          res.message ||
            emailErr ||
            `Activation email could not be delivered to ${targetUser.email}.${missingText}`
        );
        setTimeout(() => setError(null), 7000);
      }
    } catch {
      setError('Network error while resending activation email.');
      setTimeout(() => setError(null), 5000);
    }
  };

  const handleGenerateActivationLink = async (targetUser: User) => {
    const ok = await confirm({
      title: 'Generate Replacement Activation Link?',
      message: `Generate and email a replacement activation link to ${targetUser.email}?`,
      secondaryMessage: 'Any previous unused activation link for this user will immediately stop working.',
      variant: 'warning',
      cancelLabel: 'Cancel',
      confirmLabel: 'Generate Link',
    });
    if (!ok) return;
    try {
      const res = await api.generateActivationLink(targetUser.id);
      const delivered = res.email_delivered ?? res.data?.email_delivered;
      const emailErr = res.email_error ?? res.data?.email_error;
      const missing = res.missing_email_settings ?? res.data?.missing_email_settings;
      if (res.success && delivered !== false) {
        setSuccessMsg(res.message || `A replacement activation link has been emailed to ${targetUser.email}. Previous links are now invalid.`);
        fetchData();
        setTimeout(() => setSuccessMsg(null), 5000);
      } else {
        const missingText = missing?.length ? ` Missing settings: ${missing.join(', ')}.` : '';
        setError(
          res.message ||
            emailErr ||
            `Replacement activation link could not be emailed to ${targetUser.email}.${missingText}`
        );
        setTimeout(() => setError(null), 7000);
      }
    } catch {
      setError('Network error while generating replacement activation link.');
      setTimeout(() => setError(null), 5000);
    }
  };

  const isLastSuperAdmin = (user: User) => {
    const userRoles = getUserRolesList(user);
    if (!userRoles.includes('super_admin')) {
      return false;
    }
    const activeSupers = users.filter(u => u.is_active && getUserRolesList(u).includes('super_admin'));
    return activeSupers.length <= 1;
  };

  const renderEffectiveAccessPreview = useCallback(
    (selectedRoleCodes: string[]) => {
      const normalized = selectedRoleCodes.map(c => c.trim()).filter(Boolean);
      const selectedRoleObjs = normalized
        .map(code => roles.find(r => r.code === code))
        .filter((r): r is Role => Boolean(r));
      const activeRoleObjs = selectedRoleObjs.filter(r => r.code === 'super_admin' || r.is_active);
      const hasSuper = activeRoleObjs.some(r => r.code === 'super_admin');

      if (hasSuper) {
        return (
          <div className="p-3 rounded-xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/60 text-xs text-purple-900 dark:text-purple-200 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
              Effective Access Preview: Unrestricted (Super Admin)
            </div>
            <p className="text-[11px] text-purple-700 dark:text-purple-300">
              Full access to all navigation menus, pages, APIs, and administrative actions.
            </p>
          </div>
        );
      }

      if (activeRoleObjs.length === 0) {
        return (
          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Effective Access Preview: Deny All Operational Access
            </div>
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              {normalized.length === 0
                ? 'No role assigned. This user can only access My Profile and Change Password.'
                : 'All assigned roles are currently disabled. This user can only access My Profile and Change Password.'}
            </p>
          </div>
        );
      }

      const menuSet = new Set<string>();
      const permSet = new Set<string>();
      activeRoleObjs.forEach(r => {
        (r.menus || []).forEach(m => menuSet.add(m));
        (r.permissions || []).forEach(p => permSet.add(p));
      });
      const menuList = Array.from(menuSet).sort();
      const permList = Array.from(permSet).sort();

      return (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <FolderTree className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              Effective Access Preview ({activeRoleObjs.length} Active Role{activeRoleObjs.length !== 1 ? 's' : ''})
            </span>
            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              {menuList.length} menu{menuList.length !== 1 ? 's' : ''} • {permList.length} permission{permList.length !== 1 ? 's' : ''}
            </span>
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1">
              <FolderTree className="w-3 h-3" /> Assigned Menus
            </div>
            {menuList.length === 0 ? (
              <p className="text-[11px] italic text-slate-400">None assigned (My Profile &amp; Change Password remain accessible).</p>
            ) : (
              <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto pr-1">
                {menuList.map(key => {
                  const meta = menuCatalogMap.get(key);
                  return (
                    <span
                      key={key}
                      className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60"
                      title={key}
                    >
                      {meta ? meta.label : key}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1">
              <Key className="w-3 h-3" /> Effective Permissions
            </div>
            {permList.length === 0 ? (
              <p className="text-[11px] italic text-slate-400">No page or action permissions granted yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pr-1">
                {permList.map(code => (
                  <span
                    key={code}
                    className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                  >
                    {formatPermissionLabel(code)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    },
    [roles, menuCatalogMap]
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
              <Users className="w-7 h-7 text-sky-600 dark:text-sky-400" />
              User & Employee Management
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300">
              {filteredUsers.length} Account{filteredUsers.length !== 1 ? 's' : ''}
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage employee and administrator accounts, activation status, assigned roles, and individual access.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={fetchData}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 shadow-xs transition-colors disabled:opacity-50"
            title="Refresh database records"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {canCreateUser && (
            <button
              onClick={handleOpenCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all shadow-sky-600/20 hover:shadow-sky-600/30"
            >
              <Plus className="w-4 h-4" />
              Create User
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

      {/* Search and Filters Bar */}
      <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row gap-3 items-center justify-between">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by First Name, Last Name, email..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full pl-9.5 pr-4 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-colors bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <span>Role:</span>
            <select
              value={selectedRoleFilter}
              onChange={e => setSelectedRoleFilter(e.target.value)}
              className="py-1.5 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
            >
              <option value="all">All Roles</option>
              <option value="__none__">No Role Assigned</option>
              {roles.map(r => (
                <option key={r.id} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
            <span>Status:</span>
            <select
              value={selectedStatusFilter}
              onChange={e => setSelectedStatusFilter(e.target.value)}
              className="py-1.5 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
            >
              <option value="all">All Statuses</option>
              <option value="pending_activation">Pending Activation</option>
              <option value="active">Active Accounts</option>
              <option value="disabled">Disabled Accounts</option>
              <option value="locked">Locked Accounts</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Table */}
      {isLoading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500 dark:text-slate-400 flex flex-col items-center justify-center gap-3 shadow-xs">
          <div className="w-7 h-7 border-2 border-sky-600 border-t-transparent rounded-full animate-spin" />
          <span className="font-medium text-slate-600 dark:text-slate-300">Loading user accounts...</span>
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center shadow-xs space-y-4">
          <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">No User Accounts Found</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
              {searchQuery || selectedRoleFilter !== 'all' || selectedStatusFilter !== 'all'
                ? 'No users match the currently applied filter or search criteria.'
                : 'No users have been created yet. Create a user to get started.'}
            </p>
          </div>
          {(searchQuery || selectedRoleFilter !== 'all' || selectedStatusFilter !== 'all') && (
            <button
              onClick={() => {
                setSearchQuery('');
                setSelectedRoleFilter('all');
                setSelectedStatusFilter('all');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors"
            >
              Clear Filters
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">
                  <th className="px-4 py-3.5">User / Person</th>
                  <th className="px-3.5 py-3.5">Email Address</th>
                  <th className="px-3.5 py-3.5">Assigned Roles</th>
                  <th className="px-3 py-3.5">Department</th>
                  <th className="px-3 py-3.5">Account Status</th>
                  <th className="px-3 py-3.5">Last Login</th>
                  <th className="px-4 py-3.5 text-right sticky right-0 bg-slate-50/95 dark:bg-slate-950/50 backdrop-blur-xs shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                {filteredUsers.map(u => {
                  const userRoles = getUserRolesList(u);
                  const activeUserRoles = userRoles.filter(code => {
                    if (code === 'super_admin') return true;
                    const rObj = roles.find(r => r.code === code);
                    return rObj ? rObj.is_active : true;
                  });
                  const isProtectedSuper = isLastSuperAdmin(u);

                  return (
                    <tr key={u.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/60 transition-colors">
                      {/* Name with separate First and Last Name badges */}
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar user={u} size="sm" shape="circle" className="w-8 h-8 rounded-full shrink-0 shadow-xs" />
                          <div>
                            <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <span>{getDisplayName(u)}</span>
                              {userRoles.includes('super_admin') && (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70 tracking-wide" title="System Super Administrator">
                                  SUPER
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-normal">
                              First: <span className="font-semibold text-slate-600 dark:text-slate-300">{u.first_name}</span> | Last: <span className="font-semibold text-slate-600 dark:text-slate-300">{u.last_name}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Email */}
                      <td className="px-3.5 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="font-mono text-slate-700 dark:text-slate-300 text-[11px]">{u.email}</span>
                        </div>
                      </td>

                      {/* Assigned Roles */}
                      <td className="px-3.5 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {userRoles.length === 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold tracking-tight whitespace-nowrap bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                              <Lock className="w-2.5 h-2.5" />
                              No Role Assigned
                            </span>
                          ) : (
                            <>
                              {userRoles.map(rCode => {
                                const roleObj = roles.find(r => r.code === rCode);
                                const roleName = roleObj ? roleObj.name : rCode.replace(/_/g, ' ');
                                const isInactiveRole = roleObj && rCode !== 'super_admin' && !roleObj.is_active;
                                return (
                                  <span
                                    key={rCode}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold tracking-tight uppercase whitespace-nowrap ${
                                      isInactiveRole
                                        ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-400 border border-slate-200 dark:border-slate-700 line-through'
                                        : rCode === 'super_admin'
                                        ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70'
                                        : 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800/70'
                                    }`}
                                    title={isInactiveRole ? 'Assigned role is currently disabled' : roleName}
                                  >
                                    <Shield className="w-2.5 h-2.5" />
                                    {roleName}
                                    {isInactiveRole && <span className="no-underline normal-case font-semibold">(Inactive)</span>}
                                  </span>
                                );
                              })}
                              {activeUserRoles.length === 0 && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                                  No Active Role
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </td>

                      {/* Department */}
                      <td className="px-3 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <Building className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>{u.department || '—'}</span>
                        </div>
                      </td>

                      {/* Status */}
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        {(() => {
                          const status = getUserStatus(u);
                          const badge =
                            status === 'active' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 px-2.5 py-0.5 rounded-full font-bold text-[10px]">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                Active
                              </span>
                            ) : status === 'pending_activation' ? (
                              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-2.5 py-0.5 rounded-full font-bold text-[10px]">
                                <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                Pending Activation
                              </span>
                            ) : status === 'locked' ? (
                              <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 px-2.5 py-0.5 rounded-full font-bold text-[10px]">
                                <Lock className="w-3 h-3 text-rose-600 dark:text-rose-400" />
                                Locked
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2.5 py-0.5 rounded-full font-bold text-[10px]">
                                <XCircle className="w-3 h-3 text-slate-400" />
                                Disabled
                              </span>
                            );
                          const subtext = u.activated_at
                            ? `Activated ${new Date(u.activated_at).toLocaleDateString()}`
                            : status === 'pending_activation' && u.activation_email_sent_at
                            ? `Email sent ${new Date(u.activation_email_sent_at).toLocaleDateString()}`
                            : null;
                          return (
                            <div className="space-y-0.5">
                              {badge}
                              {subtext && (
                                <div className="text-[10px] text-slate-400 font-normal">{subtext}</div>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Last Login */}
                      <td className="px-3 py-3.5 text-slate-500 dark:text-slate-400 text-[11px] whitespace-nowrap">
                        {u.last_login_at
                          ? new Date(u.last_login_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
                          : <span className="italic text-slate-400">Never</span>}
                      </td>

                      {/* Sticky Actions */}
                      <td className="px-4 py-3.5 text-right whitespace-nowrap sticky right-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">
                        <div className="inline-flex items-center gap-1 justify-end">
                          <button
                            onClick={() => handleOpenViewModal(u)}
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="View User Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {canEditUser && (
                            <button
                              onClick={() => handleOpenEditModal(u)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/60 border border-sky-200 dark:border-sky-800/70 transition-colors"
                              title="Edit User Details & Roles"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          )}

                          {canManageAccess && onNavigate && (
                            <button
                              onClick={() => onNavigate(`/access-management?userId=${u.id}`)}
                              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition-colors"
                              title="Manage Individual Access & Scope"
                            >
                              <Shield className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canEditUser && getUserStatus(u) !== 'pending_activation' && (
                            <button
                              onClick={() => handleAdminResetPassword(u)}
                              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/60 transition-colors"
                              title="Send Password Reset Email to User"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canEditUser && getUserStatus(u) === 'pending_activation' && (
                            <>
                              <button
                                onClick={() => handleResendActivation(u)}
                                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/60 transition-colors"
                                title="Resend Account Activation Email"
                              >
                                <Send className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => handleGenerateActivationLink(u)}
                                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/60 transition-colors"
                                title="Generate New Activation Link (Invalidates Previous)"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}

                          {((u.is_active && canDisableUser) || (!u.is_active && canEnableUser)) && getUserStatus(u) !== 'pending_activation' && (
                            <button
                              onClick={() => handleToggleStatus(u)}
                              disabled={isProtectedSuper && u.is_active}
                              className={`p-1.5 rounded-lg transition-colors ${
                                isProtectedSuper && u.is_active
                                  ? 'opacity-25 cursor-not-allowed text-slate-300'
                                  : u.is_active
                                  ? 'text-amber-500 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/60'
                                  : 'text-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60'
                              }`}
                              title={
                                isProtectedSuper && u.is_active
                                  ? 'Cannot disable the last active Super Admin'
                                  : u.is_active
                                  ? 'Disable Account'
                                  : 'Enable Account'
                              }
                            >
                              {u.is_active ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                            </button>
                          )}

                          {canDeleteUser && (
                            <button
                              onClick={() => handleOpenDeleteModal(u)}
                              disabled={isProtectedSuper}
                              className={`p-1.5 rounded-lg transition-colors ${
                                isProtectedSuper
                                  ? 'opacity-25 cursor-not-allowed text-slate-300'
                                  : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60'
                              }`}
                              title={isProtectedSuper ? 'Cannot delete the last active Super Admin' : 'Delete User'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex justify-between items-center">
            <span>User accounts, activation status, and access assignments</span>
            <span className="font-bold text-slate-700 dark:text-slate-300">Displaying {filteredUsers.length} of {users.length} Records</span>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* CREATE USER MODAL (Section 4) */}
      {/* ==================================================== */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center font-bold">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Create New User Account</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Add an employee or administrator to Nexora</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-6 space-y-4 overflow-y-auto overflow-x-hidden flex-1 min-h-0">
              {createErrors.general && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                  {createErrors.general}
                </div>
              )}

              {/* Notice regarding separate First and Last Name */}
              <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/40 border border-sky-100 dark:border-sky-800/70 flex items-start gap-2.5 text-xs text-sky-800 dark:text-sky-300">
                <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <span>
                  New accounts start in <strong>Pending Activation</strong>. A single-use activation link will be emailed so the user can choose their own password before signing in.
                </span>
              </div>

              {/* Name Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    First Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Rahul"
                    value={createForm.first_name}
                    onChange={e => setCreateForm({ ...createForm, first_name: e.target.value })}
                    className={`w-full px-3 py-2 text-xs rounded-xl border bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 ${
                      createErrors.first_name ? 'border-rose-300 dark:border-rose-800/70 ring-1 ring-rose-200' : 'border-slate-300 dark:border-slate-700'
                    } focus:outline-none focus:ring-2 focus:ring-sky-500/20`}
                  />
                  {createErrors.first_name && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{createErrors.first_name}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Last Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Verma"
                    value={createForm.last_name}
                    onChange={e => setCreateForm({ ...createForm, last_name: e.target.value })}
                    className={`w-full px-3 py-2 text-xs rounded-xl border bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 ${
                      createErrors.last_name ? 'border-rose-300 dark:border-rose-800/70 ring-1 ring-rose-200' : 'border-slate-300 dark:border-slate-700'
                    } focus:outline-none focus:ring-2 focus:ring-sky-500/20`}
                  />
                  {createErrors.last_name && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{createErrors.last_name}</p>
                  )}
                </div>
              </div>

              {/* Email & Initial Password */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Email Address <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="employee@company.com"
                    value={createForm.email}
                    onChange={e => setCreateForm({ ...createForm, email: e.target.value })}
                    className={`w-full px-3 py-2 text-xs rounded-xl border bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 ${
                      createErrors.email ? 'border-rose-300 dark:border-rose-800/70 ring-1 ring-rose-200' : 'border-slate-300 dark:border-slate-700'
                    } focus:outline-none focus:ring-2 focus:ring-sky-500/20`}
                  />
                  {createErrors.email && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{createErrors.email}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Password Setup
                  </label>
                  <div className="px-3 py-2 text-[11px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400">
                    The user sets their own password using the emailed activation link. Passwords are never emailed.
                  </div>
                </div>
              </div>

              {/* Department & Role Type (Required Dropdowns) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Department <span className="text-rose-500">*</span>
                  </label>
                  <DepartmentSelect
                    required
                    value={createForm.department}
                    onChange={val => {
                      setCreateForm({ ...createForm, department: val });
                      if (createErrors.department) setCreateErrors(prev => ({ ...prev, department: '' }));
                    }}
                    placeholder="Select Department"
                    error={createErrors.department}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Role Type <span className="text-rose-500">*</span>
                  </label>
                  <RoleTypeSelect
                    required
                    value={createForm.role_type}
                    onChange={val => {
                      setCreateForm({ ...createForm, role_type: val });
                      if (createErrors.role_type) setCreateErrors(prev => ({ ...prev, role_type: '' }));
                    }}
                    placeholder="Select Role Type"
                    error={createErrors.role_type}
                  />
                </div>
              </div>

              {/* Phone & Reports To */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    placeholder="+91 98765 43210"
                    value={createForm.phone}
                    onChange={e => setCreateForm({ ...createForm, phone: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Reports To
                  </label>
                  <UserReportsToSelect
                    value={createForm.reports_to_user_id}
                    onChange={userId => {
                      setCreateForm({ ...createForm, reports_to_user_id: userId });
                      if (createErrors.reports_to_user_id) setCreateErrors(prev => ({ ...prev, reports_to_user_id: '' }));
                    }}
                    placeholder="Select Reporting Person (Optional)"
                    error={createErrors.reports_to_user_id}
                  />
                </div>
              </div>

              {/* Roles Selection (Optional — Deny by Default) */}
              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Assign Roles <span className="text-[11px] font-normal text-slate-400">(Optional — users without roles get My Account only)</span>
                </label>
                {roles.length === 0 ? (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300 text-xs flex items-center justify-between gap-2">
                    <span>No roles are configured yet. You can still create this user with no access and assign a role later.</span>
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsCreateModalOpen(false);
                          onNavigate('/roles');
                        }}
                        className="px-2.5 py-1 text-xs font-bold rounded-lg bg-amber-600 text-white shrink-0"
                      >
                        Create Role
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto p-2 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/50">
                    {roles.map(r => {
                      const isSelected = createForm.roles.includes(r.code);
                      return (
                        <label
                          key={r.id}
                          className={`flex items-start gap-3 p-2.5 rounded-lg border transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-sky-50/80 dark:bg-sky-950/40 border-sky-300 dark:border-sky-800/70 shadow-xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          } ${!r.is_active ? 'opacity-50' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={!r.is_active}
                            onChange={() => {
                              if (isSelected) {
                                setCreateForm({
                                  ...createForm,
                                  roles: createForm.roles.filter(code => code !== r.code),
                                });
                              } else {
                                setCreateForm({
                                  ...createForm,
                                  roles: [...createForm.roles, r.code],
                                });
                              }
                            }}
                            className="mt-0.5 rounded text-sky-600 dark:text-sky-400 focus:ring-sky-500"
                          />
                          <div className="flex-1 text-xs">
                            <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 flex-wrap">
                              <span>{r.name}</span>
                              <span className="font-mono text-[10px] text-slate-400">[{r.code}]</span>
                              {!r.is_active && (
                                <span className="text-[10px] text-rose-500 font-semibold">(Disabled)</span>
                              )}
                            </div>
                            <p className="text-slate-500 dark:text-slate-400 text-[11px] mt-0.5 leading-snug">{r.description}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
                {createErrors.roles && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{createErrors.roles}</p>
                )}
                {renderEffectiveAccessPreview(createForm.roles)}
              </div>

              {/* Account Status Info */}
              <div className="flex items-center justify-between p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60">
                <div>
                  <span className="text-xs font-bold text-amber-900 dark:text-amber-200">Initial Status: Pending Activation</span>
                  <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                    The user cannot sign in until they open the activation email and complete password setup.
                  </p>
                </div>
                <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              </div>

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
                  disabled={isSubmitting}
                  className="px-5 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all disabled:opacity-50"
                >
                  {isSubmitting ? 'Creating Account...' : 'Save & Send Activation Email'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* EDIT USER MODAL (Section 4 & 9) */}
      {/* ==================================================== */}
      {isEditModalOpen && activeUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center font-bold">
                  <Edit2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Edit User Details & Roles</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Updating record #{activeUser.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-6 space-y-4 overflow-y-auto overflow-x-hidden flex-1 min-h-0">
              {editErrors.general && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                  {editErrors.general}
                </div>
              )}

              {isLastSuperAdmin(activeUser) && (
                <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/70 text-purple-900 dark:text-purple-200 text-xs flex items-start gap-2.5">
                  <Shield className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Protected Super Administrator:</span>
                    <p className="mt-0.5 text-purple-700 dark:text-purple-300">
                      This user is the last active Super Admin. By system data-integrity rules, Super Admin role assignment and active status cannot be revoked.
                    </p>
                  </div>
                </div>
              )}

              {/* Name Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    First Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.first_name}
                    onChange={e => setEditForm({ ...editForm, first_name: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                  {editErrors.first_name && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{editErrors.first_name}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Last Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.last_name}
                    onChange={e => setEditForm({ ...editForm, last_name: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                  {editErrors.last_name && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{editErrors.last_name}</p>
                  )}
                </div>
              </div>

              {/* Email & Phone */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Email Address <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={editForm.email}
                    onChange={e => setEditForm({ ...editForm, email: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                  {editErrors.email && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{editErrors.email}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    value={editForm.phone}
                    onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Department & Role Type */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Department <span className="text-rose-500">*</span>
                  </label>
                  <DepartmentSelect
                    required
                    value={editForm.department}
                    onChange={val => {
                      setEditForm({ ...editForm, department: val });
                      if (editErrors.department) setEditErrors(prev => ({ ...prev, department: '' }));
                    }}
                    placeholder="Select Department"
                    error={editErrors.department}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Role Type <span className="text-rose-500">*</span>
                  </label>
                  <RoleTypeSelect
                    required
                    value={editForm.role_type}
                    onChange={val => {
                      setEditForm({ ...editForm, role_type: val });
                      if (editErrors.role_type) setEditErrors(prev => ({ ...prev, role_type: '' }));
                    }}
                    placeholder="Select Role Type"
                    error={editErrors.role_type}
                  />
                </div>
              </div>

              {/* Reports To */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Reports To
                </label>
                <UserReportsToSelect
                  value={editForm.reports_to_user_id}
                  excludeUserId={activeUser.id}
                  fallbackLabel={activeUser.reports_to_name || null}
                  onChange={userId => {
                    setEditForm({ ...editForm, reports_to_user_id: userId });
                    if (editErrors.reports_to_user_id) setEditErrors(prev => ({ ...prev, reports_to_user_id: '' }));
                  }}
                  placeholder="Select Reporting Person (Optional)"
                  error={editErrors.reports_to_user_id}
                />
              </div>

              {/* Role Assignments */}
              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Assigned Roles <span className="text-[11px] font-normal text-slate-400">(Optional — removing all revokes operational access)</span>
                </label>
                <div className="space-y-2 max-h-40 overflow-y-auto p-2 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/50">
                  {roles.map(r => {
                    const isSelected = editForm.roles.includes(r.code);
                    const isSuperProtected = isLastSuperAdmin(activeUser) && r.code === 'super_admin';

                    return (
                      <label
                        key={r.id}
                        className={`flex items-start gap-3 p-2.5 rounded-lg border transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-sky-50/80 dark:bg-sky-950/40 border-sky-300 dark:border-sky-800/70 shadow-xs'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        } ${!r.is_active && r.code !== 'super_admin' ? 'opacity-65' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isSuperProtected}
                          onChange={() => {
                            if (isSelected) {
                              if (isSuperProtected) return;
                              setEditForm({
                                ...editForm,
                                roles: editForm.roles.filter(code => code !== r.code),
                              });
                            } else {
                              setEditForm({
                                ...editForm,
                                roles: [...editForm.roles, r.code],
                              });
                            }
                          }}
                          className="mt-0.5 rounded text-sky-600 dark:text-sky-400 focus:ring-sky-500"
                        />
                        <div className="flex-1 text-xs">
                          <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 flex-wrap">
                            <span>{r.name}</span>
                            <span className="font-mono text-[10px] text-slate-400">[{r.code}]</span>
                            {isSuperProtected && (
                              <span className="text-[10px] text-purple-600 dark:text-purple-400 font-semibold">(Protected)</span>
                            )}
                            {!r.is_active && r.code !== 'super_admin' && (
                              <span className="text-[10px] text-rose-500 font-semibold">(Disabled)</span>
                            )}
                          </div>
                          <p className="text-slate-500 dark:text-slate-400 text-[11px] mt-0.5 leading-snug">{r.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
                {editErrors.roles && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{editErrors.roles}</p>
                )}
                {renderEffectiveAccessPreview(editForm.roles)}
              </div>

              {/* Status */}
              {getUserStatus(activeUser) === 'pending_activation' ? (
                <div className="flex items-center justify-between p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
                  <div>
                    <span className="text-xs font-bold text-amber-900 dark:text-amber-200">Pending Activation</span>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      This account becomes active only after the user sets a password via their activation link.
                    </p>
                  </div>
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                </div>
              ) : (
                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Account Status</span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isLastSuperAdmin(activeUser)
                        ? 'The last active Super Admin cannot be disabled'
                        : 'Toggle between Active or Disabled status'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isLastSuperAdmin(activeUser)}
                    onClick={() => setEditForm({ ...editForm, is_active: !editForm.is_active })}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      isLastSuperAdmin(activeUser) ? 'opacity-50 cursor-not-allowed' : ''
                    } ${editForm.is_active ? 'bg-sky-600' : 'bg-slate-300'}`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white dark:bg-slate-900 shadow-md ring-0 transition duration-200 ease-in-out ${
                        editForm.is_active ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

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
                  disabled={isSubmitting}
                  className="px-5 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving Changes...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* VIEW USER DETAILS MODAL */}
      {/* ==================================================== */}
      {isViewModalOpen && activeUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center font-bold">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">User Details</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Record ID #{activeUser.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsViewModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto overflow-x-hidden flex-1 min-h-0">
              <div className="flex items-center gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <UserAvatar user={activeUser} size="lg" shape="circle" className="w-14 h-14 rounded-full shrink-0 shadow-sm" />
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {getDisplayName(activeUser)}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">{activeUser.email}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">First Name</span>
                  <span className="text-slate-800 dark:text-slate-200 font-bold text-sm">{activeUser.first_name}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">Last Name</span>
                  <span className="text-slate-800 dark:text-slate-200 font-bold text-sm">{activeUser.last_name}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">Department</span>
                  <span className="text-slate-800 dark:text-slate-200 font-semibold">{activeUser.department || '—'}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">Role Type</span>
                  <span className="text-slate-800 dark:text-slate-200 font-semibold">{activeUser.role_type || '—'}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">Reports To</span>
                  <span className="text-slate-800 dark:text-slate-200 font-semibold">
                    {activeUser.reports_to_name || '—'}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">Account Status</span>
                  {(() => {
                    const st = getUserStatus(activeUser);
                    const cls =
                      st === 'active'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : st === 'pending_activation'
                        ? 'text-amber-700 dark:text-amber-300'
                        : st === 'locked'
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-slate-500 dark:text-slate-400';
                    const lbl =
                      st === 'active'
                        ? 'Active'
                        : st === 'pending_activation'
                        ? 'Pending Activation'
                        : st === 'locked'
                        ? 'Locked'
                        : 'Disabled';
                    return <span className={`${cls} font-bold`}>{lbl}</span>;
                  })()}
                </div>
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">Created At</span>
                  <span className="text-slate-700 dark:text-slate-300">{new Date(activeUser.created_at).toLocaleDateString()}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 font-semibold block text-[10px] uppercase">Last Login</span>
                  <span className="text-slate-700 dark:text-slate-300">
                    {activeUser.last_login_at ? new Date(activeUser.last_login_at).toLocaleString() : 'Never'}
                  </span>
                </div>
                {activeUser.activated_at && (
                  <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                    <span className="text-slate-400 font-semibold block text-[10px] uppercase">Activated On</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {new Date(activeUser.activated_at).toLocaleString()}
                    </span>
                  </div>
                )}
                {activeUser.activation_email_sent_at && !activeUser.activated_at && (
                  <div className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800">
                    <span className="text-slate-400 font-semibold block text-[10px] uppercase">Activation Email Sent</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {new Date(activeUser.activation_email_sent_at).toLocaleString()}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">Assigned Roles</span>
                <div className="flex flex-wrap gap-1.5">
                  {getUserRolesList(activeUser).length === 0 ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                      <Lock className="w-3 h-3" />
                      No Role Assigned
                    </span>
                  ) : (
                    getUserRolesList(activeUser).map(rCode => {
                      const rObj = roles.find(r => r.code === rCode);
                      return (
                        <span
                          key={rCode}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800/70"
                        >
                          <Shield className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                          {rObj ? rObj.name : rCode}
                          {rObj && rCode !== 'super_admin' && !rObj.is_active && (
                            <span className="text-[10px] text-rose-500">(Disabled)</span>
                          )}
                        </span>
                      );
                    })
                  )}
                </div>
                {renderEffectiveAccessPreview(getUserRolesList(activeUser))}
              </div>

            </div>
            <div className="shrink-0 px-6 py-4 flex justify-end border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => setIsViewModalOpen(false)}
                className="px-4 py-2 text-xs font-bold rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* DELETE CONFIRMATION MODAL */}
      {/* ==================================================== */}
      {isDeleteModalOpen && activeUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in" role="dialog" aria-modal="true">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Delete User?</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Are you sure you want to permanently delete{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {activeUser.first_name} {activeUser.last_name}
                </strong>{' '}
                ({activeUser.email})?
              </p>
              <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-2 font-medium">
                This will permanently remove the account and revoke all active sessions. This action cannot be undone.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsDeleteModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleDeleteUser}
                className="px-5 py-2 text-xs font-bold rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-all disabled:opacity-50"
              >
                {isSubmitting ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
