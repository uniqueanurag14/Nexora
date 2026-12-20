import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useConfirm } from '../context/ConfirmDialogContext';
import {
  UserPlus,
  Search,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertCircle,
  ArrowLeft,
  Users,
  Activity,
  ToggleLeft,
  ToggleRight,
  Building2,
  Briefcase,
  BadgeCheck,
  Cpu,
  Edit3,
  Lock,
  X,
  History,
  Upload,
  FileSpreadsheet,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { SearchableSelect, type SearchableOption } from '../components/SearchableSelect';

type PerformanceEmployeeType = 'full_time' | 'training' | 'third_party';

interface LatestSavedDefaults {
  employee_type: PerformanceEmployeeType | null;
  department_id: number | null;
  role_id: number | null;
}

interface PerformanceRosterEmployee {
  id: number;
  emp_id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  name: string;
  display_name: string;
  hardware_id: string;
  employee_type: PerformanceEmployeeType;
  employee_type_label: string;
  department_id: number | null;
  department: string;
  department_code?: string;
  role_id: number | null;
  role_name: string;
  role_code?: string;
  designation: string;
  is_active: boolean;
  total_events: number;
  last_event_timestamp: string | null;
  created_at: string;
}

interface EmployeeRegistrationPageProps {
  onNavigate?: (route: string) => void;
}

const EMPLOYEE_TYPE_OPTIONS: Array<{ value: PerformanceEmployeeType; label: string }> = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'training', label: 'Training' },
  { value: 'third_party', label: 'Third-party' },
];

const VALID_TYPE_SET = new Set<PerformanceEmployeeType>(['full_time', 'training', 'third_party']);

const EMPLOYEE_TYPE_BADGE: Record<string, string> = {
  full_time: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
  training: 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  third_party: 'bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
};

export const EmployeeRegistrationPage: React.FC<EmployeeRegistrationPageProps> = ({ onNavigate }) => {
  const { notify, hasPermission, hasAnyPermission } = useAuth();
  const { confirm } = useConfirm();
  const canManage = hasAnyPermission(['performance.manage', 'operations.workforce.manage', 'users.create']);
  const canViewLive = hasPermission('performance.view');
  const [roster, setRoster] = useState<PerformanceRosterEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [departments, setDepartments] = useState<Array<{ id: number; code: string; name: string }>>([]);
  const [roles, setRoles] = useState<Array<{ id: number; code: string; name: string }>>([]);
  const [nextEmpIdPreview, setNextEmpIdPreview] = useState<string>('');

  // Latest successfully saved defaults sourced directly from PostgreSQL
  const [latestDefaults, setLatestDefaults] = useState<LatestSavedDefaults>({
    employee_type: null,
    department_id: null,
    role_id: null,
  });

  // Search & filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | PerformanceEmployeeType>('all');

  // Create / Edit Form State
  const [editingEmployee, setEditingEmployee] = useState<PerformanceRosterEmployee | null>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [hardwareId, setHardwareId] = useState('');
  const [employeeType, setEmployeeType] = useState<PerformanceEmployeeType>('full_time');
  const [departmentId, setDepartmentId] = useState<number | null>(null);
  const [roleId, setRoleId] = useState<number | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [togglingId, setTogglingId] = useState<number | null>(null);

  // Employee Edit & Assignment History Drawer
  const [historyModalEmp, setHistoryModalEmp] = useState<PerformanceRosterEmployee | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyTab, setHistoryTab] = useState<'edits' | 'assignments'>('edits');
  const [historyData, setHistoryData] = useState<{ edit_history: any[]; assignment_history: any[] }>({
    edit_history: [],
    assignment_history: [],
  });

  // Bulk Import / Update Modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState<'create_only' | 'upsert'>('create_only');
  const [bulkCsvText, setBulkCsvText] = useState('first_name,last_name,hardware_id,employee_type,department,role\n');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkResult, setBulkResult] = useState<any | null>(null);

  // Refs to coordinate async option loads cleanly without overwriting edit mode or manual edits
  const editingEmployeeRef = useRef<PerformanceRosterEmployee | null>(null);
  const hasManualDropdownChangeRef = useRef<boolean>(false);

  useEffect(() => {
    editingEmployeeRef.current = editingEmployee;
  }, [editingEmployee]);

  const departmentOptions: SearchableOption[] = useMemo(
    () => departments.map((d) => ({ value: d.id, label: d.name, sublabel: d.code })),
    [departments]
  );

  const roleOptions: SearchableOption[] = useMemo(
    () => roles.map((r) => ({ value: r.id, label: r.name, sublabel: r.code })),
    [roles]
  );

  const fetchRegistrationOptions = useCallback(
    async (opts?: { preserveFormSelection?: boolean }) => {
      setOptionsLoading(true);
      try {
        const [optRes, nextIdRes] = await Promise.all([
          api.getPerformanceRegistrationOptions(),
          api.getNextPerformanceEmployeeId(),
        ]);

        if (optRes.success && optRes.data) {
          const activeDepts = optRes.data.departments || [];
          const activeRoles = optRes.data.roles || [];
          setDepartments(activeDepts);
          setRoles(activeRoles);

          const activeDeptIds = new Set(activeDepts.map((d) => Number(d.id)));
          const activeRoleIds = new Set(activeRoles.map((r) => Number(r.id)));
          const serverDefaults = optRes.data.latest_defaults;

          const resolvedDefaults: LatestSavedDefaults = {
            employee_type:
              serverDefaults?.employee_type && VALID_TYPE_SET.has(serverDefaults.employee_type)
                ? serverDefaults.employee_type
                : null,
            department_id:
              serverDefaults?.department_id && activeDeptIds.has(Number(serverDefaults.department_id))
                ? Number(serverDefaults.department_id)
                : null,
            role_id:
              serverDefaults?.role_id && activeRoleIds.has(Number(serverDefaults.role_id))
                ? Number(serverDefaults.role_id)
                : null,
          };

          setLatestDefaults(resolvedDefaults);

          // Apply latest saved defaults on initial page load/reopen ONLY when NOT editing and user hasn't manually changed dropdowns
          if (
            !opts?.preserveFormSelection &&
            !editingEmployeeRef.current &&
            !hasManualDropdownChangeRef.current
          ) {
            if (resolvedDefaults.employee_type) {
              setEmployeeType(resolvedDefaults.employee_type);
            }
            if (resolvedDefaults.department_id !== null) {
              setDepartmentId(resolvedDefaults.department_id);
            }
            if (resolvedDefaults.role_id !== null) {
              setRoleId(resolvedDefaults.role_id);
            }
          }
        }
        if (nextIdRes.success && nextIdRes.data?.next_emp_id) {
          setNextEmpIdPreview(nextIdRes.data.next_emp_id);
        }
      } catch {
        notify('error', 'Failed to load active departments and roles.');
      } finally {
        setOptionsLoading(false);
      }
    },
    [notify]
  );

  const fetchRoster = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getPerformanceRoster({
        search: searchQuery || undefined,
        status: statusFilter,
        employee_type: typeFilter === 'all' ? undefined : typeFilter,
      });
      if (res.success && Array.isArray(res.data)) {
        setRoster(res.data);
      } else {
        setRoster([]);
      }
    } catch {
      notify('error', 'Failed to load employee roster.');
      setRoster([]);
    } finally {
      setLoading(false);
    }
  }, [searchQuery, statusFilter, typeFilter, notify]);

  useEffect(() => {
    fetchRegistrationOptions();
  }, [fetchRegistrationOptions]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRoster();
    }, 180);
    return () => clearTimeout(timer);
  }, [fetchRoster]);

  // Reset form for a new registration while retaining the specified or latest saved dropdown defaults
  const resetToNewRegistration = (overrideDefaults?: LatestSavedDefaults) => {
    const activeDefaults = overrideDefaults || latestDefaults;
    const activeDeptIds = new Set(departments.map((d) => Number(d.id)));
    const activeRoleIds = new Set(roles.map((r) => Number(r.id)));

    setEditingEmployee(null);
    editingEmployeeRef.current = null;
    hasManualDropdownChangeRef.current = false;

    setFirstName('');
    setLastName('');
    setHardwareId('');
    setFieldErrors({});

    setEmployeeType(
      activeDefaults.employee_type && VALID_TYPE_SET.has(activeDefaults.employee_type)
        ? activeDefaults.employee_type
        : 'full_time'
    );
    setDepartmentId(
      activeDefaults.department_id && activeDeptIds.has(Number(activeDefaults.department_id))
        ? Number(activeDefaults.department_id)
        : null
    );
    setRoleId(
      activeDefaults.role_id && activeRoleIds.has(Number(activeDefaults.role_id))
        ? Number(activeDefaults.role_id)
        : null
    );
  };

  const handleStartEdit = (emp: PerformanceRosterEmployee) => {
    setEditingEmployee(emp);
    editingEmployeeRef.current = emp;
    hasManualDropdownChangeRef.current = true;
    setFirstName(emp.first_name || '');
    setLastName(emp.last_name || '');
    setHardwareId(emp.hardware_id || '');
    setEmployeeType(emp.employee_type || 'full_time');
    setDepartmentId(emp.department_id ? Number(emp.department_id) : null);
    setRoleId(emp.role_id ? Number(emp.role_id) : null);
    setFieldErrors({});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const errs: Record<string, string> = {};
    if (!firstName.trim()) errs.first_name = 'First name is required.';
    if (!lastName.trim()) errs.last_name = 'Last name is required.';
    if (!hardwareId.trim()) {
      errs.hardware_id = 'Hardware ID is required.';
    } else if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(hardwareId.trim())) {
      errs.hardware_id = 'Use letters, numbers, hyphens, underscores, dots, or colons only.';
    }
    if (!employeeType) errs.employee_type = 'Employee Type is required.';
    if (!departmentId) errs.department_id = 'Please select an active Department.';
    if (!roleId) errs.role_id = 'Please select an active Role.';

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      const payload = {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        hardware_id: hardwareId.trim().toUpperCase(),
        employee_type: employeeType,
        department_id: departmentId!,
        role_id: roleId!,
      };

      const isEditMode = Boolean(editingEmployee);
      const res = editingEmployee
        ? await api.updatePerformanceEmployee(editingEmployee.id, payload)
        : await api.registerPerformanceEmployee(payload);

      if (res.success) {
        notify('success', res.message || (isEditMode ? 'Employee updated.' : 'Employee registered.'));

        if (!isEditMode) {
          // Read saved values directly from PostgreSQL response and retain them as defaults for next registration
          const savedRecord = res.data || {};
          const savedType: PerformanceEmployeeType =
            savedRecord.employee_type && VALID_TYPE_SET.has(savedRecord.employee_type)
              ? savedRecord.employee_type
              : payload.employee_type;
          const savedDeptId =
            savedRecord.department_id != null ? Number(savedRecord.department_id) : payload.department_id;
          const savedRoleId =
            savedRecord.role_id != null ? Number(savedRecord.role_id) : payload.role_id;

          const nextSavedDefaults: LatestSavedDefaults = {
            employee_type: savedType,
            department_id: savedDeptId,
            role_id: savedRoleId,
          };

          setLatestDefaults(nextSavedDefaults);
          setFirstName('');
          setLastName('');
          setHardwareId('');
          setFieldErrors({});
          setEmployeeType(savedType);
          setDepartmentId(savedDeptId);
          setRoleId(savedRoleId);
          hasManualDropdownChangeRef.current = false;

          await Promise.all([fetchRoster(), fetchRegistrationOptions({ preserveFormSelection: true })]);
        } else {
          // Exiting edit mode restores the latest saved defaults for new registrations
          resetToNewRegistration();
          await Promise.all([fetchRoster(), fetchRegistrationOptions({ preserveFormSelection: true })]);
        }
      } else {
        // Keep all entered values intact on failure
        if (Array.isArray(res.errors)) {
          const map: Record<string, string> = {};
          res.errors.forEach((er: any) => {
            if (er?.field) map[er.field] = er.message;
          });
          setFieldErrors(map);
        }
        notify('error', res.message || 'Operation failed. Please check the form.');
      }
    } catch (err: any) {
      notify('error', err?.message || 'Failed to save employee record.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (emp: PerformanceRosterEmployee) => {
    const isDisabling = Boolean(emp.is_active);
    const confirmed = await confirm({
      title: isDisabling ? 'Disable Employee?' : 'Enable Employee?',
      message: isDisabling
        ? `Are you sure you want to disable ${emp.display_name} (${emp.emp_id})?`
        : `Are you sure you want to enable ${emp.display_name} (${emp.emp_id})?`,
      secondaryMessage: isDisabling
        ? 'This employee will no longer appear in active assignments, while historical records remain preserved.'
        : 'This employee will become available for active assignments again.',
      confirmLabel: isDisabling ? 'Yes, Disable' : 'Yes, Enable',
      cancelLabel: 'Cancel',
      variant: isDisabling ? 'warning' : 'success',
    });
    if (!confirmed) return;

    setTogglingId(emp.id);
    try {
      const res = await api.updatePerformanceEmployee(emp.id, { is_active: !emp.is_active });
      if (res.success) {
        notify(
          'success',
          `Employee ${emp.display_name} (${emp.emp_id}) ${!emp.is_active ? 'activated' : 'deactivated'}.`
        );
        fetchRoster();
      } else {
        notify('error', res.message || 'Failed to update employee status.');
      }
    } catch {
      notify('error', 'Error updating employee status.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleOpenHistory = async (emp: PerformanceRosterEmployee) => {
    setHistoryModalEmp(emp);
    setHistoryTab('edits');
    setHistoryLoading(true);
    try {
      const res = await api.getPerformanceEmployeeHistory(emp.id);
      if (res.success && res.data) {
        setHistoryData({
          edit_history: res.data.edit_history || [],
          assignment_history: res.data.assignment_history || [],
        });
      } else {
        setHistoryData({ edit_history: [], assignment_history: [] });
        notify('error', res.message || 'Unable to load employee history.');
      }
    } catch {
      notify('error', 'Failed to load employee history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleBulkImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkCsvText.trim() || bulkSubmitting) return;
    setBulkSubmitting(true);
    setBulkResult(null);
    try {
      const res = await api.bulkImportPerformanceEmployees({
        mode: bulkMode,
        csv_text: bulkCsvText,
      });
      setBulkResult(res.data || { total_rows: 0, created: 0, updated: 0, failed: 0, errors: [] });
      if (res.success) {
        notify('success', res.message || 'Bulk import processed.');
        await Promise.all([fetchRoster(), fetchRegistrationOptions({ preserveFormSelection: true })]);
      } else {
        notify('error', res.message || 'Bulk import completed with validation errors.');
      }
    } catch (err: any) {
      notify('error', err?.message || 'Bulk import failed.');
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleBulkFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBulkCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const activeCount = roster.filter((r) => r.is_active).length;
  const inactiveCount = roster.filter((r) => !r.is_active).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 pb-10">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200/70 dark:border-sky-800/70 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <UserPlus className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-sky-600 dark:text-sky-400 uppercase tracking-wider">
                  Performance Management
                </span>
                <span className="text-slate-300 dark:text-slate-700">•</span>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  Hardware-Linked Workforce Registration
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                Performance Employee Registration
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Register factory and production personnel with system-generated Employee IDs, unique Hardware IDs, Employee Types, and live Department &amp; Role bindings.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onNavigate && canViewLive && (
              <button
                type="button"
                onClick={() => onNavigate('/workforce/performance/live')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Live Monitor</span>
              </button>
            )}
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setBulkResult(null);
                  setBulkOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Bulk Import</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                fetchRoster();
                fetchRegistrationOptions({ preserveFormSelection: true });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Registration / Edit Form */}
        <div className="xl:col-span-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sticky top-20">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800 mb-5">
              <div className="flex items-center gap-2">
                {editingEmployee ? (
                  <Edit3 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                ) : (
                  <BadgeCheck className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                )}
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {editingEmployee ? `Edit Employee (${editingEmployee.emp_id})` : 'Register Performance Employee'}
                </h2>
              </div>
              {editingEmployee && (
                <button
                  type="button"
                  onClick={() => resetToNewRegistration()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-3 h-3" />
                  Cancel Edit
                </button>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Auto-Generated Read-Only Employee ID */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between mb-1.5">
                  <span>Employee ID</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 px-1.5 py-0.5 rounded">
                    <Lock className="w-2.5 h-2.5" />
                    {editingEmployee ? 'Locked (Immutable)' : 'System Auto-Generated'}
                  </span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    disabled
                    value={
                      editingEmployee
                        ? editingEmployee.emp_id
                        : nextEmpIdPreview
                        ? `${nextEmpIdPreview} (Auto-generated on save)`
                        : 'Auto-generated on save'
                    }
                    className="w-full px-3 py-2 text-xs font-mono font-bold bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl cursor-not-allowed select-none"
                  />
                </div>
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                  {editingEmployee
                    ? 'Employee ID cannot be edited after registration to preserve performance history.'
                    : 'Assigned automatically by PostgreSQL upon saving to guarantee uniqueness.'}
                </p>
              </div>

              {/* First & Last Name */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                    First Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => {
                      setFirstName(e.target.value);
                      if (fieldErrors.first_name) setFieldErrors((prev) => ({ ...prev, first_name: '' }));
                    }}
                    placeholder="First name"
                    className={`w-full px-3 py-2 text-xs bg-slate-50/70 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 border rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/20 ${
                      fieldErrors.first_name ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700 focus:border-sky-500'
                    }`}
                  />
                  {fieldErrors.first_name && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.first_name}</p>
                  )}
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                    Last Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => {
                      setLastName(e.target.value);
                      if (fieldErrors.last_name) setFieldErrors((prev) => ({ ...prev, last_name: '' }));
                    }}
                    placeholder="Last name"
                    className={`w-full px-3 py-2 text-xs bg-slate-50/70 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 border rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/20 ${
                      fieldErrors.last_name ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700 focus:border-sky-500'
                    }`}
                  />
                  {fieldErrors.last_name && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.last_name}</p>
                  )}
                </div>
              </div>

              {/* Hardware ID */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <Cpu className="w-3.5 h-3.5 text-slate-400" />
                  <span>Hardware ID</span>
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={hardwareId}
                  onChange={(e) => {
                    setHardwareId(e.target.value.toUpperCase());
                    if (fieldErrors.hardware_id) setFieldErrors((prev) => ({ ...prev, hardware_id: '' }));
                  }}
                  placeholder="e.g. HW-LINE1-001 or RFID-A4B2"
                  className={`w-full px-3 py-2 text-xs font-mono bg-slate-50/70 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 border rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/20 ${
                    fieldErrors.hardware_id
                      ? 'border-rose-400 bg-rose-50/30 dark:bg-rose-950/20'
                      : 'border-slate-200 dark:border-slate-700 focus:border-sky-500'
                  }`}
                />
                {fieldErrors.hardware_id ? (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 flex items-center gap-1">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>{fieldErrors.hardware_id}</span>
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                    Unique identifier linking this employee to their hardware performance device.
                  </p>
                )}
              </div>

              {/* Employee Type */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                  Employee Type <span className="text-rose-500">*</span>
                </label>
                <select
                  value={employeeType}
                  onChange={(e) => {
                    hasManualDropdownChangeRef.current = true;
                    setEmployeeType(e.target.value as PerformanceEmployeeType);
                    if (fieldErrors.employee_type) setFieldErrors((prev) => ({ ...prev, employee_type: '' }));
                  }}
                  className={`w-full px-3 py-2 text-xs bg-slate-50/70 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 border rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/20 ${
                    fieldErrors.employee_type ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700 focus:border-sky-500'
                  }`}
                >
                  {EMPLOYEE_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {fieldErrors.employee_type && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.employee_type}</p>
                )}
              </div>

              {/* Department Searchable Dropdown */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  <span>Department</span>
                  <span className="text-rose-500">*</span>
                </label>
                <SearchableSelect
                  value={departmentId}
                  onChange={(val) => {
                    hasManualDropdownChangeRef.current = true;
                    setDepartmentId(val ? Number(val) : null);
                    if (fieldErrors.department_id) setFieldErrors((prev) => ({ ...prev, department_id: '' }));
                  }}
                  options={departmentOptions}
                  loading={optionsLoading}
                  placeholder="Select Department"
                  searchPlaceholder="Search departments..."
                  emptyMessage="No active departments available. Create one in Department Management."
                  error={fieldErrors.department_id}
                />
              </div>

              {/* Role Searchable Dropdown */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                  <span>Role</span>
                  <span className="text-rose-500">*</span>
                </label>
                <SearchableSelect
                  value={roleId}
                  onChange={(val) => {
                    hasManualDropdownChangeRef.current = true;
                    setRoleId(val ? Number(val) : null);
                    if (fieldErrors.role_id) setFieldErrors((prev) => ({ ...prev, role_id: '' }));
                  }}
                  options={roleOptions}
                  loading={optionsLoading}
                  placeholder="Select active role..."
                  searchPlaceholder="Search roles..."
                  emptyMessage="No active roles available. Create one in Role Management."
                  error={fieldErrors.role_id}
                />
              </div>

              {!editingEmployee && (latestDefaults.department_id || latestDefaults.role_id) && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Employee Type, Department, and Role default to your most recently registered employee and remain selected for consecutive entries.
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting || !canManage}
                className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white transition-colors flex items-center justify-center gap-2 disabled:opacity-60 ${
                  editingEmployee
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-sky-600 hover:bg-sky-700'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>{editingEmployee ? 'Saving Changes...' : 'Registering Employee...'}</span>
                  </>
                ) : (
                  <>
                    {editingEmployee ? <Edit3 className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                    <span>{!canManage ? 'View Only (No Manage Permission)' : editingEmployee ? 'Save Employee Changes' : 'Register Performance Employee'}</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>

        {/* Right: Roster Table */}
        <div className="xl:col-span-8 space-y-4">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-slate-400 mb-1">
                <span className="text-[11px] font-bold uppercase tracking-wider">Registered</span>
                <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              </div>
              <div className="text-2xl font-black font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {roster.length}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-slate-400 mb-1">
                <span className="text-[11px] font-bold uppercase tracking-wider">Active</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="text-2xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {activeCount}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-slate-400 mb-1">
                <span className="text-[11px] font-bold uppercase tracking-wider">Inactive</span>
                <XCircle className="w-4 h-4 text-slate-400" />
              </div>
              <div className="text-2xl font-black font-mono tabular-nums text-slate-600 dark:text-slate-400">
                {inactiveCount}
              </div>
            </div>
          </div>

          {/* Search & Filter Bar */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Employee ID, name, Hardware ID, department, or role..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as any)}
                className="px-3 py-2 text-xs font-medium bg-slate-50 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              >
                <option value="all">All Types</option>
                {EMPLOYEE_TYPE_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-3 py-2 text-xs font-medium bg-slate-50 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              >
                <option value="all">All Status</option>
                <option value="active">Active Only</option>
                <option value="disabled">Inactive Only</option>
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Hardware ID</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Department &amp; Role</th>
                    <th className="py-3 px-4 text-center">Events</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <div className="flex flex-col items-center gap-2">
                          <div className="w-6 h-6 border-2 border-sky-600 border-t-transparent rounded-full animate-spin" />
                          <span>Loading registered employees...</span>
                        </div>
                      </td>
                    </tr>
                  ) : roster.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-14 text-center text-slate-400">
                        <Users className="w-8 h-8 mx-auto mb-2 opacity-30" />
                        <p className="font-semibold text-slate-600 dark:text-slate-300">No performance employees registered yet</p>
                        <p className="text-[11px] text-slate-400 mt-1">
                          Use the registration form to add an employee with an auto-generated Employee ID.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    roster.map((emp) => (
                      <tr
                        key={emp.id}
                        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors ${
                          editingEmployee?.id === emp.id ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{emp.display_name}</div>
                          <div className="text-[11px] font-mono text-sky-700 dark:text-sky-400 font-semibold">{emp.emp_id}</div>
                        </td>
                        <td className="py-3 px-4">
                          {emp.hardware_id ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                              <Cpu className="w-3 h-3 text-slate-500" />
                              {emp.hardware_id}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Unassigned</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                              EMPLOYEE_TYPE_BADGE[emp.employee_type] ||
                              'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {emp.employee_type_label || 'Full-time'}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800 dark:text-slate-200">{emp.department || '—'}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{emp.role_name || emp.designation || '—'}</div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums font-bold text-slate-700 dark:text-slate-300">
                            <Activity className="w-3 h-3 text-sky-500" />
                            {emp.total_events || 0}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`text-[11px] font-semibold ${
                              emp.is_active
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {emp.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenHistory(emp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold transition-colors"
                              title="View Edit & Assignment History"
                            >
                              <History className="w-3 h-3" />
                              History
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => handleStartEdit(emp)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold transition-colors"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                            )}
                            {canManage && (
                            <button
                              type="button"
                              disabled={togglingId === emp.id}
                              onClick={() => handleToggleStatus(emp)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                                emp.is_active
                                  ? 'border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                                  : 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                              }`}
                            >
                              {emp.is_active ? (
                                <>
                                  <ToggleRight className="w-3.5 h-3.5" />
                                  Deactivate
                                </>
                              ) : (
                                <>
                                  <ToggleLeft className="w-3.5 h-3.5" />
                                  Activate
                                </>
                              )}
                            </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Employee Edit & Assignment History Drawer */}
      {historyModalEmp && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-xs">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {historyModalEmp.display_name} ({historyModalEmp.emp_id})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Hardware: {historyModalEmp.hardware_id || 'Unassigned'} • {historyModalEmp.department || '—'} / {historyModalEmp.role_name || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalEmp(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex gap-5">
              <button
                type="button"
                onClick={() => setHistoryTab('edits')}
                className={`pb-2.5 text-xs font-bold border-b-2 ${
                  historyTab === 'edits'
                    ? 'border-sky-600 text-sky-600 dark:text-sky-400'
                    : 'border-transparent text-slate-500 dark:text-slate-400'
                }`}
              >
                Edit History ({historyData.edit_history.length})
              </button>
              <button
                type="button"
                onClick={() => setHistoryTab('assignments')}
                className={`pb-2.5 text-xs font-bold border-b-2 ${
                  historyTab === 'assignments'
                    ? 'border-sky-600 text-sky-600 dark:text-sky-400'
                    : 'border-transparent text-slate-500 dark:text-slate-400'
                }`}
              >
                Operation Assignment History ({historyData.assignment_history.length})
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              {historyLoading ? (
                <div className="py-12 text-center text-xs text-slate-400">Loading history from PostgreSQL...</div>
              ) : historyTab === 'edits' ? (
                historyData.edit_history.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    No edit history recorded for this employee yet.
                  </div>
                ) : (
                  historyData.edit_history.map((h: any) => (
                    <div
                      key={h.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase text-sky-700 dark:text-sky-400">{h.action}</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {h.created_at ? new Date(h.created_at).toLocaleString() : ''}
                        </span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">
                        Changed by <span className="font-semibold">{h.changed_by || 'System'}</span>
                        {Array.isArray(h.changed_fields) && h.changed_fields.length > 0 && (
                          <span className="ml-2 text-slate-500">Fields: {h.changed_fields.join(', ')}</span>
                        )}
                      </div>
                    </div>
                  ))
                )
              ) : historyData.assignment_history.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  No operation assignments recorded for this employee yet.
                </div>
              ) : (
                historyData.assignment_history.map((a: any) => (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {a.operation_code} — {a.operation_name}
                      </span>
                      <span
                        className={`font-semibold uppercase text-[10px] ${
                          a.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {a.status}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      Product: {a.product_name || 'General'} • Shift: {a.shift_name || 'Default'} • Workstation:{' '}
                      {a.workstation_code || 'Floor'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {a.start_at ? new Date(a.start_at).toLocaleString() : '—'} →{' '}
                      {a.end_at ? new Date(a.end_at).toLocaleString() : 'Active'}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk Employee Import / Update Modal */}
      {bulkOpen && canManage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Bulk Import &amp; Update Performance Employees
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Validates active departments/roles, detects duplicate Hardware IDs &amp; Employee IDs, and auto-generates EMP IDs.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleBulkImportSubmit} className="p-6 space-y-4 overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 text-xs">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Import Mode:</label>
                  <select
                    value={bulkMode}
                    onChange={(e) => setBulkMode(e.target.value as 'create_only' | 'upsert')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="create_only">Create New Only (Reject existing emp_id)</option>
                    <option value="upsert">Create &amp; Update Existing (Match by emp_id)</option>
                  </select>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Load CSV File</span>
                  <input type="file" accept=".csv,text/csv" onChange={handleBulkFileUpload} className="hidden" />
                </label>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  CSV Data (Headers: first_name, last_name, hardware_id, employee_type, department, role, optional emp_id)
                </label>
                <textarea
                  rows={7}
                  value={bulkCsvText}
                  onChange={(e) => setBulkCsvText(e.target.value)}
                  className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              {bulkResult && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs bg-slate-50 dark:bg-slate-950/60">
                  <div className="flex flex-wrap gap-4 font-semibold">
                    <span>Total Rows: {bulkResult.total_rows}</span>
                    <span className="text-emerald-700 dark:text-emerald-400">Created: {bulkResult.created}</span>
                    <span className="text-sky-700 dark:text-sky-400">Updated: {bulkResult.updated}</span>
                    <span className="text-rose-700 dark:text-rose-400">Errors: {bulkResult.failed}</span>
                  </div>
                  {Array.isArray(bulkResult.errors) && bulkResult.errors.length > 0 && (
                    <div className="max-h-36 overflow-y-auto border-t border-slate-200 dark:border-slate-800 pt-2 space-y-1">
                      {bulkResult.errors.map((err: any, i: number) => (
                        <div key={i} className="text-rose-700 dark:text-rose-400 font-mono text-[11px]">
                          Row #{err.row} [{err.field}]: {err.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={bulkSubmitting}
                  className="px-4 py-2 text-xs font-semibold rounded-xl bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-60"
                >
                  {bulkSubmitting ? 'Processing...' : 'Validate & Import'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
