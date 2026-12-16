import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Factory,
  Gauge,
  PackageCheck,
  TrendingUp,
  Users,
} from 'lucide-react';

interface DashboardKpiGridProps {
  summary: any;
  isLoading: boolean;
  onNavigate: (route: string) => void;
}

interface KpiCardItem {
  id: string;
  group: string;
  label: string;
  value: string;
  subtext: string;
  periodLabel: string;
  delta?: number | null;
  inverseDelta?: boolean;
  calloutText?: string;
  calloutTone: 'good' | 'warn' | 'critical' | 'neutral';
  iconBg: string;
  route: string | null;
  icon: React.ReactNode;
}

const CALLOUT_BOX_STYLES: Record<KpiCardItem['calloutTone'], string> = {
  good: 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warn: 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  critical: 'border-rose-500/70 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  neutral: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
};

const DeltaCalloutBox: React.FC<{
  delta?: number | null;
  inverse?: boolean;
  fallbackLabel?: string;
  tone: KpiCardItem['calloutTone'];
}> = ({ delta, inverse, fallbackLabel, tone }) => {
  if (delta !== null && delta !== undefined) {
    const isPositive = delta > 0;
    const isNeutral = delta === 0;
    const good = inverse ? !isPositive : isPositive;
    const resolvedTone: KpiCardItem['calloutTone'] = isNeutral ? 'neutral' : good ? 'good' : 'critical';

    return (
      <div
        className={`px-2.5 py-2 rounded-xl border text-right shrink-0 min-w-[78px] flex flex-col items-end justify-center ${CALLOUT_BOX_STYLES[resolvedTone]}`}
      >
        <span className="inline-flex items-center gap-0.5 text-xs font-bold font-mono tabular-nums">
          {!isNeutral &&
            (isPositive ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />)}
          {isPositive ? '+' : ''}
          {delta}%
        </span>
        <span className="text-[10px] opacity-80 leading-tight mt-0.5">vs prior</span>
      </div>
    );
  }

  return (
    <div
      className={`px-2.5 py-2 rounded-xl border text-right shrink-0 min-w-[74px] flex flex-col items-end justify-center ${CALLOUT_BOX_STYLES[tone]}`}
    >
      <span className="text-[11px] font-bold font-mono tabular-nums">{fallbackLabel || 'Active'}</span>
      <span className="text-[10px] opacity-80 leading-tight mt-0.5">status</span>
    </div>
  );
};

export const DashboardKpiGrid: React.FC<DashboardKpiGridProps> = ({ summary, isLoading, onNavigate }) => {
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-36 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (!summary) return null;

  const cards: KpiCardItem[] = [];
  const emp = summary.employee_kpis;
  const prod = summary.production_kpis;
  const fin = summary.finished_product_kpis;
  const fc = summary.forecast_kpis;

  if (emp) {
    cards.push(
      {
        id: 'emp-active',
        group: 'Workforce',
        label: 'Active Roster / Working',
        value: `${emp.active_working_employees} / ${emp.total_active_employees}`,
        periodLabel: emp.period_label || 'Selected Period',
        subtext: `${emp.employees_below_target} below 85% target`,
        calloutText: emp.employees_below_target > 0 ? `${emp.employees_below_target} low` : 'On Track',
        calloutTone: emp.employees_below_target > 0 ? 'warn' : 'good',
        iconBg: 'bg-sky-500/15 border-sky-500/30',
        route: emp.drilldown_route || null,
        icon: <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
      },
      {
        id: 'emp-prod',
        group: 'Workforce',
        label: 'Standard-Time Productivity',
        value: `${emp.avg_productivity_pct}%`,
        periodLabel: emp.period_label || 'Selected Period',
        subtext: emp.top_performer
          ? `Top: ${emp.top_performer.name} (${emp.top_performer.final_score})`
          : 'No logged shift output yet',
        delta: emp.avg_productivity_delta_pct,
        calloutText: emp.avg_productivity_pct >= 95 ? 'Optimal' : emp.avg_productivity_pct >= 85 ? 'Nominal' : 'Monitor',
        calloutTone: emp.avg_productivity_pct >= 95 ? 'good' : emp.avg_productivity_pct >= 85 ? 'neutral' : 'warn',
        iconBg: 'bg-sky-500/15 border-sky-500/30',
        route: emp.drilldown_route || null,
        icon: <Gauge className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
      },
      {
        id: 'emp-qual',
        group: 'Quality',
        label: 'First-Pass Quality Rate',
        value: emp.avg_quality_pct !== null ? `${emp.avg_quality_pct}%` : 'N/A',
        periodLabel: emp.period_label || 'Selected Period',
        subtext: 'Verified QC inspections only',
        delta: emp.avg_quality_delta_pct,
        calloutText: emp.avg_quality_pct === null ? 'Pending' : emp.avg_quality_pct >= 95 ? 'Pass' : 'Review',
        calloutTone:
          emp.avg_quality_pct === null
            ? 'neutral'
            : emp.avg_quality_pct >= 95
            ? 'good'
            : emp.avg_quality_pct >= 88
            ? 'warn'
            : 'critical',
        iconBg: 'bg-emerald-500/15 border-emerald-500/30',
        route: '/workforce/operations-engine/quality',
        icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
      }
    );
  }

  if (prod) {
    cards.push(
      {
        id: 'prod-accepted',
        group: 'Production',
        label: 'Accepted / Submitted Output',
        value: `${prod.accepted_output_qty} / ${prod.submitted_output_qty}`,
        periodLabel: prod.period_label || 'Selected Period',
        subtext: `${prod.active_production_orders} active order(s) · ${prod.pending_quality_inspection_qty} pending QC`,
        delta: prod.accepted_output_delta_pct,
        calloutText: prod.pending_quality_inspection_qty > 0 ? `${prod.pending_quality_inspection_qty} QC` : 'Cleared',
        calloutTone: prod.pending_quality_inspection_qty > 0 ? 'warn' : 'good',
        iconBg: 'bg-sky-50 dark:bg-sky-950/60 border-sky-200/80 dark:border-sky-800/60',
        route: prod.drilldown_route || '/workforce/operations-engine/quality',
        icon: <Factory className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
      },
      {
        id: 'prod-rejection',
        group: 'Quality',
        label: 'Rejection & Rework Load',
        value: prod.rejection_rate_pct !== null ? `${prod.rejection_rate_pct}%` : '0%',
        periodLabel: prod.period_label || 'Selected Period',
        subtext: `${prod.rejected_qty} rejected · ${prod.rework_qty} rework units`,
        delta: prod.rejection_rate_delta_pct,
        inverseDelta: true,
        calloutText:
          prod.rejection_rate_pct !== null && prod.rejection_rate_pct > 10
            ? 'High'
            : prod.rework_qty > 0
            ? 'Rework'
            : 'Clean',
        calloutTone:
          prod.rejection_rate_pct !== null && prod.rejection_rate_pct > 10
            ? 'critical'
            : prod.rework_qty > 0
            ? 'warn'
            : 'good',
        iconBg: 'bg-amber-500/15 border-amber-500/30',
        route: '/workforce/operations-engine/quality',
        icon: <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
      }
    );
  }

  if (fin) {
    cards.push({
      id: 'fin-readiness',
      group: 'Finished Products',
      label: 'Final Approved Products',
      value: `${fin.final_approved_finished_qty} / ${fin.target_finished_qty}`,
      periodLabel: fin.period_label || 'Active Orders',
      subtext: `${fin.assembly_ready_sets_qty} assembly-ready sets · ${fin.awaiting_final_inspection_qty} awaiting final QC`,
      calloutText: `${fin.finished_product_readiness_pct}%`,
      calloutTone: fin.finished_product_readiness_pct >= 90 ? 'good' : fin.assembly_ready_sets_qty > 0 ? 'warn' : 'neutral',
      iconBg: 'bg-teal-500/15 border-teal-500/30',
      route: fin.drilldown_route || '/workforce/operations-engine/readiness',
      icon: <PackageCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />,
    });
  }

  if (fc) {
    cards.push(
      {
        id: 'fc-daily',
        group: 'Forecast (Estimate)',
        label: 'Expected Daily / Weekly',
        value: `${fc.expected_daily_finished_qty} / ${fc.expected_weekly_finished_qty}`,
        periodLabel: fc.basis === 'historical_and_standards' ? 'History + Std' : 'Standards Est.',
        subtext: `Monthly est: ${fc.expected_monthly_finished_qty} finished units`,
        calloutText: fc.bottleneck_count > 0 ? `${fc.bottleneck_count} limit` : 'Balanced',
        calloutTone: fc.bottleneck_count > 0 ? 'warn' : 'good',
        iconBg: 'bg-indigo-500/15 border-indigo-500/30',
        route: fc.drilldown_route || '/workforce/operations-engine/forecasting',
        icon: <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
      },
      {
        id: 'fc-bottleneck',
        group: 'Capacity Constraint',
        label: 'Primary Bottleneck Stage',
        value: fc.primary_bottleneck || 'None Detected',
        periodLabel: 'Slowest Mandatory Stage',
        subtext:
          fc.additional_staff_recommended > 0
            ? `+${fc.additional_staff_recommended} operator(s) recommended for throughput gain`
            : 'Balanced capacity or no active orders',
        calloutText: fc.additional_staff_recommended > 0 ? `+${fc.additional_staff_recommended} staff` : 'Clear',
        calloutTone: fc.additional_staff_recommended > 0 ? 'critical' : 'neutral',
        iconBg: 'bg-rose-500/15 border-rose-500/30',
        route: fc.drilldown_route || '/workforce/operations-engine/forecasting',
        icon: <Activity className="w-4 h-4 text-rose-600 dark:text-rose-400" />,
      }
    );
  }

  if (cards.length === 0) {
    return null;
  }

  const gridCols =
    cards.length === 1
      ? 'grid-cols-1'
      : cards.length === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : cards.length === 3
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  return (
    <section aria-label="Key Performance Indicators" className={`grid ${gridCols} gap-4`}>
      {cards.map((card) => (
        <button
          key={card.id}
          type="button"
          disabled={!card.route}
          onClick={() => card.route && onNavigate(card.route)}
          className={`text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 transition-all duration-150 flex flex-col justify-between gap-3.5 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
            card.route ? 'hover:border-sky-500 dark:hover:border-sky-400 hover:-translate-y-0.5 motion-reduce:transform-none cursor-pointer' : 'cursor-default'
          }`}
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-400">
                {card.group} · {card.periodLabel}
              </span>
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100 mt-0.5 leading-snug">
                {card.label}
              </h3>
            </div>
            <div className={`p-2 rounded-xl border shrink-0 ${card.iconBg}`}>{card.icon}</div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div
                className="text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums truncate tracking-tight"
                title={card.value}
              >
                {card.value}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                {card.subtext}
              </p>
            </div>
            <DeltaCalloutBox
              delta={card.delta}
              inverse={card.inverseDelta}
              fallbackLabel={card.calloutText}
              tone={card.calloutTone}
            />
          </div>

          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">{card.periodLabel}</span>
            {card.route && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 group-hover:translate-x-0.5 transition-transform motion-reduce:transform-none shrink-0">
                View report <ArrowRight className="w-3 h-3" />
              </span>
            )}
          </div>
        </button>
      ))}
    </section>
  );
};
