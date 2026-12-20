import React, { useState, useEffect } from 'react';
import { useConfirm } from '../../context/ConfirmDialogContext';
import {
  Save,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Mail,
  Send,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Info,
  Shield,
  Check,
  Server,
  Activity,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { EffectiveSettingItem, CategorySummary } from '../../types';

interface CategoryConfigPageProps {
  categorySlug: string;
  categorySummary?: CategorySummary;
  onNavigateOverview?: () => void;
  onReloadMenu?: () => void;
}

export const CategoryConfigPage: React.FC<CategoryConfigPageProps> = ({
  categorySlug,
  categorySummary,
  onNavigateOverview,
  onReloadMenu,
}) => {
  const { notify, user, hasActiveRole, hasAnyPermission, isSuperAdmin } = useAuth();
  const { confirm } = useConfirm();
  const permSlug =
    categorySlug === 'email-smtp'
      ? 'email'
      : categorySlug === 'application-preferences'
      ? 'preferences'
      : categorySlug.replace(/-/g, '_');
  const canEdit = hasActiveRole && (isSuperAdmin || hasAnyPermission(['settings.edit', `settings.${permSlug}.edit`]));
  const canResetCategory =
    hasActiveRole &&
    (isSuperAdmin || hasAnyPermission(['settings.reset.all', 'settings.reset.category', `settings.${permSlug}.reset`]));
  const canResetItem =
    hasActiveRole &&
    (isSuperAdmin ||
      hasAnyPermission([
        'settings.reset.all',
        'settings.reset.item',
        'settings.reset.setting',
        `settings.${permSlug}.reset`,
      ]));
  const [settings, setSettings] = useState<EffectiveSettingItem[]>([]);
  const [formData, setFormData] = useState<Record<string, any>>({});
  const [initialData, setInitialData] = useState<Record<string, any>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isResettingCategory, setIsResettingCategory] = useState(false);
  const [showPasswords, setShowPasswords] = useState<Record<string, boolean>>({});

  // SMTP Test Email state
  const [testEmailRecipient, setTestEmailRecipient] = useState(user?.email || '');
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false);
  const [testEmailStatus, setTestEmailStatus] = useState<{ success: boolean; message: string } | null>(null);
  const [isVerifyingConnection, setIsVerifyingConnection] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<{ success: boolean; message: string; details?: any } | null>(null);

  // Normalize category slug for backend queries
  const backendCategory = categorySlug === 'email-smtp' ? 'email_smtp' : categorySlug.replace(/-/g, '_');

  const loadSettings = async () => {
    setIsLoading(true);
    try {
      const res = await api.getEffectiveSettings(backendCategory);
      if (res.success && res.data) {
        setSettings(res.data.settings);
        const map: Record<string, any> = {};
        for (const s of res.data.settings) {
          if (s.type === 'boolean') {
            map[s.key] = s.value === 'true';
          } else if (s.type === 'number') {
            map[s.key] = s.value;
          } else {
            map[s.key] = s.value;
          }
        }
        setFormData(map);
        setInitialData(map);
      }
    } catch (err: any) {
      notify('error', `Failed to load settings for ${categorySummary?.name || categorySlug}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
    if (user?.email && !testEmailRecipient) {
      setTestEmailRecipient(user.email);
    }
  }, [categorySlug]);

  const handleChange = (key: string, value: any) => {
    setFormData(prev => ({ ...prev, [key]: value }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const res = await api.updateCategorySettings(backendCategory, formData);
      if (res.success) {
        notify('success', `${categorySummary?.name || 'Category'} settings saved successfully.`);
        await loadSettings();
        window.dispatchEvent(new CustomEvent('branding:updated'));
        if (onReloadMenu) onReloadMenu();
      } else {
        notify('error', res.message || 'Failed to save settings.');
      }
    } catch {
      notify('error', 'Network error while updating settings.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetSingleKey = async (key: string, label: string) => {
    try {
      const res = await api.resetSettingKey(key);
      if (res.success) {
        notify('success', `Reset '${label}' to original .env default.`);
        await loadSettings();
        window.dispatchEvent(new CustomEvent('branding:updated'));
      } else {
        notify('error', res.message || 'Failed to reset setting.');
      }
    } catch {
      notify('error', 'Network error.');
    }
  };

  const handleResetCategory = async () => {
    const confirmed = await confirm({
      title: 'Reset Category Settings?',
      message: `Are you sure you want to reset all settings in "${categorySummary?.name || categorySlug}" to default values?`,
      secondaryMessage: 'All custom overrides saved in this category will be permanently removed.',
      confirmLabel: 'Yes, Reset',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }

    setIsResettingCategory(true);
    try {
      const res = await api.resetCategorySettings(backendCategory);
      if (res.success) {
        notify('success', `${categorySummary?.name || 'Category'} has been reset to default settings.`);
        await loadSettings();
        window.dispatchEvent(new CustomEvent('branding:updated'));
      } else {
        notify('error', res.message || 'Failed to reset category.');
      }
    } catch {
      notify('error', 'Network error while resetting category.');
    } finally {
      setIsResettingCategory(false);
    }
  };

  const handleTestConnection = async () => {
    setIsVerifyingConnection(true);
    setConnectionStatus(null);
    try {
      const res = await api.testSmtpConnection();
      if (res.success) {
        setConnectionStatus({
          success: true,
          message: res.message || 'SMTP Handshake verified successfully! Mail server connection is healthy.',
          details: res.data,
        });
        notify('success', 'SMTP handshake verified successfully!');
      } else {
        setConnectionStatus({
          success: false,
          message: res.message || 'Failed to establish connection to SMTP server.',
        });
        notify('error', res.message || 'SMTP connection verification failed.');
      }
    } catch (err: any) {
      setConnectionStatus({
        success: false,
        message: err.message || 'Network error occurred while connecting to SMTP server.',
      });
      notify('error', 'Failed to test SMTP connection.');
    } finally {
      setIsVerifyingConnection(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmailRecipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testEmailRecipient)) {
      notify('error', 'Please enter a valid recipient email address.');
      return;
    }

    setIsSendingTestEmail(true);
    setTestEmailStatus(null);
    try {
      const res = await api.sendTestEmail(testEmailRecipient);
      if (res.success) {
        setTestEmailStatus({ success: true, message: res.message || 'Test email dispatched successfully! Please check your inbox.' });
        notify('success', 'Test email dispatched successfully!');
      } else {
        setTestEmailStatus({ success: false, message: res.message || 'Failed to send test email.' });
        notify('error', res.message || 'Failed to send test email.');
      }
    } catch (err: any) {
      setTestEmailStatus({ success: false, message: err.message || 'Network error occurred while sending test email.' });
      notify('error', 'Failed to dispatch test email.');
    } finally {
      setIsSendingTestEmail(false);
    }
  };

  const isFormDirty = JSON.stringify(formData) !== JSON.stringify(initialData);
  const overriddenCount = settings.filter(s => s.is_overridden).length;

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-3 border-[#0084CC] border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
          Loading configuration parameters...
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Category Header Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-xs font-bold text-[#0084CC] dark:text-sky-400 uppercase tracking-wider">
                Configuration Category
              </span>
              <span className="text-slate-300">•</span>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                {settings.length} fields
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#101B32] dark:text-slate-100">
              {categorySummary?.name || 'Category Configuration'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
              {categorySummary?.description || 'Adjust and fine-tune operational parameters. Settings with active overrides take precedence over .env file defaults.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {overriddenCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                <span>{overriddenCount} Database Override{overriddenCount > 1 ? 's' : ''}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>All .env Defaults Active</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Settings Form */}
      <form onSubmit={handleSave} className="space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-xs divide-y divide-slate-100 dark:divide-slate-800">
          {settings.map(setting => {
            const isOverridden = setting.is_overridden;
            const currentValue = formData[setting.key];
            const isPassword = setting.type === 'password' || setting.isSensitive;
            const showPass = showPasswords[setting.key] || false;

            return (
              <div
                key={setting.key}
                className={`p-5 sm:p-6 transition-colors ${
                  isOverridden ? 'bg-amber-50/20 dark:bg-amber-950/40' : 'bg-white dark:bg-slate-900'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Label & Description */}
                  <div className="max-w-xl">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <label
                        htmlFor={setting.key}
                        className="text-xs font-bold text-[#101B32] dark:text-slate-100"
                      >
                        {setting.label}
                      </label>

                      {/* Source Status Badge */}
                      {isOverridden ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800/70">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                          <span>Database Override</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-100 dark:border-sky-800/70">
                          <span>Default (.env)</span>
                        </span>
                      )}

                      {setting.envKey && (
                        <span className="text-[10px] font-mono text-slate-400">
                          [{setting.envKey}]
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {setting.description}
                    </p>
                  </div>

                  {/* Input Control & Reset Key Button */}
                  <div className="flex items-center gap-3 w-full lg:w-auto shrink-0 justify-end">
                    {/* Render by setting type */}
                    {setting.type === 'boolean' ? (
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() => canEdit && handleChange(setting.key, !currentValue)}
                          className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-[#0084CC] disabled:opacity-50 disabled:cursor-not-allowed ${
                            currentValue ? 'bg-[#0084CC]' : 'bg-slate-300'
                          } ${canEdit ? 'cursor-pointer' : ''}`}
                          role="switch"
                          aria-checked={Boolean(currentValue)}
                        >
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-slate-900 shadow ring-0 transition duration-200 ease-in-out ${
                              currentValue ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 w-12 text-left">
                          {currentValue ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                    ) : setting.type === 'select' ? (
                      <select
                        id={setting.key}
                        disabled={!canEdit}
                        value={currentValue ?? ''}
                        onChange={e => handleChange(setting.key, e.target.value)}
                        className="w-full sm:w-64 px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-800 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {setting.options?.map(opt => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : setting.type === 'number' ? (
                      <input
                        id={setting.key}
                        type="number"
                        disabled={!canEdit}
                        value={currentValue ?? ''}
                        onChange={e => handleChange(setting.key, e.target.value)}
                        className="w-full sm:w-64 px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-800 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    ) : isPassword ? (
                      <div className="relative w-full sm:w-64">
                        <input
                          id={setting.key}
                          type={showPass ? 'text' : 'password'}
                          disabled={!canEdit}
                          value={currentValue ?? ''}
                          onChange={e => handleChange(setting.key, e.target.value)}
                          placeholder="••••••••••••"
                          className="w-full pl-3 pr-9 py-2 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-mono font-medium text-slate-800 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] disabled:opacity-60 disabled:cursor-not-allowed"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setShowPasswords(prev => ({
                              ...prev,
                              [setting.key]: !prev[setting.key],
                            }))
                          }
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                          title={showPass ? 'Hide secret' : 'Show secret'}
                        >
                          {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    ) : (
                      <input
                        id={setting.key}
                        type="text"
                        disabled={!canEdit}
                        value={currentValue ?? ''}
                        onChange={e => handleChange(setting.key, e.target.value)}
                        className="w-full sm:w-64 px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-800 dark:text-slate-200 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    )}

                    {/* Single Setting Reset to Default Button */}
                    {isOverridden && canResetItem && (
                      <button
                        type="button"
                        onClick={() => handleResetSingleKey(setting.key, setting.label)}
                        className="p-2 rounded-lg text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 border border-amber-300 dark:border-amber-800/70 transition-colors shrink-0"
                        title="Revert this parameter to original .env default"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Action Toolbar */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onNavigateOverview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-xs font-semibold transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Overview</span>
            </button>

            {overriddenCount > 0 && canResetCategory && (
              <button
                type="button"
                onClick={handleResetCategory}
                disabled={isResettingCategory}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-xs font-semibold transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Category to Defaults</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            {isFormDirty && canEdit && (
              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 animate-pulse">
                Unsaved modifications pending
              </span>
            )}
            {canEdit && (
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#0084CC] hover:bg-sky-700 text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Saving Changes...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Configuration Changes</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </form>

      {/* Special Module Feature: Email & SMTP Gateway Live Verification */}
      {backendCategory === 'email_smtp' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-6">
          {/* Header & Handshake Test */}
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#101B32] dark:text-slate-100">
                    SMTP Server Connectivity & Diagnostics
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Test connection handshake and dispatch verification messages via {formData['smtp_host'] || 'configured SMTP host'}:{formData['smtp_port'] || '587'}.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleTestConnection}
                disabled={isVerifyingConnection}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#101B32] dark:text-slate-100 text-xs font-bold transition-all disabled:opacity-50 shrink-0 border border-slate-200 dark:border-slate-800"
              >
                {isVerifyingConnection ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-[#101B32] border-t-transparent rounded-full animate-spin" />
                    <span>Testing Handshake...</span>
                  </>
                ) : (
                  <>
                    <Activity className="w-3.5 h-3.5 text-[#0084CC] dark:text-sky-400" />
                    <span>Test SMTP Connection</span>
                  </>
                )}
              </button>
            </div>

            {connectionStatus && (
              <div
                className={`mt-4 p-4 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5 animate-in fade-in duration-200 ${
                  connectionStatus.success
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-300'
                }`}
              >
                {connectionStatus.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-bold block">
                    {connectionStatus.success ? 'SMTP Handshake Verified' : 'SMTP Connection Failed'}
                  </span>
                  <span>{connectionStatus.message}</span>
                </div>
              </div>
            )}
          </div>

          {/* Test Email Dispatch Form */}
          {canEdit && (
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
              Send Test Email Dispatch
            </h4>
            <form onSubmit={handleSendTestEmail}>
              <div className="flex flex-col sm:flex-row items-center gap-3">
                <div className="relative flex-1 w-full">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    required
                    placeholder="Enter recipient email (e.g. admin@nexora.com)..."
                    value={testEmailRecipient}
                    onChange={e => setTestEmailRecipient(e.target.value)}
                    className="w-full pl-10 pr-4 py-2 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-700 rounded-xl text-xs placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] text-slate-900 dark:text-slate-100"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSendingTestEmail}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2 rounded-xl bg-[#101B32] dark:bg-[#0084CC] hover:bg-slate-800 dark:hover:bg-sky-500 text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 shrink-0"
                >
                  {isSendingTestEmail ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Dispatching...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Verification Email</span>
                    </>
                  )}
                </button>
              </div>

              {testEmailStatus && (
                <div
                  className={`mt-4 p-4 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5 animate-in fade-in duration-200 ${
                    testEmailStatus.success
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-300'
                  }`}
                >
                  {testEmailStatus.success ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-bold block">
                      {testEmailStatus.success ? 'Email Dispatched Successfully' : 'Email Dispatch Failed'}
                    </span>
                    <span>{testEmailStatus.message}</span>
                  </div>
                </div>
              )}
            </form>
          </div>
          )}
        </div>
      )}
    </div>
  );
};
