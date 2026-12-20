import React, { useState, useEffect, useCallback } from 'react';
import {
  Building2,
  Plus,
  Search,
  Eye,
  Edit2,
  Trash2,
  Power,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  X,
  RefreshCw,
} from 'lucide-react';
import { Department, DepartmentCreateDTO, DepartmentUpdateDTO } from '../types';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { DepartmentWizardModal, WizardSubmitResult } from '../components/DepartmentWizardModal';
import { DepartmentDetailsModal } from '../components/DepartmentDetailsModal';

interface DepartmentsManagementPageProps {
  onNavigate?: (route: string) => void;
}

export const DepartmentsManagementPage: React.FC<DepartmentsManagementPageProps> = ({
  onNavigate: _onNavigate,
}) => {
  const { notify, hasPermission } = useAuth();
  const canCreate = hasPermission('departments.create');
  const canEdit = hasPermission('departments.edit') || hasPermission('departments.update');
  const canDisable = hasPermission('departments.disable');
  const canEnable = hasPermission('departments.enable') || canDisable;
  const canDelete = hasPermission('departments.delete');

  const [departments, setDepartments] = useState<Department[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Dialog states
  const [wizardMode, setWizardMode] = useState<'create' | 'edit' | null>(null);
  const [selectedDept, setSelectedDept] = useState<Department | null>(null);
  const [viewingDept, setViewingDept] = useState<Department | null>(null);
  const [statusConfirmDept, setStatusConfirmDept] = useState<Department | null>(null);
  const [deleteConfirmDept, setDeleteConfirmDept] = useState<Department | null>(null);
  const [isActionSubmitting, setIsActionSubmitting] = useState(false);

  const isDeptActive = (d: Department) =>
    d.status === 'active' || (d.status !== 'disabled' && d.is_active === true);

  const loadDepartments = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await api.listDepartments();
      if (res.success && Array.isArray(res.data)) {
        setDepartments(res.data);
      } else {
        const msg = res.message || 'Unable to load departments right now.';
        setLoadError(msg);
        notify('error', msg);
      }
    } catch {
      const msg = 'Unable to connect to load departments. Please try again.';
      setLoadError(msg);
      notify('error', msg);
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadDepartments();
  }, [loadDepartments]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isActionSubmitting) {
        if (statusConfirmDept) setStatusConfirmDept(null);
        else if (deleteConfirmDept) setDeleteConfirmDept(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [statusConfirmDept, deleteConfirmDept, isActionSubmitting]);

  const handleCreate = async (payload: DepartmentCreateDTO): Promise<WizardSubmitResult> => {
    try {
      const res = await api.createDepartment(payload);
      if (res.success && res.data) {
        notify('success', `Department created successfully! Code: ${res.data.code}`);
        await loadDepartments();
        return { ok: true, department: res.data };
      }
      return { ok: false, error: res.message || 'Unable to create the department.' };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Unable to create the department. Please try again.' };
    }
  };

  const handleEdit = async (id: number, payload: DepartmentUpdateDTO): Promise<WizardSubmitResult> => {
    try {
      const res = await api.updateDepartment(id, payload);
      if (res.success && res.data) {
        notify('success', `Department "${res.data.name}" updated successfully.`);
        await loadDepartments();
        return { ok: true, department: res.data };
      }
      return { ok: false, error: res.message || 'Unable to update the department.' };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Unable to update the department. Please try again.' };
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!statusConfirmDept) return;
    setIsActionSubmitting(true);
    try {
      const nextActive = !isDeptActive(statusConfirmDept);
      const res = await api.toggleDepartmentStatus(
        statusConfirmDept.id,
        nextActive ? 'active' : 'disabled'
      );
      if (res.success) {
        notify(
          'success',
          `Department "${statusConfirmDept.name}" has been ${nextActive ? 'enabled' : 'disabled'}.`
        );
        setStatusConfirmDept(null);
        await loadDepartments();
      } else {
        notify('error', res.message || 'Unable to update department status.');
      }
    } catch {
      notify('error', 'Unable to update department status. Please try again.');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirmDept) return;
    setIsActionSubmitting(true);
    try {
      const res = await api.deleteDepartment(deleteConfirmDept.id);
      if (res.success) {
        notify('success', `Department "${deleteConfirmDept.name}" has been deleted.`);
        setDeleteConfirmDept(null);
        await loadDepartments();
      } else {
        notify('error', res.message || 'Unable to delete this department.');
      }
    } catch (err: any) {
      notify('error', err?.message || 'Unable to delete this department. Please try again.');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const openCreate = () => {
    setSelectedDept(null);
    setWizardMode('create');
  };

  const openEdit = (dept: Department) => {
    setViewingDept(null);
    setSelectedDept(dept);
    setWizardMode('edit');
  };

  const openStatusConfirm = (dept: Department) => {
    setViewingDept(null);
    setStatusConfirmDept(dept);
  };

  const openDeleteConfirm = (dept: Department) => {
    setViewingDept(null);
    setDeleteConfirmDept(dept);
  };

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
  };

  const query = searchQuery.trim().toLowerCase();
  const filtered = departments.filter(d => {
    const matchesSearch =
      !query ||
      d.name.toLowerCase().includes(query) ||
      d.code.toLowerCase().includes(query) ||
      (d.email && d.email.toLowerCase().includes(query)) ||
      (d.mobile_no && d.mobile_no.toLowerCase().includes(query)) ||
      (d.description && d.description.toLowerCase().includes(query));

    const matchesStatus =
      statusFilter === 'all'
        ? true
        : statusFilter === 'active'
        ? isDeptActive(d)
        : !isDeptActive(d);

    return matchesSearch && matchesStatus;
  });

  const activeCount = departments.filter(isDeptActive).length;
  const inactiveCount = departments.length - activeCount;
  const totalStaff = departments.reduce((sum, d) => sum + (d.employee_count || 0), 0);
  const hasActiveFilter = Boolean(query) || statusFilter !== 'all';

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 pb-12">
      {/* Dedicated Right-Side Content Panel */}
      <section
        aria-label="Department Management"
        className="w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        {/* A. Page Header */}
        <div className="px-5 sm:px-6 lg:px-8 py-5 sm:py-6 border-b border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/70 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold text-[#101B32] dark:text-slate-100 tracking-tight">
                Department Management
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
                Create, organize and manage your company departments and their contact information.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={loadDepartments}
              disabled={isLoading}
              aria-label="Refresh departments"
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[#0084CC] dark:text-sky-400' : ''}`} />
              <span>Refresh</span>
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0084CC] hover:bg-[#0074b4] text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
              >
                <Plus className="w-4 h-4" />
                <span>Add Department</span>
              </button>
            )}
          </div>
        </div>

        {/* B. Department Overview (Clickable Summary Strip) */}
        <div
          role="group"
          aria-label="Filter departments by status"
          className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30"
        >
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            aria-pressed={statusFilter === 'all'}
            className={`relative text-left px-5 sm:px-6 lg:px-8 py-4 sm:py-5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0084CC] ${
              statusFilter === 'all'
                ? 'bg-white dark:bg-slate-900 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#0084CC] dark:after:bg-sky-400'
                : 'hover:bg-white/70 dark:hover:bg-slate-900/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Total Departments
              </span>
              <span className="text-[11px] font-medium text-[#0084CC] dark:text-sky-400">
                {statusFilter === 'all' ? 'Viewing' : 'Show all'}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              {isLoading ? (
                <span className="inline-block h-8 w-12 rounded-md bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#101B32] dark:text-slate-100">
                  {departments.length}
                </span>
              )}
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {totalStaff} assigned {totalStaff === 1 ? 'person' : 'people'}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('active')}
            aria-pressed={statusFilter === 'active'}
            className={`relative text-left px-5 sm:px-6 lg:px-8 py-4 sm:py-5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0084CC] ${
              statusFilter === 'active'
                ? 'bg-white dark:bg-slate-900 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-emerald-600 dark:after:bg-emerald-400'
                : 'hover:bg-white/70 dark:hover:bg-slate-900/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Active Departments
              </span>
              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                {statusFilter === 'active' ? 'Viewing' : 'Filter'}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              {isLoading ? (
                <span className="inline-block h-8 w-12 rounded-md bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {activeCount}
                </span>
              )}
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Available for assignment
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('inactive')}
            aria-pressed={statusFilter === 'inactive'}
            className={`relative text-left px-5 sm:px-6 lg:px-8 py-4 sm:py-5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0084CC] ${
              statusFilter === 'inactive'
                ? 'bg-white dark:bg-slate-900 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-slate-500 dark:after:bg-slate-400'
                : 'hover:bg-white/70 dark:hover:bg-slate-900/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Inactive Departments
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {statusFilter === 'inactive' ? 'Viewing' : 'Filter'}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              {isLoading ? (
                <span className="inline-block h-8 w-12 rounded-md bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {inactiveCount}
                </span>
              )}
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Paused or disabled
              </span>
            </div>
          </button>
        </div>

        {/* Search & Filter Toolbar */}
        <div className="px-5 sm:px-6 lg:px-8 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-lg">
            <Search
              aria-hidden="true"
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              placeholder="Search by department name or code..."
              aria-label="Search by department name or code"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-9 py-2.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-[#101B32] dark:text-slate-100 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 justify-between md:justify-end">
            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
              >
                Clear filters
              </button>
            )}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'inactive', label: 'Inactive' },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                    statusFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-[#101B32] dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#101B32] dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Inline Error Banner */}
        {loadError && !isLoading && (
          <div className="mx-5 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{loadError}</span>
            </div>
            <button
              type="button"
              onClick={loadDepartments}
              className="font-semibold underline whitespace-nowrap shrink-0"
            >
              Try again
            </button>
          </div>
        )}

        {/* C. Department List — Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-3.5 px-5 sm:px-6 lg:pl-8">Department Name</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Department Code</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Email Address</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Mobile No.</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Status</th>
                <th className="py-3.5 px-5 sm:px-6 lg:pr-8 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm text-[#101B32] dark:text-slate-100">
              {isLoading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx}>
                    <td className="py-4 px-5 sm:px-6 lg:pl-8">
                      <div className="h-4 w-40 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                      <div className="h-3 w-56 rounded bg-slate-100 dark:bg-slate-800/60 mt-1.5 animate-pulse" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-16 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-36 rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-28 rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-16 rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                    </td>
                    <td className="py-4 px-5 sm:px-6 lg:pr-8 text-right">
                      <div className="h-8 w-28 ml-auto rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-16 px-6 text-center">
                    <EmptyDepartmentsState
                      hasAnyDepartments={departments.length > 0}
                      canCreate={canCreate}
                      onCreate={openCreate}
                      onClearFilters={clearFilters}
                    />
                  </td>
                </tr>
              ) : (
                filtered.map(dept => {
                  const active = isDeptActive(dept);
                  const staffCount = dept.employee_count ?? 0;
                  return (
                    <tr
                      key={dept.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-5 sm:px-6 lg:pl-8 max-w-xs">
                        <button
                          type="button"
                          onClick={() => setViewingDept(dept)}
                          className="text-left font-semibold text-sm text-[#101B32] dark:text-slate-100 hover:text-[#0084CC] dark:hover:text-sky-400 transition-colors focus:outline-none focus-visible:underline"
                        >
                          {dept.name}
                        </button>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 min-w-0">
                          <span className="font-mono tabular-nums shrink-0">
                            {staffCount} assigned
                          </span>
                          {dept.description?.trim() && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{dept.description.trim()}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="inline-block font-mono tabular-nums text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-200">
                          {dept.code}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 max-w-[220px]">
                        {dept.email?.trim() ? (
                          <span className="block text-xs text-slate-700 dark:text-slate-300 truncate">
                            {dept.email.trim()}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500">Not added</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {dept.mobile_no?.trim() ? (
                          <span className="font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                            {dept.mobile_no.trim()}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500">Not added</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {active ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Active</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>Inactive</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 sm:px-6 lg:pr-8 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingDept(dept)}
                            title="View details"
                            aria-label={`View details for ${dept.name}`}
                            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-[#0084CC] dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEdit(dept)}
                              title="Edit department"
                              aria-label={`Edit ${dept.name}`}
                              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-[#0084CC] dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {(active ? canDisable : canEnable) && (
                            <button
                              type="button"
                              onClick={() => openStatusConfirm(dept)}
                              title={active ? 'Disable department' : 'Enable department'}
                              aria-label={active ? `Disable ${dept.name}` : `Enable ${dept.name}`}
                              className={`w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                                active
                                  ? 'hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                                  : 'hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'
                              }`}
                            >
                              <Power className="w-4 h-4" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => openDeleteConfirm(dept)}
                              title="Delete department"
                              aria-label={`Delete ${dept.name}`}
                              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* C. Department List — Mobile Layout */}
        <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800">
          {isLoading ? (
            Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="p-4 space-y-2">
                <div className="h-4 w-40 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-3 w-24 rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                <div className="h-3 w-48 rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
              </div>
            ))
          ) : filtered.length === 0 ? (
            <div className="py-12 px-5 text-center">
              <EmptyDepartmentsState
                hasAnyDepartments={departments.length > 0}
                canCreate={canCreate}
                onCreate={openCreate}
                onClearFilters={clearFilters}
              />
            </div>
          ) : (
            filtered.map(dept => {
              const active = isDeptActive(dept);
              return (
                <div key={dept.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setViewingDept(dept)}
                        className="text-left text-sm font-bold text-[#101B32] dark:text-slate-100 break-words"
                      >
                        {dept.name}
                      </button>
                      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-semibold tabular-nums text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                          {dept.code}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {dept.employee_count ?? 0} assigned
                        </span>
                      </div>
                    </div>
                    {active ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Active</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Inactive</span>
                      </span>
                    )}
                  </div>

                  <dl className="space-y-1 text-xs">
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">Email Address</dt>
                      <dd className="text-slate-700 dark:text-slate-300 truncate">
                        {dept.email?.trim() || 'Not added'}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">Mobile No.</dt>
                      <dd className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {dept.mobile_no?.trim() || 'Not added'}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setViewingDept(dept)}
                      className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View</span>
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEdit(dept)}
                        className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-[#0084CC] dark:text-sky-400"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                    {(active ? canDisable : canEnable) && (
                      <button
                        type="button"
                        onClick={() => openStatusConfirm(dept)}
                        className="min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                        aria-label={active ? `Disable ${dept.name}` : `Enable ${dept.name}`}
                      >
                        <Power className="w-4 h-4" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => openDeleteConfirm(dept)}
                        className="min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400"
                        aria-label={`Delete ${dept.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 lg:px-8 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
            Showing {filtered.length} of {departments.length}{' '}
            {departments.length === 1 ? 'department' : 'departments'}
          </span>
          <span>
            {hasActiveFilter
              ? 'Filtered view — click Clear filters to see all departments'
              : 'Select any department name to inspect its full details'}
          </span>
        </div>
      </section>

      {/* Guided 3-Step Add / Edit Wizard */}
      {wizardMode && ((wizardMode === 'create' && canCreate) || (wizardMode === 'edit' && canEdit && selectedDept)) && (
        <DepartmentWizardModal
          mode={wizardMode}
          initialDepartment={selectedDept}
          existingDepartments={departments}
          canDisable={canDisable}
          onClose={() => {
            setWizardMode(null);
            setSelectedDept(null);
          }}
          onSubmitCreate={handleCreate}
          onSubmitEdit={handleEdit}
        />
      )}

      {/* Department Details Modal */}
      {viewingDept && (
        <DepartmentDetailsModal
          department={viewingDept}
          canEdit={canEdit}
          canDisable={canDisable}
          canDelete={canDelete}
          onClose={() => setViewingDept(null)}
          onEdit={openEdit}
          onToggleStatus={openStatusConfirm}
          onDelete={openDeleteConfirm}
        />
      )}

      {/* Enable / Disable Confirmation Modal */}
      {statusConfirmDept && (isDeptActive(statusConfirmDept) ? canDisable : canEnable) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 dark:bg-slate-950/80 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-status-confirm-title"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                  isDeptActive(statusConfirmDept)
                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                <Power className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2
                  id="dept-status-confirm-title"
                  className="text-base font-bold text-[#101B32] dark:text-slate-100"
                >
                  {isDeptActive(statusConfirmDept) ? 'Disable Department?' : 'Enable Department?'}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  {isDeptActive(statusConfirmDept) ? (
                    <>
                      Are you sure you want to disable{' '}
                      <strong className="text-[#101B32] dark:text-slate-100">{statusConfirmDept.name}</strong>{' '}
                      (<span className="font-mono">{statusConfirmDept.code}</span>)? It will be hidden from new user assignments until enabled again.
                    </>
                  ) : (
                    <>
                      Enable{' '}
                      <strong className="text-[#101B32] dark:text-slate-100">{statusConfirmDept.name}</strong>{' '}
                      (<span className="font-mono">{statusConfirmDept.code}</span>) so it can be selected for staff assignments again?
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setStatusConfirmDept(null)}
                disabled={isActionSubmitting}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmToggleStatus}
                disabled={isActionSubmitting}
                className={`px-4 py-2 text-xs font-bold text-white rounded-xl transition-colors disabled:opacity-50 ${
                  isDeptActive(statusConfirmDept)
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {isActionSubmitting
                  ? 'Updating...'
                  : isDeptActive(statusConfirmDept)
                  ? 'Yes, Disable'
                  : 'Yes, Enable'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Safeguard Modal */}
      {deleteConfirmDept && canDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 dark:bg-slate-950/80 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-delete-confirm-title"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                  (deleteConfirmDept.employee_count || 0) > 0
                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
                    : 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2
                  id="dept-delete-confirm-title"
                  className="text-base font-bold text-[#101B32] dark:text-slate-100"
                >
                  {(deleteConfirmDept.employee_count || 0) > 0
                    ? 'Cannot Delete Department Yet'
                    : `Delete "${deleteConfirmDept.name}"?`}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  {(deleteConfirmDept.employee_count || 0) > 0 ? (
                    <>
                      <strong className="text-[#101B32] dark:text-slate-100">{deleteConfirmDept.name}</strong>{' '}
                      (<span className="font-mono">{deleteConfirmDept.code}</span>) currently has{' '}
                      <strong className="text-[#101B32] dark:text-slate-100">
                        {deleteConfirmDept.employee_count}{' '}
                        {deleteConfirmDept.employee_count === 1 ? 'assigned user' : 'assigned users'}
                      </strong>
                      . Please move those users to another department before deleting this one.
                    </>
                  ) : (
                    <>
                      This permanently removes{' '}
                      <strong className="text-[#101B32] dark:text-slate-100">{deleteConfirmDept.name}</strong>{' '}
                      and its code <strong className="font-mono">{deleteConfirmDept.code}</strong>. Its code will never be reused for another department.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmDept(null)}
                disabled={isActionSubmitting}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
              >
                {(deleteConfirmDept.employee_count || 0) > 0 ? 'Close' : 'Cancel'}
              </button>
              {(deleteConfirmDept.employee_count || 0) === 0 && (
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={isActionSubmitting}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors disabled:opacity-50"
                >
                  {isActionSubmitting ? 'Deleting...' : 'Yes, Delete'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface EmptyDepartmentsStateProps {
  hasAnyDepartments: boolean;
  canCreate: boolean;
  onCreate: () => void;
  onClearFilters: () => void;
}

const EmptyDepartmentsState: React.FC<EmptyDepartmentsStateProps> = ({
  hasAnyDepartments,
  canCreate,
  onCreate,
  onClearFilters,
}) => (
  <div className="flex flex-col items-center justify-center max-w-sm mx-auto">
    <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 flex items-center justify-center mb-3">
      <Building2 className="w-6 h-6" />
    </div>
    <h3 className="text-sm font-bold text-[#101B32] dark:text-slate-100">
      {hasAnyDepartments ? 'No matching departments' : 'No departments yet'}
    </h3>
    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
      {hasAnyDepartments
        ? 'No departments match your current search or status filter.'
        : 'Add your first department to start organizing teams and contact details.'}
    </p>
    <div className="mt-4">
      {hasAnyDepartments ? (
        <button
          type="button"
          onClick={onClearFilters}
          className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          Clear filters
        </button>
      ) : canCreate ? (
        <button
          type="button"
          onClick={onCreate}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0084CC] hover:bg-[#0074b4] rounded-xl transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Add Department</span>
        </button>
      ) : null}
    </div>
  </div>
);
