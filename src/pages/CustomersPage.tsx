import React, { useCallback, useEffect, useState } from 'react';
import { Download, Edit3, FileText, Plus, Search, Wallet, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadTablePdf } from '../lib/pdf';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatCurrency } from '../utils/calculations';
import type { Customer, PaymentMethod } from '../types/smartstock';

export function CustomersPage() {
  const { shop, hasPermission } = useAuth();
  const { showToast } = useToast();
  const canManage = hasPermission('can_manage_customers');
  const canCollect = hasPermission('can_record_payments');

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');

  const [payCustomer, setPayCustomer] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Cash');
  const [payNotes, setPayNotes] = useState('');

  const [historyData, setHistoryData] = useState<{
    customer: Customer;
    invoices: Record<string, unknown>[];
    payments: Record<string, unknown>[];
    refunds: Record<string, unknown>[];
  } | null>(null);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const q = query ? `?q=${encodeURIComponent(query)}` : '';
      const res = await apiRequest<{ customers: Customer[] }>(`/api/customers${q}`);
      setCustomers(res.customers);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load customers.', 'error');
    } finally {
      setLoading(false);
    }
  }, [query, showToast]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await apiRequest(`/api/customers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name, phone, address }),
        });
        showToast('Customer updated.');
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: JSON.stringify({ name, phone, address }),
        });
        showToast('Customer added.');
      }
      setModalOpen(false);
      await loadCustomers();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save customer.', 'error');
    }
  };

  const handleCollectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payCustomer) return;
    try {
      await apiRequest(`/api/customers/${payCustomer.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(payAmount),
          paymentMethod: payMethod,
          notes: payNotes,
        }),
      });
      showToast(`Collected ${formatCurrency(Number(payAmount))} from ${payCustomer.name}.`);
      setPayCustomer(null);
      await loadCustomers();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Payment collection failed.', 'error');
    }
  };

  const openHistory = async (c: Customer) => {
    try {
      const data = await apiRequest<NonNullable<typeof historyData>>(`/api/customers/${c.id}/history`);
      setHistoryData(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load statement.', 'error');
    }
  };

  const downloadStatementPdf = () => {
    if (!historyData || !shop) return;
    downloadTablePdf({
      title: `Customer Statement: ${historyData.customer.name}`,
      subtitle: `Phone: ${historyData.customer.phone || 'N/A'} · Pending: ${formatCurrency(historyData.customer.pendingAmount)}`,
      shopName: shop.name,
      columns: ['Date', 'Invoice #', 'Payment Method', 'Grand Total', 'Paid', 'Pending', 'Status'],
      rows: historyData.invoices.map((i) => [
        String(i.created_at).slice(0, 10),
        String(i.invoice_number),
        String(i.payment_method),
        formatCurrency(Number(i.grand_total)),
        formatCurrency(Number(i.amount_received)),
        formatCurrency(Number(i.pending_balance)),
        String(i.status),
      ]),
      filename: `statement-${historyData.customer.name.replace(/\s+/g, '-').toLowerCase()}.pdf`,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Customer Management</h1>
          <p className="text-sm text-slate-500 mt-1">
            Track customer purchases, credit balances, partial payment collections, and statements.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setName('');
              setPhone('');
              setAddress('');
              setModalOpen(true);
            }}
            className="px-4 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap self-start"
          >
            <Plus className="w-4 h-4" />
            Add Customer
          </button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search customers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search customers by name, phone, or ID"
            className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20 focus:border-[#16A34A]"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading customers...</div>
        ) : customers.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No customers found. Add a customer to track credit sales and statements.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Customer</th>
                  <th className="text-left px-4 py-3 font-medium">Phone &amp; Address</th>
                  <th className="text-right px-4 py-3 font-medium">Total Purchases</th>
                  <th className="text-right px-4 py-3 font-medium">Amount Paid</th>
                  <th className="text-right px-4 py-3 font-medium">Pending Balance</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{c.name}</p>
                      <p className="text-xs text-slate-400 font-mono">{c.id}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600 text-xs">
                      <div>{c.phone || '—'}</div>
                      <div className="text-slate-400 truncate max-w-xs">{c.address || ''}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrency(c.totalPurchases)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#16A34A]">
                      {formatCurrency(c.amountPaid)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                        c.pendingAmount > 0 ? 'text-amber-700' : 'text-slate-500'
                      }`}
                    >
                      {formatCurrency(c.pendingAmount)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openHistory(c)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Statement
                        </button>
                        {canCollect && c.pendingAmount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayCustomer(c);
                              setPayAmount(String(c.pendingAmount));
                              setPayMethod('Cash');
                              setPayNotes('');
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-md flex items-center gap-1"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            Collect
                          </button>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            aria-label={`Edit ${c.name}`}
                            onClick={() => {
                              setEditing(c);
                              setName(c.name);
                              setPhone(c.phone);
                              setAddress(c.address);
                              setModalOpen(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                          >
                            <Edit3 className="w-4 h-4" />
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
      </div>

      {/* Add/Edit Customer Modal */}
      {modalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">{editing ? 'Edit Customer' : 'Add Customer'}</h2>
            <form onSubmit={handleSaveCustomer} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg">
                  Save Customer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Pending Payment Modal */}
      {payCustomer && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">Collect Pending Payment</h2>
            <p className="text-sm text-slate-500 mt-1">
              {payCustomer.name} · Pending: <strong className="font-mono">{formatCurrency(payCustomer.pendingAmount)}</strong>
            </p>
            <form onSubmit={handleCollectPayment} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Amount *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={payCustomer.pendingAmount}
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Partial payment / Receipt note"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayCustomer(null)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg">
                  Record Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Statement / History Modal */}
      {historyData && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-3xl w-full max-h-[85vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Customer Statement · {historyData.customer.name}</h2>
                <p className="text-xs text-slate-500">
                  Total: {formatCurrency(historyData.customer.totalPurchases)} · Paid:{' '}
                  {formatCurrency(historyData.customer.amountPaid)} · Pending:{' '}
                  {formatCurrency(historyData.customer.pendingAmount)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadStatementPdf}
                  className="px-3 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-lg flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  aria-label="Close customer statement"
                  onClick={() => setHistoryData(null)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">Purchase Invoices</h3>
                {historyData.invoices.length === 0 ? (
                  <p className="text-xs text-slate-400">No invoices yet.</p>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left py-2 px-2">Invoice #</th>
                        <th className="text-left py-2 px-2">Date</th>
                        <th className="text-right py-2 px-2">Total</th>
                        <th className="text-right py-2 px-2">Paid</th>
                        <th className="text-right py-2 px-2">Pending</th>
                        <th className="text-left py-2 px-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {historyData.invoices.map((i) => (
                        <tr key={String(i.id)}>
                          <td className="py-2 px-2 font-mono font-medium">{String(i.invoice_number)}</td>
                          <td className="py-2 px-2 text-slate-500">{String(i.created_at).slice(0, 10)}</td>
                          <td className="py-2 px-2 text-right font-mono">{formatCurrency(Number(i.grand_total))}</td>
                          <td className="py-2 px-2 text-right font-mono">{formatCurrency(Number(i.amount_received))}</td>
                          <td className="py-2 px-2 text-right font-mono text-amber-700">
                            {formatCurrency(Number(i.pending_balance))}
                          </td>
                          <td className="py-2 px-2 capitalize">{String(i.status)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">Refund History</h3>
                {historyData.refunds.length === 0 ? (
                  <p className="text-xs text-slate-400">No refunds issued.</p>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    {historyData.refunds.map((r) => (
                      <div key={String(r.id)} className="flex justify-between py-1.5 border-b border-slate-100">
                        <span>{String(r.reason)} · {String(r.created_at).slice(0, 10)}</span>
                        <span className="font-mono font-semibold text-red-600">
                          {formatCurrency(Number(r.amount))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
