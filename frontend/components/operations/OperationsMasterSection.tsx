import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api';
import { OvertimeSection } from './OvertimeSection';
import { SearchableSelect } from '../SearchableSelect';
import { ConfirmationDialog } from '../ConfirmationDialog';
import { useConfirm } from '../../context/ConfirmDialogContext';
import {
  validateOperationInput,
  formatStandardTimeDisplay,
  convertStandardTimeToSeconds,
  convertStandardTimeToMinutes,
  OperationTimeUnit,
} from '../../../shared/standardTime';
import {
  Plus,
  Clock,
  History,
  Layers,
  Trash2,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Edit3,
  ToggleLeft,
  ToggleRight,
  X,
  Users,
  Moon,
  ChevronDown,
  ChevronUp,
  Eye,
  Search,
  Building2,
  Activity,
  PauseCircle,
  Check,
} from 'lucide-react';

interface ShiftBreakDraft {
  name: string;
  start_time: string;
  end_time: string;
  duration_minutes: string;
  is_paid: boolean;
}

const WEEKDAY_OPTIONS = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
];

interface OperationsMasterSectionProps {
  options: {
    departments: any[];
    employees?: any[];
    products: any[];
    work_orders?: any[];
    operations: any[];
    shifts: any[];
  };
  canManage: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canManageShifts?: boolean;
  canManageStandards: boolean;
  canViewStandardHistory?: boolean;
  canToggleStatus?: boolean;
  canDelete?: boolean;
  canManageOvertime?: boolean;
  canRequestOvertime?: boolean;
  canApproveOvertime?: boolean;
  canExport?: boolean;
  onRefreshOptions: () => Promise<void>;
}

const todayDateInput = () => new Date().toISOString().slice(0, 10);

const toDateInput = (val?: string | null) => {
  if (!val) return todayDateInput();
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? todayDateInput() : dt.toISOString().slice(0, 10);
};

const formatReadableDate = (val?: string | null) => {
  if (!val) return '—';
  const dt = new Date(val);
  if (Number.isNaN(dt.getTime())) return String(val);
  return dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

const formatReadableDateTime = (val?: string | null) => {
  if (!val) return '—';
  const dt = new Date(val);
  if (Number.isNaN(dt.getTime())) return String(val);
  return dt.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const OperationsMasterSection: React.FC<OperationsMasterSectionProps> = ({
  options,
  canManage,
  canCreate = canManage,
  canEdit = canManage,
  canManageShifts = canManage,
  canManageStandards,
  canViewStandardHistory = canManageStandards,
  canToggleStatus = canManage,
  canDelete = false,
  canManageOvertime = canManage,
  canRequestOvertime = canManage,
  canApproveOvertime = canManage,
  canExport = false,
  onRefreshOptions,
}) => {
  const { confirm } = useConfirm();
  const [subView, setSubView] = useState<'operations' | 'structure' | 'shifts'>('operations');
  const [shiftsTab, setShiftsTab] = useState<'schedules' | 'overtime'>('schedules');
  const [operations, setOperations] = useState<any[]>([]);
  const [opSummary, setOpSummary] = useState({
    total_operations: 0,
    active_operations: 0,
    inactive_operations: 0,
    departments_with_operations: 0,
  });
  const [opSearch, setOpSearch] = useState('');
  const [opDepartmentFilter, setOpDepartmentFilter] = useState<string>('all');
  const [opStatusFilter, setOpStatusFilter] = useState<string>('all');
  const [opSort, setOpSort] = useState<string>('name_asc');
  const [shifts, setShifts] = useState<any[]>([]);
  const [wtSummary, setWtSummary] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingOp, setSavingOp] = useState(false);
  const [savingStd, setSavingStd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showOpModal, setShowOpModal] = useState(false);
  const [editingOp, setEditingOp] = useState<any | null>(null);
  const [viewingOp, setViewingOp] = useState<any | null>(null);
  const [opForm, setOpForm] = useState({
    operation_code: '',
    name: '',
    department_id: '',
    description: '',
    standard_time_value: '',
    time_unit: 'Minutes' as OperationTimeUnit,
    effective_from: todayDateInput(),
    status: 'active' as 'active' | 'inactive',
    change_reason: '',
    approved_by: '',
  });
  const [opFieldErrors, setOpFieldErrors] = useState<Record<string, string>>({});

  const [selectedOpForStd, setSelectedOpForStd] = useState<any | null>(null);
  const [stdHistory, setStdHistory] = useState<any[]>([]);
  const [stdUpdateForm, setStdUpdateForm] = useState({
    standard_time_value: '',
    time_unit: 'Minutes' as OperationTimeUnit,
    product_id: '',
    effective_from: todayDateInput(),
    approved_by: '',
    change_reason: '',
  });
  const [stdFieldErrors, setStdFieldErrors] = useState<Record<string, string>>({});

  const [confirmOpAction, setConfirmOpAction] = useState<{
    title: string;
    message: string;
    secondaryMessage?: string;
    confirmLabel: string;
    isDestructive: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [stages, setStages] = useState<any[]>([]);
  const [bomHistory, setBomHistory] = useState<any[]>([]);
  const [showBomHistory, setShowBomHistory] = useState(false);
  const [stageForm, setStageForm] = useState({
    operation_id: '',
    component_name: '',
    required_qty_per_unit: '1',
    standard_time_override_minutes: '',
    sequence_order: '1',
    predecessor_operation_id: '',
    parallel_group: '',
    is_mandatory: true,
    is_assembly_stage: false,
  });

  const [showShiftModal, setShowShiftModal] = useState(false);
  const [showShiftAdvanced, setShowShiftAdvanced] = useState(false);
  const [editingShift, setEditingShift] = useState<any | null>(null);
  const [shiftForm, setShiftForm] = useState({
    name: '',
    description: '',
    start_time: '09:00',
    end_time: '18:00',
    break_minutes: '60',
    is_overnight: false,
    working_days: [1, 2, 3, 4, 5, 6] as number[],
    effective_from: '',
    effective_to: '',
    breaks: [] as ShiftBreakDraft[],
  });

  // Shift Employee Schedule Drawer
  const [empDrawerShift, setEmpDrawerShift] = useState<any | null>(null);
  const [shiftEmployees, setShiftEmployees] = useState<any[]>([]);
  const [confirmShiftAction, setConfirmShiftAction] = useState<{
    title: string;
    message: string;
    confirmText: string;
    type: 'danger' | 'warning' | 'info';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [shiftEmpForm, setShiftEmpForm] = useState({
    employee_id: '',
    effective_from: new Date().toISOString().slice(0, 10),
    effective_to: '',
    notes: '',
  });

  const loadOperationsOnly = useCallback(async () => {
    const opRes = await api.operationsEngine.listOperations({
      status: opStatusFilter !== 'all' ? opStatusFilter : undefined,
      department_id: opDepartmentFilter !== 'all' ? Number(opDepartmentFilter) : undefined,
      search: opSearch.trim() || undefined,
      sort: opSort,
    });
    if (opRes.success && Array.isArray(opRes.data)) {
      setOperations(opRes.data);
      if (opRes.summary) {
        setOpSummary(opRes.summary);
      } else {
        setOpSummary({
          total_operations: opRes.data.length,
          active_operations: opRes.data.filter((r: any) => r.status === 'active').length,
          inactive_operations: opRes.data.filter((r: any) => r.status === 'inactive').length,
          departments_with_operations: new Set(opRes.data.map((r: any) => r.department_id).filter(Boolean)).size,
        });
      }
    } else if (!opRes.success) {
      setError(opRes.message || 'Unable to load operations.');
    }
  }, [opStatusFilter, opDepartmentFilter, opSearch, opSort]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [, shRes, wtRes] = await Promise.all([
      loadOperationsOnly(),
      api.operationsEngine.listShifts(),
      api.operationsEngine.getWorkingTimeSummary(),
    ]);
    if (shRes.success && Array.isArray(shRes.data)) setShifts(shRes.data);
    if (wtRes.success && wtRes.data) setWtSummary(wtRes.data);
    setLoading(false);
  }, [loadOperationsOnly]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadStructure = async (pid: string) => {
    if (!pid) {
      setStages([]);
      setBomHistory([]);
      return;
    }
    const [res, histRes] = await Promise.all([
      api.operationsEngine.getProductStructure(Number(pid)),
      api.operationsEngine.getProductBomHistory(Number(pid)),
    ]);
    if (res.success && Array.isArray(res.data)) setStages(res.data);
    else setStages([]);
    if (histRes.success && Array.isArray(histRes.data)) setBomHistory(histRes.data);
    else setBomHistory([]);
  };

  useEffect(() => {
    loadStructure(selectedProductId);
  }, [selectedProductId]);

  const openAddOpModal = () => {
    setEditingOp(null);
    setOpFieldErrors({});
    setError(null);
    setOpForm({
      operation_code: '',
      name: '',
      department_id: '',
      description: '',
      standard_time_value: '',
      time_unit: 'Minutes',
      effective_from: todayDateInput(),
      status: 'active',
      change_reason: '',
      approved_by: '',
    });
    setShowOpModal(true);
  };

  const handleStartEditOp = (op: any) => {
    setEditingOp(op);
    setOpFieldErrors({});
    setError(null);
    setOpForm({
      operation_code: op.operation_code || '',
      name: op.name || '',
      department_id: op.department_id ? String(op.department_id) : '',
      description: op.description || '',
      standard_time_value: String(op.standard_time_value ?? op.standard_time_minutes ?? ''),
      time_unit: op.time_unit === 'Seconds' ? 'Seconds' : 'Minutes',
      effective_from: toDateInput(op.effective_from || op.created_at),
      status: op.status === 'inactive' ? 'inactive' : 'active',
      change_reason: '',
      approved_by: '',
    });
    setShowOpModal(true);
  };

  const handleOpenViewOp = async (op: any) => {
    setViewingOp(op);
    const res = await api.operationsEngine.getOperation(op.id);
    if (res.success && res.data) {
      setViewingOp(res.data);
    }
  };

  const handleSaveOperation = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const validation = validateOperationInput(
      {
        operation_code: opForm.operation_code,
        name: opForm.name,
        department_id: opForm.department_id,
        description: opForm.description,
        standard_time_value: opForm.standard_time_value,
        time_unit: opForm.time_unit,
        effective_from: opForm.effective_from,
        status: opForm.status,
      },
      editingOp ? 'edit' : 'create'
    );

    if (!validation.valid) {
      setOpFieldErrors(validation.errors);
      return;
    }
    setOpFieldErrors({});
    setSavingOp(true);

    try {
      let res: any;
      if (editingOp) {
        const payload: Record<string, any> = {
          operation_code: validation.normalized.operation_code,
          name: validation.normalized.name,
          department_id: validation.normalized.department_id,
          description: validation.normalized.description,
        };
        if (canToggleStatus) {
          payload.status = validation.normalized.status;
        }
        if (canManageStandards) {
          const prevVal = Number(editingOp.standard_time_value ?? editingOp.standard_time_minutes ?? 0);
          const prevUnit = editingOp.time_unit === 'Seconds' ? 'Seconds' : 'Minutes';
          const prevDate = toDateInput(editingOp.effective_from || editingOp.created_at);
          const stdModified =
            Math.abs(validation.normalized.standard_time_value - prevVal) > 0.0001 ||
            validation.normalized.time_unit !== prevUnit ||
            opForm.effective_from !== prevDate;
          if (stdModified) {
            payload.standard_time_value = validation.normalized.standard_time_value;
            payload.time_unit = validation.normalized.time_unit;
            payload.effective_from = new Date(`${opForm.effective_from}T00:00:00`).toISOString();
            payload.change_reason = opForm.change_reason.trim() || 'Updated from Operation Management';
            payload.approved_by = opForm.approved_by.trim() || undefined;
          }
        }
        res = await api.operationsEngine.updateOperation(editingOp.id, payload);
      } else {
        res = await api.operationsEngine.createOperation({
          operation_code: validation.normalized.operation_code,
          name: validation.normalized.name,
          department_id: validation.normalized.department_id as number,
          description: validation.normalized.description,
          standard_time_minutes: validation.normalized.standard_time_minutes,
          standard_time_value: validation.normalized.standard_time_value,
          time_unit: validation.normalized.time_unit,
          effective_from: new Date(`${opForm.effective_from}T00:00:00`).toISOString(),
          status: validation.normalized.status,
          approved_by: opForm.approved_by.trim() || undefined,
        });
      }

      if (!res.success) {
        if (Array.isArray(res.errors)) {
          const mapped: Record<string, string> = {};
          res.errors.forEach((item: any) => {
            if (item?.field) mapped[String(item.field)] = String(item.message || 'Invalid value.');
          });
          setOpFieldErrors(mapped);
        } else if (res.errors && typeof res.errors === 'object') {
          setOpFieldErrors(res.errors as Record<string, string>);
        }
        setError(res.message || 'Unable to save operation.');
        return;
      }

      setNotice(
        editingOp
          ? `Operation ${res.data?.operation_code || validation.normalized.operation_code} updated successfully.`
          : `Operation ${res.data?.operation_code || validation.normalized.operation_code} created.`
      );
      setShowOpModal(false);
      setEditingOp(null);
      setOpFieldErrors({});
      await loadOperationsOnly();
      await onRefreshOptions();
    } finally {
      setSavingOp(false);
    }
  };

  const handleRequestToggleStatus = (op: any) => {
    const isCurrentlyActive = op.status !== 'inactive';
    if (isCurrentlyActive) {
      const activeCount = Number(op.active_assignment_count || 0);
      setConfirmOpAction({
        title: 'Deactivate Operation?',
        message: `Are you sure you want to deactivate ${op.name}? This operation will no longer be available for new assignments after the applicable effective date.`,
        secondaryMessage:
          activeCount > 0
            ? `${activeCount} active assignment(s) currently reference this operation and will retain their approved historical standard time.`
            : undefined,
        confirmLabel: 'Yes, Deactivate',
        isDestructive: true,
        onConfirm: async () => {
          setError(null);
          setNotice(null);
          const res = await api.operationsEngine.updateOperationStatus(op.id, { status: 'inactive' });
          if (!res.success) {
            setError(res.message || 'Unable to deactivate operation.');
            return;
          }
          setNotice(res.message || `${op.name} deactivated.`);
          await loadOperationsOnly();
          await onRefreshOptions();
        },
      });
    } else {
      setConfirmOpAction({
        title: 'Activate Operation?',
        message: `Activate ${op.name} (${op.operation_code}) so it can be used for new assignments?`,
        confirmLabel: 'Yes, Activate',
        isDestructive: false,
        onConfirm: async () => {
          setError(null);
          setNotice(null);
          const res = await api.operationsEngine.updateOperationStatus(op.id, { status: 'active' });
          if (!res.success) {
            setError(res.message || 'Unable to activate operation.');
            return;
          }
          setNotice(res.message || `${op.name} activated.`);
          await loadOperationsOnly();
          await onRefreshOptions();
        },
      });
    }
  };

  const handleRequestDeleteOp = (op: any) => {
    setConfirmOpAction({
      title: 'Delete Operation?',
      message: `Are you sure you want to delete ${op.name} (${op.operation_code})?`,
      secondaryMessage: 'Operations with existing assignments, production records, or standard time history cannot be deleted and should be deactivated instead.',
      confirmLabel: 'Yes, Delete',
      isDestructive: true,
      onConfirm: async () => {
        setError(null);
        setNotice(null);
        const res = await api.operationsEngine.deleteOperation(op.id);
        if (!res.success) {
          setError(res.message || 'Unable to delete operation.');
          return;
        }
        setNotice(res.message || `Operation ${op.operation_code} deleted.`);
        if (selectedOpForStd?.id === op.id) setSelectedOpForStd(null);
        if (viewingOp?.id === op.id) setViewingOp(null);
        await loadOperationsOnly();
        await onRefreshOptions();
      },
    });
  };

  const openStandardHistory = async (op: any) => {
    setSelectedOpForStd(op);
    setStdFieldErrors({});
    setStdUpdateForm({
      standard_time_value: String(op.standard_time_value ?? op.standard_time_minutes ?? ''),
      time_unit: op.time_unit === 'Seconds' ? 'Seconds' : 'Minutes',
      product_id: '',
      effective_from: todayDateInput(),
      approved_by: '',
      change_reason: '',
    });
    const res = await api.operationsEngine.getOperationStandardHistory(op.id);
    if (res.success && Array.isArray(res.data)) {
      setStdHistory(res.data);
    } else {
      setStdHistory([]);
      if (!res.success && res.message) {
        setError(res.message);
      }
    }
  };

  const handleUpdateStandardTime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpForStd) return;
    setError(null);
    setNotice(null);
    const errs: Record<string, string> = {};
    const stdVal = Number(stdUpdateForm.standard_time_value);
    if (!stdUpdateForm.standard_time_value.trim()) {
      errs.standard_time_value = 'Standard time is required.';
    } else if (!Number.isFinite(stdVal) || stdVal <= 0) {
      errs.standard_time_value = `Standard time must be greater than zero ${stdUpdateForm.time_unit.toLowerCase()}.`;
    }
    if (!stdUpdateForm.effective_from.trim()) {
      errs.effective_from = 'Effective From date is required.';
    } else if (Number.isNaN(new Date(`${stdUpdateForm.effective_from}T00:00:00`).getTime())) {
      errs.effective_from = 'Enter a valid Effective From date.';
    }
    if (Object.keys(errs).length > 0) {
      setStdFieldErrors(errs);
      return;
    }
    setStdFieldErrors({});
    setSavingStd(true);

    try {
      const stdMins = convertStandardTimeToMinutes(stdVal, stdUpdateForm.time_unit);
      const res = await api.operationsEngine.updateOperationStandardTime(selectedOpForStd.id, {
        standard_time_minutes: stdMins,
        standard_time_value: stdVal,
        time_unit: stdUpdateForm.time_unit,
        product_id: stdUpdateForm.product_id ? Number(stdUpdateForm.product_id) : null,
        effective_from: new Date(`${stdUpdateForm.effective_from}T00:00:00`).toISOString(),
        approved_by: stdUpdateForm.approved_by.trim() || undefined,
        change_reason: stdUpdateForm.change_reason.trim() || 'Approved standard time update',
      });
      if (!res.success) {
        if (Array.isArray(res.errors)) {
          const mapped: Record<string, string> = {};
          res.errors.forEach((item: any) => {
            if (item?.field) mapped[String(item.field)] = String(item.message || 'Invalid value.');
          });
          setStdFieldErrors(mapped);
        } else if (res.errors && typeof res.errors === 'object') {
          setStdFieldErrors(res.errors as Record<string, string>);
        }
        setError(res.message || 'Unable to update standard time.');
        return;
      }
      setNotice(
        stdUpdateForm.product_id
          ? 'Product-specific standard time saved. Existing assignments and historical performance records remain unchanged.'
          : 'New standard time saved with its effective date. Previous history and past performance remain preserved.'
      );
      const refreshedOp = res.data?.operation || selectedOpForStd;
      await openStandardHistory(refreshedOp);
      await loadOperationsOnly();
      await onRefreshOptions();
    } finally {
      setSavingStd(false);
    }
  };

  const handleAddStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProductId || !stageForm.operation_id || !stageForm.component_name.trim()) {
      setError('Select an operation and enter the component name.');
      return;
    }
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.addProductStructureStage(Number(selectedProductId), {
      operation_id: Number(stageForm.operation_id),
      component_name: stageForm.component_name.trim(),
      required_qty_per_unit: Number(stageForm.required_qty_per_unit) || 1,
      standard_time_override_minutes: stageForm.standard_time_override_minutes
        ? Number(stageForm.standard_time_override_minutes)
        : null,
      sequence_order: Number(stageForm.sequence_order) || stages.length + 1,
      predecessor_operation_id: stageForm.predecessor_operation_id ? Number(stageForm.predecessor_operation_id) : null,
      parallel_group: stageForm.parallel_group.trim() || null,
      is_mandatory: stageForm.is_mandatory,
      is_assembly_stage: stageForm.is_assembly_stage,
    } as any);
    if (!res.success) {
      setError(res.message || 'Failed to add product operation stage.');
      return;
    }
    setNotice('Product operation stage added and BOM revision logged.');
    setStageForm({
      operation_id: '',
      component_name: '',
      required_qty_per_unit: '1',
      standard_time_override_minutes: '',
      sequence_order: String(stages.length + 2),
      predecessor_operation_id: '',
      parallel_group: '',
      is_mandatory: true,
      is_assembly_stage: false,
    });
    await loadStructure(selectedProductId);
  };

  const handleDeleteStage = async (id: number) => {
    const confirmed = await confirm({
      title: 'Delete Stage?',
      message: 'Are you sure you want to remove this production stage?',
      secondaryMessage: 'This action cannot be undone.',
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;
    setError(null);
    const res = await api.operationsEngine.deleteProductStructureStage(id);
    if (!res.success) {
      setError(res.message || 'Failed to remove stage.');
      return;
    }
    await loadStructure(selectedProductId);
  };

  const computePreviewShiftMinutes = () => {
    const [sh, sm] = (shiftForm.start_time || '09:00').split(':').map(Number);
    const [eh, em] = (shiftForm.end_time || '18:00').split(':').map(Number);
    const startM = (sh || 0) * 60 + (sm || 0);
    const endM = (eh || 0) * 60 + (em || 0);
    const autoOvernight = endM <= startM || shiftForm.is_overnight;
    const gross = endM > startM && !shiftForm.is_overnight ? endM - startM : 1440 - startM + endM;
    const paidBreak =
      shiftForm.breaks.length > 0
        ? shiftForm.breaks.reduce((s, b) => s + (b.is_paid ? Math.max(0, Number(b.duration_minutes || 0)) : 0), 0)
        : 0;
    const unpaidBreak =
      shiftForm.breaks.length > 0
        ? shiftForm.breaks.reduce((s, b) => s + (b.is_paid ? 0 : Math.max(0, Number(b.duration_minutes || 0))), 0)
        : Math.max(0, Number(shiftForm.break_minutes || 0));
    const totalBreak = paidBreak + unpaidBreak;
    return {
      gross,
      paidBreak,
      unpaidBreak,
      totalBreak,
      paidWorking: Math.max(0, gross - unpaidBreak),
      net: Math.max(0, gross - totalBreak),
      autoOvernight,
    };
  };

  const resetShiftForm = () => {
    setEditingShift(null);
    setShowShiftAdvanced(false);
    setShiftForm({
      name: '',
      description: '',
      start_time: '09:00',
      end_time: '18:00',
      break_minutes: '60',
      is_overnight: false,
      working_days: [1, 2, 3, 4, 5, 6],
      effective_from: '',
      effective_to: '',
      breaks: [],
    });
  };

  const handleOpenEditShift = (s: any) => {
    const parsedBreaks: ShiftBreakDraft[] = Array.isArray(s.breaks)
      ? s.breaks.map((b: any) => ({
          name: b.name || 'Break',
          start_time: b.start_time || '',
          end_time: b.end_time || '',
          duration_minutes: String(b.duration_minutes ?? 0),
          is_paid: Boolean(b.is_paid),
        }))
      : [];
    setEditingShift(s);
    setShiftForm({
      name: s.name || '',
      description: s.description || '',
      start_time: String(s.start_time || '09:00').slice(0, 5),
      end_time: String(s.end_time || '18:00').slice(0, 5),
      break_minutes: String(s.break_minutes ?? 0),
      is_overnight: Boolean(s.is_overnight),
      working_days: Array.isArray(s.working_days) && s.working_days.length > 0 ? s.working_days.map(Number) : [1, 2, 3, 4, 5, 6],
      effective_from: s.effective_from ? String(s.effective_from).slice(0, 10) : '',
      effective_to: s.effective_to ? String(s.effective_to).slice(0, 10) : '',
      breaks: parsedBreaks,
    });
    setShowShiftAdvanced(parsedBreaks.length > 0 || Boolean(s.effective_from || s.effective_to));
    setShowShiftModal(true);
  };

  const handleCreateShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const preview = computePreviewShiftMinutes();
    if (shiftForm.working_days.length === 0) {
      setError('Select at least one working day for the shift.');
      return;
    }
    const cleanBreaks = shiftForm.breaks
      .filter((b) => Number(b.duration_minutes) > 0)
      .map((b) => ({
        name: b.name.trim() || 'Break',
        start_time: b.start_time || undefined,
        end_time: b.end_time || undefined,
        duration_minutes: Number(b.duration_minutes),
        is_paid: Boolean(b.is_paid),
      }));
    const payload = {
      name: shiftForm.name.trim(),
      description: shiftForm.description.trim(),
      start_time: shiftForm.start_time,
      end_time: shiftForm.end_time,
      gross_minutes: preview.gross,
      break_minutes: cleanBreaks.length > 0 ? preview.unpaidBreak : Number(shiftForm.break_minutes) || 0,
      is_overnight: preview.autoOvernight,
      breaks: cleanBreaks,
      working_days: shiftForm.working_days,
      effective_from: shiftForm.effective_from || null,
      effective_to: shiftForm.effective_to || null,
    };
    const res = editingShift
      ? await api.operationsEngine.updateShift(editingShift.id, payload)
      : await api.operationsEngine.createShift(payload);
    if (!res.success) {
      setError(res.message || 'Failed to save shift.');
      return;
    }
    setNotice(editingShift ? `Shift "${shiftForm.name}" updated.` : `Shift ${res.data?.shift_code || ''} saved.`);
    setShowShiftModal(false);
    resetShiftForm();
    await loadData();
    await onRefreshOptions();
  };

  const handleToggleShiftStatus = async (s: any) => {
    if (s.is_active !== false) {
      setConfirmShiftAction({
        title: `Disable Shift "${s.name}"?`,
        message: 'Disabling this shift prevents new assignments to it while preserving historical working-time records.',
        confirmText: 'Yes, Disable',
        type: 'warning',
        onConfirm: async () => {
          setError(null);
          const res = await api.operationsEngine.updateShift(s.id, { is_active: false });
          if (!res.success) {
            setError(res.message || 'Failed to update shift status.');
            return;
          }
          setNotice(`Shift "${s.name}" deactivated.`);
          await loadData();
          await onRefreshOptions();
        },
      });
      return;
    }
    setError(null);
    const res = await api.operationsEngine.updateShift(s.id, { is_active: true });
    if (!res.success) {
      setError(res.message || 'Failed to update shift status.');
      return;
    }
    setNotice(`Shift "${s.name}" activated.`);
    await loadData();
    await onRefreshOptions();
  };

  const handleOpenShiftEmployees = async (s: any) => {
    setEmpDrawerShift(s);
    setShiftEmployees([]);
    const res = await api.operationsEngine.listShiftEmployees(s.id);
    if (res.success && Array.isArray(res.data)) setShiftEmployees(res.data);
  };

  const handleAssignShiftEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empDrawerShift || !shiftEmpForm.employee_id) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.assignShiftEmployee(empDrawerShift.id, {
      employee_id: Number(shiftEmpForm.employee_id),
      effective_from: shiftEmpForm.effective_from || undefined,
      effective_to: shiftEmpForm.effective_to || null,
      notes: shiftEmpForm.notes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to assign employee to shift.');
      return;
    }
    setNotice('Employee assigned to shift schedule.');
    setShiftEmpForm({ ...shiftEmpForm, employee_id: '', notes: '' });
    await handleOpenShiftEmployees(empDrawerShift);
    await loadData();
  };

  const handleRemoveShiftEmployee = (assignmentId: number, empName?: string) => {
    if (!empDrawerShift) return;
    setConfirmShiftAction({
      title: 'End Employee Shift Schedule?',
      message: `End ${empName || 'this employee'}'s active schedule on "${empDrawerShift.name}"? Historical production and working-time calculations remain preserved.`,
      confirmText: 'End Schedule',
      type: 'warning',
      onConfirm: async () => {
        setError(null);
        const res = await api.operationsEngine.removeShiftEmployee(assignmentId);
        if (!res.success) {
          setError(res.message || 'Failed to end employee shift schedule.');
          return;
        }
        setNotice('Employee shift schedule ended.');
        await handleOpenShiftEmployees(empDrawerShift);
        await loadData();
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-6">
          {[
            { id: 'operations', label: 'Operation Master & Standards' },
            { id: 'shifts', label: 'Shifts & Working Time' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSubView(tab.id as any)}
              className={`pb-2 text-sm font-semibold border-b-2 transition-colors ${
                subView === tab.id
                  ? 'border-[#0084CC] text-slate-900 dark:text-slate-100'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <button
          onClick={loadData}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-200 px-3 py-1.5 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 text-sm rounded-md">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 p-3 border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-sm rounded-md">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {subView === 'operations' && (
        <div className="space-y-6">
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Operations</div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {opSummary.total_operations}
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300">
                <Layers className="w-5 h-5" />
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Active Operations</div>
                <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {opSummary.active_operations}
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Activity className="w-5 h-5" />
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Inactive Operations</div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                  {opSummary.inactive_operations}
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
                <PauseCircle className="w-5 h-5" />
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Departments with Operations</div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#0084CC] dark:text-sky-400 tabular-nums">
                  {opSummary.departments_with_operations}
                </div>
              </div>
              <div className="w-10 h-10 rounded-lg bg-sky-50 dark:bg-sky-950/50 flex items-center justify-center text-[#0084CC] dark:text-sky-400">
                <Building2 className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Search, Filter, Sort & Prominent Add Operation Action */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={opSearch}
                  onChange={(e) => setOpSearch(e.target.value)}
                  placeholder="Search by Operation Code or Name..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <select
                aria-label="Filter by Department"
                value={opDepartmentFilter}
                onChange={(e) => setOpDepartmentFilter(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Departments</option>
                {options.departments.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by Status"
                value={opStatusFilter}
                onChange={(e) => setOpStatusFilter(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
              <select
                aria-label="Sort Operations"
                value={opSort}
                onChange={(e) => setOpSort(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              >
                <option value="name_asc">Sort: Name (A–Z)</option>
                <option value="name_desc">Sort: Name (Z–A)</option>
                <option value="code_asc">Sort: Code (A–Z)</option>
                <option value="effective_desc">Sort: Effective Date</option>
              </select>
            </div>
            {canCreate && (
              <button
                type="button"
                onClick={openAddOpModal}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-lg shadow-sm transition-colors"
              >
                <Plus className="w-4 h-4" />
                Add Operation
              </button>
            )}
          </div>

          {/* Operations Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Operations Directory</h3>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {operations.length} {operations.length === 1 ? 'operation' : 'operations'}
              </span>
            </div>
            {operations.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {opSearch || opDepartmentFilter !== 'all' || opStatusFilter !== 'all'
                    ? 'No operations match your current search or filters.'
                    : 'No operations have been added yet.'}
                </p>
                {canCreate && !opSearch && opDepartmentFilter === 'all' && opStatusFilter === 'all' && (
                  <button
                    type="button"
                    onClick={openAddOpModal}
                    className="inline-flex items-center gap-1.5 mt-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-lg"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Operation
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                      <th className="py-3 px-4">Operation Code</th>
                      <th className="py-3 px-4">Operation Name</th>
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Standard Time</th>
                      <th className="py-3 px-4">Effective From</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {operations.map((op) => {
                      const formattedTime = formatStandardTimeDisplay(op);
                      const isActive = op.status !== 'inactive';
                      return (
                        <tr key={op.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                          <td className="py-3 px-4 font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                            {op.operation_code}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">{op.name}</div>
                            {op.description && (
                              <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 max-w-xs">
                                {op.description}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                            {op.department_label || op.department_name || '—'}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {formattedTime.primary}
                            </div>
                            <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              {formattedTime.secondary}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                            {formatReadableDate(op.effective_from || op.created_at)}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold ${
                                isActive
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                              }`}
                            >
                              {isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => handleOpenViewOp(op)}
                                title="View Operation Details"
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-md"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                View
                              </button>
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditOp(op)}
                                  title="Edit Operation"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[#0084CC] border border-slate-200 dark:border-slate-700 rounded-md"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                              )}
                              {(canViewStandardHistory || canManageStandards) && (
                                <button
                                  type="button"
                                  onClick={() => openStandardHistory(op)}
                                  title="Standard Time History"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-md"
                                >
                                  <History className="w-3.5 h-3.5" />
                                  History
                                </button>
                              )}
                              {canToggleStatus && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestToggleStatus(op)}
                                  title={isActive ? 'Deactivate Operation' : 'Activate Operation'}
                                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold border rounded-md ${
                                    isActive
                                      ? 'text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                      : 'text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                  }`}
                                >
                                  {isActive ? <ToggleRight className="w-3.5 h-3.5" /> : <ToggleLeft className="w-3.5 h-3.5" />}
                                  {isActive ? 'Deactivate' : 'Activate'}
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestDeleteOp(op)}
                                  title="Delete Operation"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-md"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Standard Time History & Revision Panel */}
          {selectedOpForStd && (canViewStandardHistory || canManageStandards) && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Standard Time History — {selectedOpForStd.name} ({selectedOpForStd.operation_code})
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Every approved change is saved with its effective date. Previous standard times and historical performance records are never overwritten.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOpForStd(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-md"
                >
                  <X className="w-3.5 h-3.5" />
                  Close
                </button>
              </div>

              {canManageStandards && (
                <form
                  onSubmit={handleUpdateStandardTime}
                  noValidate
                  className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-950/60 p-4 rounded-lg border border-slate-200 dark:border-slate-800"
                >
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      New Standard Time *
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.0001"
                      value={stdUpdateForm.standard_time_value}
                      onChange={(e) => {
                        setStdUpdateForm({ ...stdUpdateForm, standard_time_value: e.target.value });
                        if (stdFieldErrors.standard_time_value) {
                          setStdFieldErrors({ ...stdFieldErrors, standard_time_value: '' });
                        }
                      }}
                      className={`w-full px-3 py-2 text-sm font-mono border rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 ${
                        stdFieldErrors.standard_time_value ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                      }`}
                    />
                    {stdFieldErrors.standard_time_value && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{stdFieldErrors.standard_time_value}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Time Unit *
                    </label>
                    <select
                      value={stdUpdateForm.time_unit}
                      onChange={(e) =>
                        setStdUpdateForm({ ...stdUpdateForm, time_unit: e.target.value as OperationTimeUnit })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="Minutes">Minutes</option>
                      <option value="Seconds">Seconds</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Effective From *
                    </label>
                    <input
                      type="date"
                      value={stdUpdateForm.effective_from}
                      onChange={(e) => {
                        setStdUpdateForm({ ...stdUpdateForm, effective_from: e.target.value });
                        if (stdFieldErrors.effective_from) {
                          setStdFieldErrors({ ...stdFieldErrors, effective_from: '' });
                        }
                      }}
                      className={`w-full px-3 py-2 text-sm font-mono border rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 ${
                        stdFieldErrors.effective_from ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                      }`}
                    />
                    {stdFieldErrors.effective_from && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{stdFieldErrors.effective_from}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Reason (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="Method or complexity update"
                      value={stdUpdateForm.change_reason}
                      onChange={(e) => setStdUpdateForm({ ...stdUpdateForm, change_reason: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-4 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                      {Number(stdUpdateForm.standard_time_value) > 0
                        ? `Equivalent: ${formatStandardTimeDisplay({
                            standard_time_value: stdUpdateForm.standard_time_value,
                            time_unit: stdUpdateForm.time_unit,
                          }).combined}`
                        : 'Enter a positive decimal or whole number.'}
                    </span>
                    <button
                      type="submit"
                      disabled={savingStd}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] disabled:opacity-50 rounded-md"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {savingStd ? 'Saving...' : 'Save Approved Standard Time'}
                    </button>
                  </div>
                </form>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase">
                      <th className="py-2.5 pr-3">Version</th>
                      <th className="py-2.5 pr-3">Standard Time</th>
                      <th className="py-2.5 pr-3">Effective From</th>
                      <th className="py-2.5 pr-3">Effective To</th>
                      <th className="py-2.5 pr-3">Changed By</th>
                      <th className="py-2.5 pr-3">Changed On</th>
                      <th className="py-2.5 pr-3">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {stdHistory.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-500 dark:text-slate-400">
                          No standard time history entries recorded yet.
                        </td>
                      </tr>
                    ) : (
                      stdHistory.map((h) => {
                        const fmt = formatStandardTimeDisplay(h);
                        return (
                          <tr key={h.id}>
                            <td className="py-2.5 pr-3 font-mono font-semibold text-slate-800 dark:text-slate-200">
                              v{h.version_number}
                            </td>
                            <td className="py-2.5 pr-3 font-mono">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">{fmt.primary}</span>
                              <span className="ml-1.5 text-slate-500 dark:text-slate-400">({fmt.secondary})</span>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-700 dark:text-slate-300">
                              {formatReadableDate(h.effective_from)}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-500 dark:text-slate-400">
                              {h.effective_to ? formatReadableDate(h.effective_to) : 'Current'}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-700 dark:text-slate-300">
                              {h.changed_by || h.approved_by || '—'}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-500 dark:text-slate-400">
                              {formatReadableDateTime(h.created_at)}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">{h.change_reason || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Add / Edit Operation 3-Section Modal */}
          {showOpModal && (
            <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
              <form
                onSubmit={handleSaveOperation}
                noValidate
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-2xl"
              >
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                      {editingOp ? `Edit Operation — ${editingOp.operation_code}` : 'Add Operation'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {editingOp
                        ? 'Update operation information or publish a new effective-dated standard time.'
                        : 'Define an operation and its approved completion time.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowOpModal(false);
                      setEditingOp(null);
                      setOpFieldErrors({});
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-6 space-y-6">
                  {/* Section 1 – Operation Information */}
                  <div className="space-y-4">
                    <div className="border-b border-slate-100 dark:border-slate-800 pb-2">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Section 1 – Operation Information
                      </h4>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Operation Code *
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Unique code used to identify the operation (for example, A, B, or OP-101).
                        </p>
                        <input
                          type="text"
                          value={opForm.operation_code}
                          onChange={(e) => {
                            setOpForm({ ...opForm, operation_code: e.target.value });
                            if (opFieldErrors.operation_code) setOpFieldErrors({ ...opFieldErrors, operation_code: '' });
                          }}
                          placeholder="e.g., A"
                          className={`w-full px-3 py-2 text-sm font-mono border rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 ${
                            opFieldErrors.operation_code ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                          }`}
                        />
                        {opFieldErrors.operation_code && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{opFieldErrors.operation_code}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Operation Name *
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Clear name describing the production task.
                        </p>
                        <input
                          type="text"
                          value={opForm.name}
                          onChange={(e) => {
                            setOpForm({ ...opForm, name: e.target.value });
                            if (opFieldErrors.name) setOpFieldErrors({ ...opFieldErrors, name: '' });
                          }}
                          placeholder="e.g., Work A"
                          className={`w-full px-3 py-2 text-sm border rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 ${
                            opFieldErrors.name ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                          }`}
                        />
                        {opFieldErrors.name && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{opFieldErrors.name}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Department *
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Select an active department responsible for this operation.
                        </p>
                        <select
                          value={opForm.department_id}
                          onChange={(e) => {
                            setOpForm({ ...opForm, department_id: e.target.value });
                            if (opFieldErrors.department_id) setOpFieldErrors({ ...opFieldErrors, department_id: '' });
                          }}
                          className={`w-full px-3 py-2 text-sm border rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 ${
                            opFieldErrors.department_id ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          <option value="">Select department...</option>
                          {options.departments.map((d) => (
                            <option key={d.id} value={String(d.id)}>
                              {d.name} ({d.code})
                            </option>
                          ))}
                        </select>
                        {opFieldErrors.department_id && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{opFieldErrors.department_id}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Status *
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Only active operations can be used for new work assignments.
                        </p>
                        <select
                          disabled={Boolean(editingOp && !canToggleStatus)}
                          value={opForm.status}
                          onChange={(e) =>
                            setOpForm({ ...opForm, status: e.target.value === 'inactive' ? 'inactive' : 'active' })
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                        >
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                        </select>
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Description (Optional)
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Optional notes about work instructions or quality expectations.
                        </p>
                        <textarea
                          rows={2}
                          value={opForm.description}
                          onChange={(e) => setOpForm({ ...opForm, description: e.target.value })}
                          placeholder="Optional work details..."
                          className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Section 2 – Standard Time */}
                  <div className="space-y-4">
                    <div className="border-b border-slate-100 dark:border-slate-800 pb-2 flex items-center justify-between">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Section 2 – Standard Time
                      </h4>
                      {editingOp && !canManageStandards && (
                        <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          Standard time updates require administrator approval permission
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Standard Time *
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Supports decimals like 1.5 or 2.25.
                        </p>
                        <input
                          type="number"
                          step="any"
                          min="0.0001"
                          disabled={Boolean(editingOp && !canManageStandards)}
                          value={opForm.standard_time_value}
                          onChange={(e) => {
                            setOpForm({ ...opForm, standard_time_value: e.target.value });
                            if (opFieldErrors.standard_time_value) {
                              setOpFieldErrors({ ...opFieldErrors, standard_time_value: '' });
                            }
                          }}
                          placeholder={opForm.time_unit === 'Seconds' ? 'e.g., 90' : 'e.g., 1.5'}
                          className={`w-full px-3 py-2 text-sm font-mono border rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 disabled:opacity-60 ${
                            opFieldErrors.standard_time_value ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                          }`}
                        />
                        {opFieldErrors.standard_time_value && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{opFieldErrors.standard_time_value}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Time Unit *
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Choose Minutes or Seconds.
                        </p>
                        <select
                          disabled={Boolean(editingOp && !canManageStandards)}
                          value={opForm.time_unit}
                          onChange={(e) =>
                            setOpForm({ ...opForm, time_unit: e.target.value as OperationTimeUnit })
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                        >
                          <option value="Minutes">Minutes</option>
                          <option value="Seconds">Seconds</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Effective From *
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          Date this approved time takes effect.
                        </p>
                        <input
                          type="date"
                          disabled={Boolean(editingOp && !canManageStandards)}
                          value={opForm.effective_from}
                          onChange={(e) => {
                            setOpForm({ ...opForm, effective_from: e.target.value });
                            if (opFieldErrors.effective_from) {
                              setOpFieldErrors({ ...opFieldErrors, effective_from: '' });
                            }
                          }}
                          className={`w-full px-3 py-2 text-sm font-mono border rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 disabled:opacity-60 ${
                            opFieldErrors.effective_from ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                          }`}
                        />
                        {opFieldErrors.effective_from && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{opFieldErrors.effective_from}</p>
                        )}
                      </div>
                      {editingOp && canManageStandards && (
                        <div className="md:col-span-3">
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Change Reason (When revising standard time)
                          </label>
                          <input
                            type="text"
                            value={opForm.change_reason}
                            onChange={(e) => setOpForm({ ...opForm, change_reason: e.target.value })}
                            placeholder="Optional note explaining why the standard time changed"
                            className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Section 3 – Review & Save */}
                  <div className="space-y-3">
                    <div className="border-b border-slate-100 dark:border-slate-800 pb-2">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Section 3 – Review &amp; Save
                      </h4>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Operation</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {opForm.operation_code ? `${opForm.operation_code} — ` : ''}
                          {opForm.name || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Department</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {options.departments.find((d) => String(d.id) === String(opForm.department_id))?.name || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Converted Time</div>
                        <div className="font-mono font-semibold text-[#0084CC] dark:text-sky-400 mt-0.5">
                          {Number(opForm.standard_time_value) > 0
                            ? formatStandardTimeDisplay({
                                standard_time_value: opForm.standard_time_value,
                                standard_time_seconds: convertStandardTimeToSeconds(
                                  opForm.standard_time_value,
                                  opForm.time_unit
                                ),
                                standard_time_minutes: convertStandardTimeToMinutes(
                                  opForm.standard_time_value,
                                  opForm.time_unit
                                ),
                                time_unit: opForm.time_unit,
                              }).combined
                            : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Effective From</div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {opForm.effective_from ? formatReadableDate(opForm.effective_from) : '—'}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5 bg-slate-50/70 dark:bg-slate-950/40 rounded-b-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setShowOpModal(false);
                      setEditingOp(null);
                      setOpFieldErrors({});
                    }}
                    className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingOp}
                    className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] disabled:opacity-50 rounded-lg"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {savingOp ? 'Saving...' : editingOp ? 'Save Changes' : 'Save Operation'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Operation Details Modal */}
          {viewingOp && (
            <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl">
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                      {viewingOp.name}
                    </h3>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      Operation ID #{viewingOp.id} · Code {viewingOp.operation_code}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewingOp(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="p-6 grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Operation Code</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {viewingOp.operation_code}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Status</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 capitalize">
                      {viewingOp.status || 'active'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Department</div>
                    <div className="text-slate-800 dark:text-slate-200 mt-0.5">
                      {viewingOp.department_label || viewingOp.department_name || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Effective From</div>
                    <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                      {formatReadableDate(viewingOp.effective_from || viewingOp.created_at)}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Approved Standard Time</div>
                    <div className="font-mono font-semibold text-[#0084CC] dark:text-sky-400 mt-0.5">
                      {formatStandardTimeDisplay(viewingOp).combined}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Description</div>
                    <div className="text-slate-700 dark:text-slate-300 mt-0.5">
                      {viewingOp.description || 'No description provided.'}
                    </div>
                  </div>
                  <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Created Date</div>
                    <div className="text-xs font-mono text-slate-700 dark:text-slate-300 mt-0.5">
                      {formatReadableDateTime(viewingOp.created_at)}
                    </div>
                  </div>
                  <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Created By</div>
                    <div className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                      {viewingOp.created_by || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Updated Date</div>
                    <div className="text-xs font-mono text-slate-700 dark:text-slate-300 mt-0.5">
                      {formatReadableDateTime(viewingOp.updated_at)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Updated By</div>
                    <div className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                      {viewingOp.updated_by || '—'}
                    </div>
                  </div>
                </div>
                <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/70 dark:bg-slate-950/40">
                  {(canViewStandardHistory || canManageStandards) && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = viewingOp;
                        setViewingOp(null);
                        openStandardHistory(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0084CC] dark:text-sky-400 border border-sky-200 dark:border-sky-800 rounded-lg hover:bg-sky-50 dark:hover:bg-sky-950/40"
                    >
                      <History className="w-3.5 h-3.5" />
                      Standard Time History
                    </button>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = viewingOp;
                        setViewingOp(null);
                        handleStartEditOp(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-lg"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit Operation
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewingOp(null)}
                    className="px-3.5 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Centered Deactivate / Activate / Delete Confirmation Dialog */}
          <ConfirmationDialog
            isOpen={Boolean(confirmOpAction)}
            title={confirmOpAction?.title || ''}
            message={confirmOpAction?.message || ''}
            secondaryMessage={confirmOpAction?.secondaryMessage}
            confirmLabel={confirmOpAction?.confirmLabel || 'Confirm'}
            cancelLabel="Cancel"
            isDestructive={Boolean(confirmOpAction?.isDestructive)}
            onClose={() => setConfirmOpAction(null)}
            onConfirm={() => {
              const fn = confirmOpAction?.onConfirm;
              setConfirmOpAction(null);
              if (fn) void fn();
            }}
          />
        </div>
      )}

      {subView === 'structure' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
          <div className="min-w-[280px] max-w-md">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Select Toy / Product</label>
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="">Choose a registered product...</option>
              {options.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.product_name || p.name}
                </option>
              ))}
            </select>
          </div>

          {selectedProductId && canManage && (
            <form onSubmit={handleAddStage} className="grid grid-cols-1 md:grid-cols-6 gap-3 bg-slate-50 dark:bg-slate-950/60 p-4 rounded-md border border-slate-200 dark:border-slate-800 text-xs">
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Operation *</label>
                <select
                  required
                  value={stageForm.operation_id}
                  onChange={(e) => setStageForm({ ...stageForm, operation_id: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Select operation...</option>
                  {operations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.operation_code} — {o.name} ({Number(o.standard_time_minutes).toFixed(2)}m)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Component Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Hands"
                  value={stageForm.component_name}
                  onChange={(e) => setStageForm({ ...stageForm, component_name: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Qty / Finished Toy *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={stageForm.required_qty_per_unit}
                  onChange={(e) => setStageForm({ ...stageForm, required_qty_per_unit: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Override Std (min)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="Default"
                  value={stageForm.standard_time_override_minutes}
                  onChange={(e) => setStageForm({ ...stageForm, standard_time_override_minutes: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex flex-col justify-end">
                <button
                  type="submit"
                  className="px-3 py-2 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                >
                  Add Requirement
                </button>
              </div>
              <div className="md:col-span-3">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Predecessor Operation (Optional)</label>
                <select
                  value={stageForm.predecessor_operation_id}
                  onChange={(e) => setStageForm({ ...stageForm, predecessor_operation_id: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">None (Root / Independent Stage)</option>
                  {operations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.operation_code} — {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Parallel Branching Group (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g., BRANCH-A (runs concurrently)"
                  value={stageForm.parallel_group}
                  onChange={(e) => setStageForm({ ...stageForm, parallel_group: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="md:col-span-6 flex flex-wrap items-center justify-between gap-4 text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-5">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={stageForm.is_mandatory}
                      onChange={(e) => setStageForm({ ...stageForm, is_mandatory: e.target.checked })}
                    />
                    Mandatory for Assembly
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={stageForm.is_assembly_stage}
                      onChange={(e) => setStageForm({ ...stageForm, is_assembly_stage: e.target.checked })}
                    />
                    Assembly Stage (not a component part)
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBomHistory((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                >
                  <History className="w-3.5 h-3.5" />
                  {showBomHistory ? 'Hide' : 'Show'} BOM Revision History ({bomHistory.length})
                </button>
              </div>
            </form>
          )}

          {showBomHistory && selectedProductId && (
            <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2 text-xs">
              <h4 className="font-bold text-slate-900 dark:text-slate-100">BOM Revision History</h4>
              {bomHistory.length === 0 ? (
                <p className="text-slate-500">No BOM revisions recorded for this product yet.</p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {bomHistory.map((h: any) => (
                    <div key={h.id} className="flex items-center justify-between border-b border-slate-200/70 dark:border-slate-800 pb-1">
                      <div>
                        <span className="font-mono font-bold text-[#0084CC] mr-2">v{h.revision_number}</span>
                        <span className="font-semibold uppercase mr-2">{h.action}</span>
                        <span className="text-slate-600 dark:text-slate-300">{h.change_reason || 'BOM updated'}</span>
                      </div>
                      <span className="text-slate-500 font-mono">{h.changed_by} • {h.created_at ? new Date(h.created_at).toLocaleString() : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!selectedProductId ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Select a product above to view or configure its component requirements per finished toy.
            </div>
          ) : stages.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No operation stages configured for this product yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                  <th className="py-2.5 px-4">Seq</th>
                  <th className="py-2.5 px-4">Operation</th>
                  <th className="py-2.5 px-4">Component</th>
                  <th className="py-2.5 px-4 text-right">Qty / Toy</th>
                  <th className="py-2.5 px-4 text-right">Effective Std</th>
                  <th className="py-2.5 px-4">Role</th>
                  {canManage && <th className="py-2.5 px-4 text-right">Remove</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {stages.map((st) => (
                  <tr key={st.id}>
                    <td className="py-2.5 px-4 font-mono text-xs">{st.sequence_order}</td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                      {st.operation_code} — {st.operation_name}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{st.component_name}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{st.required_qty_per_unit}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {Number(st.effective_standard_time_minutes || 0).toFixed(2)} min
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {st.is_assembly_stage ? 'Assembly Stage' : st.is_mandatory ? 'Mandatory Component' : 'Optional'}
                    </td>
                    {canManage && (
                      <td className="py-2.5 px-4 text-right">
                        <button onClick={() => handleDeleteStage(st.id)} className="text-slate-400 hover:text-rose-600">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subView === 'shifts' && (
        <div className="space-y-4">
          {/* Compact Working Time Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Active Shifts</div>
              <div className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {wtSummary?.active_shifts_count ?? shifts.filter((s) => s.is_active !== false).length}
                <span className="text-xs font-normal text-slate-400 ml-1">/ {shifts.length}</span>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Employees Assigned</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0084CC] dark:text-sky-400 tabular-nums">
                {wtSummary?.employees_assigned_to_shifts ?? 0}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Active / Today Downtime</div>
              <div className="mt-1 font-mono text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                {wtSummary?.active_downtime_count ?? 0}
                <span className="text-xs font-normal text-slate-400 ml-1">({wtSummary?.today_downtime_minutes ?? 0}m)</span>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Open HW Exceptions</div>
              <div className="mt-1 font-mono text-xl font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                {wtSummary?.open_exceptions_count ?? 0}
              </div>
            </div>
          </div>

          {/* Sub-workspace Toggle: Shifts & Schedules vs Overtime Management */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShiftsTab('schedules')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors ${
                  shiftsTab === 'schedules'
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Shifts &amp; Working Schedules
              </button>
              <button
                type="button"
                onClick={() => setShiftsTab('overtime')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors ${
                  shiftsTab === 'overtime'
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                Overtime Management
                {(wtSummary?.overtime_pending_count ?? 0) > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 text-[10px] font-mono rounded bg-amber-500/20 text-amber-700 dark:text-amber-300">
                    {wtSummary.overtime_pending_count}
                  </span>
                )}
              </button>
            </div>
            {shiftsTab === 'schedules' && canManageShifts && (
              <button
                type="button"
                onClick={() => {
                  resetShiftForm();
                  setShowShiftModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-md"
              >
                <Plus className="w-3.5 h-3.5" />
                New Shift
              </button>
            )}
          </div>

          {shiftsTab === 'overtime' ? (
            <OvertimeSection
              options={{
                departments: options.departments || [],
                employees: options.employees || [],
                operations: options.operations || [],
                products: options.products || [],
                work_orders: options.work_orders || [],
                shifts,
              }}
              canManageOvertime={canManageOvertime}
              canRequestOvertime={canRequestOvertime}
              canApproveOvertime={canApproveOvertime}
              canExport={canExport}
            />
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configured Manufacturing Shifts</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Overnight windows, working days, and multiple paid/unpaid breaks dynamically drive productive minutes.
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{shifts.length} shifts</span>
              </div>
              {shifts.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No shifts configured yet. Click &ldquo;New Shift&rdquo; to create your first working schedule.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                        <th className="py-2.5 px-4">Code / Shift</th>
                        <th className="py-2.5 px-4">Window</th>
                        <th className="py-2.5 px-4">Working Days</th>
                        <th className="py-2.5 px-4 text-right">Productive</th>
                        <th className="py-2.5 px-4 text-right">Unpaid Break</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {shifts.map((s) => {
                        const days: number[] = Array.isArray(s.working_days) ? s.working_days.map(Number) : [1, 2, 3, 4, 5, 6];
                        const dayText = WEEKDAY_OPTIONS.filter((w) => days.includes(w.day))
                          .map((w) => w.label)
                          .join(', ');
                        const breakCount = Array.isArray(s.breaks) ? s.breaks.length : 0;
                        return (
                          <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{s.shift_code}</span>
                                <span>{s.name}</span>
                                {s.is_overnight && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 rounded">
                                    <Moon className="w-2.5 h-2.5" />
                                    Overnight
                                  </span>
                                )}
                              </div>
                              {s.description && <div className="text-xs text-slate-500 dark:text-slate-400">{s.description}</div>}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                              {String(s.start_time || '').slice(0, 5)} – {String(s.end_time || '').slice(0, 5)}
                              <div className="text-[11px] text-slate-400">Gross {s.gross_minutes}m</div>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                              <div>{dayText || 'None'}</div>
                              {(s.effective_from || s.effective_to) && (
                                <div className="text-[11px] font-mono text-slate-400">
                                  {s.effective_from ? String(s.effective_from).slice(0, 10) : 'Start'} →{' '}
                                  {s.effective_to ? String(s.effective_to).slice(0, 10) : 'Ongoing'}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {s.available_productive_minutes} min
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {s.break_minutes} min
                              {breakCount > 0 && <div className="text-[10px] text-slate-400">{breakCount} break(s)</div>}
                            </td>
                            <td className="py-3 px-4 text-xs font-semibold">
                              <span className={s.is_active !== false ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                                {s.is_active !== false ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap space-x-2.5">
                              <button
                                type="button"
                                onClick={() => handleOpenShiftEmployees(s)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                              >
                                <Users className="w-3.5 h-3.5" />
                                Employees
                              </button>
                              {canManageShifts && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditShift(s)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0084CC]"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleShiftStatus(s)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-amber-600"
                                  >
                                    {s.is_active !== false ? (
                                      <ToggleRight className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <ToggleLeft className="w-3.5 h-3.5 text-slate-400" />
                                    )}
                                    {s.is_active !== false ? 'Deactivate' : 'Activate'}
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Create / Edit Shift Modal */}
          {showShiftModal && (
            <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
              <form
                onSubmit={handleCreateShift}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-5 space-y-3.5 shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {editingShift ? `Edit Shift (${editingShift.shift_code})` : 'Create Shift Schedule'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Available Productive Time: <span className="font-mono font-bold text-[#0084CC]">{computePreviewShiftMinutes().net} min</span>{' '}
                      (Gross {computePreviewShiftMinutes().gross}m − Breaks {computePreviewShiftMinutes().totalBreak}m · Paid Working{' '}
                      {computePreviewShiftMinutes().paidWorking}m
                      {computePreviewShiftMinutes().autoOvernight ? ' · Overnight' : ''})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowShiftModal(false);
                      resetShiftForm();
                    }}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Shift Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g., Day Shift A or Night Shift B"
                      value={shiftForm.name}
                      onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Start Time *</label>
                    <input
                      type="time"
                      required
                      value={shiftForm.start_time}
                      onChange={(e) => setShiftForm({ ...shiftForm, start_time: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">End Time *</label>
                    <input
                      type="time"
                      required
                      value={shiftForm.end_time}
                      onChange={(e) => setShiftForm({ ...shiftForm, end_time: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Total Unpaid Break (min)</label>
                    <input
                      type="number"
                      min={0}
                      disabled={shiftForm.breaks.length > 0}
                      value={shiftForm.breaks.length > 0 ? String(computePreviewShiftMinutes().unpaidBreak) : shiftForm.break_minutes}
                      onChange={(e) => setShiftForm({ ...shiftForm, break_minutes: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={shiftForm.is_overnight || computePreviewShiftMinutes().autoOvernight}
                        onChange={(e) => setShiftForm({ ...shiftForm, is_overnight: e.target.checked })}
                      />
                      Overnight shift (crosses midnight)
                    </label>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Working Days *</label>
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAY_OPTIONS.map((w) => {
                        const active = shiftForm.working_days.includes(w.day);
                        return (
                          <button
                            key={w.day}
                            type="button"
                            onClick={() =>
                              setShiftForm({
                                ...shiftForm,
                                working_days: active
                                  ? shiftForm.working_days.filter((d) => d !== w.day)
                                  : [...shiftForm.working_days, w.day],
                              })
                            }
                            className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors ${
                              active
                                ? 'bg-[#0084CC] text-white border-[#0084CC]'
                                : 'bg-white dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {w.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Collapsible Advanced Section: Description, Breaks, Effective Dates */}
                <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowShiftAdvanced((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                  >
                    {showShiftAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    {showShiftAdvanced ? 'Hide' : 'Configure'} Multiple Breaks, Description &amp; Effective Dates
                  </button>
                  {showShiftAdvanced && (
                    <div className="mt-3 space-y-3 text-xs">
                      <input
                        type="text"
                        placeholder="Shift description / notes (optional)"
                        value={shiftForm.description}
                        onChange={(e) => setShiftForm({ ...shiftForm, description: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Effective From</label>
                          <input
                            type="date"
                            value={shiftForm.effective_from}
                            onChange={(e) => setShiftForm({ ...shiftForm, effective_from: e.target.value })}
                            className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Effective To</label>
                          <input
                            type="date"
                            value={shiftForm.effective_to}
                            onChange={(e) => setShiftForm({ ...shiftForm, effective_to: e.target.value })}
                            className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">Paid &amp; Unpaid Break Rules</span>
                          <button
                            type="button"
                            onClick={() =>
                              setShiftForm({
                                ...shiftForm,
                                breaks: [
                                  ...shiftForm.breaks,
                                  { name: 'Lunch Break', start_time: '13:00', end_time: '13:45', duration_minutes: '45', is_paid: false },
                                ],
                              })
                            }
                            className="inline-flex items-center gap-1 text-[#0084CC] dark:text-sky-400 font-semibold hover:underline"
                          >
                            <Plus className="w-3 h-3" />
                            Add Break
                          </button>
                        </div>
                        {shiftForm.breaks.map((b, idx) => (
                          <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                            <input
                              type="text"
                              placeholder="Break name"
                              value={b.name}
                              onChange={(e) => {
                                const next = [...shiftForm.breaks];
                                next[idx] = { ...b, name: e.target.value };
                                setShiftForm({ ...shiftForm, breaks: next });
                              }}
                              className="col-span-5 px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                            />
                            <input
                              type="number"
                              min={1}
                              placeholder="Mins"
                              value={b.duration_minutes}
                              onChange={(e) => {
                                const next = [...shiftForm.breaks];
                                next[idx] = { ...b, duration_minutes: e.target.value };
                                setShiftForm({ ...shiftForm, breaks: next });
                              }}
                              className="col-span-3 px-2 py-1 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                            />
                            <label className="col-span-3 flex items-center gap-1 text-slate-700 dark:text-slate-300">
                              <input
                                type="checkbox"
                                checked={b.is_paid}
                                onChange={(e) => {
                                  const next = [...shiftForm.breaks];
                                  next[idx] = { ...b, is_paid: e.target.checked };
                                  setShiftForm({ ...shiftForm, breaks: next });
                                }}
                              />
                              Paid
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setShiftForm({ ...shiftForm, breaks: shiftForm.breaks.filter((_, i) => i !== idx) })
                              }
                              className="col-span-1 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setShowShiftModal(false);
                      resetShiftForm();
                    }}
                    className="px-3.5 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {editingShift ? 'Update Shift' : 'Save Shift'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Shift Employee Assignments Side Drawer */}
          {empDrawerShift && (
            <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
              <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-md h-full p-5 overflow-y-auto space-y-4 shadow-xl text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Shift Roster — {empDrawerShift.name}</h3>
                    <p className="font-mono text-slate-500">
                      {empDrawerShift.shift_code} · {String(empDrawerShift.start_time || '').slice(0, 5)}–{String(empDrawerShift.end_time || '').slice(0, 5)}
                    </p>
                  </div>
                  <button type="button" onClick={() => setEmpDrawerShift(null)} className="text-slate-400 hover:text-slate-700">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {canManageShifts && (
                  <form onSubmit={handleAssignShiftEmployee} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">Assign Employee to Shift</div>
                    <SearchableSelect
                      options={(options.employees || []).map((emp) => ({
                        value: emp.id,
                        label: `${emp.emp_id} — ${emp.first_name} ${emp.last_name}`,
                        sublabel: emp.department || emp.hardware_id || '',
                      }))}
                      value={shiftEmpForm.employee_id ? Number(shiftEmpForm.employee_id) : ''}
                      onChange={(val) => setShiftEmpForm({ ...shiftEmpForm, employee_id: val ? String(val) : '' })}
                      placeholder="Search & select active employee..."
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">Effective From</label>
                        <input
                          type="date"
                          value={shiftEmpForm.effective_from}
                          onChange={(e) => setShiftEmpForm({ ...shiftEmpForm, effective_from: e.target.value })}
                          className="w-full px-2 py-1 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">Effective To (Opt)</label>
                        <input
                          type="date"
                          value={shiftEmpForm.effective_to}
                          onChange={(e) => setShiftEmpForm({ ...shiftEmpForm, effective_to: e.target.value })}
                          className="w-full px-2 py-1 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                    <button type="submit" className="w-full py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                      Assign to Shift
                    </button>
                  </form>
                )}

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {shiftEmployees.length === 0 ? (
                    <p className="py-6 text-center text-slate-500">No employees assigned to this shift yet.</p>
                  ) : (
                    shiftEmployees.map((se) => (
                      <div key={se.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {se.first_name} {se.last_name}{' '}
                            <span className="font-mono text-slate-500 font-normal">({se.emp_id})</span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {String(se.effective_from || '').slice(0, 10)} → {se.effective_to ? String(se.effective_to).slice(0, 10) : 'Ongoing'} ·{' '}
                            <span className={se.is_active ? 'text-emerald-600' : 'text-slate-400'}>{se.is_active ? 'Active' : 'Ended'}</span>
                          </div>
                        </div>
                        {canManageShifts && se.is_active && (
                          <button
                            type="button"
                            onClick={() => handleRemoveShiftEmployee(se.id, `${se.first_name} ${se.last_name}`)}
                            className="text-rose-600 dark:text-rose-400 font-semibold hover:underline"
                          >
                            End
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          <ConfirmationDialog
            isOpen={Boolean(confirmShiftAction)}
            title={confirmShiftAction?.title || ''}
            message={confirmShiftAction?.message || ''}
            confirmLabel={confirmShiftAction?.confirmText || 'Confirm'}
            isDestructive={confirmShiftAction?.type === 'danger'}
            onClose={() => setConfirmShiftAction(null)}
            onConfirm={() => {
              const fn = confirmShiftAction?.onConfirm;
              setConfirmShiftAction(null);
              if (fn) void fn();
            }}
          />
        </div>
      )}
    </div>
  );
};
