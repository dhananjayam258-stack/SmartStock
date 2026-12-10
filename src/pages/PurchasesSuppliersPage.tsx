import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, History, Plus, Trash2, Wallet, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useToast } from '../context/ToastContext';
import { formatCurrency, round2 } from '../utils/calculations';
import type { PaymentMethod, Product, Purchase, Supplier } from '../types/smartstock';

export function PurchasesSuppliersPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'purchases' | 'suppliers'>('purchases');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  // Supplier modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [editingSup, setEditingSup] = useState<Supplier | null>(null);
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supAddress, setSupAddress] = useState('');

  // Purchase modal
  const [purModalOpen, setPurModalOpen] = useState(false);
  const [purSupplierId, setPurSupplierId] = useState('');
  const [purInvoiceNo, setPurInvoiceNo] = useState('');
  const [purDate, setPurDate] = useState(new Date().toISOString().slice(0, 10));
  const [purMethod, setPurMethod] = useState<PaymentMethod>('Cash');
  const [purPaid, setPurPaid] = useState('0');
  const [purNotes, setPurNotes] = useState('');
  const [purItems, setPurItems] = useState<{ productId: string; quantity: number; purchasePrice: number }[]>([]);

  // Supplier payment modal
  const [paySup, setPaySup] = useState<Supplier | null>(null);
  const [payAmt, setPayAmt] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Cash');
  const [payNotes, setPayNotes] = useState('');

  // History modal
  const [supHistory, setSupHistory] = useState<{
    supplier: Supplier;
    purchases: Record<string, unknown>[];
    payments: Record<string, unknown>[];
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [supRes, purRes, prodRes] = await Promise.all([
        apiRequest<{ suppliers: Supplier[] }>('/api/suppliers'),
        apiRequest<{ purchases: Purchase[] }>('/api/purchases'),
        apiRequest<{ products: Product[] }>('/api/inventory/products?limit=200'),
      ]);
      setSuppliers(supRes.suppliers);
      setPurchases(purRes.purchases);
      setProducts(prodRes.products);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load purchases & suppliers.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingSup) {
        await apiRequest(`/api/suppliers/${editingSup.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: supName, phone: supPhone, email: supEmail, address: supAddress }),
        });
        showToast('Supplier updated.');
      } else {
        await apiRequest('/api/suppliers', {
          method: 'POST',
          body: JSON.stringify({ name: supName, phone: supPhone, email: supEmail, address: supAddress }),
        });
        showToast('Supplier added.');
      }
      setSupModalOpen(false);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save supplier.', 'error');
    }
  };

  const openNewPurchase = () => {
    setPurSupplierId(suppliers[0]?.id || '');
    setPurInvoiceNo(`PUR-${Date.now().toString().slice(-5)}`);
    setPurDate(new Date().toISOString().slice(0, 10));
    setPurMethod('Cash');
    setPurPaid('0');
    setPurNotes('');
    setPurItems(
      products[0] ? [{ productId: products[0].id, quantity: 10, purchasePrice: products[0].purchasePrice }] : []
    );
    setPurModalOpen(true);
  };

  const purchaseTotal = round2(purItems.reduce((acc, it) => acc + it.quantity * it.purchasePrice, 0));

  const handleRecordPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: purSupplierId,
          invoiceNumber: purInvoiceNo,
          purchaseDate: purDate,
          paymentMethod: purMethod,
          amountPaid: Number(purPaid || 0),
          notes: purNotes,
          items: purItems,
        }),
      });
      showToast('Purchase recorded and inventory stock added automatically.');
      setPurModalOpen(false);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to record purchase.', 'error');
    }
  };

  const handleSupplierPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paySup) return;
    try {
      await apiRequest(`/api/suppliers/${paySup.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(payAmt),
          paymentMethod: payMethod,
          notes: payNotes,
        }),
      });
      showToast(`Recorded supplier payment to ${paySup.name}.`);
      setPaySup(null);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Supplier payment failed.', 'error');
    }
  };

  const openSupplierHistory = async (s: Supplier) => {
    try {
      const data = await apiRequest<NonNullable<typeof supHistory>>(`/api/suppliers/${s.id}/history`);
      setSupHistory(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load supplier history.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Purchases &amp; Suppliers</h1>
          <p className="text-sm text-slate-500 mt-1">
            Record supplier purchases to automatically replenish inventory and track outstanding payables.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingSup(null);
              setSupName('');
              setSupPhone('');
              setSupEmail('');
              setSupAddress('');
              setSupModalOpen(true);
            }}
            className="px-3.5 py-2 bg-white border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Supplier
          </button>
          <button
            type="button"
            onClick={openNewPurchase}
            className="px-4 py-2 bg-[#16A34A] hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Record Purchase
          </button>
        </div>
      </div>

      <div className="flex gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setTab('purchases')}
          className={`px-4 py-1.5 text-sm font-medium rounded-md ${
            tab === 'purchases' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Purchase History ({purchases.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('suppliers')}
          className={`px-4 py-1.5 text-sm font-medium rounded-md ${
            tab === 'suppliers' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Suppliers ({suppliers.length})
        </button>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading...
        </div>
      ) : tab === 'purchases' ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          {purchases.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No purchase orders recorded yet. Add a supplier and product, then record a purchase to restock automatically.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Date</th>
                    <th className="text-left px-4 py-3 font-medium">Invoice #</th>
                    <th className="text-left px-4 py-3 font-medium">Supplier</th>
                    <th className="text-left px-4 py-3 font-medium">Items</th>
                    <th className="text-right px-4 py-3 font-medium">Total</th>
                    <th className="text-right px-4 py-3 font-medium">Paid</th>
                    <th className="text-right px-4 py-3 font-medium">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchases.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 text-xs text-slate-600 font-mono">{p.purchaseDate}</td>
                      <td className="px-4 py-3 font-mono font-medium text-slate-900">{p.invoiceNumber}</td>
                      <td className="px-4 py-3 text-slate-800">{p.supplierName}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {p.items.map((it) => `${it.productName} (+${it.quantity})`).join(', ')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                        {formatCurrency(p.totalAmount)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#16A34A]">
                        {formatCurrency(p.amountPaid)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700 font-semibold">
                        {formatCurrency(p.pendingAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          {suppliers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No suppliers added yet. Click &quot;Add Supplier&quot; to register your first vendor.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Supplier</th>
                    <th className="text-left px-4 py-3 font-medium">Contact</th>
                    <th className="text-right px-4 py-3 font-medium">Total Purchases</th>
                    <th className="text-right px-4 py-3 font-medium">Paid</th>
                    <th className="text-right px-4 py-3 font-medium">Pending Payable</th>
                    <th className="text-right px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suppliers.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-semibold text-slate-900">{s.name}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div>{s.phone || '—'}</div>
                        <div className="text-slate-400">{s.email || s.address}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatCurrency(s.totalPurchases)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#16A34A]">
                        {formatCurrency(s.amountPaid)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-amber-700">
                        {formatCurrency(s.pendingAmount)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openSupplierHistory(s)}
                            className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1"
                          >
                            <History className="w-3.5 h-3.5" />
                            History
                          </button>
                          {s.pendingAmount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPaySup(s);
                                setPayAmt(String(s.pendingAmount));
                                setPayMethod('Cash');
                                setPayNotes('');
                              }}
                              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-emerald-700 rounded-md flex items-center gap-1"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              Pay
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Edit ${s.name}`}
                            onClick={() => {
                              setEditingSup(s);
                              setSupName(s.name);
                              setSupPhone(s.phone);
                              setSupEmail(s.email);
                              setSupAddress(s.address);
                              setSupModalOpen(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Add/Edit Supplier Modal */}
      {supModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">{editingSup ? 'Edit Supplier' : 'Add Supplier'}</h2>
            <form onSubmit={handleSaveSupplier} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Supplier Name *</label>
                <input
                  type="text"
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                <input
                  type="tel"
                  value={supPhone}
                  onChange={(e) => setSupPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={supEmail}
                  onChange={(e) => setSupEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={supAddress}
                  onChange={(e) => setSupAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSupModalOpen(false)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg">
                  Save Supplier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Purchase Modal */}
      {purModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-lg font-bold text-slate-900">Record Purchase Invoice</h2>
              <button type="button" onClick={() => setPurModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRecordPurchase} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Supplier *</label>
                  <select
                    required
                    value={purSupplierId}
                    onChange={(e) => setPurSupplierId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select supplier</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Invoice #</label>
                  <input
                    type="text"
                    required
                    value={purInvoiceNo}
                    onChange={(e) => setPurInvoiceNo(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Date</label>
                  <input
                    type="date"
                    required
                    value={purDate}
                    onChange={(e) => setPurDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Purchased Products (Auto-adds to Stock)</span>
                  <button
                    type="button"
                    onClick={() =>
                      products[0] &&
                      setPurItems((prev) => [
                        ...prev,
                        { productId: products[0].id, quantity: 10, purchasePrice: products[0].purchasePrice },
                      ])
                    }
                    className="text-xs font-medium text-[#16A34A] hover:underline"
                  >
                    + Add Line
                  </button>
                </div>

                {purItems.length === 0 ? (
                  <p className="text-xs text-amber-700 bg-amber-50 p-3 rounded-lg">
                    Add products in Inventory first before recording a supplier purchase.
                  </p>
                ) : (
                  purItems.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        value={line.productId}
                        onChange={(e) => {
                          const p = products.find((x) => x.id === e.target.value);
                          setPurItems((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, productId: e.target.value, purchasePrice: p?.purchasePrice ?? x.purchasePrice }
                                : x
                            )
                          );
                        }}
                        className="col-span-5 px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.sku})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={line.quantity}
                        onChange={(e) =>
                          setPurItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, quantity: Number(e.target.value) } : x))
                          )
                        }
                        placeholder="Qty"
                        className="col-span-3 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.purchasePrice}
                        onChange={(e) =>
                          setPurItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, purchasePrice: Number(e.target.value) } : x))
                          )
                        }
                        placeholder="Unit Cost"
                        className="col-span-3 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => setPurItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Total: <strong className="font-mono">{formatCurrency(purchaseTotal)}</strong>
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={purchaseTotal}
                    step="0.01"
                    value={purPaid}
                    onChange={(e) => setPurPaid(e.target.value)}
                    placeholder="Amount Paid Now"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
                  <select
                    value={purMethod}
                    onChange={(e) => setPurMethod(e.target.value as PaymentMethod)}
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
                    value={purNotes}
                    onChange={(e) => setPurNotes(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPurModalOpen(false)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={purItems.length === 0 || !purSupplierId}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#16A34A] rounded-lg disabled:opacity-50"
                >
                  Save Purchase &amp; Restock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supplier Payment Modal */}
      {paySup && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-md w-full p-6">
            <h2 className="text-lg font-bold text-slate-900">Record Supplier Payment</h2>
            <p className="text-sm text-slate-500 mt-1">
              {paySup.name} · Pending payable: <strong className="font-mono">{formatCurrency(paySup.pendingAmount)}</strong>
            </p>
            <form onSubmit={handleSupplierPayment} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={paySup.pendingAmount}
                  required
                  value={payAmt}
                  onChange={(e) => setPayAmt(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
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
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPaySup(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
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

      {/* Supplier History Modal */}
      {supHistory && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-lg max-w-2xl w-full max-h-[80vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Supplier History · {supHistory.supplier.name}</h2>
              <button type="button" onClick={() => setSupHistory(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-slate-500 mb-2">Purchases</h3>
              {supHistory.purchases.length === 0 ? (
                <p className="text-xs text-slate-400">No purchases.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {supHistory.purchases.map((p) => (
                    <div key={String(p.id)} className="flex justify-between py-1.5 border-b border-slate-100">
                      <span>{String(p.purchase_date)} · {String(p.invoice_number)}</span>
                      <span className="font-mono font-semibold">{formatCurrency(Number(p.total_amount))}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 className="text-xs font-semibold text-slate-500 mb-2">Payments Sent</h3>
              {supHistory.payments.length === 0 ? (
                <p className="text-xs text-slate-400">No payments sent.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {supHistory.payments.map((p) => (
                    <div key={String(p.id)} className="flex justify-between py-1.5 border-b border-slate-100">
                      <span>{String(p.payment_date)} · {String(p.payment_method)}</span>
                      <span className="font-mono text-[#16A34A] font-semibold">{formatCurrency(Number(p.amount))}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
