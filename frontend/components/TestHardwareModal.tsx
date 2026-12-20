import React, { useState } from 'react';
import {
  X,
  Search,
  Zap,
  CheckCircle2,
  AlertCircle,
  Cpu,
  Clock,
  Building,
  User,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { PerformanceEmployee } from '../types';
import { api } from '../services/api';

interface TestHardwareModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: PerformanceEmployee[];
  onEventSuccess?: (employeeId: number) => void;
}

export const TestHardwareModal: React.FC<TestHardwareModalProps> = ({
  isOpen,
  onClose,
  employees,
  onEventSuccess,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [submittingId, setSubmittingId] = useState<number | null>(null);
  const [successAlert, setSuccessAlert] = useState<{
    employeeName: string;
    employeeId: string;
    hardwareId?: string | null;
    ledReason?: string;
    timestamp: string;
    id: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  // Extract unique departments from existing real employees
  const departments = Array.from(new Set(employees.map(e => e.department).filter(Boolean)));

  const filteredEmployees = employees.filter(emp => {
    const displayName = emp.display_name || emp.name || `${emp.first_name || ''} ${emp.last_name || ''}`.trim();
    const empIdStr = emp.emp_id || emp.employee_id || `EMP-${emp.id}`;
    const hwIdStr = emp.hardware_id || '';
    const emailStr = emp.email || '';
    const q = searchQuery.toLowerCase();

    const matchesSearch =
      displayName.toLowerCase().includes(q) ||
      empIdStr.toLowerCase().includes(q) ||
      hwIdStr.toLowerCase().includes(q) ||
      emailStr.toLowerCase().includes(q);
    const matchesDept = departmentFilter === 'all' || emp.department === departmentFilter;
    return matchesSearch && matchesDept;
  });

  const handleSimulateEvent = async (emp: PerformanceEmployee) => {
    setSubmittingId(emp.id);
    setErrorMessage(null);
    setSuccessAlert(null);

    // Unique idempotency key to prevent accidental duplicate clicks
    const idempotencyKey = `test_${emp.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res: any = await api.simulatePerformanceEvent({
        employee_id: emp.id,
        emp_id: emp.emp_id || emp.employee_id,
        idempotency_key: idempotencyKey,
        test_mode: true,
        notes: `Isolated hardware test from Test Hardware Modal for ${emp.name}`,
      });

      if (res.success && res.data) {
        setSuccessAlert({
          employeeName: emp.name,
          employeeId: emp.employee_id,
          hardwareId: emp.hardware_id || res.data?.device_id,
          ledReason: res.led_reason || res.message,
          timestamp: new Date(res.data.event_timestamp).toLocaleTimeString(),
          id: res.data.id,
        });

        if (onEventSuccess) {
          onEventSuccess(emp.id);
        }
      } else {
        setErrorMessage(res.led_reason || res.message || 'Hardware test signal failed (RED LED).');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Communication error during hardware test.');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
      aria-modal="true"
      role="dialog"
      aria-labelledby="test-modal-title"
    >
      <div className="relative bg-white dark:bg-slate-900 rounded-2xl shadow-2xl max-w-4xl w-full border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in-50 zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-linear-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
              <Cpu className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 id="test-modal-title" className="text-base font-bold text-white">
                  Hardware Button Connection Test
                </h3>
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  Isolated Test Mode
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Verify employee-to-hardware button connectivity &amp; LED feedback without modifying official completed units or active work cycles.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Green LED Alert Banner */}
        {successAlert && (
          <div className="mx-6 mt-4 p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 rounded-xl flex items-center justify-between gap-3 text-emerald-900 dark:text-emerald-200 text-xs animate-in slide-in-from-top-2 duration-150">
            <div className="flex items-center gap-2.5">
              <span className="w-3 h-3 rounded-full bg-emerald-500 ring-4 ring-emerald-500/20 shrink-0" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    GREEN LED — CONNECTION VERIFIED
                  </span>
                  {successAlert.hardwareId && (
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60">
                      {successAlert.hardwareId}
                    </span>
                  )}
                </div>
                <div className="mt-0.5">
                  <span className="font-semibold">{successAlert.employeeName}</span> ({successAlert.employeeId}) at {successAlert.timestamp}.{' '}
                  {successAlert.ledReason || 'Recorded in isolated TEST_MODE — completed_qty untouched.'}
                </div>
              </div>
            </div>
            <button
              onClick={() => setSuccessAlert(null)}
              className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-300 text-xs font-semibold px-2 py-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-950/60 transition-colors"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Red LED Alert Banner */}
        {errorMessage && (
          <div className="mx-6 mt-4 p-3.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-xl flex items-center justify-between gap-3 text-rose-900 dark:text-rose-200 text-xs">
            <div className="flex items-center gap-2.5">
              <span className="w-3 h-3 rounded-full bg-rose-600 ring-4 ring-rose-500/20 shrink-0" />
              <div>
                <span className="font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300 mr-2">
                  RED LED — TEST REJECTED:
                </span>
                <span>{errorMessage}</span>
              </div>
            </div>
            <button
              onClick={() => setErrorMessage(null)}
              className="text-rose-700 dark:text-rose-300 hover:text-rose-900 dark:hover:text-rose-300 text-xs font-semibold px-2 py-1"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Search & Filter Bar */}
        <div className="p-4 sm:px-6 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search by employee name, employee ID, or Hardware ID..."
              className="w-full pl-9 pr-4 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <Building className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={departmentFilter}
              onChange={e => setDepartmentFilter(e.target.value)}
              className="text-xs py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">All Departments ({employees.length})</option>
              {departments.map(dept => (
                <option key={dept} value={dept}>
                  {dept} ({employees.filter(e => e.department === dept).length})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Employee List Table */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          {filteredEmployees.length === 0 ? (
            <div className="py-12 text-center text-slate-500 dark:text-slate-400">
              <User className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No matching employees found</p>
              <p className="text-xs text-slate-400 mt-1">Try adjusting your search query or department filter.</p>
            </div>
          ) : (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100/90 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="py-3 px-4">Employee &amp; Hardware ID</th>
                    <th className="py-3 px-4">Name &amp; Department</th>
                    <th className="py-3 px-4 text-center">Official Qty</th>
                    <th className="py-3 px-4">Last Activity</th>
                    <th className="py-3 px-4 text-right">Hardware Test</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {filteredEmployees.map(emp => {
                    const isSubmitting = submittingId === emp.id;
                    const hasActivity = !!emp.last_event_timestamp;

                    return (
                      <tr
                        key={emp.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono">
                          <div className="font-bold text-slate-700 dark:text-slate-300">{emp.employee_id}</div>
                          <div className="text-[11px] text-sky-600 dark:text-sky-400">
                            {emp.hardware_id ? `HW: ${emp.hardware_id}` : 'No Hardware ID'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{emp.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-slate-400" />
                            <span>{emp.department}</span>
                            {emp.assigned_operation_name && (
                              <>
                                <span>•</span>
                                <span className="text-slate-400">{emp.assigned_operation_name}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-flex items-center justify-center px-2.5 py-1 rounded-full text-xs font-bold ${
                              (emp.completed_qty ?? emp.today_count) > 0
                                ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {emp.completed_qty ?? emp.today_count}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {hasActivity ? (
                            <div className="flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-slate-400" />
                              <span className="text-[11px]">
                                {new Date(emp.last_event_timestamp!).toLocaleTimeString()}
                              </span>
                              <span className="text-[9px] uppercase font-bold px-1.5 py-0.2 rounded bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/70">
                                {emp.last_event_source || 'HARDWARE'}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">No activity yet</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={() => handleSimulateEvent(emp)}
                            disabled={isSubmitting}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-xs shadow-xs transition-all ${
                              isSubmitting
                                ? 'bg-indigo-300 text-white cursor-wait'
                                : 'bg-linear-to-r from-indigo-600 to-indigo-700 text-white hover:from-indigo-500 hover:to-indigo-600 hover:shadow-md cursor-pointer active:scale-95'
                            }`}
                            title={`Verify hardware connection in isolated TEST_MODE for ${emp.name}`}
                          >
                            {isSubmitting ? (
                              <>
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                <span>Testing...</span>
                              </>
                            ) : (
                              <>
                                <Zap className="w-3.5 h-3.5 text-amber-300" />
                                <span>Test Button</span>
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Modal Footer Note */}
        <div className="px-6 py-3 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-indigo-500 shrink-0" />
            <span>
              Tests run in isolated <strong className="text-slate-800 dark:text-slate-200">TEST_MODE</strong> and never alter completed units, active work cycles, or official reports.
            </span>
          </div>

          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-xs transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
