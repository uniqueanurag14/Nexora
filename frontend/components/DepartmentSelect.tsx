import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, Building2, Search, AlertCircle, X } from 'lucide-react';
import { Department } from '../types';
import { api } from '../services/api';
import { usePortalDropdownPosition } from '../hooks/usePortalDropdownPosition';

interface DepartmentSelectProps {
  value: string;
  onChange: (value: string) => void;
  departments?: Department[];
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  error?: string;
  clearable?: boolean;
  className?: string;
}

export const DepartmentSelect: React.FC<DepartmentSelectProps> = ({
  value,
  onChange,
  departments: propDepartments,
  disabled = false,
  required = false,
  placeholder = 'Select Department',
  error,
  clearable = true,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [departments, setDepartments] = useState<Department[]>(propDepartments || []);
  const [isLoading, setIsLoading] = useState(!propDepartments);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuPos = usePortalDropdownPosition(triggerRef, isOpen && !disabled, 290);

  useEffect(() => {
    if (propDepartments) {
      setDepartments(propDepartments);
      setIsLoading(false);
    } else {
      let isMounted = true;
      setIsLoading(true);
      api
        .listDepartments()
        .then((res) => {
          if (isMounted && res.success && Array.isArray(res.data)) {
            setDepartments(res.data);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (isMounted) setIsLoading(false);
        });
      return () => {
        isMounted = false;
      };
    }
  }, [propDepartments]);

  const isDeptActive = (d: Department) =>
    d.status === 'active' || (d.status !== 'disabled' && d.is_active === true);

  const selectedDepartment = departments.find(
    (d) =>
      d.name.toLowerCase() === (value || '').trim().toLowerCase() ||
      d.code.toLowerCase() === (value || '').trim().toLowerCase()
  );

  const filteredDepartments = departments.filter((d) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      d.name.toLowerCase().includes(q) ||
      d.code.toLowerCase().includes(q) ||
      Boolean(d.description && d.description.toLowerCase().includes(q))
    );
  });

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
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
      setHighlightedIndex((prev) => (prev < filteredDepartments.length - 1 ? prev + 1 : prev));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredDepartments[highlightedIndex];
      if (target && isDeptActive(target)) {
        onChange(target.name);
        setIsOpen(false);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
    }
  };

  const handleSelect = (dept: Department) => {
    if (!isDeptActive(dept)) return;
    onChange(dept.name);
    setIsOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('');
  };

  return (
    <div ref={containerRef} className={`relative w-full ${className}`} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-required={required}
        aria-invalid={Boolean(error)}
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
        <div className="flex items-center gap-2.5 truncate min-w-0">
          <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
          {selectedDepartment ? (
            <div className="flex items-center gap-2 truncate min-w-0">
              <span className="font-semibold text-xs text-[#101B32] dark:text-slate-100 truncate">
                {selectedDepartment.name}
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                {selectedDepartment.code}
              </span>
              {!isDeptActive(selectedDepartment) && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/70 shrink-0">
                  Inactive
                </span>
              )}
            </div>
          ) : value && value.trim() ? (
            <span className="font-semibold text-xs text-[#101B32] dark:text-slate-100 truncate">{value}</span>
          ) : (
            <span className="text-xs text-slate-400 truncate">
              {isLoading ? 'Loading departments...' : placeholder}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 ml-2">
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={handleClear}
              className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Clear selection"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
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
                  placeholder="Search departments by name or code..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  className="w-full pl-8 pr-7 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-[#0084CC] focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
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
                <li className="p-4 text-center text-slate-400">Loading departments...</li>
              ) : filteredDepartments.length === 0 ? (
                <li className="p-4 text-center text-slate-400 flex flex-col items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-slate-300" />
                  <span>
                    {searchTerm.trim() ? `No departments match "${searchTerm}"` : 'No departments available'}
                  </span>
                </li>
              ) : (
                filteredDepartments.map((dept, index) => {
                  const isSelected =
                    dept.name.toLowerCase() === (value || '').trim().toLowerCase() ||
                    dept.code.toLowerCase() === (value || '').trim().toLowerCase();
                  const isHighlighted = index === highlightedIndex;
                  const active = isDeptActive(dept);

                  return (
                    <li
                      key={dept.id}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={!active}
                      onClick={() => handleSelect(dept)}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      className={`px-3 py-2.5 flex items-center justify-between transition-colors ${
                        !active
                          ? 'opacity-50 cursor-not-allowed bg-slate-50/50 dark:bg-slate-950/50'
                          : isHighlighted
                          ? 'cursor-pointer bg-sky-50/80 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400'
                          : isSelected
                          ? 'cursor-pointer bg-sky-50/40 dark:bg-sky-950/40 text-[#101B32] dark:text-slate-100'
                          : 'cursor-pointer text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex flex-col gap-0.5 min-w-0 pr-2">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold truncate">{dept.name}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                            {dept.code}
                          </span>
                          {!active && (
                            <span className="text-[9px] font-bold px-1 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                              Inactive
                            </span>
                          )}
                        </div>
                        {dept.description && (
                          <p className="text-[11px] text-slate-400 truncate">{dept.description}</p>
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
