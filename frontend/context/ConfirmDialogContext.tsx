import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X, ShieldAlert } from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

export type ConfirmVariant = 'danger' | 'warning' | 'info' | 'success';

export interface ConfirmOptions {
  title: string;
  message: string;
  secondaryMessage?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmVariant;
  inputLabel?: string;
  inputPlaceholder?: string;
  inputRequired?: boolean;
  inputInitialValue?: string;
  inputMinLength?: number;
  onConfirmAsync?: (inputValue?: string) => Promise<void> | void;
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  promptConfirm: (options: ConfirmOptions) => Promise<string | null>;
}

const ConfirmDialogContext = createContext<ConfirmContextValue | undefined>(undefined);

interface ActiveRequest {
  options: ConfirmOptions;
  mode: 'boolean' | 'prompt';
  resolve: (value: any) => void;
}

export const ConfirmDialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [queue, setQueue] = useState<ActiveRequest[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [inputError, setInputError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const current = queue[0] || null;
  useBodyScrollLock(Boolean(current));

  useEffect(() => {
    if (current) {
      setInputValue(current.options.inputInitialValue || '');
      setInputError('');
      setIsSubmitting(false);
      submittingRef.current = false;
    }
  }, [current]);

  const finishCurrent = useCallback((result: any) => {
    setQueue((prev) => {
      if (prev.length === 0) return prev;
      const [head, ...rest] = prev;
      setTimeout(() => head.resolve(result), 0);
      return rest;
    });
  }, []);

  const handleCancel = useCallback(() => {
    if (!current || submittingRef.current) return;
    finishCurrent(current.mode === 'prompt' ? null : false);
  }, [current, finishCurrent]);

  const handleConfirm = useCallback(async () => {
    if (!current || submittingRef.current) return;
    const opts = current.options;
    const trimmed = inputValue.trim();

    if (current.mode === 'prompt' || opts.inputLabel) {
      if (opts.inputRequired && !trimmed) {
        setInputError(`Please enter ${opts.inputLabel ? opts.inputLabel.toLowerCase() : 'a value'}.`);
        return;
      }
      if (opts.inputMinLength && trimmed.length < opts.inputMinLength) {
        setInputError(`Please enter at least ${opts.inputMinLength} characters.`);
        return;
      }
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      if (opts.onConfirmAsync) {
        await opts.onConfirmAsync(current.mode === 'prompt' ? trimmed : undefined);
      }
      finishCurrent(current.mode === 'prompt' ? trimmed : true);
    } catch {
      // Allow caller to handle and re-enable button if async action threw
      submittingRef.current = false;
      setIsSubmitting(false);
      finishCurrent(current.mode === 'prompt' ? null : false);
    }
  }, [current, finishCurrent, inputValue]);

  useEffect(() => {
    if (!current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingRef.current) {
        e.preventDefault();
        handleCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [current, handleCancel]);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setQueue((prev) => [...prev, { options, mode: 'boolean', resolve }]);
    });
  }, []);

  const promptConfirm = useCallback((options: ConfirmOptions): Promise<string | null> => {
    return new Promise<string | null>((resolve) => {
      setQueue((prev) => [...prev, { options, mode: 'prompt', resolve }]);
    });
  }, []);

  const variant: ConfirmVariant = current?.options.variant || 'warning';

  const iconStyle =
    variant === 'danger'
      ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200/70 dark:border-rose-800/60'
      : variant === 'success'
      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/60'
      : variant === 'info'
      ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 border border-sky-200/70 dark:border-sky-800/60'
      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200/70 dark:border-amber-800/60';

  const confirmBtnStyle =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 focus:ring-rose-500/40'
      : variant === 'success'
      ? 'bg-emerald-600 hover:bg-emerald-700 focus:ring-emerald-500/40'
      : variant === 'info'
      ? 'bg-[#0084CC] hover:bg-[#0070AD] focus:ring-sky-500/40'
      : 'bg-amber-600 hover:bg-amber-700 focus:ring-amber-500/40';

  const dialog =
    current && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[115] flex items-center justify-center p-4 bg-slate-900/55 dark:bg-slate-950/80 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nexora-confirm-title"
          >
            <div className="w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800">
              {/* Fixed Header */}
              <div className="shrink-0 flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-2 rounded-xl shrink-0 ${iconStyle}`}>
                    {variant === 'danger' && <ShieldAlert className="w-5 h-5" />}
                    {variant === 'warning' && <AlertTriangle className="w-5 h-5" />}
                    {variant === 'info' && <Info className="w-5 h-5" />}
                    {variant === 'success' && <CheckCircle2 className="w-5 h-5" />}
                  </div>
                  <h2
                    id="nexora-confirm-title"
                    className="text-base font-bold text-slate-900 dark:text-slate-100 truncate"
                  >
                    {current.options.title}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isSubmitting}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
                  aria-label="Close confirmation dialog"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-3">
                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                  {current.options.message}
                </p>
                {current.options.secondaryMessage && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {current.options.secondaryMessage}
                  </p>
                )}
                {(current.mode === 'prompt' || current.options.inputLabel) && (
                  <div className="pt-1 space-y-1.5">
                    {current.options.inputLabel && (
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {current.options.inputLabel}
                        {current.options.inputRequired && <span className="text-rose-500 ml-0.5">*</span>}
                      </label>
                    )}
                    <textarea
                      rows={3}
                      value={inputValue}
                      onChange={(e) => {
                        setInputValue(e.target.value);
                        if (inputError) setInputError('');
                      }}
                      placeholder={current.options.inputPlaceholder || ''}
                      disabled={isSubmitting}
                      className={`w-full px-3 py-2 text-sm rounded-xl border bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 transition-colors ${
                        inputError
                          ? 'border-rose-400 focus:ring-rose-500/20'
                          : 'border-slate-200 dark:border-slate-700 focus:border-[#0084CC] focus:ring-[#0084CC]/20'
                      }`}
                    />
                    {inputError && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{inputError}</p>}
                  </div>
                )}
              </div>

              {/* Fixed Footer */}
              <div className="shrink-0 flex items-center justify-end gap-2.5 px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isSubmitting}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                >
                  {current.options.cancelLabel || 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={isSubmitting}
                  className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl text-white shadow-sm focus:outline-none focus:ring-2 transition-colors disabled:opacity-60 ${confirmBtnStyle}`}
                >
                  {isSubmitting ? 'Processing...' : current.options.confirmLabel || 'Confirm'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <ConfirmDialogContext.Provider value={{ confirm, promptConfirm }}>
      {children}
      {dialog}
    </ConfirmDialogContext.Provider>
  );
};

export function useConfirm(): ConfirmContextValue {
  const ctx = useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error('useConfirm must be used within a ConfirmDialogProvider');
  }
  return ctx;
}
