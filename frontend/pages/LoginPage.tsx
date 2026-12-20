import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { validateEmail } from '../utils/validation';
import { NexoraLogo } from '../components/NexoraLogo';
import { Eye, EyeOff, CheckCircle2 } from 'lucide-react';

interface LoginPageProps {
  onNavigate: (view: string) => void;
}

const REMEMBER_IDENTIFIER_KEY = 'nexora_remember_identifier';

export const LoginPage: React.FC<LoginPageProps> = ({ onNavigate }) => {
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const [identifierError, setIdentifierError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REMEMBER_IDENTIFIER_KEY);
      if (saved) {
        setIdentifier(saved);
        setRememberMe(true);
      }
    } catch {
      // Ignore storage access errors in restricted contexts
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isLoading) return;
    setFormError(null);
    setSuccessMessage(null);

    const cleanId = identifier.trim();
    if (!cleanId) {
      setIdentifierError('Email address or username is required.');
      return;
    }
    if (cleanId.includes('@')) {
      const emailValidation = validateEmail(cleanId);
      if (!emailValidation.valid) {
        setIdentifierError(emailValidation.error || 'Please enter a valid email address.');
        return;
      }
    } else if (cleanId.length < 3) {
      setIdentifierError('Username must be at least 3 characters.');
      return;
    }
    setIdentifierError(null);

    if (!password) {
      setPasswordError('Password is required.');
      return;
    }
    setPasswordError(null);

    submittingRef.current = true;
    setIsLoading(true);
    try {
      const result = await login(cleanId, password);
      if (result.success) {
        try {
          if (rememberMe) {
            window.localStorage.setItem(REMEMBER_IDENTIFIER_KEY, cleanId);
          } else {
            window.localStorage.removeItem(REMEMBER_IDENTIFIER_KEY);
          }
        } catch {
          // Ignore storage access errors
        }
        setSuccessMessage('Sign-in successful. Opening your workspace...');
        onNavigate('dashboard');
      } else {
        setFormError(result.message);
      }
    } catch {
      setFormError('Sign-in service is currently unavailable. Please try again in a moment.');
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  return (
    <div className="nexora-auth-panel-enter">
      {/* Centered NEXORA Brand + Heading */}
      <div className="text-center mb-7">
        <div className="flex justify-center mb-5">
          <NexoraLogo variant="full" heightClass="h-10 sm:h-11" />
        </div>
        <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#121A33] dark:text-white">
          Welcome Back to NEXORA
        </h1>
        <p className="mt-1.5 text-sm text-[#4A5678] dark:text-slate-200/85">
          Sign in to continue
        </p>
      </div>

      {formError && (
        <div
          role="alert"
          className="mb-5 p-3 rounded-xl bg-rose-500/12 dark:bg-rose-500/18 border border-rose-400/40 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-medium leading-snug backdrop-blur-sm"
        >
          {formError}
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="mb-5 p-3 rounded-xl bg-emerald-500/12 dark:bg-emerald-500/20 border border-emerald-400/40 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-medium leading-snug flex items-center gap-2 backdrop-blur-sm"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {/* Email Address */}
        <div>
          <label
            htmlFor="login-identifier"
            className="block text-xs font-medium text-[#3B4668] dark:text-slate-200/90 mb-1.5 ml-0.5"
          >
            Email address
          </label>
          <input
            id="login-identifier"
            name="identifier"
            type="text"
            autoComplete="username"
            required
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              if (identifierError) setIdentifierError(null);
            }}
            className={`block w-full px-4 py-3 text-sm rounded-xl border transition-all focus:outline-none focus:ring-2 ${
              identifierError
                ? 'border-rose-400/80 bg-rose-50/50 dark:bg-rose-950/30 text-[#121A33] dark:text-white focus:ring-rose-300/40'
                : 'bg-white/48 dark:bg-[#495C8E]/45 border-white/85 dark:border-white/18 text-[#121A33] dark:text-white placeholder:text-[#5B678A]/80 dark:placeholder:text-slate-300/75 hover:bg-white/62 dark:hover:bg-[#53689F]/52 focus:bg-white/82 dark:focus:bg-[#495C8E]/65 focus:border-[#4532EE] dark:focus:border-[#55C7F2] focus:ring-[#4532EE]/20 dark:focus:ring-[#55C7F2]/25'
            }`}
            placeholder="name@company.com"
            aria-invalid={!!identifierError}
            aria-describedby={identifierError ? 'login-identifier-error' : undefined}
          />
          {identifierError && (
            <p id="login-identifier-error" className="mt-1.5 text-xs font-medium text-rose-700 dark:text-rose-300">
              {identifierError}
            </p>
          )}
        </div>

        {/* Password */}
        <div>
          <label
            htmlFor="login-password"
            className="block text-xs font-medium text-[#3B4668] dark:text-slate-200/90 mb-1.5 ml-0.5"
          >
            Password
          </label>
          <div className="relative">
            <input
              id="login-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (passwordError) setPasswordError(null);
              }}
              className={`block w-full pl-4 pr-11 py-3 text-sm rounded-xl border transition-all focus:outline-none focus:ring-2 ${
                passwordError
                  ? 'border-rose-400/80 bg-rose-50/50 dark:bg-rose-950/30 text-[#121A33] dark:text-white focus:ring-rose-300/40'
                  : 'bg-white/48 dark:bg-[#495C8E]/45 border-white/85 dark:border-white/18 text-[#121A33] dark:text-white placeholder:text-[#5B678A]/80 dark:placeholder:text-slate-300/75 hover:bg-white/62 dark:hover:bg-[#53689F]/52 focus:bg-white/82 dark:focus:bg-[#495C8E]/65 focus:border-[#4532EE] dark:focus:border-[#55C7F2] focus:ring-[#4532EE]/20 dark:focus:ring-[#55C7F2]/25'
              }`}
              placeholder="Enter your password"
              aria-invalid={!!passwordError}
              aria-describedby={passwordError ? 'login-password-error' : undefined}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[#3B4668] dark:text-slate-200/80 hover:text-[#121A33] dark:hover:text-white transition-colors focus:outline-none cursor-pointer"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {passwordError && (
            <p id="login-password-error" className="mt-1.5 text-xs font-medium text-rose-700 dark:text-rose-300">
              {passwordError}
            </p>
          )}
        </div>

        {/* Remember Me & Forgot Password */}
        <div className="flex items-center justify-between gap-3 pt-1 text-xs">
          <label className="inline-flex items-center gap-2 text-[#2E3858] dark:text-slate-200/90 select-none cursor-pointer">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-4 w-4 rounded border-white/90 dark:border-white/30 bg-white/80 dark:bg-white/10 text-[#4532EE] dark:text-[#3B82F6] focus:ring-[#4532EE] accent-[#4532EE] dark:accent-[#38BDF8] cursor-pointer"
            />
            <span className="font-medium">Remember Me</span>
          </label>
          <button
            type="button"
            onClick={() => onNavigate('forgot-password')}
            className="font-semibold text-[#3346D3] dark:text-slate-100 hover:text-[#1E2EA8] dark:hover:text-[#7DD3FC] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4532EE] rounded transition-colors cursor-pointer"
          >
            Forgot Password?
          </button>
        </div>

        {/* Primary Sign In Button */}
        <button
          type="submit"
          disabled={isLoading}
          className="w-full mt-2 py-3 px-4 rounded-xl text-sm font-semibold text-white transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-65 disabled:cursor-not-allowed cursor-pointer bg-gradient-to-r from-[#4631EE] to-[#2F66F6] hover:brightness-105 shadow-[0_14px_30px_-8px_rgba(69,50,238,0.52)] focus:ring-[#4631EE] dark:bg-none dark:bg-[#445990]/85 dark:hover:bg-[#4F68A6] dark:border dark:border-white/15 dark:shadow-[0_14px_32px_-10px_rgba(12,22,48,0.75)] dark:focus:ring-[#55C7F2] dark:focus:ring-offset-slate-900"
        >
          {isLoading ? (
            <span className="inline-flex items-center justify-center gap-2">
              <span className="w-4 h-4 border-2 border-white/35 border-t-white rounded-full animate-spin" />
              Signing In...
            </span>
          ) : (
            'Sign In'
          )}
        </button>
      </form>
    </div>
  );
};
