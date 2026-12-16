import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ComposedChart,
  Line,
} from 'recharts';
import { BarChart3, TrendingUp } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface EmployeePerformanceChartsProps {
  data: any;
  isLoading: boolean;
  onSelectEmployee?: (employeeId: number) => void;
}

const EmptyChartState: React.FC<{ message?: string }> = ({ message = 'No data available for the selected filters.' }) => (
  <div className="h-64 flex items-center justify-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400">
    {message}
  </div>
);

export const EmployeePerformanceCharts: React.FC<EmployeePerformanceChartsProps> = ({
  data,
  isLoading,
  onSelectEmployee,
}) => {
  const { isDark } = useTheme();
  const [activeChart, setActiveChart] = useState<'comparison' | 'trend' | 'operations' | 'target'>('comparison');

  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#475569';
  const refLineStroke = isDark ? '#94A3B8' : '#0F172A';
  const tooltipStyle = {
    fontSize: 12,
    borderRadius: 10,
    borderColor: isDark ? '#334155' : '#CBD5E1',
    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
    color: isDark ? '#F1F5F9' : '#0F172A',
  };

  if (isLoading) {
    return (
      <div className="h-80 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 animate-pulse" />
    );
  }

  const charts = data?.charts || {};
  const comparison = charts.productivity_comparison || [];
  const trend = charts.productivity_trend || [];
  const operations = charts.operation_wise_ranking || [];
  const targetVsActual = charts.target_vs_actual || [];

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 transition-colors">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            Employee Performance Analytics (Standard-Time Normalized)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Fair cross-operation comparison using Standard Minutes Earned ÷ Available Productive Minutes.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950/70 text-xs">
          {[
            { id: 'comparison', label: 'Productivity vs Quality' },
            { id: 'trend', label: 'Period Trend' },
            { id: 'operations', label: 'By Operation' },
            { id: 'target', label: 'Target vs Actual' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveChart(tab.id as any)}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeChart === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 border border-slate-200 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeChart === 'comparison' &&
        (comparison.length === 0 ? (
          <EmptyChartState />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={comparison}
                layout="vertical"
                margin={{ top: 8, right: 24, left: 24, bottom: 8 }}
                onClick={(state: any) => {
                  const empId = state?.activePayload?.[0]?.payload?.employee_id;
                  if (empId && onSelectEmployee) onSelectEmployee(Number(empId));
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis type="number" domain={[0, 'auto']} tick={{ fontSize: 11, fill: tickColor }} unit="%" />
                <YAxis type="category" dataKey="employee_name" width={120} tick={{ fontSize: 11, fill: tickColor }} />
                <Tooltip formatter={(value: any, name: any) => [`${value}%`, name]} contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12, color: tickColor }} />
                <ReferenceLine
                  x={100}
                  stroke={refLineStroke}
                  strokeDasharray="4 4"
                  label={{ value: '100% Std', fontSize: 10, fill: tickColor }}
                />
                <Bar dataKey="productivity_pct" name="Productivity %" fill="#0084CC" radius={[0, 4, 4, 0]} />
                <Bar dataKey="quality_pct" name="Quality %" fill="#10B981" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ))}

      {activeChart === 'trend' &&
        (trend.length === 0 ? (
          <EmptyChartState />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend} margin={{ top: 8, right: 24, left: 8, bottom: 8 }}>
                <defs>
                  <linearGradient id="empProdSkyGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0084CC" stopOpacity={isDark ? 0.35 : 0.22} />
                    <stop offset="95%" stopColor="#0084CC" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="empQualGreenGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={isDark ? 0.3 : 0.18} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="work_date" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis tick={{ fontSize: 11, fill: tickColor }} unit="%" />
                <Tooltip
                  formatter={(value: any, name: any) => [value === null ? 'N/A' : `${value}%`, name]}
                  contentStyle={tooltipStyle}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: tickColor }} />
                <ReferenceLine y={100} stroke={refLineStroke} strokeDasharray="4 4" />
                <Area
                  type="monotone"
                  dataKey="accepted_productivity_pct"
                  name="Accepted Productivity %"
                  stroke="#0084CC"
                  strokeWidth={2.5}
                  fill="url(#empProdSkyGrad)"
                  dot={{ r: 3, fill: '#0084CC' }}
                />
                <Area
                  type="monotone"
                  dataKey="first_pass_quality_pct"
                  name="First-Pass Quality %"
                  stroke="#10B981"
                  strokeWidth={2.5}
                  fill="url(#empQualGreenGrad)"
                  dot={{ r: 3, fill: '#10B981' }}
                  connectNulls
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ))}

      {activeChart === 'operations' &&
        (operations.length === 0 ? (
          <EmptyChartState />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={operations} margin={{ top: 8, right: 24, left: 8, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="operation_name" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis tick={{ fontSize: 11, fill: tickColor }} unit="%" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12, color: tickColor }} />
                <Bar dataKey="productivity_pct" name="Operation Productivity %" fill="#0084CC" radius={[4, 4, 0, 0]} />
                <Bar dataKey="quality_pct" name="Operation Quality %" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ))}

      {activeChart === 'target' &&
        (targetVsActual.length === 0 ? (
          <EmptyChartState />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={targetVsActual} margin={{ top: 8, right: 24, left: 8, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="employee_name" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12, color: tickColor }} />
                <Bar dataKey="actual_accepted" name="Accepted Output" fill="#10B981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actual_submitted" name="Submitted Output" fill="#64748B" radius={[4, 4, 0, 0]} />
                <Line
                  type="monotone"
                  dataKey="expected_output"
                  name="Standard Target"
                  stroke="#0084CC"
                  strokeWidth={2.5}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ))}

      {data?.scoring_policy && (
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400" />
            Policy: <strong className="text-slate-700 dark:text-slate-200">{data.scoring_policy.policy_name}</strong>
          </span>
          <span className="font-mono tabular-nums">
            Weights: Prod {data.scoring_policy.productivity_weight}% / Quality {data.scoring_policy.quality_weight}% /
            Consistency {data.scoring_policy.consistency_weight}% (Cap {data.scoring_policy.max_productivity_score_cap}
            %)
          </span>
        </div>
      )}
    </section>
  );
};
