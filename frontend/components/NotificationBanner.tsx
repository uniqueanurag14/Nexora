import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { AlertCircle, CheckCircle2, Info, X, AlertTriangle } from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

export const NotificationBanner: React.FC = () => {
  const { notifications, dismissNotification } = useAuth();

  const blockingAlerts = notifications.filter((n) => n.type === 'error' || n.type === 'warning');
  const activeBlocking = blockingAlerts[0] || null;
  const subtleAlerts = notifications.filter((n) => n.type === 'success' || n.type === 'info').slice(-2);

  useBodyScrollLock(Boolean(activeBlocking));

  useEffect(() => {
    if (!activeBlocking) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissNotification(activeBlocking.id);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeBlocking, dismissNotification]);

  if (notifications.length === 0 || typeof document === 'undefined') return null;

  return createPortal(
    <>
      {/* Centered compact non-blocking notifications for Success / Information */}
      {subtleAlerts.length > 0 && (
        <div
          aria-live="polite"
          data-scroll-lock-ignore="true"
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center gap-2.5 p-4 pointer-events-none"
        >
          {subtleAlerts.map((n) => {
            const isSuccess = n.type === 'success';
            return (
              <div
                key={n.id}
                role="status"
                className={`pointer-events-auto w-full max-w-md max-h-[80vh] overflow-y-auto flex items-start gap-3 px-4 py-3.5 rounded-2xl border shadow-2xl backdrop-blur-sm transition-all animate-in zoom-in-95 fade-in duration-150 ${
                  isSuccess
                    ? 'bg-white dark:bg-slate-900 border-emerald-300 dark:border-emerald-700/80 text-slate-900 dark:text-slate-100'
                    : 'bg-white dark:bg-slate-900 border-sky-300 dark:border-sky-700/80 text-slate-900 dark:text-slate-100'
                }`}
              >
                <div
                  className={`shrink-0 p-1.5 rounded-xl mt-0.5 ${
                    isSuccess
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                      : 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400'
                  }`}
                >
                  {isSuccess ? <CheckCircle2 className="w-5 h-5" /> : <Info className="w-5 h-5" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p
                    className={`text-xs font-bold uppercase tracking-wider mb-0.5 ${
                      isSuccess ? 'text-emerald-700 dark:text-emerald-400' : 'text-sky-700 dark:text-sky-400'
                    }`}
                  >
                    {isSuccess ? 'Success' : 'Information'}
                  </p>
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200 leading-snug break-words">
                    {n.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dismissNotification(n.id)}
                  className="shrink-0 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  aria-label="Dismiss notification"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Centered modal dialog for Error / Warning alerts so users never miss them */}
      {activeBlocking && (
        <div
          className="fixed inset-0 z-[125] flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-xs animate-in fade-in duration-150"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="nexora-alert-title"
          aria-describedby="nexora-alert-body"
        >
          <div
            className={`w-full max-w-md max-h-[85vh] flex flex-col overflow-hidden bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border animate-in zoom-in-95 duration-150 ${
              activeBlocking.type === 'error'
                ? 'border-rose-200 dark:border-rose-800/80'
                : 'border-amber-200 dark:border-amber-800/80'
            }`}
          >
            <div className="shrink-0 flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`p-2 rounded-xl shrink-0 ${
                    activeBlocking.type === 'error'
                      ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {activeBlocking.type === 'error' ? (
                    <AlertCircle className="w-5 h-5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5" />
                  )}
                </div>
                <h2
                  id="nexora-alert-title"
                  className="text-base font-bold text-slate-900 dark:text-slate-100 truncate"
                >
                  {activeBlocking.type === 'error' ? 'Error' : 'Warning'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => dismissNotification(activeBlocking.id)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Close alert"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div id="nexora-alert-body" className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
              <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line break-words">
                {activeBlocking.message}
              </p>
            </div>
            <div className="shrink-0 flex items-center justify-end px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40">
              <button
                type="button"
                onClick={() => dismissNotification(activeBlocking.id)}
                className={`px-5 py-2 text-xs sm:text-sm font-semibold rounded-xl text-white shadow-sm transition-colors ${
                  activeBlocking.type === 'error'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body
  );
};
