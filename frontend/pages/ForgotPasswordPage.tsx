import React, { useState } from 'react';
import { api } from '../services/api';
import { validateEmail } from '../utils/validation';
import { NexoraLogo } from '../components/NexoraLogo';
import { ArrowLeft, CheckCircle2, Mail, AlertTriangle } from 'lucide-react';

interface ForgotPasswordPageProps {
  onNavigate: (view: string) => void;
}

export const ForgotPasswordPage: React.FC<ForgotPasswordPageProps> = ({ onNavigate }) => {
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);

    const val = validateEmail(email);
    if (!val.valid) {
      setEmailError(val.error || 'Please enter a valid email address.');
      return;
    }
    setEmailError(null);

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
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4 sm:p-6 lg:p-8 bg-slate-50/60 dark:bg-slate-950/50">
      <div className="w-full max-w-md">
        <div className="text-center mb-7">
          <div className="flex justify-center mb-4">
            <NexoraLogo variant="icon" heightClass="h-12 w-12" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Recover Account Password
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Submit your registered email address to receive password reset instructions
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 p-6 sm:p-8">
          {submitted ? (
            <div className="text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Instructions Dispatched
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                If an active account is associated with <strong>{email}</strong>, a secure, single-use password recovery link has been sent.
              </p>
              <div className="p-3 bg-slate-50 dark:bg-slate-950/60 rounded-xl text-xs text-slate-500 dark:text-slate-400 border border-slate-100 dark:border-slate-800">
                The single-use link expires after a short security window (15 minutes by default). Please check your spam or inbox folders.
              </div>
              <button
                onClick={() => onNavigate('login')}
                className="w-full mt-4 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Return to Sign In
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              {serverError && (
                <div className="p-3.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-xl flex items-center gap-2.5 text-xs text-rose-800 dark:text-rose-300">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{serverError}</span>
                </div>
              )}
              <div>
                <label
                  htmlFor="forgot-email"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
                >
                  Account Email Address
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    id="forgot-email"
                    name="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError(null);
                    }}
                    className={`block w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border transition-all placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 text-slate-900 dark:text-slate-100 ${
                      emailError
                        ? 'border-rose-300 dark:border-rose-800/70 focus:border-rose-500 focus:ring-rose-200 dark:focus:ring-rose-500/30 bg-rose-50/20 dark:bg-rose-950/40'
                        : 'bg-white dark:bg-slate-950/60 border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 focus:border-sky-500 focus:ring-sky-100 dark:focus:ring-sky-500/30'
                    }`}
                    placeholder="name@example.com"
                    aria-invalid={!!emailError}
                    aria-describedby={emailError ? 'forgot-email-error' : undefined}
                  />
                </div>
                {emailError && (
                  <p id="forgot-email-error" className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {emailError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-slate-900 shadow-md transition-all disabled:opacity-60"
              >
                {isLoading ? 'Processing Request...' : 'Send Recovery Link'}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
