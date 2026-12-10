import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useToast } from '../context/ToastContext';
import { formatCurrency } from '../utils/calculations';
import type { FinanceSummary, PaymentMethod } from '../types/smartstock';

export function FinancePage() {
  const { showToast } = useToast();
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);

  const [adjOpen, setAdjOpen] = useState(false);
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjMethod, setAdjMethod] = useState<PaymentMethod>('Cash');

  const loadFinance = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const q = params.toString() ? `?${params.toString()}` : '';
      const res = await apiRequest<FinanceSummary>(`/api/finance/summary${q}`);
      setData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load financial ledger.', 'error');
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, showToast]);

  useEffect(() => {
    void loadFinance();
  }, [loadFinance]);

  const handleCashAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/finance/cash-adjustment', {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(adjAmount),
          reason: adjReason,
          paymentMethod: adjMethod,
        }),
      });
      showToast('Cash drawer adjustment recorded.');
      setAdjOpen(false);
      setAdjAmount('');
      setAdjReason('');
      await loadFinance();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Adjustment failed.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Finance &amp; Money Management</h1>
          <p className="text-sm text-slate-500 mt-1">
            GST is tracked separately from revenue; pending balances are excluded from received cash until collected.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          />
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          />
          <button
            type="button"
            onClick={() => setAdjOpen(true)}
            className="px-4 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Cash Adjustment
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Calculating financial summary...
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Profit & Loss Statement */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 pb-3 border-b border-slate-200">
              Profit &amp; Loss Statement
            </h2>
            <div className="space-y-2.5 text-sm">
              {[
                { label: 'Gross Sales (Before Discounts)', value: data.totalSalesGross },
                { label: 'Total Discounts Allowed', value: -data.totalDiscounts },
                { label: 'Net Sales (Excl. GST & Returns)', value: data.netSalesExclGst, bold: true },
                { label: 'Cost of Goods Sold (COGS)', value: -data.cogs },
                {
                  label: 'Gross Profit',
                  value: data.grossProfit,
                  bold: true,
                  color: data.grossProfit >= 0 ? 'text-[#16A34A]' : 'text-red-600',
                },
                { label: 'Operating Expenses', value: -data.operatingExpenses },
                {
                  label: 'Net Profit',
                  value: data.netProfit,
                  bold: true,
                  color: data.netProfit >= 0 ? 'text-[#16A34A]' : 'text-red-600',
                },
                { label: 'GST Collected (Separate Tax Liability)', value: data.gstCollected },
                { label: 'Customer Refunds Issued', value: data.customerRefunds },
              ].map((row) => (
                <div
                  key={row.label}
                  className={`flex items-center justify-between py-1.5 ${
                    row.bold ? 'border-t border-slate-200 pt-2.5 font-semibold text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <span>{row.label}</span>
                  <span className={`font-mono tabular-nums ${row.color || ''}`}>{formatCurrency(row.value)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Cash Flow, Collections & Balances */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 pb-3 border-b border-slate-200">
              Collections, Payables &amp; Cash Balance
            </h2>
            <div className="space-y-2.5 text-sm">
              {[
                { label: 'Cash Received', value: data.cashReceived },
                { label: 'UPI Received', value: data.upiReceived },
                { label: 'Card Received', value: data.cardReceived },
                { label: 'Other Received', value: data.otherReceived },
                { label: 'Split Payment Volume (included above)', value: data.splitPaymentsTotal },
                { label: 'Total Money Received', value: data.totalMoneyReceived, bold: true, color: 'text-[#16A34A]' },
                { label: 'Pending Customer Payments (Receivable)', value: data.pendingCustomerPayments, color: 'text-amber-700' },
                { label: 'Total Inventory Purchases', value: data.totalPurchases },
                { label: 'Supplier Payments Made', value: data.supplierPayments },
                { label: 'Pending Supplier Payables', value: data.pendingSupplierPayments, color: 'text-amber-700' },
                { label: 'Opening Balance', value: data.openingBalance },
                { label: 'Cash Adjustments', value: data.cashAdjustments },
                { label: 'Closing Balance', value: data.closingBalance, bold: true },
              ].map((row) => (
                <div
                  key={row.label}
                  className={`flex items-center justify-between py-1.5 ${
                    row.bold ? 'border-t border-slate-200 pt-2.5 font-semibold text-slate-900' : 'text-slate-600'
                  }`}
                >
                  <span>{row.label}</span>
                  <span className={`font-mono tabular-nums ${row.color || ''}`}>{formatCurrency(row.value)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {adjOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">Record Cash Adjustment</h2>
            <form onSubmit={handleCashAdjustment} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Adjustment Amount (+ for deposit, - for withdrawal) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                <select
                  value={adjMethod}
                  onChange={(e) => setAdjMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason *</label>
                <input
                  type="text"
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Opening float addition / Bank deposit"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAdjOpen(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg">
                  Save Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
