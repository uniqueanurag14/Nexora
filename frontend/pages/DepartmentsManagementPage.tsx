import React, { useState, useEffect } from 'react';
import {
  Building2,
  Plus,
  Search,
  Filter,
  Users,
  Edit2,
  Trash2,
  Power,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  X,
  ShieldCheck,
  Building,
  RefreshCw,
} from 'lucide-react';
import { Department, DepartmentCreateDTO, DepartmentUpdateDTO } from '../types';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';

interface DepartmentsManagementPageProps {
  onNavigate?: (route: string) => void;
}

export const DepartmentsManagementPage: React.FC<DepartmentsManagementPageProps> = ({
  onNavigate: _onNavigate,
}) => {
  const { notify } = useAuth();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Modal states
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [activeDept, setActiveDept] = useState<Department | null>(null);

  // Form states
  const [formData, setFormData] = useState<{
    code: string;
    name: string;
    description: string;
    is_active: boolean;
  }>({
    code: '',
    name: '',
    description: '',
    is_active: true,
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadDepartments = async () => {
    setIsLoading(true);
    try {
      const res = await api.listDepartments();
      if (res.success && res.data) {
        setDepartments(res.data);
      } else {
        notify('error', res.message || 'Failed to load departments');
      }
    } catch {
      notify('error', 'Network error while loading departments');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadDepartments();
  }, []);

  const openCreateModal = () => {
    setFormData({
      code: '',
      name: '',
      description: '',
      is_active: true,
    });
    setFormErrors({});
    setIsCreateModalOpen(true);
  };

  const isDeptActive = (d: Department) => d.status === 'active' || d.is_active === true;

  const openEditModal = (dept: Department) => {
    setActiveDept(dept);
    setFormData({
      code: dept.code,
      name: dept.name,
      description: dept.description || '',
      is_active: isDeptActive(dept),
    });
    setFormErrors({});
    setIsEditModalOpen(true);
  };

  const openDeleteModal = (dept: Department) => {
    setActiveDept(dept);
    setIsDeleteModalOpen(true);
  };

  const validateForm = () => {
    const errors: Record<string, string> = {};
    if (!formData.name.trim()) {
      errors.name = 'Department name is required';
    }
    if (!formData.code.trim()) {
      errors.code = 'Department code is required';
    } else if (!/^[A-Za-z0-9_-]{2,20}$/.test(formData.code.trim())) {
      errors.code = 'Code must be 2-20 alphanumeric characters, underscores or hyphens';
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;

    setIsSubmitting(true);
    try {
      const payload: DepartmentCreateDTO = {
        name: formData.name.trim(),
        code: formData.code.trim().toUpperCase(),
        description: formData.description.trim() || undefined,
        status: formData.is_active ? 'active' : 'disabled',
        is_active: formData.is_active,
      };

      const res = await api.createDepartment(payload);
      if (res.success) {
        notify('success', `Department "${payload.name}" created successfully`);
        setIsCreateModalOpen(false);
        loadDepartments();
      } else {
        notify('error', res.message || 'Failed to create department');
      }
    } catch (err: any) {
      notify('error', err.message || 'Error occurred while creating department');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDept || !validateForm()) return;

    setIsSubmitting(true);
    try {
      const payload: DepartmentUpdateDTO = {
        name: formData.name.trim(),
        code: formData.code.trim().toUpperCase(),
        description: formData.description.trim() || undefined,
        status: formData.is_active ? 'active' : 'disabled',
        is_active: formData.is_active,
      };

      const res = await api.updateDepartment(activeDept.id, payload);
      if (res.success) {
        notify('success', `Department "${payload.name}" updated successfully`);
        setIsEditModalOpen(false);
        loadDepartments();
      } else {
        notify('error', res.message || 'Failed to update department');
      }
    } catch (err: any) {
      notify('error', err.message || 'Error occurred while updating department');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (dept: Department) => {
    try {
      const nextActive = !isDeptActive(dept);
      const res = await api.toggleDepartmentStatus(dept.id, nextActive ? 'active' : 'disabled');
      if (res.success) {
        notify(
          'success',
          `Department "${dept.name}" ${nextActive ? 'enabled' : 'disabled'} successfully`
        );
        loadDepartments();
      } else {
        notify('error', res.message || 'Failed to update department status');
      }
    } catch {
      notify('error', 'Error toggling department status');
    }
  };

  const handleDelete = async () => {
    if (!activeDept) return;
    setIsSubmitting(true);
    try {
      const res = await api.deleteDepartment(activeDept.id);
      if (res.success) {
        notify('success', `Department "${activeDept.name}" deleted successfully`);
        setIsDeleteModalOpen(false);
        loadDepartments();
      } else {
        notify('error', res.message || 'Cannot delete department');
      }
    } catch (err: any) {
      notify('error', err.message || 'Error deleting department');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filtered department list
  const filtered = departments.filter(d => {
    const matchesSearch =
      d.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      d.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.description && d.description.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesStatus =
      statusFilter === 'all'
        ? true
        : statusFilter === 'active'
        ? isDeptActive(d)
        : !isDeptActive(d);

    return matchesSearch && matchesStatus;
  });

  const totalEmployees = departments.reduce((acc, d) => acc + (d.employee_count || 0), 0);
  const activeCount = departments.filter(isDeptActive).length;
  const inactiveCount = departments.length - activeCount;

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 pb-12 animate-in fade-in duration-200">
      {/* Dedicated Right-Side Content Panel */}
      <section
        aria-label="Department Management Content Panel"
        className="w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden"
      >
        {/* Panel Header */}
        <div className="px-5 sm:px-6 lg:px-8 py-5 sm:py-6 border-b border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200/70 dark:border-sky-800/70 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold text-[#101B32] dark:text-slate-100 tracking-tight">
                Department Management
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                Organize departments, codes, operational domains, and workforce governance.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={loadDepartments}
              disabled={isLoading}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] disabled:opacity-50"
              title="Refresh list"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[#0084CC] dark:text-sky-400' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0084CC] hover:bg-[#0074b4] text-white text-xs font-bold shadow-xs transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
            >
              <Plus className="w-4 h-4" />
              <span>Create Department</span>
            </button>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Total Departments
              </span>
              <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-[#101B32] dark:text-slate-100">
                {departments.length}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">units defined</span>
            </div>
          </div>

          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Active Units
              </span>
              <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {activeCount}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">operational</span>
            </div>
          </div>

          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Inactive Units
              </span>
              <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
                <XCircle className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {inactiveCount}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">disabled</span>
            </div>
          </div>

          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Allocated Personnel
              </span>
              <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                {totalEmployees}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">active members</span>
            </div>
          </div>
        </div>

        {/* Search and Filter Toolbar */}
        <div className="px-5 sm:px-6 lg:px-8 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-xl">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search by code, department name, or scope..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-9 py-2 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl text-xs placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Filter className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs overflow-x-auto">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === 'all'
                    ? 'bg-white dark:bg-slate-900 text-[#101B32] dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                All ({departments.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('active')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === 'active'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Active ({activeCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('inactive')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === 'inactive'
                    ? 'bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Inactive ({inactiveCount})
              </button>
            </div>
          </div>
        </div>

        {/* Departments Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">
                <th className="py-3.5 px-5 sm:px-6">Code</th>
                <th className="py-3.5 px-4">Department Name</th>
                <th className="py-3.5 px-4">Description / Scope</th>
                <th className="py-3.5 px-4">Personnel</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-5 sm:px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[#101B32] dark:text-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center gap-2.5">
                      <div className="w-6 h-6 border-2 border-[#0084CC] border-t-transparent rounded-full animate-spin" />
                      <span>Loading organizational departments...</span>
                    </div>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center gap-2.5">
                      <Building className="w-8 h-8 text-slate-300 dark:text-slate-600" />
                      <span className="font-semibold text-slate-600 dark:text-slate-300">No departments found</span>
                      <span className="text-xs text-slate-400">
                        Try clearing your search query or create a new department.
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map(dept => (
                  <tr key={dept.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition-colors">
                    <td className="py-3.5 px-5 sm:px-6 whitespace-nowrap">
                      <span className="inline-flex items-center px-2.5 py-1 rounded-md font-mono text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800">
                        {dept.code}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-xs text-[#101B32] dark:text-slate-100">{dept.name}</div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">ID: #{dept.id}</div>
                    </td>
                    <td className="py-3.5 px-4 max-w-xs">
                      <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                        {dept.description || (
                          <span className="text-slate-400 dark:text-slate-500 italic">No description provided</span>
                        )}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400 font-semibold font-mono tabular-nums text-xs border border-sky-100 dark:border-sky-800/70">
                        <Users className="w-3.5 h-3.5" />
                        <span>{dept.employee_count ?? 0}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {isDeptActive(dept) ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span>Active</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                          <XCircle className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                          <span>Disabled</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 sm:px-6 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(dept)}
                          className={`p-1.5 rounded-lg border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                            isDeptActive(dept)
                              ? 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/60'
                              : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/60'
                          }`}
                          title={isDeptActive(dept) ? 'Disable department' : 'Enable department'}
                          aria-label={isDeptActive(dept) ? `Disable ${dept.name}` : `Enable ${dept.name}`}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(dept)}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-[#0084CC] hover:bg-sky-50 dark:hover:bg-sky-950/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                          title="Edit department"
                          aria-label={`Edit ${dept.name}`}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteModal(dept)}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                          title="Delete department"
                          aria-label={`Delete ${dept.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Panel Footer */}
        <div className="px-5 sm:px-6 lg:px-8 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>Organizational unit registry synchronized with PostgreSQL</span>
          <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
            Showing {filtered.length} of {departments.length} Department{departments.length === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      {/* CREATE MODAL */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400 flex items-center justify-center font-bold">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-[#101B32] dark:text-slate-100">Create Department</h3>
                  <p className="text-[11px] text-slate-400">Add an organizational business unit</p>
                </div>
              </div>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Department Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Operations & Logistics"
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                />
                {formErrors.name && (
                  <p className="text-[11px] text-rose-500 mt-1">{formErrors.name}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Department Code <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. OPS or LOG_OPS"
                  value={formData.code}
                  onChange={e => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                  className="w-full px-3.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                />
                {formErrors.code && (
                  <p className="text-[11px] text-rose-500 mt-1">{formErrors.code}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Description / Operational Scope
                </label>
                <textarea
                  rows={3}
                  placeholder="Outline responsibilities and organizational mandate..."
                  value={formData.description}
                  onChange={e => setFormData({ ...formData, description: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="create_is_active"
                  checked={formData.is_active}
                  onChange={e => setFormData({ ...formData, is_active: e.target.checked })}
                  className="w-4 h-4 rounded text-[#0084CC] dark:text-sky-400 focus:ring-[#0084CC] border-slate-300 dark:border-slate-700"
                />
                <label htmlFor="create_is_active" className="text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  Activate department immediately for user assignment
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#0084CC] hover:bg-[#0074b4] rounded-xl shadow-xs transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Creating...' : 'Create Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT MODAL */}
      {isEditModalOpen && activeDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400 flex items-center justify-center font-bold">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-[#101B32] dark:text-slate-100">Edit Department</h3>
                  <p className="text-[11px] text-slate-400">Modify {activeDept.name} attributes</p>
                </div>
              </div>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Department Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                />
                {formErrors.name && (
                  <p className="text-[11px] text-rose-500 mt-1">{formErrors.name}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Department Code <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formData.code}
                  onChange={e => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                  className="w-full px-3.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                />
                {formErrors.code && (
                  <p className="text-[11px] text-rose-500 mt-1">{formErrors.code}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Description / Operational Scope
                </label>
                <textarea
                  rows={3}
                  value={formData.description}
                  onChange={e => setFormData({ ...formData, description: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="edit_is_active"
                  checked={formData.is_active}
                  onChange={e => setFormData({ ...formData, is_active: e.target.checked })}
                  className="w-4 h-4 rounded text-[#0084CC] dark:text-sky-400 focus:ring-[#0084CC] border-slate-300 dark:border-slate-700"
                />
                <label htmlFor="edit_is_active" className="text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  Active Department Status
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#0084CC] hover:bg-[#0074b4] rounded-xl shadow-xs transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE SAFEGUARD MODAL */}
      {isDeleteModalOpen && activeDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="p-6">
              <div className="flex items-start gap-4">
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                    (activeDept.employee_count || 0) > 0
                      ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
                      : 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#101B32] dark:text-slate-100">
                    {(activeDept.employee_count || 0) > 0
                      ? 'Deletion Blocked: Assigned Personnel'
                      : `Delete Department "${activeDept.name}"?`}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    {(activeDept.employee_count || 0) > 0 ? (
                      <>
                        Cannot delete <strong className="text-slate-800 dark:text-slate-200">{activeDept.name}</strong> ({activeDept.code}) because{' '}
                        <strong className="text-[#0084CC] dark:text-sky-400">{activeDept.employee_count} active user(s)</strong> are currently assigned to this department. Please reassign those users in User Management before deleting this department.
                      </>
                    ) : (
                      <>
                        Are you sure you want to permanently delete <strong className="text-slate-800 dark:text-slate-200">{activeDept.name}</strong> ({activeDept.code})? This action cannot be undone.
                      </>
                    )}
                  </p>
                </div>
              </div>

              {(activeDept.employee_count || 0) > 0 ? (
                <div className="mt-5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Enterprise safeguard protects relational integrity.</span>
                </div>
              ) : null}

              <div className="mt-6 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
                >
                  {(activeDept.employee_count || 0) > 0 ? 'Close' : 'Cancel'}
                </button>
                {(activeDept.employee_count || 0) === 0 && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs transition-colors disabled:opacity-50"
                  >
                    {isSubmitting ? 'Deleting...' : 'Delete Department'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
