import React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { AlertCircle, ArrowRight, PackageCheck, TrendingUp } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface ReadinessForecastWidgetsProps {
  readinessData: any;
  forecastData: any;
  showReadiness: boolean;
  showForecast: boolean;
  isLoading: boolean;
  onNavigate: (route: string) => void;
}

export const ReadinessForecastWidgets: React.FC<ReadinessForecastWidgetsProps> = ({
  readinessData,
  forecastData,
  showReadiness,
  showForecast,
  isLoading,
  onNavigate,
}) => {
  const { isDark } = useTheme();
  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#475569';
  const tooltipStyle = {
    fontSize: 12,
    borderRadius: 10,
    borderColor: isDark ? '#334155' : '#CBD5E1',
    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
    color: isDark ? '#F1F5F9' : '#0F172A',
  };

  if (!showReadiness && !showForecast) return null;

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {showReadiness && (
          <div className="h-80 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 animate-pulse" />
        )}
        {showForecast && (
          <div className="h-80 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 animate-pulse" />
        )}
      </div>
    );
  }

  const orders: any[] = readinessData?.orders || [];
  const forecasts: any[] = forecastData?.forecasts || [];

  const primaryForecast = forecasts[0]?.forecast || null;
  const capacityChartRows = primaryForecast
    ? (primaryForecast.stages || []).map((s: any) => ({
        stage: s.operation_name,
        available_daily_units: s.available_daily_toy_capacity,
        required_daily_units: s.required_daily_units,
        is_bottleneck: s.is_bottleneck,
      }))
    : [];

  return (
    <div className={`grid grid-cols-1 ${showReadiness && showForecast ? 'lg:grid-cols-2' : ''} gap-6`}>
      {/* Flexible Product Readiness & Parallel Component Breakdown */}
      {showReadiness && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <PackageCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                Product Readiness & Component Progress
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Reads each product&apos;s configured mandatory & optional operations independently without assuming a
                fixed sequence. Component WIP is tracked separately from final QC-approved finished units.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/workforce/operations-engine/forecasting')}
              className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 inline-flex items-center gap-1 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded-lg px-1.5 py-1"
            >
              Details <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {orders.length === 0 ? (
            <div className="h-56 flex items-center justify-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400 px-4 text-center">
              No active production orders available to establish product readiness.
            </div>
          ) : (
            <div className="space-y-4 max-h-[28rem] overflow-y-auto pr-1 custom-scrollbar">
              {orders.slice(0, 4).map((ord) => {
                const components: any[] = Array.isArray(ord.components) ? ord.components : [];
                return (
                  <div
                    key={ord.production_order_id}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3.5 bg-slate-50/40 dark:bg-slate-950/60"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          {ord.order_number} — {ord.product_name}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Status:{' '}
                          <strong className="text-slate-700 dark:text-slate-200">{ord.finished_product_status}</strong>
                          {ord.limiting_component_operation ? ` · Limiting: ${ord.limiting_component_operation}` : ''}
                        </span>
                      </div>
                      <span className="text-xs font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
                        {ord.finished_product_readiness_pct}% Final Approved
                      </span>
                    </div>

                    {/* Distinct Output Milestones (Never Conflating Component WIP with Finished Products) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Assembly-Ready Sets
                        </span>
                        <strong className="text-sm text-slate-900 dark:text-slate-50">
                          {ord.potential_assembly_ready_qty}
                        </strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Assembled
                        </span>
                        <strong className="text-sm text-slate-900 dark:text-slate-50">{ord.assembled_qty}</strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Awaiting Final QC
                        </span>
                        <strong className="text-sm text-amber-600 dark:text-amber-400">
                          {ord.awaiting_final_inspection_qty}
                        </strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60">
                        <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                          Final Approved
                        </span>
                        <strong className="text-sm text-emerald-600 dark:text-emerald-400">
                          {ord.final_approved_finished_qty} / {ord.target_qty}
                        </strong>
                      </div>
                    </div>

                    {/* Parallel & Optional Configured Component Operations (No Assumed Sequence) */}
                    {components.length === 0 ? (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-3">
                        No component operations configured in this product&apos;s structure yet — component readiness
                        cannot be established until operations are mapped.
                      </div>
                    ) : (
                      <div className="space-y-2 pt-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          Configured Operations (Parallel / Independent Progress)
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {components.map((c: any) => {
                            const pct =
                              c.total_required_for_order > 0
                                ? Math.min(100, Math.round((c.quality_approved_qty / c.total_required_for_order) * 100))
                                : 0;
                            const isOptional = c.is_mandatory === false;
                            return (
                              <div
                                key={c.operation_id}
                                className={`p-2.5 rounded-lg border space-y-1.5 ${
                                  c.is_bottleneck
                                    ? 'border-amber-300 dark:border-amber-700/60 bg-amber-50/50 dark:bg-amber-950/25'
                                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2 text-[11px]">
                                  <div className="min-w-0">
                                    <span className="font-semibold text-slate-800 dark:text-slate-100 block truncate">
                                      {c.component_name || c.operation_name}
                                    </span>
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                                      {c.operation_name} · {isOptional ? 'Optional' : 'Mandatory'}
                                      {c.is_bottleneck ? ' · Limiting' : ''}
                                    </span>
                                  </div>
                                  <span className="font-mono tabular-nums text-[11px] font-semibold text-sky-700 dark:text-sky-400 shrink-0">
                                    {pct}%
                                  </span>
                                </div>
                                <div className="w-full h-1.5 bg-slate-200/80 dark:bg-slate-800 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${c.is_bottleneck ? 'bg-amber-500' : 'bg-[#0084CC] dark:bg-sky-500'}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  <span>
                                    Approved: {c.quality_approved_qty}/{c.total_required_for_order}
                                  </span>
                                  <span>{c.potential_toy_sets_available} sets</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Production Forecast & Bottleneck Analysis */}
      {showForecast && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                Production Forecast & Bottlenecks (Estimate)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Constrained by slowest mandatory configured operation — never summed across parallel stages.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/workforce/operations-engine/forecasting')}
              className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 inline-flex items-center gap-1 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded-lg px-1.5 py-1"
            >
              Full Forecast <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {!primaryForecast ? (
            <div className="h-56 flex items-center justify-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400 px-4 text-center">
              Forecast cannot be established yet — no active production orders with mapped operations exist.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Transparent Forecast Basis Disclosure */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <div>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Estimate ({forecasts[0].order_number} — {forecasts[0].product_name}):
                  </strong>{' '}
                  {primaryForecast.basis_note}
                </div>
              </div>

              {/* Daily / Weekly / Monthly Forecast Summary */}
              <div className="grid grid-cols-3 gap-3 text-xs font-mono tabular-nums">
                <div className="border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/50 rounded-xl p-3">
                  <span className="block text-[11px] font-sans text-slate-500 dark:text-slate-400">
                    Est. Daily Output
                  </span>
                  <strong className="text-lg text-slate-900 dark:text-slate-50">
                    {primaryForecast.expected_daily_finished_toys}
                  </strong>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/50 rounded-xl p-3">
                  <span className="block text-[11px] font-sans text-slate-500 dark:text-slate-400">
                    Est. Weekly Output
                  </span>
                  <strong className="text-lg text-slate-900 dark:text-slate-50">
                    {primaryForecast.expected_weekly_finished_toys}
                  </strong>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/50 rounded-xl p-3">
                  <span className="block text-[11px] font-sans text-slate-500 dark:text-slate-400">
                    Est. Monthly Output
                  </span>
                  <strong className="text-lg text-slate-900 dark:text-slate-50">
                    {primaryForecast.expected_monthly_finished_toys}
                  </strong>
                </div>
              </div>

              {/* Stage Capacity Comparison Chart */}
              {capacityChartRows.length > 0 && (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {capacityChartRows.length >= 3 ? (
                      <AreaChart data={capacityChartRows} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                        <defs>
                          <linearGradient id="forecastCapSky" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0084CC" stopOpacity={isDark ? 0.4 : 0.25} />
                            <stop offset="95%" stopColor="#0084CC" stopOpacity={0.03} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                        <XAxis dataKey="stage" tick={{ fontSize: 11, fill: tickColor }} />
                        <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                        <Area
                          type="monotone"
                          dataKey="available_daily_units"
                          name="Est. Daily Finished Capacity"
                          stroke="#0084CC"
                          strokeWidth={2.5}
                          fill="url(#forecastCapSky)"
                        />
                      </AreaChart>
                    ) : (
                      <BarChart data={capacityChartRows} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                        <XAxis dataKey="stage" tick={{ fontSize: 11, fill: tickColor }} />
                        <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: 11, color: tickColor }} />
                        <Bar
                          dataKey="available_daily_units"
                          name="Est. Daily Finished Capacity"
                          fill="#0084CC"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}

              {/* Bottleneck Guidance */}
              <div className="text-xs border-t border-slate-100 dark:border-slate-800 pt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-400">
                  Primary Bottleneck:{' '}
                  <strong className="text-rose-700 dark:text-rose-400">
                    {primaryForecast.bottleneck_operation || 'None'}
                  </strong>
                </span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  Est. Completion:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {primaryForecast.estimated_completion_date || 'N/A'}
                  </strong>
                </span>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
