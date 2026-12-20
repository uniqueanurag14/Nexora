import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { useConfirm } from '../../context/ConfirmDialogContext';
import {
  TrendingUp,
  AlertTriangle,
  RefreshCw,
  Wrench,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowRightLeft,
  Sliders,
  Clock,
  Printer,
  ShieldCheck,
  CalendarDays,
  FileSpreadsheet,
  FileText,
  History,
  Trash2,
  Camera,
  Play,
  Search,
  X,
} from 'lucide-react';

interface ReadinessForecastSectionProps {
  mode: 'readiness' | 'forecasting';
  options: {
    employees: any[];
    operations: any[];
  };
  canManageReadiness: boolean;
  canApproveQc: boolean;
}

export const ReadinessForecastSection: React.FC<ReadinessForecastSectionProps> = ({
  mode,
  canManageReadiness,
  canApproveQc,
}) => {
  const { confirm } = useConfirm();
  const [orders, setOrders] = useState<any[]>([]);
  const [forecasts, setForecasts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Readiness modals & panels
  const [assembleOrder, setAssembleOrder] = useState<any | null>(null);
  const [assembleQty, setAssembleQty] = useState('1');
  const [assembleNotes, setAssembleNotes] = useState('');

  const [transferOrder, setTransferOrder] = useState<any | null>(null);
  const [transferOpId, setTransferOpId] = useState('');
  const [transferQty, setTransferQty] = useState('1');
  const [transferNotes, setTransferNotes] = useState('');

  const [adjustOrder, setAdjustOrder] = useState<any | null>(null);
  const [adjustOpId, setAdjustOpId] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('0');
  const [adjustReason, setAdjustReason] = useState('');

  const [expandedOrderId, setExpandedOrderId] = useState<number | null>(null);
  const [orderAssemblies, setOrderAssemblies] = useState<Record<number, any[]>>({});
  const [finalQcTarget, setFinalQcTarget] = useState<any | null>(null);
  const [finalQcForm, setFinalQcForm] = useState({ approved: '0', rejected: '0', rework: '0', notes: '' });

  const [showWipAging, setShowWipAging] = useState(false);
  const [wipAging, setWipAging] = useState<any | null>(null);
  const [traveler, setTraveler] = useState<any | null>(null);
  const [readinessSearch, setReadinessSearch] = useState('');
  const [readinessFilter, setReadinessFilter] = useState<'all' | 'ready' | 'in_progress' | 'bottleneck'>('all');

  // Forecasting panels
  const [showCalendarConfig, setShowCalendarConfig] = useState(false);
  const [calendarForm, setCalendarForm] = useState({
    working_days_per_week: '6',
    working_days_per_month: '26',
    default_shift_minutes: '480',
    default_break_minutes: '30',
    approved_downtime_minutes: '0',
    weekend_days: 'Sunday',
  });
  const [holidays, setHolidays] = useState<any[]>([]);
  const [holidayForm, setHolidayForm] = useState({
    holiday_date: '',
    name: '',
    is_planned_shutdown: false,
    notes: '',
  });

  const [showSimulator, setShowSimulator] = useState(false);
  const [simOrderId, setSimOrderId] = useState<string>('');
  const [simStaffOverrides, setSimStaffOverrides] = useState<Record<string, string>>({});
  const [simWorkDaysWk, setSimWorkDaysWk] = useState('');
  const [simWorkDaysMo, setSimWorkDaysMo] = useState('');
  const [simResult, setSimResult] = useState<any | null>(null);

  const [showForecastHistory, setShowForecastHistory] = useState(false);
  const [forecastHistory, setForecastHistory] = useState<any[]>([]);
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

  const loadReadiness = async () => {
    setLoading(true);
    setError(null);
    const res = await api.operationsEngine.listOrderReadiness();
    if (res.success && Array.isArray(res.data)) setOrders(res.data);
    else setError(res.message || 'Unable to load production order readiness.');
    setLoading(false);
  };

  const loadForecasts = async () => {
    setLoading(true);
    setError(null);
    const [fRes, calRes, holRes] = await Promise.all([
      api.operationsEngine.getForecastSummary(),
      api.operationsEngine.getCalendarSettings(),
      api.operationsEngine.listHolidays(),
    ]);
    if (fRes.success && Array.isArray(fRes.data)) setForecasts(fRes.data);
    else setError(fRes.message || 'Unable to compute production forecasts.');
    if (calRes.success && calRes.data) {
      setCalendarForm({
        working_days_per_week: String(calRes.data.working_days_per_week ?? 6),
        working_days_per_month: String(calRes.data.working_days_per_month ?? 26),
        default_shift_minutes: String(calRes.data.default_shift_minutes ?? 480),
        default_break_minutes: String(calRes.data.default_break_minutes ?? 30),
        approved_downtime_minutes: String(calRes.data.approved_downtime_minutes ?? 0),
        weekend_days: String(calRes.data.weekend_days || 'Sunday'),
      });
    }
    if (holRes.success && Array.isArray(holRes.data)) setHolidays(holRes.data);
    setLoading(false);
  };

  useEffect(() => {
    if (mode === 'readiness') loadReadiness();
    else loadForecasts();
  }, [mode]);

  const loadOrderAssemblies = async (orderId: number) => {
    const res = await api.operationsEngine.getOrderReadinessDetail(orderId);
    if (res.success && res.data) {
      setOrderAssemblies((prev) => ({ ...prev, [orderId]: res.data.assembly_records || [] }));
    }
  };

  const handleRecordAssembly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assembleOrder) return;
    setError(null);
    setNotice(null);
    const qty = Number(assembleQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError('Assembled quantity must be greater than zero.');
      return;
    }
    const res = await api.operationsEngine.recordAssembly(assembleOrder.production_order_id, {
      assembled_qty: qty,
      notes: assembleNotes.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Assembly consumption failed.');
      return;
    }
    setNotice(`Assembly ${res.data?.assembly_code || ''} recorded and required WIP components atomically consumed.`);
    const oid = assembleOrder.production_order_id;
    setAssembleOrder(null);
    setAssembleQty('1');
    setAssembleNotes('');
    await loadReadiness();
    if (expandedOrderId === oid) await loadOrderAssemblies(oid);
  };

  const handleTransferWip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferOrder || !transferOpId) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.transferOrderWip(transferOrder.production_order_id, {
      operation_id: Number(transferOpId),
      quantity: Number(transferQty),
      notes: transferNotes.trim() || 'Transferred to next operation',
    });
    if (!res.success) {
      setError(res.message || 'WIP transfer failed.');
      return;
    }
    setNotice(res.message || 'WIP transfer recorded.');
    setTransferOrder(null);
    setTransferOpId('');
    setTransferQty('1');
    setTransferNotes('');
    await loadReadiness();
  };

  const handleAdjustWip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustOrder || !adjustOpId) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.adjustOrderWip(adjustOrder.production_order_id, {
      operation_id: Number(adjustOpId),
      quantity_delta: Number(adjustDelta),
      reason: adjustReason.trim(),
    });
    if (!res.success) {
      setError(res.message || 'WIP manual adjustment failed.');
      return;
    }
    setNotice(res.message || 'WIP manual adjustment applied.');
    setAdjustOrder(null);
    setAdjustOpId('');
    setAdjustDelta('0');
    setAdjustReason('');
    await loadReadiness();
  };

  const handleSubmitFinalQc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!finalQcTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.recordFinalQc(finalQcTarget.id, {
      final_approved_qty: Number(finalQcForm.approved || 0),
      final_rejected_qty: Number(finalQcForm.rejected || 0),
      rework_required_qty: Number(finalQcForm.rework || 0),
      notes: finalQcForm.notes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Final QC recording failed.');
      return;
    }
    setNotice(`Final QC recorded for assembly ${finalQcTarget.assembly_code}.`);
    const oid = finalQcTarget.production_order_id;
    setFinalQcTarget(null);
    await loadReadiness();
    if (oid) await loadOrderAssemblies(oid);
  };

  const handleOpenWipAging = async () => {
    const next = !showWipAging;
    setShowWipAging(next);
    if (next) {
      const res = await api.operationsEngine.getWipAging();
      if (res.success) setWipAging(res.data);
      else setError(res.message || 'Unable to load WIP ageing report.');
    }
  };

  const handleOpenTraveler = async (orderId: number) => {
    setError(null);
    const res = await api.operationsEngine.getAssemblyTraveler(orderId);
    if (res.success) setTraveler(res.data);
    else setError(res.message || 'Unable to generate assembly traveler.');
  };

  const handleSaveCalendar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.saveCalendarSettings({
      working_days_per_week: Number(calendarForm.working_days_per_week),
      working_days_per_month: Number(calendarForm.working_days_per_month),
      default_shift_minutes: Number(calendarForm.default_shift_minutes),
      default_break_minutes: Number(calendarForm.default_break_minutes),
      approved_downtime_minutes: Number(calendarForm.approved_downtime_minutes),
      weekend_days: calendarForm.weekend_days.trim(),
    });
    if (!res.success) {
      setError(res.message || 'Failed to update working calendar settings.');
      return;
    }
    setNotice('Manufacturing calendar & capacity settings saved. Forecasts recalculated.');
    await loadForecasts();
  };

  const handleSaveHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.saveHoliday({
      holiday_date: holidayForm.holiday_date,
      name: holidayForm.name.trim(),
      is_planned_shutdown: holidayForm.is_planned_shutdown,
      notes: holidayForm.notes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to add holiday.');
      return;
    }
    setNotice(`Holiday "${holidayForm.name}" saved.`);
    setHolidayForm({ holiday_date: '', name: '', is_planned_shutdown: false, notes: '' });
    await loadForecasts();
  };

  const handleDeleteHoliday = async (id: number) => {
    const confirmed = await confirm({
      title: 'Delete Holiday?',
      message: 'Are you sure you want to delete this holiday entry?',
      secondaryMessage: 'This action cannot be undone.',
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;
    const res = await api.operationsEngine.deleteHoliday(id);
    if (!res.success) {
      setError(res.message || 'Failed to delete holiday.');
      return;
    }
    await loadForecasts();
  };

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simOrderId) return;
    setError(null);
    const overrides: Record<string, number> = {};
    Object.entries(simStaffOverrides).forEach(([opId, val]) => {
      if (val !== '' && Number.isFinite(Number(val))) overrides[opId] = Number(val);
    });
    const res = await api.operationsEngine.simulateForecast({
      production_order_id: Number(simOrderId),
      staffing_overrides: overrides,
      working_days_per_week: simWorkDaysWk ? Number(simWorkDaysWk) : undefined,
      working_days_per_month: simWorkDaysMo ? Number(simWorkDaysMo) : undefined,
    });
    if (!res.success) {
      setError(res.message || 'What-If simulation failed.');
      return;
    }
    setSimResult(res.data);
  };

  const handleLoadForecastHistory = async () => {
    const next = !showForecastHistory;
    setShowForecastHistory(next);
    if (next) {
      const res = await api.operationsEngine.getForecastHistory();
      if (res.success && Array.isArray(res.data)) setForecastHistory(res.data);
    }
  };

  const handleRecordForecastSnapshot = async (orderId: number) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.recordForecastSnapshot(orderId);
    if (!res.success) {
      setError(res.message || 'Failed to record forecast snapshot.');
      return;
    }
    setNotice('Forecast vs. actual accuracy snapshot saved.');
    if (showForecastHistory) {
      const hRes = await api.operationsEngine.getForecastHistory();
      if (hRes.success && Array.isArray(hRes.data)) setForecastHistory(hRes.data);
    }
  };

  const handleExportForecast = async (format: 'xlsx' | 'pdf') => {
    setExporting(format);
    setError(null);
    try {
      await api.operationsEngine.exportForecast(format);
      setNotice(`Forecast report exported as ${format.toUpperCase()}.`);
    } catch (err: any) {
      setError(err?.message || 'Forecast export failed.');
    } finally {
      setExporting(null);
    }
  };

  if (mode === 'readiness') {
    const getOrderStatusTag = (ord: any): 'ready' | 'bottleneck' | 'in_progress' => {
      const target = Number(ord.target_qty || 0);
      const finalApproved = Number(ord.final_approved_finished_qty ?? ord.assembled_qty ?? 0);
      const readinessPct = Number(ord.finished_product_readiness_pct || 0);
      if (readinessPct >= 100 || (target > 0 && finalApproved >= target)) return 'ready';
      if (Boolean(ord.limiting_component_operation) || (ord.components || []).some((c: any) => c.is_bottleneck)) {
        return 'bottleneck';
      }
      return 'in_progress';
    };

    const filteredOrders = orders.filter((ord) => {
      if (readinessFilter !== 'all' && getOrderStatusTag(ord) !== readinessFilter) return false;
      if (readinessSearch.trim()) {
        const needle = readinessSearch.trim().toLowerCase();
        return (
          String(ord.order_number || '').toLowerCase().includes(needle) ||
          String(ord.product_name || '').toLowerCase().includes(needle) ||
          String(ord.limiting_component_operation || '').toLowerCase().includes(needle)
        );
      }
      return true;
    });

    const totalTargetQty = orders.reduce((s, o) => s + Number(o.target_qty || 0), 0);
    const totalCompletedQty = orders.reduce((s, o) => s + Number(o.final_approved_finished_qty ?? o.assembled_qty ?? 0), 0);
    const totalPendingQty = orders.reduce(
      (s, o) => s + Math.max(0, Number(o.target_qty || 0) - Number(o.final_approved_finished_qty ?? o.assembled_qty ?? 0)),
      0
    );
    const totalWipQty = orders.reduce(
      (s, o) =>
        s +
        Number(o.potential_assembly_ready_qty || 0) +
        Math.max(0, Number(o.assembled_qty || 0) - Number(o.final_approved_finished_qty || 0)),
      0
    );
    const avgReadinessPct =
      totalTargetQty > 0
        ? orders.reduce((s, o) => s + Number(o.target_qty || 0) * Number(o.finished_product_readiness_pct || 0), 0) /
          totalTargetQty
        : orders.length > 0
        ? orders.reduce((s, o) => s + Number(o.finished_product_readiness_pct || 0), 0) / orders.length
        : 0;
    const bottleneckOpsCount = orders.reduce(
      (s, o) => s + (o.components || []).filter((c: any) => c.is_bottleneck).length,
      0
    );

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Production Readiness &amp; WIP</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Monitor order completion, component WIP progress, assembly sets, and bottleneck stages.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenWipAging}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                showWipAging
                  ? 'bg-[#0084CC] text-white border-[#0084CC]'
                  : 'text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              WIP Ageing &amp; Stuck Queue
            </button>
            <button onClick={loadReadiness} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800/60">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* 6-KPI Summary Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Production Target</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {totalTargetQty.toLocaleString()}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Completed</div>
            <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {totalCompletedQty.toLocaleString()}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Pending</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {totalPendingQty.toLocaleString()}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Work in Progress</div>
            <div className="mt-1 font-mono text-2xl font-bold text-sky-700 dark:text-sky-400 tabular-nums">
              {totalWipQty.toLocaleString()}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Readiness %</div>
            <div className="mt-1 font-mono text-2xl font-bold text-[#0084CC] dark:text-sky-400 tabular-nums">
              {avgReadinessPct.toFixed(1)}%
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Bottleneck Ops</div>
            <div className="mt-1 font-mono text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {bottleneckOpsCount.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Search & Filter Toolbar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              placeholder="Search work order number, product, or bottleneck stage..."
              value={readinessSearch}
              onChange={(e) => setReadinessSearch(e.target.value)}
              className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${orders.length})` },
                { id: 'ready', label: 'Ready' },
                { id: 'in_progress', label: 'In Progress' },
                { id: 'bottleneck', label: 'Bottleneck' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setReadinessFilter(f.id)}
                className={`px-2.5 py-1 font-semibold rounded border whitespace-nowrap shrink-0 transition-colors ${
                  readinessFilter === f.id
                    ? 'bg-[#0084CC] text-white border-[#0084CC]'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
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

        {showWipAging && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">WIP Ageing &amp; Stuck-Between-Operations Queue</h4>
              {wipAging?.summary && (
                <div className="flex items-center gap-4 text-xs font-mono text-slate-600 dark:text-slate-300">
                  <span>Pending QC: <strong>{wipAging.summary.total_pending_qc}</strong></span>
                  <span>Waiting Transfer: <strong>{wipAging.summary.total_waiting_transfer}</strong></span>
                  <span>Stuck Buckets: <strong className="text-amber-700 dark:text-amber-400">{wipAging.summary.stuck_buckets_count}</strong></span>
                </div>
              )}
            </div>
            {!wipAging || (wipAging.stuck_queue || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No stuck or aged WIP buckets currently detected.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                      <th className="py-2 px-3">Work Order / Product</th>
                      <th className="py-2 px-3">Operation</th>
                      <th className="py-2 px-3 text-right">Pending QC</th>
                      <th className="py-2 px-3 text-right">Waiting Transfer</th>
                      <th className="py-2 px-3 text-right">Age (hrs)</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(wipAging.stuck_queue || []).map((item: any, idx: number) => (
                      <tr key={`${item.production_order_id}-${item.operation_id}-${idx}`}>
                        <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                          <span className="font-mono">{item.order_number}</span> · {item.product_name}
                        </td>
                        <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{item.operation_name}</td>
                        <td className="py-2 px-3 text-right font-mono">{item.pending_qc_qty}</td>
                        <td className="py-2 px-3 text-right font-mono">{item.waiting_between_ops_qty}</td>
                        <td className="py-2 px-3 text-right font-mono">{item.age_hours}h ({item.age_days}d)</td>
                        <td className="py-2 px-3">
                          {item.is_stuck ? (
                            <span className="font-bold text-rose-700 dark:text-rose-400">STUCK &gt;24h</span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">In Queue</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {traveler && (
          <div className="bg-white dark:bg-slate-900 border-2 border-[#0084CC] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="text-xs font-mono uppercase text-[#0084CC] dark:text-sky-400">Assembly Routing Traveler</div>
                <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {traveler.traveler_code} — {traveler.readiness?.product_name}
                </h4>
                <p className="text-xs text-slate-500 font-mono">
                  Order: {traveler.readiness?.order_number} · Target: {traveler.readiness?.target_qty} · Generated: {new Date(traveler.generated_at).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Traveler
                </button>
                <button type="button" onClick={() => setTraveler(null)} className="px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300">
                  Close
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                    <th className="py-2 px-3">Seq</th>
                    <th className="py-2 px-3">Operation</th>
                    <th className="py-2 px-3">Component</th>
                    <th className="py-2 px-3">Predecessor / Branch</th>
                    <th className="py-2 px-3 text-right">Qty / Unit</th>
                    <th className="py-2 px-3">Sign-Off</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(traveler.routing_stages || []).map((st: any) => (
                    <tr key={st.id}>
                      <td className="py-2 px-3 font-mono font-bold">#{st.sequence_order}</td>
                      <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100">{st.operation_code} — {st.operation_name}</td>
                      <td className="py-2 px-3">{st.component_name}</td>
                      <td className="py-2 px-3 text-slate-500">
                        {st.predecessor_name ? `After ${st.predecessor_name}` : 'Start'}
                        {st.parallel_group ? ` · Group ${st.parallel_group}` : ''}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{st.required_qty_per_unit}</td>
                      <td className="py-2 px-3 text-slate-400 font-mono">____________</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {assembleOrder && canManageReadiness && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <form onSubmit={handleRecordAssembly} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3.5 shadow-xl text-xs max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Assemble Units — {assembleOrder.order_number}
                  </h4>
                  <p className="text-slate-500 dark:text-slate-400">
                    {assembleOrder.product_name} · Ready Sets: <strong className="font-mono">{assembleOrder.potential_assembly_ready_qty}</strong>
                  </p>
                </div>
                <button type="button" onClick={() => setAssembleOrder(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Assembled Qty *</label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, assembleOrder.potential_assembly_ready_qty)}
                  required
                  value={assembleQty}
                  onChange={(e) => setAssembleQty(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Batch Notes</label>
                <input
                  type="text"
                  value={assembleNotes}
                  onChange={(e) => setAssembleNotes(e.target.value)}
                  placeholder="Assembly batch reference"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button type="button" onClick={() => setAssembleOrder(null)} className="px-3 py-1.5 font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded-lg">
                  Consume WIP &amp; Assemble
                </button>
              </div>
            </form>
          </div>
        )}

        {transferOrder && canManageReadiness && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <form onSubmit={handleTransferWip} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3.5 shadow-xl text-xs max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Transfer WIP — {transferOrder.order_number}
                  </h4>
                  <p className="text-slate-500 dark:text-slate-400">{transferOrder.product_name}</p>
                </div>
                <button type="button" onClick={() => setTransferOrder(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Component Operation *</label>
                <select
                  required
                  value={transferOpId}
                  onChange={(e) => setTransferOpId(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Select component operation...</option>
                  {(transferOrder.components || []).map((c: any) => (
                    <option key={c.operation_id} value={c.operation_id}>
                      {c.operation_name} (Avail: {c.available_accepted_qty})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Transfer Qty *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Notes</label>
                <input
                  type="text"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  placeholder="Handover to next station"
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button type="button" onClick={() => setTransferOrder(null)} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300">Cancel</button>
                <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg">Record Transfer</button>
              </div>
            </form>
          </div>
        )}

        {adjustOrder && canManageReadiness && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <form onSubmit={handleAdjustWip} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3.5 shadow-xl text-xs max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Manual WIP Adjustment — {adjustOrder.order_number}
                  </h4>
                  <p className="text-slate-500 dark:text-slate-400">{adjustOrder.product_name}</p>
                </div>
                <button type="button" onClick={() => setAdjustOrder(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Component Operation *</label>
                <select
                  required
                  value={adjustOpId}
                  onChange={(e) => setAdjustOpId(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Select component operation...</option>
                  {(adjustOrder.components || []).map((c: any) => (
                    <option key={c.operation_id} value={c.operation_id}>
                      {c.operation_name} (Current: {c.available_accepted_qty})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Qty Delta (+/-) *</label>
                <input
                  type="number"
                  required
                  value={adjustDelta}
                  onChange={(e) => setAdjustDelta(e.target.value)}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Audit Reason *</label>
                <input
                  type="text"
                  required
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Cycle count reconciliation reason"
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button type="button" onClick={() => setAdjustOrder(null)} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300">Cancel</button>
                <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg">Apply Adjustment</button>
              </div>
            </form>
          </div>
        )}

        {finalQcTarget && canApproveQc && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <form onSubmit={handleSubmitFinalQc} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg p-5 space-y-3.5 shadow-xl text-xs max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Final Finished-Product QC Approval
                  </h4>
                  <p className="text-slate-500 dark:text-slate-400">
                    {finalQcTarget.assembly_code} · Assembled Qty: <strong className="font-mono">{finalQcTarget.assembled_qty}</strong>
                  </p>
                </div>
                <button type="button" onClick={() => setFinalQcTarget(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Final Approved *</label>
                  <input
                    type="number"
                    min={0}
                    max={Number(finalQcTarget.assembled_qty || 0)}
                    required
                    value={finalQcForm.approved}
                    onChange={(e) => setFinalQcForm({ ...finalQcForm, approved: e.target.value })}
                    className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Final Rejected</label>
                  <input
                    type="number"
                    min={0}
                    value={finalQcForm.rejected}
                    onChange={(e) => setFinalQcForm({ ...finalQcForm, rejected: e.target.value })}
                    className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Rework Req.</label>
                  <input
                    type="number"
                    min={0}
                    value={finalQcForm.rework}
                    onChange={(e) => setFinalQcForm({ ...finalQcForm, rework: e.target.value })}
                    className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">QC Notes</label>
                <input
                  type="text"
                  value={finalQcForm.notes}
                  onChange={(e) => setFinalQcForm({ ...finalQcForm, notes: e.target.value })}
                  placeholder="Final inspection remarks"
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button type="button" onClick={() => setFinalQcTarget(null)} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300">Cancel</button>
                <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg">
                  Approve Final Finished QC
                </button>
              </div>
            </form>
          </div>
        )}

        {filteredOrders.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            {orders.length === 0
              ? 'No production work orders found. Create a Work Order and configure its Product Operation Structure to track readiness.'
              : 'No production orders match your current search or status filter.'}
          </div>
        ) : (
          <div className="space-y-4">
            {filteredOrders.map((ord) => {
              const isExpanded = expandedOrderId === ord.production_order_id;
              const assemblies = orderAssemblies[ord.production_order_id] || [];
              const completedQty = Number(ord.final_approved_finished_qty ?? ord.assembled_qty ?? 0);
              const pendingQty = Math.max(0, Number(ord.target_qty || 0) - completedQty);
              const statusTag = getOrderStatusTag(ord);
              const statusLabel = statusTag === 'ready' ? 'Ready' : statusTag === 'bottleneck' ? 'Bottleneck' : 'In Progress';
              const statusColor =
                statusTag === 'ready'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : statusTag === 'bottleneck'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-[#0084CC] dark:text-sky-400';

              return (
                <div key={ord.production_order_id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">{ord.order_number}</span>
                        <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">{ord.product_name}</span>
                        <span className={`text-xs font-bold uppercase ${statusColor}`}>{statusLabel}</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Stage: <strong className="text-slate-800 dark:text-slate-200">{ord.finished_product_status}</strong>
                        {ord.limiting_component_operation && (
                          <>
                            {' · '}Limiting Operation: <strong className="text-amber-700 dark:text-amber-300">{ord.limiting_component_operation}</strong>
                          </>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-5 text-right">
                      <div>
                        <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Target</div>
                        <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">{ord.target_qty}</div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Completed</div>
                        <div className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{completedQty}</div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Pending</div>
                        <div className="font-mono text-base font-bold text-slate-700 dark:text-slate-200 tabular-nums">{pendingQty}</div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Ready Sets</div>
                        <div className="font-mono text-base font-bold text-sky-700 dark:text-sky-300 tabular-nums">{ord.potential_assembly_ready_qty}</div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Assembled</div>
                        <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">{ord.assembled_qty}</div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Readiness</div>
                        <div className="font-mono text-base font-bold text-[#0084CC] dark:text-sky-400 tabular-nums">
                          {Number(ord.finished_product_readiness_pct).toFixed(1)}%
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Order Action Bar */}
                  <div className="px-5 py-2.5 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
                    {canManageReadiness && ord.potential_assembly_ready_qty > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setAssembleOrder(ord);
                          setAssembleQty(String(Math.min(10, ord.potential_assembly_ready_qty)));
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        Assemble
                      </button>
                    )}
                    {canManageReadiness && (ord.components || []).length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setTransferOrder(ord);
                            setTransferOpId(String(ord.components[0]?.operation_id || ''));
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                          Transfer WIP
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustOrder(ord);
                            setAdjustOpId(String(ord.components[0]?.operation_id || ''));
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded"
                        >
                          <Sliders className="w-3.5 h-3.5" />
                          Adjust WIP
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        if (isExpanded) {
                          setExpandedOrderId(null);
                        } else {
                          setExpandedOrderId(ord.production_order_id);
                          await loadOrderAssemblies(ord.production_order_id);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {isExpanded ? 'Hide Assemblies' : 'Assemblies & Final QC'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenTraveler(ord.production_order_id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Traveler
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="px-5 py-3 bg-sky-50/30 dark:bg-sky-950/20 border-b border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                      <div className="font-bold text-slate-800 dark:text-slate-200">Assembly Batches &amp; Final QC Status</div>
                      {assemblies.length === 0 ? (
                        <p className="text-slate-500">No assembly batches recorded for this order yet.</p>
                      ) : (
                        <div className="divide-y divide-slate-200 dark:divide-slate-800">
                          {assemblies.map((asm: any) => (
                            <div key={asm.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{asm.assembly_code}</span>{' '}
                                <span className="text-slate-600 dark:text-slate-300">
                                  Assembled: <strong>{asm.assembled_qty}</strong> · Approved: <strong>{asm.final_approved_qty || 0}</strong> · Rejected: {asm.final_rejected_qty || 0} · Rework: {asm.rework_required_qty || 0}
                                </span>
                                <span className="ml-2 uppercase font-semibold text-[11px] text-[#0084CC] dark:text-sky-400">{asm.status}</span>
                              </div>
                              {canApproveQc && asm.status !== 'finished_approved' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFinalQcTarget(asm);
                                    setFinalQcForm({
                                      approved: String(asm.assembled_qty || 0),
                                      rejected: '0',
                                      rework: '0',
                                      notes: '',
                                    });
                                  }}
                                  className="px-2.5 py-1 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                                >
                                  Record Final QC
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {ord.components && ord.components.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                            <th className="py-2 px-4">Operation</th>
                            <th className="py-2 px-4">Component</th>
                            <th className="py-2 px-4 text-right">Target Required</th>
                            <th className="py-2 px-4 text-right">Completed (WIP)</th>
                            <th className="py-2 px-4 text-right">Consumed</th>
                            <th className="py-2 px-4 text-right">Pending</th>
                            <th className="py-2 px-4">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {ord.components.map((c: any) => {
                            const compStatus = c.is_bottleneck
                              ? 'Bottleneck'
                              : Number(c.remaining_required_qty || 0) <= 0
                              ? 'Ready'
                              : 'In Progress';
                            const compColor = c.is_bottleneck
                              ? 'text-amber-700 dark:text-amber-300 font-bold'
                              : Number(c.remaining_required_qty || 0) <= 0
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : 'text-slate-600 dark:text-slate-300 font-semibold';
                            return (
                              <tr key={c.operation_id} className={c.is_bottleneck ? 'bg-amber-50/40 dark:bg-amber-950/30' : ''}>
                                <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100">
                                  {c.operation_name}
                                  <span className="ml-1.5 text-[11px] font-mono font-normal text-slate-400">
                                    ({c.required_qty_per_unit}/unit · {c.potential_toy_sets_available} sets)
                                  </span>
                                </td>
                                <td className="py-2 px-4 text-slate-700 dark:text-slate-300">{c.component_name}</td>
                                <td className="py-2 px-4 text-right font-mono tabular-nums">{c.total_required_for_order}</td>
                                <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                  {c.available_accepted_qty}
                                </td>
                                <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  {c.consumed_in_assembly_qty}
                                </td>
                                <td className="py-2 px-4 text-right font-mono tabular-nums">{c.remaining_required_qty}</td>
                                <td className={`py-2 px-4 uppercase text-[11px] whitespace-nowrap ${compColor}`}>{compStatus}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // FORECASTING & BOTTLENECKS MODE
  const selectedSimItem = forecasts.find((item) => String(item.order?.id) === String(simOrderId));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Production Forecasting &amp; Bottleneck Report (Estimates)</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Daily, Weekly ({calendarForm.working_days_per_week}d), and Monthly ({calendarForm.working_days_per_month}d) estimates constrained by the slowest mandatory stage.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCalendarConfig((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border ${
              showCalendarConfig
                ? 'bg-[#0084CC] text-white border-[#0084CC]'
                : 'text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            Calendar &amp; Holidays
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !showSimulator;
              setShowSimulator(next);
              if (next && !simOrderId && forecasts.length > 0) {
                setSimOrderId(String(forecasts[0].order.id));
              }
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border ${
              showSimulator
                ? 'bg-[#0084CC] text-white border-[#0084CC]'
                : 'text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            What-If Simulator
          </button>
          <button
            type="button"
            onClick={handleLoadForecastHistory}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border ${
              showForecastHistory
                ? 'bg-[#0084CC] text-white border-[#0084CC]'
                : 'text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Accuracy History
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => handleExportForecast('xlsx')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800/70 rounded disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exporting === 'xlsx' ? '...' : 'Excel'}
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => handleExportForecast('pdf')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            {exporting === 'pdf' ? '...' : 'PDF'}
          </button>
          <button onClick={loadForecasts} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:bg-slate-50 dark:hover:bg-slate-800/60">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Recalculate
          </button>
        </div>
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

      {showCalendarConfig && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 text-xs">
          <form onSubmit={handleSaveCalendar} className="space-y-3">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configurable Working Calendar &amp; Shift Capacity</h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Work Days / Week</label>
                <input
                  type="number"
                  min={1}
                  max={7}
                  value={calendarForm.working_days_per_week}
                  onChange={(e) => setCalendarForm({ ...calendarForm, working_days_per_week: e.target.value })}
                  className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Work Days / Month</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={calendarForm.working_days_per_month}
                  onChange={(e) => setCalendarForm({ ...calendarForm, working_days_per_month: e.target.value })}
                  className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Shift Minutes</label>
                <input
                  type="number"
                  min={60}
                  value={calendarForm.default_shift_minutes}
                  onChange={(e) => setCalendarForm({ ...calendarForm, default_shift_minutes: e.target.value })}
                  className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Break Minutes</label>
                <input
                  type="number"
                  min={0}
                  value={calendarForm.default_break_minutes}
                  onChange={(e) => setCalendarForm({ ...calendarForm, default_break_minutes: e.target.value })}
                  className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Planned Downtime (m)</label>
                <input
                  type="number"
                  min={0}
                  value={calendarForm.approved_downtime_minutes}
                  onChange={(e) => setCalendarForm({ ...calendarForm, approved_downtime_minutes: e.target.value })}
                  className="w-full px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Weekend Days</label>
                <input
                  type="text"
                  value={calendarForm.weekend_days}
                  onChange={(e) => setCalendarForm({ ...calendarForm, weekend_days: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
              Save Calendar Settings
            </button>
          </form>

          <div className="space-y-3 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-3 lg:pt-0 lg:pl-4">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Factory Holidays &amp; Planned Shutdowns</h4>
            <form onSubmit={handleSaveHoliday} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="date"
                required
                value={holidayForm.holiday_date}
                onChange={(e) => setHolidayForm({ ...holidayForm, holiday_date: e.target.value })}
                className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                required
                placeholder="Holiday / Shutdown name *"
                value={holidayForm.name}
                onChange={(e) => setHolidayForm({ ...holidayForm, name: e.target.value })}
                className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
              <button type="submit" className="px-3 py-1.5 font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded">
                Add Holiday
              </button>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-32 overflow-y-auto">
              {holidays.length === 0 ? (
                <p className="py-3 text-slate-500 text-center">No holidays configured yet.</p>
              ) : (
                holidays.map((h) => (
                  <div key={h.id} className="py-1.5 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{String(h.holiday_date).slice(0, 10)}</span>{' '}
                      <span className="text-slate-700 dark:text-slate-300">{h.name}</span>
                    </div>
                    <button type="button" onClick={() => handleDeleteHoliday(h.id)} className="text-rose-600 dark:text-rose-400 hover:underline">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showSimulator && forecasts.length > 0 && (
        <form onSubmit={handleRunSimulation} className="bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-800/70 rounded-lg p-4 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">What-If Staffing &amp; Capacity Simulator</h4>
              <p className="text-slate-500 dark:text-slate-400">Adjust headcount per stage to preview throughput gains before changing live assignments.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={simOrderId}
                onChange={(e) => {
                  setSimOrderId(e.target.value);
                  setSimStaffOverrides({});
                  setSimResult(null);
                }}
                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                {forecasts.map((item) => (
                  <option key={item.order.id} value={item.order.id}>
                    {item.order.order_number} — {item.order.product_name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={7}
                placeholder={`Wk days (${calendarForm.working_days_per_week})`}
                value={simWorkDaysWk}
                onChange={(e) => setSimWorkDaysWk(e.target.value)}
                className="w-28 px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min={1}
                max={31}
                placeholder={`Mo days (${calendarForm.working_days_per_month})`}
                value={simWorkDaysMo}
                onChange={(e) => setSimWorkDaysMo(e.target.value)}
                className="w-28 px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
              <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                Simulate
              </button>
            </div>
          </div>

          {selectedSimItem?.forecast?.stages && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {selectedSimItem.forecast.stages.map((st: any) => (
                <div key={st.operation_id} className="border border-slate-200 dark:border-slate-800 rounded p-2.5 space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{st.operation_name}</div>
                  <div className="text-[11px] text-slate-500">Current staff: {st.assigned_employees}</div>
                  <input
                    type="number"
                    min={0}
                    placeholder={String(st.assigned_employees)}
                    value={simStaffOverrides[String(st.operation_id)] ?? ''}
                    onChange={(e) =>
                      setSimStaffOverrides((prev) => ({ ...prev, [String(st.operation_id)]: e.target.value }))
                    }
                    className="w-full px-2 py-1 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                </div>
              ))}
            </div>
          )}

          {simResult && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="bg-slate-50 dark:bg-slate-950/60 rounded p-2.5">
                <div className="text-[11px] text-slate-500">Daily Output (Sim)</div>
                <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                  {simResult.simulated?.expected_daily_finished_toys}{' '}
                  <span className="text-xs text-emerald-700 dark:text-emerald-400">
                    ({simResult.delta?.daily_capacity_delta >= 0 ? '+' : ''}{simResult.delta?.daily_capacity_delta})
                  </span>
                </div>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950/60 rounded p-2.5">
                <div className="text-[11px] text-slate-500">Weekly Output (Sim)</div>
                <div className="font-mono text-base font-bold text-[#0084CC] dark:text-sky-400">
                  {simResult.simulated?.expected_weekly_finished_toys}{' '}
                  <span className="text-xs text-emerald-700 dark:text-emerald-400">
                    ({simResult.delta?.weekly_capacity_delta >= 0 ? '+' : ''}{simResult.delta?.weekly_capacity_delta})
                  </span>
                </div>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950/60 rounded p-2.5">
                <div className="text-[11px] text-slate-500">Monthly Output (Sim)</div>
                <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                  {simResult.simulated?.expected_monthly_finished_toys}{' '}
                  <span className="text-xs text-emerald-700 dark:text-emerald-400">
                    ({simResult.delta?.monthly_capacity_delta >= 0 ? '+' : ''}{simResult.delta?.monthly_capacity_delta})
                  </span>
                </div>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950/60 rounded p-2.5">
                <div className="text-[11px] text-slate-500">Est. Completion Days</div>
                <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                  {simResult.simulated?.estimated_completion_days ?? '—'}
                </div>
              </div>
            </div>
          )}
        </form>
      )}

      {showForecastHistory && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Forecast vs. Actual Accuracy History</h4>
            <span className="text-xs font-mono text-slate-500">{forecastHistory.length} snapshots</span>
          </div>
          {forecastHistory.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">No forecast accuracy snapshots saved yet. Use &ldquo;Save Snapshot&rdquo; on any order below.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Order</th>
                    <th className="py-2 px-3 text-right">Forecast Daily</th>
                    <th className="py-2 px-3 text-right">Actual Daily</th>
                    <th className="py-2 px-3 text-right">Accuracy %</th>
                    <th className="py-2 px-3">Primary Bottleneck</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {forecastHistory.slice(0, 20).map((fh) => (
                    <tr key={fh.id}>
                      <td className="py-2 px-3 font-mono">{String(fh.forecast_date || fh.created_at || '').slice(0, 10)}</td>
                      <td className="py-2 px-3 font-mono font-semibold">{fh.order_number || `WO-${fh.production_order_id}`}</td>
                      <td className="py-2 px-3 text-right font-mono">{fh.forecasted_daily_output}</td>
                      <td className="py-2 px-3 text-right font-mono">{fh.actual_daily_output}</td>
                      <td className="py-2 px-3 text-right font-mono">{fh.accuracy_pct != null ? `${Number(fh.accuracy_pct).toFixed(1)}%` : '—'}</td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{fh.bottleneck_operation_name || 'None'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {forecasts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          No open production work orders with configured product operation structures available to forecast.
        </div>
      ) : (
        <div className="space-y-5">
          {forecasts.map((item: any) => {
            const ord = item.order;
            const f = item.forecast;
            return (
              <div key={ord.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[#0084CC] dark:text-sky-400" />
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">{ord.order_number}</span>
                      <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">{ord.product_name}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Estimate Basis: <strong className="text-slate-800 dark:text-slate-200">{f.basis}</strong> — {f.basis_note}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-right">
                    <div>
                      <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Est. Daily</div>
                      <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">{f.expected_daily_finished_toys}</div>
                    </div>
                    <div>
                      <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Est. Weekly</div>
                      <div className="font-mono text-lg font-bold text-[#0084CC] dark:text-sky-400 tabular-nums">{f.expected_weekly_finished_toys}</div>
                    </div>
                    <div>
                      <div className="text-[11px] uppercase font-semibold text-slate-500 dark:text-slate-400">Est. Monthly</div>
                      <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">{f.expected_monthly_finished_toys}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRecordForecastSnapshot(ord.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0084CC] dark:text-sky-400 bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-800/70 rounded hover:bg-sky-50 dark:hover:bg-sky-950/40"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Save Snapshot
                    </button>
                  </div>
                </div>

                {f.stages && f.stages.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                          <th className="py-2 px-4">Operation Stage</th>
                          <th className="py-2 px-4 text-right">Assigned Staff</th>
                          <th className="py-2 px-4 text-right">Daily Op Cap.</th>
                          <th className="py-2 px-4 text-right">Toy Sets / Day</th>
                          <th className="py-2 px-4 text-right">WIP Buffer</th>
                          <th className="py-2 px-4">Constraint / Recommendation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {f.stages.map((s: any) => (
                          <tr key={s.operation_id} className={s.is_bottleneck ? 'bg-amber-50/50 dark:bg-amber-950/40' : ''}>
                            <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                              {s.operation_name}
                              {s.is_bottleneck && (
                                <span className="ml-2 inline-flex items-center gap-1 text-amber-800 dark:text-amber-300 font-bold">
                                  <AlertTriangle className="w-3 h-3" />
                                  Bottleneck
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">{s.assigned_employees}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">{Number(s.available_daily_units).toFixed(1)}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {Number(s.available_daily_toy_capacity).toFixed(1)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">{s.available_wip_qty}</td>
                            <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                              {s.additional_employees_needed > 0 ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-900 dark:text-amber-200">
                                  <ArrowRight className="w-3 h-3" />
                                  {s.recommendation}
                                </span>
                              ) : (
                                <span className="text-slate-500 dark:text-slate-400">{s.recommendation}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
