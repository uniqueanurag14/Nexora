import React, { useState, useEffect, useRef } from 'react';
import { api } from '../services/api';
import { validatePassword, validatePasswordConfirmation } from '../utils/validation';
import { NexoraLogo } from '../components/NexoraLogo';
import { CheckCircle2, Eye, EyeOff, ArrowLeft, AlertTriangle } from 'lucide-react';

interface ResetPasswordPageProps {
  onNavigate: (view: string) => void;
  initialToken?: string;
}

export const ResetPasswordPage: React.FC<ResetPasswordPageProps> = ({
  onNavigate,
  initialToken = '',
}) => {
  const [tokenFromUrl] = useState<boolean>(() => {
    if (initialToken) return true;
    if (typeof window !== 'undefined') {
      return Boolean(new URLSearchParams(window.location.search).get('token'));
    }
    return false;
  });

  const [token, setToken] = useState(() => {
    if (initialToken) return initialToken;
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      return urlParams.get('token') || '';
    }
    return '';
  });

  const [isActivationMode, setIsActivationMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname;
    const t = new URLSearchParams(window.location.search).get('type');
    return p === '/setup-password' || p === '/activate-account' || t === 'activation';
  });

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [isVerifyingToken, setIsVerifyingToken] = useState<boolean>(false);
  const [tokenVerificationError, setTokenVerificationError] = useState<string | null>(null);
  const [associatedEmail, setAssociatedEmail] = useState<string | null>(null);
  const [tokenExpiresAt, setTokenExpiresAt] = useState<string | null>(null);
  const submittingRef = useRef<boolean>(false);

  useEffect(() => {
    if (!token.trim()) return;

    let isMounted = true;
    setIsVerifyingToken(true);
    setTokenVerificationError(null);

    api.verifyResetToken(token.trim())
      .then((res: any) => {
        if (!isMounted) return;
        if (res.success && res.valid) {
          setAssociatedEmail(res.data?.email || null);
          setTokenExpiresAt(res.data?.expires_at || null);
          if (res.data?.is_activation || res.is_activation) {
            setIsActivationMode(true);
          }
        } else {
          setTokenVerificationError(res.message || 'This link is invalid or has already been used.');
        }
      })
      .catch((err: any) => {
        if (!isMounted) return;
        setTokenVerificationError(err.message || 'Unable to connect to recovery service.');
      })
      .finally(() => {
        if (isMounted) setIsVerifyingToken(false);
      });

    return () => {
      isMounted = false;
    };
  }, [token]);

  const pwValidation = validatePassword(password);
  const confirmValidation = validatePasswordConfirmation(password, confirmPassword);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isLoading) return;
    setErrorMessage(null);

    if (!token.trim()) {
      setErrorMessage('Reset token is required.');
      return;
    }

    if (!pwValidation.valid) {
      setErrorMessage(pwValidation.error || 'Password does not meet complexity requirements.');
      return;
    }

    if (!confirmValidation.valid) {
      setErrorMessage(confirmValidation.error || 'Passwords do not match.');
      return;
    }

    submittingRef.current = true;
    setIsLoading(true);
    try {
      const res = await api.resetPassword(token.trim(), password, confirmPassword);
      if (res.success) {
        const activated = Boolean(res.is_activation || isActivationMode);
        if (activated) setIsActivationMode(true);
        setSuccessMessage(
          res.message ||
            (activated
              ? 'Your account has been activated successfully. You can now log in.'
              : 'Your password has been changed successfully.')
        );
        if (activated) {
          setTimeout(() => onNavigate('login'), 2500);
        }
      } else {
        setErrorMessage(res.message || 'Failed to save your password.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to connect to reset service.');
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  return (
    <div className="nexora-auth-panel-enter">
      {/* Centered NEXORA Brand + Heading */}
      <div className="text-center mb-6">
        <div className="flex justify-center mb-5">
          <NexoraLogo variant="full" heightClass="h-10 sm:h-11" />
        </div>
        <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#121A33] dark:text-white">
          {isActivationMode ? 'Activate Your Account' : 'Create a New Password'}
        </h1>
        <p className="mt-1.5 text-sm text-[#4A5678] dark:text-slate-200/85 leading-relaxed">
          {isActivationMode
            ? 'Create a strong password to finish activating your NEXORA account.'
            : 'Choose a strong password to secure your NEXORA account.'}
        </p>
      </div>

      {/* State 1: Verifying Token */}
      {isVerifyingToken ? (
        <div className="py-10 text-center space-y-3">
          <div className="w-8 h-8 border-3 border-[#4532EE] dark:border-[#55C7F2] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-semibold text-[#3B4668] dark:text-slate-200">
            {isActivationMode ? 'Verifying your activation link...' : 'Verifying your link...'}
          </p>
        </div>
      ) : tokenVerificationError ? (
        /* State 2: Invalid or Expired Token */
        <div className="text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-rose-500/18 dark:bg-rose-500/22 text-rose-700 dark:text-rose-300 flex items-center justify-center mx-auto border border-rose-400/35">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-[#121A33] dark:text-white">Link Invalid or Expired</h2>
          <p className="text-sm text-[#3B4668] dark:text-slate-200/90 leading-relaxed">
            {tokenVerificationError}
          </p>
          <div className="p-3 rounded-xl bg-white/45 dark:bg-white/8 border border-white/80 dark:border-white/15 text-xs text-[#4A5678] dark:text-slate-300 text-left space-y-1">
            {isActivationMode ? (
              <>
                <p>• Activation links expire automatically after 24 hours for your security.</p>
                <p>• Each activation link can only be used once.</p>
                <p>• Please contact your administrator for a new activation link.</p>
              </>
            ) : (
              <>
                <p>• Password recovery links are time-limited for security.</p>
                <p>• Recovery links can only be used once to keep your account protected.</p>
              </>
            )}
          </div>
          <div className="pt-1 space-y-2">
            {!isActivationMode && (
              <button
                type="button"
                onClick={() => onNavigate('forgot-password')}
                className="w-full py-3 px-4 rounded-xl text-sm font-semibold text-white transition-all cursor-pointer bg-gradient-to-r from-[#4631EE] to-[#2F66F6] hover:brightness-105 shadow-[0_14px_30px_-8px_rgba(69,50,238,0.52)] dark:bg-none dark:bg-[#445990]/85 dark:hover:bg-[#4F68A6] dark:border dark:border-white/15"
              >
                Request a New Reset Link
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('login')}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold text-[#3346D3] dark:text-slate-100 hover:bg-white/40 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              Back to Login
            </button>
          </div>
        </div>
      ) : successMessage ? (
        /* State 3: Success */
        <div className="text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-emerald-500/18 dark:bg-emerald-400/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto border border-emerald-400/35">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-base font-bold text-[#121A33] dark:text-white">
              {isActivationMode ? 'Account Activated' : 'Password Updated'}
            </h2>
            <p className="text-sm text-[#3B4668] dark:text-slate-200/90 leading-relaxed">
              {successMessage}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white/45 dark:bg-white/8 border border-white/80 dark:border-white/15 text-xs text-[#4A5678] dark:text-slate-300">
            {isActivationMode
              ? 'Redirecting you to the Login page shortly.'
              : 'All earlier signed-in sessions have been closed. You can now sign in with your new password.'}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="w-full py-3 px-4 rounded-xl text-sm font-semibold text-white transition-all cursor-pointer bg-gradient-to-r from-[#4631EE] to-[#2F66F6] hover:brightness-105 shadow-[0_14px_30px_-8px_rgba(69,50,238,0.52)] dark:bg-none dark:bg-[#445990]/85 dark:hover:bg-[#4F68A6] dark:border dark:border-white/15"
          >
            Go to Login
          </button>
        </div>
      ) : (
        /* State 4: Reset Form */
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-500/12 dark:bg-rose-500/18 border border-rose-400/40 text-rose-800 dark:text-rose-200 text-xs font-medium leading-snug backdrop-blur-sm"
            >
              {errorMessage}
            </div>
          )}

          {associatedEmail && (
            <div className="p-3 rounded-xl bg-white/48 dark:bg-white/10 border border-white/85 dark:border-white/18 text-xs text-[#1E2A4A] dark:text-sky-100 space-y-1">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-[#2F66F6] dark:text-[#55C7F2] shrink-0" />
                <span className="truncate">Verified link for <strong>{associatedEmail}</strong></span>
              </div>
              {tokenExpiresAt && !Number.isNaN(new Date(tokenExpiresAt).getTime()) && (
                <p className="pl-6 text-[11px] text-[#4A5678] dark:text-slate-300/90">
                  Link expires:{' '}
                  {new Intl.DateTimeFormat('en-IN', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                    timeZoneName: 'short',
                  }).format(new Date(tokenExpiresAt))}
                </p>
              )}
            </div>
          )}

          {!tokenFromUrl && (
            <div>
              <label
                htmlFor="reset-token"
                className="block text-xs font-medium text-[#3B4668] dark:text-slate-200/90 mb-1.5 ml-0.5"
              >
                Reset Token
              </label>
              <input
                id="reset-token"
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="block w-full px-4 py-3 text-xs font-mono rounded-xl border bg-white/48 dark:bg-[#495C8E]/45 border-white/85 dark:border-white/18 text-[#121A33] dark:text-white placeholder:text-[#5B678A]/80 dark:placeholder:text-slate-300/75 focus:outline-none focus:ring-2 focus:bg-white/82 dark:focus:bg-[#495C8E]/65 focus:border-[#4532EE] dark:focus:border-[#55C7F2]"
                placeholder="Paste your 64-character reset token"
              />
            </div>
          )}

          {/* New Password */}
          <div>
            <label
              htmlFor="reset-new-password"
              className="block text-xs font-medium text-[#3B4668] dark:text-slate-200/90 mb-1.5 ml-0.5"
            >
              New Password
            </label>
            <div className="relative">
              <input
                id="reset-new-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="block w-full pl-4 pr-11 py-3 text-sm rounded-xl border bg-white/48 dark:bg-[#495C8E]/45 border-white/85 dark:border-white/18 text-[#121A33] dark:text-white placeholder:text-[#5B678A]/80 dark:placeholder:text-slate-300/75 hover:bg-white/62 dark:hover:bg-[#53689F]/52 focus:outline-none focus:ring-2 focus:bg-white/82 dark:focus:bg-[#495C8E]/65 focus:border-[#4532EE] dark:focus:border-[#55C7F2] focus:ring-[#4532EE]/20 dark:focus:ring-[#55C7F2]/25 transition-all"
                placeholder="Min 8 characters (Upper, lower, digit, symbol)"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[#3B4668] dark:text-slate-200/80 hover:text-[#121A33] dark:hover:text-white transition-colors cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {password && (
              <div className="mt-2 space-y-1">
                <div className="flex gap-1 h-1">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={`flex-1 rounded-full transition-colors ${
                        pwValidation.score >= step
                          ? pwValidation.score === 4
                            ? 'bg-emerald-500'
                            : pwValidation.score >= 3
                            ? 'bg-sky-500'
                            : 'bg-amber-500'
                          : 'bg-slate-300/60 dark:bg-white/15'
                      }`}
                    />
                  ))}
                </div>
                <div className="text-[11px] text-[#4A5678] dark:text-slate-300 flex justify-between">
                  <span>Upper, lower, number, symbol</span>
                  <span className="font-semibold capitalize">{pwValidation.strength}</span>
                </div>
              </div>
            )}
          </div>

          {/* Confirm New Password */}
          <div>
            <label
              htmlFor="reset-confirm-password"
              className="block text-xs font-medium text-[#3B4668] dark:text-slate-200/90 mb-1.5 ml-0.5"
            >
              Confirm New Password
            </label>
            <input
              id="reset-confirm-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={`block w-full px-4 py-3 text-sm rounded-xl border transition-all focus:outline-none focus:ring-2 ${
                confirmPassword && !confirmValidation.valid
                  ? 'border-rose-400/80 bg-rose-50/50 dark:bg-rose-950/30 text-[#121A33] dark:text-white focus:ring-rose-300/40'
                  : 'bg-white/48 dark:bg-[#495C8E]/45 border-white/85 dark:border-white/18 text-[#121A33] dark:text-white placeholder:text-[#5B678A]/80 dark:placeholder:text-slate-300/75 hover:bg-white/62 dark:hover:bg-[#53689F]/52 focus:bg-white/82 dark:focus:bg-[#495C8E]/65 focus:border-[#4532EE] dark:focus:border-[#55C7F2] focus:ring-[#4532EE]/20 dark:focus:ring-[#55C7F2]/25'
              }`}
              placeholder="Repeat new password"
            />
            {confirmPassword && !confirmValidation.valid && (
              <p className="mt-1.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                {confirmValidation.error}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoading || isVerifyingToken}
            className="w-full mt-2 py-3 px-4 rounded-xl text-sm font-semibold text-white transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-65 cursor-pointer bg-gradient-to-r from-[#4631EE] to-[#2F66F6] hover:brightness-105 shadow-[0_14px_30px_-8px_rgba(69,50,238,0.52)] focus:ring-[#4631EE] dark:bg-none dark:bg-[#445990]/85 dark:hover:bg-[#4F68A6] dark:border dark:border-white/15 dark:shadow-[0_14px_32px_-10px_rgba(12,22,48,0.75)] dark:focus:ring-[#55C7F2] dark:focus:ring-offset-slate-900"
          >
            {isLoading
              ? isActivationMode
                ? 'Activating Account...'
                : 'Resetting Password...'
              : isActivationMode
              ? 'Set Password & Activate Account'
              : 'Reset Password'}
          </button>

          <div className="text-center pt-1">
            <button
              type="button"
              onClick={() => onNavigate('login')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3346D3] dark:text-slate-100 hover:text-[#1E2EA8] dark:hover:text-[#7DD3FC] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Login
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
