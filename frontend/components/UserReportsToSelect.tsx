import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Check, ChevronDown, Search, UserCheck, X } from 'lucide-react';
import { ReportingUserOption } from '../types';
import { api } from '../services/api';
import { usePortalDropdownPosition } from '../hooks/usePortalDropdownPosition';

export function formatReportingUserLabel(user: Pick<ReportingUserOption, 'name' | 'department' | 'email'>): string {
  const parts = [user.name, user.department, user.email]
    .map((p) => String(p || '').trim())
    .filter(Boolean);
  return parts.join(' – ');
}

interface UserReportsToSelectProps {
  value: number | null | undefined;
  onChange: (userId: number | null, user: ReportingUserOption | null) => void;
  users?: ReportingUserOption[];
  excludeUserId?: number | null;
  fallbackLabel?: string | null;
  disabled?: boolean;
  placeholder?: string;
  error?: string;
  className?: string;
}

export const UserReportsToSelect: React.FC<UserReportsToSelectProps> = ({
  value,
  onChange,
  users: propUsers,
  excludeUserId = null,
  fallbackLabel = null,
  disabled = false,
  placeholder = 'Select Reporting Person (Optional)',
  error,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [users, setUsers] = useState<ReportingUserOption[]>(propUsers || []);
  const [isLoading, setIsLoading] = useState(!propUsers);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuPos = usePortalDropdownPosition(triggerRef, isOpen && !disabled, 300);

  useEffect(() => {
    if (propUsers) {
      setUsers(propUsers);
      setIsLoading(false);
      return;
    }
    let mounted = true;
    setIsLoading(true);
    api
      .listReportingUsers()
      .then((res) => {
        if (mounted && res.success && Array.isArray(res.data)) {
          setUsers(res.data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [propUsers]);

  const eligibleUsers = useMemo(() => {
    return users.filter((u) => excludeUserId === null || Number(u.id) !== Number(excludeUserId));
  }, [users, excludeUserId]);

  const selectedUser = useMemo(() => {
    if (value === null || value === undefined) return null;
    return users.find((u) => Number(u.id) === Number(value)) || null;
  }, [users, value]);

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return eligibleUsers;
    return eligibleUsers.filter((u) => {
      return (
        String(u.name || '').toLowerCase().includes(q) ||
        String(u.username || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        String(u.employee_id || '').toLowerCase().includes(q)
      );
    });
  }, [eligibleUsers, searchTerm]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setHighlightedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    } else {
      setSearchTerm('');
    }
  }, [isOpen]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < filteredUsers.length - 1 ? prev + 1 : prev));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredUsers[highlightedIndex];
      if (target) {
        onChange(target.id, target);
        setIsOpen(false);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
    }
  };

  const displayLabel = selectedUser
    ? formatReportingUserLabel(selectedUser)
    : fallbackLabel && fallbackLabel.trim()
    ? fallbackLabel.trim()
    : '';

  return (
    <div ref={containerRef} className={`relative w-full ${className}`} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-invalid={Boolean(error)}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition-all ${
          disabled
            ? 'bg-slate-100/70 dark:bg-slate-800/70 border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
            : error
            ? 'bg-rose-50/30 dark:bg-rose-950/20 border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/15 text-[#101B32] dark:text-slate-100'
            : isOpen
            ? 'bg-white dark:bg-slate-900 border-[#0084CC] ring-2 ring-[#0084CC]/20 shadow-xs'
            : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-600 text-[#101B32] dark:text-slate-100 shadow-xs'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 truncate">
          <UserCheck className="w-4 h-4 text-slate-400 shrink-0" />
          {displayLabel ? (
            <span className="font-medium text-xs text-[#101B32] dark:text-slate-100 truncate">
              {displayLabel}
            </span>
          ) : (
            <span className="text-xs text-slate-400 truncate">
              {isLoading ? 'Loading users...' : placeholder}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0 ml-2">
          {(value !== null && value !== undefined) || displayLabel ? (
            !disabled && (
              <span
                role="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(null, null);
                }}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="Clear selection"
              >
                <X className="w-3.5 h-3.5" />
              </span>
            )
          ) : null}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
              isOpen ? 'rotate-180 text-[#0084CC] dark:text-sky-400' : ''
            }`}
          />
        </div>
      </button>

      {isOpen &&
        !disabled &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            onKeyDown={handleKeyDown}
            style={{
              position: 'fixed',
              top: menuPos.top,
              bottom: menuPos.bottom,
              left: menuPos.left,
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
            }}
            className="z-[130] flex flex-col bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
          >
            <div className="shrink-0 p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  ref={inputRef}
                  type="text"
                  placeholder="Search by name, username, email, or employee ID..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  className="w-full pl-8 pr-7 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0084CC] focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <ul
              role="listbox"
              className="flex-1 min-h-0 overflow-y-auto py-1 text-xs divide-y divide-slate-50 dark:divide-slate-800/70"
            >
              {isLoading ? (
                <li className="p-4 text-center text-slate-400">Loading eligible users...</li>
              ) : filteredUsers.length === 0 ? (
                <li className="p-4 text-center text-slate-400 flex flex-col items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-slate-300" />
                  <span>
                    {searchTerm.trim() ? `No users match "${searchTerm}"` : 'No eligible users available'}
                  </span>
                </li>
              ) : (
                filteredUsers.map((u, idx) => {
                  const isSelected = value !== null && value !== undefined && Number(u.id) === Number(value);
                  const isHighlighted = idx === highlightedIndex;
                  const formatted = formatReportingUserLabel(u);
                  return (
                    <li
                      key={u.id}
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onChange(u.id, u);
                        setIsOpen(false);
                      }}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isHighlighted
                          ? 'bg-sky-50/80 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400'
                          : isSelected
                          ? 'bg-sky-50/40 dark:bg-sky-950/40 text-[#101B32] dark:text-slate-100'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-xs truncate">{formatted}</p>
                        {(u.username || u.employee_id) && (
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate mt-0.5">
                            {[u.username ? `@${u.username}` : '', u.employee_id ? `ID: ${u.employee_id}` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-[#0084CC] dark:text-sky-400 shrink-0" />}
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          document.body
        )}

      {error && <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
};
