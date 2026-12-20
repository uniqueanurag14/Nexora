import React, { useState, useEffect } from 'react';
import {
  Building2,
  X,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Edit2,
  Power,
  Trash2,
} from 'lucide-react';
import { Department } from '../types';

interface DepartmentDetailsModalProps {
  department: Department;
  canEdit: boolean;
  canDisable: boolean;
  canDelete: boolean;
  onClose: () => void;
  onEdit: (dept: Department) => void;
  onToggleStatus: (dept: Department) => void;
  onDelete: (dept: Department) => void;
}

function formatDate(iso?: string): string {
  if (!iso) return 'Not available';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not available';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export const DepartmentDetailsModal: React.FC<DepartmentDetailsModalProps> = ({
  department,
  canEdit,
  canDisable,
  canDelete,
  onClose,
  onEdit,
  onToggleStatus,
  onDelete,
}) => {
  const [copied, setCopied] = useState(false);
  const active =
    department.status === 'active' || (department.status !== 'disabled' && department.is_active === true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(department.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 dark:bg-slate-950/80 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dept-details-title"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-5 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/70 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="dept-details-title"
                className="text-base sm:text-lg font-bold text-[#101B32] dark:text-slate-100 break-words"
              >
                {department.name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                  {department.code}
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 text-[#0084CC] dark:text-sky-400 hover:underline focus:outline-none"
                  aria-label="Copy department code"
                >
                  {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <span aria-hidden="true">·</span>
                {active ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Active</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400">
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Inactive</span>
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close department details"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 sm:px-6 py-5 overflow-y-auto space-y-6">
          <div>
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Department Information
            </h3>
            <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              <div className="py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Department ID</dt>
                <dd className="text-xs font-mono tabular-nums font-semibold text-[#101B32] dark:text-slate-100">
                  {department.id}
                </dd>
              </div>
              <div className="py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Department Code</dt>
                <dd className="text-xs font-mono tabular-nums font-semibold text-[#101B32] dark:text-slate-100">
                  {department.code}
                </dd>
              </div>
              <div className="py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Assigned Staff</dt>
                <dd className="text-xs font-mono tabular-nums font-semibold text-[#101B32] dark:text-slate-100">
                  {department.employee_count ?? 0}
                </dd>
              </div>
              <div className="py-2.5">
                <dt className="text-xs text-slate-500 dark:text-slate-400 mb-1">Description</dt>
                <dd className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                  {department.description?.trim() || (
                    <span className="text-slate-400">No description provided.</span>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Contact Information
            </h3>
            <dl className="divide-y divide-slate-100 dark:divide-slate-800">
              <div className="py-2.5 flex flex-col gap-0.5">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Email Address</dt>
                <dd className="text-sm text-[#101B32] dark:text-slate-100 break-all">
                  {department.email?.trim() ? (
                    <a
                      href={`mailto:${department.email.trim()}`}
                      className="text-[#0084CC] dark:text-sky-400 hover:underline"
                    >
                      {department.email.trim()}
                    </a>
                  ) : (
                    <span className="text-xs text-slate-400">Not added</span>
                  )}
                </dd>
              </div>
              <div className="py-2.5 flex flex-col gap-0.5">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Mobile No.</dt>
                <dd className="text-sm font-mono tabular-nums text-[#101B32] dark:text-slate-100">
                  {department.mobile_no?.trim() ? (
                    <a
                      href={`tel:${department.mobile_no.trim().replace(/[^\d+]/g, '')}`}
                      className="text-[#0084CC] dark:text-sky-400 hover:underline"
                    >
                      {department.mobile_no.trim()}
                    </a>
                  ) : (
                    <span className="font-sans text-xs text-slate-400">Not added</span>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Created {formatDate(department.created_at)}</span>
            <span>Last updated {formatDate(department.updated_at)}</span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {canDisable && (
              <button
                type="button"
                onClick={() => onToggleStatus(department)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Power className="w-3.5 h-3.5" />
                <span>{active ? 'Disable' : 'Enable'}</span>
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => onDelete(department)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {canEdit && (
              <button
                type="button"
                onClick={() => onEdit(department)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0084CC] hover:bg-[#0074b4] rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
