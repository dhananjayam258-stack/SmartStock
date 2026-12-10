import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownUp,
  Download,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadInvoicePdf, downloadTablePdf } from '../lib/pdf';
import { exportToExcel } from '../lib/excel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency } from '../utils/calculations';
import type { Invoice, PaymentMethod, TransactionRecord, TransactionType } from '../types/smartstock';

const TRANSACTION_TYPES: ('All' | TransactionType)[] = [
  'All',
  'Sales',
  'Purchases',
  'Expenses',
  'Customer Payments',
  'Supplier Payments',
  'Refunds',
  'Returns',
  'Cash Adjustments',
];

const PAYMENT_METHODS: ('All' | PaymentMethod)[] = ['All', 'Cash', 'UPI', 'Card', 'Split Payment', 'Other'];
const STATUS_OPTIONS = ['All', 'completed', 'pending', 'cancelled', 'corrected', 'refunded'];

interface TransactionsPageProps {
  onDataChanged?: () => void;
}

export function TransactionsPage({ onDataChanged }: TransactionsPageProps) {
  const { user, shop, hasPermission } = useAuth();
  const { showToast, confirmAction } = useToast();
  const isOwner = user?.role === 'owner';
  const canProcessReturns = isOwner || hasPermission('can_process_returns');

  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 40;
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');
  const [methodFilter, setMethodFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  // Correction Modal (Owner)
  const [correctingTx, setCorrectingTx] = useState<TransactionRecord | null>(null);
  const [corrReason, setCorrReason] = useState('');
  const [corrAmount, setCorrAmount] = useState('0');
  const [submittingCorr, setSubmittingCorr] = useState(false);

  // Invoice Details / Cancel / Return Modal
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [returnProductId, setReturnProductId] = useState('');
  const [returnQty, setReturnQty] = useState('1');
  const [returnMethod, setReturnMethod] = useState<PaymentMethod>('Cash');
  const [returnReason, setReturnReason] = useState('');
  const [processingInvoiceAction, setProcessingInvoiceAction] = useState(false);

  const loadTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        sortDir,
        type: typeFilter,
        paymentMethod: methodFilter,
        status: statusFilter,
      });
      if (query.trim()) params.set('q', query.trim());
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const res = await apiRequest<{
        transactions: TransactionRecord[];
        total: number;
        page: number;
        limit: number;
      }>(`/api/transactions?${params.toString()}`);

      setTransactions(res.transactions);
      setTotal(res.total);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load transactions.', 'error');
    } finally {
      setLoading(false);
    }
  }, [page, sortDir, typeFilter, methodFilter, statusFilter, query, fromDate, toDate, showToast]);

  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions]);

  const handleOpenInvoice = async (invoiceId: string) => {
    setInvoiceLoading(true);
    try {
      const res = await apiRequest<{ invoice: Invoice }>(`/api/invoices/${invoiceId}`);
      setSelectedInvoice(res.invoice);
      setCancelReason('');
      setReturnReason('');
      const firstReturnable = res.invoice.items.find((it) => it.quantity - it.returnedQuantity > 0);
      setReturnProductId(firstReturnable ? firstReturnable.productId : '');
      setReturnQty('1');
      setReturnMethod('Cash');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load invoice details.', 'error');
    } finally {
      setInvoiceLoading(false);
    }
  };

  const handleCancelInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice) return;
    if (!cancelReason.trim()) {
      showToast('Please enter a cancellation reason.', 'error');
      return;
    }
    const ok = await confirmAction({
      title: `Cancel Invoice ${selectedInvoice.invoiceNumber}?`,
      message: 'This will mark the invoice cancelled, restore remaining item stock to inventory, and record a refund/reversal entry.',
      confirmLabel: 'Confirm Cancellation',
      destructive: true,
    });
    if (!ok) return;

    setProcessingInvoiceAction(true);
    try {
      const res = await apiRequest<{ invoice: Invoice }>(`/api/invoices/${selectedInvoice.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setSelectedInvoice(res.invoice);
      showToast(`Invoice ${selectedInvoice.invoiceNumber} cancelled and stock restored.`);
      await loadTransactions();
      onDataChanged?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to cancel invoice.', 'error');
    } finally {
      setProcessingInvoiceAction(false);
    }
  };

  const handleProcessReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice || !returnProductId) return;
    const qty = Number(returnQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      showToast('Enter a valid positive return quantity.', 'error');
      return;
    }

    setProcessingInvoiceAction(true);
    try {
      const res = await apiRequest<{ refundTotal: number }>('/api/invoices/returns', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: selectedInvoice.id,
          productId: returnProductId,
          quantity: qty,
          paymentMethod: returnMethod,
          reason: returnReason.trim() || 'Customer return',
        }),
      });
      showToast(`Return processed (${formatCurrency(res.refundTotal)}) and stock restored.`);
      await handleOpenInvoice(selectedInvoice.id);
      await loadTransactions();
      onDataChanged?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to process return.', 'error');
    } finally {
      setProcessingInvoiceAction(false);
    }
  };

  const handleCorrectTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingTx) return;
    if (!corrReason.trim()) {
      showToast('Correction reason is required.', 'error');
      return;
    }

    setSubmittingCorr(true);
    try {
      await apiRequest(`/api/transactions/${correctingTx.id}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          reason: corrReason.trim(),
          correctionAmount: Number(corrAmount || 0),
        }),
      });
      showToast('Transaction correction recorded in audit ledger.');
      setCorrectingTx(null);
      setCorrReason('');
      setCorrAmount('0');
      await loadTransactions();
      onDataChanged?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to record correction.', 'error');
    } finally {
      setSubmittingCorr(false);
    }
  };

  const handleExportPdf = () => {
    downloadTablePdf({
      title: 'Transactions Ledger',
      subtitle: `Type: ${typeFilter} · Method: ${methodFilter} · Status: ${statusFilter}`,
      shopName: shop?.name || 'SmartStock',
      columns: ['ID', 'Date', 'Time', 'Type', 'Invoice #', 'Party', 'Staff', 'Method', 'Amount', 'Status'],
      rows: transactions.map((t) => [
        t.id,
        t.transactionDate,
        t.transactionTime,
        t.type,
        t.invoiceNumber || '-',
        t.partyName || '-',
        t.employeeCode || 'OWNER',
        t.paymentMethod,
        t.amount.toFixed(2),
        t.status,
      ]),
      filename: `smartstock-transactions-${new Date().toISOString().slice(0, 10)}.pdf`,
    });
  };

  const handleExportExcel = () => {
    exportToExcel({
      sheetName: 'Transactions',
      filename: `smartstock-transactions-${new Date().toISOString().slice(0, 10)}.xlsx`,
      rows: transactions.map((t) => ({
        'Transaction ID': t.id,
        Date: t.transactionDate,
        Time: t.transactionTime,
        Type: t.type,
        'Invoice #': t.invoiceNumber || '',
        Party: t.partyName,
        'Employee Code': t.employeeCode || 'OWNER',
        'Payment Method': t.paymentMethod,
        Amount: t.amount,
        Status: t.status,
        Description: t.description,
      })),
    });
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">All Transactions Ledger</h1>
          <p className="text-sm text-slate-500 mt-1">
            Immutable audit trail of all sales, purchases, expenses, payments, returns, and corrections.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={transactions.length === 0}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={transactions.length === 0}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search ID, invoice #, customer, supplier, employee..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
            />
          </div>

          <select
            aria-label="Filter by transaction type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {TRANSACTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {t === 'All' ? 'All Types' : t}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by payment method"
            value={methodFilter}
            onChange={(e) => {
              setMethodFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {m === 'All' ? 'All Methods' : m}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s === 'All' ? 'All Statuses' : s}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white hover:bg-slate-50 flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <ArrowDownUp className="w-4 h-4 text-slate-500" />
            <span>{sortDir === 'desc' ? 'Newest First' : 'Oldest First'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <span className="text-xs font-medium text-slate-500 flex items-center gap-1">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Date Range:
          </span>
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          />
          {(query || typeFilter !== 'All' || methodFilter !== 'All' || statusFilter !== 'All' || fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setTypeFilter('All');
                setMethodFilter('All');
                setStatusFilter('All');
                setFromDate('');
                setToDate('');
                setPage(1);
              }}
              className="text-xs font-medium text-[#16A34A] hover:underline ml-auto"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading transaction ledger...</div>
        ) : transactions.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No transactions match the current filters yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Ref / Invoice</th>
                  <th className="py-3 px-4">Party</th>
                  <th className="py-3 px-4">Staff</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {transactions.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs text-slate-900 tabular-nums">{t.transactionDate}</div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">{t.transactionTime}</div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{t.type}</div>
                      <div className="text-xs text-slate-500 max-w-[220px] truncate" title={t.description}>
                        {t.description}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-slate-700">
                      {t.invoiceNumber || t.id}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{t.partyName || '-'}</td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-slate-600">
                      {t.employeeCode || 'OWNER'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-slate-700">{t.paymentMethod}</td>
                    <td
                      className={`py-3 px-4 whitespace-nowrap text-right font-mono font-semibold tabular-nums ${
                        t.amount < 0 || t.type === 'Expenses' || t.type === 'Refunds' || t.type === 'Returns'
                          ? 'text-red-600'
                          : 'text-slate-900'
                      }`}
                    >
                      {formatCurrency(t.amount)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          t.status === 'completed'
                            ? 'text-[#16A34A]'
                            : t.status === 'pending'
                            ? 'text-amber-700'
                            : t.status === 'cancelled' || t.status === 'refunded'
                            ? 'text-red-600'
                            : 'text-slate-600'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-2">
                        {t.type === 'Sales' && t.referenceId && (
                          <button
                            type="button"
                            onClick={() => void handleOpenInvoice(t.referenceId!)}
                            className="text-xs font-medium text-[#16A34A] hover:underline flex items-center gap-1"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Invoice
                          </button>
                        )}
                        {isOwner && t.status !== 'cancelled' && t.status !== 'corrected' && (
                          <button
                            type="button"
                            onClick={() => {
                              setCorrectingTx(t);
                              setCorrReason('');
                              setCorrAmount('0');
                            }}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline flex items-center gap-1"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Correct
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Showing page <strong className="font-mono">{page}</strong> of{' '}
            <strong className="font-mono">{totalPages}</strong> ({total} total entries)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Invoice Inspection, Cancellation & Return Modal */}
      {(selectedInvoice || invoiceLoading) && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            {invoiceLoading || !selectedInvoice ? (
              <p className="text-sm text-slate-500 text-center py-8">Loading invoice details...</p>
            ) : (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 font-mono">
                      Invoice {selectedInvoice.invoiceNumber}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {new Date(selectedInvoice.createdAt).toLocaleString('en-IN')} · Customer:{' '}
                      {selectedInvoice.customerName} · Staff: {selectedInvoice.employeeName} (
                      {selectedInvoice.employeeCode})
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {shop && (
                      <button
                        type="button"
                        onClick={() => downloadInvoicePdf(selectedInvoice, shop)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#16A34A] rounded-lg hover:bg-emerald-700 flex items-center gap-1 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download PDF
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Close modal"
                      onClick={() => setSelectedInvoice(null)}
                      className="p-1.5 text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                        <th className="py-2 px-3">Product</th>
                        <th className="py-2 px-3 text-right">Qty</th>
                        <th className="py-2 px-3 text-right">Returned</th>
                        <th className="py-2 px-3 text-right">Rate</th>
                        <th className="py-2 px-3 text-right">GST</th>
                        <th className="py-2 px-3 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedInvoice.items.map((it) => (
                        <tr key={it.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {it.productName} <span className="text-slate-400 font-mono">({it.sku})</span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{it.quantity}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-700">
                            {it.returnedQuantity}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {formatCurrency(it.unitPrice)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {formatCurrency(it.gstAmount)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                            {formatCurrency(it.lineTotal)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div>
                    <span className="text-slate-500 block">Grand Total</span>
                    <strong className="font-mono text-sm text-slate-900">
                      {formatCurrency(selectedInvoice.grandTotal)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Received ({selectedInvoice.paymentMethod})</span>
                    <strong className="font-mono text-sm text-[#16A34A]">
                      {formatCurrency(selectedInvoice.amountReceived)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Pending Balance</span>
                    <strong className="font-mono text-sm text-amber-700">
                      {formatCurrency(selectedInvoice.pendingBalance)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Status</span>
                    <strong className="text-sm capitalize text-slate-900">
                      {selectedInvoice.status.replace('_', ' ')}
                    </strong>
                  </div>
                </div>

                {canProcessReturns &&
                  selectedInvoice.status !== 'cancelled' &&
                  selectedInvoice.status !== 'refunded' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
                      {/* Return Item Form */}
                      <form onSubmit={handleProcessReturn} className="space-y-2.5 p-3.5 border border-slate-200 rounded-lg">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          Process Item Return / Refund
                        </h3>
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">Item</label>
                          <select
                            value={returnProductId}
                            onChange={(e) => setReturnProductId(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                          >
                            {selectedInvoice.items
                              .filter((it) => it.quantity - it.returnedQuantity > 0)
                              .map((it) => (
                                <option key={it.productId} value={it.productId}>
                                  {it.productName} (Returnable: {it.quantity - it.returnedQuantity})
                                </option>
                              ))}
                          </select>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-xs text-slate-600 mb-1">Qty</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              required
                              value={returnQty}
                              onChange={(e) => setReturnQty(e.target.value)}
                              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-slate-600 mb-1">Refund Method</label>
                            <select
                              value={returnMethod}
                              onChange={(e) => setReturnMethod(e.target.value as PaymentMethod)}
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                            >
                              <option value="Cash">Cash</option>
                              <option value="UPI">UPI</option>
                              <option value="Card">Card</option>
                              <option value="Other">Other</option>
                            </select>
                          </div>
                        </div>
                        <input
                          type="text"
                          value={returnReason}
                          onChange={(e) => setReturnReason(e.target.value)}
                          placeholder="Reason for return"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                        />
                        <button
                          type="submit"
                          disabled={processingInvoiceAction || !returnProductId}
                          className="w-full py-2 text-xs font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                        >
                          Process Return &amp; Restore Stock
                        </button>
                      </form>

                      {/* Cancel Invoice Form */}
                      <form onSubmit={handleCancelInvoice} className="space-y-2.5 p-3.5 border border-red-200 rounded-lg bg-red-50/40">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-red-700 flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" />
                          Cancel Full Invoice
                        </h3>
                        <p className="text-xs text-slate-600">
                          Restores all unreturned stock to inventory and posts a cancellation reversal entry.
                        </p>
                        <textarea
                          rows={2}
                          required
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="Mandatory audit reason for cancellation..."
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                        />
                        <button
                          type="submit"
                          disabled={processingInvoiceAction}
                          className="w-full py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
                        >
                          Cancel Invoice &amp; Reverse Sale
                        </button>
                      </form>
                    </div>
                  )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Owner Transaction Correction Modal */}
      {correctingTx && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">Record Transaction Correction</h2>
            <p className="text-xs text-slate-500 mt-1">
              Financial records are never permanently deleted. This logs a formal audit correction for{' '}
              <span className="font-mono font-semibold text-slate-700">{correctingTx.id}</span>.
            </p>
            <form onSubmit={handleCorrectTransaction} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Optional Cash Adjustment Amount (+ or -, 0 for status note only)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={corrAmount}
                  onChange={(e) => setCorrAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Correction Reason *</label>
                <textarea
                  rows={3}
                  required
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="Describe the discrepancy or adjustment..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCorrectingTx(null)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingCorr}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg disabled:opacity-60"
                >
                  {submittingCorr ? 'Recording...' : 'Save Correction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
