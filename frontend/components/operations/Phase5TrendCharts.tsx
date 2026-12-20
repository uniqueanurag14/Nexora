import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../../context/ThemeContext';
import { BarChart3, Clock, Layers, TrendingUp, Users } from 'lucide-react';

export interface Phase5TrendBucketClient {
  bucket_key: string;
  label: string;
  completed_units: number;
  completed_cycles: number;
  standard_time_earned_seconds: number;
  standard_time_earned_minutes: number;
  actual_productive_seconds: number;
  actual_productive_minutes: number;
  efficiency_pct: number | null;
}

export interface Phase5TrendsProp {
  daily: Phase5TrendBucketClient[];
  weekly: Phase5TrendBucketClient[];
  monthly: Phase5TrendBucketClient[];
  by_employee: Array<{
    employee_id: number;
    emp_id: string;
    employee_name: string;
    efficiency_pct: number | null;
    completed_units: number;
    daily: Phase5TrendBucketClient[];
  }>;
  by_operation: Array<{
    operation_id: number;
    operation_code: string;
    operation_name: string;
    efficiency_pct: number | null;
    completed_units: number;
    daily: Phase5TrendBucketClient[];
  }>;
}

interface Phase5TrendChartsProps {
  trends: Phase5TrendsProp;
  canViewEmployees: boolean;
  canViewOperations: boolean;
}

type ChartMode = 'efficiency' | 'time_vs_units' | 'by_employee' | 'by_operation';
type Granularity = 'daily' | 'weekly' | 'monthly';

const SERIES_PALETTE = ['#0284c7', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];

export const Phase5TrendCharts: React.FC<Phase5TrendChartsProps> = ({
  trends,
  canViewEmployees,
  canViewOperations,
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [chartMode, setChartMode] = useState<ChartMode>('efficiency');
  const [granularity, setGranularity] = useState<Granularity>('daily');

  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const axisTick = { fill: isDark ? '#94a3b8' : '#64748b', fontSize: 11 };
  const tooltipStyle: React.CSSProperties = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    borderColor: isDark ? '#334155' : '#cbd5e1',
    borderRadius: '8px',
    fontSize: '12px',
    color: isDark ? '#f1f5f9' : '#0f172a',
    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
  };

  const activeBuckets = useMemo(() => {
    const raw =
      granularity === 'weekly'
        ? trends.weekly
        : granularity === 'monthly'
        ? trends.monthly
        : trends.daily;
    return (raw || []).map((b) => ({
      ...b,
      shortLabel: granularity === 'weekly' ? b.bucket_key : b.label,
    }));
  }, [trends, granularity]);

  const employeeMultiLineData = useMemo(() => {
    if (!canViewEmployees || !trends.by_employee?.length) return [];
    const topEmps = trends.by_employee.slice(0, 5);
    const dateSet = new Set<string>();
    for (const e of topEmps) {
      for (const d of e.daily || []) dateSet.add(d.bucket_key);
    }
    const dates = Array.from(dateSet).sort();
    return dates.map((dateKey) => {
      const row: Record<string, any> = { date: dateKey };
      for (const e of topEmps) {
        const match = e.daily.find((d) => d.bucket_key === dateKey);
        row[e.emp_id] = match?.efficiency_pct ?? null;
      }
      return row;
    });
  }, [trends.by_employee, canViewEmployees]);

  const operationChartData = useMemo(() => {
    if (!canViewOperations || !trends.by_operation?.length) return [];
    return trends.by_operation.map((op) => ({
      name: `${op.operation_code} · ${op.operation_name.slice(0, 18)}`,
      efficiency_pct: op.efficiency_pct ?? 0,
      completed_units: op.completed_units,
    }));
  }, [trends.by_operation, canViewOperations]);

  const tabs: Array<{ id: ChartMode; label: string; icon: React.ComponentType<{ className?: string }>; visible: boolean }> = [
    { id: 'efficiency', label: 'Efficiency Trend', icon: TrendingUp, visible: true },
    { id: 'time_vs_units', label: 'Standard vs Actual & Units', icon: Clock, visible: true },
    { id: 'by_employee', label: 'Employee-wise Trend', icon: Users, visible: canViewEmployees },
    { id: 'by_operation', label: 'Operation-wise Trend', icon: Layers, visible: canViewOperations },
  ];

  return (
    <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            Performance Trends &amp; Time Comparison
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Weighted by verified standard seconds earned versus actual productive seconds in each interval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
            {tabs
              .filter((t) => t.visible)
              .map((t) => {
                const Icon = t.icon;
                const active = chartMode === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setChartMode(t.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 border border-slate-200 dark:border-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
          </div>

          {(chartMode === 'efficiency' || chartMode === 'time_vs_units') && (
            <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
              {(['daily', 'weekly', 'monthly'] as Granularity[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularity(g)}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium capitalize transition-colors ${
                    granularity === g
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 h-[290px] w-full">
        {chartMode === 'efficiency' && (
          activeBuckets.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={activeBuckets} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <defs>
                  <linearGradient id="phase5EffGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis dataKey="shortLabel" tick={axisTick} tickLine={false} axisLine={{ stroke: gridStroke }} />
                <YAxis
                  tick={axisTick}
                  tickLine={false}
                  axisLine={false}
                  unit="%"
                  domain={[0, (dataMax: number) => Math.max(120, Math.ceil((dataMax || 100) / 10) * 10)]}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value: any, name: any) =>
                    name === 'Efficiency %'
                      ? [`${value ?? '—'}%`, 'Efficiency']
                      : [value, String(name)]
                  }
                />
                <ReferenceLine
                  y={100}
                  stroke="#10b981"
                  strokeDasharray="4 4"
                  label={{
                    value: '100% Standard',
                    position: 'insideTopRight',
                    fill: '#10b981',
                    fontSize: 11,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="efficiency_pct"
                  name="Efficiency %"
                  stroke="#0284c7"
                  strokeWidth={2.2}
                  fill="url(#phase5EffGrad)"
                  connectNulls
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChartState message="No completed work cycles recorded inside this date range to plot efficiency trends." />
          )
        )}

        {chartMode === 'time_vs_units' && (
          activeBuckets.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={activeBuckets} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis dataKey="shortLabel" tick={axisTick} tickLine={false} axisLine={{ stroke: gridStroke }} />
                <YAxis yAxisId="time" tick={axisTick} tickLine={false} axisLine={false} unit="m" />
                <YAxis yAxisId="units" orientation="right" tick={axisTick} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar
                  yAxisId="time"
                  dataKey="standard_time_earned_minutes"
                  name="Standard Time Earned (min)"
                  fill="#0284c7"
                  radius={[4, 4, 0, 0]}
                  barSize={18}
                />
                <Bar
                  yAxisId="time"
                  dataKey="actual_productive_minutes"
                  name="Actual Productive Time (min)"
                  fill="#94a3b8"
                  radius={[4, 4, 0, 0]}
                  barSize={18}
                />
                <Line
                  yAxisId="units"
                  type="monotone"
                  dataKey="completed_units"
                  name="Completed Units"
                  stroke="#10b981"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChartState message="No time or completed work unit records available for the selected filters." />
          )
        )}

        {chartMode === 'by_employee' && (
          employeeMultiLineData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={employeeMultiLineData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis dataKey="date" tick={axisTick} tickLine={false} axisLine={{ stroke: gridStroke }} />
                <YAxis tick={axisTick} tickLine={false} axisLine={false} unit="%" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <ReferenceLine y={100} stroke="#10b981" strokeDasharray="4 4" />
                {trends.by_employee.slice(0, 5).map((emp, idx) => (
                  <Line
                    key={emp.employee_id}
                    type="monotone"
                    dataKey={emp.emp_id}
                    name={`${emp.employee_name} (${emp.emp_id})`}
                    stroke={SERIES_PALETTE[idx % SERIES_PALETTE.length]}
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChartState message="No employee daily trend records found for the current filters." />
          )
        )}

        {chartMode === 'by_operation' && (
          operationChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={operationChartData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis dataKey="name" tick={axisTick} tickLine={false} axisLine={{ stroke: gridStroke }} />
                <YAxis tick={axisTick} tickLine={false} axisLine={false} unit="%" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <ReferenceLine y={100} stroke="#10b981" strokeDasharray="4 4" />
                <Bar
                  dataKey="efficiency_pct"
                  name="Operation Efficiency %"
                  fill="#0284c7"
                  radius={[4, 4, 0, 0]}
                  barSize={28}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChartState message="No operation trend data available for the selected filters." />
          )
        )}
      </div>
    </section>
  );
};

const EmptyChartState: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-full flex flex-col items-center justify-center rounded-md border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-4 text-center">
    <p className="text-xs font-medium text-slate-600 dark:text-slate-400">{message}</p>
  </div>
);
