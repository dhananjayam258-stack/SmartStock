import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, FileSpreadsheet, Search } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadTablePdf } from '../lib/pdf';
import { exportToExcel } from '../lib/excel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

const REPORT_TYPES = [
  { key: 'daily_sales', label: 'Daily Sales Report' },
  { key: 'weekly_sales', label: 'Weekly Sales Report' },
  { key: 'monthly_sales', label: 'Monthly Sales Report' },
  { key: 'yearly_sales', label: 'Yearly Sales Report' },
  { key: 'cash_collection', label: 'Cash Collection Report' },
  { key: 'upi_collection', label: 'UPI Collection Report' },
  { key: 'expense_report', label: 'Expense Report' },
  { key: 'profit_and_loss', label: 'Profit & Loss Report' },
  { key: 'stock_valuation', label: 'Stock Valuation Report' },
  { key: 'best_selling', label: 'Best Selling Products' },
  { key: 'employee_sales', label: 'Employee Sales Report' },
  { key: 'supplier_outstanding', label: 'Supplier Outstanding Report' },
  { key: 'customer_outstanding', label: 'Customer Outstanding Report' },
  { key: 'returns_refunds', label: 'Returns & Refunds Report' },
] as const;

export function ReportsPage() {
  const { shop } = useAuth();
  const { showToast } = useToast();

  const [reportType, setReportType] = useState<string>('daily_sales');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string | number>[]>([]);
  const [chartData, setChartData] = useState<{ label: string; value: number; secondary?: number }[]>([]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ type: reportType });
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const res = await apiRequest<{
        reportType: string;
        columns: string[];
        rows: Record<string, string | number>[];
        chartData: { label: string; value: number; secondary?: number }[];
      }>(`/api/reports?${params.toString()}`);

      setColumns(res.columns);
      setRows(res.rows);
      setChartData(res.chartData);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate report.', 'error');
    } finally {
      setLoading(false);
    }
  }, [reportType, fromDate, toDate, showToast]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      Object.values(row).some((val) => String(val ?? '').toLowerCase().includes(q))
    );
  }, [rows, search]);

  const activeReportLabel = REPORT_TYPES.find((r) => r.key === reportType)?.label || 'Report';

  const handleExportPdf = () => {
    downloadTablePdf({
      title: activeReportLabel,
      subtitle: fromDate || toDate ? `Period: ${fromDate || 'Start'} to ${toDate || 'Today'}` : 'All Time',
      shopName: shop?.name || 'SmartStock',
      columns,
      rows: filteredRows.map((r) => columns.map((c) => r[c] ?? '')),
      filename: `smartstock-${reportType}-${new Date().toISOString().slice(0, 10)}.pdf`,
    });
  };

  const handleExportExcel = () => {
    exportToExcel({
      sheetName: activeReportLabel,
      filename: `smartstock-${reportType}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      rows: filteredRows,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Reports &amp; Analytics</h1>
          <p className="text-sm text-slate-500 mt-1">
            Generate real-time reports across all 14 operational and financial dimensions directly from database records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={filteredRows.length === 0}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredRows.length === 0}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Report Type</label>
          <select
            aria-label="Report Type"
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {REPORT_TYPES.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Search Rows</label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter report data..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </div>

      {/* Chart */}
      {chartData.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-5">
          <h2 className="text-sm font-bold text-slate-900 mb-4">{activeReportLabel} — Visual Breakdown</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="value" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">{activeReportLabel}</h2>
          <span className="text-xs font-mono text-slate-500">{filteredRows.length} rows</span>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Generating report...</div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No matching database records found for this report and date range.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {columns.map((col) => (
                    <th key={col} className="py-3 px-4 whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {columns.map((col) => {
                      const val = row[col];
                      const isNumeric = typeof val === 'number';
                      return (
                        <td
                          key={col}
                          className={`py-3 px-4 whitespace-nowrap ${
                            isNumeric ? 'font-mono tabular-nums text-slate-900' : 'text-slate-700'
                          }`}
                        >
                          {isNumeric ? val.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(val ?? '-')}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
