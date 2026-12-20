import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { useConfirm } from '../../context/ConfirmDialogContext';
import {
  FileSpreadsheet,
  FileText,
  Trophy,
  Sliders,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Award,
  Camera,
  History,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  UserCheck,
  BarChart3,
  CalendarClock,
  Printer,
  Edit3,
  Play,
  Trash2,
  Wallet,
  Calculator,
} from 'lucide-react';
import { Phase4CalculationEnginePanel } from './Phase4CalculationEnginePanel';

interface PerformanceRewardsSectionProps {
  mode: 'performance' | 'rewards';
  options: {
    departments: any[];
    employees?: any[];
    operations: any[];
    products: any[];
    work_orders: any[];
    shifts?: any[];
  };
  canViewPerformance?: boolean;
  canViewSelfScorecard?: boolean;
  canViewProdReports?: boolean;
  canViewRewards?: boolean;
  canExport: boolean;
  canManagePolicy: boolean;
  canManageRewards: boolean;
  canApproveRewards: boolean;
  canViewCalculations?: boolean;
  canRecalculate?: boolean;
  canReviewFlags?: boolean;
  canManageThresholds?: boolean;
}

const REWARD_CATEGORIES = [
  { value: 'best_employee_day', label: 'Best Employee of the Day' },
  { value: 'best_employee_week', label: 'Best Employee of the Week' },
  { value: 'best_employee_month', label: 'Best Employee of the Month' },
  { value: 'best_performer_operation', label: 'Best Performer by Operation' },
  { value: 'best_quality_performer', label: 'Best Quality Performer' },
  { value: 'most_consistent_employee', label: 'Most Consistent Employee' },
  { value: 'overall_best_employee', label: 'Overall Best Employee' },
  { value: 'annual_recognition', label: 'Annual Employee Recognition' },
];

const REWARD_TYPES = [
  'Cash Incentive',
  'Performance Bonus',
  'Certificate',
  'Gift / Voucher',
  'Performance Recognition',
];

export const PerformanceRewardsSection: React.FC<PerformanceRewardsSectionProps> = ({
  mode,
  options,
  canViewPerformance = false,
  canViewSelfScorecard = false,
  canViewProdReports = false,
  canViewRewards = false,
  canExport,
  canManagePolicy,
  canManageRewards,
  canApproveRewards,
  canViewCalculations = false,
  canRecalculate = false,
  canReviewFlags = false,
  canManageThresholds = false,
}) => {
  const { confirm } = useConfirm();
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);

  const [filters, setFilters] = useState({
    period: 'weekly' as 'daily' | 'weekly' | 'monthly' | 'custom',
    start_date: weekAgo,
    end_date: today,
    department_id: '',
    employee_id: '',
    operation_id: '',
    product_id: '',
    production_order_id: '',
    shift_id: '',
    workstation: '',
    quality_status: 'all',
    sort_by: 'final_score',
    sort_dir: 'desc' as 'asc' | 'desc',
    page: 1,
    limit: 25,
  });

  const [report, setReport] = useState<any | null>(null);
  const [policy, setPolicy] = useState<any | null>(null);
  const [policyHistory, setPolicyHistory] = useState<any[]>([]);
  const [policyReason, setPolicyReason] = useState('');
  const [showPolicyEditor, setShowPolicyEditor] = useState(false);

  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);

  const [rewardCategory, setRewardCategory] = useState('best_employee_week');
  const [rewardOpId, setRewardOpId] = useState('');
  const [nomRewardType, setNomRewardType] = useState('Cash Incentive');
  const [nomRewardAmount, setNomRewardAmount] = useState('0');
  const [candidates, setCandidates] = useState<any[]>([]);
  const [rewardHistory, setRewardHistory] = useState<any[]>([]);
  const [rewardRules, setRewardRules] = useState<any[]>([]);
  const [ruleForm, setRuleForm] = useState({
    rule_name: '',
    category: 'best_employee_month',
    frequency: 'monthly' as 'daily' | 'weekly' | 'monthly' | 'annual' | 'custom',
    min_productivity_pct: '90',
    min_quality_pct: '95',
    min_working_days: '5',
    reward_type: 'Performance Bonus',
    reward_amount: '1000',
  });

  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Phase 1 & Phase 4: Performance sub-tabs (Scoreboard, Calculation Engine, My Scorecard, Production Reports, Scheduled Reports)
  const [perfSubTab, setPerfSubTab] = useState<'scoreboard' | 'phase4_engine' | 'self' | 'production_reports' | 'scheduled_reports'>('scoreboard');
  const [selfScorecard, setSelfScorecard] = useState<any | null>(null);
  const [prodSummary, setProdSummary] = useState<any | null>(null);
  const [prodPeriod, setProdPeriod] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [scheduledReports, setScheduledReports] = useState<any[]>([]);
  const [scheduledRuns, setScheduledRuns] = useState<any[]>([]);
  const [schedForm, setSchedForm] = useState({
    schedule_name: '',
    report_type: 'performance_summary',
    frequency: 'weekly',
    format: 'xlsx',
    recipients: '',
  });

  // Phase 1: Rewards rule editing, disbursement, payout summary & printable certificate
  const [payoutSummary, setPayoutSummary] = useState<any | null>(null);
  const [disburseTarget, setDisburseTarget] = useState<any | null>(null);
  const [disburseRef, setDisburseRef] = useState('');
  const [disburseNotes, setDisburseNotes] = useState('');
  const [certificate, setCertificate] = useState<any | null>(null);
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);

  const applyQuickPeriod = (period: 'daily' | 'weekly' | 'monthly' | 'custom') => {
    const now = new Date();
    const end = now.toISOString().slice(0, 10);
    let start = end;
    if (period === 'weekly') {
      start = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    } else if (period === 'monthly') {
      start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    } else if (period === 'custom') {
      start = filters.start_date;
    }
    setFilters((prev) => ({ ...prev, period, start_date: start, end_date: end, page: 1 }));
  };

  const buildReportParams = () => ({
    period: filters.period,
    start_date: filters.start_date,
    end_date: filters.end_date,
    department_id: filters.department_id ? Number(filters.department_id) : undefined,
    employee_id: filters.employee_id ? Number(filters.employee_id) : undefined,
    operation_id: filters.operation_id ? Number(filters.operation_id) : undefined,
    product_id: filters.product_id ? Number(filters.product_id) : undefined,
    production_order_id: filters.production_order_id ? Number(filters.production_order_id) : undefined,
    shift_id: filters.shift_id ? Number(filters.shift_id) : undefined,
    workstation: filters.workstation.trim() || undefined,
    quality_status: filters.quality_status !== 'all' ? filters.quality_status : undefined,
  });

  const loadPerformance = async () => {
    setLoading(true);
    setError(null);
    const [repRes, polRes, histRes, snapRes] = await Promise.all([
      api.operationsEngine.getPerformanceReport({
        ...buildReportParams(),
        sort_by: filters.sort_by,
        sort_dir: filters.sort_dir,
        page: filters.page,
        limit: filters.limit,
      }),
      api.operationsEngine.getScoringPolicy(),
      api.operationsEngine.getScoringPolicyHistory(),
      api.operationsEngine.listPerformanceSnapshots(),
    ]);
    if (repRes.success) setReport(repRes.data);
    else setError(repRes.message || 'Unable to compute performance report.');
    if (polRes.success && polRes.data) setPolicy(polRes.data);
    if (histRes.success && Array.isArray(histRes.data)) setPolicyHistory(histRes.data);
    if (snapRes.success && Array.isArray(snapRes.data)) setSnapshots(snapRes.data);
    setLoading(false);
  };

  const loadRewards = async () => {
    setLoading(true);
    setError(null);
    const [candRes, histRes, rulesRes, payRes] = await Promise.all([
      api.operationsEngine.getRewardCandidates({
        period: rewardCategory === 'annual_recognition' ? 'custom' : filters.period,
        start_date: filters.start_date,
        end_date: filters.end_date,
        category: rewardCategory,
        operation_id: rewardOpId ? Number(rewardOpId) : undefined,
      }),
      api.operationsEngine.listRewardHistory(),
      api.operationsEngine.listRewardRules(),
      api.operationsEngine.getRewardPayoutSummary(),
    ]);
    if (candRes.success && candRes.data?.candidates) setCandidates(candRes.data.candidates);
    else setCandidates([]);
    if (histRes.success && Array.isArray(histRes.data)) setRewardHistory(histRes.data);
    if (rulesRes.success && Array.isArray(rulesRes.data)) setRewardRules(rulesRes.data);
    if (payRes.success && payRes.data) setPayoutSummary(payRes.data);
    setLoading(false);
  };

  const loadSelfScorecard = async () => {
    setLoading(true);
    setError(null);
    const res = await api.operationsEngine.getSelfScorecard();
    if (res.success) setSelfScorecard(res.data);
    else setError(res.message || 'Unable to load your self-service scorecard.');
    setLoading(false);
  };

  const loadProductionSummary = async (periodArg = prodPeriod) => {
    setLoading(true);
    setError(null);
    const res = await api.operationsEngine.getProductionSummaryReport({ period: periodArg });
    if (res.success) setProdSummary(res.data);
    else setError(res.message || 'Unable to load production summary report.');
    setLoading(false);
  };

  const loadScheduledReports = async () => {
    setLoading(true);
    setError(null);
    const [sRes, rRes] = await Promise.all([
      api.operationsEngine.listScheduledReports(),
      api.operationsEngine.listScheduledReportRuns(),
    ]);
    if (sRes.success && Array.isArray(sRes.data)) setScheduledReports(sRes.data);
    if (rRes.success && Array.isArray(rRes.data)) setScheduledRuns(rRes.data);
    setLoading(false);
  };

  useEffect(() => {
    if (mode !== 'performance') return;
    const isCurrentAllowed =
      (perfSubTab === 'scoreboard' && canViewPerformance) ||
      (perfSubTab === 'phase4_engine' && canViewCalculations) ||
      (perfSubTab === 'self' && canViewSelfScorecard) ||
      ((perfSubTab === 'production_reports' || perfSubTab === 'scheduled_reports') && canViewProdReports);
    if (!isCurrentAllowed) {
      if (canViewPerformance) setPerfSubTab('scoreboard');
      else if (canViewCalculations) setPerfSubTab('phase4_engine');
      else if (canViewSelfScorecard) setPerfSubTab('self');
      else if (canViewProdReports) setPerfSubTab('production_reports');
    }
  }, [mode, perfSubTab, canViewPerformance, canViewCalculations, canViewSelfScorecard, canViewProdReports]);

  useEffect(() => {
    if (mode === 'performance') {
      if (perfSubTab === 'scoreboard' && canViewPerformance) loadPerformance();
      else if (perfSubTab === 'self' && canViewSelfScorecard) loadSelfScorecard();
      else if (perfSubTab === 'production_reports' && canViewProdReports) loadProductionSummary(prodPeriod);
      else if (perfSubTab === 'scheduled_reports' && canViewProdReports) loadScheduledReports();
    } else if (mode === 'rewards' && canViewRewards) {
      loadRewards();
    }
  }, [
    mode,
    perfSubTab,
    prodPeriod,
    filters.period,
    filters.page,
    filters.sort_by,
    filters.sort_dir,
    rewardCategory,
    rewardOpId,
    canViewPerformance,
    canViewSelfScorecard,
    canViewProdReports,
    canViewRewards,
  ]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    setError(null);
    setNotice(null);
    const sum = Number(policy.productivity_weight) + Number(policy.quality_weight) + Number(policy.consistency_weight);
    if (Math.abs(sum - 100) > 0.01) {
      setError(`Weights must total 100.00%. Current sum is ${sum.toFixed(2)}%.`);
      return;
    }
    const res = await api.operationsEngine.saveScoringPolicy({
      policy_name: policy.policy_name || 'Active Manufacturing Evaluation Policy',
      productivity_weight: Number(policy.productivity_weight),
      quality_weight: Number(policy.quality_weight),
      consistency_weight: Number(policy.consistency_weight),
      productivity_metric_mode: policy.productivity_metric_mode || 'gross_output',
      quality_metric_mode: policy.quality_metric_mode || 'final_acceptance',
      max_productivity_score_cap: Number(policy.max_productivity_score_cap ?? 120),
      max_final_score_scale: Number(policy.max_final_score_scale ?? 100),
      consistency_min_productivity_pct: Number(policy.consistency_min_productivity_pct ?? 85),
      consistency_min_quality_pct: Number(policy.consistency_min_quality_pct ?? 95),
      min_eligible_workdays_weekly: Number(policy.min_eligible_workdays_weekly ?? 3),
      min_eligible_workdays_monthly: Number(policy.min_eligible_workdays_monthly ?? 15),
      min_reward_productivity_pct: Number(policy.min_reward_productivity_pct ?? 90),
      min_reward_quality_pct: Number(policy.min_reward_quality_pct ?? 95),
      hardware_debounce_seconds: Number(policy.hardware_debounce_seconds ?? 2),
      change_reason: policyReason.trim() || 'Policy revision via Operations Performance Engine',
    });
    if (!res.success) {
      setError(res.message || 'Failed to save scoring policy.');
      return;
    }
    setNotice(`Scoring policy saved as version v${res.data?.version_number || ''}.`);
    setPolicyReason('');
    setShowPolicyEditor(false);
    await loadPerformance();
  };

  const handleSaveSnapshot = async () => {
    setSavingSnapshot(true);
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.createPerformanceSnapshot({
      period: filters.period,
      start_date: filters.start_date,
      end_date: filters.end_date,
      department_id: filters.department_id ? Number(filters.department_id) : undefined,
      employee_id: filters.employee_id ? Number(filters.employee_id) : undefined,
      operation_id: filters.operation_id ? Number(filters.operation_id) : undefined,
      product_id: filters.product_id ? Number(filters.product_id) : undefined,
    });
    setSavingSnapshot(false);
    if (!res.success) {
      setError(res.message || 'Failed to save immutable snapshot.');
      return;
    }
    setNotice(res.message || 'Immutable performance calculation snapshot stored in PostgreSQL.');
    await loadPerformance();
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(format);
    setError(null);
    try {
      await api.operationsEngine.exportPerformanceReport(format, buildReportParams());
    } catch (e: any) {
      setError(e?.message || 'Report export failed.');
    } finally {
      setExporting(null);
    }
  };

  const handleNominate = async (cand: any) => {
    setError(null);
    setNotice(null);
    const periodType =
      rewardCategory === 'annual_recognition'
        ? 'annual'
        : rewardCategory === 'best_employee_day'
        ? 'daily'
        : rewardCategory === 'best_employee_week'
        ? 'weekly'
        : rewardCategory === 'best_employee_month'
        ? 'monthly'
        : 'custom';
    const res = await api.operationsEngine.nominateReward({
      employee_id: cand.employee_id,
      category: rewardCategory,
      period_type: periodType,
      period_start: filters.start_date,
      period_end: filters.end_date,
      operation_id: rewardOpId ? Number(rewardOpId) : null,
      reward_type: nomRewardType,
      reward_amount: Number(nomRewardAmount) || 0,
      review_notes: `Nominated via fair operation-weighted ranking (${cand.scoring_band}).`,
    });
    if (!res.success) {
      setError(res.message || 'Failed to nominate employee.');
      return;
    }
    setNotice(`Nomination ${res.data?.award_code || ''} submitted for mandatory management approval.`);
    await loadRewards();
  };

  const handleRewardDecision = async (id: number, decision: 'approved' | 'rejected') => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.decideReward(id, {
      decision,
      review_notes: decision === 'approved' ? 'Approved by management after fair score review.' : 'Rejected during review.',
    });
    if (!res.success) {
      setError(res.message || 'Unable to record approval decision.');
      return;
    }
    setNotice(`Reward status updated to ${decision.toUpperCase()}.`);
    await loadRewards();
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      rule_name: ruleForm.rule_name.trim(),
      category: ruleForm.category,
      frequency: ruleForm.frequency,
      min_productivity_pct: Number(ruleForm.min_productivity_pct),
      min_quality_pct: Number(ruleForm.min_quality_pct),
      min_working_days: Number(ruleForm.min_working_days),
      reward_type: ruleForm.reward_type.trim() || 'Performance Bonus',
      reward_amount: Number(ruleForm.reward_amount) || 0,
    };
    const res = editingRuleId
      ? await api.operationsEngine.updateRewardRule(editingRuleId, payload)
      : await api.operationsEngine.saveRewardRule(payload);
    if (!res.success) {
      setError(res.message || 'Failed to save reward rule.');
      return;
    }
    setNotice(editingRuleId ? 'Reward rule updated.' : `Reward rule ${res.data?.rule_code || ''} created.`);
    setEditingRuleId(null);
    setRuleForm({ ...ruleForm, rule_name: '' });
    await loadRewards();
  };

  const handleToggleRewardRule = async (rr: any) => {
    if (rr.is_active) {
      const confirmed = await confirm({
        title: 'Disable Reward Rule?',
        message: `Are you sure you want to disable reward rule "${rr.rule_name || rr.rule_code}"?`,
        secondaryMessage: 'Disabled rules will not evaluate new awards while preserving past awards.',
        confirmLabel: 'Yes, Disable',
        cancelLabel: 'Cancel',
        variant: 'warning',
      });
      if (!confirmed) return;
    }
    const res = await api.operationsEngine.updateRewardRule(rr.id, { is_active: !rr.is_active });
    if (!res.success) {
      setError(res.message || 'Failed to update rule status.');
      return;
    }
    await loadRewards();
  };

  const handleDisburseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disburseTarget) return;
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.disburseReward(disburseTarget.id, {
      payout_reference: disburseRef.trim(),
      payout_notes: disburseNotes.trim() || undefined,
    });
    if (!res.success) {
      setError(res.message || 'Failed to mark reward as disbursed.');
      return;
    }
    setNotice(`Reward ${disburseTarget.award_code} marked as DISBURSED (Ref: ${disburseRef.trim()}).`);
    setDisburseTarget(null);
    setDisburseRef('');
    setDisburseNotes('');
    await loadRewards();
  };

  const handleOpenCertificate = async (id: number) => {
    setError(null);
    const res = await api.operationsEngine.getRewardCertificate(id);
    if (!res.success) {
      setError(res.message || 'Unable to generate award certificate.');
      return;
    }
    setCertificate(res.data);
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const recipients = schedForm.recipients
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await api.operationsEngine.createScheduledReport({
      schedule_name: schedForm.schedule_name.trim(),
      report_type: schedForm.report_type,
      frequency: schedForm.frequency,
      format: schedForm.format,
      recipients,
    });
    if (!res.success) {
      setError(res.message || 'Failed to create scheduled report.');
      return;
    }
    setNotice(`Scheduled report "${schedForm.schedule_name}" created.`);
    setSchedForm({ ...schedForm, schedule_name: '', recipients: '' });
    await loadScheduledReports();
  };

  const handleRunScheduleNow = async (id: number) => {
    setError(null);
    setNotice(null);
    const res = await api.operationsEngine.runScheduledReportNow(id);
    if (!res.success) {
      setError(res.message || 'Failed to execute scheduled report.');
      return;
    }
    setNotice(res.message || `Scheduled report executed (status: ${res.data?.delivery_status || 'completed'}).`);
    await loadScheduledReports();
  };

  const handleDeleteSchedule = async (id: number) => {
    const confirmed = await confirm({
      title: 'Delete Scheduled Report?',
      message: 'Are you sure you want to delete this scheduled report?',
      secondaryMessage: 'This action cannot be undone.',
      confirmLabel: 'Yes, Delete',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;
    const res = await api.operationsEngine.deleteScheduledReport(id);
    if (!res.success) {
      setError(res.message || 'Failed to delete schedule.');
      return;
    }
    await loadScheduledReports();
  };

  if (mode === 'performance') {
    const rows = report?.records || [];
    const activePolicy = report?.policy || policy;
    const bestByOp = report?.best_performers_by_operation || [];
    const dailyTrends = report?.daily_trends || [];
    const improvement = report?.improvement_summary || null;

    return (
      <div className="space-y-5">
        {/* Performance & Reporting Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-200 dark:border-slate-800 pb-2.5">
          {[
            { id: 'scoreboard', label: 'Scoreboard & Policy', icon: Trophy, visible: canViewPerformance },
            { id: 'phase4_engine', label: 'Calculation Engine', icon: Calculator, visible: canViewCalculations },
            { id: 'self', label: 'My Scorecard', icon: UserCheck, visible: canViewSelfScorecard },
            { id: 'production_reports', label: 'Production Reports', icon: BarChart3, visible: canViewProdReports },
            { id: 'scheduled_reports', label: 'Scheduled Reports', icon: CalendarClock, visible: canViewProdReports },
          ]
            .filter((tab) => tab.visible)
            .map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPerfSubTab(tab.id as any)}
                  className={`inline-flex items-center gap-1.5 pb-1.5 text-xs font-semibold border-b-2 transition-colors ${
                    perfSubTab === tab.id
                      ? 'border-[#0084CC] text-slate-900 dark:text-slate-100'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
        </div>

        {perfSubTab === 'phase4_engine' && canViewCalculations && (
          <Phase4CalculationEnginePanel
            options={options}
            canRecalculate={canRecalculate}
            canReviewFlags={canReviewFlags}
            canManageThresholds={canManageThresholds}
          />
        )}

        {perfSubTab === 'self' && canViewSelfScorecard && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Employee Self-Service Scorecard</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Strictly scoped to your own linked Performance Employee record.</p>
              </div>
              <button type="button" onClick={loadSelfScorecard} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200">
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            {error && <div className="p-3 text-xs rounded border border-rose-200 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300">{error}</div>}
            {!selfScorecard ? (
              <div className="p-8 text-center text-xs text-slate-500 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">Loading your scorecard...</div>
            ) : !selfScorecard.linked ? (
              <div className="p-8 text-center text-sm text-slate-500 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                {selfScorecard.message || 'Your account is not linked to a Performance Employee record yet.'}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">{selfScorecard.employee?.name}</div>
                    <div className="text-xs font-mono text-slate-500">
                      {selfScorecard.employee?.emp_id} · {selfScorecard.employee?.department || 'Unassigned'} · HW {selfScorecard.employee?.hardware_id || 'None'}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {[
                    { label: 'Today (Daily)', rec: selfScorecard.daily },
                    { label: 'Last 7 Days (Weekly)', rec: selfScorecard.weekly },
                    { label: 'Month-to-Date (Monthly)', rec: selfScorecard.monthly },
                  ].map((b) => (
                    <div key={b.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">{b.label}</div>
                      {!b.rec ? (
                        <p className="text-xs text-slate-400 py-2">No output logged in this period.</p>
                      ) : (
                        <>
                          <div className="font-mono text-2xl font-bold text-[#0084CC] dark:text-sky-400">
                            {Number(b.rec.final_score || 0).toFixed(2)}
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5 font-mono">
                            <div>Productivity: {Number(b.rec.gross_productivity_pct || 0).toFixed(1)}%</div>
                            <div>Quality: {b.rec.effective_quality_score != null ? `${Number(b.rec.effective_quality_score).toFixed(1)}%` : 'Pending'}</div>
                            <div>Units: {b.rec.total_submitted_qty} sub / {b.rec.total_final_accepted_qty} acc</div>
                            <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">{b.rec.scoring_band}</div>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                {canViewRewards && (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-2">My Recognition &amp; Reward History</h4>
                    {(selfScorecard.rewards || []).length === 0 ? (
                      <p className="text-xs text-slate-500">No awards recorded yet.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {(selfScorecard.rewards || []).map((rw: any) => (
                          <div key={rw.id} className="py-2 flex items-center justify-between">
                            <div>
                              <span className="font-mono font-bold">{rw.award_code}</span> · {rw.category} ({rw.reward_type})
                            </div>
                            <div className="font-mono uppercase font-semibold text-emerald-700 dark:text-emerald-400">
                              {rw.approval_status} · Score {Number(rw.final_score || 0).toFixed(1)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {perfSubTab === 'production_reports' && canViewProdReports && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Production Summary Reports</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Daily, weekly, and monthly production breakdown across products, operations, work orders, quality, and WIP.</p>
              </div>
              <div className="flex items-center gap-2">
                {(['daily', 'weekly', 'monthly'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setProdPeriod(p)}
                    className={`px-3 py-1 text-xs font-semibold rounded capitalize ${
                      prodPeriod === p ? 'bg-[#0084CC] text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            {error && <div className="p-3 text-xs rounded border border-rose-200 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300">{error}</div>}
            {!prodSummary ? (
              <div className="p-8 text-center text-xs text-slate-500 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">Loading production report...</div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                    <div className="text-slate-500">QC Submitted / Accepted</div>
                    <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                      {prodSummary.quality_summary?.submitted_qty ?? 0} / {prodSummary.quality_summary?.accepted_qty ?? 0}
                    </div>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                    <div className="text-slate-500">Acceptance Rate</div>
                    <div className="font-mono text-lg font-bold text-emerald-700 dark:text-emerald-400">
                      {prodSummary.quality_summary?.acceptance_rate_pct != null ? `${prodSummary.quality_summary.acceptance_rate_pct}%` : '—'}
                    </div>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                    <div className="text-slate-500">WIP Produced / Approved</div>
                    <div className="font-mono text-lg font-bold text-[#0084CC] dark:text-sky-400">
                      {prodSummary.wip_summary?.produced_wip ?? 0} / {prodSummary.wip_summary?.approved_wip ?? 0}
                    </div>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                    <div className="text-slate-500">WIP Consumed in Assembly</div>
                    <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                      {prodSummary.wip_summary?.consumed_wip ?? 0}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                    <h4 className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300 mb-2">Output by Product</h4>
                    {(prodSummary.by_product || []).length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">No product output recorded in this period.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {(prodSummary.by_product || []).map((bp: any, i: number) => (
                          <div key={`${bp.product_id}-${i}`} className="py-2 flex justify-between">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{bp.product_name}</span>
                            <span className="font-mono">{bp.component_output} units · {bp.active_operators} staff</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                    <h4 className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300 mb-2">Output by Operation</h4>
                    {(prodSummary.by_operation || []).length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">No operation output recorded in this period.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {(prodSummary.by_operation || []).map((bo: any, i: number) => (
                          <div key={`${bo.operation_id}-${i}`} className="py-2 flex justify-between">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{bo.operation_name}</span>
                            <span className="font-mono">{bo.produced_qty} units · {bo.operator_count} staff</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {perfSubTab === 'scheduled_reports' && canViewProdReports && (
          <div className="space-y-4">
            {error && <div className="p-3 text-xs rounded border border-rose-200 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300">{error}</div>}
            {notice && <div className="p-3 text-xs rounded border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">{notice}</div>}
            {canExport && (
              <form onSubmit={handleCreateSchedule} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 text-xs">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Create Scheduled Report</h4>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="Schedule name *"
                    value={schedForm.schedule_name}
                    onChange={(e) => setSchedForm({ ...schedForm, schedule_name: e.target.value })}
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                  <select
                    value={schedForm.report_type}
                    onChange={(e) => setSchedForm({ ...schedForm, report_type: e.target.value })}
                    className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="performance_summary">Performance Summary</option>
                    <option value="production_summary">Production Summary</option>
                    <option value="quality_pareto">Quality &amp; Defect Pareto</option>
                    <option value="forecast_bottlenecks">Forecast &amp; Bottlenecks</option>
                  </select>
                  <select
                    value={schedForm.frequency}
                    onChange={(e) => setSchedForm({ ...schedForm, frequency: e.target.value })}
                    className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Recipients (comma emails)"
                    value={schedForm.recipients}
                    onChange={(e) => setSchedForm({ ...schedForm, recipients: e.target.value })}
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
                  />
                  <button type="submit" className="px-3 py-1.5 font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                    Save Schedule
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configured Schedules ({scheduledReports.length})</h4>
                {scheduledReports.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No scheduled reports configured yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {scheduledReports.map((sc) => (
                      <div key={sc.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{sc.schedule_name}</div>
                          <div className="text-slate-500 font-mono">
                            {sc.report_type} · {sc.frequency} · {sc.format}
                          </div>
                        </div>
                        {canExport && (
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => handleRunScheduleNow(sc.id)} className="inline-flex items-center gap-1 text-[#0084CC] dark:text-sky-400 font-semibold hover:underline">
                              <Play className="w-3 h-3" />
                              Run Now
                            </button>
                            <button type="button" onClick={() => handleDeleteSchedule(sc.id)} className="text-rose-600 dark:text-rose-400 hover:underline">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Delivery &amp; Execution History ({scheduledRuns.length})</h4>
                {scheduledRuns.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No scheduled report runs recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-64 overflow-y-auto">
                    {scheduledRuns.slice(0, 20).map((run) => (
                      <div key={run.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{run.schedule_name || `Schedule #${run.schedule_id}`}</div>
                          <div className="text-[11px] text-slate-500">{run.delivery_notes || run.triggered_by}</div>
                        </div>
                        <span className="font-mono uppercase text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          {run.delivery_status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {perfSubTab === 'scoreboard' && canViewPerformance && (
        <>
        {/* Filter Bar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              {(['daily', 'weekly', 'monthly', 'custom'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyQuickPeriod(p)}
                  className={`px-3 py-1 text-xs font-semibold rounded capitalize transition-colors ${
                    filters.period === p
                      ? 'bg-[#0084CC] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            {improvement && (
              <div className="flex items-center gap-3 text-xs font-mono text-slate-600 dark:text-slate-300">
                <span>
                  vs Prior ({improvement.previous_period_start}–{improvement.previous_period_end}):
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 font-semibold ${
                    Number(improvement.score_delta) >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {Number(improvement.score_delta) >= 0 ? (
                    <TrendingUp className="w-3.5 h-3.5" />
                  ) : (
                    <TrendingDown className="w-3.5 h-3.5" />
                  )}
                  Score {Number(improvement.score_delta) >= 0 ? '+' : ''}
                  {Number(improvement.score_delta).toFixed(2)}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Prod {Number(improvement.productivity_delta_pct) >= 0 ? '+' : ''}
                  {Number(improvement.productivity_delta_pct).toFixed(2)}%
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2.5 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">From Date</label>
              <input
                type="date"
                value={filters.start_date}
                onChange={(e) => setFilters({ ...filters, period: 'custom', start_date: e.target.value, page: 1 })}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">To Date</label>
              <input
                type="date"
                value={filters.end_date}
                onChange={(e) => setFilters({ ...filters, period: 'custom', end_date: e.target.value, page: 1 })}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Department</label>
              <select
                value={filters.department_id}
                onChange={(e) => setFilters({ ...filters, department_id: e.target.value, page: 1 })}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">All Departments</option>
                {options.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Employee</label>
              <select
                value={filters.employee_id}
                onChange={(e) => setFilters({ ...filters, employee_id: e.target.value, page: 1 })}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">All Employees</option>
                {(options.employees || []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.emp_id} — {emp.first_name} {emp.last_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Operation</label>
              <select
                value={filters.operation_id}
                onChange={(e) => setFilters({ ...filters, operation_id: e.target.value, page: 1 })}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">All Operations</option>
                {options.operations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Product</label>
              <select
                value={filters.product_id}
                onChange={(e) => setFilters({ ...filters, product_id: e.target.value, page: 1 })}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">All Products</option>
                {options.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.product_name || p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Work Order</label>
              <select
                value={filters.production_order_id}
                onChange={(e) => setFilters({ ...filters, production_order_id: e.target.value, page: 1 })}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">All Work Orders</option>
                {options.work_orders.map((wo) => (
                  <option key={wo.id} value={wo.id}>
                    {wo.order_number || wo.wo_number || wo.work_order_number}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Shift</label>
              <select
                value={filters.shift_id}
                onChange={(e) => setFilters({ ...filters, shift_id: e.target.value, page: 1 })}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">All Shifts</option>
                {(options.shifts || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Quality Status</label>
              <select
                value={filters.quality_status}
                onChange={(e) => setFilters({ ...filters, quality_status: e.target.value, page: 1 })}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Statuses</option>
                <option value="inspected">Inspected Only</option>
                <option value="pending_inspection">Pending Inspection</option>
                <option value="has_rejections">Has Rejections</option>
                <option value="has_rework">Has Rework</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Workstation</label>
              <input
                type="text"
                placeholder="e.g., STN-01"
                value={filters.workstation}
                onChange={(e) => setFilters({ ...filters, workstation: e.target.value, page: 1 })}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="col-span-2 flex items-center justify-end gap-2">
              <button
                onClick={loadPerformance}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Apply Filters
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
            <div>
              {activePolicy && (
                <span>
                  Policy v{activePolicy.version_number || 1}:{' '}
                  <strong className="font-mono">Prod {activePolicy.productivity_weight}%</strong> (
                  {activePolicy.productivity_metric_mode === 'accepted_output' ? 'Accepted' : 'Completed'}) ·{' '}
                  <strong className="font-mono">QC {activePolicy.quality_weight}%</strong> ·{' '}
                  <strong className="font-mono">Cons {activePolicy.consistency_weight}%</strong> · Scale Cap{' '}
                  <span className="font-mono">{activePolicy.max_final_score_scale ?? 100}</span>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canManagePolicy && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPolicyEditor((p) => !p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    Scoring Policy
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSnapshot}
                    disabled={savingSnapshot || rows.length === 0}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-[#0084CC] dark:text-sky-400 bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-800/70 hover:bg-sky-50 dark:hover:bg-sky-950/50 rounded disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {savingSnapshot ? 'Snapshotting...' : 'Save Snapshot'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setShowSnapshots((s) => !s)}
                className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded"
              >
                <History className="w-3.5 h-3.5" />
                Snapshots ({snapshots.length})
              </button>
              {canExport && (
                <>
                  <button
                    onClick={() => handleExport('xlsx')}
                    disabled={exporting !== null}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-emerald-800 dark:text-emerald-300 bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800/70 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 rounded disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    {exporting === 'xlsx' ? 'Exporting...' : 'Excel (.xlsx)'}
                  </button>
                  <button
                    onClick={() => handleExport('pdf')}
                    disabled={exporting !== null}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded disabled:opacity-50"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {exporting === 'pdf' ? 'Exporting...' : 'PDF'}
                  </button>
                </>
              )}
            </div>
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

        {/* Configurable Scoring Policy & Version History */}
        {showPolicyEditor && policy && (
          <form onSubmit={handleSavePolicy} className="bg-slate-50 dark:bg-slate-950/60 border border-slate-300 dark:border-slate-700 rounded-lg p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Configurable Fair Performance Scoring Policy (v{policy.version_number || 1})
              </h4>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Weight Total: {(Number(policy.productivity_weight) + Number(policy.quality_weight) + Number(policy.consistency_weight)).toFixed(1)}%
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Productivity Weight %</label>
                <input
                  type="number"
                  step="0.5"
                  value={policy.productivity_weight}
                  onChange={(e) => setPolicy({ ...policy, productivity_weight: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Quality Weight %</label>
                <input
                  type="number"
                  step="0.5"
                  value={policy.quality_weight}
                  onChange={(e) => setPolicy({ ...policy, quality_weight: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Consistency Weight %</label>
                <input
                  type="number"
                  step="0.5"
                  value={policy.consistency_weight}
                  onChange={(e) => setPolicy({ ...policy, consistency_weight: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Productivity Basis</label>
                <select
                  value={policy.productivity_metric_mode || 'gross_output'}
                  onChange={(e) => setPolicy({ ...policy, productivity_metric_mode: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="gross_output">Valid Completed Output (Default)</option>
                  <option value="accepted_output">QC Accepted Output Only</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Quality Metric</label>
                <select
                  value={policy.quality_metric_mode || 'final_acceptance'}
                  onChange={(e) => setPolicy({ ...policy, quality_metric_mode: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="final_acceptance">Final Acceptance %</option>
                  <option value="first_pass">First-Pass Yield %</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Max Prod Cap %</label>
                <input
                  type="number"
                  value={policy.max_productivity_score_cap}
                  onChange={(e) => setPolicy({ ...policy, max_productivity_score_cap: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Final Score Scale Cap</label>
                <input
                  type="number"
                  value={policy.max_final_score_scale ?? 100}
                  onChange={(e) => setPolicy({ ...policy, max_final_score_scale: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Min Days (Wk / Mo)</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    value={policy.min_eligible_workdays_weekly ?? 3}
                    onChange={(e) => setPolicy({ ...policy, min_eligible_workdays_weekly: Number(e.target.value) })}
                    className="w-1/2 px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="number"
                    min={1}
                    value={policy.min_eligible_workdays_monthly ?? 15}
                    onChange={(e) => setPolicy({ ...policy, min_eligible_workdays_monthly: Number(e.target.value) })}
                    className="w-1/2 px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Debounce (sec)</label>
                <input
                  type="number"
                  min={0}
                  value={policy.hardware_debounce_seconds}
                  onChange={(e) => setPolicy({ ...policy, hardware_debounce_seconds: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Revision Note</label>
                <input
                  type="text"
                  placeholder="Reason for update"
                  value={policyReason}
                  onChange={(e) => setPolicyReason(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowPolicyEditor(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
                Save Policy Version
              </button>
            </div>

            {policyHistory.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Policy Version History</div>
                <div className="max-h-36 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <th className="py-1 pr-3">Ver</th>
                        <th className="py-1 pr-3">Weights (P/Q/C)</th>
                        <th className="py-1 pr-3">Mode</th>
                        <th className="py-1 pr-3">Changed By</th>
                        <th className="py-1">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {policyHistory.slice(0, 10).map((ph) => (
                        <tr key={ph.id}>
                          <td className="py-1 pr-3 font-mono font-semibold">v{ph.version_number}</td>
                          <td className="py-1 pr-3 font-mono">
                            {ph.productivity_weight}/{ph.quality_weight}/{ph.consistency_weight}
                          </td>
                          <td className="py-1 pr-3">{ph.productivity_metric_mode}</td>
                          <td className="py-1 pr-3 text-slate-500 dark:text-slate-400">{ph.changed_by || '—'}</td>
                          <td className="py-1 text-slate-600 dark:text-slate-300">{ph.change_reason || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </form>
        )}

        {/* Immutable Historical Snapshots Drawer */}
        {showSnapshots && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Immutable Historical Performance Snapshots</h4>
              <button onClick={() => setShowSnapshots(false)} className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-slate-200">
                Close
              </button>
            </div>
            {snapshots.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No historical performance snapshots saved in PostgreSQL yet.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                      <th className="py-2 px-3">Snapshot</th>
                      <th className="py-2 px-3">Employee</th>
                      <th className="py-2 px-3">Period</th>
                      <th className="py-2 px-3">Time Basis</th>
                      <th className="py-2 px-3 text-right">Gross / Acc %</th>
                      <th className="py-2 px-3 text-right">Quality %</th>
                      <th className="py-2 px-3 text-right">Final Score</th>
                      <th className="py-2 px-3">Generated By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {snapshots.slice(0, 25).map((s) => (
                      <tr key={s.id}>
                        <td className="py-2 px-3 font-mono font-semibold">{s.snapshot_code}</td>
                        <td className="py-2 px-3">
                          {s.first_name} {s.last_name} ({s.emp_id})
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {String(s.period_start).slice(0, 10)} – {String(s.period_end).slice(0, 10)}
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{s.time_basis}</td>
                        <td className="py-2 px-3 text-right font-mono">
                          {Number(s.gross_productivity_pct).toFixed(1)}% / {Number(s.accepted_productivity_pct).toFixed(1)}%
                        </td>
                        <td className="py-2 px-3 text-right font-mono">{Number(s.effective_quality_score).toFixed(1)}%</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-[#0084CC] dark:text-sky-400">
                          {Number(s.final_score).toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400">{s.generated_by || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Best Performer by Operation Summary */}
        {bestByOp.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {bestByOp.slice(0, 8).map((bo: any) => (
              <div
                key={`${bo.operation_id}-${bo.employee_id}`}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0084CC] dark:text-sky-400">
                    Top in {bo.operation_name}
                  </span>
                  <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                </div>
                <div className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {bo.employee_name}
                </div>
                <div className="mt-1 flex items-center justify-between text-xs font-mono text-slate-600 dark:text-slate-400">
                  <span>{bo.emp_id}</span>
                  <span>
                    Prod {Number(bo.gross_productivity_pct).toFixed(1)}% · Score{' '}
                    <strong className="text-slate-900 dark:text-slate-100">{Number(bo.final_score).toFixed(1)}</strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Fair Performance Ranking Table */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Fair Operation-Weighted Employee Performance Ranking</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Earned standard minutes normalize speed fairly across operations with different standard completion times.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{report?.pagination?.total ?? 0} employees</span>
          </div>
          {rows.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No operation performance records match the selected period and filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                    <th className="py-2.5 px-3">Rank</th>
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3">Operations &amp; Time Basis</th>
                    <th className="py-2.5 px-3 text-right">Sub / Acc</th>
                    <th className="py-2.5 px-3 text-right">Gross Prod %</th>
                    <th className="py-2.5 px-3 text-right">Acc. Prod %</th>
                    <th className="py-2.5 px-3 text-right">Quality %</th>
                    <th className="py-2.5 px-3 text-right">Consist. %</th>
                    <th className="py-2.5 px-3 text-right">Final Score</th>
                    <th className="py-2.5 px-3">Band / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.map((r: any) => (
                    <tr key={r.employee_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                      <td className="py-2.5 px-3 font-mono text-xs font-bold text-slate-700 dark:text-slate-300">#{r.rank}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{r.employee_name}</div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {r.emp_id} · {r.department || 'Unassigned'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-700 dark:text-slate-300">
                        <div>{(r.segments || []).map((s: any) => s.operation_name).join(', ') || '—'}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {r.time_basis_label || r.time_basis || 'Shift Basis'} · {Number(r.total_available_productive_minutes || 0).toFixed(0)}m
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-xs">
                        {r.total_submitted_qty} / <span className="font-semibold text-slate-900 dark:text-slate-100">{r.total_final_accepted_qty}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {Number(r.gross_productivity_pct).toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {Number(r.accepted_productivity_pct).toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                        {r.first_pass_quality_pct == null && r.final_acceptance_pct == null
                          ? 'Pending'
                          : `${Number(r.effective_quality_score).toFixed(2)}%`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {Number(r.consistency_pct).toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0084CC] dark:text-sky-400">
                        {Number(r.final_score).toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <div className="font-semibold text-slate-700 dark:text-slate-300">{r.scoring_band}</div>
                        {r.is_provisional && (
                          <div
                            title={(r.provisional_reasons || []).join(' | ')}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 mt-0.5"
                          >
                            <ShieldAlert className="w-3 h-3 shrink-0" />
                            Provisional
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Daily Trend Breakdown */}
        {dailyTrends.length > 0 && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Daily Productivity &amp; Quality Trend</h4>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{dailyTrends.length} active days</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                    <th className="py-2 px-4">Work Date</th>
                    <th className="py-2 px-4 text-right">Active Staff</th>
                    <th className="py-2 px-4 text-right">Submitted</th>
                    <th className="py-2 px-4 text-right">Accepted</th>
                    <th className="py-2 px-4 text-right">Rejected</th>
                    <th className="py-2 px-4 text-right">Avg Prod %</th>
                    <th className="py-2 px-4 text-right">Avg Quality %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dailyTrends.map((dt: any) => (
                    <tr key={dt.work_date}>
                      <td className="py-2 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100">{dt.work_date}</td>
                      <td className="py-2 px-4 text-right font-mono">{dt.active_employees}</td>
                      <td className="py-2 px-4 text-right font-mono">{dt.submitted_qty}</td>
                      <td className="py-2 px-4 text-right font-mono text-emerald-700 dark:text-emerald-300">{dt.final_accepted_qty}</td>
                      <td className="py-2 px-4 text-right font-mono text-rose-700 dark:text-rose-300">{dt.rejected_qty}</td>
                      <td className="py-2 px-4 text-right font-mono font-semibold text-[#0084CC] dark:text-sky-400">
                        {Number(dt.avg_productivity_pct || 0).toFixed(2)}%
                      </td>
                      <td className="py-2 px-4 text-right font-mono">
                        {dt.avg_quality_pct != null ? `${Number(dt.avg_quality_pct).toFixed(2)}%` : 'Pending'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        </>
        )}
      </div>
    );
  }

  // REWARDS MODE
  if (!canViewRewards) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center text-sm text-slate-500 dark:text-slate-400">
        You do not have permission to access Best Employee &amp; Rewards.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {payoutSummary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-slate-500">Pending Approval</div>
            <div className="font-mono text-lg font-bold text-amber-700 dark:text-amber-400">
              {payoutSummary.pending_count ?? 0} ({Number(payoutSummary.pending_amount || 0).toLocaleString()})
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-slate-500">Approved (Unpaid)</div>
            <div className="font-mono text-lg font-bold text-[#0084CC] dark:text-sky-400">
              {payoutSummary.approved_count ?? 0} ({Number(payoutSummary.approved_amount || 0).toLocaleString()})
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-slate-500">Disbursed Count</div>
            <div className="font-mono text-lg font-bold text-emerald-700 dark:text-emerald-400">
              {payoutSummary.disbursed_count ?? 0}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="text-slate-500">Total Disbursed Value</div>
            <div className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
              {Number(payoutSummary.disbursed_amount || 0).toLocaleString()}
            </div>
          </div>
        </div>
      )}

      {disburseTarget && canApproveRewards && (
        <form onSubmit={handleDisburseSubmit} className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800/70 rounded-lg p-4 flex flex-wrap items-end gap-3 text-xs">
          <div className="min-w-[200px]">
            <p className="font-bold text-emerald-950 dark:text-emerald-200 mb-1">
              Mark Reward Disbursed — {disburseTarget.award_code} ({disburseTarget.first_name} {disburseTarget.last_name})
            </p>
            <input
              type="text"
              required
              placeholder="Payroll / Voucher Reference *"
              value={disburseRef}
              onChange={(e) => setDisburseRef(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-emerald-300 dark:border-emerald-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className="block font-semibold text-emerald-900 dark:text-emerald-200 mb-1">Payout Notes</label>
            <input
              type="text"
              placeholder="Optional disbursement remarks"
              value={disburseNotes}
              onChange={(e) => setDisburseNotes(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-emerald-300 dark:border-emerald-800 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" className="px-3.5 py-1.5 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded">Confirm Disbursed</button>
            <button type="button" onClick={() => setDisburseTarget(null)} className="px-3 py-1.5 font-semibold border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300">Cancel</button>
          </div>
        </form>
      )}

      {certificate && (
        <div className="bg-white dark:bg-slate-900 border-2 border-amber-500 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <div className="text-xs font-mono uppercase tracking-widest text-amber-600 dark:text-amber-400">
                NEXORA Manufacturing Recognition Certificate · {certificate.certificate_number}
              </div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                {certificate.employee_name} <span className="font-mono text-sm font-normal text-slate-500">({certificate.emp_id})</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                Recognized for <strong>{certificate.category_label || certificate.category}</strong> ({certificate.period_start} to {certificate.period_end})
              </p>
            </div>
            <div className="flex items-center gap-2 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Certificate
              </button>
              <button type="button" onClick={() => setCertificate(null)} className="px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300">
                Close
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div><span className="text-slate-500 block font-sans">Department</span>{certificate.department || '—'}</div>
            <div><span className="text-slate-500 block font-sans">Final Score</span><strong>{Number(certificate.final_score || 0).toFixed(2)}</strong></div>
            <div><span className="text-slate-500 block font-sans">Reward</span>{certificate.reward_type} ({Number(certificate.reward_amount || 0).toLocaleString()})</div>
            <div><span className="text-slate-500 block font-sans">Approved By</span>{certificate.approved_by || 'Management'}</div>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Reward Category</label>
          <select value={rewardCategory} onChange={(e) => setRewardCategory(e.target.value)} className="px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
            {REWARD_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        {rewardCategory === 'best_performer_operation' && (
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Operation</label>
            <select value={rewardOpId} onChange={(e) => setRewardOpId(e.target.value)} className="px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
              <option value="">All Operations</option>
              {options.operations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Period Start</label>
          <input type="date" value={filters.start_date} onChange={(e) => setFilters({ ...filters, start_date: e.target.value })} className="px-2.5 py-1.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Period End</label>
          <input type="date" value={filters.end_date} onChange={(e) => setFilters({ ...filters, end_date: e.target.value })} className="px-2.5 py-1.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
        </div>
        {canManageRewards && (
          <>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Nomination Reward Type</label>
              <select value={nomRewardType} onChange={(e) => setNomRewardType(e.target.value)} className="px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                {REWARD_TYPES.map((rt) => (
                  <option key={rt} value={rt}>
                    {rt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Reward Value</label>
              <input
                type="number"
                min={0}
                value={nomRewardAmount}
                onChange={(e) => setNomRewardAmount(e.target.value)}
                className="w-24 px-2.5 py-1.5 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100"
              />
            </div>
          </>
        )}
        <button onClick={loadRewards} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Evaluate Candidates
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

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Ranked Reward Candidates</h3>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{candidates.length} ranked</span>
        </div>
        {candidates.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">No candidates with recorded work in this period.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                  <th className="py-2.5 px-4">Rank</th>
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-4 text-right">Gross / Acc Prod %</th>
                  <th className="py-2.5 px-4 text-right">Quality %</th>
                  <th className="py-2.5 px-4 text-right">Consistency %</th>
                  <th className="py-2.5 px-4 text-right">Final Score</th>
                  <th className="py-2.5 px-4">Eligibility</th>
                  {canManageRewards && <th className="py-2.5 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {candidates.slice(0, 20).map((c) => (
                  <tr key={c.employee_id}>
                    <td className="py-2.5 px-4 font-mono font-bold text-slate-700 dark:text-slate-300">#{c.rank}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{c.employee_name}</div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{c.emp_id}</div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {Number(c.gross_productivity_pct).toFixed(1)}% / {Number(c.accepted_productivity_pct).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{Number(c.effective_quality_score).toFixed(2)}%</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{Number(c.consistency_pct).toFixed(2)}%</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-[#0084CC] dark:text-sky-400">
                      {Number(c.final_score).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-xs">
                      {c.reward_eligible ? (
                        <span className="font-semibold text-emerald-700 dark:text-emerald-300">Eligible</span>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400">{(c.eligibility_reasons || []).join('; ') || 'Below policy threshold'}</span>
                      )}
                    </td>
                    {canManageRewards && (
                      <td className="py-2.5 px-4 text-right">
                        <button
                          onClick={() => handleNominate(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#0084CC] hover:bg-[#006FA8] rounded"
                        >
                          <Award className="w-3.5 h-3.5" />
                          Nominate
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Reward Nominations &amp; Management Approval Ledger</h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{rewardHistory.length} records</span>
          </div>
          {rewardHistory.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">No reward nominations recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase">
                    <th className="py-2.5 px-3">Award</th>
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3">Category / Reward</th>
                    <th className="py-2.5 px-3 text-right">Score</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rewardHistory.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-700 dark:text-slate-300">{r.award_code}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">
                        {r.first_name} {r.last_name}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 dark:text-slate-300">
                        <div>{REWARD_CATEGORIES.find((c) => c.value === r.category)?.label || r.category}</div>
                        <div className="font-mono text-slate-400">
                          {r.reward_type || 'Recognition'}
                          {Number(r.reward_amount || 0) > 0 ? ` · ${Number(r.reward_amount).toLocaleString()}` : ''} ·{' '}
                          {String(r.period_start).slice(0, 10)} – {String(r.period_end).slice(0, 10)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                        {Number(r.final_score).toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-semibold uppercase text-slate-700 dark:text-slate-300">
                        <div>{r.approval_status}</div>
                        {r.payout_reference && (
                          <div className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">Ref: {r.payout_reference}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                        {canApproveRewards && r.approval_status === 'pending_approval' && (
                          <>
                            <button onClick={() => handleRewardDecision(r.id, 'approved')} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button onClick={() => handleRewardDecision(r.id, 'rejected')} className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:underline">
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                        {canApproveRewards && r.approval_status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => setDisburseTarget(r)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            Disburse
                          </button>
                        )}
                        {(r.approval_status === 'approved' || r.approval_status === 'disbursed') && (
                          <button
                            type="button"
                            onClick={() => handleOpenCertificate(r.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0084CC] dark:text-sky-400 hover:underline"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Certificate
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4 h-fit">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {editingRuleId ? 'Edit Reward Policy Rule' : 'Reward Policy Rules'}
            </h3>
            {editingRuleId && (
              <button
                type="button"
                onClick={() => {
                  setEditingRuleId(null);
                  setRuleForm({ ...ruleForm, rule_name: '' });
                }}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Cancel Edit
              </button>
            )}
          </div>
          {canManageRewards && (
            <form onSubmit={handleSaveRule} className="space-y-2.5 text-xs">
              <input type="text" required placeholder="Rule name" value={ruleForm.rule_name} onChange={(e) => setRuleForm({ ...ruleForm, rule_name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
              <div className="grid grid-cols-2 gap-2">
                <select value={ruleForm.category} onChange={(e) => setRuleForm({ ...ruleForm, category: e.target.value })} className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  {REWARD_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <select value={ruleForm.frequency} onChange={(e) => setRuleForm({ ...ruleForm, frequency: e.target.value as any })} className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input type="number" value={ruleForm.min_productivity_pct} onChange={(e) => setRuleForm({ ...ruleForm, min_productivity_pct: e.target.value })} placeholder="Min Prod %" className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
                <input type="number" value={ruleForm.min_quality_pct} onChange={(e) => setRuleForm({ ...ruleForm, min_quality_pct: e.target.value })} placeholder="Min QC %" className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
                <input type="number" value={ruleForm.min_working_days} onChange={(e) => setRuleForm({ ...ruleForm, min_working_days: e.target.value })} placeholder="Min Days" className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={ruleForm.reward_type} onChange={(e) => setRuleForm({ ...ruleForm, reward_type: e.target.value })} className="px-2 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  {REWARD_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </select>
                <input type="number" value={ruleForm.reward_amount} onChange={(e) => setRuleForm({ ...ruleForm, reward_amount: e.target.value })} placeholder="Amount" className="px-2 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950/60 text-slate-900 dark:text-slate-100" />
              </div>
              <button type="submit" className="w-full py-1.5 font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded">
                {editingRuleId ? 'Update Reward Rule' : 'Save Reward Rule'}
              </button>
            </form>
          )}
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {rewardRules.length === 0 ? (
              <p className="py-4 text-center text-slate-500 dark:text-slate-400">No reward rules configured yet.</p>
            ) : (
              rewardRules.map((rr) => (
                <div key={rr.id} className="py-2 flex items-start justify-between gap-2">
                  <div>
                    <div className={`font-semibold ${rr.is_active === false ? 'line-through text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
                      {rr.rule_code} — {rr.rule_name}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 font-mono">
                      {rr.frequency} · Prod {rr.min_productivity_pct}% · QC {rr.min_quality_pct}% · {rr.reward_type}
                    </div>
                  </div>
                  {canManageRewards && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRuleId(rr.id);
                          setRuleForm({
                            rule_name: rr.rule_name || '',
                            category: rr.category || 'best_employee_month',
                            frequency: rr.frequency || 'monthly',
                            min_productivity_pct: String(rr.min_productivity_pct ?? 90),
                            min_quality_pct: String(rr.min_quality_pct ?? 95),
                            min_working_days: String(rr.min_working_days ?? 5),
                            reward_type: rr.reward_type || 'Performance Bonus',
                            reward_amount: String(rr.reward_amount ?? 0),
                          });
                        }}
                        className="text-[#0084CC] dark:text-sky-400 hover:underline"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleRewardRule(rr)}
                        className={`text-[11px] font-semibold ${rr.is_active === false ? 'text-slate-400' : 'text-emerald-700 dark:text-emerald-400'}`}
                      >
                        {rr.is_active === false ? 'Off' : 'On'}
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
