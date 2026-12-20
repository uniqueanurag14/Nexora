import React, { useState, useEffect, useMemo } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmDialogContext';
import {
  UserCheck,
  ArrowRightLeft,
  AlertTriangle,
  ShieldCheck,
  PauseCircle,
  PlayCircle,
  CheckSquare,
  Clock,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Edit3,
  XCircle,
  Users,
  CalendarDays,
  BarChart3,
  Lock,
  Unlock,
  Paperclip,
  Plus,
  Wrench,
  Upload,
  History,
  Cpu,
  RotateCcw,
  Radio,
  Search,
  StopCircle,
  PackageCheck,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { SearchableSelect } from '../SearchableSelect';
import { ConfirmationDialog } from '../ConfirmationDialog';

const EXCEPTION_STATUSES = new Set([
  'exception_unassigned',
  'exception_ambiguous',
  'exception_expired_assignment',
  'exception_invalid_operation',
  'exception_invalid_timestamp',
  'exception_missing_reference',
  'exception_validation_error',
  'invalid_hardware',
  'inactive_hardware',
  'rejected_inactive',
  'rejected_device_disabled',
  'rejected_unregistered_device',
  'rejected_ambiguous_mapping',
  'rejected_no_active_cycle',
  'rejected_paused_cycle',
  'rejected_cancelled_cycle',
  'rejected_assignment_completed',
  'rejected_invalid_duration',
  'rejected_invalid_timestamp',
  'invalid_operation',
  'invalid_timestamp',
  'missing_production_ref',
]);

const formatCycleSecs = (secs?: number | null) => {
  if (secs === undefined || secs === null || !Number.isFinite(Number(secs))) return '—';
  const total = Math.max(0, Math.round(Number(secs)));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
};

interface AssignmentsQualitySectionProps {
  options: {
    departments?: any[];
    employees: any[];
    operations: any[];
    products: any[];
    work_orders: any[];
    shifts: any[];
  };
  canAssign: boolean;
  canApproveQc: boolean;
  canApproveFinalQc?: boolean;
  canCorrectProduction: boolean;
  canRecordDowntime?: boolean;
  canApproveDowntime?: boolean;
  initialSubView?: 'assignments' | 'quality' | 'exceptions' | 'downtime_tasks';
  onSubViewChange?: (view: 'assignments' | 'quality' | 'exceptions' | 'downtime_tasks') => void;
}

export const AssignmentsQualitySection: React.FC<AssignmentsQualitySectionProps> = ({
  options,
  canAssign,
  canApproveQc,
  canApproveFinalQc = canApproveQc,
  canCorrectProduction,
  canRecordDowntime = canAssign,
  canApproveDowntime = canAssign,
  initialSubView = 'assignments',
  onSubViewChange,
}) => {
  const { user, hasAnyPermission } = useAuth();
  const { confirm } = useConfirm();
  const canHardwareTest = hasAnyPermission(['performance.hardware_test', 'performance.simulate']);
  const inspectorDisplayName =
    user?.name ||
    [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() ||
    user?.email ||
    'Quality Inspector';
  const todayIso = new Date().toISOString().slice(0, 10);

  const [subView, setSubView] = useState<'assignments' | 'quality' | 'exceptions' | 'downtime_tasks'>(initialSubView);

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [inspections, setInspections] = useState<any[]>([]);
  const [finalQcQueue, setFinalQcQueue] = useState<any[]>([]);
  const [hwEvents, setHwEvents] = useState<any[]>([]);
  const [hwMappings, setHwMappings] = useState<any[]>([]);
  const [downtimeLogs, setDowntimeLogs] = useState<any[]>([]);
  const [taskSessions, setTaskSessions] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Assignment Filters, Modal & History
  const [assignSearch, setAssignSearch] = useState('');
  const [assignStatusFilter, setAssignStatusFilter] = useState('all');
  const [assignPriorityFilter, setAssignPriorityFilter] = useState('all');
  const [assignShiftFilter, setAssignShiftFilter] = useState('');
  const [assignOpFilter, setAssignOpFilter] = useState('');
  const [assignDeptFilter, setAssignDeptFilter] = useState('');
  const [assignEmpFilter, setAssignEmpFilter] = useState('');
  const [assignOrderFilter, setAssignOrderFilter] = useState('');
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showAssignAdvanced, setShowAssignAdvanced] = useState(false);
  const [assignModalDeptId, setAssignModalDeptId] = useState('');
  const [cancelCloseMode, setCancelCloseMode] = useState<'cancelled' | 'completed'>('cancelled');
  const [assignHistoryTarget, setAssignHistoryTarget] = useState<any | null>(null);
  const [assignHistoryRows, setAssignHistoryRows] = useState<any[]>([]);
  const [qcWorkflowFilter, setQcWorkflowFilter] = useState('all');
  const [qcDeptFilter, setQcDeptFilter] = useState('');
  const [qcSearch, setQcSearch] = useState('');
  const [qcFormDeptId, setQcFormDeptId] = useState('');
  const [qcShowAdvanced, setQcShowAdvanced] = useState(false);
  const [confirmApproveQc, setConfirmApproveQc] = useState<any | null>(null);
  const [confirmDiscardEvt, setConfirmDiscardEvt] = useState(false);

  // Hardware Mappings, Simulator & Exception History
  const [excOnlyOpen, setExcOnlyOpen] = useState(true);
  const [showHwMappings, setShowHwMappings] = useState(false);
  const [hwMapForm, setHwMapForm] = useState({
    hardware_id: '',
    device_label: '',
    device_type: 'IoT Button',
    employee_id: '',
    operation_id: '',
    product_id: '',
    production_order_id: '',
    workstation: '',
    notes: '',
  });
  const [showSimulator, setShowSimulator] = useState(false);
  const [simForm, setSimForm] = useState({
    hardware_id: '',
    quantity: '1',
    event_timestamp: '',
    production_order_id: '',
    sequence_number: '',
    test_mode: true,
    enforce_work_cycle: true,
    notes: '',
  });
  const [simLedResult, setSimLedResult] = useState<{
    led_indicator: 'green' | 'red';
    led_reason: string;
    db_committed?: boolean;
  } | null>(null);
  const [excHistoryTarget, setExcHistoryTarget] = useState<any | null>(null);
  const [excHistoryRows, setExcHistoryRows] = useState<any[]>([]);

  // Quality Edit, History, Final Assembly QC
  const [editQcTarget, setEditQcTarget] = useState<any | null>(null);
  const [editQcForm, setEditQcForm] = useState({
    submitted_qty: '',
    inspected_qty: '',
    first_pass_accepted_qty: '',
    rejected_qty: '0',
    rework_qty: '0',
    accepted_after_rework_qty: '0',
    defect_reason: '',
    inspected_at: todayIso,
    remarks: '',
  });
  const [reworkRejectedAfterQty, setReworkRejectedAfterQty] = useState('0');
  const [qcHistoryTarget, setQcHistoryTarget] = useState<any | null>(null);
  const [qcHistoryRows, setQcHistoryRows] = useState<any[]>([]);
  const [showFinalQcPanel, setShowFinalQcPanel] = useState(false);
  const [finalQcTarget, setFinalQcTarget] = useState<any | null>(null);
  const [finalQcForm, setFinalQcForm] = useState({
    final_approved_qty: '',
    final_rejected_qty: '0',
    rework_required_qty: '0',
    notes: '',
  });

  // Downtime Start/End/Edit
  const [dtMode, setDtMode] = useState<'start' | 'manual'>('start');
  const [editDtTarget, setEditDtTarget] = useState<any | null>(null);
  const [editDtForm, setEditDtForm] = useState({
    downtime_type: 'machine_breakdown',
    downtime_category: 'unplanned' as 'planned' | 'unplanned',
    duration_minutes: '30',
    workstation: '',
    reason: '',
  });

  const [assignForm, setAssignForm] = useState({
    employee_id: '',
    product_id: '',
    operation_id: '',
    production_order_id: '',
    shift_id: '',
    workstation: '',
    daily_target: '',
    priority: 'medium',
    assignment_date: todayIso,
    notes: '',
    start_at: '',
    end_at: '',
    supervisor_name: '',
    close_previous_active: true,
  });

  const [transferTarget, setTransferTarget] = useState<any | null>(null);
  const [transferOpId, setTransferOpId] = useState('');
  const [transferAt, setTransferAt] = useState('');
  const [transferWorkstation, setTransferWorkstation] = useState('');
  const [transferShiftId, setTransferShiftId] = useState('');
  const [transferPriority, setTransferPriority] = useState('medium');
  const [transferNotes, setTransferNotes] = useState('');

  // Phase 1: Assignment Edit, Cancel, Bulk Shift Assign, Roster Calendar
  const [editAssignTarget, setEditAssignTarget] = useState<any | null>(null);
  const [editAssignForm, setEditAssignForm] = useState({
    operation_id: '',
    product_id: '',
    shift_id: '',
    workstation_code: '',
    daily_target_qty: '',
    priority: 'medium',
    assignment_date: todayIso,
    notes: '',
  });
  const [cancelAssignTarget, setCancelAssignTarget] = useState<any | null>(null);
  const [cancelAssignReason, setCancelAssignReason] = useState('');
  const [showBulkAssign, setShowBulkAssign] = useState(false);
  const [bulkForm, setBulkForm] = useState({
    employee_ids: [] as number[],
    operation_id: '',
    product_id: '',
    production_order_id: '',
    shift_id: '',
    workstation_prefix: 'LINE-1-STN',
    daily_target_qty: '',
    close_previous_active: true,
  });
  const [showRosterCalendar, setShowRosterCalendar] = useState(false);
  const [rosterDate, setRosterDate] = useState(todayIso);
  const [rosterData, setRosterData] = useState<any | null>(null);

  const [qcForm, setQcForm] = useState({
    employee_id: '',
    product_id: '',
    operation_id: '',
    responsible_operation_id: '',
    production_order_id: '',
    submitted_qty: '',
    inspected_qty: '',
    first_pass_accepted_qty: '',
    rejected_qty: '0',
    rework_qty: '0',
    accepted_after_rework_qty: '0',
    rework_minutes: '0',
    defect_reason_id: '',
    defect_reason: '',
    defect_category: '',
    inspected_at: todayIso,
    remarks: '',
  });

  // Phase 1: Quality Defect Reasons, Pareto, Rework Update, Batch Hold/Release, Attachments
  const [defectReasons, setDefectReasons] = useState<any[]>([]);
  const [showDefectMaster, setShowDefectMaster] = useState(false);
  const [newDefectForm, setNewDefectForm] = useState({
    reason_code: '',
    reason_name: '',
    category: 'Workmanship',
    severity: 'major',
    description: '',
  });
  const [showPareto, setShowPareto] = useState(false);
  const [paretoData, setParetoData] = useState<any | null>(null);
  const [reworkTarget, setReworkTarget] = useState<any | null>(null);
  const [reworkAcceptedQty, setReworkAcceptedQty] = useState('0');
  const [reworkMinutesInput, setReworkMinutesInput] = useState('0');
  const [reworkRemarks, setReworkRemarks] = useState('');
  const [holdTarget, setHoldTarget] = useState<any | null>(null);
  const [holdReason, setHoldReason] = useState('');
  const [releaseTarget, setReleaseTarget] = useState<any | null>(null);
  const [releaseNotes, setReleaseNotes] = useState('');
  const [attachmentTarget, setAttachmentTarget] = useState<any | null>(null);
  const [attachments, setAttachments] = useState<any[]>([]);
  const [attachmentCaption, setAttachmentCaption] = useState('');
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  const [resolvingEvt, setResolvingEvt] = useState<any | null>(null);
  const [resolveEmpId, setResolveEmpId] = useState('');
  const [resolveOpId, setResolveOpId] = useState('');
  const [resolveProductId, setResolveProductId] = useState('');
  const [resolveOrderId, setResolveOrderId] = useState('');
  const [resolveWorkstation, setResolveWorkstation] = useState('');
  const [resolveUpdateMapping, setResolveUpdateMapping] = useState(false);
  const [resolveNotes, setResolveNotes] = useState('');

  const [dtForm, setDtForm] = useState({
    scope_type: 'employee' as 'employee' | 'workstation' | 'department',
    employee_id: '',
    department_id: '',
    workstation: '',
    operation_id: '',
    downtime_category: 'unplanned' as 'planned' | 'unplanned',
    downtime_type: 'machine_breakdown',
    duration_minutes: '30',
    start_at: '',
    end_at: '',
    affected_employee_ids: [] as number[],
    reason: '',
  });
  const [showAffectedEmployees, setShowAffectedEmployees] = useState(false);

  const [taskForm, setTaskForm] = useState({
    employee_id: '',
    operation_id: '',
    product_id: '',
  });

  const employeeOptions = options.employees.map((emp) => ({
    value: String(emp.id),
    label: `${emp.first_name} ${emp.last_name}`,
    sublabel: `${emp.emp_id}${emp.department ? ` · ${emp.department}` : ''}${emp.hardware_id ? ` · ${emp.hardware_id}` : ''}`,
  }));

  const operationOptions = options.operations.map((op) => ({
    value: String(op.id),
    label: op.name,
    sublabel: `${op.operation_code} · ${Number(op.standard_time_minutes || 0).toFixed(2)}m`,
  }));

  const assignModalEmployeeOptions = useMemo(() => {
    const filtered = assignModalDeptId
      ? options.employees.filter((emp) => String(emp.department_id || '') === String(assignModalDeptId))
      : options.employees;
    return filtered.map((emp) => ({
      value: String(emp.id),
      label: `${emp.first_name} ${emp.last_name}`,
      sublabel: `${emp.emp_id}${emp.department ? ` · ${emp.department}` : ''}${emp.hardware_id ? ` · ${emp.hardware_id}` : ''}`,
    }));
  }, [options.employees, assignModalDeptId]);

  const assignModalOperationOptions = useMemo(() => {
    const activeEmp = options.employees.find((emp) => String(emp.id) === String(assignForm.employee_id));
    const effectiveDeptId = assignModalDeptId || (activeEmp?.department_id ? String(activeEmp.department_id) : '');
    const filtered = effectiveDeptId
      ? options.operations.filter((op) => !op.department_id || String(op.department_id) === String(effectiveDeptId))
      : options.operations;
    return filtered.map((op) => ({
      value: String(op.id),
      label: op.name,
      sublabel: `${op.operation_code} · ${Number(op.standard_time_minutes || 0).toFixed(2)}m`,
    }));
  }, [options.operations, options.employees, assignModalDeptId, assignForm.employee_id]);

  const qcFormEmployeeOptions = useMemo(() => {
    const filtered = qcFormDeptId
      ? options.employees.filter((emp) => String(emp.department_id || '') === String(qcFormDeptId))
      : options.employees;
    return filtered.map((emp) => ({
      value: String(emp.id),
      label: `${emp.first_name} ${emp.last_name}`,
      sublabel: `${emp.emp_id}${emp.department ? ` · ${emp.department}` : ''}`,
    }));
  }, [options.employees, qcFormDeptId]);

  const qcFormOperationOptions = useMemo(() => {
    const filtered = qcFormDeptId
      ? options.operations.filter((op) => !op.department_id || String(op.department_id) === String(qcFormDeptId))
      : options.operations;
    return filtered.map((op) => ({
      value: String(op.id),
      label: op.name,
      sublabel: `${op.operation_code} · ${Number(op.standard_time_minutes || 0).toFixed(2)}m`,
    }));
  }, [options.operations, qcFormDeptId]);

  const defectReasonOptions = defectReasons
    .filter((d) => d.is_active !== false)
    .map((d) => ({
      value: String(d.id),
      label: d.reason_name,
      sublabel: `${d.reason_code} · ${d.category}`,
    }));

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    const [aRes, qRes, fqcRes, hRes, hmRes, dRes, tRes, drRes] = await Promise.all([
      api.operationsEngine.listAssignments({
        status: assignStatusFilter !== 'all' ? assignStatusFilter : undefined,
        priority: assignPriorityFilter !== 'all' ? assignPriorityFilter : undefined,
        shift_id: assignShiftFilter ? Number(assignShiftFilter) : undefined,
        operation_id: assignOpFilter ? Number(assignOpFilter) : undefined,
        department_id: assignDeptFilter ? Number(assignDeptFilter) : undefined,
        employee_id: assignEmpFilter ? Number(assignEmpFilter) : undefined,
        production_order_id: assignOrderFilter ? Number(assignOrderFilter) : undefined,
        search: assignSearch.trim() || undefined,
      }),
      api.operationsEngine.listQualityInspections({
        workflow_status: qcWorkflowFilter !== 'all' ? qcWorkflowFilter : undefined,
        department_id: qcDeptFilter ? Number(qcDeptFilter) : undefined,
      }),
      api.operationsEngine.listFinalQcQueue(),
      api.operationsEngine.listHardwareEvents({ limit: 120 }),
      api.operationsEngine.listHardwareMappings(),
      api.operationsEngine.listDowntime(),
      api.operationsEngine.listTaskSessions(),
      api.operationsEngine.listDefectReasons(),
    ]);
    if (aRes.success && Array.isArray(aRes.data)) setAssignments(aRes.data);
    if (qRes.success && Array.isArray(qRes.data)) setInspections(qRes.data);
    if (fqcRes.success && Array.isArray(fqcRes.data)) setFinalQcQueue(fqcRes.data);
    if (hRes.success && Array.isArray(hRes.data)) setHwEvents(hRes.data);
    if (hmRes.success && Array.isArray(hmRes.data)) setHwMappings(hmRes.data);
    if (dRes.success && Array.isArray(dRes.data)) setDowntimeLogs(dRes.data);
    if (tRes.success && Array.isArray(tRes.data)) setTaskSessions(tRes.data);
    if (drRes.success && Array.isArray(drRes.data)) setDefectReasons(drRes.data);
    setLoading(false);
  };

  useEffect(() => {
    loadAll();
  }, [
    assignStatusFilter,
    assignPriorityFilter,
    assignShiftFilter,
    assignOpFilter,
    assignDeptFilter,
    assignEmpFilter,
    assignOrderFilter,
    qcWorkflowFilter,
    qcDeptFilter,
  ]);

  const loadRosterCalendar = async (dateStr = rosterDate) => {
    const res = await api.operationsEngine.getRosterCalendar(dateStr);
    if (res.success) setRosterData(res.data);
    else setError(res.message || 'Unable to load shift roster calendar.');
  };

  const loadPareto = async () => {
    const res = await api.operationsEngine.getDefectPareto(30);
    if (res.success) setParetoData(res.data);
    else setError(res.message || 'Unable to load defect Pareto analytics.');
  };

  const handleOpenEditAssignment = (a: any) => {
    setEditAssignTarget(a);
    setEditAssignForm({
      operation_id: String(a.operation_id || ''),
      product_id: a.product_id ? String(a.product_id) : '',
      shift_id: a.shift_id ? String(a.shift_id) : '',
      workstation_code: a.workstation_code || a.workstation || '',
      daily_target_qty: a.daily_target_qty || a.daily_target ? String(a.daily_target_qty || a.daily_target) : '',
      priority: String(a.priority || 'medium').toLowerCase(),
      assignment_date: a.assignment_date ? String(a.assignment_date).slice(0, 10) : a.start_at ? String(a.start_at).slice(0, 10) : todayIso,
      notes: a.notes || '',
    });
  };

  const handleSaveEditAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAssignTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.updateAssignment(editAssignTarget.id, {
      operation_id: editAssignForm.operation_id ? Number(editAssignForm.operation_id) : undefined,
      product_id: editAssignForm.product_id ? Number(editAssignForm.product_id) : null,
      shift_id: editAssignForm.shift_id ? Number(editAssignForm.shift_id) : null,
      workstation_code: editAssignForm.workstation_code.trim() || null,
      daily_target_qty: editAssignForm.daily_target_qty ? Number(editAssignForm.daily_target_qty) : null,
      priority: editAssignForm.priority || 'medium',
      assignment_date: editAssignForm.assignment_date || undefined,
      notes: editAssignForm.notes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to update assignment.');
      return;
    }
    setNotice(`Assignment ${editAssignTarget.assignment_code} updated.`);
    setEditAssignTarget(null);
    await loadAll();
  };

  const handleCancelAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelAssignTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.cancelAssignment(
      cancelAssignTarget.id,
      cancelAssignReason.trim() || (cancelCloseMode === 'completed' ? 'Completed by supervisor' : 'Cancelled by supervisor'),
      cancelCloseMode
    );
    if (!res.success) {
      setError(res.message || 'Failed to update assignment.');
      return;
    }
    setNotice(`Assignment ${cancelAssignTarget.assignment_code} ${cancelCloseMode === 'completed' ? 'closed as completed' : 'cancelled'}.`);
    setCancelAssignTarget(null);
    setCancelAssignReason('');
    setCancelCloseMode('cancelled');
    await loadAll();
  };

  const handleOpenAssignHistory = async (a: any) => {
    setAssignHistoryTarget(a);
    setAssignHistoryRows([]);
    const res = await api.operationsEngine.getAssignmentHistory(a.id);
    if (res.success && Array.isArray(res.data)) setAssignHistoryRows(res.data);
  };

  const handleBulkAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (bulkForm.employee_ids.length === 0 || !bulkForm.operation_id) {
      setError('Select at least one employee and an operation for bulk shift assignment.');
      return;
    }
    const res = await api.operationsEngine.bulkAssignShift({
      employee_ids: bulkForm.employee_ids,
      operation_id: Number(bulkForm.operation_id),
      product_id: bulkForm.product_id ? Number(bulkForm.product_id) : null,
      production_order_id: bulkForm.production_order_id ? Number(bulkForm.production_order_id) : null,
      shift_id: bulkForm.shift_id ? Number(bulkForm.shift_id) : null,
      workstation_prefix: bulkForm.workstation_prefix.trim() || undefined,
      daily_target_qty: bulkForm.daily_target_qty ? Number(bulkForm.daily_target_qty) : null,
      close_previous_active: bulkForm.close_previous_active,
    });
    if (!res.success) {
      setError(res.message || 'Bulk shift assignment failed.');
      return;
    }
    setNotice(res.message || `Assigned ${bulkForm.employee_ids.length} employees in bulk.`);
    setBulkForm({ ...bulkForm, employee_ids: [] });
    setShowBulkAssign(false);
    await loadAll();
    if (showRosterCalendar) await loadRosterCalendar();
  };

  const handleCreateDefectReason = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.createDefectReason({
      reason_code: newDefectForm.reason_code.trim() || undefined,
      reason_name: newDefectForm.reason_name.trim(),
      category: newDefectForm.category,
      severity: newDefectForm.severity,
      description: newDefectForm.description.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to add defect reason.');
      return;
    }
    setNotice(`Defect reason "${res.data?.reason_name || newDefectForm.reason_name}" added to master.`);
    setNewDefectForm({ reason_code: '', reason_name: '', category: 'Workmanship', severity: 'major', description: '' });
    await loadAll();
  };

  const handleToggleDefectReason = async (dr: any) => {
    if (dr.is_active) {
      const confirmed = await confirm({
        title: 'Disable Defect Reason?',
        message: `Are you sure you want to disable defect reason "${dr.reason_name || dr.reason_code}"?`,
        secondaryMessage: 'Disabled defect reasons will be hidden from new inspections while preserving past records.',
        confirmLabel: 'Yes, Disable',
        cancelLabel: 'Cancel',
        variant: 'warning',
      });
      if (!confirmed) return;
    }
    const res = await api.operationsEngine.updateDefectReason(dr.id, { is_active: !dr.is_active });
    if (!res.success) {
      setError(res.message || 'Failed to update defect reason.');
      return;
    }
    await loadAll();
  };

  const handleSubmitReworkUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reworkTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.completeQualityRework(reworkTarget.id, {
      accepted_after_rework_qty: Number(reworkAcceptedQty),
      rejected_after_rework_qty: Number(reworkRejectedAfterQty || 0),
      rework_minutes: Number(reworkMinutesInput || 0),
      remarks: reworkRemarks.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to record rework reinspection.');
      return;
    }
    setNotice(res.message || `Rework reinspection recorded for ${reworkTarget.inspection_code}.`);
    setReworkTarget(null);
    setReworkRejectedAfterQty('0');
    await loadAll();
  };

  const handleOpenEditQc = (q: any) => {
    setEditQcTarget(q);
    setEditQcForm({
      submitted_qty: String(q.submitted_qty ?? ''),
      inspected_qty: String(q.inspected_qty ?? ''),
      first_pass_accepted_qty: String(q.first_pass_accepted_qty ?? ''),
      rejected_qty: String(q.rejected_qty ?? 0),
      rework_qty: String(q.rework_qty ?? 0),
      accepted_after_rework_qty: String(q.accepted_after_rework_qty ?? 0),
      defect_reason: q.defect_reason || '',
      inspected_at: q.inspected_at ? String(q.inspected_at).slice(0, 10) : todayIso,
      remarks: q.remarks || '',
    });
  };

  const handleSaveEditQc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editQcTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.updateQualityInspection(editQcTarget.id, {
      submitted_qty: Number(editQcForm.submitted_qty),
      inspected_qty: Number(editQcForm.inspected_qty),
      first_pass_accepted_qty: Number(editQcForm.first_pass_accepted_qty),
      rejected_qty: Number(editQcForm.rejected_qty),
      rework_qty: Number(editQcForm.rework_qty),
      accepted_after_rework_qty: Number(editQcForm.accepted_after_rework_qty),
      defect_reason: editQcForm.defect_reason.trim(),
      inspected_at: editQcForm.inspected_at ? `${editQcForm.inspected_at}T12:00:00.000Z` : undefined,
      remarks: editQcForm.remarks.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Failed to update inspection.');
      return;
    }
    setNotice(`Inspection ${editQcTarget.inspection_code} updated.`);
    setEditQcTarget(null);
    await loadAll();
  };

  const handleApproveQcInspection = async (q: any) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.approveQualityInspection(q.id, 'Final QC approved');
    if (!res.success) {
      setError(res.message || 'Failed to final-approve quality inspection.');
      return;
    }
    setNotice(res.message || `Inspection ${q.inspection_code} final-approved.`);
    await loadAll();
  };

  const handleOpenQcHistory = async (q: any) => {
    setQcHistoryTarget(q);
    setQcHistoryRows([]);
    const res = await api.operationsEngine.getQualityInspectionHistory(q.id);
    if (res.success && Array.isArray(res.data)) setQcHistoryRows(res.data);
  };

  const handleSubmitFinalAssemblyQc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!finalQcTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.recordFinalQc(finalQcTarget.id, {
      final_approved_qty: Number(finalQcForm.final_approved_qty),
      final_rejected_qty: Number(finalQcForm.final_rejected_qty || 0),
      rework_required_qty: Number(finalQcForm.rework_required_qty || 0),
      notes: finalQcForm.notes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to record Final Assembly QC.');
      return;
    }
    setNotice(res.message || `Final QC recorded for assembly ${finalQcTarget.assembly_code}.`);
    setFinalQcTarget(null);
    await loadAll();
  };

  const handleHoldBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holdTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.holdQualityBatch(holdTarget.id, holdReason.trim());
    if (!res.success) {
      setError(res.message || 'Failed to place batch on QC hold.');
      return;
    }
    setNotice(`Batch ${holdTarget.inspection_code} placed on QC hold.`);
    setHoldTarget(null);
    setHoldReason('');
    await loadAll();
  };

  const handleReleaseBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!releaseTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.releaseQualityBatch(releaseTarget.id, releaseNotes.trim());
    if (!res.success) {
      setError(res.message || 'Failed to release batch from QC hold.');
      return;
    }
    setNotice(`Batch ${releaseTarget.inspection_code} released from QC hold.`);
    setReleaseTarget(null);
    setReleaseNotes('');
    await loadAll();
  };

  const handleOpenAttachments = async (insp: any) => {
    setAttachmentTarget(insp);
    setAttachments([]);
    const res = await api.operationsEngine.listQualityAttachments(insp.id);
    if (res.success && Array.isArray(res.data)) setAttachments(res.data);
  };

  const handleUploadAttachment = async (file: File) => {
    if (!attachmentTarget) return;
    setUploadingAttachment(true);
    setError(null);
    setNotice(null);
    try {
      const base64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const idx = result.indexOf(',');
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });
      const res = await api.operationsEngine.uploadQualityAttachment(attachmentTarget.id, {
        filename: file.name,
        mime_type: file.type || 'image/jpeg',
        data_base64: base64,
        caption: attachmentCaption.trim() || undefined,
      });
      if (!res.success) {
        setError(res.message || 'Failed to upload quality evidence.');
      } else {
        setNotice(`Evidence file "${file.name}" attached to ${attachmentTarget.inspection_code}.`);
        setAttachmentCaption('');
        const listRes = await api.operationsEngine.listQualityAttachments(attachmentTarget.id);
        if (listRes.success && Array.isArray(listRes.data)) setAttachments(listRes.data);
      }
    } catch (err: any) {
      setError(err?.message || 'File upload failed.');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleStartAssignmentWork = async (a: any) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.startAssignmentWork(a.id);
    if (!res.success) {
      setError(res.message || 'Failed to start work cycle.');
      return;
    }
    setNotice(res.message || `Work cycle started for ${a.assignment_code}.`);
    await loadAll();
  };

  const handlePauseAssignmentWork = async (a: any) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.pauseAssignmentWork(a.id, { pause_reason: 'Supervisor / Operator Pause' });
    if (!res.success) {
      setError(res.message || 'Failed to pause work cycle.');
      return;
    }
    setNotice(res.message || `Work cycle paused for ${a.assignment_code}.`);
    await loadAll();
  };

  const handleResumeAssignmentWork = async (a: any) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.resumeAssignmentWork(a.id);
    if (!res.success) {
      setError(res.message || 'Failed to resume work cycle.');
      return;
    }
    setNotice(res.message || `Work cycle resumed for ${a.assignment_code}.`);
    await loadAll();
  };

  const handleCancelAssignmentWork = async (a: any) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.cancelAssignmentWork(a.id, { reason: 'Work cycle cancelled' });
    if (!res.success) {
      setError(res.message || 'Failed to cancel work cycle.');
      return;
    }
    setNotice(res.message || `Active work cycle cancelled for ${a.assignment_code}.`);
    await loadAll();
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!assignForm.employee_id || !assignForm.operation_id) {
      setError('Employee and Operation are required.');
      return;
    }
    if (assignForm.start_at && assignForm.end_at && new Date(assignForm.end_at) <= new Date(assignForm.start_at)) {
      setError('Assignment End Date/Time must be later than Start Date/Time.');
      return;
    }
    const res = await api.operationsEngine.createAssignment({
      employee_id: Number(assignForm.employee_id),
      department_id: assignModalDeptId ? Number(assignModalDeptId) : undefined,
      product_id: assignForm.product_id ? Number(assignForm.product_id) : null,
      operation_id: Number(assignForm.operation_id),
      production_order_id: assignForm.production_order_id ? Number(assignForm.production_order_id) : null,
      shift_id: assignForm.shift_id ? Number(assignForm.shift_id) : null,
      workstation: assignForm.workstation.trim() || undefined,
      daily_target: assignForm.daily_target ? Number(assignForm.daily_target) : null,
      assigned_qty: assignForm.daily_target ? Number(assignForm.daily_target) : null,
      priority: assignForm.priority || 'medium',
      assignment_date: assignForm.assignment_date || undefined,
      notes: assignForm.notes.trim() || undefined,
      start_at: assignForm.start_at ? new Date(assignForm.start_at).toISOString() : undefined,
      end_at: assignForm.end_at ? new Date(assignForm.end_at).toISOString() : null,
      supervisor_name: assignForm.supervisor_name.trim() || undefined,
      close_previous_active: assignForm.close_previous_active,
    });
    if (!res.success) {
      setError(res.message || 'Failed to create assignment.');
      return;
    }
    setNotice(`Assignment ${res.data?.assignment_code || ''} activated.`);
    setShowAssignModal(false);
    setShowAssignAdvanced(false);
    setAssignModalDeptId('');
    setAssignForm({
      employee_id: '',
      product_id: '',
      operation_id: '',
      production_order_id: '',
      shift_id: '',
      workstation: '',
      daily_target: '',
      priority: 'medium',
      assignment_date: todayIso,
      notes: '',
      start_at: '',
      end_at: '',
      supervisor_name: '',
      close_previous_active: true,
    });
    await loadAll();
  };

  const handleOpenTransfer = (a: any) => {
    setTransferTarget(a);
    setTransferOpId('');
    setTransferAt('');
    setTransferWorkstation(a.workstation_code || a.workstation || '');
    setTransferShiftId(a.shift_id ? String(a.shift_id) : '');
    setTransferPriority(String(a.priority || 'medium').toLowerCase());
    setTransferNotes('');
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !transferOpId) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.transferAssignment(transferTarget.id, {
      operation_id: Number(transferOpId),
      shift_id: transferShiftId ? Number(transferShiftId) : undefined,
      workstation: transferWorkstation.trim() || undefined,
      priority: transferPriority || 'medium',
      transfer_at: transferAt ? new Date(transferAt).toISOString() : undefined,
      transfer_reason: transferNotes.trim() || 'Mid-shift operation reassignment',
      notes: transferNotes.trim() || 'Mid-shift operation reassignment',
    });
    if (!res.success) {
      setError(res.message || 'Transfer failed.');
      return;
    }
    setNotice('Employee transferred mid-shift. Prior operation credit remains intact.');
    setTransferTarget(null);
    setTransferOpId('');
    setTransferAt('');
    setTransferWorkstation('');
    setTransferShiftId('');
    setTransferPriority('medium');
    setTransferNotes('');
    await loadAll();
  };

  const handleSelectQcEmployee = (val: string | number | null) => {
    const empIdStr = val ? String(val) : '';
    if (!empIdStr) {
      setQcForm({ ...qcForm, employee_id: '' });
      return;
    }
    const activeAssign =
      assignments.find((a) => String(a.employee_id) === empIdStr && a.status === 'active') ||
      assignments.find((a) => String(a.employee_id) === empIdStr);
    const empRecord = options.employees.find((emp) => String(emp.id) === empIdStr);
    if (!qcFormDeptId && empRecord?.department_id) {
      setQcFormDeptId(String(empRecord.department_id));
    }
    setQcForm((prev) => ({
      ...prev,
      employee_id: empIdStr,
      operation_id: activeAssign?.operation_id ? String(activeAssign.operation_id) : prev.operation_id,
      product_id: activeAssign?.product_id ? String(activeAssign.product_id) : prev.product_id,
      production_order_id: activeAssign?.production_order_id
        ? String(activeAssign.production_order_id)
        : prev.production_order_id,
    }));
  };

  const handleRecordQc = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const inspected = qcForm.inspected_qty ? Number(qcForm.inspected_qty) : Number(qcForm.submitted_qty);
    const submitted = qcForm.submitted_qty ? Number(qcForm.submitted_qty) : inspected;
    const firstPass = Number(qcForm.first_pass_accepted_qty || 0);
    const rejected = Number(qcForm.rejected_qty || 0);
    const rework = Number(qcForm.rework_qty || 0);
    const afterRework = Number(qcForm.accepted_after_rework_qty || 0);
    const reworkMinutes = Number(qcForm.rework_minutes || 0);
    if (!qcForm.employee_id || !qcForm.operation_id) {
      setError('Employee and Operation are required.');
      return;
    }
    if (!Number.isFinite(inspected) || inspected <= 0) {
      setError('Inspected Quantity must be greater than zero.');
      return;
    }
    if (inspected > submitted) {
      setError('Inspected Quantity cannot exceed Submitted Quantity.');
      return;
    }
    if (firstPass + rejected + rework > inspected) {
      setError('Qty Passed + Rejected + Rework cannot exceed Qty Inspected.');
      return;
    }
    if (afterRework > rework) {
      setError('Accepted After Rework cannot exceed Rework Quantity (no double-counting allowed).');
      return;
    }
    const selectedMaster = defectReasons.find((dr) => String(dr.id) === String(qcForm.defect_reason_id));
    const resolvedDefectReason = qcForm.defect_reason.trim() || selectedMaster?.reason_name || '';
    if ((rejected > 0 || rework > 0) && !resolvedDefectReason) {
      setError('Select or enter a defect reason when rejected or rework quantity is greater than zero.');
      return;
    }
    const res = await api.operationsEngine.createQualityInspection({
      employee_id: Number(qcForm.employee_id),
      department_id: qcFormDeptId ? Number(qcFormDeptId) : undefined,
      product_id: qcForm.product_id ? Number(qcForm.product_id) : null,
      operation_id: Number(qcForm.operation_id),
      responsible_operation_id: qcForm.responsible_operation_id ? Number(qcForm.responsible_operation_id) : null,
      production_order_id: qcForm.production_order_id ? Number(qcForm.production_order_id) : null,
      submitted_qty: submitted,
      inspected_qty: inspected,
      first_pass_accepted_qty: firstPass,
      rejected_qty: rejected,
      rework_qty: rework,
      accepted_after_rework_qty: afterRework,
      rework_minutes: reworkMinutes >= 0 ? reworkMinutes : 0,
      defect_reason_id: qcForm.defect_reason_id ? Number(qcForm.defect_reason_id) : null,
      defect_reason: resolvedDefectReason || undefined,
      defect_category: qcForm.defect_category.trim() || selectedMaster?.category || undefined,
      inspector_name: inspectorDisplayName,
      inspected_at: qcForm.inspected_at ? `${qcForm.inspected_at}T12:00:00.000Z` : undefined,
      remarks: qcForm.remarks.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to record quality inspection.');
      return;
    }
    setNotice(`Quality inspection ${res.data?.inspection_code || ''} recorded.`);
    setQcForm({
      ...qcForm,
      submitted_qty: '',
      inspected_qty: '',
      first_pass_accepted_qty: '',
      rejected_qty: '0',
      rework_qty: '0',
      accepted_after_rework_qty: '0',
      rework_minutes: '0',
      defect_reason_id: '',
      defect_reason: '',
      defect_category: '',
      remarks: '',
    });
    await loadAll();
  };

  const handleOpenResolveException = (ev: any) => {
    setResolvingEvt(ev);
    setResolveEmpId(ev.employee_id ? String(ev.employee_id) : '');
    setResolveOpId(ev.operation_id ? String(ev.operation_id) : '');
    setResolveProductId(ev.product_id ? String(ev.product_id) : '');
    setResolveOrderId(ev.production_order_id ? String(ev.production_order_id) : '');
    setResolveWorkstation(ev.workstation || '');
    setResolveUpdateMapping(false);
    setResolveNotes('');
  };

  const handleResolveException = async (action: 'resolve_accept' | 'discard') => {
    if (!resolvingEvt) return;
    setError(null);
    setNotice(null);
    if (!resolveNotes.trim()) {
      setError('Resolution notes are mandatory for audit compliance.');
      return;
    }
    if (action === 'resolve_accept' && !resolveOpId) {
      setError('Select an Operation to accept and credit this hardware event.');
      return;
    }
    if (action === 'resolve_accept' && !resolvingEvt.employee_id && !resolveEmpId) {
      setError('Select an Employee to assign and credit this unmapped hardware event.');
      return;
    }
    const res = await api.operationsEngine.resolveHardwareException(resolvingEvt.id, {
      action,
      employee_id: action === 'resolve_accept' && resolveEmpId ? Number(resolveEmpId) : undefined,
      operation_id: action === 'resolve_accept' ? Number(resolveOpId) : undefined,
      product_id: action === 'resolve_accept' && resolveProductId ? Number(resolveProductId) : null,
      production_order_id: resolveOrderId ? Number(resolveOrderId) : null,
      workstation: resolveWorkstation.trim() || undefined,
      update_hardware_mapping: action === 'resolve_accept' ? resolveUpdateMapping : false,
      resolution_notes: resolveNotes.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Failed to resolve exception.');
      return;
    }
    setNotice(`Hardware event ${resolvingEvt.event_uid} ${action === 'discard' ? 'discarded' : 'resolved & credited'}.`);
    setConfirmDiscardEvt(false);
    setResolvingEvt(null);
    setResolveEmpId('');
    setResolveOpId('');
    setResolveProductId('');
    setResolveOrderId('');
    setResolveWorkstation('');
    setResolveUpdateMapping(false);
    setResolveNotes('');
    await loadAll();
  };

  const handleRetryException = async (ev: any) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.retryHardwareException(ev.id);
    if (!res.success) {
      setError(res.message || 'Exception retry failed.');
      return;
    }
    setNotice(res.message || `Exception ${ev.event_uid} retried and accepted.`);
    await loadAll();
  };

  const handleOpenExcHistory = async (ev: any) => {
    setExcHistoryTarget(ev);
    setExcHistoryRows([]);
    const res = await api.operationsEngine.getHardwareExceptionHistory(ev.id);
    if (res.success && Array.isArray(res.data)) setExcHistoryRows(res.data);
  };

  const handleCreateHwMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.createHardwareMapping({
      hardware_id: hwMapForm.hardware_id.trim(),
      device_label: hwMapForm.device_label.trim() || undefined,
      device_type: hwMapForm.device_type.trim() || undefined,
      employee_id: hwMapForm.employee_id ? Number(hwMapForm.employee_id) : null,
      operation_id: hwMapForm.operation_id ? Number(hwMapForm.operation_id) : null,
      product_id: hwMapForm.product_id ? Number(hwMapForm.product_id) : null,
      production_order_id: hwMapForm.production_order_id ? Number(hwMapForm.production_order_id) : null,
      workstation: hwMapForm.workstation.trim() || undefined,
      notes: hwMapForm.notes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to register hardware mapping.');
      return;
    }
    setNotice(res.message || 'Hardware device mapped.');
    setHwMapForm({
      hardware_id: '',
      device_label: '',
      device_type: 'IoT Button',
      employee_id: '',
      operation_id: '',
      product_id: '',
      production_order_id: '',
      workstation: '',
      notes: '',
    });
    await loadAll();
  };

  const handleToggleHwMapping = async (m: any) => {
    if (m.is_active) {
      const confirmed = await confirm({
        title: 'Disable Hardware Device?',
        message: `Are you sure you want to disable hardware device "${m.hardware_id}"?`,
        secondaryMessage: 'Incoming events from this device mapping will be ignored until it is enabled again.',
        confirmLabel: 'Yes, Disable',
        cancelLabel: 'Cancel',
        variant: 'warning',
      });
      if (!confirmed) return;
    }
    setError(null);
    const res = await api.operationsEngine.updateHardwareMapping(m.id, { is_active: !m.is_active });
    if (!res.success) {
      setError(res.message || 'Failed to update hardware device status.');
      return;
    }
    setNotice(`Hardware device ${m.hardware_id} ${!m.is_active ? 'activated' : 'deactivated'}.`);
    await loadAll();
  };

  const handleSimulateHwEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSimLedResult(null);
    const res: any = await api.operationsEngine.simulateHardwareEvent({
      hardware_id: simForm.hardware_id.trim(),
      quantity: simForm.enforce_work_cycle ? 1 : Number(simForm.quantity || 1),
      event_timestamp: simForm.event_timestamp ? new Date(simForm.event_timestamp).toISOString() : undefined,
      production_order_id: simForm.production_order_id ? Number(simForm.production_order_id) : null,
      sequence_number: simForm.sequence_number ? Number(simForm.sequence_number) : undefined,
      test_mode: simForm.test_mode,
      enforce_work_cycle: simForm.enforce_work_cycle,
      notes: simForm.notes.trim() || undefined,
    });
    const led: 'green' | 'red' = res.led_indicator === 'green' || (res.success && res.db_committed) ? 'green' : 'red';
    setSimLedResult({
      led_indicator: led,
      led_reason: res.led_reason || res.message || (led === 'green' ? 'Event committed' : 'Event rejected'),
      db_committed: res.db_committed,
    });
    if (!res.success && !res.data) {
      setError(res.led_reason || res.message || 'Hardware signal rejected (RED LED).');
      await loadAll();
      return;
    }
    setNotice(res.message || 'Simulated hardware event processed.');
    await loadAll();
  };

  const handleCreateDowntime = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (dtMode === 'manual' && dtForm.start_at && dtForm.end_at && new Date(dtForm.end_at) <= new Date(dtForm.start_at)) {
      setError('Downtime End Date/Time must be later than Start Date/Time.');
      return;
    }
    const basePayload = {
      scope_type: dtForm.scope_type,
      employee_id: dtForm.scope_type === 'employee' && dtForm.employee_id ? Number(dtForm.employee_id) : null,
      department_id: dtForm.scope_type === 'department' && dtForm.department_id ? Number(dtForm.department_id) : null,
      workstation: dtForm.scope_type === 'workstation' ? dtForm.workstation.trim() || null : null,
      operation_id: dtForm.operation_id ? Number(dtForm.operation_id) : null,
      downtime_category: dtForm.downtime_category,
      downtime_type: dtForm.downtime_type,
      affected_employee_ids: dtForm.scope_type !== 'employee' && dtForm.affected_employee_ids.length > 0 ? dtForm.affected_employee_ids : undefined,
      reason: dtForm.reason.trim(),
    };
    const res =
      dtMode === 'start'
        ? await api.operationsEngine.startDowntime({
            ...basePayload,
            start_at: dtForm.start_at ? new Date(dtForm.start_at).toISOString() : undefined,
          })
        : await api.operationsEngine.createDowntime({
            ...basePayload,
            start_at: dtForm.start_at ? new Date(dtForm.start_at).toISOString() : undefined,
            end_at: dtForm.end_at ? new Date(dtForm.end_at).toISOString() : undefined,
            duration_minutes: dtForm.start_at && dtForm.end_at
              ? Math.max(1, Math.round((new Date(dtForm.end_at).getTime() - new Date(dtForm.start_at).getTime()) / 60000))
              : Number(dtForm.duration_minutes),
          });
    if (!res.success) {
      setError(res.message || 'Failed to record downtime.');
      return;
    }
    setNotice(res.message || `Downtime ${res.data?.downtime_code || ''} recorded.`);
    setDtForm({ ...dtForm, reason: '', start_at: '', end_at: '', affected_employee_ids: [] });
    setShowAffectedEmployees(false);
    await loadAll();
  };

  const handleEndDowntime = async (d: any) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.endDowntime(d.id, { auto_approve: canApproveDowntime });
    if (!res.success) {
      setError(res.message || 'Failed to end active downtime.');
      return;
    }
    setNotice(res.message || `Downtime ${d.downtime_code} ended.`);
    await loadAll();
  };

  const handleApproveDowntime = async (d: any, decision: 'approve' | 'reject') => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.approveDowntime(d.id, { decision });
    if (!res.success) {
      setError(res.message || 'Failed to process downtime decision.');
      return;
    }
    setNotice(res.message || `Downtime ${d.downtime_code} ${decision}d.`);
    await loadAll();
  };

  const handleSaveEditDowntime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDtTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.updateDowntime(editDtTarget.id, {
      downtime_type: editDtForm.downtime_type,
      downtime_category: editDtForm.downtime_category,
      duration_minutes: Number(editDtForm.duration_minutes),
      workstation: editDtForm.workstation.trim() || null,
      reason: editDtForm.reason.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Failed to update downtime.');
      return;
    }
    setNotice(`Downtime ${editDtTarget.downtime_code} updated.`);
    setEditDtTarget(null);
    await loadAll();
  };

  const handleStartTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.startTaskSession({
      employee_id: Number(taskForm.employee_id),
      operation_id: Number(taskForm.operation_id),
      product_id: taskForm.product_id ? Number(taskForm.product_id) : null,
    });
    if (!res.success) {
      setError(res.message || 'Failed to start task session.');
      return;
    }
    setNotice(`Task timer ${res.data?.session_code || ''} started.`);
    await loadAll();
  };

  const pendingExceptions = hwEvents.filter((e) => EXCEPTION_STATUSES.has(String(e.processing_status || '')));
  const displayedHwEvents = excOnlyOpen ? pendingExceptions : hwEvents;
  const awaitingFinalQcCount = finalQcQueue.filter((a) => a.status === 'awaiting_final_qc' || a.status === 'rework_required').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-6">
          {[
            { id: 'assignments', label: 'Employee Assignments & Transfers' },
            { id: 'exceptions', label: `Hardware Feed & Exceptions (${pendingExceptions.length})` },
            { id: 'downtime_tasks', label: 'Downtime & Task Timers' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                const next = tab.id as 'assignments' | 'quality' | 'exceptions' | 'downtime_tasks';
                setSubView(next);
                onSubViewChange?.(next);
              }}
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
          onClick={loadAll}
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

      {subView === 'assignments' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {canAssign && (
                <button
                  type="button"
                  onClick={() => setShowAssignModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-md shadow-sm"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Assign Employee
                </button>
              )}
              {canAssign && (
                <button
                  type="button"
                  onClick={() => setShowBulkAssign((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                    showBulkAssign
                      ? 'bg-[#0084CC] text-white border-[#0084CC]'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  Bulk Shift Assignment
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const next = !showRosterCalendar;
                  setShowRosterCalendar(next);
                  if (next) await loadRosterCalendar(rosterDate);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  showRosterCalendar
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                Shift Roster &amp; Workstation Calendar
              </button>
            </div>
          </div>

            {showBulkAssign && canAssign && (
              <form
                onSubmit={handleBulkAssignSubmit}
                className="bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-800/70 rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Bulk Shift Assignment</h4>
                  <button type="button" onClick={() => setShowBulkAssign(false)} className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Operation *</label>
                    <select
                      required
                      value={bulkForm.operation_id}
                      onChange={(e) => setBulkForm({ ...bulkForm, operation_id: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Select operation...</option>
                      {options.operations.map((o) => (
                        <option key={o.id} value={o.id}>{o.operation_code} — {o.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Shift</label>
                    <select
                      value={bulkForm.shift_id}
                      onChange={(e) => setBulkForm({ ...bulkForm, shift_id: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Default Shift</option>
                      {options.shifts.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Workstation Prefix</label>
                    <input
                      type="text"
                      value={bulkForm.workstation_prefix}
                      onChange={(e) => setBulkForm({ ...bulkForm, workstation_prefix: e.target.value })}
                      placeholder="LINE-1-STN"
                      className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Select Employees ({bulkForm.employee_ids.length} selected)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setBulkForm({
                          ...bulkForm,
                          employee_ids:
                            bulkForm.employee_ids.length === options.employees.length
                              ? []
                              : options.employees.map((emp) => Number(emp.id)),
                        })
                      }
                      className="text-[11px] font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                    >
                      {bulkForm.employee_ids.length === options.employees.length ? 'Clear All' : 'Select All'}
                    </button>
                  </div>
                  <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 p-2 border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-950/50">
                    {options.employees.map((emp) => {
                      const empIdNum = Number(emp.id);
                      const checked = bulkForm.employee_ids.includes(empIdNum);
                      return (
                        <label key={emp.id} className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setBulkForm({
                                ...bulkForm,
                                employee_ids: checked
                                  ? bulkForm.employee_ids.filter((id) => id !== empIdNum)
                                  : [...bulkForm.employee_ids, empIdNum],
                              })
                            }
                          />
                          <span className="truncate">
                            {emp.emp_id} — {emp.first_name} {emp.last_name}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={bulkForm.close_previous_active}
                      onChange={(e) => setBulkForm({ ...bulkForm, close_previous_active: e.target.checked })}
                    />
                    Close each employee&apos;s prior active assignment
                  </label>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                  >
                    Assign {bulkForm.employee_ids.length} Employee(s)
                  </button>
                </div>
              </form>
            )}

            {showRosterCalendar && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Shift Roster &amp; Workstation Allocation Calendar</h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Active operator allocations grouped by shift and shop-floor workstation.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={rosterDate}
                      onChange={async (e) => {
                        setRosterDate(e.target.value);
                        await loadRosterCalendar(e.target.value);
                      }}
                      className="px-2.5 py-1 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                    <button type="button" onClick={() => loadRosterCalendar(rosterDate)} className="px-2.5 py-1 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200">
                      Load
                    </button>
                  </div>
                </div>
                {!rosterData ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">Loading roster calendar...</p>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <div className="text-xs font-bold uppercase text-slate-500 dark:text-slate-400">
                        By Shift ({rosterData.total_active_allocations || 0} active)
                      </div>
                      {(rosterData.shifts || []).length === 0 ? (
                        <p className="text-xs text-slate-500">No active shifts scheduled for {rosterData.date}.</p>
                      ) : (
                        (rosterData.shifts || []).map((sh: any, idx: number) => (
                          <div key={sh.shift_id ?? `unassigned-${idx}`} className="border border-slate-200 dark:border-slate-800 rounded p-2.5 space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                              <span>{sh.shift_name}</span>
                              <span className="font-mono text-slate-500 dark:text-slate-400">
                                {sh.start_time}–{sh.end_time} ({(sh.assignments || []).length})
                              </span>
                            </div>
                            {(sh.assignments || []).length === 0 ? (
                              <p className="text-[11px] text-slate-400">No operators assigned.</p>
                            ) : (
                              <div className="space-y-1">
                                {(sh.assignments || []).map((asg: any) => (
                                  <div key={asg.id} className="text-xs flex items-center justify-between bg-slate-50 dark:bg-slate-950/50 px-2 py-1 rounded">
                                    <span className="font-medium text-slate-800 dark:text-slate-200">
                                      {asg.employee_name} <span className="font-mono text-[11px] text-slate-500">({asg.emp_id})</span>
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                      {asg.operation_name} · {asg.workstation_code}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                    <div className="space-y-2">
                      <div className="text-xs font-bold uppercase text-slate-500 dark:text-slate-400">
                        By Workstation ({(rosterData.workstations || []).length} stations)
                      </div>
                      {(rosterData.workstations || []).length === 0 ? (
                        <p className="text-xs text-slate-500">No workstation allocations for {rosterData.date}.</p>
                      ) : (
                        (rosterData.workstations || []).map((ws: any) => (
                          <div key={ws.workstation_code} className="border border-slate-200 dark:border-slate-800 rounded p-2.5 space-y-1">
                            <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                              <span className="font-mono">{ws.workstation_code}</span>
                              <span className="text-[11px] text-[#0084CC] dark:text-sky-400">{ws.allocated_count} operator(s)</span>
                            </div>
                            {(ws.allocations || []).map((al: any) => (
                              <div key={al.id} className="text-[11px] text-slate-600 dark:text-slate-300 flex justify-between">
                                <span>{al.employee_name} ({al.emp_id})</span>
                                <span>{al.operation_code}</span>
                              </div>
                            ))}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {editAssignTarget && (
              <form
                onSubmit={handleSaveEditAssignment}
                className="bg-sky-50/70 dark:bg-sky-950/30 border border-sky-300 dark:border-sky-800/70 rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-sky-950 dark:text-sky-200">
                    Edit Assignment: {editAssignTarget.assignment_code} — {editAssignTarget.first_name} {editAssignTarget.last_name}
                  </p>
                  <button type="button" onClick={() => setEditAssignTarget(null)} className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Operation</label>
                    <select
                      value={editAssignForm.operation_id}
                      onChange={(e) => setEditAssignForm({ ...editAssignForm, operation_id: e.target.value })}
                      className="w-full px-2 py-1.5 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      {options.operations.map((o) => (
                        <option key={o.id} value={o.id}>{o.operation_code} — {o.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Shift</label>
                    <select
                      value={editAssignForm.shift_id}
                      onChange={(e) => setEditAssignForm({ ...editAssignForm, shift_id: e.target.value })}
                      className="w-full px-2 py-1.5 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Default Shift</option>
                      {options.shifts.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Daily Target</label>
                    <input
                      type="number"
                      min={1}
                      placeholder="Daily target"
                      value={editAssignForm.daily_target_qty}
                      onChange={(e) => setEditAssignForm({ ...editAssignForm, daily_target_qty: e.target.value })}
                      className="w-full px-2 py-1.5 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Priority</label>
                    <select
                      value={editAssignForm.priority}
                      onChange={(e) => setEditAssignForm({ ...editAssignForm, priority: e.target.value })}
                      className="w-full px-2 py-1.5 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Assignment Date</label>
                    <input
                      type="date"
                      value={editAssignForm.assignment_date}
                      onChange={(e) => setEditAssignForm({ ...editAssignForm, assignment_date: e.target.value })}
                      className="w-full px-2 py-1.5 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Workstation</label>
                    <input
                      type="text"
                      placeholder="Workstation"
                      value={editAssignForm.workstation_code}
                      onChange={(e) => setEditAssignForm({ ...editAssignForm, workstation_code: e.target.value })}
                      className="w-full px-2 py-1.5 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">Remarks</label>
                    <input
                      type="text"
                      placeholder="Supervisor remarks"
                      value={editAssignForm.notes}
                      onChange={(e) => setEditAssignForm({ ...editAssignForm, notes: e.target.value })}
                      className="w-full px-2 py-1.5 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditAssignTarget(null)} className="px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300">
                    Cancel
                  </button>
                  <button type="submit" className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                    Save Changes
                  </button>
                </div>
              </form>
            )}

            {cancelAssignTarget && (
              <form
                onSubmit={handleCancelAssignment}
                className="bg-rose-50/70 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/70 rounded-lg p-4 flex flex-wrap items-end gap-3"
              >
                <div className="flex-1 min-w-[200px]">
                  <p className="text-xs font-bold text-rose-900 dark:text-rose-200 mb-1">
                    Close / Cancel Assignment {cancelAssignTarget.assignment_code} ({cancelAssignTarget.first_name} {cancelAssignTarget.last_name})
                  </p>
                  <input
                    type="text"
                    required
                    value={cancelAssignReason}
                    onChange={(e) => setCancelAssignReason(e.target.value)}
                    placeholder="Mandatory reason *"
                    className="w-full px-2.5 py-1.5 text-sm border border-rose-300 dark:border-rose-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <select
                  value={cancelCloseMode}
                  onChange={(e) => setCancelCloseMode(e.target.value as 'cancelled' | 'completed')}
                  className="px-2.5 py-1.5 text-xs border border-rose-300 dark:border-rose-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="completed">Close as Completed</option>
                  <option value="cancelled">Cancel Assignment</option>
                </select>
                <div className="flex items-center gap-2">
                  <button type="submit" className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded">
                    Confirm
                  </button>
                  <button type="button" onClick={() => setCancelAssignTarget(null)} className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded">
                    Dismiss
                  </button>
                </div>
              </form>
            )}

            {transferTarget && (
              <form onSubmit={handleTransferSubmit} className="bg-amber-50/70 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Mid-Shift Transfer: {transferTarget.first_name} {transferTarget.last_name} ({transferTarget.emp_id}) — from {transferTarget.operation_name}
                  </p>
                  <button type="button" onClick={() => setTransferTarget(null)} className="text-xs font-semibold text-slate-600 dark:text-slate-300">Close</button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Target Operation *</label>
                    <SearchableSelect
                      value={transferOpId}
                      onChange={(val) => setTransferOpId(val ? String(val) : '')}
                      options={operationOptions.filter((o) => String(o.value) !== String(transferTarget.operation_id))}
                      placeholder="Search new operation..."
                      searchPlaceholder="Search operation code or name..."
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Effective Time (Opt)</label>
                    <input
                      type="datetime-local"
                      value={transferAt}
                      onChange={(e) => setTransferAt(e.target.value)}
                      className="w-full px-2 py-2 border border-amber-300 dark:border-amber-800/70 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Shift</label>
                    <select
                      value={transferShiftId}
                      onChange={(e) => setTransferShiftId(e.target.value)}
                      className="w-full px-2.5 py-2 border border-amber-300 dark:border-amber-800/70 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Keep Current Shift</option>
                      {options.shifts.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs items-end">
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Priority</label>
                    <select
                      value={transferPriority}
                      onChange={(e) => setTransferPriority(e.target.value)}
                      className="w-full px-2.5 py-2 border border-amber-300 dark:border-amber-800/70 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Workstation</label>
                    <input
                      type="text"
                      value={transferWorkstation}
                      onChange={(e) => setTransferWorkstation(e.target.value)}
                      placeholder="New workstation (optional)"
                      className="w-full px-2.5 py-2 border border-amber-300 dark:border-amber-800/70 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Transfer Reason</label>
                    <input
                      type="text"
                      value={transferNotes}
                      onChange={(e) => setTransferNotes(e.target.value)}
                      placeholder="Line balancing / bottleneck relief"
                      className="w-full px-2.5 py-2 border border-amber-300 dark:border-amber-800/70 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button type="button" onClick={() => setTransferTarget(null)} className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg">
                      Cancel
                    </button>
                    <button type="submit" disabled={!transferOpId} className="px-3.5 py-2 font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 rounded-lg">
                      Confirm Transfer
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Simplified Assignment Search & Filter Bar */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    placeholder="Search employee, HW ID, workstation, assignment code..."
                    value={assignSearch}
                    onChange={(e) => setAssignSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') loadAll();
                    }}
                    className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'active', label: 'Active' },
                    { id: 'completed', label: 'Completed' },
                    { id: 'transferred', label: 'Transferred' },
                    { id: 'inactive', label: 'Cancelled' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setAssignStatusFilter(st.id)}
                      className={`px-2.5 py-1 font-semibold rounded border whitespace-nowrap shrink-0 transition-colors ${
                        assignStatusFilter === st.id
                          ? 'bg-[#0084CC] text-white border-[#0084CC]'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(options.departments || []).length > 0 && (
                  <select
                    value={assignDeptFilter}
                    onChange={(e) => setAssignDeptFilter(e.target.value)}
                    className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="">All Departments</option>
                    {(options.departments || []).map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                )}
                <select
                  value={assignPriorityFilter}
                  onChange={(e) => setAssignPriorityFilter(e.target.value)}
                  className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All Priorities</option>
                  <option value="low">Low Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                  <option value="urgent">Urgent Priority</option>
                </select>
                <select
                  value={assignOpFilter}
                  onChange={(e) => setAssignOpFilter(e.target.value)}
                  className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">All Operations</option>
                  {(assignDeptFilter
                    ? options.operations.filter((o) => !o.department_id || String(o.department_id) === String(assignDeptFilter))
                    : options.operations
                  ).map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
                <select
                  value={assignShiftFilter}
                  onChange={(e) => setAssignShiftFilter(e.target.value)}
                  className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">All Shifts</option>
                  {options.shifts.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={loadAll}
                  className="px-3 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                >
                  Apply
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Operation Assignments Ledger</h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">{assignments.length} records</span>
              </div>
              {assignments.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">No employee operation assignments match the current filter.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                        <th className="py-2.5 px-3">Code</th>
                        <th className="py-2.5 px-3">Employee &amp; HW ID</th>
                        <th className="py-2.5 px-3">Operation</th>
                        <th className="py-2.5 px-3">Progress (Comp / Target)</th>
                        <th className="py-2.5 px-3">Work Cycle Status</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Actions &amp; Cycle Control</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {assignments.map((a) => {
                        const statusColor =
                          a.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : a.status === 'transferred'
                            ? 'text-amber-700 dark:text-amber-400'
                            : a.status === 'completed'
                            ? 'text-[#0084CC] dark:text-sky-400'
                            : 'text-slate-500 dark:text-slate-400';
                        const workStatus = String(a.work_status || (a.status === 'completed' ? 'completed' : 'not_started')).toLowerCase();
                        const workBadgeClass =
                          workStatus === 'running'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                            : workStatus === 'paused'
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                            : workStatus === 'completed'
                            ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border-sky-300 dark:border-sky-800'
                            : workStatus === 'cancelled'
                            ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
                        const assignedQty = a.assigned_qty ?? a.daily_target_qty ?? a.daily_target ?? null;
                        const completedQty = Number(a.completed_qty || 0);
                        const remainingQty = a.remaining_qty !== undefined && a.remaining_qty !== null ? Number(a.remaining_qty) : assignedQty !== null ? Math.max(0, Number(assignedQty) - completedQty) : null;
                        return (
                          <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              <div>{a.assignment_code}</div>
                              {(a.assignment_date || a.start_at) && (
                                <div className="text-[11px] text-slate-400 tabular-nums">
                                  {String(a.assignment_date || a.start_at).slice(0, 10)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {a.first_name} {a.last_name}
                              </div>
                              <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                {a.emp_id} · HW {a.hardware_id || '—'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-900 dark:text-slate-100">{a.operation_name}</div>
                              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                {a.operation_code} · {Number(a.standard_time_minutes || 0).toFixed(2)}m
                                {a.department_name ? ` · ${a.department_name}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-xs text-slate-600 dark:text-slate-300">
                              <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                                {completedQty} / {assignedQty ?? 'Open'}
                                {remainingQty !== null ? (
                                  <span className="ml-1.5 text-[11px] font-normal text-slate-500">(Rem: {remainingQty})</span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {a.workstation_code || a.workstation || 'General Station'}
                                {a.latest_cycle_duration_seconds !== undefined && a.latest_cycle_duration_seconds !== null
                                  ? ` · Last Cycle: ${formatCycleSecs(a.latest_cycle_duration_seconds)}`
                                  : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-bold uppercase rounded-full border ${workBadgeClass}`}>
                                {workStatus.replace(/_/g, ' ')}
                              </span>
                              {a.active_cycle_number && (
                                <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                                  Cycle #{a.active_cycle_number}
                                </div>
                              )}
                            </td>
                            <td className={`py-2.5 px-3 text-xs font-semibold uppercase whitespace-nowrap ${statusColor}`}>
                              {a.status}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                              {canAssign && a.status === 'active' && (
                                <>
                                  {workStatus !== 'running' && workStatus !== 'paused' && (
                                    <button
                                      type="button"
                                      onClick={() => handleStartAssignmentWork(a)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                                      title="Start work cycle so hardware presses can record units"
                                    >
                                      <PlayCircle className="w-3 h-3" />
                                      Start Work
                                    </button>
                                  )}
                                  {workStatus === 'running' && (
                                    <button
                                      type="button"
                                      onClick={() => handlePauseAssignmentWork(a)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold"
                                    >
                                      <PauseCircle className="w-3 h-3" />
                                      Pause
                                    </button>
                                  )}
                                  {workStatus === 'paused' && (
                                    <button
                                      type="button"
                                      onClick={() => handleResumeAssignmentWork(a)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                                    >
                                      <PlayCircle className="w-3 h-3" />
                                      Resume
                                    </button>
                                  )}
                                  {(workStatus === 'running' || workStatus === 'paused') && (
                                    <button
                                      type="button"
                                      onClick={() => handleCancelAssignmentWork(a)}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:underline"
                                    >
                                      <StopCircle className="w-3.5 h-3.5" />
                                      Cancel Cycle
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditAssignment(a)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:underline"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenTransfer(a)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                                  >
                                    <ArrowRightLeft className="w-3.5 h-3.5" />
                                    Transfer
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCancelAssignTarget(a);
                                      setCancelCloseMode('completed');
                                    }}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:underline"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    Close
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenAssignHistory(a)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                <History className="w-3.5 h-3.5" />
                                History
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
        </div>
      )}

      {subView === 'quality' && (() => {
        const filteredInspections = inspections.filter((q) => {
          if (!qcSearch.trim()) return true;
          const needle = qcSearch.trim().toLowerCase();
          return (
            String(q.inspection_code || '').toLowerCase().includes(needle) ||
            `${q.first_name || ''} ${q.last_name || ''}`.toLowerCase().includes(needle) ||
            String(q.emp_id || '').toLowerCase().includes(needle) ||
            String(q.operation_name || '').toLowerCase().includes(needle) ||
            String(q.department_name || '').toLowerCase().includes(needle) ||
            String(q.defect_reason || '').toLowerCase().includes(needle)
          );
        });

        const totalInspectedSum = filteredInspections.reduce((acc, q) => acc + Number(q.inspected_qty || 0), 0);
        const totalPassedSum = filteredInspections.reduce((acc, q) => acc + Number(q.final_accepted_qty ?? q.first_pass_accepted_qty ?? 0), 0);
        const totalRejectedSum = filteredInspections.reduce((acc, q) => acc + Number(q.rejected_qty || 0), 0);
        const pendingInspectionsSum = filteredInspections.reduce((acc, q) => acc + Number(q.pending_inspection_qty || 0), 0);
        const overallQualityPct = totalInspectedSum > 0 ? (totalPassedSum / totalInspectedSum) * 100 : 0;
        const needsDefectReason = Number(qcForm.rejected_qty || 0) > 0 || Number(qcForm.rework_qty || 0) > 0;

        return (
          <div className="space-y-5">
            {/* 5-KPI Summary Bar */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Inspected</div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {totalInspectedSum.toLocaleString()}
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Passed</div>
                <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {totalPassedSum.toLocaleString()}
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Rejected</div>
                <div className="mt-1 font-mono text-2xl font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                  {totalRejectedSum.toLocaleString()}
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Quality %</div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#0084CC] dark:text-sky-400 tabular-nums">
                  {overallQualityPct.toFixed(1)}%
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pending Inspections</div>
                <div className="mt-1 font-mono text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                  {pendingInspectionsSum.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              {canApproveQc && (
                <form onSubmit={handleRecordQc} className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3 h-fit">
                  <div className="border-b border-slate-100 dark:border-slate-800 pb-2.5 flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Record Quality Inspection</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Inspector: <span className="font-semibold text-slate-700 dark:text-slate-200">{inspectorDisplayName}</span>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Inspection Date</label>
                      <input
                        type="date"
                        value={qcForm.inspected_at}
                        onChange={(e) => setQcForm({ ...qcForm, inspected_at: e.target.value })}
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    {(options.departments || []).length > 0 && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Department</label>
                        <select
                          value={qcFormDeptId}
                          onChange={(e) => setQcFormDeptId(e.target.value)}
                          className="w-full px-2.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          <option value="">All Departments</option>
                          {(options.departments || []).map((d) => (
                            <option key={d.id} value={d.id}>{d.name}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Employee *</label>
                    <SearchableSelect
                      value={qcForm.employee_id}
                      onChange={handleSelectQcEmployee}
                      options={qcFormEmployeeOptions}
                      placeholder="Select employee (auto-fills operation)..."
                      searchPlaceholder="Search employee ID or name..."
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Operation *</label>
                    <SearchableSelect
                      value={qcForm.operation_id}
                      onChange={(val) => setQcForm({ ...qcForm, operation_id: val ? String(val) : '' })}
                      options={qcFormOperationOptions}
                      placeholder="Select operation..."
                      searchPlaceholder="Search operation..."
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Qty Inspected *</label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={qcForm.inspected_qty}
                        onChange={(e) =>
                          setQcForm({
                            ...qcForm,
                            inspected_qty: e.target.value,
                            submitted_qty: e.target.value,
                          })
                        }
                        className="w-full px-2 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Qty Passed *</label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={qcForm.first_pass_accepted_qty}
                        onChange={(e) => setQcForm({ ...qcForm, first_pass_accepted_qty: e.target.value })}
                        className="w-full px-2 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Qty Rejected</label>
                      <input
                        type="number"
                        min={0}
                        value={qcForm.rejected_qty}
                        onChange={(e) => setQcForm({ ...qcForm, rejected_qty: e.target.value })}
                        className="w-full px-2 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Defect Reason {needsDefectReason ? <span className="text-rose-600 dark:text-rose-400">*</span> : '(If Rejected / Rework)'}
                    </label>
                    <SearchableSelect
                      value={qcForm.defect_reason_id}
                      clearable
                      onChange={(val) => {
                        const idStr = val ? String(val) : '';
                        const dr = defectReasons.find((d) => String(d.id) === idStr);
                        setQcForm({
                          ...qcForm,
                          defect_reason_id: idStr,
                          defect_reason: dr ? dr.reason_name : qcForm.defect_reason,
                          defect_category: dr ? dr.category : qcForm.defect_category,
                        });
                      }}
                      options={defectReasonOptions}
                      placeholder="Select defect reason..."
                      searchPlaceholder="Search defect reason or code..."
                    />
                    <input
                      type="text"
                      required={needsDefectReason && !qcForm.defect_reason_id}
                      placeholder={needsDefectReason ? 'Enter defect reason (required) *' : 'Custom defect note (optional)'}
                      value={qcForm.defect_reason}
                      onChange={(e) => setQcForm({ ...qcForm, defect_reason: e.target.value })}
                      className={`w-full px-3 py-2 text-sm border rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 ${
                        needsDefectReason && !qcForm.defect_reason.trim() && !qcForm.defect_reason_id
                          ? 'border-rose-400 dark:border-rose-700'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Remarks</label>
                    <input
                      type="text"
                      placeholder="Inspection remarks (optional)"
                      value={qcForm.remarks}
                      onChange={(e) => setQcForm({ ...qcForm, remarks: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setQcShowAdvanced((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                  >
                    {qcShowAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    Rework, Batch &amp; Work Order Details
                  </button>

                  {qcShowAdvanced && (
                    <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Submitted</label>
                          <input
                            type="number"
                            min={1}
                            value={qcForm.submitted_qty}
                            onChange={(e) => setQcForm({ ...qcForm, submitted_qty: e.target.value })}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Rework</label>
                          <input
                            type="number"
                            min={0}
                            value={qcForm.rework_qty}
                            onChange={(e) => setQcForm({ ...qcForm, rework_qty: e.target.value })}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Recov.</label>
                          <input
                            type="number"
                            min={0}
                            value={qcForm.accepted_after_rework_qty}
                            onChange={(e) => setQcForm({ ...qcForm, accepted_after_rework_qty: e.target.value })}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Rew. Min</label>
                          <input
                            type="number"
                            min={0}
                            step="0.5"
                            value={qcForm.rework_minutes}
                            onChange={(e) => setQcForm({ ...qcForm, rework_minutes: e.target.value })}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Product</label>
                          <select
                            value={qcForm.product_id}
                            onChange={(e) => setQcForm({ ...qcForm, product_id: e.target.value })}
                            className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            <option value="">General / Optional</option>
                            {options.products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.product_name || p.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Work Order</label>
                          <select
                            value={qcForm.production_order_id}
                            onChange={(e) => setQcForm({ ...qcForm, production_order_id: e.target.value })}
                            className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            <option value="">None</option>
                            {options.work_orders.map((wo) => (
                              <option key={wo.id} value={wo.id}>
                                {wo.order_number || wo.wo_number || wo.work_order_number}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Responsible Op (Defect Source)</label>
                        <select
                          value={qcForm.responsible_operation_id}
                          onChange={(e) => setQcForm({ ...qcForm, responsible_operation_id: e.target.value })}
                          className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          <option value="">Same as Inspected Operation</option>
                          {options.operations.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-md"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Submit QC Inspection
                  </button>
                </form>
              )}

          <div className={`${canApproveQc ? 'xl:col-span-8' : 'xl:col-span-12'} space-y-4`}>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowFinalQcPanel((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  showFinalQcPanel
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <PackageCheck className="w-3.5 h-3.5" />
                Final Assembly QC Queue ({awaitingFinalQcCount})
              </button>
              <button
                type="button"
                onClick={async () => {
                  const next = !showPareto;
                  setShowPareto(next);
                  if (next) await loadPareto();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  showPareto
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Defect Pareto Analytics (30d)
              </button>
              {canApproveQc && (
                <button
                  type="button"
                  onClick={() => setShowDefectMaster((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                    showDefectMaster
                      ? 'bg-[#0084CC] text-white border-[#0084CC]'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Defect Reason Master ({defectReasons.length})
                </button>
              )}
            </div>

            {showFinalQcPanel && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Final Assembly Quality Inspection Queue</h4>
                    <p className="text-slate-500 dark:text-slate-400">
                      Approve assembled finished products directly into Finished Readiness.
                    </p>
                  </div>
                  <span className="font-mono text-slate-500">{finalQcQueue.length} batches</span>
                </div>
                {finalQcTarget && (
                  <form onSubmit={handleSubmitFinalAssemblyQc} className="p-3 rounded bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 space-y-2.5">
                    <div className="flex items-center justify-between font-bold text-sky-950 dark:text-sky-200">
                      <span>Final QC — {finalQcTarget.assembly_code} (Assembled: {finalQcTarget.assembled_qty})</span>
                      <button type="button" onClick={() => setFinalQcTarget(null)} className="text-slate-500">Close</button>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Approved *</label>
                        <input
                          type="number"
                          min={0}
                          required
                          value={finalQcForm.final_approved_qty}
                          onChange={(e) => setFinalQcForm({ ...finalQcForm, final_approved_qty: e.target.value })}
                          className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Rejected</label>
                        <input
                          type="number"
                          min={0}
                          value={finalQcForm.final_rejected_qty}
                          onChange={(e) => setFinalQcForm({ ...finalQcForm, final_rejected_qty: e.target.value })}
                          className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Rework Req.</label>
                        <input
                          type="number"
                          min={0}
                          value={finalQcForm.rework_required_qty}
                          onChange={(e) => setFinalQcForm({ ...finalQcForm, rework_required_qty: e.target.value })}
                          className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Notes</label>
                        <input
                          type="text"
                          value={finalQcForm.notes}
                          onChange={(e) => setFinalQcForm({ ...finalQcForm, notes: e.target.value })}
                          className="w-full px-2 py-1 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                        Submit Final QC
                      </button>
                    </div>
                  </form>
                )}
                {finalQcQueue.length === 0 ? (
                  <p className="py-4 text-center text-slate-500">No assembled batches queued for Final QC yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                    {finalQcQueue.map((fa) => (
                      <div key={fa.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{fa.assembly_code}</span>{' '}
                          <span className="text-slate-700 dark:text-slate-300">{fa.product_name || 'Product'}</span>
                          {fa.production_order_number && <span className="font-mono text-slate-400"> · {fa.production_order_number}</span>}
                          <div className="text-[11px] font-mono text-slate-500">
                            Assembled: {fa.assembled_qty} · Approved: {fa.final_approved_qty ?? 0} · Status: {fa.status}
                          </div>
                        </div>
                        {canApproveFinalQc && fa.status !== 'finished_approved' && (
                          <button
                            type="button"
                            onClick={() => {
                              setFinalQcTarget(fa);
                              setFinalQcForm({
                                final_approved_qty: String(fa.assembled_qty ?? 0),
                                final_rejected_qty: '0',
                                rework_required_qty: '0',
                                notes: '',
                              });
                            }}
                            className="px-2.5 py-1 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                          >
                            Inspect
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showDefectMaster && canApproveQc && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Defect Reason Master</h4>
                <form onSubmit={handleCreateDefectReason} className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
                  <input
                    type="text"
                    placeholder="Code (auto)"
                    value={newDefectForm.reason_code}
                    onChange={(e) => setNewDefectForm({ ...newDefectForm, reason_code: e.target.value })}
                    className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Defect name *"
                    value={newDefectForm.reason_name}
                    onChange={(e) => setNewDefectForm({ ...newDefectForm, reason_name: e.target.value })}
                    className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                  <select
                    value={newDefectForm.category}
                    onChange={(e) => setNewDefectForm({ ...newDefectForm, category: e.target.value })}
                    className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="Workmanship">Workmanship</option>
                    <option value="Material">Material</option>
                    <option value="Dimensional">Dimensional</option>
                    <option value="Surface / Finish">Surface / Finish</option>
                    <option value="Safety">Safety</option>
                  </select>
                  <select
                    value={newDefectForm.severity}
                    onChange={(e) => setNewDefectForm({ ...newDefectForm, severity: e.target.value })}
                    className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="minor">Minor</option>
                    <option value="major">Major</option>
                    <option value="critical">Critical</option>
                  </select>
                  <button type="submit" className="px-3 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                    Add Reason
                  </button>
                </form>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-40 overflow-y-auto text-xs">
                  {defectReasons.length === 0 ? (
                    <p className="py-3 text-center text-slate-500">No defect reasons configured yet.</p>
                  ) : (
                    defectReasons.map((dr) => (
                      <div key={dr.id} className="py-1.5 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{dr.reason_code}</span>{' '}
                          <span className="text-slate-900 dark:text-slate-100">{dr.reason_name}</span>{' '}
                          <span className="text-slate-500">({dr.category} · {dr.severity})</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleDefectReason(dr)}
                          className={`text-[11px] font-semibold ${dr.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`}
                        >
                          {dr.is_active ? 'Active' : 'Inactive'}
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {showPareto && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Defect Pareto &amp; Operation Attribution (Last {paretoData?.window_days || 30} Days)
                  </h4>
                  <span className="text-xs font-mono text-slate-500">Total Defects: {paretoData?.total_defect_qty ?? 0}</span>
                </div>
                {!paretoData || (paretoData.pareto || []).length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No rejected or rework defects recorded in the last 30 days.</p>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-2">
                      <div className="font-semibold text-slate-600 dark:text-slate-300 uppercase text-[11px]">Top Defect Reasons (Pareto)</div>
                      {(paretoData.pareto || []).slice(0, 8).map((p: any, idx: number) => (
                        <div key={`${p.defect_reason}-${idx}`} className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {p.defect_reason} <span className="text-slate-400">({p.defect_category})</span>
                            </span>
                            <span className="font-mono text-slate-700 dark:text-slate-300 shrink-0 ml-2">
                              {p.total_defect_qty} ({p.share_pct}% · Cum {p.cumulative_pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div className="h-full bg-rose-500 dark:bg-rose-400 rounded-full" style={{ width: `${Math.min(100, Number(p.share_pct || 0))}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-2">
                      <div className="font-semibold text-slate-600 dark:text-slate-300 uppercase text-[11px]">By Operation</div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(paretoData.by_operation || []).slice(0, 8).map((op: any) => (
                          <div key={op.operation_id} className="py-1.5 flex items-center justify-between">
                            <span className="text-slate-800 dark:text-slate-200">{op.operation_name}</span>
                            <span className="font-mono text-slate-600 dark:text-slate-300">
                              Defects {op.total_defect_qty} / {op.submitted_qty} ({op.defect_rate_pct}%)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {reworkTarget && (
              <form
                onSubmit={handleSubmitReworkUpdate}
                className="bg-amber-50/70 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 rounded-lg p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-950 dark:text-amber-200">
                    Rework Completion &amp; Reinspection — {reworkTarget.inspection_code} (Rework Pool: {reworkTarget.rework_qty})
                  </span>
                  <button type="button" onClick={() => setReworkTarget(null)} className="text-slate-600 dark:text-slate-300 font-semibold">Close</button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Accepted After Rework *</label>
                    <input
                      type="number"
                      min={0}
                      max={Number(reworkTarget.rework_qty || 0)}
                      required
                      value={reworkAcceptedQty}
                      onChange={(e) => setReworkAcceptedQty(e.target.value)}
                      className="w-full px-2.5 py-1.5 font-mono border border-amber-300 dark:border-amber-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Rejected After Rework</label>
                    <input
                      type="number"
                      min={0}
                      max={Number(reworkTarget.rework_qty || 0)}
                      value={reworkRejectedAfterQty}
                      onChange={(e) => setReworkRejectedAfterQty(e.target.value)}
                      className="w-full px-2.5 py-1.5 font-mono border border-amber-300 dark:border-amber-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Rework Minutes</label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={reworkMinutesInput}
                      onChange={(e) => setReworkMinutesInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 font-mono border border-amber-300 dark:border-amber-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-amber-900 dark:text-amber-200 mb-1">Remarks</label>
                    <input
                      type="text"
                      value={reworkRemarks}
                      onChange={(e) => setReworkRemarks(e.target.value)}
                      placeholder="Reinspection notes"
                      className="w-full px-2.5 py-1.5 border border-amber-300 dark:border-amber-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                    Complete Rework &amp; Reinspect
                  </button>
                </div>
              </form>
            )}

            {editQcTarget && (
              <form
                onSubmit={handleSaveEditQc}
                className="bg-sky-50/70 dark:bg-sky-950/30 border border-sky-300 dark:border-sky-800/70 rounded-lg p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sky-950 dark:text-sky-200">Edit Inspection — {editQcTarget.inspection_code}</span>
                  <button type="button" onClick={() => setEditQcTarget(null)} className="font-semibold text-slate-500">Close</button>
                </div>
                <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Submitted</label>
                    <input type="number" min={1} required value={editQcForm.submitted_qty} onChange={(e) => setEditQcForm({ ...editQcForm, submitted_qty: e.target.value })} className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Inspected</label>
                    <input type="number" min={0} required value={editQcForm.inspected_qty} onChange={(e) => setEditQcForm({ ...editQcForm, inspected_qty: e.target.value })} className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">1st Pass</label>
                    <input type="number" min={0} required value={editQcForm.first_pass_accepted_qty} onChange={(e) => setEditQcForm({ ...editQcForm, first_pass_accepted_qty: e.target.value })} className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Rejected</label>
                    <input type="number" min={0} value={editQcForm.rejected_qty} onChange={(e) => setEditQcForm({ ...editQcForm, rejected_qty: e.target.value })} className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Rework</label>
                    <input type="number" min={0} value={editQcForm.rework_qty} onChange={(e) => setEditQcForm({ ...editQcForm, rework_qty: e.target.value })} className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Recov.</label>
                    <input type="number" min={0} value={editQcForm.accepted_after_rework_qty} onChange={(e) => setEditQcForm({ ...editQcForm, accepted_after_rework_qty: e.target.value })} className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Inspection Date</label>
                    <input type="date" value={editQcForm.inspected_at} onChange={(e) => setEditQcForm({ ...editQcForm, inspected_at: e.target.value })} className="w-full px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Defect Reason</label>
                    <input type="text" value={editQcForm.defect_reason} onChange={(e) => setEditQcForm({ ...editQcForm, defect_reason: e.target.value })} className="w-full px-2 py-1 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-0.5">Remarks</label>
                    <input type="text" value={editQcForm.remarks} onChange={(e) => setEditQcForm({ ...editQcForm, remarks: e.target.value })} className="w-full px-2 py-1 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">Save Inspection Changes</button>
                </div>
              </form>
            )}

            {holdTarget && (
              <form
                onSubmit={handleHoldBatch}
                className="bg-rose-50/70 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/70 rounded-lg p-4 flex flex-wrap items-end gap-3 text-xs"
              >
                <div className="flex-1 min-w-[220px]">
                  <p className="font-bold text-rose-900 dark:text-rose-200 mb-1">Place Batch on QC Hold — {holdTarget.inspection_code}</p>
                  <input
                    type="text"
                    required
                    value={holdReason}
                    onChange={(e) => setHoldReason(e.target.value)}
                    placeholder="Mandatory QC hold reason *"
                    className="w-full px-2.5 py-1.5 border border-rose-300 dark:border-rose-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex gap-2">
                  <button type="submit" className="px-3 py-1.5 font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded">Place Hold</button>
                  <button type="button" onClick={() => setHoldTarget(null)} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300">Cancel</button>
                </div>
              </form>
            )}

            {releaseTarget && (
              <form
                onSubmit={handleReleaseBatch}
                className="bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800/70 rounded-lg p-4 flex flex-wrap items-end gap-3 text-xs"
              >
                <div className="flex-1 min-w-[220px]">
                  <p className="font-bold text-emerald-900 dark:text-emerald-200 mb-1">Release Batch from QC Hold — {releaseTarget.inspection_code}</p>
                  <input
                    type="text"
                    required
                    value={releaseNotes}
                    onChange={(e) => setReleaseNotes(e.target.value)}
                    placeholder="Authorized QC release notes *"
                    className="w-full px-2.5 py-1.5 border border-emerald-300 dark:border-emerald-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex gap-2">
                  <button type="submit" className="px-3 py-1.5 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded">Release Hold</button>
                  <button type="button" onClick={() => setReleaseTarget(null)} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300">Cancel</button>
                </div>
              </form>
            )}

            {attachmentTarget && (
              <div className="bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-800/70 rounded-lg p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100">
                    QC Evidence &amp; Photos — {attachmentTarget.inspection_code}
                  </h4>
                  <button type="button" onClick={() => setAttachmentTarget(null)} className="font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-slate-200">Close</button>
                </div>
                {canApproveQc && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      placeholder="Photo caption (optional)"
                      value={attachmentCaption}
                      onChange={(e) => setAttachmentCaption(e.target.value)}
                      className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingAttachment ? 'Uploading...' : 'Upload Image / PDF'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,application/pdf"
                        className="hidden"
                        disabled={uploadingAttachment}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadAttachment(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                )}
                {attachments.length === 0 ? (
                  <p className="text-slate-500 py-3 text-center">No evidence attachments uploaded for this inspection yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attachments.map((att) => (
                      <div key={att.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{att.original_filename}</div>
                          <div className="text-[11px] text-slate-500">
                            {att.mime_type} · {Math.round(Number(att.file_size_bytes || 0) / 1024)} KB
                            {att.caption ? ` · ${att.caption}` : ''}
                          </div>
                        </div>
                        <a
                          href={api.operationsEngine.getQualityAttachmentUrl(att.file_uid)}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                        >
                          View
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mr-2">Quality Inspection Ledger</h3>
                    {(['all', 'pending', 'accepted', 'rejected', 'rework', 'reinspected', 'completed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setQcWorkflowFilter(st)}
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border capitalize whitespace-nowrap shrink-0 transition-colors ${
                          qcWorkflowFilter === st
                            ? 'bg-[#0084CC] text-white border-[#0084CC]'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {filteredInspections.length} inspections
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      placeholder="Search inspection code, employee, operation, defect..."
                      value={qcSearch}
                      onChange={(e) => setQcSearch(e.target.value)}
                      className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  {(options.departments || []).length > 0 && (
                    <select
                      value={qcDeptFilter}
                      onChange={(e) => setQcDeptFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">All Departments</option>
                      {(options.departments || []).map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              {filteredInspections.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">No quality inspections match the current filters.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                        <th className="py-2.5 px-3">Code</th>
                        <th className="py-2.5 px-3">Employee / Operation</th>
                        <th className="py-2.5 px-3 text-right">Inspected</th>
                        <th className="py-2.5 px-3 text-right">Passed</th>
                        <th className="py-2.5 px-3 text-right">Rejected</th>
                        <th className="py-2.5 px-3 text-right">Rework / Recov.</th>
                        <th className="py-2.5 px-3 text-right">Final Acc.</th>
                        <th className="py-2.5 px-3 text-right">Quality %</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredInspections.map((q) => {
                        const isHeld = q.qc_hold_status === 'on_hold';
                        return (
                          <tr key={q.id} className={isHeld ? 'bg-rose-50/40 dark:bg-rose-950/20' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/60'}>
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              <div>{q.inspection_code}</div>
                              {q.inspected_at && (
                                <div className="text-[10px] text-slate-400 tabular-nums">
                                  {String(q.inspected_at).slice(0, 10)}
                                </div>
                              )}
                              <div className="text-[10px] font-bold uppercase text-slate-500">
                                {isHeld ? (
                                  <span className="text-rose-700 dark:text-rose-400">ON HOLD</span>
                                ) : (
                                  <span
                                    className={
                                      q.workflow_status === 'completed'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : q.workflow_status === 'rework'
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : q.workflow_status === 'rejected'
                                        ? 'text-rose-700 dark:text-rose-400'
                                        : 'text-sky-700 dark:text-sky-400'
                                    }
                                  >
                                    {q.workflow_status || 'accepted'}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {q.first_name} {q.last_name}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {q.operation_name}
                                {q.department_name ? ` · ${q.department_name}` : ''}
                                {q.product_name ? ` · ${q.product_name}` : ''}
                                {q.defect_reason ? ` · Defect: ${q.defect_reason}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {q.inspected_qty ?? q.submitted_qty}
                              {Number(q.pending_inspection_qty || 0) > 0 && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                  Pend: {q.pending_inspection_qty}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{q.first_pass_accepted_qty}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-700 dark:text-rose-300">{q.rejected_qty}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-300">
                              <div>{q.rework_qty} / {q.accepted_after_rework_qty}</div>
                              {Number(q.rework_minutes || 0) > 0 && (
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">{Number(q.rework_minutes).toFixed(0)}m</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {q.final_accepted_qty}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">
                              {Number(q.final_acceptance_pct || 0).toFixed(2)}%
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                              {canApproveQc && q.workflow_status !== 'completed' && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditQc(q)}
                                  className="inline-flex items-center gap-0.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit
                                </button>
                              )}
                              {canApproveQc && Number(q.rework_qty || 0) > 0 && q.workflow_status !== 'completed' && (
                                <button
                                  type="button"
                                  title="Complete Rework & Reinspect"
                                  onClick={() => {
                                    setReworkTarget(q);
                                    setReworkAcceptedQty(String(q.accepted_after_rework_qty || 0));
                                    setReworkRejectedAfterQty('0');
                                    setReworkMinutesInput(String(q.rework_minutes || 0));
                                    setReworkRemarks('');
                                  }}
                                  className="inline-flex items-center gap-0.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                                >
                                  <Wrench className="w-3 h-3" />
                                  Rework
                                </button>
                              )}
                              {canApproveFinalQc && !isHeld && q.workflow_status !== 'completed' && Number(q.pending_inspection_qty || 0) === 0 && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmApproveQc(q)}
                                  className="inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Approve
                                </button>
                              )}
                              {canApproveQc && (
                                isHeld ? (
                                  <button
                                    type="button"
                                    onClick={() => setReleaseTarget(q)}
                                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                                  >
                                    <Unlock className="w-3 h-3" />
                                    Release
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setHoldTarget(q)}
                                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:underline"
                                  >
                                    <Lock className="w-3 h-3" />
                                    Hold
                                  </button>
                                )
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenAttachments(q)}
                                className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                              >
                                <Paperclip className="w-3 h-3" />
                                Evidence
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenQcHistory(q)}
                                className="inline-flex items-center gap-0.5 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                              >
                                <History className="w-3 h-3" />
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
          </div>
        </div>
          </div>
        );
      })()}

      {subView === 'exceptions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setExcOnlyOpen(true)}
                className={`px-3 py-1.5 font-semibold rounded border ${
                  excOnlyOpen
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                }`}
              >
                Open Exceptions ({pendingExceptions.length})
              </button>
              <button
                type="button"
                onClick={() => setExcOnlyOpen(false)}
                className={`px-3 py-1.5 font-semibold rounded border ${
                  !excOnlyOpen
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                }`}
              >
                All Events ({hwEvents.length})
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowHwMappings((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Cpu className="w-3.5 h-3.5" />
                Hardware Mappings ({hwMappings.length})
              </button>
              {canHardwareTest && (
                <button
                  type="button"
                  onClick={() => setShowSimulator(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                >
                  <Radio className="w-3.5 h-3.5" />
                  Simulate Event (Software)
                </button>
              )}
            </div>
          </div>

          {showHwMappings && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Hardware Device Mappings</h4>
                  <p className="text-slate-500">Unique hardware ID to employee &amp; workstation registry (physical installation deferred).</p>
                </div>
                <button type="button" onClick={() => setShowHwMappings(false)} className="text-slate-500 font-semibold">Close</button>
              </div>
              {(canCorrectProduction || canAssign) && (
                <form onSubmit={handleCreateHwMapping} className="space-y-2">
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Hardware ID (e.g. HW-BTN-01) *"
                      value={hwMapForm.hardware_id}
                      onChange={(e) => setHwMapForm({ ...hwMapForm, hardware_id: e.target.value })}
                      className="px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                    <select
                      value={hwMapForm.device_type}
                      onChange={(e) => setHwMapForm({ ...hwMapForm, device_type: e.target.value })}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="IoT Button">IoT Button (HTTP)</option>
                      <option value="PLC Pulse">PLC Pulse Gateway</option>
                      <option value="Barcode Scanner">Barcode Trigger</option>
                      <option value="SIP Button">SIP Gateway Bridge</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Device Label"
                      value={hwMapForm.device_label}
                      onChange={(e) => setHwMapForm({ ...hwMapForm, device_label: e.target.value })}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                    <SearchableSelect
                      value={hwMapForm.employee_id}
                      clearable
                      onChange={(val) => setHwMapForm({ ...hwMapForm, employee_id: val ? String(val) : '' })}
                      options={employeeOptions}
                      placeholder="Assign Employee (Opt)"
                      searchPlaceholder="Search employee..."
                    />
                    <input
                      type="text"
                      placeholder="Workstation"
                      value={hwMapForm.workstation}
                      onChange={(e) => setHwMapForm({ ...hwMapForm, workstation: e.target.value })}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                    <SearchableSelect
                      value={hwMapForm.operation_id}
                      clearable
                      onChange={(val) => setHwMapForm({ ...hwMapForm, operation_id: val ? String(val) : '' })}
                      options={operationOptions}
                      placeholder="Default Operation (Opt)"
                      searchPlaceholder="Search operation..."
                    />
                    <select
                      value={hwMapForm.product_id}
                      onChange={(e) => setHwMapForm({ ...hwMapForm, product_id: e.target.value })}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Product (Optional)</option>
                      {options.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.product_name || p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={hwMapForm.production_order_id}
                      onChange={(e) => setHwMapForm({ ...hwMapForm, production_order_id: e.target.value })}
                      className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Work Order (Optional)</option>
                      {options.work_orders.map((wo) => (
                        <option key={wo.id} value={wo.id}>
                          {wo.order_number || wo.wo_number || wo.work_order_number}
                        </option>
                      ))}
                    </select>
                    <button type="submit" className="px-3 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                      Register Device
                    </button>
                  </div>
                </form>
              )}
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-44 overflow-y-auto">
                {hwMappings.length === 0 ? (
                  <p className="py-4 text-center text-slate-500">No explicit hardware device mappings registered yet.</p>
                ) : (
                  hwMappings.map((m) => (
                    <div key={m.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{m.hardware_id}</span>
                        {m.device_type && (
                          <span className="ml-1.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {m.device_type}
                          </span>
                        )}
                        {m.device_label && <span className="text-slate-500"> · {m.device_label}</span>}
                        <span className="text-slate-600 dark:text-slate-300">
                          {' '}— {m.first_name ? `${m.first_name} ${m.last_name} (${m.emp_id})` : 'Unmapped'}
                          {m.operation_name ? ` · ${m.operation_name}` : ''}
                          {m.product_name ? ` · ${m.product_name}` : ''}
                          {m.production_order_number ? ` · ${m.production_order_number}` : ''}
                          {m.workstation ? ` · ${m.workstation}` : ''}
                          {m.last_seen_at ? ` · Seen ${new Date(m.last_seen_at).toLocaleTimeString()}` : ''}
                        </span>
                      </div>
                      {(canCorrectProduction || canAssign) && (
                        <button
                          type="button"
                          onClick={() => handleToggleHwMapping(m)}
                          className={`font-semibold ${m.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`}
                        >
                          {m.is_active ? 'Active' : 'Inactive'}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Resolve Exception Slide-Over Drawer rendered at bottom of component */}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {excOnlyOpen ? 'Supervisor Hardware Exception Queue' : 'Hardware Ingestion Feed & Exception Queue'}
              </h3>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{displayedHwEvents.length} events</span>
            </div>
            {displayedHwEvents.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {excOnlyOpen ? 'No open hardware exceptions requiring supervisor action.' : 'No hardware events recorded yet.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                      <th className="py-2.5 px-3">Timestamp</th>
                      <th className="py-2.5 px-3">Hardware / Employee</th>
                      <th className="py-2.5 px-3">Operation / Reason</th>
                      <th className="py-2.5 px-3 text-center">LED / Cycle</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {displayedHwEvents.map((ev) => {
                      const isExc = EXCEPTION_STATUSES.has(String(ev.processing_status || ''));
                      const ledColor = ev.led_indicator || (ev.processing_status === 'accepted' || ev.processing_status === 'resolved_accepted' || ev.processing_status === 'test_event' ? 'green' : 'red');
                      return (
                        <tr key={ev.id} className={isExc ? 'bg-amber-50/40 dark:bg-amber-950/30' : ''}>
                          <td className="py-2.5 px-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                            <div>{new Date(ev.event_timestamp).toLocaleString()}</div>
                            {ev.is_test_event && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.2 text-[10px] font-bold uppercase rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                                TEST MODE
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">{ev.hardware_id}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {ev.first_name ? `${ev.first_name} ${ev.last_name}` : ev.emp_id || 'Unmapped'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-700 dark:text-slate-300">
                            <div>{ev.operation_name || <span className="text-amber-700 dark:text-amber-300 font-semibold">Pending Review</span>}</div>
                            {ev.exception_reason && <div className="text-[11px] text-slate-500 truncate max-w-xs">{ev.exception_reason}</div>}
                          </td>
                          <td className="py-2.5 px-3 text-center text-xs whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                ledColor === 'green'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                              }`}
                            >
                              <span className={`w-2 h-2 rounded-full ${ledColor === 'green' ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                              {ledColor} LED
                            </span>
                            {ev.actual_duration_seconds !== undefined && ev.actual_duration_seconds !== null && (
                              <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                                {formatCycleSecs(ev.actual_duration_seconds)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{ev.quantity}</td>
                          <td className="py-2.5 px-3 text-xs font-semibold uppercase text-slate-700 dark:text-slate-300">
                            {String(ev.processing_status || '').replace(/_/g, ' ')}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                            {isExc && canCorrectProduction && (
                              <>
                                <button onClick={() => handleOpenResolveException(ev)} className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  Resolve
                                </button>
                                <button onClick={() => handleRetryException(ev)} className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline">
                                  <RotateCcw className="w-3 h-3" />
                                  Retry
                                </button>
                              </>
                            )}
                            <button onClick={() => handleOpenExcHistory(ev)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
                              <History className="w-3.5 h-3.5" />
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
        </div>
      )}

      {subView === 'downtime_tasks' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Production Downtime Tracking</h3>
                <p className="text-xs text-slate-500">Overlapping intervals are automatically merged to prevent double working-time deduction.</p>
              </div>
              {canRecordDowntime && (
                <div className="flex items-center gap-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setDtMode('start')}
                    className={`px-2.5 py-1 font-semibold rounded border ${dtMode === 'start' ? 'bg-[#0084CC] text-white border-[#0084CC]' : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
                  >
                    Start Active
                  </button>
                  <button
                    type="button"
                    onClick={() => setDtMode('manual')}
                    className={`px-2.5 py-1 font-semibold rounded border ${dtMode === 'manual' ? 'bg-[#0084CC] text-white border-[#0084CC]' : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
                  >
                    Manual Log
                  </button>
                </div>
              )}
            </div>

            {canRecordDowntime && (
              <form onSubmit={handleCreateDowntime} className="grid grid-cols-2 md:grid-cols-3 gap-2.5 text-xs">
                <select
                  value={dtForm.scope_type}
                  onChange={(e) => setDtForm({ ...dtForm, scope_type: e.target.value as any })}
                  className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="employee">Scope: Employee</option>
                  <option value="workstation">Scope: Shared Workstation</option>
                  <option value="department">Scope: Department / Line</option>
                </select>
                {dtForm.scope_type === 'employee' && (
                  <SearchableSelect
                    value={dtForm.employee_id}
                    onChange={(val) => setDtForm({ ...dtForm, employee_id: val ? String(val) : '' })}
                    options={employeeOptions}
                    placeholder="Select Employee..."
                    searchPlaceholder="Search employee..."
                  />
                )}
                {dtForm.scope_type === 'workstation' && (
                  <input
                    type="text"
                    required
                    placeholder="Workstation (e.g. LINE-1-STN-04) *"
                    value={dtForm.workstation}
                    onChange={(e) => setDtForm({ ...dtForm, workstation: e.target.value })}
                    className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                )}
                {dtForm.scope_type === 'department' && (
                  <select
                    value={dtForm.department_id}
                    onChange={(e) => setDtForm({ ...dtForm, department_id: e.target.value })}
                    className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="">Select Department...</option>
                    {(options.departments || []).map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                )}
                <select
                  value={dtForm.downtime_category}
                  onChange={(e) => setDtForm({ ...dtForm, downtime_category: e.target.value as any })}
                  className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="unplanned">Unplanned</option>
                  <option value="planned">Planned</option>
                </select>
                <select
                  value={dtForm.downtime_type}
                  onChange={(e) => setDtForm({ ...dtForm, downtime_type: e.target.value })}
                  className="px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="machine_breakdown">Machine Breakdown</option>
                  <option value="power_outage">Power Outage</option>
                  <option value="material_shortage">Material Shortage</option>
                  <option value="tool_die_change">Tool / Die Change</option>
                  <option value="quality_hold">Quality Hold</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="changeover">Changeover</option>
                  <option value="meeting_training">Meeting / Training</option>
                  <option value="other">Other</option>
                </select>
                {dtMode === 'manual' && (
                  <input
                    type="number"
                    min={1}
                    required={!(dtForm.start_at && dtForm.end_at)}
                    placeholder="Duration (min) *"
                    value={dtForm.duration_minutes}
                    onChange={(e) => setDtForm({ ...dtForm, duration_minutes: e.target.value })}
                    className="px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                )}
                <input
                  type="text"
                  required
                  placeholder="Downtime details / root cause *"
                  value={dtForm.reason}
                  onChange={(e) => setDtForm({ ...dtForm, reason: e.target.value })}
                  className={`${dtMode === 'manual' ? 'col-span-2 md:col-span-1' : 'col-span-2'} px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100`}
                />
                {dtMode === 'manual' && (
                  <div className="col-span-2 md:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Start Time (Optional)</label>
                      <input
                        type="datetime-local"
                        value={dtForm.start_at}
                        onChange={(e) => setDtForm({ ...dtForm, start_at: e.target.value })}
                        className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">End Time (Optional — overrides duration)</label>
                      <input
                        type="datetime-local"
                        value={dtForm.end_at}
                        onChange={(e) => setDtForm({ ...dtForm, end_at: e.target.value })}
                        className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                )}
                {dtForm.scope_type !== 'employee' && (
                  <div className="col-span-2 md:col-span-3 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => setShowAffectedEmployees((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                    >
                      {showAffectedEmployees ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      Tag Specific Affected Employees ({dtForm.affected_employee_ids.length} selected — optional)
                    </button>
                    {showAffectedEmployees && (
                      <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1 p-2 border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-950/50">
                        {options.employees.map((emp) => {
                          const idNum = Number(emp.id);
                          const checked = dtForm.affected_employee_ids.includes(idNum);
                          return (
                            <label key={emp.id} className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setDtForm({
                                    ...dtForm,
                                    affected_employee_ids: checked
                                      ? dtForm.affected_employee_ids.filter((id) => id !== idNum)
                                      : [...dtForm.affected_employee_ids, idNum],
                                  })
                                }
                              />
                              <span className="truncate">{emp.emp_id} — {emp.first_name} {emp.last_name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                <button type="submit" className="col-span-2 md:col-span-3 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                  <Clock className="w-3.5 h-3.5" />
                  {dtMode === 'start' ? 'Start Active Downtime' : 'Record Completed Downtime'}
                </button>
              </form>
            )}

            {editDtTarget && (
              <form onSubmit={handleSaveEditDowntime} className="p-3 rounded bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 space-y-2 text-xs">
                <div className="flex items-center justify-between font-bold text-sky-950 dark:text-sky-200">
                  <span>Edit Downtime {editDtTarget.downtime_code}</span>
                  <button type="button" onClick={() => setEditDtTarget(null)}>Close</button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select value={editDtForm.downtime_category} onChange={(e) => setEditDtForm({ ...editDtForm, downtime_category: e.target.value as any })} className="px-2 py-1 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                    <option value="unplanned">Unplanned</option>
                    <option value="planned">Planned</option>
                  </select>
                  <input type="number" min={1} value={editDtForm.duration_minutes} onChange={(e) => setEditDtForm({ ...editDtForm, duration_minutes: e.target.value })} className="px-2 py-1 font-mono border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                  <input type="text" value={editDtForm.reason} onChange={(e) => setEditDtForm({ ...editDtForm, reason: e.target.value })} className="px-2 py-1 border border-sky-300 dark:border-sky-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
                </div>
                <div className="flex justify-end">
                  <button type="submit" className="px-3 py-1 font-semibold text-white bg-[#0084CC] rounded">Save</button>
                </div>
              </form>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {downtimeLogs.length === 0 ? (
                <p className="py-6 text-center text-slate-500 dark:text-slate-400">No downtime logs recorded.</p>
              ) : (
                downtimeLogs.slice(0, 20).map((d) => {
                  const isActive = d.status === 'active' || !d.end_at;
                  return (
                    <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{d.downtime_code}</span>
                          <span className="text-slate-700 dark:text-slate-300 capitalize">{String(d.downtime_type || '').replace(/_/g, ' ')}</span>
                          <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {d.downtime_category || 'unplanned'} · {d.scope_type || 'employee'}
                          </span>
                          <span
                            className={`text-[10px] uppercase font-bold ${
                              isActive
                                ? 'text-amber-600 dark:text-amber-400'
                                : d.status === 'approved' || d.is_approved
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : d.status === 'rejected'
                                ? 'text-rose-600'
                                : 'text-sky-600'
                            }`}
                          >
                            {isActive ? 'ACTIVE' : d.status || (d.is_approved ? 'approved' : 'pending')}
                          </span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          {d.workstation ? `[${d.workstation}] ` : ''}
                          {d.reason || d.notes}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {isActive ? 'Running' : `${Number(d.duration_minutes || 0).toFixed(0)}m`}
                        </span>
                        {isActive && canRecordDowntime && (
                          <button
                            type="button"
                            onClick={() => handleEndDowntime(d)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded"
                          >
                            <StopCircle className="w-3 h-3" />
                            End
                          </button>
                        )}
                        {!isActive && canApproveDowntime && d.status === 'pending_approval' && (
                          <>
                            <button type="button" onClick={() => handleApproveDowntime(d, 'approve')} className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline">
                              Approve
                            </button>
                            <button type="button" onClick={() => handleApproveDowntime(d, 'reject')} className="text-rose-600 dark:text-rose-400 font-semibold hover:underline">
                              Reject
                            </button>
                          </>
                        )}
                        {canRecordDowntime && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditDtTarget(d);
                              setEditDtForm({
                                downtime_type: d.downtime_type || 'machine_breakdown',
                                downtime_category: d.downtime_category === 'planned' ? 'planned' : 'unplanned',
                                duration_minutes: String(d.duration_minutes || 30),
                                workstation: d.workstation || '',
                                reason: d.reason || '',
                              });
                            }}
                            className="text-slate-500 hover:text-[#0084CC]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Optional Task Timers</h3>
            {canAssign && (
              <form onSubmit={handleStartTask} className="grid grid-cols-2 gap-3">
                <select required value={taskForm.employee_id} onChange={(e) => setTaskForm({ ...taskForm, employee_id: e.target.value })} className="px-2.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  <option value="">Employee *</option>
                  {options.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.emp_id} — {e.first_name} {e.last_name}
                    </option>
                  ))}
                </select>
                <select required value={taskForm.operation_id} onChange={(e) => setTaskForm({ ...taskForm, operation_id: e.target.value })} className="px-2.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  <option value="">Operation *</option>
                  {options.operations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className="col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded">
                  <PlayCircle className="w-3.5 h-3.5" />
                  Start Tracked Task
                </button>
              </form>
            )}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {taskSessions.length === 0 ? (
                <p className="py-6 text-center text-slate-500 dark:text-slate-400">No tracked task sessions yet.</p>
              ) : (
                taskSessions.slice(0, 12).map((ts) => (
                  <div key={ts.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {ts.session_code} · {ts.first_name} {ts.last_name} ({ts.operation_name})
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        Status: {ts.status} · Qty: {ts.completed_qty}
                      </div>
                    </div>
                    {canAssign && ts.status !== 'completed' && (
                      <div className="flex items-center gap-2">
                        {ts.status === 'running' ? (
                          <button onClick={async () => { await api.operationsEngine.actionTaskSession(ts.id, 'pause'); await loadAll(); }} className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-semibold hover:underline">
                            <PauseCircle className="w-3.5 h-3.5" />
                            Pause
                          </button>
                        ) : (
                          <button onClick={async () => { await api.operationsEngine.actionTaskSession(ts.id, 'resume'); await loadAll(); }} className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold hover:underline">
                            <PlayCircle className="w-3.5 h-3.5" />
                            Resume
                          </button>
                        )}
                        <button onClick={async () => { await api.operationsEngine.actionTaskSession(ts.id, 'complete', { completed_qty: 1 }); await loadAll(); }} className="inline-flex items-center gap-1 text-[#0084CC] dark:text-sky-400 font-semibold hover:underline">
                          <CheckSquare className="w-3.5 h-3.5" />
                          Complete (+1)
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Software Hardware Event Simulator Modal */}
      {showSimulator && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form onSubmit={handleSimulateHwEvent} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3 shadow-xl text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Hardware Button Test &amp; Simulator</h3>
                <p className="text-slate-500">Test hardware signal ingestion &amp; LED feedback safely.</p>
              </div>
              <button type="button" onClick={() => { setShowSimulator(false); setSimLedResult(null); }} className="text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
            </div>
            {simLedResult && (
              <div
                className={`p-3 rounded-lg border flex items-start gap-2.5 ${
                  simLedResult.led_indicator === 'green'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                }`}
              >
                <span className={`w-3 h-3 rounded-full mt-0.5 shrink-0 ${simLedResult.led_indicator === 'green' ? 'bg-emerald-500' : 'bg-rose-600'}`} />
                <div>
                  <div className="font-bold uppercase">{simLedResult.led_indicator} LED</div>
                  <div>{simLedResult.led_reason}</div>
                </div>
              </div>
            )}
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Hardware ID *</label>
              <input type="text" required placeholder="e.g. HW-BTN-01" value={simForm.hardware_id} onChange={(e) => setSimForm({ ...simForm, hardware_id: e.target.value })} className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Quantity (Locked to 1 in Button Mode)</label>
                <input
                  type="number"
                  min={1}
                  disabled={simForm.enforce_work_cycle}
                  value={simForm.enforce_work_cycle ? '1' : simForm.quantity}
                  onChange={(e) => setSimForm({ ...simForm, quantity: e.target.value })}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 disabled:opacity-60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Event Timestamp (Opt)</label>
                <input type="datetime-local" value={simForm.event_timestamp} onChange={(e) => setSimForm({ ...simForm, event_timestamp: e.target.value })} className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Sequence # (Optional Replay Guard)</label>
              <input type="number" min={1} placeholder="e.g. 101" value={simForm.sequence_number} onChange={(e) => setSimForm({ ...simForm, sequence_number: e.target.value })} className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Work Order (Optional)</label>
              <select value={simForm.production_order_id} onChange={(e) => setSimForm({ ...simForm, production_order_id: e.target.value })} className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                <option value="">From Active Assignment</option>
                {options.work_orders.map((w) => (
                  <option key={w.id} value={w.id}>{w.order_number || w.wo_number || w.work_order_number}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <label className="flex items-start gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={simForm.test_mode}
                  onChange={(e) => setSimForm({ ...simForm, test_mode: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  <strong>Isolated Test Mode</strong> — verify button connectivity &amp; LED without incrementing <code className="font-mono">completed_qty</code> or closing active work cycles
                </span>
              </label>
              <label className="flex items-start gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={simForm.enforce_work_cycle}
                  onChange={(e) => setSimForm({ ...simForm, enforce_work_cycle: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  <strong>Enforce Phase 3 Hardware Mode</strong> — 1 unit per press, 30s bounce protection &amp; strict running work cycle check
                </span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setShowSimulator(false); setSimLedResult(null); }} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300">Close</button>
              <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                {simForm.test_mode ? 'Run Hardware Test' : 'Send Work Completion'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Assign Employee to Operation Modal (Simplified Default + Progressive Disclosure) */}
      {showAssignModal && canAssign && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAssignment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-3.5 shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Assign Operation</h3>
                <p className="text-slate-500 dark:text-slate-400">Assign an active employee to a compatible operation and target.</p>
              </div>
              <button type="button" onClick={() => setShowAssignModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            {(options.departments || []).length > 0 && (
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Department</label>
                <select
                  value={assignModalDeptId}
                  onChange={(e) => {
                    setAssignModalDeptId(e.target.value);
                    setAssignForm((prev) => ({ ...prev, employee_id: '', operation_id: '' }));
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">All Departments</option>
                  {(options.departments || []).map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Employee *</label>
              <SearchableSelect
                value={assignForm.employee_id}
                onChange={(val) => {
                  const empIdStr = val ? String(val) : '';
                  const empRecord = options.employees.find((emp) => String(emp.id) === empIdStr);
                  if (!assignModalDeptId && empRecord?.department_id) {
                    setAssignModalDeptId(String(empRecord.department_id));
                  }
                  setAssignForm((prev) => ({ ...prev, employee_id: empIdStr }));
                }}
                options={assignModalEmployeeOptions}
                placeholder="Select active employee..."
                searchPlaceholder="Search employee ID, name, or HW ID..."
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Operation *</label>
              <SearchableSelect
                value={assignForm.operation_id}
                onChange={(val) => setAssignForm({ ...assignForm, operation_id: val ? String(val) : '' })}
                options={assignModalOperationOptions}
                placeholder="Select operation..."
                searchPlaceholder="Search operation code or name..."
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Target Quantity</label>
                <input
                  type="number"
                  min={1}
                  placeholder="Auto from Std"
                  value={assignForm.daily_target}
                  onChange={(e) => setAssignForm({ ...assignForm, daily_target: e.target.value })}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Priority</label>
                <select
                  value={assignForm.priority}
                  onChange={(e) => setAssignForm({ ...assignForm, priority: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Assignment Date</label>
                <input
                  type="date"
                  value={assignForm.assignment_date}
                  onChange={(e) => setAssignForm({ ...assignForm, assignment_date: e.target.value })}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Remarks</label>
              <input
                type="text"
                placeholder="Optional supervisor instructions or notes"
                value={assignForm.notes}
                onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })}
                className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowAssignAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
            >
              {showAssignAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              Schedule, Shift &amp; Workstation
            </button>

            {showAssignAdvanced && (
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Shift</label>
                    <select
                      value={assignForm.shift_id}
                      onChange={(e) => setAssignForm({ ...assignForm, shift_id: e.target.value })}
                      className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Default 480m</option>
                      {options.shifts.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.available_productive_minutes}m)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Workstation</label>
                    <input
                      type="text"
                      placeholder="LINE-1-STN-04"
                      value={assignForm.workstation}
                      onChange={(e) => setAssignForm({ ...assignForm, workstation: e.target.value })}
                      className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Product</label>
                    <select
                      value={assignForm.product_id}
                      onChange={(e) => setAssignForm({ ...assignForm, product_id: e.target.value })}
                      className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">General / All Products</option>
                      {options.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.product_name || p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Work Order</label>
                    <select
                      value={assignForm.production_order_id}
                      onChange={(e) => setAssignForm({ ...assignForm, production_order_id: e.target.value })}
                      className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Optional</option>
                      {options.work_orders.map((wo) => (
                        <option key={wo.id} value={wo.id}>
                          {wo.order_number || wo.wo_number || wo.work_order_number}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Start Date/Time</label>
                    <input
                      type="datetime-local"
                      value={assignForm.start_at}
                      onChange={(e) => setAssignForm({ ...assignForm, start_at: e.target.value })}
                      className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">End Date/Time</label>
                    <input
                      type="datetime-local"
                      value={assignForm.end_at}
                      onChange={(e) => setAssignForm({ ...assignForm, end_at: e.target.value })}
                      className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Supervisor (Optional)</label>
                  <input
                    type="text"
                    placeholder="Line Supervisor Name"
                    value={assignForm.supervisor_name}
                    onChange={(e) => setAssignForm({ ...assignForm, supervisor_name: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 pt-1">
              <input
                type="checkbox"
                checked={assignForm.close_previous_active}
                onChange={(e) => setAssignForm({ ...assignForm, close_previous_active: e.target.checked })}
              />
              Automatically close employee&apos;s prior active assignment (uncheck to reject overlaps)
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => setShowAssignModal(false)} className="px-3.5 py-2 font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!assignForm.employee_id || !assignForm.operation_id}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] disabled:opacity-50 rounded-lg"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Assign Operation
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Hardware Exception Resolution Slide-Over Drawer */}
      {resolvingEvt && canCorrectProduction && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-md h-full p-5 overflow-y-auto space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Resolve Hardware Exception</h3>
                <p className="font-mono text-[11px] text-slate-500">{resolvingEvt.event_uid} · HW {resolvingEvt.hardware_id}</p>
              </div>
              <button type="button" onClick={() => setResolvingEvt(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-1">
              <div className="flex items-center justify-between font-semibold text-amber-900 dark:text-amber-200">
                <span className="uppercase">{resolvingEvt.processing_status}</span>
                <span className="font-mono">Qty: {resolvingEvt.quantity}</span>
              </div>
              <p className="text-amber-800 dark:text-amber-300">{resolvingEvt.exception_reason || 'Manual review required.'}</p>
              <div className="text-[11px] font-mono text-slate-500">
                Timestamp: {resolvingEvt.event_timestamp ? new Date(resolvingEvt.event_timestamp).toLocaleString() : '—'}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Employee {!resolvingEvt.employee_id ? '*' : '(Optional Override)'}
                </label>
                <SearchableSelect
                  value={resolveEmpId}
                  onChange={(val) => setResolveEmpId(val ? String(val) : '')}
                  options={employeeOptions}
                  placeholder="Select employee to credit..."
                  searchPlaceholder="Search employee ID or name..."
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Operation *</label>
                <SearchableSelect
                  value={resolveOpId}
                  onChange={(val) => setResolveOpId(val ? String(val) : '')}
                  options={operationOptions}
                  placeholder="Select operation..."
                  searchPlaceholder="Search operation code or name..."
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Product (Opt)</label>
                  <select value={resolveProductId} onChange={(e) => setResolveProductId(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                    <option value="">Optional</option>
                    {options.products.map((p) => (
                      <option key={p.id} value={p.id}>{p.product_name || p.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Work Order (Opt)</label>
                  <select value={resolveOrderId} onChange={(e) => setResolveOrderId(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                    <option value="">Optional</option>
                    {options.work_orders.map((w) => (
                      <option key={w.id} value={w.id}>{w.order_number || w.wo_number || w.work_order_number}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Workstation (Opt)</label>
                <input
                  type="text"
                  placeholder="e.g. LINE-1-STN-04"
                  value={resolveWorkstation}
                  onChange={(e) => setResolveWorkstation(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={resolveUpdateMapping}
                  onChange={(e) => setResolveUpdateMapping(e.target.checked)}
                />
                Also update/create Hardware Device Mapping for future triggers
              </label>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Audit Resolution Notes *</label>
                <textarea
                  rows={2}
                  required
                  placeholder="Explain supervisor verification or discard reason..."
                  value={resolveNotes}
                  onChange={(e) => setResolveNotes(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleResolveException('resolve_accept')}
                className="w-full px-4 py-2 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-lg"
              >
                Assign &amp; Credit Production
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!resolveNotes.trim()) {
                    setError('Resolution notes are mandatory before discarding an exception.');
                    return;
                  }
                  setConfirmDiscardEvt(true);
                }}
                className="w-full px-4 py-2 font-semibold text-rose-700 dark:text-rose-300 bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800/70 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-lg"
              >
                Discard Invalid Trigger
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialogs for Irreversible Actions */}
      <ConfirmationDialog
        isOpen={Boolean(confirmApproveQc)}
        onClose={() => setConfirmApproveQc(null)}
        onConfirm={async () => {
          const target = confirmApproveQc;
          setConfirmApproveQc(null);
          if (target) await handleApproveQcInspection(target);
        }}
        title="Final Approve Quality Inspection"
        message={
          confirmApproveQc
            ? `Final approve inspection ${confirmApproveQc.inspection_code} (${confirmApproveQc.final_accepted_qty} accepted units)? Once completed, this record is locked against further edits for audit integrity.`
            : ''
        }
        confirmLabel="Final Approve & Lock"
      />

      <ConfirmationDialog
        isOpen={confirmDiscardEvt && Boolean(resolvingEvt)}
        onClose={() => setConfirmDiscardEvt(false)}
        onConfirm={() => handleResolveException('discard')}
        title="Discard Hardware Exception"
        message={
          resolvingEvt
            ? `Permanently discard hardware trigger ${resolvingEvt.event_uid} (HW ${resolvingEvt.hardware_id}, Qty ${resolvingEvt.quantity})? Discarded triggers cannot be credited to production later.`
            : ''
        }
        confirmLabel="Discard Permanently"
        isDestructive
      />

      {/* Reusable History Drawer (Assignments / Exceptions / Quality) */}
      {(assignHistoryTarget || excHistoryTarget || qcHistoryTarget) && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-md h-full p-5 overflow-y-auto space-y-3 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {assignHistoryTarget
                    ? `Assignment History — ${assignHistoryTarget.assignment_code}`
                    : excHistoryTarget
                    ? `Exception Resolution History — ${excHistoryTarget.event_uid}`
                    : `Quality Audit History — ${qcHistoryTarget?.inspection_code}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAssignHistoryTarget(null);
                  setExcHistoryTarget(null);
                  setQcHistoryTarget(null);
                }}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {(assignHistoryTarget ? assignHistoryRows : excHistoryTarget ? excHistoryRows : qcHistoryRows).length === 0 ? (
              <p className="py-6 text-center text-slate-500">No history entries recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {(assignHistoryTarget ? assignHistoryRows : excHistoryTarget ? excHistoryRows : qcHistoryRows).map((row: any) => (
                  <div key={row.id} className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-1">
                    <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-200">
                      <span className="uppercase">{row.action}</span>
                      {(row.previous_status || row.new_status) && (
                        <span className="font-mono text-[11px] text-slate-500">
                          {row.previous_status ? `${row.previous_status} → ` : ''}{row.new_status || ''}
                        </span>
                      )}
                    </div>
                    {(row.reason || row.resolution_notes) && (
                      <p className="text-slate-600 dark:text-slate-300">{row.reason || row.resolution_notes}</p>
                    )}
                    <div className="text-[11px] font-mono text-slate-400">
                      {row.changed_by || row.resolved_by || row.actor_email || 'system'} ·{' '}
                      {row.created_at ? new Date(row.created_at).toLocaleString() : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
