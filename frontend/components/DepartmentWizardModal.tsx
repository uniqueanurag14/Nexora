import React, { useState, useEffect, useRef } from 'react';
import {
  Building2,
  X,
  Lock,
  Check,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Copy,
  Mail,
  Phone,
  Edit2,
  Plus,
} from 'lucide-react';
import { Department, DepartmentCreateDTO, DepartmentUpdateDTO } from '../types';
import { validateEmail, validatePhone } from '../utils/validation';

interface CountryCodeOption {
  code: string;
  label: string;
  placeholder: string;
}

const COUNTRY_CODES: CountryCodeOption[] = [
  { code: '+91', label: 'IN (+91)', placeholder: '98765 43210' },
  { code: '+1', label: 'US/CA (+1)', placeholder: '555 019 9200' },
  { code: '+44', label: 'UK (+44)', placeholder: '7700 900123' },
  { code: '+971', label: 'AE (+971)', placeholder: '50 123 4567' },
  { code: '+65', label: 'SG (+65)', placeholder: '9123 4567' },
  { code: '+61', label: 'AU (+61)', placeholder: '412 345 678' },
  { code: '+49', label: 'DE (+49)', placeholder: '151 23456789' },
  { code: '+81', label: 'JP (+81)', placeholder: '90 1234 5678' },
  { code: '+86', label: 'CN (+86)', placeholder: '138 0013 8000' },
  { code: 'other', label: 'Other', placeholder: '+code number' },
];

function parseMobileNumber(raw?: string): { countryCode: string; localNumber: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { countryCode: '+91', localNumber: '' };
  }
  if (!trimmed.startsWith('+')) {
    return { countryCode: '+91', localNumber: trimmed };
  }
  // Match longest known calling code first (e.g. +971 before +91)
  const sorted = [...COUNTRY_CODES]
    .filter(c => c.code !== 'other')
    .sort((a, b) => b.code.length - a.code.length);
  for (const opt of sorted) {
    if (trimmed === opt.code) {
      return { countryCode: opt.code, localNumber: '' };
    }
    if (trimmed.startsWith(opt.code) && /^[\s-(]/.test(trimmed.slice(opt.code.length))) {
      const rest = trimmed.slice(opt.code.length).replace(/^[\s-]+/, '');
      return { countryCode: opt.code, localNumber: rest };
    }
    if (trimmed.startsWith(opt.code) && /^\d/.test(trimmed.slice(opt.code.length))) {
      return { countryCode: opt.code, localNumber: trimmed.slice(opt.code.length) };
    }
  }
  return { countryCode: 'other', localNumber: trimmed };
}

function combineMobileNumber(countryCode: string, localNumber: string): string {
  const cleanLocal = localNumber.trim();
  if (!cleanLocal) return '';
  if (cleanLocal.startsWith('+')) return cleanLocal;
  if (countryCode === 'other') return cleanLocal;
  return `${countryCode} ${cleanLocal}`;
}

export interface WizardSubmitResult {
  ok: boolean;
  error?: string;
  department?: Department;
}

interface DepartmentWizardModalProps {
  mode: 'create' | 'edit';
  initialDepartment?: Department | null;
  existingDepartments: Department[];
  canDisable: boolean;
  onClose: () => void;
  onSubmitCreate: (payload: DepartmentCreateDTO) => Promise<WizardSubmitResult>;
  onSubmitEdit: (id: number, payload: DepartmentUpdateDTO) => Promise<WizardSubmitResult>;
}

const STEPS = [
  { id: 1 as const, title: 'Department Details', hint: 'Name, code and summary' },
  { id: 2 as const, title: 'Contact Details', hint: 'Email, mobile and status' },
  { id: 3 as const, title: 'Review & Save', hint: 'Confirm and finish' },
];

export const DepartmentWizardModal: React.FC<DepartmentWizardModalProps> = ({
  mode,
  initialDepartment,
  existingDepartments,
  canDisable,
  onClose,
  onSubmitCreate,
  onSubmitEdit,
}) => {
  const isEdit = mode === 'edit' && Boolean(initialDepartment);
  const initialActive = isEdit
    ? initialDepartment!.status === 'active' ||
      (initialDepartment!.status !== 'disabled' && initialDepartment!.is_active === true)
    : true;
  const parsedInitialMobile = parseMobileNumber(isEdit ? initialDepartment?.mobile_no : '');

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState(isEdit ? initialDepartment!.name : '');
  const [description, setDescription] = useState(isEdit ? initialDepartment!.description || '' : '');
  const [isActive, setIsActive] = useState<boolean>(initialActive);
  const [email, setEmail] = useState(isEdit ? initialDepartment!.email || '' : '');
  const [countryCode, setCountryCode] = useState(parsedInitialMobile.countryCode);
  const [localMobile, setLocalMobile] = useState(parsedInitialMobile.localNumber);

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdDepartment, setCreatedDepartment] = useState<Department | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (createdDepartment) return;
    if (step === 1) {
      setTimeout(() => nameInputRef.current?.focus(), 40);
    } else if (step === 2) {
      setTimeout(() => emailInputRef.current?.focus(), 40);
    }
  }, [step, createdDepartment]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSubmitting, onClose]);

  const combinedMobile = combineMobileNumber(countryCode, localMobile);

  // Field validation
  const getNameError = (): string | null => {
    const clean = name.trim();
    if (!clean) return 'Please enter a department name.';
    if (clean.length < 2) return 'Department name must be at least 2 characters.';
    if (clean.length > 150) return 'Department name cannot exceed 150 characters.';
    const duplicate = existingDepartments.some(
      d => d.id !== initialDepartment?.id && d.name.trim().toLowerCase() === clean.toLowerCase()
    );
    if (duplicate) return `A department named "${clean}" already exists.`;
    return null;
  };

  const getDescriptionError = (): string | null => {
    if (description.trim().length > 1000) return 'Description cannot exceed 1000 characters.';
    return null;
  };

  const getEmailError = (): string | null => {
    const clean = email.trim();
    if (!clean) return null;
    if (clean.length > 255) return 'Email address cannot exceed 255 characters.';
    const res = validateEmail(clean);
    return res.valid ? null : res.error || 'Please enter a valid email address.';
  };

  const getMobileError = (): string | null => {
    const cleanLocal = localMobile.trim();
    if (!cleanLocal) return null;
    if (combinedMobile.length > 30 || !/^\+?[0-9][0-9()\s-]{5,29}$/.test(combinedMobile)) {
      return 'Please enter a valid mobile number (for example, +91 98765 43210).';
    }
    const res = validatePhone(combinedMobile);
    if (!res.valid) {
      return 'Please enter a valid mobile number (for example, +91 98765 43210).';
    }
    if (countryCode !== 'other' && !cleanLocal.startsWith('+')) {
      const localDigits = cleanLocal.replace(/\D/g, '');
      if (localDigits.length < 7) {
        return 'Please enter at least 7 digits for the mobile number.';
      }
    }
    const digits = combinedMobile.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      return 'Mobile number must contain between 7 and 15 digits including country code.';
    }
    return null;
  };

  const nameError = getNameError();
  const descriptionError = getDescriptionError();
  const emailError = getEmailError();
  const mobileError = getMobileError();

  const step1Valid = !nameError && !descriptionError;
  const step2Valid = !emailError && !mobileError;

  const markTouched = (field: string) => {
    setTouched(prev => (prev[field] ? prev : { ...prev, [field]: true }));
  };

  const handleNext = () => {
    setSubmitError(null);
    if (step === 1) {
      setTouched(prev => ({ ...prev, name: true, description: true }));
      if (!step1Valid) return;
      setStep(2);
    } else if (step === 2) {
      setTouched(prev => ({ ...prev, email: true, mobile: true }));
      if (!step2Valid) return;
      setStep(3);
    }
  };

  const handleBack = () => {
    setSubmitError(null);
    if (step === 3) setStep(2);
    else if (step === 2) setStep(1);
  };

  const jumpToStep = (target: 1 | 2 | 3) => {
    if (isSubmitting || createdDepartment) return;
    setSubmitError(null);
    if (target === 1) {
      setStep(1);
      return;
    }
    if (target === 2) {
      setTouched(prev => ({ ...prev, name: true, description: true }));
      if (step1Valid) setStep(2);
      return;
    }
    if (target === 3) {
      setTouched(prev => ({ ...prev, name: true, description: true, email: true, mobile: true }));
      if (step1Valid && step2Valid) setStep(3);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (step < 3) handleNext();
    }
  };

  const handleMobileChange = (val: string) => {
    // Allow pasting full international numbers without doubling the prefix
    if (val.trim().startsWith('+') && countryCode !== 'other') {
      const parsed = parseMobileNumber(val);
      setCountryCode(parsed.countryCode);
      setLocalMobile(parsed.localNumber);
      return;
    }
    setLocalMobile(val);
  };

  const handleSave = async () => {
    setTouched({ name: true, description: true, email: true, mobile: true });
    if (!step1Valid) {
      setStep(1);
      return;
    }
    if (!step2Valid) {
      setStep(2);
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    try {
      if (isEdit && initialDepartment) {
        const payload: DepartmentUpdateDTO = {
          name: name.trim(),
          description: description.trim(),
          email: email.trim().toLowerCase(),
          mobile_no: combinedMobile,
        };
        if (canDisable && isActive !== initialActive) {
          payload.status = isActive ? 'active' : 'disabled';
          payload.is_active = isActive;
        }
        const res = await onSubmitEdit(initialDepartment.id, payload);
        if (!res.ok) {
          setSubmitError(res.error || 'Could not update the department. Please review your entries and try again.');
        } else {
          onClose();
        }
      } else {
        const payload: DepartmentCreateDTO = {
          name: name.trim(),
          description: description.trim() || undefined,
          email: email.trim().toLowerCase() || undefined,
          mobile_no: combinedMobile || undefined,
          status: canDisable && !isActive ? 'disabled' : 'active',
          is_active: canDisable ? isActive : true,
        };
        const res = await onSubmitCreate(payload);
        if (!res.ok) {
          setSubmitError(res.error || 'Could not save the department. Please review your entries and try again.');
        } else if (res.department) {
          setCreatedDepartment(res.department);
        } else {
          onClose();
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetForAnother = () => {
    setCreatedDepartment(null);
    setCopiedCode(false);
    setStep(1);
    setName('');
    setDescription('');
    setIsActive(true);
    setEmail('');
    setCountryCode('+91');
    setLocalMobile('');
    setTouched({});
    setSubmitError(null);
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setCopiedCode(false);
    }
  };

  const selectedCountry = COUNTRY_CODES.find(c => c.code === countryCode) || COUNTRY_CODES[0];
  const progressScaleClass =
    createdDepartment || step === 3
      ? 'scale-x-100'
      : step === 2
      ? 'scale-x-[0.666]'
      : 'scale-x-[0.333]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 dark:bg-slate-950/80 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dept-wizard-title"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 sm:px-6 pt-5 pb-4 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/70 text-[#0084CC] dark:text-sky-400 flex items-center justify-center shrink-0">
              {createdDepartment ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              ) : isEdit ? (
                <Edit2 className="w-5 h-5" />
              ) : (
                <Building2 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="dept-wizard-title"
                className="text-base sm:text-lg font-bold text-[#101B32] dark:text-slate-100 truncate"
              >
                {createdDepartment
                  ? 'Department Saved'
                  : isEdit
                  ? 'Edit Department'
                  : 'Add Department'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {createdDepartment
                  ? 'Your new department is saved and ready to use.'
                  : isEdit
                  ? `Updating ${initialDepartment!.name} · Step ${step} of 3`
                  : `Step ${step} of 3 · ${STEPS[step - 1].title}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close dialog"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Progress Indicator */}
        {!createdDepartment && (
          <div className="px-5 sm:px-6 pt-4 pb-3.5 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200/70 dark:border-slate-800">
            <nav aria-label="Department setup steps" className="grid grid-cols-3 gap-2">
              {STEPS.map(s => {
                const isCurrent = step === s.id;
                const isCompleted =
                  (s.id === 1 && step > 1 && step1Valid) ||
                  (s.id === 2 && step > 2 && step2Valid) ||
                  (isEdit && s.id !== step && ((s.id === 1 && step1Valid) || (s.id === 2 && step2Valid)));
                const isReachable =
                  s.id <= step ||
                  (s.id === 2 && step1Valid) ||
                  (s.id === 3 && step1Valid && step2Valid);

                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => jumpToStep(s.id)}
                    disabled={!isReachable || isSubmitting}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`flex items-center gap-2 text-left rounded-lg px-2 py-1.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                      isCurrent
                        ? 'bg-white dark:bg-slate-900 text-[#101B32] dark:text-slate-100 border border-slate-200 dark:border-slate-700'
                        : isReachable
                        ? 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-900/60 border border-transparent'
                        : 'text-slate-400 dark:text-slate-600 cursor-not-allowed border border-transparent'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full text-[11px] font-bold font-mono tabular-nums flex items-center justify-center shrink-0 transition-colors ${
                        isCurrent
                          ? 'bg-[#0084CC] text-white'
                          : isCompleted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {isCompleted && !isCurrent ? <Check className="w-3.5 h-3.5" /> : s.id}
                    </span>
                    <span className="min-w-0 hidden sm:block">
                      <span className="block text-xs font-semibold truncate">{s.title}</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {s.hint}
                      </span>
                    </span>
                    <span className="sm:hidden text-[11px] font-semibold truncate">
                      {s.id === 1 ? 'Details' : s.id === 2 ? 'Contact' : 'Review'}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* Smooth compositor-only progress bar */}
            <div className="mt-3 h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full w-full bg-[#0084CC] dark:bg-sky-400 origin-left transition-transform duration-200 ease-out ${progressScaleClass}`}
              />
            </div>
          </div>
        )}

        {/* Body */}
        <div className="px-5 sm:px-6 py-5 overflow-y-auto flex-1">
          {createdDepartment ? (
            <div className="py-4 text-center space-y-5">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/70 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>

              <div>
                <h3 className="text-lg font-bold text-[#101B32] dark:text-slate-100">
                  Department created successfully!
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  <strong className="text-[#101B32] dark:text-slate-100">{createdDepartment.name}</strong> has been added to your department directory.
                </p>
              </div>

              <div className="max-w-xs mx-auto py-4 px-5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Generated Department Code
                </div>
                <div className="mt-1.5 flex items-center justify-center gap-2.5">
                  <span
                    data-testid="generated-department-code"
                    className="text-2xl font-bold font-mono tabular-nums tracking-tight text-[#0084CC] dark:text-sky-400"
                  >
                    {createdDepartment.code}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCode(createdDepartment.code)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                    aria-label="Copy department code"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
                  This code is permanent and will stay the same even if you edit the department later.
                </p>
              </div>
            </div>
          ) : step === 1 ? (
            <div className="space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-[#101B32] dark:text-slate-100">
                  Section 1 – Department Information
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Start with the department name and a short summary of what it handles.
                </p>
              </div>

              {/* Department Name */}
              <div>
                <label
                  htmlFor="dept-name-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Department Name <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    ref={nameInputRef}
                    id="dept-name-input"
                    type="text"
                    required
                    maxLength={150}
                    placeholder="e.g. Stitching, Quality Control, or Packaging"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    onBlur={() => markTouched('name')}
                    onKeyDown={handleInputKeyDown}
                    aria-invalid={Boolean(touched.name && nameError)}
                    aria-describedby="dept-name-feedback"
                    className={`w-full px-3.5 py-2.5 pr-10 text-sm rounded-xl border bg-slate-50/70 dark:bg-slate-950/60 focus:bg-white dark:focus:bg-slate-900 text-[#101B32] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 transition-colors ${
                      touched.name && nameError
                        ? 'border-rose-400 dark:border-rose-600 focus:border-rose-500 focus:ring-rose-500/20'
                        : !nameError && name.trim().length >= 2
                        ? 'border-emerald-400/80 dark:border-emerald-700 focus:border-emerald-500 focus:ring-emerald-500/20'
                        : 'border-slate-200 dark:border-slate-700 focus:border-[#0084CC] focus:ring-[#0084CC]/20'
                    }`}
                  />
                  {!nameError && name.trim().length >= 2 && (
                    <CheckCircle2
                      aria-hidden="true"
                      className="w-4 h-4 text-emerald-600 dark:text-emerald-400 absolute right-3 top-1/2 -translate-y-1/2"
                    />
                  )}
                  {touched.name && nameError && (
                    <AlertCircle
                      aria-hidden="true"
                      className="w-4 h-4 text-rose-500 absolute right-3 top-1/2 -translate-y-1/2"
                    />
                  )}
                </div>
                <div id="dept-name-feedback" className="mt-1.5 text-xs">
                  {touched.name && nameError ? (
                    <p className="text-rose-600 dark:text-rose-400">{nameError}</p>
                  ) : !nameError && name.trim().length >= 2 ? (
                    <p className="text-emerald-700 dark:text-emerald-400">Looks good and available.</p>
                  ) : (
                    <p className="text-slate-500 dark:text-slate-400">
                      Use a clear, recognizable name that staff will look for in lists.
                    </p>
                  )}
                </div>
              </div>

              {/* Department Code (Read-only, automatic) */}
              <div>
                <label
                  htmlFor="dept-code-readonly"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Department Code
                </label>
                <div className="relative">
                  <input
                    id="dept-code-readonly"
                    type="text"
                    readOnly
                    aria-readonly="true"
                    value={isEdit ? initialDepartment!.code : 'Generated automatically (DPT-0 + ID)'}
                    className={`w-full px-3.5 py-2.5 pr-10 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-800/70 cursor-not-allowed focus:outline-none ${
                      isEdit
                        ? 'font-mono font-semibold text-slate-700 dark:text-slate-200'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  <Lock
                    aria-hidden="true"
                    className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute right-3 top-1/2 -translate-y-1/2"
                  />
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {isEdit
                    ? 'Department codes are read-only and never change when you edit other details.'
                    : 'Created automatically once saved. No manual entry needed.'}
                </p>
              </div>

              {/* Department Description */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="dept-desc-input"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Department Description
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {description.length}/1000
                  </span>
                </div>
                <textarea
                  id="dept-desc-input"
                  rows={3}
                  maxLength={1000}
                  placeholder="Briefly describe responsibilities, floor area, or team scope (optional)..."
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  onBlur={() => markTouched('description')}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 focus:bg-white dark:focus:bg-slate-900 text-[#101B32] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] transition-colors resize-none"
                />
                {touched.description && descriptionError && (
                  <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{descriptionError}</p>
                )}
              </div>
            </div>
          ) : step === 2 ? (
            <div className="space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-[#101B32] dark:text-slate-100">
                  Section 2 – Contact Information
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Add the department&apos;s official email and contact number so teams know how to reach them. Both fields are optional.
                </p>
              </div>

              {/* Strictly vertical stacking: Email Address above Mobile No. */}
              <div className="flex flex-col space-y-5">
                {/* Field 1: Email Address */}
                <div>
                  <label
                    htmlFor="dept-email-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail
                      aria-hidden="true"
                      className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                    />
                    <input
                      ref={emailInputRef}
                      id="dept-email-input"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      maxLength={255}
                      placeholder="e.g. stitching@company.com"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      onBlur={() => markTouched('email')}
                      onKeyDown={handleInputKeyDown}
                      aria-invalid={Boolean(touched.email && emailError)}
                      aria-describedby="dept-email-feedback"
                      className={`w-full pl-10 pr-10 py-2.5 text-sm rounded-xl border bg-slate-50/70 dark:bg-slate-950/60 focus:bg-white dark:focus:bg-slate-900 text-[#101B32] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 transition-colors ${
                        touched.email && emailError
                          ? 'border-rose-400 dark:border-rose-600 focus:border-rose-500 focus:ring-rose-500/20'
                          : !emailError && email.trim().length > 0
                          ? 'border-emerald-400/80 dark:border-emerald-700 focus:border-emerald-500 focus:ring-emerald-500/20'
                          : 'border-slate-200 dark:border-slate-700 focus:border-[#0084CC] focus:ring-[#0084CC]/20'
                      }`}
                    />
                    {!emailError && email.trim().length > 0 && (
                      <CheckCircle2
                        aria-hidden="true"
                        className="w-4 h-4 text-emerald-600 dark:text-emerald-400 absolute right-3 top-1/2 -translate-y-1/2"
                      />
                    )}
                    {touched.email && emailError && (
                      <AlertCircle
                        aria-hidden="true"
                        className="w-4 h-4 text-rose-500 absolute right-3 top-1/2 -translate-y-1/2"
                      />
                    )}
                  </div>
                  <div id="dept-email-feedback" className="mt-1.5 text-xs">
                    {touched.email && emailError ? (
                      <p className="text-rose-600 dark:text-rose-400">{emailError}</p>
                    ) : !emailError && email.trim().length > 0 ? (
                      <p className="text-emerald-700 dark:text-emerald-400">Valid email address.</p>
                    ) : (
                      <p className="text-slate-500 dark:text-slate-400">
                        Official department inbox for updates and internal notices.
                      </p>
                    )}
                  </div>
                </div>

                {/* Field 2: Mobile No. (immediately below Email Address) */}
                <div>
                  <label
                    htmlFor="dept-mobile-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    Mobile No.
                  </label>
                  <div className="flex items-stretch gap-2">
                    <select
                      id="dept-mobile-country"
                      aria-label="Country calling code"
                      value={countryCode}
                      onChange={e => setCountryCode(e.target.value)}
                      className="px-2.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 focus:bg-white dark:focus:bg-slate-900 text-[#101B32] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0084CC]/20 focus:border-[#0084CC] shrink-0"
                    >
                      {COUNTRY_CODES.map(opt => (
                        <option key={opt.code} value={opt.code}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <div className="relative flex-1 min-w-0">
                      <Phone
                        aria-hidden="true"
                        className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                      />
                      <input
                        id="dept-mobile-input"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel-national"
                        maxLength={countryCode === 'other' ? 25 : 20}
                        placeholder={selectedCountry.placeholder}
                        value={localMobile}
                        onChange={e => handleMobileChange(e.target.value)}
                        onBlur={() => markTouched('mobile')}
                        onKeyDown={handleInputKeyDown}
                        aria-invalid={Boolean(touched.mobile && mobileError)}
                        aria-describedby="dept-mobile-feedback"
                        className={`w-full pl-10 pr-10 py-2.5 text-sm font-mono tabular-nums rounded-xl border bg-slate-50/70 dark:bg-slate-950/60 focus:bg-white dark:focus:bg-slate-900 text-[#101B32] dark:text-slate-100 placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 transition-colors ${
                          touched.mobile && mobileError
                            ? 'border-rose-400 dark:border-rose-600 focus:border-rose-500 focus:ring-rose-500/20'
                            : !mobileError && localMobile.trim().length > 0
                            ? 'border-emerald-400/80 dark:border-emerald-700 focus:border-emerald-500 focus:ring-emerald-500/20'
                            : 'border-slate-200 dark:border-slate-700 focus:border-[#0084CC] focus:ring-[#0084CC]/20'
                        }`}
                      />
                      {!mobileError && localMobile.trim().length > 0 && (
                        <CheckCircle2
                          aria-hidden="true"
                          className="w-4 h-4 text-emerald-600 dark:text-emerald-400 absolute right-3 top-1/2 -translate-y-1/2"
                        />
                      )}
                      {touched.mobile && mobileError && (
                        <AlertCircle
                          aria-hidden="true"
                          className="w-4 h-4 text-rose-500 absolute right-3 top-1/2 -translate-y-1/2"
                        />
                      )}
                    </div>
                  </div>
                  <div id="dept-mobile-feedback" className="mt-1.5 text-xs">
                    {touched.mobile && mobileError ? (
                      <p className="text-rose-600 dark:text-rose-400">{mobileError}</p>
                    ) : !mobileError && localMobile.trim().length > 0 ? (
                      <p className="text-emerald-700 dark:text-emerald-400">
                        Will be saved as <span className="font-mono tabular-nums">{combinedMobile}</span>.
                      </p>
                    ) : (
                      <p className="text-slate-500 dark:text-slate-400">
                        Direct desk or supervisor contact number with country code.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 3 – Additional Information: Status */}
              <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                  Section 3 – Additional Information
                </h4>
                <label
                  htmlFor="dept-active-toggle"
                  className={`flex items-start gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 ${
                    canDisable ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/70' : 'opacity-70 cursor-not-allowed'
                  }`}
                >
                  <input
                    id="dept-active-toggle"
                    type="checkbox"
                    checked={isActive}
                    disabled={!canDisable}
                    onChange={e => setIsActive(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded text-[#0084CC] focus:ring-[#0084CC] border-slate-300 dark:border-slate-700"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-[#101B32] dark:text-slate-100">
                      Active department
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {canDisable
                        ? 'Active departments appear in user and employee assignment lists.'
                        : isEdit
                        ? 'You need enable/disable permission to change department status.'
                        : 'New departments start as active by default.'}
                    </span>
                  </span>
                </label>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-[#101B32] dark:text-slate-100">
                  Review your department details
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Double-check the information below before saving. Click Change on any section to edit.
                </p>
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <span>{submitError}</span>
                </div>
              )}

              {/* Summary: Department Information */}
              <div className="border border-slate-200/80 dark:border-slate-800 rounded-xl divide-y divide-slate-200/70 dark:divide-slate-800">
                <div className="px-4 py-2.5 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/40 rounded-t-xl">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Department Information
                  </span>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded"
                  >
                    Change
                  </button>
                </div>
                <dl className="px-4 py-3 space-y-2.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Department Name</dt>
                    <dd className="font-semibold text-[#101B32] dark:text-slate-100 sm:text-right">
                      {name.trim()}
                    </dd>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Department Code</dt>
                    <dd className="sm:text-right">
                      {isEdit ? (
                        <span className="font-mono font-semibold text-[#101B32] dark:text-slate-100">
                          {initialDepartment!.code}
                        </span>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-300">
                          Generated automatically on save (DPT-0 + ID)
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Description</dt>
                    <dd className="text-slate-700 dark:text-slate-300 sm:text-right max-w-xs break-words">
                      {description.trim() || <span className="text-slate-400">Not added</span>}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Summary: Contact & Additional Information */}
              <div className="border border-slate-200/80 dark:border-slate-800 rounded-xl divide-y divide-slate-200/70 dark:divide-slate-800">
                <div className="px-4 py-2.5 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/40 rounded-t-xl">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Contact &amp; Additional Information
                  </span>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded"
                  >
                    Change
                  </button>
                </div>
                <dl className="px-4 py-3 space-y-2.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Email Address</dt>
                    <dd className="text-[#101B32] dark:text-slate-100 sm:text-right break-all">
                      {email.trim() ? email.trim().toLowerCase() : <span className="text-slate-400">Not added</span>}
                    </dd>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Mobile No.</dt>
                    <dd className="text-[#101B32] dark:text-slate-100 font-mono tabular-nums sm:text-right">
                      {combinedMobile || <span className="font-sans text-slate-400">Not added</span>}
                    </dd>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">Status</dt>
                    <dd className="font-semibold sm:text-right">
                      {isActive ? (
                        <span className="text-emerald-700 dark:text-emerald-400">Active</span>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-400">Inactive</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 flex items-center justify-between gap-3">
          {createdDepartment ? (
            <>
              <button
                type="button"
                onClick={handleResetForAnother}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
              >
                <Plus className="w-4 h-4" />
                <span>Add Another</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center px-5 py-2.5 text-xs font-bold text-white bg-[#0084CC] hover:bg-[#0074b4] rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
              >
                Done
              </button>
            </>
          ) : (
            <>
              <div>
                {step > 1 ? (
                  <button
                    type="button"
                    onClick={handleBack}
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] disabled:opacity-50"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isSubmitting}
                    className="px-4 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {step > 1 && (
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isSubmitting}
                    className="px-3.5 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                )}

                {step < 3 ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-bold text-white bg-[#0084CC] hover:bg-[#0074b4] rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                  >
                    <span>Next</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-[#0084CC] hover:bg-[#0074b4] rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {isSubmitting
                        ? 'Saving...'
                        : isEdit
                        ? 'Save Changes'
                        : 'Save Department'}
                    </span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
