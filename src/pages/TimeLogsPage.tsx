import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Clock, Download, RefreshCw, UserCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadTablePdf } from '../lib/pdf';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDurationSeconds } from '../utils/calculations';
import type { EmployeeActivityLog, EmployeeRecord, EmployeeSessionRecord } from '../types/smartstock';

interface EmployeeSummaryCard {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  dailySeconds: number;
  weeklySeconds: number;
  monthlySeconds: number;
  billsGenerated: number;
  totalSales: number;
  isOnline: boolean;
}

export function TimeLogsPage() {
  const { user, shop } = useAuth();
  const { showToast } = useToast();
  const isOwner = user?.role === 'owner';

  const [sessions, setSessions] = useState<EmployeeSessionRecord[]>([]);
  const [summaries, setSummaries] = useState<EmployeeSummaryCard[]>([]);
  const [activities, setActivities] = useState<EmployeeActivityLog[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [employeeFilter, setEmployeeFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      if (isOwner) {
        const params = employeeFilter ? `?employeeId=${encodeURIComponent(employeeFilter)}` : '';
        const [logRes, empRes] = await Promise.all([
          apiRequest<{
            sessions: EmployeeSessionRecord[];
            summaries: EmployeeSummaryCard[];
            activities: EmployeeActivityLog[];
          }>(`/api/employees/time-logs${params}`),
          apiRequest<{ employees: EmployeeRecord[] }>('/api/employees'),
        ]);
        setSessions(logRes.sessions);
        setSummaries(logRes.summaries);
        setActivities(logRes.activities);
        setEmployees(empRes.employees);
      } else {
        const res = await apiRequest<{
          sessions: EmployeeSessionRecord[];
          activities: EmployeeActivityLog[];
        }>('/api/employees/my-activity');
        setSessions(res.sessions);
        setActivities(res.activities);
        setSummaries([]);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load activity & session logs.', 'error');
    } finally {
      setLoading(false);
    }
  }, [isOwner, employeeFilter, showToast]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleExportSessionsPdf = () => {
    downloadTablePdf({
      title: isOwner ? 'Employee Session & Time Logs' : 'My Shift & Activity Logs',
      subtitle: 'Server-timestamped website session tracking',
      shopName: shop?.name || 'SmartStock',
      columns: ['Employee', 'ID', 'Login Time', 'Logout Time', 'Duration', 'Bills', 'Sales', 'Status'],
      rows: sessions.map((s) => [
        s.employeeName,
        s.employeeCode,
        new Date(s.loginAt).toLocaleString('en-IN'),
        s.logoutAt ? new Date(s.logoutAt).toLocaleString('en-IN') : 'Active',
        formatDurationSeconds(s.durationSeconds),
        s.billsGenerated,
        s.totalSales.toFixed(2),
        s.status,
      ]),
      filename: `smartstock-time-logs-${new Date().toISOString().slice(0, 10)}.pdf`,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {isOwner ? 'Employee Time & Activity Logs' : 'My Activity & Shifts'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Server-timestamped SmartStock session durations (website login-to-logout sessions, distinct from offline physical store shifts).
          </p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0">
          {isOwner && (
            <select
              aria-label="Filter by employee"
              value={employeeFilter}
              onChange={(e) => setEmployeeFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Employees</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({emp.employeeCode})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportSessionsPdf}
            disabled={sessions.length === 0}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Owner Summary Cards per Employee */}
      {isOwner && summaries.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {summaries.map((sum) => (
            <div key={sum.employeeId} className="bg-white border border-slate-200 rounded-xl shadow-xs p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">{sum.employeeName}</h2>
                  <p className="text-xs font-mono text-slate-500">{sum.employeeCode}</p>
                </div>
                {sum.isOnline ? (
                  <span className="text-xs font-semibold text-[#16A34A] flex items-center gap-1">
                    <UserCheck className="w-3.5 h-3.5" />
                    Online
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">Offline</span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                <div>
                  <span className="text-slate-500 block">Today</span>
                  <strong className="font-mono text-slate-900">{formatDurationSeconds(sum.dailySeconds)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">7 Days</span>
                  <strong className="font-mono text-slate-900">{formatDurationSeconds(sum.weeklySeconds)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">30 Days</span>
                  <strong className="font-mono text-slate-900">{formatDurationSeconds(sum.monthlySeconds)}</strong>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                <span className="text-slate-500">
                  {sum.billsGenerated} {sum.billsGenerated === 1 ? 'bill' : 'bills'} generated
                </span>
                <strong className="font-mono text-slate-900 tabular-nums">{formatCurrency(sum.totalSales)}</strong>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Sessions Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#16A34A]" />
          <h2 className="text-base font-bold text-slate-900">Session History</h2>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading sessions...</div>
        ) : sessions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No employee login sessions recorded yet. Sessions appear automatically when staff sign in.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Login Time</th>
                  <th className="py-3 px-4">Logout / Last Activity</th>
                  <th className="py-3 px-4 text-right">Duration</th>
                  <th className="py-3 px-4 text-right">Bills</th>
                  <th className="py-3 px-4 text-right">Sales</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{s.employeeName}</div>
                      <div className="text-xs font-mono text-slate-500">{s.employeeCode}</div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-slate-700">
                      {new Date(s.loginAt).toLocaleString('en-IN')}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-slate-700">
                      {s.logoutAt
                        ? new Date(s.logoutAt).toLocaleString('en-IN')
                        : `Active (${new Date(s.lastActivityAt).toLocaleTimeString('en-IN')})`}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatDurationSeconds(s.durationSeconds)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right font-mono tabular-nums">{s.billsGenerated}</td>
                    <td className="py-3 px-4 whitespace-nowrap text-right font-mono font-semibold tabular-nums">
                      {formatCurrency(s.totalSales)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          s.status === 'active'
                            ? 'text-[#16A34A]'
                            : s.status === 'abandoned' || s.status === 'auto_closed'
                            ? 'text-amber-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {s.status.replace('_', ' ')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Activity Feed */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#16A34A]" />
          <h2 className="text-base font-bold text-slate-900">Activity Timeline</h2>
        </div>

        {activities.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No recorded activity events yet.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {activities.map((act) => (
              <div key={act.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <div>
                  <span className="text-sm font-semibold text-slate-900">{act.employeeName}</span>{' '}
                  <span className="text-xs font-mono text-slate-400">({act.employeeCode})</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-sm text-slate-700">{act.description}</span>
                </div>
                <span className="text-xs font-mono text-slate-500 whitespace-nowrap">
                  {new Date(act.createdAt).toLocaleString('en-IN')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
