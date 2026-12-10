import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw, ArrowUpRight, AlertTriangle, PackagePlus, ShoppingBag } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/calculations';
import type { DashboardSummary } from '../types/smartstock';
import type { NavKey } from '../components/Layout';

interface DashboardPageProps {
  onNavigate: (nav: NavKey) => void;
}

interface EmployeeDashData {
  todayBills: number;
  todaySales: number;
  totalBills: number;
  totalSales: number;
  lowStockCount: number;
  recentOwnBills: {
    id: string;
    invoice_number: string;
    customer_name: string;
    grand_total: number;
    amount_received: number;
    pending_balance: number;
    payment_method: string;
    status: string;
    created_at: string;
  }[];
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user, hasPermission } = useAuth();
  const isOwner = user?.role === 'owner';

  const [range, setRange] = useState<'today' | '7d' | '30d' | 'all' | 'custom'>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [empDash, setEmpDash] = useState<EmployeeDashData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isOwner) {
        const params = new URLSearchParams({ range });
        if (range === 'custom' && fromDate && toDate) {
          params.set('from', fromDate);
          params.set('to', toDate);
        }
        const data = await apiRequest<DashboardSummary>(`/api/dashboard?${params.toString()}`);
        setSummary(data);
      } else {
        const data = await apiRequest<EmployeeDashData>('/api/dashboard/employee');
        setEmpDash(data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, [isOwner, range, fromDate, toDate]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  if (!isOwner) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Employee Workspace</h1>
            <p className="text-sm text-slate-500 mt-1">
              Signed in as {user?.name} ({user?.employeeCode}) · Only permitted tools and your own sales are shown.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {hasPermission('can_bill') && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="px-4 py-2 bg-[#16A34A] text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 transition-colors flex items-center gap-2 whitespace-nowrap"
              >
                <ShoppingBag className="w-4 h-4" />
                Open Billing POS
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="bg-white border border-slate-200 rounded-xl p-5 h-24 animate-pulse" />
            ))}
          </div>
        ) : error ? (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700">{error}</div>
        ) : empDash ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Your Today&apos;s Sales</p>
                <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {formatCurrency(empDash.todaySales)}
                </p>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">{empDash.todayBills} bills generated today</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Your Total Sales</p>
                <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {formatCurrency(empDash.totalSales)}
                </p>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">{empDash.totalBills} total bills</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Low Stock Alerts</p>
                <p className="mt-2 text-2xl font-bold text-amber-700 font-mono tabular-nums">
                  {empDash.lowStockCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">Products needing restock</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col justify-between">
                <p className="text-xs font-medium text-slate-500">Quick Access</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {hasPermission('can_view_inventory') && (
                    <button
                      type="button"
                      onClick={() => onNavigate('inventory')}
                      className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md"
                    >
                      Search Inventory
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('timelogs')}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md"
                  >
                    My Shift Logs
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Your Recent Bills</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('transactions')}
                  className="text-xs font-medium text-[#16A34A] hover:underline"
                >
                  View All
                </button>
              </div>
              {empDash.recentOwnBills.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No bills recorded by you yet. Open Billing &amp; POS to generate your first invoice.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left px-4 py-3 font-medium">Invoice #</th>
                        <th className="text-left px-4 py-3 font-medium">Customer</th>
                        <th className="text-left px-4 py-3 font-medium">Method</th>
                        <th className="text-right px-4 py-3 font-medium">Total</th>
                        <th className="text-right px-4 py-3 font-medium">Pending</th>
                        <th className="text-left px-4 py-3 font-medium">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {empDash.recentOwnBills.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono font-medium text-slate-900">{b.invoice_number}</td>
                          <td className="px-4 py-3 text-slate-700">{b.customer_name}</td>
                          <td className="px-4 py-3 text-slate-600">{b.payment_method}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900">
                            {formatCurrency(b.grand_total)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">
                            {formatCurrency(b.pending_balance)}
                          </td>
                          <td className="px-4 py-3 text-slate-500 text-xs">
                            {new Date(b.created_at).toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Date Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Business Overview</h1>
          <p className="text-sm text-slate-500 mt-1">
            Live inventory, sales, profit, and payment metrics calculated directly from database records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7 Days' },
                { id: '30d', label: '30 Days' },
                { id: 'all', label: 'All Time' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  range === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
              <input
                type="date"
                aria-label="To date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="p-2 bg-white border border-slate-200 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
            aria-label="Refresh overview"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700">{error}</div>
      )}

      {loading && !summary ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-xl p-5 h-24 animate-pulse" />
          ))}
        </div>
      ) : summary ? (
        <>
          {/* Empty Shop Onboarding Guidance */}
          {summary.totalProducts === 0 && summary.totalRevenue === 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-xs">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Your shop workspace is ready</h2>
                <p className="text-sm text-slate-600 mt-1">
                  New shops start with zero products and zero financial entries. Add your first inventory item or
                  record a supplier purchase to begin billing.
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="px-4 py-2 bg-[#16A34A] text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 transition-colors flex items-center gap-2 whitespace-nowrap"
                >
                  <PackagePlus className="w-4 h-4" />
                  Add First Product
                </button>
              </div>
            </div>
          )}

          {/* 13 Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
            {[
              { label: 'Total Products', value: String(summary.totalProducts), isCount: true },
              { label: 'Total Stock Quantity', value: summary.totalStockQuantity.toLocaleString('en-IN'), isCount: true },
              { label: 'Total Stock Value', value: formatCurrency(summary.totalStockValue) },
              { label: "Today's Sales", value: formatCurrency(summary.todaysSales), highlight: true },
              { label: 'Total Revenue', value: formatCurrency(summary.totalRevenue) },
              { label: 'Total Expenses', value: formatCurrency(summary.totalExpenses) },
              { label: 'Gross Profit', value: formatCurrency(summary.grossProfit), profit: summary.grossProfit },
              { label: 'Net Profit', value: formatCurrency(summary.netProfit), profit: summary.netProfit },
              { label: 'Cash Received', value: formatCurrency(summary.cashReceived) },
              { label: 'UPI Received', value: formatCurrency(summary.upiReceived) },
              { label: 'Card Received', value: formatCurrency(summary.cardReceived) },
              {
                label: 'Pending Customer Payments',
                value: formatCurrency(summary.pendingCustomerPayments),
                warn: summary.pendingCustomerPayments > 0,
              },
              {
                label: 'Low Stock Products',
                value: String(summary.lowStockProductsCount),
                isCount: true,
                warn: summary.lowStockProductsCount > 0,
              },
            ].map((card) => (
              <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 shadow-xs">
                <p className="text-[11px] sm:text-xs font-medium text-slate-500">{card.label}</p>
                <p
                  className={`mt-1.5 sm:mt-2 text-lg sm:text-xl font-bold font-mono tabular-nums ${
                    card.warn
                      ? 'text-amber-700'
                      : card.highlight
                      ? 'text-[#16A34A]'
                      : card.profit !== undefined
                      ? card.profit >= 0
                        ? 'text-emerald-700'
                        : 'text-red-600'
                      : 'text-slate-900'
                  }`}
                >
                  {card.value}
                </p>
              </div>
            ))}
          </div>

          {/* Graphs Row: Daily Sales, Weekly Sales, Monthly Revenue */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Daily Sales &amp; Profit (14 Days)</h2>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={summary.dailySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="sales" name="Sales" stroke="#16A34A" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="profit" name="Net Profit" stroke="#0F172A" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Weekly Sales Graph</h2>
              </div>
              {summary.weeklySeries.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-xs text-slate-400">
                  Weekly sales data will appear after your first completed invoice.
                </div>
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary.weeklySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="sales" name="Sales" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={44} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Monthly Revenue Graph</h2>
              </div>
              {summary.monthlySeries.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-xs text-slate-400">
                  Monthly revenue breakdown will appear as invoices are recorded.
                </div>
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary.monthlySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="revenue" name="Revenue" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={38} />
                      <Bar dataKey="expenses" name="Expenses" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={38} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Operational Tables & Summaries */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Recent Transactions */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Recent Transactions</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('transactions')}
                  className="text-xs font-medium text-[#16A34A] hover:underline flex items-center gap-1"
                >
                  All Transactions <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {summary.recentTransactions.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">No transactions recorded yet.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {summary.recentTransactions.map((tx) => (
                    <div key={tx.id} className="px-5 py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {tx.type} · {tx.partyName || 'Walk-in'}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {tx.transactionDate} {tx.transactionTime} · {tx.paymentMethod}
                          {tx.invoiceNumber ? ` · ${tx.invoiceNumber}` : ''}
                        </p>
                      </div>
                      <p className="text-sm font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                        {formatCurrency(tx.amount)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Best Selling Products */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Best Selling Products</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="text-xs font-medium text-[#16A34A] hover:underline"
                >
                  View Reports
                </button>
              </div>
              {summary.bestSellingProducts.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Best selling products will appear once sales are completed.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {summary.bestSellingProducts.map((p) => (
                    <div key={p.productId} className="px-5 py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{p.name}</p>
                        <p className="text-xs text-slate-500 font-mono">{p.sku}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-mono tabular-nums font-semibold text-slate-900">
                          {formatCurrency(p.revenue)}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">{p.qtySold} units sold</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Low Stock Alerts */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  Low Stock Alerts
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="text-xs font-medium text-[#16A34A] hover:underline"
                >
                  Manage Stock
                </button>
              </div>
              {summary.lowStockAlerts.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">No low stock alerts right now.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {summary.lowStockAlerts.map((p) => (
                    <div key={p.id} className="px-5 py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{p.name}</p>
                        <p className="text-xs text-slate-500">
                          {p.sku} · Min threshold: {p.minStockLevel}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={`text-sm font-mono tabular-nums font-semibold ${
                            p.availableQuantity <= 0 ? 'text-red-600' : 'text-amber-700'
                          }`}
                        >
                          {p.availableQuantity} left
                        </p>
                        <p className="text-xs text-slate-500">{p.stockStatus}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Employee Sales & Cash/UPI Summary */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Employee Sales &amp; Pending Payments</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('customers')}
                  className="text-xs font-medium text-[#16A34A] hover:underline"
                >
                  Collect Dues
                </button>
              </div>
              <div className="p-5 space-y-5">
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-2">Collection Summary</p>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <p className="text-xs text-slate-500">Cash</p>
                      <p className="text-sm font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                        {formatCurrency(summary.cashReceived)}
                      </p>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <p className="text-xs text-slate-500">UPI</p>
                      <p className="text-sm font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                        {formatCurrency(summary.upiReceived)}
                      </p>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <p className="text-xs text-slate-500">Card</p>
                      <p className="text-sm font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                        {formatCurrency(summary.cardReceived)}
                      </p>
                    </div>
                  </div>
                </div>

                <div>
                  <p className="text-xs font-medium text-slate-500 mb-2">Sales by Staff / Owner</p>
                  {summary.employeeSalesSummary.length === 0 ? (
                    <p className="text-xs text-slate-400">No sales recorded yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {summary.employeeSalesSummary.map((e) => (
                        <div key={e.employeeCode} className="flex items-center justify-between text-sm">
                          <span className="text-slate-700">
                            {e.name} <span className="text-xs text-slate-400 font-mono">({e.employeeCode})</span>
                          </span>
                          <span className="font-mono tabular-nums font-medium text-slate-900">
                            {formatCurrency(e.totalSales)} ({e.bills} bills)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {summary.pendingCustomers.length > 0 && (
                  <div className="pt-3 border-t border-slate-100">
                    <p className="text-xs font-medium text-slate-500 mb-2">Pending Customer Payments</p>
                    <div className="space-y-1.5">
                      {summary.pendingCustomers.map((c) => (
                        <div key={c.id} className="flex items-center justify-between text-sm">
                          <span className="text-slate-700">{c.name}</span>
                          <span className="font-mono tabular-nums font-semibold text-amber-700">
                            {formatCurrency(c.pendingAmount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
