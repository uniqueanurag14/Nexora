import React, { useRef, useState } from 'react';
import { api } from '../services/api';
import { validateEmail } from '../utils/validation';
import { NexoraLogo } from '../components/NexoraLogo';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';

interface ForgotPasswordPageProps {
  onNavigate: (view: string) => void;
}

export const ForgotPasswordPage: React.FC<ForgotPasswordPageProps> = ({ onNavigate }) => {
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const submittingRef = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isLoading) return;
    setServerError(null);

    const val = validateEmail(email);
    if (!val.valid) {
      setEmailError(val.error || 'Please enter a valid email address.');
      return;
    }
    setEmailError(null);

    submittingRef.current = true;
    setIsLoading(true);
    try {
      const res = await api.forgotPassword(email.trim());
      if (res.success) {
        setSubmitted(true);
      } else {
        setServerError(res.message || 'Unable to process recovery request. Please try again.');
      }
    } catch (err: any) {
      setServerError(err.message || 'Connection error while contacting recovery service.');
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
          Forgot Your Password?
        </h1>
        <p className="mt-2 text-sm text-[#4A5678] dark:text-slate-200/85 leading-relaxed">
          Don't worry. Enter your registered email address and we'll send you a link to reset your password.
        </p>
      </div>

      {submitted ? (
        <div className="text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-emerald-500/18 dark:bg-emerald-400/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto border border-emerald-400/35">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-base font-bold text-[#121A33] dark:text-white">
              Check Your Inbox
            </h2>
            <p className="text-sm text-[#3B4668] dark:text-slate-200/90 leading-relaxed">
              If an eligible account exists for this email address, password reset instructions will be sent.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white/45 dark:bg-white/8 border border-white/80 dark:border-white/15 text-xs text-[#4A5678] dark:text-slate-300">
            The single-use reset link expires automatically for your security. Please check your inbox and spam folders.
          </div>
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="w-full py-3 px-4 rounded-xl text-sm font-semibold text-white transition-all cursor-pointer inline-flex items-center justify-center gap-2 bg-gradient-to-r from-[#4631EE] to-[#2F66F6] hover:brightness-105 shadow-[0_14px_30px_-8px_rgba(69,50,238,0.52)] dark:bg-none dark:bg-[#445990]/85 dark:hover:bg-[#4F68A6] dark:border dark:border-white/15 dark:shadow-[0_14px_32px_-10px_rgba(12,22,48,0.75)]"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Login
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          {serverError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-500/12 dark:bg-rose-500/18 border border-rose-400/40 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-medium leading-snug backdrop-blur-sm"
            >
              {serverError}
            </div>
          )}

          <div>
            <label
              htmlFor="forgot-email"
              className="block text-xs font-medium text-[#3B4668] dark:text-slate-200/90 mb-1.5 ml-0.5"
            >
              Email address
            </label>
            <input
              id="forgot-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (emailError) setEmailError(null);
              }}
              className={`block w-full px-4 py-3 text-sm rounded-xl border transition-all focus:outline-none focus:ring-2 ${
                emailError
                  ? 'border-rose-400/80 bg-rose-50/50 dark:bg-rose-950/30 text-[#121A33] dark:text-white focus:ring-rose-300/40'
                  : 'bg-white/48 dark:bg-[#495C8E]/45 border-white/85 dark:border-white/18 text-[#121A33] dark:text-white placeholder:text-[#5B678A]/80 dark:placeholder:text-slate-300/75 hover:bg-white/62 dark:hover:bg-[#53689F]/52 focus:bg-white/82 dark:focus:bg-[#495C8E]/65 focus:border-[#4532EE] dark:focus:border-[#55C7F2] focus:ring-[#4532EE]/20 dark:focus:ring-[#55C7F2]/25'
              }`}
              placeholder="name@company.com"
              aria-invalid={!!emailError}
              aria-describedby={emailError ? 'forgot-email-error' : undefined}
            />
            {emailError && (
              <p id="forgot-email-error" className="mt-1.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                {emailError}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full py-3 px-4 rounded-xl text-sm font-semibold text-white transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-65 disabled:cursor-not-allowed cursor-pointer bg-gradient-to-r from-[#4631EE] to-[#2F66F6] hover:brightness-105 shadow-[0_14px_30px_-8px_rgba(69,50,238,0.52)] focus:ring-[#4631EE] dark:bg-none dark:bg-[#445990]/85 dark:hover:bg-[#4F68A6] dark:border dark:border-white/15 dark:shadow-[0_14px_32px_-10px_rgba(12,22,48,0.75)] dark:focus:ring-[#55C7F2] dark:focus:ring-offset-slate-900"
          >
            {isLoading ? (
              <span className="inline-flex items-center justify-center gap-2">
                <span className="w-4 h-4 border-2 border-white/35 border-t-white rounded-full animate-spin" />
                Sending Reset Link...
              </span>
            ) : (
              'Send Reset Link'
            )}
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
