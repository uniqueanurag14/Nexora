import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Briefcase, Check, ChevronDown, Search, X } from 'lucide-react';
import { api } from '../services/api';
import { usePortalDropdownPosition } from '../hooks/usePortalDropdownPosition';

interface RoleTypeSelectProps {
  value: string;
  onChange: (value: string) => void;
  roleTypes?: string[];
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  error?: string;
  clearable?: boolean;
  className?: string;
}

export const RoleTypeSelect: React.FC<RoleTypeSelectProps> = ({
  value,
  onChange,
  roleTypes: propRoleTypes,
  disabled = false,
  required = false,
  placeholder = 'Select Role Type',
  error,
  clearable = true,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleTypes, setRoleTypes] = useState<string[]>(propRoleTypes || []);
  const [isLoading, setIsLoading] = useState(!propRoleTypes);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuPos = usePortalDropdownPosition(triggerRef, isOpen && !disabled, 270);

  useEffect(() => {
    if (propRoleTypes) {
      setRoleTypes(propRoleTypes);
      setIsLoading(false);
      return;
    }
    let mounted = true;
    setIsLoading(true);
    api
      .listRoleTypes()
      .then((res) => {
        if (mounted && res.success && Array.isArray(res.data)) {
          setRoleTypes(res.data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [propRoleTypes]);

  const normalizedOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of roleTypes) {
      const cleaned = String(item || '').trim();
      if (!cleaned) continue;
      if (!seen.has(cleaned.toLowerCase())) seen.set(cleaned.toLowerCase(), cleaned);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [roleTypes]);

  const selectedLabel = useMemo(() => {
    const trimmed = (value || '').trim();
    if (!trimmed) return '';
    return normalizedOptions.find((rt) => rt.toLowerCase() === trimmed.toLowerCase()) || trimmed;
  }, [normalizedOptions, value]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return normalizedOptions;
    return normalizedOptions.filter((rt) => rt.toLowerCase().includes(q));
  }, [normalizedOptions, searchTerm]);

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
      setHighlightedIndex((prev) => (prev < filtered.length - 1 ? prev + 1 : prev));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[highlightedIndex];
      if (target) {
        onChange(target);
        setIsOpen(false);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
    }
  };

  return (
    <div ref={containerRef} className={`relative w-full ${className}`} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-required={required}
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
          <Briefcase className="w-4 h-4 text-slate-400 shrink-0" />
          {selectedLabel ? (
            <span className="font-semibold text-xs text-[#101B32] dark:text-slate-100 truncate">
              {selectedLabel}
            </span>
          ) : (
            <span className="text-xs text-slate-400 truncate">
              {isLoading ? 'Loading role types...' : placeholder}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0 ml-2">
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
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
                  placeholder="Search role types..."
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
                <li className="p-4 text-center text-slate-400">Loading role types...</li>
              ) : filtered.length === 0 ? (
                <li className="p-4 text-center text-slate-400 flex flex-col items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-slate-300" />
                  <span>
                    {searchTerm.trim() ? `No role types match "${searchTerm}"` : 'No role types available'}
                  </span>
                </li>
              ) : (
                filtered.map((rt, idx) => {
                  const isSelected = rt.toLowerCase() === (value || '').trim().toLowerCase();
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <li
                      key={rt}
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onChange(rt);
                        setIsOpen(false);
                      }}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      className={`px-3 py-2.5 flex items-center justify-between cursor-pointer transition-colors ${
                        isHighlighted
                          ? 'bg-sky-50/80 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400'
                          : isSelected
                          ? 'bg-sky-50/40 dark:bg-sky-950/40 text-[#101B32] dark:text-slate-100 font-semibold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="truncate font-medium">{rt}</span>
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
