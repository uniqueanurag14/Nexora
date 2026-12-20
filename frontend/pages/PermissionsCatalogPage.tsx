import React, { useEffect, useState, useMemo } from 'react';
import { api } from '../services/api';
import { Permission, Role } from '../types';
import {
  Key,
  Shield,
  Search,
  Filter,
  RefreshCw,
  CheckCircle2,
  Lock,
  Layers,
  ArrowRight,
} from 'lucide-react';

interface PermissionsCatalogPageProps {
  onNavigate?: (route: string) => void;
}

export const PermissionsCatalogPage: React.FC<PermissionsCatalogPageProps> = ({ onNavigate }) => {
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedModuleFilter, setSelectedModuleFilter] = useState('all');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('all');

  const fetchData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [permsRes, rolesRes] = await Promise.all([
        api.listPermissions(),
        api.listRoles(),
      ]);

      if (permsRes.success && permsRes.data) {
        setPermissions(permsRes.data);
      } else {
        setError(permsRes.message || 'Failed to fetch permissions');
      }

      if (rolesRes.success && rolesRes.data) {
        setRoles(rolesRes.data);
      }
    } catch {
      setError('Failed to connect to the server.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const modules = useMemo(() => {
    const set = new Set<string>();
    permissions.forEach(p => {
      if (p.module) set.add(p.module);
    });
    return Array.from(set).sort();
  }, [permissions]);

  const categories = useMemo(() => {
    const set = new Set<string>(['action', 'menu', 'data']);
    permissions.forEach(p => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, [permissions]);

  const filteredPermissions = useMemo(() => {
    return permissions.filter(p => {
      if (selectedModuleFilter !== 'all' && p.module !== selectedModuleFilter) return false;
      if (selectedCategoryFilter !== 'all' && p.category !== selectedCategoryFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const code = (p.code || '').toLowerCase();
        const name = (p.name || '').toLowerCase();
        const desc = (p.description || '').toLowerCase();
        const mod = (p.module || '').toLowerCase();

        return code.includes(q) || name.includes(q) || desc.includes(q) || mod.includes(q);
      }

      return true;
    });
  }, [permissions, searchQuery, selectedModuleFilter, selectedCategoryFilter]);

  // Group by module
  const groupedPermissions = useMemo(() => {
    const groups: Record<string, Permission[]> = {};
    filteredPermissions.forEach(p => {
      const mod = p.module || 'General';
      if (!groups[mod]) groups[mod] = [];
      groups[mod].push(p);
    });
    return groups;
  }, [filteredPermissions]);

  const getRolesForPermission = (permCode: string) => {
    return roles.filter(r => {
      if (r.code === 'super_admin') return true;
      return (r.permissions || []).includes(permCode) || (r.permissions || []).includes('*');
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
              <Key className="w-7 h-7 text-sky-600 dark:text-sky-400" />
              Permissions Catalog & Directory
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300">
              {filteredPermissions.length} Permission{filteredPermissions.length !== 1 ? 's' : ''}
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Authoritative registry of all system authorization capabilities, categorized by module and mapped to assigned roles.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={fetchData}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 shadow-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh Catalog
          </button>

          {onNavigate && (
            <button
              onClick={() => onNavigate('/roles')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-sm transition-all"
            >
              <Shield className="w-4 h-4" />
              Open Roles & Matrix
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-300 text-sm">
          {error}
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row gap-3 items-center justify-between">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search permissions by name, module, or description..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full pl-9.5 pr-4 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/20 bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <span>Module:</span>
            <select
              value={selectedModuleFilter}
              onChange={e => setSelectedModuleFilter(e.target.value)}
              className="py-1.5 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 focus:outline-none"
            >
              <option value="all">All Modules</option>
              {modules.map(m => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
            <span>Category:</span>
            <select
              value={selectedCategoryFilter}
              onChange={e => setSelectedCategoryFilter(e.target.value)}
              className="py-1.5 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 focus:outline-none"
            >
              <option value="all">All Categories</option>
              {categories.map(cat => (
                <option key={cat} value={cat}>
                  {cat === 'action'
                    ? 'Actions'
                    : cat === 'menu'
                    ? 'Navigation Menus'
                    : cat === 'data'
                    ? 'Data Access'
                    : cat.charAt(0).toUpperCase() + cat.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Permissions List */}
      {isLoading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500 dark:text-slate-400 flex flex-col items-center justify-center gap-3 shadow-xs">
          <div className="w-7 h-7 border-2 border-sky-600 border-t-transparent rounded-full animate-spin" />
          <span className="font-medium text-slate-600 dark:text-slate-300">Loading system catalog...</span>
        </div>
      ) : Object.keys(groupedPermissions).length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center shadow-xs">
          <Key className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">No Permissions Found</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Try clearing your search query or filters.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {Object.entries(groupedPermissions).map(([modName, perms]) => (
            <div key={modName} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="px-6 py-3.5 bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">{modName} Module</h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                    {perms.length} permission{perms.length !== 1 ? 's' : ''}
                  </span>
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {perms.map(p => {
                  const assignedRoles = getRolesForPermission(p.code);
                  return (
                    <div key={p.code} className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/50 dark:hover:bg-slate-800/60 transition-colors">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{p.name}</span>
                          <span className="px-2 py-0.2 rounded text-[10px] uppercase font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                            {p.category === 'action' ? 'Action' : p.category === 'menu' ? 'Menu' : p.category === 'data' ? 'Data' : p.category}
                          </span>
                        </div>
                        {p.description && (
                          <p className="text-xs text-slate-500 dark:text-slate-400">{p.description}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] text-slate-400 font-semibold mr-1">Granted to:</span>
                        {assignedRoles.length === 0 ? (
                          <span className="text-[10px] italic text-slate-400">No roles assigned</span>
                        ) : (
                          assignedRoles.map(r => (
                            <span
                              key={r.id}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                !r.is_active && r.code !== 'super_admin'
                                  ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-400 line-through border border-slate-200 dark:border-slate-700'
                                  : r.code === 'super_admin'
                                  ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70'
                                  : 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800/70'
                              }`}
                              title={!r.is_active && r.code !== 'super_admin' ? 'Role is currently disabled' : r.name}
                            >
                              <Shield className="w-2.5 h-2.5" />
                              {r.name}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
