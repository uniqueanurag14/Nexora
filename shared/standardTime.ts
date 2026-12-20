export type OperationTimeUnit = 'Minutes' | 'Seconds';

export function normalizeTimeUnit(unit?: string | null): OperationTimeUnit {
  return String(unit || '').trim().toLowerCase() === 'seconds' ? 'Seconds' : 'Minutes';
}

function cleanDecimal(value: number, maxDecimals: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(maxDecimals));
}

/**
 * Converts an entered standard time value to the exact internal base unit in seconds.
 * Examples:
 *  - 1 minute   -> 60 seconds
 *  - 1.5 minutes -> 90 seconds
 *  - 2 minutes  -> 120 seconds
 *  - 2.25 minutes -> 135 seconds
 *  - 3 minutes  -> 180 seconds
 */
export function convertStandardTimeToSeconds(
  value: number | string,
  timeUnit: OperationTimeUnit | string = 'Minutes'
): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const unit = normalizeTimeUnit(timeUnit);
  if (unit === 'Seconds') {
    return cleanDecimal(num, 4);
  }
  return cleanDecimal(num * 60, 4);
}

/**
 * Converts an entered standard time value to minutes while avoiding lossy rounding
 * on decimal minute entries (1.5, 2.25) and keeping clean high precision for seconds.
 */
export function convertStandardTimeToMinutes(
  value: number | string,
  timeUnit: OperationTimeUnit | string = 'Minutes'
): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const unit = normalizeTimeUnit(timeUnit);
  if (unit === 'Seconds') {
    return cleanDecimal(num / 60, 6);
  }
  return cleanDecimal(num, 6);
}

export function formatCleanNumber(value: number, maxDecimals = 4): string {
  if (!Number.isFinite(value)) return '0';
  return String(Number(value.toFixed(maxDecimals)));
}

export function formatTimeWithUnit(value: number, unit: OperationTimeUnit | string): string {
  const normUnit = normalizeTimeUnit(unit);
  const abs = Math.abs(value);
  const clean = formatCleanNumber(value, normUnit === 'Seconds' ? 4 : 6);
  if (normUnit === 'Seconds') {
    return `${clean} ${abs === 1 ? 'second' : 'seconds'}`;
  }
  return `${clean} ${abs === 1 ? 'minute' : 'minutes'}`;
}

export function formatStandardTimeDisplay(input: {
  standard_time_value?: number | string | null;
  standard_time_minutes?: number | string | null;
  standard_time_seconds?: number | string | null;
  time_unit?: string | null;
}): {
  primary: string;
  secondary: string;
  combined: string;
  minutes: number;
  seconds: number;
  unit: OperationTimeUnit;
} {
  const unit = normalizeTimeUnit(input.time_unit);
  const rawVal = Number(input.standard_time_value);
  const rawMins = Number(input.standard_time_minutes);
  const rawSecs = Number(input.standard_time_seconds);

  let value = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;
  if (!value) {
    if (unit === 'Seconds' && Number.isFinite(rawSecs) && rawSecs > 0) {
      value = rawSecs;
    } else if (Number.isFinite(rawMins) && rawMins > 0) {
      value = unit === 'Seconds' ? cleanDecimal(rawMins * 60, 4) : rawMins;
    }
  }

  const seconds =
    Number.isFinite(rawSecs) && rawSecs > 0
      ? cleanDecimal(rawSecs, 4)
      : convertStandardTimeToSeconds(value, unit);
  const minutes =
    unit === 'Minutes' && value > 0
      ? cleanDecimal(value, 6)
      : Number.isFinite(rawMins) && rawMins > 0
      ? cleanDecimal(rawMins, 6)
      : convertStandardTimeToMinutes(value, unit);

  if (unit === 'Seconds') {
    const primary = formatTimeWithUnit(value || seconds, 'Seconds');
    const secondary = formatTimeWithUnit(minutes, 'Minutes');
    return {
      primary,
      secondary,
      combined: `${primary} (${secondary})`,
      minutes,
      seconds,
      unit,
    };
  }

  const primary = formatTimeWithUnit(value || minutes, 'Minutes');
  const secondary = formatTimeWithUnit(seconds, 'Seconds');
  return {
    primary,
    secondary,
    combined: `${primary} (${secondary})`,
    minutes,
    seconds,
    unit,
  };
}

export interface OperationValidationInput {
  operation_code?: string | null;
  name?: string | null;
  department_id?: number | string | null;
  description?: string | null;
  standard_time_value?: number | string | null;
  standard_time_minutes?: number | string | null;
  time_unit?: string | null;
  effective_from?: string | null;
  status?: string | null;
}

export interface OperationValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  normalized: {
    operation_code: string;
    name: string;
    department_id: number | null;
    description: string;
    standard_time_value: number;
    time_unit: OperationTimeUnit;
    standard_time_minutes: number;
    standard_time_seconds: number;
    effective_from: string;
    status: 'active' | 'inactive';
  };
}

export function validateOperationInput(
  input: OperationValidationInput,
  mode: 'create' | 'edit' = 'create'
): OperationValidationResult {
  const errors: Record<string, string> = {};

  const code = String(input.operation_code ?? '').trim();
  if (!code) {
    errors.operation_code = 'Operation code is required.';
  } else if (code.length > 50) {
    errors.operation_code = 'Operation code must be 50 characters or fewer.';
  } else if (!/^[A-Za-z0-9][A-Za-z0-9._/\-\s]*$/.test(code)) {
    errors.operation_code = 'Operation code may contain letters, numbers, spaces, hyphens, underscores, dots, or slashes.';
  }

  const name = String(input.name ?? '').trim();
  if (!name) {
    errors.name = 'Operation name is required.';
  } else if (name.length < 2) {
    errors.name = 'Operation name must be at least 2 characters.';
  } else if (name.length > 180) {
    errors.name = 'Operation name must be 180 characters or fewer.';
  }

  const rawDeptId = input.department_id === '' || input.department_id === undefined || input.department_id === null
    ? null
    : Number(input.department_id);
  const deptId = rawDeptId !== null && Number.isInteger(rawDeptId) && rawDeptId > 0 ? rawDeptId : null;
  if (!deptId) {
    errors.department_id = 'Department is required. Select an existing active department.';
  }

  const unit = normalizeTimeUnit(input.time_unit);
  const rawStdSource =
    input.standard_time_value !== undefined && input.standard_time_value !== null && String(input.standard_time_value).trim() !== ''
      ? input.standard_time_value
      : input.standard_time_minutes;
  const rawStdNum = Number(rawStdSource);
  const stdMinutes = convertStandardTimeToMinutes(rawStdNum, unit);
  const stdSeconds = convertStandardTimeToSeconds(rawStdNum, unit);

  if (rawStdSource === undefined || rawStdSource === null || String(rawStdSource).trim() === '') {
    errors.standard_time_value = 'Standard time is required.';
  } else if (!Number.isFinite(rawStdNum) || rawStdNum <= 0 || stdSeconds <= 0 || stdMinutes <= 0) {
    errors.standard_time_value = `Standard time must be greater than zero ${unit.toLowerCase()}.`;
  }

  const rawEff = String(input.effective_from ?? '').trim();
  let effectiveIso = '';
  if (!rawEff) {
    if (mode === 'create') {
      errors.effective_from = 'Effective From date is required.';
    }
  } else {
    const dt = new Date(rawEff);
    if (Number.isNaN(dt.getTime())) {
      errors.effective_from = 'Enter a valid Effective From date.';
    } else {
      effectiveIso = dt.toISOString();
    }
  }

  const statusRaw = String(input.status || 'active').trim().toLowerCase();
  const status: 'active' | 'inactive' = statusRaw === 'inactive' ? 'inactive' : 'active';

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalized: {
      operation_code: code,
      name,
      department_id: deptId,
      description: String(input.description ?? '').trim(),
      standard_time_value: Number.isFinite(rawStdNum) && rawStdNum > 0 ? cleanDecimal(rawStdNum, 6) : 0,
      time_unit: unit,
      standard_time_minutes: stdMinutes,
      standard_time_seconds: stdSeconds,
      effective_from: effectiveIso || new Date().toISOString(),
      status,
    },
  };
}
