import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { CheckCircle2, Factory, Layers } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface ProductionQualityChartsProps {
  productionData: any;
  qualityData: any;
  showProduction: boolean;
  showQuality: boolean;
  isLoading: boolean;
  onFilterOperation?: (operationId: number) => void;
}

const EmptyState: React.FC<{ label?: string }> = ({ label = 'No data available for the selected filters.' }) => (
  <div className="h-60 flex items-center justify-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400">
    {label}
  </div>
);

export const ProductionQualityCharts: React.FC<ProductionQualityChartsProps> = ({
  productionData,
  qualityData,
  showProduction,
  showQuality,
  isLoading,
  onFilterOperation,
}) => {
  const { isDark } = useTheme();
  const [prodTab, setProdTab] = useState<'trend' | 'product' | 'shift' | 'orders'>('trend');
  const [qualTab, setQualTab] = useState<'trend' | 'operations' | 'employees'>('trend');

  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#475569';
  const tooltipStyle = {
    fontSize: 12,
    borderRadius: 10,
    borderColor: isDark ? '#334155' : '#CBD5E1',
    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
    color: isDark ? '#F1F5F9' : '#0F172A',
  };

  if (!showProduction && !showQuality) return null;

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {showProduction && (
          <div className="h-80 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 animate-pulse" />
        )}
        {showQuality && (
          <div className="h-80 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 animate-pulse" />
        )}
      </div>
    );
  }

  const operationsOverview: any[] = productionData?.operation_wise || productionData?.process_pipeline || [];

  return (
    <div className="space-y-6">
      {/* Independent & Parallel Operation-Wise Production Overview (No Forced Sequence) */}
      {showProduction && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                Operation-Wise Production Overview
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Displays actual configured operations independently (supports parallel and optional workflows). Click any
                operation to filter the dashboard.
              </p>
            </div>
            {operationsOverview.length > 0 && (
              <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                {operationsOverview.length} active operation(s)
              </span>
            )}
          </div>

          {operationsOverview.length === 0 ? (
            <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
              No operation work logs recorded in the selected date period.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {operationsOverview.map((op) => (
                <button
                  key={op.operation_id}
                  type="button"
                  onClick={() => onFilterOperation && onFilterOperation(op.operation_id)}
                  className="text-left border border-slate-200 dark:border-slate-800 hover:border-sky-500 dark:hover:border-sky-400 rounded-xl p-3.5 transition-all duration-150 hover:-translate-y-0.5 motion-reduce:transform-none bg-slate-50/50 dark:bg-slate-950/60 space-y-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono uppercase text-slate-400 dark:text-slate-500">
                        {op.operation_code}
                      </span>
                      <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {op.operation_name}
                      </h3>
                    </div>
                    <span className="text-xs font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
                      {op.completion_pct}%
                    </span>
                  </div>

                  <div className="w-full h-1.5 bg-slate-200/80 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0084CC] dark:bg-sky-500 rounded-full transition-all"
                      style={{ width: `${Math.min(100, Math.max(0, op.completion_pct))}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">
                      Staff: <strong className="text-slate-800 dark:text-slate-100">{op.assigned_employees}</strong>
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Target: <strong className="text-slate-800 dark:text-slate-100">{op.target_qty}</strong>
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400">
                      Approved: <strong>{op.approved_qty}</strong>
                    </span>
                    <span className="text-slate-600 dark:text-slate-300">
                      Submitted: <strong>{op.submitted_qty}</strong>
                    </span>
                    <span className="text-amber-700 dark:text-amber-400">
                      Pending: <strong>{op.pending_qty}</strong>
                    </span>
                    <span className="text-rose-700 dark:text-rose-400">
                      Rej/Rw: <strong>{op.rejected_qty}/{op.rework_qty}</strong>
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <div className={`grid grid-cols-1 ${showProduction && showQuality ? 'lg:grid-cols-2' : ''} gap-6`}>
        {/* Production Analytics Card */}
        {showProduction && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <Factory className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                Production Output Analytics
              </h2>
              <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950/70 text-[11px]">
                {[
                  { id: 'trend', label: 'Daily Trend' },
                  { id: 'product', label: 'By Product' },
                  { id: 'shift', label: 'By Shift' },
                  { id: 'orders', label: 'Order Progress' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setProdTab(t.id as any)}
                    className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 ${
                      prodTab === t.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 border border-slate-200 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {prodTab === 'trend' &&
              ((productionData?.daily_trend || []).length === 0 ? (
                <EmptyState />
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={productionData.daily_trend} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                      <defs>
                        <linearGradient id="prodAcceptedGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0084CC" stopOpacity={isDark ? 0.45 : 0.28} />
                          <stop offset="95%" stopColor="#0084CC" stopOpacity={0.03} />
                        </linearGradient>
                        <linearGradient id="prodReworkGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#F59E0B" stopOpacity={isDark ? 0.4 : 0.25} />
                          <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.03} />
                        </linearGradient>
                        <linearGradient id="prodRejectGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#EF4444" stopOpacity={isDark ? 0.4 : 0.25} />
                          <stop offset="95%" stopColor="#EF4444" stopOpacity={0.03} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                      <XAxis dataKey="work_date" tick={{ fontSize: 11, fill: tickColor }} />
                      <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                      <Area
                        type="monotone"
                        dataKey="accepted_qty"
                        name="Accepted"
                        stackId="1"
                        stroke="#0084CC"
                        strokeWidth={2}
                        fill="url(#prodAcceptedGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="rework_qty"
                        name="Rework"
                        stackId="1"
                        stroke="#F59E0B"
                        strokeWidth={2}
                        fill="url(#prodReworkGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="rejected_qty"
                        name="Rejected"
                        stackId="1"
                        stroke="#EF4444"
                        strokeWidth={2}
                        fill="url(#prodRejectGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ))}

            {prodTab === 'product' &&
              ((productionData?.product_wise || []).length === 0 ? (
                <EmptyState />
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={productionData.product_wise} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                      <XAxis dataKey="product_name" tick={{ fontSize: 11, fill: tickColor }} />
                      <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                      <Bar dataKey="accepted_qty" name="Accepted" stackId="a" fill="#0084CC" />
                      <Bar dataKey="rework_qty" name="Rework" stackId="a" fill="#F59E0B" />
                      <Bar dataKey="rejected_qty" name="Rejected" stackId="a" fill="#EF4444" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ))}

            {prodTab === 'shift' &&
              ((productionData?.shift_wise || []).length === 0 ? (
                <EmptyState />
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={productionData.shift_wise} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                      <XAxis dataKey="shift_name" tick={{ fontSize: 11, fill: tickColor }} />
                      <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                      <Bar dataKey="accepted_qty" name="Accepted" fill="#0084CC" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="rejected_qty" name="Rejected" fill="#EF4444" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ))}

            {prodTab === 'orders' &&
              ((productionData?.order_progress || []).length === 0 ? (
                <EmptyState label="No active production orders found." />
              ) : (
                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1 custom-scrollbar">
                  {productionData.order_progress.map((ord: any) => (
                    <div
                      key={ord.id}
                      className="border border-slate-200/80 dark:border-slate-800 rounded-xl p-3 space-y-1.5 bg-slate-50/40 dark:bg-slate-950/50"
                    >
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ord.order_number} — {ord.product_name}
                        </span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-sky-400 font-semibold shrink-0">
                          {ord.completed_qty} / {ord.target_qty} ({ord.completion_pct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-200/80 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#0084CC] dark:bg-sky-500 rounded-full"
                          style={{ width: `${Math.min(100, ord.completion_pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ))}
          </section>
        )}

        {/* Quality Analytics Card */}
        {showQuality && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  Quality & Defect Analytics
                </h2>
                {qualityData?.summary && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                    First-Pass: {qualityData.summary.first_pass_quality_pct ?? 'N/A'}% · Final Acceptance:{' '}
                    {qualityData.summary.final_acceptance_pct ?? 'N/A'}%
                  </p>
                )}
              </div>

              <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950/70 text-[11px]">
                {[
                  { id: 'trend', label: 'Quality Trend' },
                  { id: 'operations', label: 'Operation Breakdown' },
                  { id: 'employees', label: 'Employee Quality' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setQualTab(t.id as any)}
                    className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 ${
                      qualTab === t.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 border border-slate-200 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {qualTab === 'trend' &&
              ((qualityData?.quality_trend || []).length === 0 ? (
                <EmptyState />
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={qualityData.quality_trend} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                      <XAxis dataKey="work_date" tick={{ fontSize: 11, fill: tickColor }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: tickColor }} unit="%" />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                      <Line
                        type="monotone"
                        dataKey="first_pass_quality_pct"
                        name="First-Pass Quality %"
                        stroke="#10B981"
                        strokeWidth={2.5}
                        dot={{ r: 3, fill: '#10B981' }}
                        connectNulls
                      />
                      <Line
                        type="monotone"
                        dataKey="final_acceptance_pct"
                        name="Final Acceptance %"
                        stroke="#0084CC"
                        strokeWidth={2.5}
                        dot={{ r: 3, fill: '#0084CC' }}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ))}

            {qualTab === 'operations' &&
              ((qualityData?.operation_defects || []).length === 0 ? (
                <EmptyState />
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={qualityData.operation_defects} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                      <XAxis dataKey="operation_name" tick={{ fontSize: 11, fill: tickColor }} />
                      <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                      <Bar dataKey="first_pass_accepted_qty" name="First-Pass Accepted" stackId="q" fill="#0084CC" />
                      <Bar dataKey="rework_qty" name="Rework" stackId="q" fill="#F59E0B" />
                      <Bar dataKey="rejected_qty" name="Rejected" stackId="q" fill="#EF4444" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ))}

            {qualTab === 'employees' &&
              ((qualityData?.employee_quality || []).length === 0 ? (
                <EmptyState />
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={qualityData.employee_quality.slice(0, 10)}
                      margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                      <XAxis dataKey="employee_name" tick={{ fontSize: 11, fill: tickColor }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: tickColor }} unit="%" />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                      <Bar
                        dataKey="first_pass_quality_pct"
                        name="First-Pass Quality %"
                        fill="#10B981"
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="final_acceptance_pct"
                        name="Final Acceptance %"
                        fill="#0084CC"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ))}
          </section>
        )}
      </div>
    </div>
  );
};
