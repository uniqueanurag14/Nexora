import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { OvertimeSection } from './OvertimeSection';
import { SearchableSelect } from '../SearchableSelect';
import { ConfirmationDialog } from '../ConfirmationDialog';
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
  canManageShifts?: boolean;
  canManageStandards: boolean;
  canManageOvertime?: boolean;
  canRequestOvertime?: boolean;
  canApproveOvertime?: boolean;
  canExport?: boolean;
  onRefreshOptions: () => Promise<void>;
}

export const OperationsMasterSection: React.FC<OperationsMasterSectionProps> = ({
  options,
  canManage,
  canManageShifts = canManage,
  canManageStandards,
  canManageOvertime = canManage,
  canRequestOvertime = canManage,
  canApproveOvertime = canManage,
  canExport = false,
  onRefreshOptions,
}) => {
  const [subView, setSubView] = useState<'operations' | 'structure' | 'shifts'>('operations');
  const [shiftsTab, setShiftsTab] = useState<'schedules' | 'overtime'>('schedules');
  const [operations, setOperations] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [wtSummary, setWtSummary] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [opForm, setOpForm] = useState({
    name: '',
    department_id: '',
    standard_time_value: '',
    time_unit: 'Minutes' as 'Minutes' | 'Seconds',
    uom: 'Piece',
    is_assembly_operation: false,
    quality_requirements: '',
    description: '',
    approved_by: '',
  });

  const [selectedOpForStd, setSelectedOpForStd] = useState<any | null>(null);
  const [stdHistory, setStdHistory] = useState<any[]>([]);
  const [stdUpdateForm, setStdUpdateForm] = useState({
    standard_time_value: '',
    time_unit: 'Minutes' as 'Minutes' | 'Seconds',
    product_id: '',
    effective_from: '',
    approved_by: '',
    change_reason: '',
  });

  const [editingOp, setEditingOp] = useState<any | null>(null);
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

  const loadData = async () => {
    setLoading(true);
    setError(null);
    const [opRes, shRes, wtRes] = await Promise.all([
      api.operationsEngine.listOperations(),
      api.operationsEngine.listShifts(),
      api.operationsEngine.getWorkingTimeSummary(),
    ]);
    if (opRes.success && Array.isArray(opRes.data)) setOperations(opRes.data);
    else if (!opRes.success) setError(opRes.message || 'Unable to load operations from PostgreSQL.');
    if (shRes.success && Array.isArray(shRes.data)) setShifts(shRes.data);
    if (wtRes.success && wtRes.data) setWtSummary(wtRes.data);
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, []);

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

  const handleStartEditOp = (op: any) => {
    setEditingOp(op);
    setOpForm({
      name: op.name || '',
      department_id: op.department_id ? String(op.department_id) : '',
      standard_time_value: String(op.standard_time_value ?? op.standard_time_minutes ?? ''),
      time_unit: op.time_unit === 'Seconds' ? 'Seconds' : 'Minutes',
      uom: op.uom || 'Piece',
      is_assembly_operation: Boolean(op.is_assembly_operation),
      quality_requirements: op.quality_requirements || '',
      description: op.description || '',
      approved_by: '',
    });
  };

  const handleCreateOperation = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const stdVal = Number(opForm.standard_time_value);
    if (!opForm.name.trim() || (!editingOp && (!Number.isFinite(stdVal) || stdVal <= 0))) {
      setError('Operation name and a positive standard time are required.');
      return;
    }
    const stdMins = opForm.time_unit === 'Seconds' ? Number((stdVal / 60).toFixed(4)) : stdVal;
    const res = editingOp
      ? await api.operationsEngine.updateOperation(editingOp.id, {
          name: opForm.name.trim(),
          department_id: opForm.department_id ? Number(opForm.department_id) : null,
          uom: opForm.uom.trim() || 'Piece',
          is_assembly_operation: opForm.is_assembly_operation,
          quality_requirements: opForm.quality_requirements.trim(),
          description: opForm.description.trim(),
        })
      : await api.operationsEngine.createOperation({
          name: opForm.name.trim(),
          department_id: opForm.department_id ? Number(opForm.department_id) : null,
          standard_time_minutes: stdMins,
          standard_time_value: stdVal,
          time_unit: opForm.time_unit,
          uom: opForm.uom.trim() || 'Piece',
          is_assembly_operation: opForm.is_assembly_operation,
          quality_requirements: opForm.quality_requirements.trim(),
          description: opForm.description.trim(),
          approved_by: opForm.approved_by.trim() || undefined,
        });
    if (!res.success) {
      setError(res.message || 'Failed to save operation.');
      return;
    }
    setNotice(
      editingOp
        ? `Operation ${editingOp.operation_code} updated successfully.`
        : `Operation ${res.data?.operation_code || ''} saved with Version 1 standard time.`
    );
    setEditingOp(null);
    setOpForm({
      name: '',
      department_id: '',
      standard_time_value: '',
      time_unit: 'Minutes',
      uom: 'Piece',
      is_assembly_operation: false,
      quality_requirements: '',
      description: '',
      approved_by: '',
    });
    await loadData();
    await onRefreshOptions();
  };

  const openStandardHistory = async (op: any) => {
    setSelectedOpForStd(op);
    setStdUpdateForm({
      standard_time_value: String(op.standard_time_value ?? op.standard_time_minutes ?? ''),
      time_unit: op.time_unit === 'Seconds' ? 'Seconds' : 'Minutes',
      product_id: '',
      effective_from: '',
      approved_by: '',
      change_reason: '',
    });
    const res = await api.operationsEngine.getOperationStandardHistory(op.id);
    if (res.success && Array.isArray(res.data)) setStdHistory(res.data);
    else setStdHistory([]);
  };

  const handleUpdateStandardTime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpForStd) return;
    setError(null);
    setNotice(null);
    const stdVal = Number(stdUpdateForm.standard_time_value);
    if (!Number.isFinite(stdVal) || stdVal <= 0 || !stdUpdateForm.change_reason.trim()) {
      setError('Enter a positive standard time and documented change reason.');
      return;
    }
    const stdMins = stdUpdateForm.time_unit === 'Seconds' ? Number((stdVal / 60).toFixed(4)) : stdVal;
    const res = await api.operationsEngine.updateOperationStandardTime(selectedOpForStd.id, {
      standard_time_minutes: stdMins,
      standard_time_value: stdVal,
      time_unit: stdUpdateForm.time_unit,
      product_id: stdUpdateForm.product_id ? Number(stdUpdateForm.product_id) : null,
      effective_from: stdUpdateForm.effective_from ? new Date(stdUpdateForm.effective_from).toISOString() : undefined,
      approved_by: stdUpdateForm.approved_by.trim() || undefined,
      change_reason: stdUpdateForm.change_reason.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Failed to update standard time.');
      return;
    }
    setNotice(
      stdUpdateForm.product_id
        ? 'Product-specific standard time override published. Historical output retains its prior standard.'
        : 'Standard time updated. Previously recorded production retains its historical standard.'
    );
    await openStandardHistory(selectedOpForStd);
    await loadData();
    await onRefreshOptions();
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
        title: `Deactivate Shift "${s.name}"?`,
        message: 'Deactivating this shift prevents new assignments to it while preserving historical working-time records.',
        confirmText: 'Deactivate Shift',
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
            { id: 'structure', label: 'Product Operation Structure' },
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
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {canManage && (
            <form
              onSubmit={handleCreateOperation}
              className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4 h-fit"
            >
              <div className="border-b border-slate-100 dark:border-slate-800 pb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {editingOp ? `Edit Operation (${editingOp.operation_code})` : 'Register Manufacturing Operation'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {editingOp ? 'Update operation metadata (use Versions for standard time revisions).' : 'Auto-generates OP-XXXX code and Version 1 effective standard time.'}
                  </p>
                </div>
                {editingOp && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingOp(null);
                      setOpForm({ name: '', department_id: '', standard_time_value: '', time_unit: 'Minutes', uom: 'Piece', is_assembly_operation: false, quality_requirements: '', description: '', approved_by: '' });
                    }}
                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Operation Name *</label>
                  <input
                    type="text"
                    required
                    value={opForm.name}
                    onChange={(e) => setOpForm({ ...opForm, name: e.target.value })}
                    placeholder="e.g., Head Making"
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Standard Time *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={opForm.standard_time_value}
                      onChange={(e) => setOpForm({ ...opForm, standard_time_value: e.target.value })}
                      placeholder={opForm.time_unit === 'Seconds' ? 'e.g., 120' : 'e.g., 2.00'}
                      className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Time Unit *</label>
                    <select
                      value={opForm.time_unit}
                      onChange={(e) => setOpForm({ ...opForm, time_unit: e.target.value as 'Minutes' | 'Seconds' })}
                      className="w-full px-2.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="Minutes">Minutes</option>
                      <option value="Seconds">Seconds</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Unit (UOM)</label>
                    <input
                      type="text"
                      value={opForm.uom}
                      onChange={(e) => setOpForm({ ...opForm, uom: e.target.value })}
                      className="w-full px-2.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                {opForm.time_unit === 'Seconds' && Number(opForm.standard_time_value) > 0 && (
                  <p className="text-[11px] font-mono text-[#0084CC] dark:text-sky-400">
                    Equivalent: {(Number(opForm.standard_time_value) / 60).toFixed(4)} min / {opForm.uom || 'Piece'} (8h expected:{' '}
                    {(480 / (Number(opForm.standard_time_value) / 60)).toFixed(2)})
                  </p>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Department</label>
                  <select
                    value={opForm.department_id}
                    onChange={(e) => setOpForm({ ...opForm, department_id: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="">Shared / Any Department</option>
                    {options.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pt-1">
                  <input
                    type="checkbox"
                    checked={opForm.is_assembly_operation}
                    onChange={(e) => setOpForm({ ...opForm, is_assembly_operation: e.target.checked })}
                  />
                  Mark as Final Assembly Operation
                </label>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Quality Requirements</label>
                  <input
                    type="text"
                    value={opForm.quality_requirements}
                    onChange={(e) => setOpForm({ ...opForm, quality_requirements: e.target.value })}
                    placeholder="Stitching integrity, symmetry check"
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Approved By (Optional)</label>
                  <input
                    type="text"
                    value={opForm.approved_by}
                    onChange={(e) => setOpForm({ ...opForm, approved_by: e.target.value })}
                    placeholder="Industrial Engineer / Manager"
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-md"
              >
                <Plus className="w-4 h-4" />
                Save Operation
              </button>
            </form>
          )}

          <div className={`${canManage ? 'xl:col-span-8' : 'xl:col-span-12'} space-y-6`}>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configured Manufacturing Operations</h3>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{operations.length} records</span>
              </div>
              {operations.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No manufacturing operations configured in PostgreSQL yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                        <th className="py-2.5 px-4">Code</th>
                        <th className="py-2.5 px-4">Operation</th>
                        <th className="py-2.5 px-4">Department</th>
                        <th className="py-2.5 px-4 text-right">Std Time</th>
                        <th className="py-2.5 px-4 text-right">8h Expected</th>
                        <th className="py-2.5 px-4 text-right">History</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                      {operations.map((op) => {
                        const std = Number(op.standard_time_minutes || 0);
                        const expected8h = std > 0 ? (480 / std).toFixed(2) : '0.00';
                        return (
                          <tr key={op.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                            <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">{op.operation_code}</td>
                            <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                              {op.name}
                              {op.is_assembly_operation && (
                                <span className="ml-2 text-[11px] font-semibold text-[#0084CC] dark:text-sky-400">Assembly</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{op.department_name || 'Shared'}</td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              <div>{std.toFixed(2)} min / {op.uom || 'Piece'}</div>
                              {op.time_unit === 'Seconds' && op.standard_time_value && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  ({Number(op.standard_time_value).toFixed(0)} sec)
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{expected8h}</td>
                            <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditOp(op)}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0084CC]"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openStandardHistory(op)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                              >
                                <History className="w-3.5 h-3.5" />
                                Versions
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {selectedOpForStd && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Standard Time Versions — {selectedOpForStd.operation_code} ({selectedOpForStd.name})
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Revisions apply prospectively from the effective timestamp; historical output retains its prior standard.
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedOpForStd(null)}
                    className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  >
                    Close
                  </button>
                </div>

                {canManageStandards && (
                  <form onSubmit={handleUpdateStandardTime} className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 dark:bg-slate-950/60 p-3.5 rounded-md border border-slate-200 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">New Standard Time *</label>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={stdUpdateForm.standard_time_value}
                          onChange={(e) => setStdUpdateForm({ ...stdUpdateForm, standard_time_value: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                        <select
                          value={stdUpdateForm.time_unit}
                          onChange={(e) => setStdUpdateForm({ ...stdUpdateForm, time_unit: e.target.value as 'Minutes' | 'Seconds' })}
                          className="px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          <option value="Minutes">Min</option>
                          <option value="Seconds">Sec</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Product Scope (Optional Override)</label>
                      <select
                        value={stdUpdateForm.product_id}
                        onChange={(e) => setStdUpdateForm({ ...stdUpdateForm, product_id: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        <option value="">All Products (Default Standard)</option>
                        {options.products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.sku} — {p.product_name || p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Effective From (Optional)</label>
                      <input
                        type="datetime-local"
                        value={stdUpdateForm.effective_from}
                        onChange={(e) => setStdUpdateForm({ ...stdUpdateForm, effective_from: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Approved By</label>
                      <input
                        type="text"
                        placeholder="Supervisor / IE Lead"
                        value={stdUpdateForm.approved_by}
                        onChange={(e) => setStdUpdateForm({ ...stdUpdateForm, approved_by: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Change Reason *</label>
                      <input
                        type="text"
                        required
                        placeholder="Approved time-study revision"
                        value={stdUpdateForm.change_reason}
                        onChange={(e) => setStdUpdateForm({ ...stdUpdateForm, change_reason: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="md:col-span-3 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {stdUpdateForm.time_unit === 'Seconds' && Number(stdUpdateForm.standard_time_value) > 0
                          ? `Converted: ${(Number(stdUpdateForm.standard_time_value) / 60).toFixed(4)} min`
                          : 'Historical periods retain their previously effective standard time.'}
                      </span>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        Publish New Effective Standard
                      </button>
                    </div>
                  </form>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase">
                        <th className="py-2 pr-3">Ver</th>
                        <th className="py-2 pr-3">Product Scope</th>
                        <th className="py-2 pr-3">Effective From</th>
                        <th className="py-2 pr-3">Effective To</th>
                        <th className="py-2 pr-3 text-right">Standard Time</th>
                        <th className="py-2 pr-3">Approved By</th>
                        <th className="py-2 pr-3">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {stdHistory.map((h) => {
                        const prodName = h.product_id
                          ? options.products.find((p) => Number(p.id) === Number(h.product_id))?.product_name ||
                            options.products.find((p) => Number(p.id) === Number(h.product_id))?.name ||
                            `Product #${h.product_id}`
                          : 'All Products';
                        return (
                          <tr key={h.id}>
                            <td className="py-2 pr-3 font-mono font-semibold">v{h.version_number}</td>
                            <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">{prodName}</td>
                            <td className="py-2 pr-3 font-mono">{new Date(h.effective_from).toLocaleString()}</td>
                            <td className="py-2 pr-3 font-mono text-slate-500 dark:text-slate-400">
                              {h.effective_to ? new Date(h.effective_to).toLocaleString() : 'Active'}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono font-semibold">
                              {Number(h.standard_time_minutes).toFixed(2)} min
                              {h.time_unit === 'Seconds' && h.standard_time_value ? (
                                <span className="ml-1 text-slate-400">({Number(h.standard_time_value).toFixed(0)}s)</span>
                              ) : null}
                            </td>
                            <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{h.approved_by || h.created_by || '—'}</td>
                            <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{h.change_reason || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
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
