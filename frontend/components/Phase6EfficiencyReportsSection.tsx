import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Printer,
  RefreshCw,
  Search,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';

export type Phase6ReportType = 'employees' | 'operations' | 'departments' | 'shifts';

interface ReportFilterOptions {
  departments: Array<{ id: number; name: string }>;
  employees: Array<{ id: number; emp_id: string; full_name: string; department_id: number | null; department_name: string | null }>;
  operations: Array<{ id: number; operation_code: string; operation_name: string; standard_time_seconds: number }>;
  shifts: Array<{ id: number; name: string }>;
  teams: string[];
  lines: string[];
}

interface ReportCapabilities {
  can_view_employees: boolean;
  can_view_employee_details: boolean;
  can_view_operations: boolean;
  can_view_departments: boolean;
  can_view_categories: boolean;
  can_generate_reports: boolean;
  can_print_reports: boolean;
  can_export: boolean;
  can_view_report_history: boolean;
}

interface Phase6EfficiencyReportsSectionProps {
  mode: 'reports' | 'history';
  onCapabilitiesChange?: (caps: ReportCapabilities | null) => void;
}

function formatEff(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Insufficient Data';
  return `${val.toFixed(2)}%`;
}

function getEffTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'text-slate-500 dark:text-slate-400';
  if (val >= 110) return 'text-emerald-700 dark:text-emerald-400';
  if (val >= 100) return 'text-sky-700 dark:text-sky-400';
  return 'text-amber-700 dark:text-amber-400';
}

export const Phase6EfficiencyReportsSection: React.FC<Phase6EfficiencyReportsSectionProps> = ({
  mode,
  onCapabilitiesChange,
}) => {
  const { notify } = useAuth();

  // Filters
  const [reportType, setReportType] = useState<Phase6ReportType>('employees');
  const [periodPreset, setPeriodPreset] = useState<string>('this_month');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [departmentId, setDepartmentId] = useState<string>('');
  const [employeeId, setEmployeeId] = useState<string>('');
  const [teamName, setTeamName] = useState<string>('');
  const [lineName, setLineName] = useState<string>('');
  const [operationId, setOperationId] = useState<string>('');
  const [shiftId, setShiftId] = useState<string>('');
  const [category, setCategory] = useState<string>('all');
  const [dataStatus, setDataStatus] = useState<string>('all');
  const [search, setSearch] = useState<string>('');

  // Report data
  const [reportData, setReportData] = useState<any | null>(null);
  const [filterOptions, setFilterOptions] = useState<ReportFilterOptions>({
    departments: [],
    employees: [],
    operations: [],
    shifts: [],
    teams: [],
    lines: [],
  });
  const [capabilities, setCapabilities] = useState<ReportCapabilities | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // History data
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [historyTypeFilter, setHistoryTypeFilter] = useState<string>('all');
  const [historyFormatFilter, setHistoryFormatFilter] = useState<string>('all');
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);

  // Employee detail modal
  const [detailEmpId, setDetailEmpId] = useState<number | null>(null);
  const [detailData, setDetailData] = useState<any | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState<boolean>(false);

  const buildQueryParams = useCallback(
    (recordHistory = false) => ({
      report_type: reportType,
      period_preset: periodPreset,
      start_date: periodPreset === 'custom' && startDate ? startDate : undefined,
      end_date: periodPreset === 'custom' && endDate ? endDate : undefined,
      department_id: departmentId ? Number(departmentId) : undefined,
      employee_id: employeeId ? Number(employeeId) : undefined,
      team_name: teamName || undefined,
      line_name: lineName || undefined,
      operation_id: operationId ? Number(operationId) : undefined,
      shift_id: shiftId ? Number(shiftId) : undefined,
      category: category !== 'all' ? category : undefined,
      data_status: dataStatus !== 'all' ? dataStatus : undefined,
      search: search.trim() || undefined,
      record_history: recordHistory,
    }),
    [
      reportType,
      periodPreset,
      startDate,
      endDate,
      departmentId,
      employeeId,
      teamName,
      lineName,
      operationId,
      shiftId,
      category,
      dataStatus,
      search,
    ]
  );

  const fetchReport = useCallback(
    async (recordHistory = false) => {
      if (periodPreset === 'custom' && startDate && endDate && startDate > endDate) {
        setErrorMsg('Start date cannot be after end date.');
        return;
      }
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.operationsEngine.phase6.getReport(buildQueryParams(recordHistory));
        if (res.success && res.data) {
          setReportData(res.data);
          if (res.data.filter_options) setFilterOptions(res.data.filter_options);
          if (res.data.permissions) {
            setCapabilities(res.data.permissions);
            onCapabilitiesChange?.(res.data.permissions);
          }
        } else {
          setErrorMsg(res.message || 'Unable to generate performance report.');
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Unable to generate performance report.');
      } finally {
        setIsLoading(false);
      }
    },
    [buildQueryParams, periodPreset, startDate, endDate, onCapabilitiesChange]
  );

  const fetchHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    setErrorMsg(null);
    try {
      const res = await api.operationsEngine.phase6.getReportHistory({
        report_type: historyTypeFilter,
        format: historyFormatFilter,
        department_id: departmentId ? Number(departmentId) : undefined,
      });
      if (res.success && Array.isArray(res.data)) {
        setHistoryRows(res.data);
      } else {
        setErrorMsg(res.message || 'Unable to load report history.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load report history.');
    } finally {
      setIsLoadingHistory(false);
    }
  }, [historyTypeFilter, historyFormatFilter, departmentId]);

  useEffect(() => {
    if (mode === 'reports') {
      void fetchReport(false);
    } else {
      void fetchHistory();
    }
  }, [mode, fetchReport, fetchHistory]);

  const handleExport = async (format: 'xlsx' | 'csv' | 'pdf') => {
    setIsExporting(format);
    try {
      await api.operationsEngine.phase6.exportReport(format, buildQueryParams(false));
      notify('success', `${format.toUpperCase()} report exported successfully.`);
    } catch (err: any) {
      notify('error', err?.message || `Failed to export ${format.toUpperCase()} report.`);
    } finally {
      setIsExporting(null);
    }
  };

  const handlePrint = async () => {
    try {
      const res = await api.operationsEngine.phase6.logPrint(buildQueryParams(false));
      if (!res.success) {
        notify('error', res.message || 'Printing is not permitted for your account.');
        return;
      }
      window.print();
    } catch (err: any) {
      notify('error', err?.message || 'Failed to prepare print view.');
    }
  };

  const openEmployeeDetail = async (empId: number) => {
    if (!capabilities?.can_view_employee_details) return;
    setDetailEmpId(empId);
    setDetailData(null);
    setIsLoadingDetail(true);
    try {
      const res = await api.operationsEngine.phase5.getEmployeeDetail(empId, {
        period_preset: periodPreset,
        start_date: periodPreset === 'custom' && startDate ? startDate : undefined,
        end_date: periodPreset === 'custom' && endDate ? endDate : undefined,
        operation_id: operationId ? Number(operationId) : undefined,
        shift_id: shiftId ? Number(shiftId) : undefined,
      });
      if (res.success && res.data) {
        setDetailData(res.data);
      } else {
        notify('error', res.message || 'Unable to load employee detail.');
        setDetailEmpId(null);
      }
    } catch (err: any) {
      notify('error', err?.message || 'Unable to load employee detail.');
      setDetailEmpId(null);
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const resetFilters = () => {
    setDepartmentId('');
    setEmployeeId('');
    setTeamName('');
    setLineName('');
    setOperationId('');
    setShiftId('');
    setCategory('all');
    setDataStatus('all');
    setSearch('');
    setStartDate('');
    setEndDate('');
    setPeriodPreset('this_month');
  };

  // Report History View
  if (mode === 'history') {
    return (
      <div className="space-y-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
              <History className="w-4 h-4 text-[#0084CC]" />
              <span>Filter History:</span>
            </div>
            <select
              value={historyTypeFilter}
              onChange={(e) => setHistoryTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 text-xs"
            >
              <option value="all">All Report Types</option>
              <option value="employees">Employee-wise</option>
              <option value="operations">Operation-wise</option>
              <option value="departments">Department-wise</option>
              <option value="shifts">Shift-wise</option>
            </select>
            <select
              value={historyFormatFilter}
              onChange={(e) => setHistoryFormatFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 text-xs"
            >
              <option value="all">All Formats</option>
              <option value="screen">On-Screen</option>
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="csv">CSV (.csv)</option>
              <option value="pdf">PDF (.pdf)</option>
              <option value="print">Print</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => void fetchHistory()}
            disabled={isLoadingHistory}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingHistory ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Generated</th>
                  <th className="py-2.5 px-4">Report Name</th>
                  <th className="py-2.5 px-4">Department</th>
                  <th className="py-2.5 px-4">Period</th>
                  <th className="py-2.5 px-4">Format</th>
                  <th className="py-2.5 px-4 text-right">Rows</th>
                  <th className="py-2.5 px-4 text-right">Efficiency</th>
                  <th className="py-2.5 px-4">Generated By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isLoadingHistory ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      Loading report history...
                    </td>
                  </tr>
                ) : historyRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      No report generation records found in your authorized scope.
                    </td>
                  </tr>
                ) : (
                  historyRows.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {h.created_at ? new Date(h.created_at).toLocaleString() : '—'}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                        {h.report_name}
                        <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          {h.filter_summary || 'Standard Period'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                        {h.department_name || 'All Authorized'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {h.period_start} to {h.period_end}
                      </td>
                      <td className="py-2.5 px-4 uppercase font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        {h.format}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {h.row_count}
                      </td>
                      <td className={`py-2.5 px-4 text-right tabular-nums font-semibold ${getEffTextClass(h.overall_efficiency_pct)}`}>
                        {formatEff(h.overall_efficiency_pct !== null && h.overall_efficiency_pct !== undefined ? Number(h.overall_efficiency_pct) : null)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                        {h.generated_by_email}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  const header = reportData?.header;
  const footer = reportData?.footer;
  const employees: any[] = reportData?.employees || [];
  const operations: any[] = reportData?.operations || [];
  const departments: any[] = reportData?.departments || [];
  const shifts: any[] = reportData?.shifts || [];

  const reportTabs: Array<{ id: Phase6ReportType; label: string; icon: React.ReactNode; visible: boolean }> = [
    { id: 'employees', label: 'Employee-wise', icon: <Users className="w-3.5 h-3.5" />, visible: capabilities ? capabilities.can_view_employees : true },
    { id: 'operations', label: 'Operation-wise', icon: <Wrench className="w-3.5 h-3.5" />, visible: capabilities ? capabilities.can_view_operations : true },
    { id: 'departments', label: 'Department-wise', icon: <Building2 className="w-3.5 h-3.5" />, visible: capabilities ? capabilities.can_view_departments : true },
    { id: 'shifts', label: 'Shift-wise', icon: <Clock className="w-3.5 h-3.5" />, visible: capabilities ? capabilities.can_view_employees : true },
  ];

  return (
    <div className="space-y-4">
      {/* Controls & Action Bar (hidden when printing) */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3.5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Report Type Sub-tabs */}
          <div className="inline-flex flex-wrap items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1 border border-slate-200 dark:border-slate-700 gap-0.5">
            {reportTabs
              .filter((t) => t.visible)
              .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setReportType(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    reportType === t.id
                      ? 'bg-white dark:bg-slate-950 text-[#0084CC] dark:text-sky-300 border border-slate-200/80 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
          </div>

          {/* Export / Print Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchReport(true)}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0084CC] hover:bg-[#0073B3] text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Generate Report</span>
            </button>

            {capabilities?.can_export && (
              <>
                <button
                  type="button"
                  onClick={() => void handleExport('xlsx')}
                  disabled={Boolean(isExporting)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{isExporting === 'xlsx' ? 'Exporting...' : 'Excel'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('csv')}
                  disabled={Boolean(isExporting)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>{isExporting === 'csv' ? 'Exporting...' : 'CSV'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('pdf')}
                  disabled={Boolean(isExporting)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                  <span>{isExporting === 'pdf' ? 'Exporting...' : 'PDF'}</span>
                </button>
              </>
            )}

            {capabilities?.can_print_reports && (
              <button
                type="button"
                onClick={() => void handlePrint()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                <span>Print</span>
              </button>
            )}
          </div>
        </div>

        {/* Reporting Period Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs">
          <Calendar className="w-3.5 h-3.5 text-slate-400" />
          {[
            { id: 'daily', label: 'Daily' },
            { id: 'weekly', label: 'Weekly' },
            { id: 'this_month', label: 'Monthly' },
            { id: 'custom', label: 'Custom Range' },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriodPreset(p.id)}
              className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer ${
                periodPreset === p.id
                  ? 'border-[#0084CC] bg-sky-50 text-[#0084CC] dark:bg-[#0084CC]/15 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}

          {periodPreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5 ml-1">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200"
              />
            </div>
          )}

          <button
            type="button"
            onClick={resetFilters}
            className="ml-auto text-[11px] font-semibold text-[#0084CC] hover:underline cursor-pointer"
          >
            Reset Filters
          </button>
        </div>

        {/* Combined Scope-Filtered Dropdowns */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="">All Authorized Departments</option>
            {filterOptions.departments.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="">All Employees</option>
            {filterOptions.employees.map((e) => (
              <option key={e.id} value={String(e.id)}>
                {e.full_name} ({e.emp_id})
              </option>
            ))}
          </select>

          <select
            value={operationId}
            onChange={(e) => setOperationId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="">All Operations</option>
            {filterOptions.operations.map((o) => (
              <option key={o.id} value={String(o.id)}>
                {o.operation_code} - {o.operation_name}
              </option>
            ))}
          </select>

          <select
            value={shiftId}
            onChange={(e) => setShiftId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="">All Shifts</option>
            {filterOptions.shifts.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={teamName}
            onChange={(e) => setTeamName(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="">All Teams</option>
            {filterOptions.teams.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={lineName}
            onChange={(e) => setLineName(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="">All Lines / Workstations</option>
            {filterOptions.lines.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          {capabilities?.can_view_categories !== false && (
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Performance Categories</option>
              <option value="Excellent">Excellent</option>
              <option value="Very Good">Very Good</option>
              <option value="Meeting Standard">Meeting Standard</option>
              <option value="Needs Improvement">Needs Improvement</option>
              <option value="Attention Required">Attention Required</option>
            </select>
          )}

          <select
            value={dataStatus}
            onChange={(e) => setDataStatus(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
          >
            <option value="all">All Data Statuses</option>
            <option value="Reliable">Reliable</option>
            <option value="Under Review">Under Review</option>
            <option value="Insufficient">Insufficient</option>
            <option value="No Work">No Work</option>
          </select>

          <div className="relative col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee name, ID, or department..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2 print:hidden">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Printable Report Header */}
      {header && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {header.brand} · {header.department_label}
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
              {header.report_name}
            </h2>
          </div>
          <div className="sm:text-right text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5 tabular-nums">
            <div>
              Period: <strong className="text-slate-800 dark:text-slate-200">{header.period_start}</strong> to{' '}
              <strong className="text-slate-800 dark:text-slate-200">{header.period_end}</strong>
            </div>
            <div>
              Generated: {new Date(header.generated_at).toLocaleString()} · By: {header.generated_by}
            </div>
          </div>
        </div>
      )}

      {/* Main Report Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          {reportType === 'operations' ? (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Code</th>
                  <th className="py-2.5 px-4">Operation Name</th>
                  <th className="py-2.5 px-4">Departments</th>
                  <th className="py-2.5 px-4 text-right">Employees</th>
                  <th className="py-2.5 px-4 text-right">Std Time (s)</th>
                  <th className="py-2.5 px-4 text-right">Completed Units</th>
                  <th className="py-2.5 px-4 text-right">Std Earned (min)</th>
                  <th className="py-2.5 px-4 text-right">Actual Prod (min)</th>
                  <th className="py-2.5 px-4 text-right">Efficiency</th>
                  <th className="py-2.5 px-4">Pace Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isLoading ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">Generating operation report...</td>
                  </tr>
                ) : operations.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">No operation performance records match your filters.</td>
                  </tr>
                ) : (
                  operations.map((op) => (
                    <tr key={op.operation_code} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200">{op.operation_code}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">{op.operation_name}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{op.department_names.join(', ') || '—'}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{op.employee_count}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{op.effective_unit_standard_time_seconds}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100">{op.completed_units}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{op.standard_time_earned_minutes}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{op.actual_productive_minutes}</td>
                      <td className={`py-2.5 px-4 text-right tabular-nums font-bold ${getEffTextClass(op.efficiency_pct)}`}>
                        {formatEff(op.efficiency_pct)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{op.pace_status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : reportType === 'departments' ? (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Department</th>
                  <th className="py-2.5 px-4 text-right">Evaluated / Scope</th>
                  <th className="py-2.5 px-4 text-right">Above Std</th>
                  <th className="py-2.5 px-4 text-right">Meeting Std</th>
                  <th className="py-2.5 px-4 text-right">Needs Impr.</th>
                  <th className="py-2.5 px-4 text-right">Insufficient</th>
                  <th className="py-2.5 px-4 text-right">Completed Units</th>
                  <th className="py-2.5 px-4 text-right">Std Earned (min)</th>
                  <th className="py-2.5 px-4 text-right">Actual Prod (min)</th>
                  <th className="py-2.5 px-4 text-right">Weighted Eff.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isLoading ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">Generating department report...</td>
                  </tr>
                ) : departments.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">No department performance records match your filters.</td>
                  </tr>
                ) : (
                  departments.map((d) => (
                    <tr key={d.department_name} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">{d.department_name}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {d.employees_evaluated} / {d.employees_in_scope}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-emerald-700 dark:text-emerald-400">{d.above_standard_count}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-sky-700 dark:text-sky-400">{d.meeting_standard_count}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-amber-700 dark:text-amber-400">{d.needs_improvement_count}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-500 dark:text-slate-400">{d.insufficient_data_count}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100">{d.completed_units}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{d.standard_time_earned_minutes}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{d.actual_productive_minutes}</td>
                      <td className={`py-2.5 px-4 text-right tabular-nums font-bold ${getEffTextClass(d.efficiency_pct)}`}>
                        {formatEff(d.efficiency_pct)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : reportType === 'shifts' ? (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Shift</th>
                  <th className="py-2.5 px-4">Departments</th>
                  <th className="py-2.5 px-4 text-right">Evaluated / Scope</th>
                  <th className="py-2.5 px-4 text-right">Completed Units</th>
                  <th className="py-2.5 px-4 text-right">Std Earned (min)</th>
                  <th className="py-2.5 px-4 text-right">Actual Prod (min)</th>
                  <th className="py-2.5 px-4 text-right">Weighted Efficiency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isLoading ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">Generating shift report...</td>
                  </tr>
                ) : shifts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">No shift performance records match your filters.</td>
                  </tr>
                ) : (
                  shifts.map((s) => (
                    <tr key={s.shift_name} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">{s.shift_name}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{s.department_names.join(', ') || '—'}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {s.employees_evaluated} / {s.employees_in_scope}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100">{s.completed_units}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{s.standard_time_earned_minutes}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{s.actual_productive_minutes}</td>
                      <td className={`py-2.5 px-4 text-right tabular-nums font-bold ${getEffTextClass(s.efficiency_pct)}`}>
                        {formatEff(s.efficiency_pct)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Emp ID</th>
                  <th className="py-2.5 px-4">Employee Name</th>
                  <th className="py-2.5 px-4">Department</th>
                  <th className="py-2.5 px-4">Shift(s)</th>
                  <th className="py-2.5 px-4 text-right">Units</th>
                  <th className="py-2.5 px-4 text-right">Std Earned (min)</th>
                  <th className="py-2.5 px-4 text-right">Actual Prod (min)</th>
                  <th className="py-2.5 px-4 text-right">Efficiency</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isLoading ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">Generating employee performance report...</td>
                  </tr>
                ) : employees.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">No employee performance records match your filters.</td>
                  </tr>
                ) : (
                  employees.map((e) => (
                    <tr
                      key={e.employee_id}
                      onClick={() => void openEmployeeDetail(e.employee_id)}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        capabilities?.can_view_employee_details ? 'cursor-pointer' : ''
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-700 dark:text-slate-300">{e.emp_id}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                        {e.employee_name}
                        {e.operation_mix_label && (
                          <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                            {e.operation_mix_label}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{e.department_name}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{e.shift_names.join(', ') || '—'}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100">{e.completed_units}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{e.standard_time_earned_minutes}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">{e.actual_productive_minutes}</td>
                      <td className={`py-2.5 px-4 text-right tabular-nums font-bold ${getEffTextClass(e.efficiency_pct)}`}>
                        {formatEff(e.efficiency_pct)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{e.performance_category}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{e.data_status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Report Footer Totals (matches Excel/CSV/PDF/Print exactly) */}
        {footer && (
          <div className="px-4 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Evaluated Employees
              </div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {footer.total_employees_evaluated}
                {footer.insufficient_data_employees > 0 && (
                  <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">
                    ({footer.insufficient_data_employees} excl.)
                  </span>
                )}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Completed Units
              </div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {footer.total_completed_units}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Std Time Earned
              </div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {footer.standard_time_earned_minutes} min
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Actual Productive
              </div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {footer.actual_productive_minutes} min
              </div>
            </div>
            <div className="col-span-2 sm:col-span-2 lg:col-span-2 sm:text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Overall Production Efficiency
              </div>
              <div className={`text-sm font-bold tabular-nums mt-0.5 ${getEffTextClass(footer.overall_efficiency_pct)}`}>
                {formatEff(footer.overall_efficiency_pct)}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Employee Detail Modal */}
      {detailEmpId !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 print:hidden"
          onClick={() => setDetailEmpId(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {detailData?.employee?.employee_name || 'Employee Performance Detail'}
                </h3>
                {detailData?.employee && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {detailData.employee.emp_id} · {detailData.employee.department_name || 'Unassigned'} · Status:{' '}
                    {detailData.employee.data_status}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailEmpId(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                aria-label="Close detail dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isLoadingDetail ? (
              <div className="py-10 text-center text-xs text-slate-500">Loading verified performance breakdown...</div>
            ) : detailData ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Units</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {detailData.summary.completed_units}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Std Earned</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {detailData.summary.standard_time_earned_minutes} min
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Actual Prod</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {detailData.summary.actual_productive_minutes} min
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Efficiency</div>
                    <div className={`text-sm font-bold tabular-nums mt-0.5 ${getEffTextClass(detailData.summary.efficiency_pct)}`}>
                      {formatEff(detailData.summary.efficiency_pct)}
                    </div>
                  </div>
                </div>

                {Array.isArray(detailData.operation_breakdown) && detailData.operation_breakdown.length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                      Operation Breakdown
                    </h4>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="py-2 px-3">Operation</th>
                            <th className="py-2 px-3 text-right">Units</th>
                            <th className="py-2 px-3 text-right">Std Earned (m)</th>
                            <th className="py-2 px-3 text-right">Actual (m)</th>
                            <th className="py-2 px-3 text-right">Eff %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {detailData.operation_breakdown.map((op: any) => (
                            <tr key={op.operation_id}>
                              <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                                {op.operation_code} - {op.operation_name}
                              </td>
                              <td className="py-2 px-3 text-right tabular-nums">{op.completed_units}</td>
                              <td className="py-2 px-3 text-right tabular-nums">{op.standard_time_earned_minutes}</td>
                              <td className="py-2 px-3 text-right tabular-nums">{op.actual_productive_minutes}</td>
                              <td className={`py-2 px-3 text-right tabular-nums font-semibold ${getEffTextClass(op.efficiency_pct)}`}>
                                {formatEff(op.efficiency_pct)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
