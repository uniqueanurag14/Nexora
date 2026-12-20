/**
 * Phase 3: Hardware Button Integration & Atomic Work Completion Service
 *
 * Enforces:
 * - Strict Phase 2 active-work gating (cannot complete work if not started, paused, cancelled, or completed).
 * - Exact cycle duration math: Actual Productive Time = Completion Time - Start Time - Excluded Pause Time.
 * - Atomic transaction updates across hardware_production_events, task_time_sessions, and employee_operation_assignments.
 * - Sequential next-cycle auto-start from previous completion timestamp unless assigned target quantity is reached.
 * - Explicit Green/Red LED feedback semantics tied strictly to verified DB commits.
 */

export interface PauseIntervalEntry {
  paused_at: string;
  resumed_at?: string | null;
  duration_seconds?: number;
  reason?: string;
  category?: string;
  approval_status?: 'approved' | 'pending' | 'rejected';
  approved_by?: string | null;
  approved_at?: string | null;
  review_notes?: string | null;
}

export interface CycleTimingResult {
  valid: boolean;
  reason?: string;
  processingStatus?: 'rejected_inconsistent_timing';
  startedAtIso: string;
  completedAtIso: string;
  totalElapsedSeconds: number;
  excludedPauseSeconds: number;
  actualProductiveSeconds: number;
}

export interface WorkCycleGateResult {
  allowed: boolean;
  httpStatus: number;
  processingStatus:
    | 'ok'
    | 'rejected_no_active_cycle'
    | 'rejected_paused_cycle'
    | 'rejected_cancelled_cycle'
    | 'rejected_assignment_completed'
    | 'rejected_inconsistent_timing'
    | 'exception_unassigned';
  ledReason: string;
  workCycle: any | null;
}

export interface DbQueryClientLike {
  query: (text: string, params?: any[]) => Promise<{ rows: any[] }>;
}

/**
 * Normalizes a pause_history JSONB value into an array of PauseIntervalEntry items.
 */
export function parsePauseHistory(raw: any): PauseIntervalEntry[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Computes:
 *   Actual Productive Time = Completion Time - Start Time - Excluded Pause Time
 * Rejects missing start times or negative/inconsistent durations.
 */
export function computeCycleTiming(params: {
  startedAt: string | Date | null | undefined;
  completedAt: string | Date;
  excludedPauseSeconds?: number | null;
  pauseHistory?: any;
}): CycleTimingResult {
  if (!params.startedAt) {
    return {
      valid: false,
      processingStatus: 'rejected_inconsistent_timing',
      reason: 'Missing work cycle start timestamp. Employee must genuinely start work before button completion.',
      startedAtIso: '',
      completedAtIso: new Date(params.completedAt).toISOString(),
      totalElapsedSeconds: 0,
      excludedPauseSeconds: 0,
      actualProductiveSeconds: 0,
    };
  }

  const startDt = new Date(params.startedAt);
  const compDt = new Date(params.completedAt);

  if (Number.isNaN(startDt.getTime()) || Number.isNaN(compDt.getTime())) {
    return {
      valid: false,
      processingStatus: 'rejected_inconsistent_timing',
      reason: 'Invalid start or completion timestamp on work cycle.',
      startedAtIso: '',
      completedAtIso: '',
      totalElapsedSeconds: 0,
      excludedPauseSeconds: 0,
      actualProductiveSeconds: 0,
    };
  }

  const diffMs = compDt.getTime() - startDt.getTime();
  if (diffMs < 0) {
    return {
      valid: false,
      processingStatus: 'rejected_inconsistent_timing',
      reason: `Completion timestamp (${compDt.toISOString()}) precedes work cycle start time (${startDt.toISOString()}).`,
      startedAtIso: startDt.toISOString(),
      completedAtIso: compDt.toISOString(),
      totalElapsedSeconds: 0,
      excludedPauseSeconds: 0,
      actualProductiveSeconds: 0,
    };
  }

  const totalElapsedSeconds = Number((diffMs / 1000).toFixed(3));

  // Derive excluded pause seconds from stored column or pause_history entries
  let excludedPauseSeconds = 0;
  if (params.excludedPauseSeconds !== undefined && params.excludedPauseSeconds !== null && Number.isFinite(Number(params.excludedPauseSeconds))) {
    excludedPauseSeconds = Math.max(0, Math.round(Number(params.excludedPauseSeconds)));
  } else {
    const hist = parsePauseHistory(params.pauseHistory);
    excludedPauseSeconds = hist.reduce((sum, entry) => {
      if (Number.isFinite(Number(entry.duration_seconds))) {
        return sum + Math.max(0, Math.round(Number(entry.duration_seconds)));
      }
      if (entry.paused_at && entry.resumed_at) {
        const pMs = new Date(entry.paused_at).getTime();
        const rMs = new Date(entry.resumed_at).getTime();
        if (!Number.isNaN(pMs) && !Number.isNaN(rMs) && rMs >= pMs) {
          return sum + Math.round((rMs - pMs) / 1000);
        }
      }
      return sum;
    }, 0);
  }

  if (excludedPauseSeconds > totalElapsedSeconds + 1) {
    return {
      valid: false,
      processingStatus: 'rejected_inconsistent_timing',
      reason: `Excluded pause duration (${excludedPauseSeconds}s) exceeds elapsed work cycle time (${totalElapsedSeconds}s).`,
      startedAtIso: startDt.toISOString(),
      completedAtIso: compDt.toISOString(),
      totalElapsedSeconds,
      excludedPauseSeconds,
      actualProductiveSeconds: 0,
    };
  }

  const actualProductiveSeconds = Number(Math.max(0, totalElapsedSeconds - excludedPauseSeconds).toFixed(3));

  return {
    valid: true,
    startedAtIso: startDt.toISOString(),
    completedAtIso: compDt.toISOString(),
    totalElapsedSeconds,
    excludedPauseSeconds,
    actualProductiveSeconds,
  };
}

/**
 * Evaluates whether the employee has genuinely started work (status = 'running')
 * on the resolved assignment before accepting a hardware button completion.
 */
export async function evaluateWorkCycleGate(
  client: DbQueryClientLike,
  params: {
    employeeId: number;
    assignment: any;
    eventTime: Date;
  }
): Promise<WorkCycleGateResult> {
  const { employeeId, assignment, eventTime } = params;

  const targetQty =
    assignment.assigned_qty != null && Number(assignment.assigned_qty) > 0
      ? Number(assignment.assigned_qty)
      : assignment.daily_target != null && Number(assignment.daily_target) > 0
      ? Number(assignment.daily_target)
      : null;
  const currentCompleted = Number(assignment.completed_qty || 0);

  if (assignment.status === 'completed' || (targetQty !== null && currentCompleted >= targetQty)) {
    return {
      allowed: false,
      httpStatus: 409,
      processingStatus: 'rejected_assignment_completed',
      ledReason: `Assignment ${assignment.assignment_code || `#${assignment.id}`} is already completed (${currentCompleted}/${targetQty ?? currentCompleted} units).`,
      workCycle: null,
    };
  }

  if (assignment.status === 'inactive') {
    return {
      allowed: false,
      httpStatus: 400,
      processingStatus: 'exception_unassigned',
      ledReason: `Assignment ${assignment.assignment_code || `#${assignment.id}`} is cancelled/inactive.`,
      workCycle: null,
    };
  }

  // Fetch sessions linked to this assignment OR legacy sessions matching employee + operation with NULL assignment_id
  const sessRes = await client.query(
    `SELECT *
     FROM task_time_sessions
     WHERE employee_id = $1
       AND (
         assignment_id = $2
         OR (assignment_id IS NULL AND operation_id = $3)
       )
     ORDER BY
       CASE WHEN status = 'running' THEN 0 WHEN status = 'paused' THEN 1 ELSE 2 END,
       id DESC
     LIMIT 10`,
    [employeeId, assignment.id, assignment.operation_id]
  );

  const sessions = sessRes.rows || [];
  if (sessions.length === 0) {
    return {
      allowed: false,
      httpStatus: 409,
      processingStatus: 'rejected_no_active_cycle',
      ledReason: `Work has not started for assignment ${assignment.assignment_code || `#${assignment.id}`}. Operator/supervisor must start work first.`,
      workCycle: null,
    };
  }

  const running = sessions.find((s) => s.status === 'running');
  if (running) {
    const timingPreview = computeCycleTiming({
      startedAt: running.started_at,
      completedAt: eventTime,
      excludedPauseSeconds: running.excluded_pause_seconds,
      pauseHistory: running.pause_history,
    });
    if (!timingPreview.valid) {
      return {
        allowed: false,
        httpStatus: 409,
        processingStatus: 'rejected_inconsistent_timing',
        ledReason: timingPreview.reason || 'Inconsistent work cycle timing detected.',
        workCycle: running,
      };
    }
    return {
      allowed: true,
      httpStatus: 200,
      processingStatus: 'ok',
      ledReason: 'Active running work cycle verified.',
      workCycle: running,
    };
  }

  const paused = sessions.find((s) => s.status === 'paused');
  if (paused) {
    return {
      allowed: false,
      httpStatus: 409,
      processingStatus: 'rejected_paused_cycle',
      ledReason: `Work cycle ${paused.session_code || `#${paused.id}`} is currently PAUSED. Resume work before pressing hardware button.`,
      workCycle: paused,
    };
  }

  const latest = sessions[0];
  if (latest?.status === 'cancelled') {
    return {
      allowed: false,
      httpStatus: 409,
      processingStatus: 'rejected_cancelled_cycle',
      ledReason: `Work cycle ${latest.session_code || `#${latest.id}`} was CANCELLED. Start a new work cycle before recording completion.`,
      workCycle: latest,
    };
  }

  return {
    allowed: false,
    httpStatus: 409,
    processingStatus: 'rejected_no_active_cycle',
    ledReason: `No active running work cycle found for assignment ${assignment.assignment_code || `#${assignment.id}`}. Start work first.`,
    workCycle: latest || null,
  };
}

/**
 * Formats duration in seconds cleanly for UI/logging (e.g., "1m 15s" or "42s").
 */
export function formatCycleDurationSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '—';
  const total = Math.max(0, Math.round(Number(seconds)));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

/**
 * Atomically completes the current running work cycle, increments assignment completed_qty (+1),
 * updates remaining_qty, marks assignment completed if target reached, OR starts the next work cycle
 * using the completion timestamp as the next cycle's exact start timestamp.
 */
export async function executeAtomicUnitCompletion(
  client: DbQueryClientLike,
  params: {
    assignment: any;
    workCycle: any;
    eventId: number;
    eventTime: Date;
    unitQty?: number;
    nextSessionCode: string;
    actorLabel: string;
  }
): Promise<{
  timing: CycleTimingResult;
  closedCycle: any;
  nextCycle: any | null;
  updatedAssignment: any;
  reachedTarget: boolean;
}> {
  const { assignment, workCycle, eventId, eventTime, nextSessionCode, actorLabel } = params;
  const unitQty = params.unitQty ?? 1;

  // Lock assignment row for concurrency safety
  const lockedAssignRes = await client.query(
    `SELECT * FROM employee_operation_assignments WHERE id = $1 FOR UPDATE`,
    [assignment.id]
  );
  const lockedAssign = lockedAssignRes.rows?.[0] || assignment;

  const targetQty =
    lockedAssign.assigned_qty != null && Number(lockedAssign.assigned_qty) > 0
      ? Number(lockedAssign.assigned_qty)
      : lockedAssign.daily_target != null && Number(lockedAssign.daily_target) > 0
      ? Number(lockedAssign.daily_target)
      : null;

  const prevCompleted = Number(lockedAssign.completed_qty || 0);
  if (lockedAssign.status === 'completed' || (targetQty !== null && prevCompleted >= targetQty)) {
    throw Object.assign(new Error(`Assignment ${lockedAssign.assignment_code || `#${lockedAssign.id}`} has already reached its target quantity.`), {
      phase3Status: 'rejected_assignment_completed',
      httpStatus: 409,
    });
  }

  // Lock active work cycle row
  const lockedCycleRes = await client.query(
    `SELECT * FROM task_time_sessions WHERE id = $1 FOR UPDATE`,
    [workCycle.id]
  );
  const lockedCycle = lockedCycleRes.rows?.[0] || workCycle;
  if (lockedCycle.status !== 'running') {
    throw Object.assign(new Error(`Work cycle is "${lockedCycle.status}" and cannot be completed.`), {
      phase3Status: lockedCycle.status === 'paused' ? 'rejected_paused_cycle' : 'rejected_no_active_cycle',
      httpStatus: 409,
    });
  }

  const timing = computeCycleTiming({
    startedAt: lockedCycle.started_at,
    completedAt: eventTime,
    excludedPauseSeconds: lockedCycle.excluded_pause_seconds,
    pauseHistory: lockedCycle.pause_history,
  });
  if (!timing.valid) {
    throw Object.assign(new Error(timing.reason || 'Inconsistent work cycle timing.'), {
      phase3Status: 'rejected_inconsistent_timing',
      httpStatus: 409,
    });
  }

  // Close current work cycle
  const closedCycleRes = await client.query(
    `UPDATE task_time_sessions
     SET status = 'completed',
         completed_at = $1,
         completed_qty = $2,
         excluded_pause_seconds = $3,
         actual_productive_seconds = $4,
         accumulated_active_seconds = $5,
         completion_event_id = $6,
         assignment_id = COALESCE(assignment_id, $7),
         updated_at = NOW()
     WHERE id = $8
     RETURNING *`,
    [
      timing.completedAtIso,
      unitQty,
      timing.excludedPauseSeconds,
      timing.actualProductiveSeconds,
      Math.round(timing.actualProductiveSeconds),
      eventId,
      lockedAssign.id,
      lockedCycle.id,
    ]
  );
  const closedCycle = closedCycleRes.rows?.[0] || {
    ...lockedCycle,
    status: 'completed',
    completed_at: timing.completedAtIso,
    completed_qty: unitQty,
    excluded_pause_seconds: timing.excludedPauseSeconds,
    actual_productive_seconds: timing.actualProductiveSeconds,
  };

  // Increment completed_qty & recompute remaining_qty on assignment
  const newCompletedQty = Number((prevCompleted + unitQty).toFixed(4));
  const newRemainingQty = targetQty !== null ? Number(Math.max(0, targetQty - newCompletedQty).toFixed(4)) : null;
  const reachedTarget = targetQty !== null && targetQty > 0 && newCompletedQty >= targetQty;

  const updAssignRes = await client.query(
    `UPDATE employee_operation_assignments
     SET completed_qty = $1,
         remaining_qty = $2,
         status = CASE WHEN $3::boolean THEN 'completed' ELSE status END,
         completed_at = CASE WHEN $3::boolean THEN $4::timestamptz ELSE completed_at END,
         end_at = CASE WHEN $3::boolean THEN COALESCE(end_at, $4::timestamptz) ELSE end_at END,
         updated_at = NOW()
     WHERE id = $5
     RETURNING *`,
    [newCompletedQty, newRemainingQty, reachedTarget, timing.completedAtIso, lockedAssign.id]
  );
  const updatedAssignment = updAssignRes.rows?.[0] || {
    ...lockedAssign,
    completed_qty: newCompletedQty,
    remaining_qty: newRemainingQty,
    status: reachedTarget ? 'completed' : lockedAssign.status,
    completed_at: reachedTarget ? timing.completedAtIso : lockedAssign.completed_at,
  };

  // Auto-start next sequential work cycle if target not reached
  let nextCycle: any = null;
  if (!reachedTarget) {
    const nextCycleNumber = Number(lockedCycle.cycle_number || 1) + 1;
    const nextIns = await client.query(
      `INSERT INTO task_time_sessions
       (session_code, employee_id, assignment_id, product_id, operation_id, production_order_id, status, started_at, cycle_number, excluded_pause_seconds, accumulated_active_seconds, completed_qty, auto_started_from_session_id, pause_history, notes, created_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'running', $7, $8, 0, 0, 0, $9, '[]'::jsonb, $10, $11, NOW())
       RETURNING *`,
      [
        nextSessionCode,
        lockedAssign.employee_id,
        lockedAssign.id,
        lockedAssign.product_id || null,
        lockedAssign.operation_id,
        lockedAssign.production_order_id || null,
        timing.completedAtIso,
        nextCycleNumber,
        lockedCycle.id,
        `Auto-started cycle #${nextCycleNumber} after ${lockedCycle.session_code || `cycle #${lockedCycle.cycle_number || 1}`}`,
        actorLabel,
      ]
    );
    nextCycle = nextIns.rows?.[0] || null;
  }

  return {
    timing,
    closedCycle,
    nextCycle,
    updatedAssignment,
    reachedTarget,
  };
}
