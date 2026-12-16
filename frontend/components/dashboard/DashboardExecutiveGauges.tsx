import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Gauge,
  PackageCheck,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface DashboardExecutiveGaugesProps {
  summary: any;
  qualityData: any;
  empPerfData: any;
  widgetAccess: Record<string, boolean>;
  isLoading: boolean;
  onNavigate: (route: string) => void;
}

interface SemiArcGaugeProps {
  title: string;
  subtitle: string;
  value: number | null;
  max?: number;
  unit?: string;
  accentColor: string;
  statusLabel: string;
  statusTone: string;
  icon: React.ReactNode;
  footerLeft: string;
  footerRight?: string;
  onClick?: () => void;
  isDark: boolean;
}

const SemiArcGauge: React.FC<SemiArcGaugeProps> = ({
  title,
  subtitle,
  value,
  max = 100,
  unit = '%',
  accentColor,
  statusLabel,
  statusTone,
  icon,
  footerLeft,
  footerRight,
  onClick,
  isDark,
}) => {
  const safeVal = value !== null && Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : 0;
  const ratio = max > 0 ? safeVal / max : 0;
  // Semi-circle radius 76, center (100, 96), arc length = pi * 76 ≈ 238.76
  const radius = 76;
  const circumference = Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);
  // Needle angle from -90deg (left, 0%) to +90deg (right, max)
  const needleAngleDeg = -90 + ratio * 180;

  const trackColor = isDark ? '#1E293B' : '#E2E8F0';
  const hubFill = isDark ? '#0F172A' : '#F8FAFC';
  const hubStroke = isDark ? '#334155' : '#CBD5E1';
  const needleColor = isDark ? '#F8FAFC' : '#0F172A';
  const scaleTextColor = isDark ? '#94A3B8' : '#64748B';

  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      className={`text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 transition-all duration-150 flex flex-col justify-between gap-3 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
        onClick ? 'hover:border-sky-500 dark:hover:border-sky-400 hover:-translate-y-0.5 motion-reduce:transform-none cursor-pointer' : 'cursor-default'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate">{title}</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">{subtitle}</p>
        </div>
        <span className={`text-[11px] font-semibold shrink-0 ${statusTone}`}>{statusLabel}</span>
      </div>

      {/* Precision Semi-Circular Speedometer Gauge */}
      <div className="relative flex flex-col items-center justify-center pt-1">
        <svg viewBox="0 0 200 118" className="w-full max-w-[230px] h-auto overflow-visible" aria-hidden="true">
          {/* Background Track */}
          <path
            d="M 24 96 A 76 76 0 0 1 176 96"
            fill="none"
            stroke={trackColor}
            strokeWidth="15"
            strokeLinecap="round"
          />
          {/* Active Value Arc */}
          {value !== null && (
            <path
              d="M 24 96 A 76 76 0 0 1 176 96"
              fill="none"
              stroke={accentColor}
              strokeWidth="15"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 400ms cubic-bezier(0.16, 1, 0.3, 1)' }}
            />
          )}
          {/* Needle Pointer */}
          <g
            transform={`rotate(${needleAngleDeg} 100 96)`}
            style={{ transition: 'transform 400ms cubic-bezier(0.16, 1, 0.3, 1)' }}
          >
            <polygon points="97,96 100,34 103,96" fill={needleColor} opacity={value === null ? 0.3 : 0.95} />
          </g>
          {/* Central Hub */}
          <circle cx="100" cy="96" r="21" fill={hubFill} stroke={hubStroke} strokeWidth="1.5" />
          {/* Min / Max Scale Markers */}
          <text x="16" y="114" fontSize="10" fill={scaleTextColor} fontFamily="var(--font-mono)">
            0{unit}
          </text>
          <text x="160" y="114" fontSize="10" fill={scaleTextColor} fontFamily="var(--font-mono)">
            {max}
            {unit}
          </text>
        </svg>

        {/* Center Icon Overlay */}
        <div className="absolute bottom-[14px] flex items-center justify-center pointer-events-none">{icon}</div>
      </div>

      {/* Primary Numeric Value & Footer */}
      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-end justify-between gap-2">
        <div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50 leading-none">
            {value !== null ? `${value}${unit}` : 'N/A'}
          </div>
          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1">{footerLeft}</span>
        </div>
        {onClick && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 group-hover:translate-x-0.5 transition-transform motion-reduce:transform-none shrink-0">
            {footerRight || 'Inspect'} <ArrowRight className="w-3 h-3" />
          </span>
        )}
      </div>
    </button>
  );
};

interface RingGaugeCardProps {
  title: string;
  subtitle: string;
  primaryPct: number | null;
  primaryLabel: string;
  secondaryPct: number | null;
  secondaryLabel: string;
  footerNote: string;
  onClick?: () => void;
  isDark: boolean;
}

const RingBreakdownGauge: React.FC<RingGaugeCardProps> = ({
  title,
  subtitle,
  primaryPct,
  primaryLabel,
  secondaryPct,
  secondaryLabel,
  footerNote,
  onClick,
  isDark,
}) => {
  const radius = 48;
  const circ = 2 * Math.PI * radius;
  const clamped = primaryPct !== null ? Math.max(0, Math.min(100, primaryPct)) : 0;
  const dashOffset = circ * (1 - clamped / 100);

  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500 dark:hover:border-sky-400 rounded-2xl p-5 transition-all duration-150 hover:-translate-y-0.5 motion-reduce:transform-none flex flex-col justify-between gap-3 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
    >
      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">{title}</h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
      </div>

      <div className="flex items-center justify-between gap-3 py-1">
        {/* Left Callout */}
        <div className="min-w-0">
          <div className="text-xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
            {primaryPct !== null ? `${primaryPct}%` : 'N/A'}
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300 font-medium leading-tight mt-0.5">
            {primaryLabel}
          </div>
        </div>

        {/* Center Circular Ring */}
        <div className="relative w-28 h-28 shrink-0 flex items-center justify-center">
          <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90" aria-hidden="true">
            <circle
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke={isDark ? '#1E293B' : '#E2E8F0'}
              strokeWidth="12"
            />
            {primaryPct !== null && (
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="#0084CC"
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={dashOffset}
                style={{ transition: 'stroke-dashoffset 400ms cubic-bezier(0.16, 1, 0.3, 1)' }}
              />
            )}
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <ShieldCheck className="w-7 h-7 text-sky-600 dark:text-sky-400" />
          </div>
        </div>

        {/* Right Callout */}
        <div className="min-w-0 text-right">
          <div className="text-xl font-bold font-mono tabular-nums text-slate-700 dark:text-slate-200">
            {secondaryPct !== null ? `${secondaryPct}%` : 'N/A'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium leading-tight mt-0.5">
            {secondaryLabel}
          </div>
        </div>
      </div>

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400 truncate">{footerNote}</span>
        <span className="inline-flex items-center gap-1 font-semibold text-sky-600 dark:text-sky-400 group-hover:translate-x-0.5 transition-transform motion-reduce:transform-none shrink-0">
          Quality <ArrowRight className="w-3 h-3" />
        </span>
      </div>
    </button>
  );
};

export const DashboardExecutiveGauges: React.FC<DashboardExecutiveGaugesProps> = ({
  summary,
  qualityData,
  empPerfData,
  widgetAccess,
  isLoading,
  onNavigate,
}) => {
  const { isDark } = useTheme();

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-56 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 animate-pulse"
          />
        ))}
      </div>
    );
  }

  const emp = summary?.employee_kpis || null;
  const prod = summary?.production_kpis || null;
  const fin = summary?.finished_product_kpis || null;
  const qualSummary = qualityData?.summary || null;
  const leaderboard: any[] = empPerfData?.leaderboard || [];

  const gaugeCards: React.ReactNode[] = [];

  // 1. Standard-Time Productivity Speedometer Gauge (authorized employee summary)
  if (emp && (widgetAccess.employee_summary || widgetAccess.employee_performance)) {
    const hasLogged = emp.active_working_employees > 0;
    const val = hasLogged ? Number(emp.avg_productivity_pct) : null;
    const tone =
      val === null
        ? 'text-slate-400 dark:text-slate-500'
        : val >= 95
        ? 'text-emerald-600 dark:text-emerald-400'
        : val >= 85
        ? 'text-sky-600 dark:text-sky-400'
        : 'text-amber-600 dark:text-amber-400';

    gaugeCards.push(
      <SemiArcGauge
        key="gauge-productivity"
        title="Standard-Time Productivity"
        subtitle="Normalized across assigned operations"
        value={val}
        max={120}
        accentColor={val !== null && val < 85 ? '#F59E0B' : '#0084CC'}
        statusLabel={val === null ? 'No logs' : val >= 95 ? 'Optimal' : val >= 85 ? 'On Target' : 'Below Std'}
        statusTone={tone}
        icon={<Gauge className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
        footerLeft={`${emp.active_working_employees} / ${emp.total_active_employees} active staff logged`}
        footerRight="Workforce"
        onClick={emp.drilldown_route ? () => onNavigate(emp.drilldown_route) : undefined}
        isDark={isDark}
      />
    );
  }

  // 2. Output Acceptance Circular Ring Gauge (authorized quality or production summary)
  if ((qualSummary || prod) && (widgetAccess.quality_reports || widgetAccess.production_summary)) {
    const submitted = Number(qualSummary?.submitted_qty ?? prod?.submitted_output_qty ?? 0);
    const accepted = Number(qualSummary?.final_accepted_qty ?? prod?.accepted_output_qty ?? 0);
    const primaryPct =
      qualSummary?.final_acceptance_pct !== undefined && qualSummary?.final_acceptance_pct !== null
        ? Number(qualSummary.final_acceptance_pct)
        : submitted > 0
        ? Math.round((accepted / submitted) * 10000) / 100
        : null;
    const secondaryPct = primaryPct !== null ? Math.max(0, Math.round((100 - primaryPct) * 100) / 100) : null;

    gaugeCards.push(
      <RingBreakdownGauge
        key="gauge-acceptance-ring"
        title="Output Acceptance Rate"
        subtitle="Final accepted vs pending & defects"
        primaryPct={primaryPct}
        primaryLabel="Accepted Output"
        secondaryPct={secondaryPct}
        secondaryLabel="Pending / Defects"
        footerNote={submitted > 0 ? `${accepted} accepted of ${submitted} submitted` : 'No production output logged yet'}
        onClick={() => onNavigate('/workforce/operations-engine/quality')}
        isDark={isDark}
      />
    );
  }

  // 3. First-Pass Quality Speedometer Gauge (authorized quality or employee summary)
  if ((qualSummary || emp) && (widgetAccess.quality_reports || widgetAccess.employee_summary)) {
    const fpq =
      qualSummary?.first_pass_quality_pct !== undefined
        ? qualSummary.first_pass_quality_pct
        : emp?.avg_quality_pct ?? null;
    const val = fpq !== null && fpq !== undefined ? Number(fpq) : null;
    const tone =
      val === null
        ? 'text-slate-400 dark:text-slate-500'
        : val >= 95
        ? 'text-emerald-600 dark:text-emerald-400'
        : val >= 88
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-rose-600 dark:text-rose-400';

    gaugeCards.push(
      <SemiArcGauge
        key="gauge-quality"
        title="First-Pass Quality Score"
        subtitle="Verified QC inspections (zero double-count)"
        value={val}
        max={100}
        accentColor={val === null ? '#64748B' : val >= 95 ? '#22C55E' : val >= 88 ? '#F59E0B' : '#F43F5E'}
        statusLabel={val === null ? 'Awaiting QC' : val >= 95 ? 'High Yield' : val >= 88 ? 'Watch' : 'Action Req'}
        statusTone={tone}
        icon={<ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
        footerLeft={
          qualSummary?.inspected_qty
            ? `${qualSummary.inspected_qty} unit(s) inspected`
            : prod
            ? `${prod.pending_quality_inspection_qty} unit(s) pending QC`
            : 'Verified QC records only'
        }
        footerRight="Inspect"
        onClick={() => onNavigate('/workforce/operations-engine/quality')}
        isDark={isDark}
      />
    );
  }

  // 4. Finished Product Readiness Gauge (only when authorized AND orders exist in DB)
  if (fin && widgetAccess.product_readiness && Number(fin.orders_tracked || 0) > 0) {
    const val = Number(fin.finished_product_readiness_pct || 0);
    gaugeCards.push(
      <SemiArcGauge
        key="gauge-readiness"
        title="Finished Product Readiness"
        subtitle={`${fin.orders_tracked} active production order(s)`}
        value={val}
        max={100}
        accentColor="#0D9488"
        statusLabel={val >= 90 ? 'Near Complete' : fin.assembly_ready_sets_qty > 0 ? 'Sets Ready' : 'In Progress'}
        statusTone={val >= 90 ? 'text-emerald-600 dark:text-emerald-400' : 'text-teal-600 dark:text-teal-400'}
        icon={<PackageCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />}
        footerLeft={`${fin.final_approved_finished_qty} / ${fin.target_finished_qty} final QC approved`}
        footerRight="Readiness"
        onClick={() => onNavigate(fin.drilldown_route || '/workforce/operations-engine/readiness')}
        isDark={isDark}
      />
    );
  }

  // Build 3-Tier Distribution Stack Card (inspired by reference right-side distribution panel)
  let distributionCard: React.ReactNode = null;
  if (widgetAccess.quality_reports || widgetAccess.production_summary) {
    const fpAcc = Number(qualSummary?.first_pass_accepted_qty ?? prod?.accepted_output_qty ?? 0);
    const reworkAndPending =
      Number(qualSummary?.rework_qty ?? prod?.rework_qty ?? 0) +
      Number(qualSummary?.pending_qty ?? prod?.pending_quality_inspection_qty ?? 0);
    const rejected = Number(qualSummary?.rejected_qty ?? prod?.rejected_qty ?? 0);
    const totalUnits = fpAcc + reworkAndPending + rejected;

    if (totalUnits > 0) {
      const pctApproved = Math.round((fpAcc / totalUnits) * 10000) / 100;
      const pctReworkPending = Math.round((reworkAndPending / totalUnits) * 10000) / 100;
      const pctRejected = Math.round((rejected / totalUnits) * 10000) / 100;

      distributionCard = (
        <section
          aria-label="Quality Outcome Distribution"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between transition-colors"
        >
          <div className="mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">Quality Distribution</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Share of {totalUnits} recorded unit(s)
            </p>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1 flex flex-col justify-center">
            <div className="py-3 first:pt-0 flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                  {pctApproved}%
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Approved ({fpAcc} units)
                </div>
              </div>
            </div>

            <div className="py-3 flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                  {pctReworkPending}%
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Rework & Pending ({reworkAndPending})
                </div>
              </div>
            </div>

            <div className="py-3 last:pb-0 flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-full bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                  {pctRejected}%
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Rejected ({rejected} units)
                </div>
              </div>
            </div>
          </div>
        </section>
      );
    }
  } else if (widgetAccess.employee_performance && leaderboard.length > 0) {
    const highCount = leaderboard.filter((r) => Number(r.standard_time_productivity_pct) >= 100).length;
    const targetCount = leaderboard.filter(
      (r) => Number(r.standard_time_productivity_pct) >= 85 && Number(r.standard_time_productivity_pct) < 100
    ).length;
    const lowCount = leaderboard.filter((r) => Number(r.standard_time_productivity_pct) < 85).length;
    const totalEmp = leaderboard.length;

    distributionCard = (
      <section
        aria-label="Workforce Performance Tiers"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between transition-colors"
      >
        <div className="mb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">Workforce Tiers</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Across {totalEmp} ranked employee(s)
          </p>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1 flex flex-col justify-center">
          <div className="py-3 first:pt-0 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {Math.round((highCount / totalEmp) * 100)}%
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">Exceeding ≥100% ({highCount})</div>
            </div>
          </div>
          <div className="py-3 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-sky-500/15 border border-sky-500/40 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {Math.round((targetCount / totalEmp) * 100)}%
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">On Target 85–99% ({targetCount})</div>
            </div>
          </div>
          <div className="py-3 last:pb-0 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {Math.round((lowCount / totalEmp) * 100)}%
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">Below 85% ({lowCount})</div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (gaugeCards.length === 0 && !distributionCard) {
    return null;
  }

  // Adaptive grid columns based on how many authorized visual widgets exist (zero empty filler slots!)
  const hasDist = Boolean(distributionCard);
  const gaugeColClass =
    gaugeCards.length === 1
      ? 'grid-cols-1'
      : gaugeCards.length === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3';

  return (
    <section
      aria-label="Executive Performance Gauges and Distribution"
      className={`grid grid-cols-1 ${hasDist ? 'xl:grid-cols-12' : ''} gap-4 items-stretch`}
    >
      {gaugeCards.length > 0 && (
        <div className={`${hasDist ? 'xl:col-span-9' : ''} grid ${gaugeColClass} gap-4`}>
          {gaugeCards.slice(0, hasDist ? 3 : 4)}
        </div>
      )}
      {hasDist && <div className="xl:col-span-3 flex flex-col">{distributionCard}</div>}
    </section>
  );
};
