import React, { useRef } from 'react';
import { Modal } from './Modal';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';

interface ConfirmationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  message: string;
  secondaryMessage?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  variant?: 'danger' | 'warning' | 'info' | 'success';
  isLoading?: boolean;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  secondaryMessage,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  isDestructive = false,
  variant,
  isLoading = false,
}) => {
  const lockedRef = useRef(false);
  const resolvedVariant = variant || (isDestructive ? 'danger' : 'warning');

  const handleConfirmClick = async () => {
    if (isLoading || lockedRef.current) return;
    lockedRef.current = true;
    try {
      await onConfirm();
    } finally {
      lockedRef.current = false;
    }
  };

  const iconClasses =
    resolvedVariant === 'danger'
      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
      : resolvedVariant === 'success'
      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
      : resolvedVariant === 'info'
      ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400'
      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400';

  const buttonClasses =
    resolvedVariant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700'
      : resolvedVariant === 'success'
      ? 'bg-emerald-600 hover:bg-emerald-700'
      : resolvedVariant === 'info'
      ? 'bg-[#0084CC] hover:bg-[#0070AD]'
      : 'bg-amber-600 hover:bg-amber-700';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      maxWidthClass="max-w-md"
      zIndexClass="z-[115]"
      disableClose={isLoading}
      footer={
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={handleConfirmClick}
            disabled={isLoading}
            className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl text-white transition-colors shadow-sm disabled:opacity-50 ${buttonClasses}`}
          >
            {isLoading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      }
    >
      <div className="flex items-start gap-3">
        <div className={`p-2.5 rounded-xl shrink-0 ${iconClasses}`}>
          {resolvedVariant === 'danger' && <ShieldAlert className="w-5 h-5" />}
          {resolvedVariant === 'warning' && <AlertTriangle className="w-5 h-5" />}
          {resolvedVariant === 'info' && <Info className="w-5 h-5" />}
          {resolvedVariant === 'success' && <CheckCircle2 className="w-5 h-5" />}
        </div>
        <div className="space-y-2 min-w-0">
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
            {message}
          </p>
          {secondaryMessage && (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{secondaryMessage}</p>
          )}
        </div>
      </div>
    </Modal>
  );
};
