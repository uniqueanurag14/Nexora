import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  AccessControlOptions,
  Permission,
  RbacMenuCatalogItem,
  Role,
  ScopeMode,
  User,
  UserAccessDetails,
  UserDataScope,
} from '../types';
import { getMenuDescription } from '../../shared/rbacNavigation';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Lock,
  Save,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';

interface UserAccessManagerProps {
  initialUserId?: number | null;
}

type TriState = 'inherit' | 'allow' | 'deny';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending_activation: {
    label: 'Pending Activation',
    cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/70',
  },
  active: {
    label: 'Active',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/70',
  },
  disabled: {
    label: 'Disabled',
    cls: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
  locked: {
    label: 'Locked',
    cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/70',
  },
};

const SCOPE_OPTIONS: Array<{ value: ScopeMode; label: string; helper: string }> = [
  { value: 'company', label: 'Company-Wide', helper: 'Can view authorized records across all departments' },
  { value: 'department', label: 'Department', helper: 'Limited to selected department(s)' },
  { value: 'team', label: 'Team', helper: 'Limited to selected production team(s)' },
  { value: 'line', label: 'Line / Workstation', helper: 'Limited to selected production line(s) or workstation(s)' },
  { value: 'employees', label: 'Selected Employees', helper: 'Limited strictly to chosen employees' },
  { value: 'self', label: 'Own Records Only', helper: 'Can only view their own linked records' },
];

const SUPER_ADMIN_ONLY_CODES = new Set<string>([
  '*',
  'database.manage',
  'database.delete',
  'database.restore',
  'system.backup.delete',
  'settings.backups.delete',
  'settings.backups.restore',
  'settings.security.reset',
]);

function plainActionLabel(code: string, effective: boolean): string {
  if (!effective) return 'Not Assigned';
  const c = code.toLowerCase();
  if (c.includes('approve')) return 'Approval Allowed';
  if (c.includes('reject')) return 'Reject Allowed';
  if (c.includes('delete')) return 'Delete Allowed';
  if (c.includes('create')) return 'Create Allowed';
  if (c.includes('edit') || c.includes('update') || c.includes('manage')) return 'Edit Allowed';
  if (c.includes('export')) return 'Export Allowed';
  if (c.includes('close')) return 'Close Allowed';
  if (c.includes('reopen')) return 'Reopen Allowed';
  if (c.includes('view')) return 'View Only';
  return 'Assigned';
}

export const UserAccessManager: React.FC<UserAccessManagerProps> = ({ initialUserId = null }) => {
  const { user: currentUser, isSuperAdmin, notify } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [menuCatalog, setMenuCatalog] = useState<RbacMenuCatalogItem[]>([]);
  const [scopeOptions, setScopeOptions] = useState<AccessControlOptions>({
    departments: [],
    teams: [],
    lines: [],
    employees: [],
    operations: [],
  });

  const [selectedUserId, setSelectedUserId] = useState<number | null>(initialUserId);
  const [userSearch, setUserSearch] = useState('');
  const [permSearch, setPermSearch] = useState('');
  const [menuSearch, setMenuSearch] = useState('');
  const [isLoadingBase, setIsLoadingBase] = useState(true);
  const [isLoadingUser, setIsLoadingUser] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [accessDetails, setAccessDetails] = useState<UserAccessDetails | null>(null);

  // Editable draft state
  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [draftDepartment, setDraftDepartment] = useState<string>('');
  const [menuStates, setMenuStates] = useState<Record<string, TriState>>({});
  const [permStates, setPermStates] = useState<Record<string, TriState>>({});
  const [useCustomScope, setUseCustomScope] = useState<boolean>(false);
  const [draftScope, setDraftScope] = useState<UserDataScope>({
    scope_mode: 'department',
    department_ids: [],
    department_names: [],
    team_names: [],
    line_names: [],
    employee_ids: [],
    operation_ids: [],
  });
  const [customTeamInput, setCustomTeamInput] = useState('');
  const [customLineInput, setCustomLineInput] = useState('');

  useEffect(() => {
    let mounted = true;
    const loadBase = async () => {
      setIsLoadingBase(true);
      setErrorMessage(null);
      try {
        const [uRes, rRes, pRes, mRes, oRes] = await Promise.all([
          api.listUsers(),
          api.listRoles(),
          api.listPermissions(),
          api.getRbacMenuCatalog(),
          api.getAccessControlOptions(),
        ]);
        if (!mounted) return;
        if (uRes.success && Array.isArray(uRes.data)) {
          setUsers(uRes.data);
          if (!selectedUserId && initialUserId) {
            setSelectedUserId(initialUserId);
          } else if (!selectedUserId && uRes.data.length > 0) {
            const firstNonSelf = uRes.data.find((u) => u.id !== currentUser?.id) || uRes.data[0];
            setSelectedUserId(firstNonSelf.id);
          }
        }
        if (rRes.success && Array.isArray(rRes.data)) setRoles(rRes.data.filter((r) => r.is_active));
        if (pRes.success && Array.isArray(pRes.data)) setPermissions(pRes.data);
        if (mRes.success && mRes.data?.flat) {
          setMenuCatalog(mRes.data.flat.filter((m) => !m.always_accessible_authenticated));
        }
        if (oRes.success && oRes.data) setScopeOptions(oRes.data);
      } catch (err: any) {
        if (mounted) setErrorMessage(err?.message || 'Unable to load access management options.');
      } finally {
        if (mounted) setIsLoadingBase(false);
      }
    };
    void loadBase();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (initialUserId) setSelectedUserId(initialUserId);
  }, [initialUserId]);

  useEffect(() => {
    if (!selectedUserId) {
      setAccessDetails(null);
      return;
    }
    let mounted = true;
    const loadUserAccess = async () => {
      setIsLoadingUser(true);
      setErrorMessage(null);
      try {
        const res = await api.getUserAccess(selectedUserId);
        if (!mounted) return;
        if (res.success && res.data) {
          const d = res.data;
          setAccessDetails(d);
          setDraftRoles(d.user.roles || []);
          setDraftDepartment(d.user.department || '');
          const mMap: Record<string, TriState> = {};
          for (const ov of d.menu_overrides || []) mMap[ov.menu_key] = ov.effect;
          setMenuStates(mMap);
          const pMap: Record<string, TriState> = {};
          for (const ov of d.permission_overrides || []) pMap[ov.permission_code] = ov.effect;
          setPermStates(pMap);
          if (d.data_scope) {
            setUseCustomScope(true);
            setDraftScope({
              scope_mode: d.data_scope.scope_mode || 'department',
              department_ids: d.data_scope.department_ids || [],
              department_names: d.data_scope.department_names || [],
              team_names: d.data_scope.team_names || [],
              line_names: d.data_scope.line_names || [],
              employee_ids: d.data_scope.employee_ids || [],
              operation_ids: d.data_scope.operation_ids || [],
            });
          } else {
            setUseCustomScope(false);
            setDraftScope({
              scope_mode: 'department',
              department_ids: [],
              department_names: d.user.department ? [d.user.department] : [],
              team_names: [],
              line_names: [],
              employee_ids: [],
              operation_ids: [],
            });
          }
        } else {
          setErrorMessage(res.message || 'Could not load user access settings.');
        }
      } catch (err: any) {
        if (mounted) setErrorMessage(err?.message || 'Could not load user access settings.');
      } finally {
        if (mounted) setIsLoadingUser(false);
      }
    };
    void loadUserAccess();
    return () => {
      mounted = false;
    };
  }, [selectedUserId]);

  const isSelf = Boolean(currentUser && selectedUserId && Number(currentUser.id) === Number(selectedUserId));
  const targetIsSuperAdmin = Boolean(accessDetails?.user.is_super_admin || draftRoles.includes('super_admin'));
  const isReadOnly = isSelf || (Boolean(accessDetails?.user.is_super_admin) && !isSuperAdmin);

  const inheritedMenus = useMemo(() => {
    const set = new Set<string>();
    for (const rCode of draftRoles) {
      const role = roles.find((r) => r.code === rCode);
      for (const m of role?.menus || []) set.add(m);
    }
    return set;
  }, [draftRoles, roles]);

  const inheritedPerms = useMemo(() => {
    const set = new Set<string>();
    for (const rCode of draftRoles) {
      const role = roles.find((r) => r.code === rCode);
      for (const p of role?.permissions || []) set.add(p);
    }
    return set;
  }, [draftRoles, roles]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  const groupedMenus = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    const groups = new Map<string, RbacMenuCatalogItem[]>();
    for (const m of menuCatalog) {
      const desc = (m.description || getMenuDescription(m.menu_key) || '').toLowerCase();
      if (q && !m.label.toLowerCase().includes(q) && !desc.includes(q) && !m.section_title.toLowerCase().includes(q)) {
        continue;
      }
      const key = m.section_title || 'General';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(m);
    }
    return Array.from(groups.entries());
  }, [menuCatalog, menuSearch]);

  const groupedPermissions = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    const groups = new Map<string, Permission[]>();
    for (const p of permissions) {
      if (p.code === '*') continue;
      if (!targetIsSuperAdmin && SUPER_ADMIN_ONLY_CODES.has(p.code)) continue;
      const label = (p.name || p.code.replace(/[._]/g, ' ')).toLowerCase();
      const desc = (p.description || '').toLowerCase();
      const mod = (p.module || 'General').toLowerCase();
      if (q && !label.includes(q) && !desc.includes(q) && !mod.includes(q)) continue;
      const key = p.module || 'General';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(p);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [permissions, permSearch, targetIsSuperAdmin]);

  const toggleRole = (code: string) => {
    if (isReadOnly) return;
    if (code === 'super_admin' && !isSuperAdmin) return;
    setDraftRoles((prev) => (prev.includes(code) ? prev.filter((r) => r !== code) : [...prev, code]));
  };

  const setMenuTri = (menuKey: string, next: TriState) => {
    if (isReadOnly) return;
    setMenuStates((prev) => {
      const copy = { ...prev };
      if (next === 'inherit') delete copy[menuKey];
      else copy[menuKey] = next;
      return copy;
    });
  };

  const setPermTri = (permCode: string, next: TriState) => {
    if (isReadOnly) return;
    setPermStates((prev) => {
      const copy = { ...prev };
      if (next === 'inherit') delete copy[permCode];
      else copy[permCode] = next;
      return copy;
    });
  };

  const toggleDepartmentScope = (dept: { id: number; name: string }) => {
    setDraftScope((prev) => {
      const exists = prev.department_ids.includes(dept.id);
      return {
        ...prev,
        department_ids: exists ? prev.department_ids.filter((id) => id !== dept.id) : [...prev.department_ids, dept.id],
        department_names: exists
          ? prev.department_names.filter((n) => n !== dept.name)
          : Array.from(new Set([...prev.department_names, dept.name])),
      };
    });
  };

  const toggleNumberInScope = (field: 'employee_ids' | 'operation_ids', id: number) => {
    setDraftScope((prev) => {
      const list = prev[field];
      return { ...prev, [field]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] };
    });
  };

  const addStringTag = (field: 'team_names' | 'line_names', value: string) => {
    const clean = value.trim();
    if (!clean) return;
    setDraftScope((prev) => ({
      ...prev,
      [field]: Array.from(new Set([...prev[field], clean])),
    }));
  };

  const removeStringTag = (field: 'team_names' | 'line_names', value: string) => {
    setDraftScope((prev) => ({
      ...prev,
      [field]: prev[field].filter((v) => v !== value),
    }));
  };

  const handleSave = async () => {
    if (!selectedUserId || isReadOnly) return;
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const menu_overrides = Object.entries(menuStates)
        .filter(([, v]) => v === 'allow' || v === 'deny')
        .map(([menu_key, effect]) => ({ menu_key, effect: effect as 'allow' | 'deny' }));
      const permission_overrides = Object.entries(permStates)
        .filter(([, v]) => v === 'allow' || v === 'deny')
        .map(([permission_code, effect]) => ({ permission_code, effect: effect as 'allow' | 'deny' }));

      const res = await api.updateUserAccess(selectedUserId, {
        roles: draftRoles,
        department: draftDepartment,
        menu_overrides,
        permission_overrides,
        data_scope: useCustomScope ? draftScope : null,
      });

      if (res.success) {
        notify('success', 'User access updated. Changes take effect immediately.');
        const refreshed = await api.getUserAccess(selectedUserId);
        if (refreshed.success && refreshed.data) setAccessDetails(refreshed.data);
        const uRes = await api.listUsers();
        if (uRes.success && Array.isArray(uRes.data)) setUsers(uRes.data);
      } else {
        setErrorMessage(res.message || 'Unable to save user access settings.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to save user access settings.');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoadingBase) {
    return (
      <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
        Loading individual user access controls...
      </div>
    );
  }

  const statusMeta = accessDetails
    ? STATUS_BADGE[accessDetails.user.account_status] || STATUS_BADGE.disabled
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: User Selector */}
      <div className="lg:col-span-4 xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col max-h-[760px]">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            <Users className="w-4 h-4 text-[#0084CC]" />
            <span>Select a User ({users.length})</span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search name, email, or department..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/30"
            />
          </div>
        </div>
        <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 flex-1">
          {filteredUsers.map((u) => {
            const active = selectedUserId === u.id;
            const st = STATUS_BADGE[u.account_status || (u.is_locked ? 'locked' : u.is_active ? 'active' : u.is_verified ? 'disabled' : 'pending_activation')] || STATUS_BADGE.disabled;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => setSelectedUserId(u.id)}
                className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-50 dark:bg-[#0084CC]/15 border-l-3 border-l-[#0084CC]'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {u.name || `${u.first_name} ${u.last_name}`.trim()}
                  </span>
                  {u.has_user_overrides && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300 shrink-0">
                      Custom
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{u.email}</p>
                <div className="flex items-center justify-between gap-2 mt-1.5">
                  <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${st.cls}`}>{st.label}</span>
                  <span className="text-[10px] text-slate-400 truncate">
                    {u.department || 'No department'}
                  </span>
                </div>
              </button>
            );
          })}
          {filteredUsers.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500">No users match your search.</div>
          )}
        </div>
      </div>

      {/* Right: Access Configuration */}
      <div className="lg:col-span-8 xl:col-span-9 space-y-5">
        {!selectedUserId || isLoadingUser ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500">
            {isLoadingUser ? 'Loading user access details...' : 'Choose a user on the left to manage their access.'}
          </div>
        ) : accessDetails ? (
          <>
            {/* Header & Save */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center flex-wrap gap-2">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                    {accessDetails.user.name}
                  </h3>
                  {statusMeta && (
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${statusMeta.cls}`}>
                      {statusMeta.label}
                    </span>
                  )}
                  {accessDetails.has_user_overrides && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded border border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
                      Individual Overrides Active
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {accessDetails.user.email}
                  {accessDetails.user.activated_at
                    ? ` · Activated ${new Date(accessDetails.user.activated_at).toLocaleDateString()}`
                    : ''}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Customize roles, visible menus, allowed actions, and data scope for this person without affecting other users who share the same role.
                </p>
              </div>
              <button
                type="button"
                disabled={isReadOnly || isSaving}
                onClick={handleSave}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0084CC] hover:bg-[#0073B3] text-white text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                <Save className="w-4 h-4" />
                {isSaving ? 'Saving Changes...' : 'Save Individual Access'}
              </button>
            </div>

            {isSelf && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0" />
                <span>You cannot edit your own roles, menus, permissions, or data access. Ask another administrator to make changes for your account.</span>
              </div>
            )}

            {accessDetails.user.is_super_admin && !isSelf && (
              <div className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/30 px-4 py-3 text-xs text-sky-900 dark:text-sky-200 flex items-center gap-2">
                <Shield className="w-4 h-4 shrink-0" />
                <span>Super Administrator accounts hold full access to all workspace pages and settings.</span>
              </div>
            )}

            {errorMessage && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Level 1: Roles & Primary Department */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">1. Assigned Role &amp; Department</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  A user needs at least one active role to access workspace pages. Users with the same role can still have completely different access below.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {roles.map((r) => {
                  const checked = draftRoles.includes(r.code);
                  const blocked = isReadOnly || (r.code === 'super_admin' && !isSuperAdmin);
                  return (
                    <label
                      key={r.code}
                      className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs transition-colors ${
                        checked
                          ? 'border-[#0084CC] bg-sky-50/70 dark:bg-[#0084CC]/10'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      } ${blocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={blocked}
                        onChange={() => toggleRole(r.code)}
                        className="mt-0.5 rounded border-slate-300 text-[#0084CC] focus:ring-[#0084CC]"
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold text-slate-900 dark:text-slate-100">{r.name}</span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                          {r.description || (r.department ? `${r.department} role` : 'Custom role template')}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="max-w-xs">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Primary Department
                </label>
                <select
                  value={draftDepartment}
                  disabled={isReadOnly}
                  onChange={(e) => setDraftDepartment(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Select Department</option>
                  {scopeOptions.departments.map((d) => (
                    <option key={d.id} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                  {draftDepartment && !scopeOptions.departments.some((d) => d.name === draftDepartment) && (
                    <option value={draftDepartment}>{draftDepartment}</option>
                  )}
                </select>
              </div>
            </div>

            {/* Level 5: Data Access Scope */}
            {!accessDetails.user.is_super_admin && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">2. Data Access Scope</h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Control which departments, teams, lines, employees, or specific operations this user can view and manage.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useCustomScope}
                      disabled={isReadOnly}
                      onChange={(e) => setUseCustomScope(e.target.checked)}
                      className="rounded border-slate-300 text-[#0084CC]"
                    />
                    <span>Set custom scope</span>
                  </label>
                </div>

                {useCustomScope && (
                  <div className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {SCOPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={isReadOnly}
                          onClick={() => setDraftScope((prev) => ({ ...prev, scope_mode: opt.value }))}
                          className={`text-left p-3 rounded-lg border text-xs transition-colors cursor-pointer ${
                            draftScope.scope_mode === opt.value
                              ? 'border-[#0084CC] bg-sky-50 dark:bg-[#0084CC]/15'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="font-semibold text-slate-900 dark:text-white">{opt.label}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{opt.helper}</div>
                        </button>
                      ))}
                    </div>

                    {(draftScope.scope_mode === 'department' || draftScope.scope_mode === 'team' || draftScope.scope_mode === 'line') && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          Allowed Departments
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {scopeOptions.departments.map((d) => {
                            const selected = draftScope.department_ids.includes(d.id) || draftScope.department_names.includes(d.name);
                            return (
                              <button
                                key={d.id}
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => toggleDepartmentScope(d)}
                                className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                                    : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                                }`}
                              >
                                {d.name}
                              </button>
                            );
                          })}
                          {scopeOptions.departments.length === 0 && (
                            <span className="text-xs text-slate-400">No departments created yet.</span>
                          )}
                        </div>
                      </div>
                    )}

                    {draftScope.scope_mode === 'team' && (
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Allowed Teams
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {scopeOptions.teams.map((t) => {
                            const active = draftScope.team_names.includes(t);
                            return (
                              <button
                                key={t}
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => (active ? removeStringTag('team_names', t) : addStringTag('team_names', t))}
                                className={`px-2.5 py-1 rounded-md border text-xs cursor-pointer ${
                                  active
                                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                                    : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {t}
                              </button>
                            );
                          })}
                          {draftScope.team_names
                            .filter((t) => !scopeOptions.teams.includes(t))
                            .map((t) => (
                              <span key={t} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200 text-xs">
                                {t}
                                <button type="button" onClick={() => removeStringTag('team_names', t)}>
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                        </div>
                        <div className="flex gap-2 max-w-sm">
                          <input
                            type="text"
                            value={customTeamInput}
                            onChange={(e) => setCustomTeamInput(e.target.value)}
                            placeholder="Add team name (e.g. Stitching Team A)"
                            className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              addStringTag('team_names', customTeamInput);
                              setCustomTeamInput('');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    )}

                    {draftScope.scope_mode === 'line' && (
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Allowed Lines / Workstations
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {scopeOptions.lines.map((l) => {
                            const active = draftScope.line_names.includes(l);
                            return (
                              <button
                                key={l}
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => (active ? removeStringTag('line_names', l) : addStringTag('line_names', l))}
                                className={`px-2.5 py-1 rounded-md border text-xs cursor-pointer ${
                                  active
                                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                                    : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {l}
                              </button>
                            );
                          })}
                          {draftScope.line_names
                            .filter((l) => !scopeOptions.lines.includes(l))
                            .map((l) => (
                              <span key={l} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200 text-xs">
                                {l}
                                <button type="button" onClick={() => removeStringTag('line_names', l)}>
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                        </div>
                        <div className="flex gap-2 max-w-sm">
                          <input
                            type="text"
                            value={customLineInput}
                            onChange={(e) => setCustomLineInput(e.target.value)}
                            placeholder="Add line name (e.g. Line 1)"
                            className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              addStringTag('line_names', customLineInput);
                              setCustomLineInput('');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    )}

                    {(draftScope.scope_mode === 'employees' || scopeOptions.employees.length > 0) &&
                      draftScope.scope_mode !== 'company' &&
                      draftScope.scope_mode !== 'self' && (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            {draftScope.scope_mode === 'employees'
                              ? 'Selected Employees (required for this scope)'
                              : 'Restrict to Specific Employees (optional)'}
                          </label>
                          {scopeOptions.employees.length === 0 ? (
                            <p className="text-xs text-slate-400">
                              No registered employees are currently available to select.
                            </p>
                          ) : (
                            <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                              {scopeOptions.employees.map((emp) => {
                                const checked = draftScope.employee_ids.includes(emp.id);
                                return (
                                  <label key={emp.id} className="flex items-center gap-2 text-xs px-2 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={isReadOnly}
                                      onChange={() => toggleNumberInScope('employee_ids', emp.id)}
                                      className="rounded border-slate-300 text-[#0084CC]"
                                    />
                                    <span className="truncate">
                                      {emp.name} {emp.department ? `(${emp.department})` : ''}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                    {scopeOptions.operations.length > 0 && draftScope.scope_mode !== 'self' && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          Restrict to Specific Operations (optional)
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {scopeOptions.operations.map((op) => {
                            const active = draftScope.operation_ids.includes(op.id);
                            return (
                              <button
                                key={op.id}
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => toggleNumberInScope('operation_ids', op.id)}
                                className={`px-2.5 py-1 rounded-md border text-xs cursor-pointer ${
                                  active
                                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                                    : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {op.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Level 2 & 3: Menus & Pages */}
            {!accessDetails.user.is_super_admin && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">3. Menus &amp; Pages</h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Choose whether each menu follows the user&apos;s role, is explicitly assigned, or is blocked for this user.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-60">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={menuSearch}
                      onChange={(e) => setMenuSearch(e.target.value)}
                      placeholder="Filter menus..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                <div className="space-y-4 max-h-96 overflow-y-auto pr-1">
                  {groupedMenus.map(([sectionTitle, items]) => (
                    <div key={sectionTitle} className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {sectionTitle}
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-800">
                        {items.map((m) => {
                          const state: TriState = menuStates[m.menu_key] || 'inherit';
                          const fromRole = inheritedMenus.has(m.menu_key);
                          const effective = state === 'allow' || (state === 'inherit' && fromRole);
                          const desc = m.description || getMenuDescription(m.menu_key);
                          return (
                            <div
                              key={m.menu_key}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`font-medium text-slate-900 dark:text-slate-100 ${
                                      m.level === 2 ? 'pl-3' : m.level === 3 ? 'pl-6' : ''
                                    }`}
                                  >
                                    {m.label}
                                  </span>
                                  <span
                                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                      effective
                                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                    }`}
                                  >
                                    {effective ? 'Assigned' : 'Not Assigned'}
                                  </span>
                                </div>
                                {desc && (
                                  <p
                                    className={`text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 ${
                                      m.level === 2 ? 'pl-3' : m.level === 3 ? 'pl-6' : ''
                                    }`}
                                  >
                                    {desc}
                                  </p>
                                )}
                              </div>
                              <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 self-start sm:self-center">
                                {(['inherit', 'allow', 'deny'] as TriState[]).map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    disabled={isReadOnly}
                                    onClick={() => setMenuTri(m.menu_key, opt)}
                                    className={`px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                                      state === opt
                                        ? opt === 'allow'
                                          ? 'bg-emerald-600 text-white'
                                          : opt === 'deny'
                                          ? 'bg-rose-600 text-white'
                                          : 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {opt === 'inherit' ? 'From Role' : opt === 'allow' ? 'Assign' : 'Block'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Level 4: Action Permissions */}
            {!accessDetails.user.is_super_admin && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">4. Allowed Actions</h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Control viewing, creating, editing, approving, exporting, and deleting actions individually for this user.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPermSearch(permSearch.trim().toLowerCase() === 'performance' ? '' : 'performance')
                      }
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        permSearch.trim().toLowerCase() === 'performance'
                          ? 'border-[#0084CC] bg-sky-50 text-[#0084CC] dark:bg-[#0084CC]/15 dark:text-sky-300'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      Performance &amp; Reporting
                    </button>
                    <div className="relative w-full sm:w-56">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={permSearch}
                        onChange={(e) => setPermSearch(e.target.value)}
                        placeholder="Filter actions or modules..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-4 max-h-96 overflow-y-auto pr-1">
                  {groupedPermissions.map(([moduleName, perms]) => (
                    <div key={moduleName} className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {moduleName}
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-800">
                        {perms.map((p) => {
                          const state: TriState = permStates[p.code] || 'inherit';
                          const fromRole = inheritedPerms.has(p.code) || inheritedPerms.has('*');
                          const effective = state === 'allow' || (state === 'inherit' && fromRole);
                          const displayName =
                            p.name ||
                            p.code
                              .split(/[._]/)
                              .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
                              .join(' ');
                          const statusText = plainActionLabel(p.code, effective);
                          return (
                            <div
                              key={p.code}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center flex-wrap gap-2">
                                  <span className="font-medium text-slate-900 dark:text-slate-100">{displayName}</span>
                                  <span
                                    className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                      effective
                                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                    }`}
                                  >
                                    {effective && <Check className="w-2.5 h-2.5" />}
                                    {statusText}
                                  </span>
                                </div>
                                {p.description && (
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{p.description}</p>
                                )}
                              </div>
                              <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 self-start sm:self-center">
                                {(['inherit', 'allow', 'deny'] as TriState[]).map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    disabled={isReadOnly}
                                    onClick={() => setPermTri(p.code, opt)}
                                    className={`px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                                      state === opt
                                        ? opt === 'allow'
                                          ? 'bg-emerald-600 text-white'
                                          : opt === 'deny'
                                          ? 'bg-rose-600 text-white'
                                          : 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {opt === 'inherit' ? 'From Role' : opt === 'allow' ? 'Allow' : 'Deny'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {draftRoles.length === 0 && !accessDetails.user.is_super_admin && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Note: While this user has no active role assigned, they can only view My Profile and Change Password. Assign a role above to activate their individual menus and actions.</span>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
};
