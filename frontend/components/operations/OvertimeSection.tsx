import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api';
import {
  Clock,
  Plus,
  Settings,
  CheckCircle2,
  XCircle,
  History,
  FileSpreadsheet,
  FileText,
  AlertCircle,
  Play,
  X,
  RefreshCw,
} from 'lucide-react';

interface OvertimeSectionProps {
  options: {
    departments: any[];
    employees: any[];
    operations: any[];
    products: any[];
    work_orders: any[];
    shifts: any[];
  };
  canManageOvertime: boolean;
  canRequestOvertime: boolean;
  canApproveOvertime: boolean;
  canExport: boolean;
}

const STATUS_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  requested: 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  approved: 'bg-sky-50 text-[#0084CC] border border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
  in_progress: 'bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60',
  completed: 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
  rejected: 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
  cancelled: 'bg-slate-100 text-slate-500 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
};

const TIMING_LABELS: Record<string, string> = {
  before_shift: 'Before Shift',
  after_shift: 'After Shift',
  overnight: 'Overnight',
  non_working_day: 'Non-Working Day',
};

export const OvertimeSection: React.FC<OvertimeSectionProps> = ({
  options,
  canManageOvertime,
  canRequestOvertime,
  canApproveOvertime,
  canExport,
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);

  const [records, setRecords] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [report, setReport] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState(weekAgo);
  const [dateTo, setDateTo] = useState(today);
  const [viewMode, setViewMode] = useState<'records' | 'analytics'>('records');

  // Modals / Drawers
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<any | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<{ record: any; action: 'approve' | 'reject' | 'cancel' } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [actualTarget, setActualTarget] = useState<any | null>(null);
  const [actualForm, setActualForm] = useState({
    actual_start_at: '',
    actual_end_at: '',
    overtime_downtime_minutes: '0',
    mark_completed: true,
    notes: '',
  });
  const [historyTarget, setHistoryTarget] = useState<any | null>(null);
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

  const [reqForm, setReqForm] = useState({
    employee_id: '',
    shift_id: '',
    operation_id: '',
    product_id: '',
    production_order_id: '',
    workstation: '',
    policy_id: '',
    overtime_date: today,
    overtime_type: 'planned' as 'planned' | 'emergency',
    timing_category: 'after_shift' as 'before_shift' | 'after_shift' | 'overnight' | 'non_working_day',
    planned_start_at: `${today}T18:00`,
    planned_end_at: `${today}T20:00`,
    incentive_multiplier: '',
    is_post_work_emergency: false,
    reason: '',
  });

  const [policyForm, setPolicyForm] = useState({
    policy_name: '',
    description: '',
    require_pre_approval: true,
    allow_emergency_post_approval: true,
    min_overtime_minutes: '30',
    max_daily_overtime_minutes: '',
    max_weekly_overtime_minutes: '',
    default_incentive_multiplier: '',
    include_in_normal_score: false,
    is_active: true,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [recRes, polRes, repRes] = await Promise.all([
      api.operationsEngine.listOvertimeRecords({
        status: statusFilter !== 'all' ? statusFilter : undefined,
        overtime_type: typeFilter !== 'all' ? typeFilter : undefined,
        start_date: dateFrom || undefined,
        end_date: dateTo || undefined,
      }),
      api.operationsEngine.listOvertimePolicies(),
      api.operationsEngine.getOvertimeReports({
        start_date: dateFrom || today,
        end_date: dateTo || today,
      }),
    ]);
    if (recRes.success && Array.isArray(recRes.data)) setRecords(recRes.data);
    else if (!recRes.success) setError(recRes.message || 'Unable to load overtime records.');
    if (polRes.success && Array.isArray(polRes.data)) setPolicies(polRes.data);
    if (repRes.success && repRes.data) setReport(repRes.data);
    setLoading(false);
  }, [statusFilter, typeFilter, dateFrom, dateTo, today]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!reqForm.employee_id || !reqForm.planned_start_at || !reqForm.planned_end_at) {
      setError('Employee, start date/time, and end date/time are required.');
      return;
    }
    const res = await api.operationsEngine.createOvertimeRecord({
      employee_id: Number(reqForm.employee_id),
      shift_id: reqForm.shift_id ? Number(reqForm.shift_id) : null,
      operation_id: reqForm.operation_id ? Number(reqForm.operation_id) : null,
      product_id: reqForm.product_id ? Number(reqForm.product_id) : null,
      production_order_id: reqForm.production_order_id ? Number(reqForm.production_order_id) : null,
      workstation: reqForm.workstation.trim() || undefined,
      policy_id: reqForm.policy_id ? Number(reqForm.policy_id) : null,
      overtime_date: reqForm.overtime_date,
      overtime_type: reqForm.overtime_type,
      timing_category: reqForm.timing_category,
      planned_start_at: new Date(reqForm.planned_start_at).toISOString(),
      planned_end_at: new Date(reqForm.planned_end_at).toISOString(),
      incentive_multiplier: reqForm.incentive_multiplier ? Number(reqForm.incentive_multiplier) : null,
      is_post_work_emergency: reqForm.overtime_type === 'emergency' && reqForm.is_post_work_emergency,
      reason: reqForm.reason.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Failed to submit overtime request.');
      return;
    }
    setNotice(res.message || `Overtime ${res.data?.overtime_code || ''} created.`);
    setShowRequestModal(false);
    setReqForm({
      ...reqForm,
      employee_id: '',
      workstation: '',
      reason: '',
      is_post_work_emergency: false,
    });
    await loadAll();
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      policy_name: policyForm.policy_name.trim(),
      description: policyForm.description.trim(),
      require_pre_approval: policyForm.require_pre_approval,
      allow_emergency_post_approval: policyForm.allow_emergency_post_approval,
      min_overtime_minutes: Number(policyForm.min_overtime_minutes || 0),
      max_daily_overtime_minutes: policyForm.max_daily_overtime_minutes ? Number(policyForm.max_daily_overtime_minutes) : null,
      max_weekly_overtime_minutes: policyForm.max_weekly_overtime_minutes ? Number(policyForm.max_weekly_overtime_minutes) : null,
      default_incentive_multiplier: policyForm.default_incentive_multiplier ? Number(policyForm.default_incentive_multiplier) : null,
      include_in_normal_score: policyForm.include_in_normal_score,
      is_active: policyForm.is_active,
    };
    const res = editingPolicy
      ? await api.operationsEngine.updateOvertimePolicy(editingPolicy.id, payload)
      : await api.operationsEngine.createOvertimePolicy(payload);
    if (!res.success) {
      setError(res.message || 'Failed to save overtime policy.');
      return;
    }
    setNotice(res.message || 'Overtime policy saved.');
    setEditingPolicy(null);
    setPolicyForm({
      policy_name: '',
      description: '',
      require_pre_approval: true,
      allow_emergency_post_approval: true,
      min_overtime_minutes: '30',
      max_daily_overtime_minutes: '',
      max_weekly_overtime_minutes: '',
      default_incentive_multiplier: '',
      include_in_normal_score: false,
      is_active: true,
    });
    await loadAll();
  };

  const handleDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.decideOvertimeRecord(decisionTarget.record.id, {
      decision: decisionTarget.action,
      decision_notes: decisionNotes.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Failed to update overtime decision.');
      return;
    }
    setNotice(res.message || 'Overtime status updated.');
    setDecisionTarget(null);
    setDecisionNotes('');
    await loadAll();
  };

  const handleOpenActualModal = (rec: any) => {
    const toLocalInput = (iso?: string | null) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    setActualTarget(rec);
    setActualForm({
      actual_start_at: toLocalInput(rec.actual_start_at || rec.planned_start_at),
      actual_end_at: toLocalInput(rec.actual_end_at || rec.planned_end_at),
      overtime_downtime_minutes: String(rec.overtime_downtime_minutes ?? 0),
      mark_completed: true,
      notes: '',
    });
  };

  const handleRecordActual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actualTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.recordOvertimeActual(actualTarget.id, {
      actual_start_at: actualForm.actual_start_at ? new Date(actualForm.actual_start_at).toISOString() : undefined,
      actual_end_at: actualForm.actual_end_at ? new Date(actualForm.actual_end_at).toISOString() : undefined,
      overtime_downtime_minutes: Number(actualForm.overtime_downtime_minutes || 0),
      mark_completed: actualForm.mark_completed,
      notes: actualForm.notes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to record actual overtime.');
      return;
    }
    setNotice(res.message || 'Actual overtime recorded.');
    setActualTarget(null);
    await loadAll();
  };

  const handleOpenHistory = async (rec: any) => {
    setHistoryTarget(rec);
    setHistoryRows([]);
    const res = await api.operationsEngine.getOvertimeRecordHistory(rec.id);
    if (res.success && Array.isArray(res.data)) setHistoryRows(res.data);
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(format);
    setError(null);
    try {
      await api.operationsEngine.exportOvertimeReport(format, {
        start_date: dateFrom || today,
        end_date: dateTo || today,
      });
    } catch (err: any) {
      setError(err?.message || `Failed to export ${format.toUpperCase()} overtime report.`);
    } finally {
      setExporting(null);
    }
  };

  const pendingCount = records.filter((r) => r.status === 'requested').length;
  const approvedHours = report?.totals?.total_planned_hours ?? 0;
  const actualHours = report?.totals?.total_actual_hours ?? 0;
  const otOutputQty = report?.totals?.total_overtime_output_qty ?? 0;

  return (
    <div className="space-y-4">
      {/* Compact Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pending Approvals</div>
          <div className="mt-1 font-mono text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">{pendingCount}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Approved Planned OT</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">{approvedHours} hrs</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Actual OT Logged</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0084CC] dark:text-sky-400 tabular-nums">{actualHours} hrs</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Overtime Output</div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{otOutputQty} pcs</div>
        </div>
      </div>

      {/* Action & Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('records')}
            className={`px-3 py-1.5 font-semibold rounded border transition-colors ${
              viewMode === 'records'
                ? 'bg-[#0084CC] text-white border-[#0084CC]'
                : 'bg-white dark:bg-slate-950/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            Overtime Schedule ({records.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('analytics')}
            className={`px-3 py-1.5 font-semibold rounded border transition-colors ${
              viewMode === 'analytics'
                ? 'bg-[#0084CC] text-white border-[#0084CC]'
                : 'bg-white dark:bg-slate-950/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            Normal vs. Overtime Performance
          </button>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
          />
          {viewMode === 'records' && (
            <>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Statuses</option>
                <option value="requested">Requested</option>
                <option value="approved">Approved</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="all">Planned &amp; Emergency</option>
                <option value="planned">Planned Only</option>
                <option value="emergency">Emergency Only</option>
              </select>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => handleExport('xlsx')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                {exporting === 'xlsx' ? 'Exporting...' : 'Excel'}
              </button>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => handleExport('pdf')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded hover:bg-rose-100 dark:hover:bg-rose-900/40"
              >
                <FileText className="w-3.5 h-3.5" />
                {exporting === 'pdf' ? 'Exporting...' : 'PDF'}
              </button>
            </>
          )}
          {canManageOvertime && (
            <button
              type="button"
              onClick={() => setShowPolicyModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Settings className="w-3.5 h-3.5" />
              Policies ({policies.length})
            </button>
          )}
          {canRequestOvertime && (
            <button
              type="button"
              onClick={() => setShowRequestModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
            >
              <Plus className="w-3.5 h-3.5" />
              Request Overtime
            </button>
          )}
          <button
            type="button"
            onClick={loadAll}
            className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-700 rounded"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 text-xs rounded-md">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 p-3 border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs rounded-md">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {viewMode === 'records' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {records.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No overtime records found for the selected filter window.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                    <th className="py-2.5 px-3">Code / Date</th>
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3">Type &amp; Window</th>
                    <th className="py-2.5 px-3 text-right">Planned / Actual</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {records.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">{r.overtime_code}</div>
                        <div className="font-mono text-[11px] text-slate-500">{String(r.overtime_date || '').slice(0, 10)}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {r.first_name} {r.last_name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {r.emp_id}
                          {r.operation_name ? ` · ${r.operation_name}` : ''}
                          {r.shift_name ? ` · ${r.shift_name}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <div className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
                          {r.overtime_type} · {TIMING_LABELS[r.timing_category] || r.timing_category}
                          {r.is_post_work_emergency ? ' (Post-Work)' : ''}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {r.planned_start_at ? new Date(r.planned_start_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'} –{' '}
                          {r.planned_end_at ? new Date(r.planned_end_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{Number(r.planned_minutes || 0).toFixed(0)}m</div>
                        <div className="text-slate-500">
                          {r.actual_minutes != null ? `Act: ${Number(r.actual_minutes).toFixed(0)}m` : 'Not logged'}
                          {Number(r.overtime_downtime_minutes || 0) > 0 ? ` · DT ${Number(r.overtime_downtime_minutes).toFixed(0)}m` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-block px-2 py-0.5 text-[11px] font-semibold uppercase rounded ${STATUS_BADGE[r.status] || STATUS_BADGE.draft}`}>
                          {String(r.status || '').replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                        {canApproveOvertime && r.status === 'requested' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionTarget({ record: r, action: 'approve' });
                                setDecisionNotes('');
                              }}
                              className="inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionTarget({ record: r, action: 'reject' });
                                setDecisionNotes('');
                              }}
                              className="inline-flex items-center gap-0.5 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:underline"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                        {(canRequestOvertime || canApproveOvertime) &&
                          (['approved', 'in_progress'].includes(r.status) || (r.status === 'requested' && r.is_post_work_emergency)) && (
                            <button
                              type="button"
                              onClick={() => handleOpenActualModal(r)}
                              className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                            >
                              <Play className="w-3 h-3" />
                              Log Actual
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => handleOpenHistory(r)}
                          className="inline-flex items-center gap-0.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline"
                        >
                          <History className="w-3.5 h-3.5" />
                          Audit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Normal vs. Overtime Productivity &amp; Quality Breakdown</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Overtime hours and production are strictly separated from normal shift windows (operational &amp; incentive review only — no payroll deductions).
              </p>
            </div>
          </div>
          {!report || (report.employees || []).length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No approved or completed overtime performance records in this date range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3 text-right">Sessions</th>
                    <th className="py-2.5 px-3 text-right">Actual OT (h)</th>
                    <th className="py-2.5 px-3 text-right">Eligible OT (h)</th>
                    <th className="py-2.5 px-3 text-right">Normal Qty</th>
                    <th className="py-2.5 px-3 text-right">OT Qty</th>
                    <th className="py-2.5 px-3 text-right">OT Prod %</th>
                    <th className="py-2.5 px-3 text-right">OT Quality %</th>
                    <th className="py-2.5 px-3 text-right">Multiplier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {report.employees.map((emp: any) => (
                    <tr key={emp.employee_id}>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{emp.employee_name}</div>
                        <div className="text-xs font-mono text-slate-500">{emp.emp_id}{emp.department_name ? ` · ${emp.department_name}` : ''}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{emp.overtime_sessions}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{emp.actual_overtime_hours}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{emp.eligible_overtime_hours}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">{emp.normal_output_qty}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0084CC] dark:text-sky-400">{emp.overtime_output_qty}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">{emp.overtime_productivity_pct}%</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {emp.overtime_quality_pct !== null ? `${emp.overtime_quality_pct}%` : 'Pending QC'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {emp.incentive_multiplier ? `${emp.incentive_multiplier}x` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Request Overtime Modal */}
      {showRequestModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOvertime}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-5 space-y-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Request / Schedule Overtime</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Normal shift boundaries are automatically subtracted to prevent double-counting.</p>
              </div>
              <button type="button" onClick={() => setShowRequestModal(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Employee *</label>
                <select
                  required
                  value={reqForm.employee_id}
                  onChange={(e) => setReqForm({ ...reqForm, employee_id: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Select active employee...</option>
                  {options.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.emp_id} — {e.first_name} {e.last_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Overtime Date *</label>
                <input
                  type="date"
                  required
                  value={reqForm.overtime_date}
                  onChange={(e) => setReqForm({ ...reqForm, overtime_date: e.target.value })}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Overtime Type</label>
                <select
                  value={reqForm.overtime_type}
                  onChange={(e) => setReqForm({ ...reqForm, overtime_type: e.target.value as 'planned' | 'emergency' })}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="planned">Planned Overtime</option>
                  <option value="emergency">Emergency Overtime</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Timing Category</label>
                <select
                  value={reqForm.timing_category}
                  onChange={(e) => setReqForm({ ...reqForm, timing_category: e.target.value as any })}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="before_shift">Before Normal Shift</option>
                  <option value="after_shift">After Normal Shift</option>
                  <option value="overnight">Overnight (Crosses Midnight)</option>
                  <option value="non_working_day">Non-Working Day / Holiday</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Planned Start *</label>
                <input
                  type="datetime-local"
                  required
                  value={reqForm.planned_start_at}
                  onChange={(e) => setReqForm({ ...reqForm, planned_start_at: e.target.value })}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Planned End *</label>
                <input
                  type="datetime-local"
                  required
                  value={reqForm.planned_end_at}
                  onChange={(e) => setReqForm({ ...reqForm, planned_end_at: e.target.value })}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Linked Shift (Boundary Check)</label>
                <select
                  value={reqForm.shift_id}
                  onChange={(e) => setReqForm({ ...reqForm, shift_id: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">None / Non-working day</option>
                  {options.shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.start_time}–{s.end_time})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Operation (Optional)</label>
                <select
                  value={reqForm.operation_id}
                  onChange={(e) => setReqForm({ ...reqForm, operation_id: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Optional</option>
                  {options.operations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.operation_code} — {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Overtime Policy</label>
                <select
                  value={reqForm.policy_id}
                  onChange={(e) => setReqForm({ ...reqForm, policy_id: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Active Policy (if configured)</option>
                  {policies.filter((p) => p.is_active !== false).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.policy_code} — {p.policy_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Incentive Multiplier (Optional)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.1"
                  placeholder="From policy / client-defined"
                  value={reqForm.incentive_multiplier}
                  onChange={(e) => setReqForm({ ...reqForm, incentive_multiplier: e.target.value })}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            {reqForm.overtime_type === 'emergency' && (
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={reqForm.is_post_work_emergency}
                  onChange={(e) => setReqForm({ ...reqForm, is_post_work_emergency: e.target.checked })}
                />
                Controlled post-work emergency overtime (requires policy allowance &amp; supervisor approval)
              </label>
            )}
            <div className="text-xs">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Business Reason *</label>
              <input
                type="text"
                required
                placeholder="e.g., Urgent export order completion"
                value={reqForm.reason}
                onChange={(e) => setReqForm({ ...reqForm, reason: e.target.value })}
                className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => setShowRequestModal(false)} className="px-3.5 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                Submit Request
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Decision Modal */}
      {decisionTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleDecision}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 capitalize">
                {decisionTarget.action} Overtime {decisionTarget.record.overtime_code}
              </h3>
              <button type="button" onClick={() => setDecisionTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {decisionTarget.record.first_name} {decisionTarget.record.last_name} · {Number(decisionTarget.record.planned_minutes || 0)} min
            </p>
            <input
              type="text"
              required={decisionTarget.action !== 'approve'}
              placeholder="Decision remarks / justification"
              value={decisionNotes}
              onChange={(e) => setDecisionNotes(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDecisionTarget(null)} className="px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300">
                Cancel
              </button>
              <button
                type="submit"
                className={`px-3.5 py-1.5 text-xs font-semibold text-white rounded ${
                  decisionTarget.action === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Actual Modal */}
      {actualTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordActual}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3 shadow-xl text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Log Actual Overtime — {actualTarget.overtime_code}</h3>
              <button type="button" onClick={() => setActualTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Actual Start</label>
              <input
                type="datetime-local"
                required
                value={actualForm.actual_start_at}
                onChange={(e) => setActualForm({ ...actualForm, actual_start_at: e.target.value })}
                className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Actual End</label>
              <input
                type="datetime-local"
                value={actualForm.actual_end_at}
                onChange={(e) => setActualForm({ ...actualForm, actual_end_at: e.target.value })}
                className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Overtime Downtime (Minutes)</label>
              <input
                type="number"
                min={0}
                step="1"
                value={actualForm.overtime_downtime_minutes}
                onChange={(e) => setActualForm({ ...actualForm, overtime_downtime_minutes: e.target.value })}
                className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={actualForm.mark_completed}
                onChange={(e) => setActualForm({ ...actualForm, mark_completed: e.target.checked })}
              />
              Mark overtime session as Completed
            </label>
            <input
              type="text"
              placeholder="Execution notes (optional)"
              value={actualForm.notes}
              onChange={(e) => setActualForm({ ...actualForm, notes: e.target.value })}
              className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActualTarget(null)} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                Save Actuals
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Overtime Policies Modal */}
      {showPolicyModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configurable Overtime Policies</h3>
                <p className="text-slate-500 dark:text-slate-400">Zero hardcoded limits or rates — define client-specific approval rules and caps here.</p>
              </div>
              <button type="button" onClick={() => setShowPolicyModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePolicy} className="grid grid-cols-1 md:grid-cols-3 gap-2.5 bg-slate-50 dark:bg-slate-950/60 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <input
                type="text"
                required
                placeholder="Policy name *"
                value={policyForm.policy_name}
                onChange={(e) => setPolicyForm({ ...policyForm, policy_name: e.target.value })}
                className="md:col-span-2 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                step="0.05"
                min="0.1"
                placeholder="Default Multiplier (e.g. 1.5)"
                value={policyForm.default_incentive_multiplier}
                onChange={(e) => setPolicyForm({ ...policyForm, default_incentive_multiplier: e.target.value })}
                className="px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min={0}
                placeholder="Min OT mins"
                value={policyForm.min_overtime_minutes}
                onChange={(e) => setPolicyForm({ ...policyForm, min_overtime_minutes: e.target.value })}
                className="px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min={1}
                placeholder="Max Daily OT mins"
                value={policyForm.max_daily_overtime_minutes}
                onChange={(e) => setPolicyForm({ ...policyForm, max_daily_overtime_minutes: e.target.value })}
                className="px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min={1}
                placeholder="Max Weekly OT mins"
                value={policyForm.max_weekly_overtime_minutes}
                onChange={(e) => setPolicyForm({ ...policyForm, max_weekly_overtime_minutes: e.target.value })}
                className="px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-4 text-slate-700 dark:text-slate-300">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={policyForm.require_pre_approval}
                      onChange={(e) => setPolicyForm({ ...policyForm, require_pre_approval: e.target.checked })}
                    />
                    Pre-Approval Required
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={policyForm.allow_emergency_post_approval}
                      onChange={(e) => setPolicyForm({ ...policyForm, allow_emergency_post_approval: e.target.checked })}
                    />
                    Allow Post-Work Emergency
                  </label>
                </div>
                <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                  {editingPolicy ? 'Update Policy' : 'Add Policy'}
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {policies.length === 0 ? (
                <p className="py-6 text-center text-slate-500">No overtime policies configured in PostgreSQL yet.</p>
              ) : (
                policies.map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        <span className="font-mono text-[#0084CC] mr-1.5">{p.policy_code}</span>
                        {p.policy_name}
                      </div>
                      <div className="text-slate-500 font-mono text-[11px]">
                        Min {p.min_overtime_minutes ?? 0}m · Daily Cap {p.max_daily_overtime_minutes ? `${p.max_daily_overtime_minutes}m` : 'None'} · Weekly Cap{' '}
                        {p.max_weekly_overtime_minutes ? `${p.max_weekly_overtime_minutes}m` : 'None'}
                        {p.default_incentive_multiplier ? ` · ${p.default_incentive_multiplier}x` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPolicy(p);
                        setPolicyForm({
                          policy_name: p.policy_name || '',
                          description: p.description || '',
                          require_pre_approval: p.require_pre_approval !== false,
                          allow_emergency_post_approval: p.allow_emergency_post_approval !== false,
                          min_overtime_minutes: String(p.min_overtime_minutes ?? 0),
                          max_daily_overtime_minutes: p.max_daily_overtime_minutes ? String(p.max_daily_overtime_minutes) : '',
                          max_weekly_overtime_minutes: p.max_weekly_overtime_minutes ? String(p.max_weekly_overtime_minutes) : '',
                          default_incentive_multiplier: p.default_incentive_multiplier ? String(p.default_incentive_multiplier) : '',
                          include_in_normal_score: Boolean(p.include_in_normal_score),
                          is_active: p.is_active !== false,
                        });
                      }}
                      className="text-[#0084CC] dark:text-sky-400 font-semibold hover:underline"
                    >
                      Edit
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Audit History Drawer */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-md h-full p-5 overflow-y-auto space-y-3 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Overtime Audit Trail</h3>
                <p className="text-xs font-mono text-slate-500">{historyTarget.overtime_code}</p>
              </div>
              <button type="button" onClick={() => setHistoryTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            {historyRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No audit entries recorded yet.</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {historyRows.map((h) => (
                  <div key={h.id} className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-1">
                    <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-200">
                      <span className="uppercase">{h.action}</span>
                      <span className="font-mono text-[11px] text-slate-500">{h.previous_status ? `${h.previous_status} → ` : ''}{h.new_status}</span>
                    </div>
                    {h.reason && <p className="text-slate-600 dark:text-slate-300">{h.reason}</p>}
                    <div className="text-[11px] font-mono text-slate-400">
                      {h.performed_by} · {h.created_at ? new Date(h.created_at).toLocaleString() : ''}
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
